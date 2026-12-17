import SwiftUI

enum AssetKind: String, Decodable, CaseIterable {
    case script, support, http, ws, form, flow, test

    var title: String {
        switch self {
        case .script: "Scripts"
        case .support: "Support Settings"
        case .http: "Mock APIs"
        case .ws: "WebSocket Mocks"
        case .form: "Form Data"
        case .flow: "Flows"
        case .test: "Tests"
        }
    }

    var resource: Resource {
        switch self {
        case .script, .support: .files
        case .http, .ws, .form: .data
        case .flow: .flows
        case .test: .tests
        }
    }
}

struct ProjectAsset: Decodable, Identifiable, Hashable {
    let path, title: String
    let kind: AssetKind
    let items: [String]
    let issue: String?
    var id: String { path }

    func matches(_ filter: String) -> Bool {
        let text = ([title, path, kind.title] + items).joined(separator: " ")
        return filter.split(whereSeparator: \.isWhitespace).allSatisfy { text.localizedCaseInsensitiveContains($0) }
    }
}

struct AssetDocument: Decodable {
    let source, revision: String

    func line(for title: String?, kind: AssetKind) -> Int? {
        guard let title, !title.isEmpty else { return nil }
        let lines = source.components(separatedBy: "\n")
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes]
        guard let literal = try? encoder.encode(title) else { return nil }
        let position = lines.firstIndex { line in
            switch kind {
            case .http, .ws, .form:
                return line.contains(kind == .form ? "\"dataKey\"" : "\"name\"") && line.contains(String(decoding: literal, as: UTF8.self))
            case .test: return line.contains(title)
            default: return false
            }
        }
        return position.map { $0 + 1 }
    }
}

struct LocalDevice: Decodable, Identifiable, Hashable {
    let id, name, platform, state, kind: String
    let osVersion: String?
}

struct CollectedTest: Decodable, Identifiable, Hashable {
    let caseId, file: String
    let titlePath: [String]
    let duplicateIndex: Int
    let disabled: Bool?
    var id: String { caseId }
    var title: String { titlePath.joined(separator: " › ") }
    var selection: [String: Any] {
        ["caseId": caseId, "file": file, "titlePath": titlePath, "duplicateIndex": duplicateIndex]
    }
}

struct AssetSelection: Hashable {
    let path: String
    var index: Int?
    var test: CollectedTest?
}

struct LocalRun: Identifiable {
    let id, title: String
    var state: String
    var destination: String?
    var output = ""
    var active: Bool { state == "running" || state == "stopping" }
}

@MainActor @Observable
final class ResourceBrowser {
    private struct Catalog: Decodable { let files: [ProjectAsset]; let warnings: [String] }
    private struct Inventory: Decodable {
        struct Diagnostic: Decodable { let source, code: String }
        let devices: [LocalDevice]
        let diagnostics: [Diagnostic]
    }
    private struct Cases: Decodable {
        struct File: Decodable { let file: String; let cases: [CollectedTest]; let errors: [String] }
        let files: [File]
    }
    private struct Result: Decodable { let message, artifact, id, state, output: String? }

    private(set) var files: [ProjectAsset] = []
    private(set) var devices: [LocalDevice] = []
    private(set) var tests: [String: [CollectedTest]] = [:]
    private(set) var selection: AssetSelection?
    private(set) var document: AssetDocument?
    private(set) var sourceError: String?
    private(set) var loading = false
    private(set) var warning: String?
    private(set) var deviceWarning: String?
    private(set) var scanning = false
    private(set) var recording = false
    private(set) var runs: [LocalRun] = []
    private(set) var message: String?
    private(set) var artifact: String?
    private(set) var deviceIDs: [String] = []
    private(set) var recentDevices: [String] = []
    private(set) var pendingDevices: [LocalDevice] = []
    private(set) var batchStart: String?
    var deviceID: String? { deviceIDs.first }
    var batch: [LocalRun] {
        guard let batchStart, let last = runs.firstIndex(where: { $0.id == batchStart }) else { return [] }
        return Array(runs[...last].reversed())
    }
    var endpoint = "" { didSet { if endpoint != oldValue { message = nil; artifact = nil } } }
    var historyRunID: String?
    private var readID = UUID()
    private var scanID = UUID()
    private var poll: Task<Void, Never>?

