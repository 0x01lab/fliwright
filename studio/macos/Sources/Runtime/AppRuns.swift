import SwiftUI

@MainActor @Observable final class AppRun: Identifiable {
    struct ID: Hashable {
        let configuration: LaunchConfiguration.ID
        let simulator: String
    }
    enum State: Equatable {
        case starting, running, stopping, stopped, failed(String)
        var busy: Bool { self == .running || self == .starting || self == .stopping }
    }
    let id: ID
    var configuration: LaunchConfiguration
    var device: LocalDevice
    var state: State = .starting
    var logClearPoint = DeviceLog.ClearPoint()
    var startTime = Date() { didSet { logClearPoint = DeviceLog.ClearPoint() } }
    var stage = "Checking simulator"
    var restarting = false
    var showsSimulator: Bool { device.available && (state == .starting || state == .running) }
    var supportsRestart: Bool { state == .running && restartCapable }
    var restartCapable = false
    var runID: String?
    var launchTime: Int?
    var preparation: [DeviceLogLine] = []
    var showsLogs = false

    func log(_ text: String, source: String = "Studio") {
        preparation.append(DeviceLogLine(seq: preparation.count + 1, time: Int(Date().timeIntervalSince1970 * 1000), source: source, text: text))
    }
    var owned = false
    var sequence = -1
    @ObservationIgnored var task: Task<Void, Never>?

    init(configuration: LaunchConfiguration, device: LocalDevice) {
        id = ID(configuration: configuration.id, simulator: device.destinationKey)
        self.configuration = configuration
        self.device = device
    }
}

@MainActor @Observable final class AppRuns {
    struct Selection {
        var configuration: LaunchConfiguration?
        var device: LocalDevice?
        var id: AppRun.ID? {
            guard let configuration, let device else { return nil }
            return .init(configuration: configuration.id, simulator: device.destinationKey)
        }
    }
    private(set) var selection = Selection()
    private var previews: [LocalDevice] = []
    var previewKeys: [String] { previews.map(\.destinationKey) }
    private(set) var views: [AppRun] = []
    private(set) var configurations: [LaunchConfiguration] = []
    private(set) var configurationIcons: [String: CGImage] = [:]
    @ObservationIgnored private var iconTask: Task<Void, Never>?
    private(set) var configIssue: String?
    private(set) var hasLaunchFile = false
    @ObservationIgnored private weak var runtime: ProjectRuntime?
    @ObservationIgnored private var devices = [LocalDevice]()
    @ObservationIgnored private var pending = [String: AppSnapshot]()
    @ObservationIgnored private var lastRefresh = Date.distantPast
    private var previous: AppRun.ID?
    var active: AppRun? { views.first { $0.id == selection.id } }
    var conflict: AppRun? {
        views.first { $0.id.simulator == selection.device?.destinationKey && $0.id != selection.id && $0.state.busy }
    }
    var canRun: Bool { selection.id != nil && active?.state.busy != true && conflict == nil }

    private struct Configurations: Decodable { let items: [LaunchConfiguration]; let hasLaunchFile: Bool }
    private struct Inventory: Decodable { let items: [AppSnapshot] }

    func reload(_ runtime: ProjectRuntime) async {
        guard runtime.online else { return }
        self.runtime = runtime
        do {
            let result: Configurations = try await runtime.appRequest("app.configurations")
            configurations = result.items
            hasLaunchFile = result.hasLaunchFile
            configIssue = configurations.isEmpty ? "No Dart launch configurations in .vscode/launch.json." : nil
        } catch {
            hasLaunchFile = true
            configurations = []
            configIssue = "Check the Dart configurations in .vscode/launch.json."
        }
        reloadIcons(runtime)
        if let old = selection.configuration {
            if let match = configurations.first(where: { $0.id == old.id }) { selection.configuration = match }
        } else { selection.configuration = configurations.first }
        await refresh(runtime)
    }

    private func reloadIcons(_ runtime: ProjectRuntime) {
        iconTask?.cancel()
        // Busy older servers omit flavor even for flavored launches. Avoid showing a misleading default icon.
        guard runtime.supportsLaunchFlavors, !configurations.isEmpty else { configurationIcons = [:]; return }
        iconTask = Task { [weak self, root = runtime.root, configurations] in
            async let loaded = XcodeAppIcons.load(root: root, configurations: configurations)
            let icons = await loaded
            guard !Task.isCancelled else { return }
            self?.configurationIcons = icons
        }
    }

    // Renew the subscription after project-handle rotation and reconcile missed terminal events.
    func refreshIfNeeded(_ runtime: ProjectRuntime) async {
        if Date().timeIntervalSince(lastRefresh) > 30 { await refresh(runtime) }
    }

