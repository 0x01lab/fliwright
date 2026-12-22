import Foundation

struct DeviceLogStyle: Decodable, Equatable, Sendable {
    let start, length: Int
    let foreground, background: Int?
    let bold, underline: Bool?
}

struct DeviceLogLine: Decodable, Equatable {
    let seq, time: Int
    let source, text: String
    var styles: [DeviceLogStyle]?
}

struct DeviceLogPage: Decodable {
    let startedAt: Int?
    let items: [DeviceLogLine]
    let more: Bool
}

@MainActor @Observable final class DeviceLog {
    struct Row: Identifiable, Sendable {
        let id: Int
        let timestamp, source, text: String
        var styles: [DeviceLogStyle]?
        var formatted: String { "\(timestamp)  [\(source)] \(text)" }
    }
    private static let clock: DateFormatter = {
        let formatter = DateFormatter()
        formatter.dateFormat = "HH:mm:ss"
        return formatter
    }()
    // Keep only the clear position when the panel closes. The Server retains history for other clients.
    final class ClearPoint {
        fileprivate var time: Int?
        fileprivate var appCursor = 0
        fileprivate var bootStart: Int?
        fileprivate var bootCursor = 0
    }
    private let clearPoint: ClearPoint
    private(set) var hasOutput = false
    var wasCleared: Bool { clearPoint.time != nil }
    private(set) var rows: DeviceLogRows
    @ObservationIgnored private var history: DeviceLogRows
    @ObservationIgnored private var query = ""
    private var search: Task<Void, Never>?
    var filtering: Bool { search != nil }

    init(capacity: Int = 12_000, clearPoint: ClearPoint = ClearPoint()) {
        self.clearPoint = clearPoint
        appCursor = clearPoint.appCursor
        bootStart = clearPoint.bootStart
        bootCursor = clearPoint.bootCursor
        let initial = DeviceLogRows(capacity: capacity)
        history = initial
        rows = initial
    }
    private(set) var warning: String?
    private var bootStart: Int?
    private var bootCursor = 0
    private var boot: [DeviceLogLine] = []
    private var preparation: [DeviceLogLine] = []
    private var appCursor = 0
    private var nextID = 0
    private var pinned = false
    private var lastSecond: Int?
    private var timestamp = ""

    private func row(_ line: DeviceLogLine) -> Row {
        nextID += 1
        let second = line.time / 1000
        if lastSecond != second {
            timestamp = Self.clock.string(from: Date(timeIntervalSince1970: Double(second)))
            lastSecond = second
        }
        return Row(id: nextID, timestamp: timestamp, source: line.source, text: line.text, styles: line.styles)
    }

    func clear(at time: Int = Int(Date().timeIntervalSince1970 * 1000)) {
        search?.cancel()
        search = nil
        clearPoint.time = time
        clearPoint.appCursor = appCursor
        clearPoint.bootStart = bootStart
        clearPoint.bootCursor = bootCursor
        boot.removeAll()
        preparation.removeAll()
        history = DeviceLogRows(capacity: history.capacity)
        rows = history
        hasOutput = false
    }

    private static func append(_ entries: [DeviceLogLine], after: inout Int, since clearTime: Int?, to result: inout [DeviceLogLine]) {
        for item in entries where item.seq > after {
            // A page requested before Clear may arrive afterwards.
            if let clearTime, item.time <= clearTime { after = item.seq; continue }
            if item.seq > after + 1 {
                result.append(DeviceLogLine(seq: item.seq - 1, time: item.time, source: "Log", text: "Earlier output expired"))
            }
            result.append(item)
            after = item.seq
        }
    }