    var asset: ProjectAsset? { files.first { $0.path == selection?.path } }
    var selectedDevice: LocalDevice? { devices.first { $0.id == deviceID } }
    var running: LocalRun? { runs.first.flatMap { $0.active ? $0 : nil } }
    var item: String? {
        if let test = selection?.test { return test.titlePath.last }
        guard let asset, let index = selection?.index, asset.items.indices.contains(index) else { return nil }
        return asset.items[index]
    }
    var line: Int? { asset.flatMap { document?.line(for: item, kind: $0.kind) } }
    var location: String { (selection?.path ?? "") + (line.map { ":\($0)" } ?? "") }
    var agentContext: String {
        [location, item ?? asset?.title].compactMap { $0 }.joined(separator: " · ")
    }

    func reset() {
        poll?.cancel()
        pendingDevices.removeAll()
        devices = []
        deviceIDs = []
        readID = UUID()
        scanID = UUID()
        loading = false
        scanning = false
        recording = false
        message = nil
        artifact = nil
        if running != nil { runs[0].state = "interrupted" }
        tests = [:]
    }

    func refresh(_ runtime: ProjectRuntime) async {
        let token = UUID()
        scanID = token
        do {
            let result: Catalog = try await runtime.request("resources.list")
            guard token == scanID else { return }
            let previousName = item
            let previousVersion = document?.revision
            let previousCases = tests
            files = result.files
            warning = result.warnings.isEmpty ? nil : result.warnings.joined(separator: "\n")
            tests = [:]
            if let previous = selection {
                guard let asset else {
                    readID = UUID()
                    loading = false
                    document = nil
                    sourceError = "This file is no longer in the project."
                    return
                }
                let index = previousName.flatMap { asset.items.firstIndex(of: $0) }
                let next = AssetSelection(path: asset.path, index: index)
                await read(next, runtime)
                if selection == next, let previousVersion, previousVersion == document?.revision, runtime.trusted {
                    tests[asset.path] = previousCases[asset.path]
                    if let test = previous.test, tests[asset.path]?.contains(test) == true { selection = previous }
                }
            }
        } catch { if token == scanID { warning = error.localizedDescription } }
    }

    func read(_ next: AssetSelection, _ runtime: ProjectRuntime) async {
        let token = UUID()
        readID = token
        selection = next
        document = nil
        message = nil
        artifact = nil
        sourceError = nil
        loading = true
        defer { if token == readID { loading = false } }
        do {
            let loaded: AssetDocument = try await runtime.request("resources.read", ["path": next.path])
            guard token == readID else { return }
            document = loaded
        } catch { if token == readID { sourceError = error.localizedDescription } }
    }

    func collect(_ asset: ProjectAsset, _ runtime: ProjectRuntime) async throws {
        let result: Cases = try await runtime.request("tests.catalog", ["pattern": asset.path])
        guard let file = result.files.first(where: { $0.file == asset.path }), file.errors.isEmpty else {
            throw HostFailure("Could not collect \(asset.path). Check project dependencies and declarations.")
        }
        tests[asset.path] = file.cases
        if file.cases.isEmpty { runtime.notice = "No test cases collected." }
    }

    func scanDevices(_ runtime: ProjectRuntime) async {
        guard runtime.online, runtime.trusted, !scanning else { return }
        scanning = true
        let token = scanID
        defer { if token == scanID { scanning = false } }
        do {
            let result: Inventory = try await runtime.request("devices.list")
            guard token == scanID else { return }
            devices = result.devices
            deviceWarning = result.diagnostics.isEmpty ? nil : result.diagnostics.map { "\($0.source) · \($0.code)" }.joined(separator: "\n")
            deviceIDs.removeAll { id in !devices.contains { $0.id == id && $0.available } }
        } catch { if token == scanID { deviceWarning = error.localizedDescription } }
    }