    private func refresh(_ runtime: ProjectRuntime) async {
        guard runtime.trusted else { return }
        do {
            let inventory: Inventory = try await runtime.appRequest("app.subscribe")
            lastRefresh = Date()
            for snapshot in inventory.items { receive(snapshot) }
        } catch { configIssue = error.localizedDescription }
    }

    func receive(_ snapshot: AppSnapshot) {
        if let view = views.first(where: { $0.runID == snapshot.runId }) {
            apply(snapshot, to: view)
            return
        }
        // A launch event can precede its RPC reply, or the device inventory may still be loading.
        if views.contains(where: { $0.device.id == snapshot.deviceId && $0.owned && $0.runID == nil && $0.state.busy }) {
            pending[snapshot.runId] = snapshot
            return
        }
        guard !snapshot.terminal else { pending[snapshot.runId] = nil; return }
        guard let device = devices.first(where: { $0.id == snapshot.deviceId }) else {
            pending[snapshot.runId] = snapshot
            return
        }
        let id = AppRun.ID(configuration: snapshot.configuration.id, simulator: device.destinationKey)
        let view = views.first { $0.id == id } ?? AppRun(configuration: snapshot.configuration, device: device)
        if !views.contains(where: { $0 === view }) { views.append(view) }
        previews.removeAll { $0.destinationKey == device.destinationKey }
        view.owned = false
        view.preparation = []
        view.device = device
        view.sequence = -1
        view.configuration = snapshot.configuration
        view.runID = snapshot.runId
        view.startTime = Date(timeIntervalSince1970: snapshot.startedAt / 1000)
        apply(snapshot, to: view)
    }

    private func apply(_ snapshot: AppSnapshot, to view: AppRun) {
        guard view.runID == snapshot.runId, snapshot.seq > view.sequence else { return }
        view.sequence = snapshot.seq
        view.launchTime = Int(snapshot.startedAt)
        view.restartCapable = snapshot.supportsRestart
        view.stage = snapshot.stage
        switch snapshot.state {
        case "running": view.state = .running
        case "starting": view.state = .starting
        case "stopping": view.state = .stopping
        case "stopped": view.state = .stopped
        default: view.state = .failed(Self.message(snapshot.error ?? "FLUTTER_LAUNCH_FAILED"))
        }
    }

    private static func message(_ code: String) -> String {
        switch code {
        case "DEVICE_BUSY": "Release the active app or session on this simulator before launching."
        case "FLUTTER_NOT_FOUND": "Flutter not found. Configure FVM or add Flutter to PATH."
        case "CONFIGURATION_CHANGED": "Launch settings changed. Choose the launch configuration again."
        case "INVALID_LAUNCH_DIRECTORY": "The launch directory and entry point must be in this project."
        case "RESERVED_FLUTTER_ARGUMENT": "Set the target, mode and device using the launch fields instead of toolArgs."
        case "FLUTTER_LAUNCH_FAILED", "FLUTTER_EXITED": "Flutter could not run the app. Check the target, flavor and simulator build."
        default: code
        }
    }

    func updateDevices(_ devices: [LocalDevice]) {
        let eligible = devices.filter { $0.kind == "simulator" && $0.testDestination }
        self.devices = eligible
        let deferred = pending.values
        pending.removeAll()
        for snapshot in deferred { receive(snapshot) }
        previews = previews.compactMap { old in eligible.first { $0.destinationKey == old.destinationKey && $0.available } }
        if let old = selection.device {
            if let match = eligible.first(where: { $0.destinationKey == old.destinationKey }) { selection.device = match }
        } else { selection.device = eligible.first(where: \.available) ?? eligible.first }
    }

    func choose(configuration: LaunchConfiguration) {
        if let active { previous = active.id }
        selection.configuration = configuration
    }

    func choose(device: LocalDevice) {
        if let active { previous = active.id }
        selection.device = device
    }

    func preview(_ device: LocalDevice) {
        if let app = views.first(where: { $0.id.simulator == device.destinationKey && $0.state.busy }) {
            activate(app)
            return
        }
        choose(device: device)
        includePreview(device)
    }

    func includePreview(_ device: LocalDevice) {
        guard !views.contains(where: { $0.id.simulator == device.destinationKey && $0.state.busy }),
              !previewKeys.contains(device.destinationKey) else { return }
        previews.append(device)
    }

    func closePreview(_ device: LocalDevice) {
        previews.removeAll { $0.destinationKey == device.destinationKey }
        guard selection.device?.destinationKey == device.destinationKey else { return }
        if let remaining = previews.last { choose(device: remaining) }
        else { restoreActive() }
    }