    func updateBoot(_ page: DeviceLogPage, preparation: [DeviceLogLine]) {
        let reset = page.startedAt != bootStart
        if reset { boot.removeAll(); bootStart = page.startedAt; bootCursor = 0 }
        let preparation = preparation.filter { $0.time > (clearPoint.time ?? .min) }
        guard reset || page.items.last.map({ $0.seq > bootCursor }) == true || self.preparation != preparation else { return }
        Self.append(page.items, after: &bootCursor, since: clearPoint.time, to: &boot)
        self.preparation = preparation
        let prefix = (boot + preparation).sorted { $0.time < $1.time }.map(row)
        history.replaceBoot(prefix)
        publish()
    }

    func updateApp(_ page: DeviceLogPage) {
        var incoming: [DeviceLogLine] = []
        Self.append(page.items, after: &appCursor, since: clearPoint.time, to: &incoming)
        guard !incoming.isEmpty else { return }
        for item in incoming {
            history.append(row(item))
            if !pinned && item.source == "Launch" && item.text == "Running" {
                history.pinStartup()
                pinned = true
            }
        }
        publish()
    }

    func filter(_ text: String) {
        guard text != query else { return }
        search?.cancel()
        search = nil
        query = text
        if !text.isEmpty { rows = DeviceLogRows() }
        publish(debounce: true)
    }

    private func publish(debounce: Bool = false) {
        if hasOutput == history.isEmpty { hasOutput = !history.isEmpty }
        guard !query.isEmpty else { rows = history; return }
        // Coalesce arrivals during a scan. Only a query change cancels work in progress.
        guard search == nil else { return }
        search = Task { [weak self, query] in
            if debounce { try? await Task.sleep(for: .milliseconds(100)) }
            while !Task.isCancelled, let self {
                let snapshot = history, previous = rows
                let worker = Task.detached(priority: .userInitiated) {
                    try snapshot.matching(query, previous: previous)
                }
                let result = await withTaskCancellationHandler {
                    try? await worker.value
                } onCancel: { worker.cancel() }
                guard !Task.isCancelled, let result else { return }
                rows = result
                if snapshot.scannedThrough == history.scannedThrough && snapshot.generation == history.generation {
                    search = nil
                    return
                }
            }
        }
    }

    func follow(runtime: ProjectRuntime?, device: LocalDevice, app: AppRun?) async {
        let standalone = runtime == nil ? ServerConnection() : nil
        defer { standalone?.close() }
        do {
            try await standalone?.start(simulatorsOnly: true)
            var bootComplete = false
            while !Task.isCancelled {
                // A launch or stop can finish while a page is in flight. Drain again after the transition.
                let terminal = app?.state.busy == false
                let launchTime = app?.launchTime
                var more = false
                if !bootComplete {
                    let cursor = bootCursor
                    let page: DeviceLogPage
                    if let runtime {
                        page = try await runtime.simulatorLogs(device.destinationKey, after: cursor, before: launchTime)
                    } else if let standalone {
                        page = try await standalone.simulatorLogs(device.destinationKey, after: cursor, before: nil)
                    } else { return }
                    try Task.checkCancellation()
                    if page.startedAt != bootStart && cursor > 0 {
                        updateBoot(DeviceLogPage(startedAt: page.startedAt, items: [], more: true), preparation: app?.preparation ?? [])
                        continue
                    }
                    updateBoot(page, preparation: app?.preparation ?? [])
                    more = page.more
                    bootComplete = !more && (launchTime != nil || terminal)
                }
                if let id = app?.runID, let runtime, runtime.trusted {
                    let page: DeviceLogPage = try await runtime.appRequest("app.logs", ["runId": id, "after": appCursor])
                    try Task.checkCancellation()
                    guard id == app?.runID else { return }
                    updateApp(page)
                    more = more || page.more
                }
                if more { await Task.yield(); continue }
                if terminal { return }
                if app?.state.busy == false || launchTime != app?.launchTime { continue }
                try await Task.sleep(for: .milliseconds(app == nil ? 1500 : 500))
            }
        } catch {
            if !Task.isCancelled { warning = error.localizedDescription }
        }
    }
}