    func selectDevice(_ id: String?) {
        selectDevices([id].compactMap { $0 })
    }

    func selectDevices(_ ids: [String]) {
        guard running == nil, !recording else { return }
        var seen = Set<String>()
        let next = ids.filter { seen.insert($0).inserted }
        if deviceIDs != next { endpoint = ""; message = nil; artifact = nil }
        deviceIDs = next
        recentDevices = Array((next + recentDevices.filter { !seen.contains($0) }).prefix(4))
    }

    func perform(_ action: String, _ runtime: ProjectRuntime) async throws {
        var params: [String: Any] = ["action": action, "vmUrl": endpoint.trimmingCharacters(in: .whitespacesAndNewlines)]
        if let deviceID { params["deviceId"] = deviceID }
        if let selection, let document, !["record", "stopRecording", "probe", "screenshot", "longScreenshot", "cancel"].contains(action) {
            params["path"] = selection.path
            params["revision"] = document.revision
            params["index"] = selection.index
            params["selection"] = selection.test?.selection
        }
        if action == "cancel" { params["id"] = running?.id; pendingDevices.removeAll() }
        if action == "run", deviceIDs.count > 1, asset?.kind != .test {
            throw HostFailure("Choose one device to run a script.")
        }
        let targets = deviceIDs.compactMap { id in devices.first { $0.id == id && $0.available } }
        if action == "run", targets.count != deviceIDs.count { throw HostFailure("Refresh devices before running.") }
        let title = item ?? asset?.title ?? "Local run"
        let token = readID
        message = nil
        artifact = nil
        defer { if action == "stopRecording" { recording = false } }
        let result: Result = try await runtime.request("resources.action", params)
        if action == "record" { recording = true }
        if action == "run", let id = result.id {
            batchStart = id
            pendingDevices = Array(targets.dropFirst())
            runs.insert(LocalRun(id: id, title: title, state: "running", destination: targets.first?.name), at: 0)
            poll = Task { [weak self, weak runtime] in
                while !Task.isCancelled {
                    do {
                        try await Task.sleep(for: .milliseconds(600))
                        guard let self, let runtime, let current = self.running else { return }
                        let result: Result = try await runtime.request("resources.action", ["action": "status", "id": current.id])
                        guard self.running?.id == current.id, result.id == current.id else { return }
                        self.runs[0].output = result.output ?? ""
                        let state = result.state ?? "unknown"
                        if ["passed", "failed"].contains(state), let device = self.pendingDevices.first {
                            // Keep the run busy until the host acknowledges the next destination.
                            var next = params
                            next["deviceId"] = device.id
                            let started: Result = try await runtime.request("resources.action", next)
                            guard !Task.isCancelled, let nextID = started.id else { return }
                            let cancelled = self.pendingDevices.isEmpty
                            if !cancelled { self.pendingDevices.removeFirst() }
                            self.runs[0].state = state
                            self.runs.insert(LocalRun(id: nextID, title: title, state: "running", destination: device.name), at: 0)
                            if cancelled { try await self.perform("cancel", runtime) }
                        } else {
                            self.runs[0].state = state
                            if self.running == nil {
                                self.pendingDevices.removeAll()
                                runtime.notice = "\(title) · \(self.batch.contains { $0.state == "failed" } ? "failed" : state) · See History"
                                return
                            }
                        }
                    } catch {
                        if !Task.isCancelled, let self, self.running != nil {
                            self.runs[0].state = "interrupted"
                            self.pendingDevices.removeAll()
                            runtime?.notice = error.localizedDescription
                        }
                        return
                    }
                }
            }
        } else if action == "cancel", running?.id == result.id, running != nil { runs[0].state = "stopping" }
        else if token == readID || action == "stopRecording" {
            message = result.message
            artifact = result.artifact
        }
    }
}