    func activate(_ view: AppRun) {
        guard views.contains(where: { $0 === view }) else { return }
        previous = view.id
        selection = Selection(configuration: configurations.first { $0.id == view.configuration.id } ?? view.configuration,
                              device: view.device)
    }

    func restoreActive() {
        if let view = views.first(where: { $0.id == previous }) ?? views.last { activate(view) }
    }

    func begin() -> AppRun? {
        guard canRun, let config = selection.configuration, let device = selection.device else { return nil }
        let view = active ?? AppRun(configuration: config, device: device)
        if active == nil { views.append(view) }
        previews.removeAll { $0.destinationKey == device.destinationKey }
        view.configuration = config
        view.device = device
        view.runID = nil
        view.launchTime = nil
        view.preparation = []
        view.log("Checking simulator · " + device.name)
        view.owned = true
        view.sequence = -1
        view.restartCapable = false
        view.startTime = Date()
        view.stage = "Checking simulator"
        view.state = .starting
        activate(view)
        return view
    }

    func close(_ view: AppRun) {
        guard !view.state.busy, let index = views.firstIndex(where: { $0 === view }) else { return }
        let selected = active === view
        views.remove(at: index)
        if views.isEmpty {
            previous = nil
            if selected, let remaining = previews.last { choose(device: remaining) }
        } else if selected { activate(views[min(index, views.count - 1)]) }
    }

    func restart(_ view: AppRun, runtime: ProjectRuntime) {
        guard active === view, view.supportsRestart, !view.restarting, runtime.trusted, runtime.online else { return }
        guard view.configuration == selection.configuration else {
            runtime.notice = "Launch settings changed. Stop and run again to apply them."
            return
        }
        guard let id = view.runID else { return }
        view.restarting = true
        Task {
            defer { view.restarting = false }
            do {
                let result: AppSnapshot = try await runtime.appRequest("app.hotRestart", ["runId": id])
                apply(result, to: view)
            } catch {
                if view.runID == id && view.state == .running {
                    runtime.notice = "Hot restart failed on \(view.device.name). Check the Dart build or stop and run again."
                }
            }
        }
    }

    func stop(_ view: AppRun) {
        guard view.state == .starting || view.state == .running else { return }
        guard let id = view.runID, let runtime else {
            view.task?.cancel()
            view.state = view.task == nil ? .stopped : .stopping
            return
        }
        view.state = .stopping
        view.task = Task { await stopRemote(id, view, runtime) }
    }

    private func stopRemote(_ id: String, _ view: AppRun, _ runtime: ProjectRuntime) async {
        do {
            let result: AppSnapshot = try await runtime.appRequest("app.stop", ["runId": id])
            apply(result, to: view)
        } catch {
            if view.runID == id { view.state = .failed(error.localizedDescription) }
        }
    }

    func disconnect() {
        iconTask?.cancel()
        for view in views where view.state.busy {
            view.task?.cancel()
            view.state = .stopped
            view.sequence = -1
        }
        pending.removeAll()
    }

    func finish() async {
        for view in views where view.owned { stop(view) }
        for view in views { await view.task?.value }
    }

    func launch(_ runtime: ProjectRuntime) {
        guard runtime.online, runtime.trusted, let view = begin() else { return }
        self.runtime = runtime
        runtime.showSimulator(view.device)
        view.task = Task {
            do {
                try Task.checkCancellation()
                let device = try await runtime.prepareLaunch(view.id.simulator) { offline, waiting in
                    guard !Task.isCancelled else { return }
                    view.device = offline
                    view.stage = waiting ? "Waiting for simulator startup" : "Starting simulator"
                    view.log(view.stage)
                }
                try Task.checkCancellation()
                view.device = device
                if active === view { selection.device = device }
                view.log("Simulator ready · " + device.id)
                view.stage = "Starting Flutter"
                let result: AppSnapshot = try await runtime.appRequest("app.launch", [
                    "configuration": view.configuration.revision, "deviceId": device.id,
                    "destinationKey": device.destinationKey, "platform": device.platform
                ])
                view.runID = result.runId
                apply(result, to: view)
                if let update = pending.removeValue(forKey: result.runId) { apply(update, to: view) }
                if Task.isCancelled { await stopRemote(result.runId, view, runtime) }
            } catch {
                view.log(Task.isCancelled ? "Launch cancelled" : Self.message(error.localizedDescription), source: Task.isCancelled ? "Studio" : "Error")
                view.state = Task.isCancelled ? .stopped : .failed(Self.message(error.localizedDescription))
            }
        }
    }
}
