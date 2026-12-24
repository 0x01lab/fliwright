import SwiftUI

@MainActor @Observable
final class ProjectRuntime {
    private struct Project: Decodable { let projectId: String; let trusted: Bool }
    private struct Receipt: Decodable { let status: String }
    private struct Refresh: Decodable { let newPendingCount: Int }

    var pendingWorkspace: WorkspaceState?
    var savedWorkspace: WorkspaceState?
    var workspaceError: String?
    var lastSessionID: String?
    var lastTestSimulator: String?
    var connectedSessionID: String? { host?.connectedSessionID }
    private var ownsTask = false
    private var changingBranch = false
    private var refreshQueue: Task<Void, Error>?
    private var refreshCount = 0
    private var branchKey: String?
    var hasConflicts = false
    private var fileRevision: [String: Date]?

    func inspectConflicts() {
        NSWorkspace.shared.open(MapRecovery(root: root, environment: environment).directory)
    }

    private func retainConflict(_ review: ReviewPreview) throws {
        let recovery = MapRecovery(root: root, environment: environment, reviewDirectory: map?.reviewDirectory)
        try recovery.retain(review)
        hasConflicts = recovery.hasFiles
    }
    var needsBridge: Bool {
        guard connectedSessionID == nil, let contents = try? String(contentsOf: root.appending(path: "pubspec.yaml"), encoding: .utf8) else { return false }
        return !contents.contains("fliwright_bridge:")
    }
    let root: URL
    let shell: ProjectShell
    var browser: ResourceBrowser { shell.browser }
    let environment: [String: String]
    private var liveRevision: String?
    private var displayedSelection: NotebookList.Selection?
    private var refreshPending = false
    private var liveRefresh: Task<Void, Never>?
    let observation = RunObservation()
    let appRuns = AppRuns()
    var currentDevice: LocalDevice? {
        if !browser.destinationKeys.isEmpty { return browser.selectedDevice }
        guard let sharedDevice = observation.app?.deviceID else { return nil }
        return browser.devices.first { $0.id == sharedDevice }
    }
    var simulatorFocus: String?
    private(set) var simulatorReveal = UUID()
    var screenRecordings: [String: SimulatorPreview] = [:]

    func showSimulator(_ device: LocalDevice?) {
        simulatorFocus = device?.destinationKey
        simulatorReveal = UUID()
    }
    var supportsLaunchFlavors: Bool { host?.supportsLaunchFlavors == true }
    private var host: ServerConnection?
    private(set) var projectId = ""
    private var rememberedTrust: ProjectDirectoryID?
    var trustChanged: ((ProjectDirectoryID?) -> Void)?
    private(set) var trusted = false
    private(set) var online = false
    private(set) var busy = false
    private(set) var map: ReviewSnapshot?
    private(set) var notebooks: NotebookList?
    private(set) var currentNotebook: NotebookList.Entry?
    var notebookSelection = NotebookList.Selection.project
    var notebook: ExplorationNotebook? { (shell.source as? ProjectMap)?.notebook }
    private(set) var preview: ReviewPreview?
    private(set) var task: RobotTask?
    private(set) var sourcePlan: SourcePlanViewData?
    private(set) var coverage: CoverageReport?
    private(set) var evidence: ExplorationEvidence?
    private var mode: String { form.mode == "whitebox" && trusted ? "whitebox" : "blackbox" }
    var form = RobotForm() {
        didSet {
            if oldValue.mode != form.mode {
                clearPlan()
                coverage = nil
                evidence = nil
                preview = nil
                selection = []
                if task?.mode != mode { task = nil; attachID = "" }
            }
        }
    }
    var attachID = ""
    var history: SurfaceHistory?
    var notice: String?
    private enum RefreshSource { case map, liveMap, task }
    private var refreshFailures: [RefreshSource: String] = [:]

    // Dismissing a notice silences that failure until its own request succeeds or changes.
    private func updateRefreshNotice(_ source: RefreshSource, _ message: String?) {
        let previous = refreshFailures[source]
        guard previous != message else { return }
        refreshFailures[source] = message
        if let message { notice = message }
        else if notice == previous { notice = nil }
    }

    private func refreshTask() async {
        do {
            try await syncTask()
            updateRefreshNotice(.task, nil)
        } catch { updateRefreshNotice(.task, error.localizedDescription) }
    }

    private func refreshMap() async {
        do { try await reload() }
        catch { updateRefreshNotice(.map, error.localizedDescription) }
    }

    struct SessionNotice {
        let title: String
        let recovery: String
        var message: String { "\(title). \(recovery)" }
    }
    private static let missingApp = SessionNotice(title: "Previous app session unavailable",
                                                  recovery: "Connect from Devices when ready.")
    private static let missingSimulator = SessionNotice(title: "Previous app session ended",
                                                        recovery: "Run a test to reconnect to the app.")
    var sessionNotice: SessionNotice? {
        [Self.missingApp, Self.missingSimulator].first { $0.message == notice }
    }
    var selection = Set<String>() {
        didSet { preview = nil; confirmRetirement = false }
    }
    var confirmRetirement = false { didSet { preview = nil } }

    init(root: URL, environment: [String: String] = [:], rememberedTrust: ProjectDirectoryID? = nil) throws {
        let root = root.standardizedFileURL.resolvingSymlinksInPath()
        self.root = root
        self.environment = environment
        self.rememberedTrust = rememberedTrust
        let empty = MapSnapshot(projectId: root.path, revision: 0, surfaces: [], transitions: [])
        let project = ProjectInfo(name: root.lastPathComponent, branch: "Local project")
        shell = ProjectShell(project: project, source: ProjectMap(snapshot: empty, changes: []),
                             canvas: try MetalCanvas(assets: .project()))
        shell.actions.insert(MapAction(id: "explore", title: "Explore from this page", icon: "figure.walk",
            placement: .nearby, availability: { $0.selection.kind == .surface ? .enabled : .hidden },
            perform: { [weak self] context in
                guard let self, let page = context.selection.ids.first else { return nil }
                self.form.scope = "surface"
                self.form.destination = page
                self.shell.resource = .explore
                return nil
            }), at: 0)
        loadWorkspace()
        hasConflicts = MapRecovery(root: self.root, environment: environment).hasFiles
    }

    func perform(_ operation: () async throws -> Void) async {
        guard !busy else { return }
        busy = true
        notice = nil
        defer { busy = false }
        do { try await operation() }
        catch {
            let message = error.localizedDescription
            notice = switch message {
            case "stale-preview", "unknown-selection", "project-conflict":
                "The map changed or conflicts with this selection. Refresh and compare again (\(message))."
            case "missing-dependency": "Include required changes before previewing."
            case "trust-required": "Trust this project to run tasks or change its map."
            case "TASK_UNAVAILABLE": "Task unavailable in this worktree. Check the ID and branch."
            case "SIMULATOR_CHANGED": "The simulator changed. Refresh devices and choose it again."
            case "SIMULATOR_POWER_TIMEOUT", "SIMULATOR_TOOL_FAILED", "SIMULATOR_TOOL_MISSING":
                "Could not start the simulator. Check it in Xcode or Android Studio and try again."
            case "SESSION_START_FAILED": "Could not start the app. Check the Flutter build and Fliwright Bridge on this simulator."
            case "SESSION_START_TIMEOUT": "Flutter timed out. Check the build and installation on the simulator, then try again."
            case "SESSION_UNAVAILABLE": "The app disconnected. Select a simulator or reconnect in Devices."
            case "SESSION_AMBIGUOUS": "Several app sessions match. Choose a specific connection in Devices."
            case "RESOURCE_BUSY": "The app is busy. Wait for the current task to finish and try again."
            default: message
            }
        }
    }

    func connect() async throws {
        close()
        let connection = ServerConnection()
        host = connection
        connection.disconnected = { [weak self, weak connection] in
            guard let self, self.host === connection else { return }
            self.observation.stop()
            self.online = false
            self.browser.reset()
            self.preview = nil
            self.notice = "Connection interrupted. Reconnect to check the current state."
        }
        connection.appChanged = { [weak self, weak connection] run in
            guard let self, self.host === connection, self.trusted else { return }
            self.appRuns.receive(run)
        }
        connection.mapChanged = { [weak self, weak connection] in
            guard let self, self.host === connection, self.trusted else { return }
            self.refreshPending = true
            guard self.liveRefresh == nil else { return }
            self.liveRefresh = Task {
                defer { self.liveRefresh = nil }
                while self.refreshPending && self.trusted && self.host === connection {
                    self.refreshPending = false
                    await self.refreshMap()
                }
            }
        }
        connection.event = { [weak self, weak connection] event in
            guard let self, self.host === connection, self.task?.needsSnapshot(event) == true else { return }
            Task { await self.perform { try await self.syncTask() } }
        }
        try await connection.start(environment: environment)
        guard host === connection else { connection.close(); throw HostFailure("Replaced while connecting") }
        do { try await open() }
        catch { connection.close(); throw error }
        online = true
        await appRuns.reload(self)
        browser.prepareDevices(self)
        await browser.refresh(self)
        if task?.active == true { await refreshTask() }
        do { try await reload() }
        catch {
            updateRefreshNotice(.map, error.localizedDescription)
            throw error
        }
        restoreWorkspace()
        if let lastSessionID, observation.app == nil {
            do { try await connection.reconnectExisting(lastSessionID) }
            catch {
                if observation.app == nil {
                    notice = (lastTestSimulator == nil ? Self.missingApp : Self.missingSimulator).message
                }
            }
        }
    }

    // Connecting restores a saved decision. An explicit choice replaces it after project.open succeeds.
    func open(trust: Bool? = nil) async throws {
        guard let host else { throw HostFailure("Reconnect to the shared Server.") }
        let directory = ProjectDirectoryID(root)
        let allow = trust ?? (directory != nil && directory == rememberedTrust)
        if trusted && !allow { await appRuns.finish() }
        observation.stop()
        let project: Project = try await host.call("project.open", ["path": root.path, "trusted": allow])
        guard self.host === host, projectId.isEmpty || projectId == project.projectId else { throw HostFailure("Project changed.") }
        projectId = project.projectId
        let accessChanged = trusted != project.trusted
        if trusted && !project.trusted {
            appRuns.disconnect()
            browser.reset()
        }
        trusted = project.trusted
        let approved = trusted ? directory : nil
        if rememberedTrust != approved {
            rememberedTrust = approved
            trustChanged?(approved)
        }
        if trusted && directory == nil { notice = "Studio couldn’t identify this folder. Trust applies only to this connection." }
        if trusted {
            observation.start(host) { [weak self] id in
                guard let self else { return }
                self.lastSessionID = id
                if self.sessionNotice != nil { self.notice = nil }
            }
        }
        if online { await appRuns.reload(self) }
        if online && accessChanged { browser.prepareDevices(self) }
        if online { await browser.refresh(self) }
        if !trusted {
            if form.mode == "whitebox" { form.mode = "" }
            notebooks = nil
            notebookSelection = .project
            if currentNotebook != nil || liveRevision != nil {
                liveRevision = nil
                currentNotebook = nil
                map = nil
                shell.replaceMap(ProjectMap(snapshot: MapSnapshot(projectId: projectId,
                    revision: shell.snapshot.revision + 1, surfaces: [], transitions: []), changes: []))
                if online { try await reload() }
            }
        } else if online {
            try await reload()
        }
    }

    func close() {
        refreshFailures.removeAll()
        appRuns.disconnect()
        observation.stop()
        browser.reset()
        host?.close()
        host = nil
        online = false
        preview = nil
    }

    func appRequest<Result: Decodable>(_ method: String, _ input: [String: Any] = [:]) async throws -> Result {
        guard online, let host, trusted || method == "app.configurations" else { throw HostFailure("Reconnect to the shared Server.") }
        var params = input
        params["projectId"] = projectId
        let result: Result = try await host.call(method, params)
        guard self.host === host else { throw HostFailure("Project changed.") }
        return result
    }

    func activeTestSession() async throws -> String? {
        guard online, trusted, let host else { throw HostFailure("Connect and trust this project to run tests.") }
        return try await host.activeTestSession()
    }

    // The local server accepts one simulator power change at a time across project windows.
    private static var bootingLaunchSimulator = false

    func prepareLaunch(_ key: String, onBoot: (LocalDevice, Bool) -> Void) async throws -> LocalDevice {
        guard online, trusted, let host, let rememberedTrust, rememberedTrust == ProjectDirectoryID(root) else {
            throw HostFailure("Reconnect and trust the project before running an app.")
        }
        var device = try LocalDevice.simulator(key, in: try await simulators(refresh: true).devices)
        try Task.checkCancellation()
        if !device.available {
            if Self.bootingLaunchSimulator { onBoot(device, true) }
            while Self.bootingLaunchSimulator { try await Task.sleep(for: .milliseconds(150)) }
            try Task.checkCancellation()
            guard self.host === host, online, trusted, rememberedTrust == ProjectDirectoryID(root) else {
                throw HostFailure("Reconnect and trust the project before starting a simulator.")
            }
            onBoot(device, false)
            Self.bootingLaunchSimulator = true
            do {
                defer { Self.bootingLaunchSimulator = false }
                try await bootTestSimulator(device)
            }
            try Task.checkCancellation()
            device = try LocalDevice.simulator(key, in: try await simulators(refresh: true).devices)
        }
        guard device.available else { throw HostFailure("Simulator did not finish starting.") }
        let apps = try await host.sharedApps()
        guard self.host === host, online, trusted, rememberedTrust == ProjectDirectoryID(root),
              !apps.contains(where: { $0.deviceID == device.id }),
              !observation.runs.contains(where: { $0.active && $0.deviceId == device.id }),
              browser.running?.deviceID != device.id,
              !(browser.preparation != nil && browser.deviceIDs.contains(device.id)),
              device.activity != .automation else {
            throw HostFailure("Check project access and release any active session on this simulator before launching.")
        }
        return device
    }

    func simulatorLogs(_ key: String, after: Int, before: Int?) async throws -> DeviceLogPage {
        guard online, let host else { throw HostFailure("Reconnect to the shared Server.") }
        return try await host.simulatorLogs(key, after: after, before: before)
    }

    func bootTestSimulator(_ device: LocalDevice) async throws {
        guard online, trusted, let host else { throw HostFailure("Connect and trust this project to start a simulator.") }
        try await host.bootSimulator(device)
    }

    func simulators(refresh: Bool) async throws -> DeviceInventory {
        guard online, let host else { throw HostFailure("Reconnect to the shared Server.") }
        return try await host.listSimulators(refresh: refresh)
    }

    func request<Result: Decodable>(_ method: String, _ params: [String: Any] = [:]) async throws -> Result {
        guard online, let host else { throw HostFailure("Reconnect to the shared Server.") }
        let access = mode
        let result: Result = try await host.call(method, params.merging(["projectId": projectId, "mode": access]) { value, _ in value })
        guard access == mode else { throw HostFailure("Access mode changed.") }
        guard self.host === host else { throw HostFailure("Replaced host while requesting \(method)") }
        return result
    }

    func resource<Result: Decodable>(_ params: [String: Any]) async throws -> Result {
        guard online, let host else { throw HostFailure("Reconnect to the shared Server.") }
        let value: Result = try await host.resource(params)
        guard self.host === host else { throw HostFailure("Project changed.") }
        if let id = host.connectedSessionID { lastSessionID = id }
        return value
    }

    func reload() async throws {
        guard !changingBranch else { return }
        let previous = refreshQueue
        refreshCount += 1
        let operation = Task {
            _ = await previous?.result
            try Task.checkCancellation()
            try await self.loadSnapshot()
        }
        refreshQueue = operation
        defer {
            refreshCount -= 1
            if refreshCount == 0 { refreshQueue = nil }
        }
        try await operation.value
        updateRefreshNotice(.map, nil)
    }

    private func loadSnapshot() async throws {
        let next: ReviewSnapshot
        do { next = try await request("map.snapshot") }
        catch {
            preview = nil
            history = nil
            throw error
        }
        let key = next.version.ref ?? next.version.commit ?? next.version.kind
        if let branchKey, branchKey != key {
            changingBranch = true
            defer { changingBranch = false }
            if task?.active == true, task?.state != .paused { try await syncTask("task.pause") }
            if notebook?.state == "running" { try await controlExploration("pause", branchSequence: notebook?.sequence) }
            notice = "Branch changed. Check the running app before resuming exploration."
            clearPlan()
            coverage = nil
            evidence = nil
            currentNotebook = nil
            notebooks = nil
            await browser.refresh(self)
        }
        if branchKey == key, let previous = map, previous.testRevision != next.testRevision || previous.version != next.version {
            coverage = nil
            evidence = nil
            await browser.refresh(self)
        }
        branchKey = key
        shell.project = ProjectInfo(name: root.lastPathComponent, branch: next.version.title)
        if let map, !next.matches(map) {
            if let preview {
                try retainConflict(preview)
                notice = "Map changed. Compare the changes again before applying."
            }
            selection = map.contextKey == next.contextKey ? selection.intersection(next.pending.map(\.id)) : []
            history = nil
        }
        var live: LiveMap?
        // Source hints on the project canvas are independent of robot and review permissions.
        if trusted, host?.supportsLiveMap == true, notebookSelection == .project || mode == "whitebox" {
            do {
                live = try await request("map.live", ["mode": "whitebox"])
                updateRefreshNotice(.liveMap, nil)
            } catch { updateRefreshNotice(.liveMap, "Source map unavailable · \(error.localizedDescription)") }
            guard trusted else { return }
        }
        let refreshProject = map?.matchesCanvas(next) != true || live?.revision != liveRevision
        let expired = notebook?.active.map { $0.expiresAt <= Date.now.timeIntervalSince1970 * 1000 } == true
        let active = shell.snapshot.surfaces.contains { $0.exploring == true }

        map = next
        if trusted, host?.supportsNotebooks == true {
            let list: NotebookList = try await request("explore.notebook.list")
            guard trusted else { return }
            let updated = notebooks != list || displayedSelection != notebookSelection
            if notebooks != list { notebooks = list }
            if case .directory = notebookSelection, list.entry(for: notebookSelection) == nil {
                notebookSelection = .project
            }
            if let entry = list.entry(for: notebookSelection) {
                guard updated || entry != currentNotebook || refreshProject || (expired && active) else { return }
                let selection = notebookSelection
                var params: [String: Any] = ["directory": entry.directory]
                if selection == .latest && list.captureProfile != nil { params["latest"] = true }
                let graph: ExplorationNotebook = try await request("explore.notebook.graph", params)
                guard trusted, selection == notebookSelection, notebooks?.entry(for: selection) == entry else { return }
                displayedSelection = selection
                let base = try graph.source(entry: entry, projectId: projectId, revision: shell.snapshot.revision + 1)
                let source = graph.origin == "agent" ? base : try live?.merge(base) ?? base
                let fit = shell.snapshot.surfaces.isEmpty
                liveRevision = live?.revision
                currentNotebook = entry
                shell.replaceMap(source)
                if fit && pendingWorkspace?.viewport == nil { shell.fitMap() }
                return
            }
        } else { notebooks = nil }
        if refreshProject || currentNotebook != nil {
            let base = try next.source(projectId: projectId, revision: shell.snapshot.revision + 1)
            let source = try live?.merge(base, observations: next.surfaces) ?? base
            liveRevision = live?.revision
            let fit = shell.snapshot.surfaces.isEmpty || currentNotebook != nil
            shell.replaceMap(source)
            if fit && pendingWorkspace?.viewport == nil { shell.fitMap() }
            currentNotebook = nil
        }
    }

    func pinCaptureDevice(_ device: LocalDevice) async throws {
        guard trusted else { throw HostFailure("Trust this project to choose a capture device.") }
        let _: NotebookList.Profile = try await request("explore.notebook.device", ["deviceId": device.id])
        notebookSelection = .latest
        try await reload()
    }

    func controlExploration(_ action: String, branchSequence: Int? = nil) async throws {
        struct Result: Decodable { let state: String }
        guard trusted, let entry = currentNotebook, let notebook else { throw HostFailure("Select an exploration.") }
        var params: [String: Any] = [
            "directory": entry.directory, "revision": notebook.revision, "scenario": notebook.scenario, "action": action
        ]
        params["branchSequence"] = branchSequence
        let _: Result = try await request("explore.notebook.control", params)
        try await reload()
    }

    func loadCoverage() async throws {
        let params = form.build.isEmpty ? [:] : ["buildId": form.build]
        coverage = try await request("map.coverage", params)
        evidence = nil
    }

    func inspectEvidence(_ id: String) async throws {
        evidence = try await request("map.evidence", ["evidenceId": id])
    }

    func observe() async throws {
        guard form.mode == "blackbox" else { throw HostFailure("blackbox-required") }
        var params: [String: Any] = ["mode": form.mode]
        if !form.endpoint.isEmpty { params[form.connection] = form.endpoint }
        if form.connection == "vmUrl" { form.endpoint = "" }
        let result: Refresh = try await request("map.refresh", params)
        try await reload()
        notice = "Observation saved · \(result.newPendingCount) new changes"
    }

    func compare() async throws {
        preview = nil
        guard let map else { throw HostFailure("Refresh the map first.") }
        let ids = selection
        let result: ReviewPreview = try await request("map.preview", [
            "contextKey": map.contextKey, "selection": ids.sorted(), "confirmRetirement": confirmRetirement
        ])
        guard self.map?.matches(map) == true, ids == selection, ids == Set(result.changes.map(\.id)) else { throw HostFailure("Selection changed.") }
        preview = result
    }

    func approve() async throws {
        guard let preview else { throw HostFailure("Preview the selection first.") }
        self.preview = nil
        do {
            let receipt: Receipt = try await request("map.apply", ["previewId": preview.previewId, "approved": true])
            guard receipt.status == "applied" else { throw HostFailure("Review blocked.") }
            selection = []
            try await reload()
            notice = "Applied \(preview.changes.count) changes to the local App Map."
        } catch {
            if ["stale-preview", "project-conflict"].contains(error.localizedDescription) { try retainConflict(preview) }
            try? await reload()
            throw error
        }
    }

    func discard() async throws {
        guard let map else { throw HostFailure("Refresh the map first.") }
        let result: Receipt = try await request("map.discard", ["contextKey": map.contextKey, "selection": selection.sorted()])
        guard result.status == "discarded" else { throw HostFailure("Discard blocked.") }
        selection = []
        try await reload()
        notice = "Discarded local proposals. Evidence retained."
    }

    func loadHistory(_ surface: String) async throws {
        history = nil
        history = try await request("map.history", ["surface": surface])
    }

    func clearPlan() {
        sourcePlan = nil
        form.planID = ""
        form.candidates = []
    }

    func analyzeSource(shareSource: Bool) async throws {
        clearPlan()
        let plan: SourcePlanViewData = try await request("explore.plan", ["shareSource": shareSource])
        sourcePlan = plan
        if let id = plan.planId {
            try await loadPlan(id)
        }
    }

    func loadPlan(_ id: String) async throws {
        let plan: SourcePlanViewData = try await request("map.plan", ["planId": id])
        sourcePlan = plan
        form.planID = id
        form.build = plan.revision
        form.candidates = []
        if !plan.scenarios.contains(form.scenario) { form.scenario = plan.scenarios.first ?? "" }
    }

    var awaitingSourceReview: Bool {
        form.scope == "app" && sourcePlan != nil && sourcePlan?.map == nil
    }

    func start() async throws {
        guard form.valid, !awaitingSourceReview, task?.active != true else { throw HostFailure("Check the task settings.") }
        let params = form.params
        if form.connection == "vmUrl" { form.endpoint = "" }
        let next: RobotTask = try await request(form.scope == "replay" ? "task.replay" : "task.start", params)
        try accept(next, replacing: true)
        ownsTask = true
        form.requestKey = UUID().uuidString
    }

    func attach() async throws {
        let id = attachID.trimmingCharacters(in: .whitespacesAndNewlines)
        let next: RobotTask = try await request("task.snapshot", ["taskId": id])
        guard id == next.taskId else { throw HostFailure("Task mismatch.") }
        if task?.taskId != id { ownsTask = false }
        try accept(next, replacing: task?.taskId != id || task?.state == .lost)
    }

    func syncTask(_ method: String = "task.snapshot") async throws {
        guard let task else { return }
        let next: RobotTask
        do {
            next = try await request(method, [
                "taskId": task.taskId, "runId": task.runId, "sessionId": task.sessionId
            ])
        } catch let error as HostFailure where error.reason == "TASK_UNAVAILABLE" {
            self.task?.state = .lost
            self.task?.reason = "Check the worktree and reconnect by ID."
            throw error
        }
        try accept(next, replacing: false)
        if !next.active {
            try await reload()
            try await loadCoverage()
        }
    }

    private func accept(_ next: RobotTask, replacing: Bool) throws {
        guard next.projectId == projectId else { throw HostFailure("Project mismatch.") }
        if !replacing, let task {
            guard next.taskId == task.taskId, next.runId == task.runId, next.sessionId == task.sessionId
            else { throw HostFailure("Task changed. Reconnect by ID.") }
            if next.state == .lost {
                self.task?.state = .lost
                self.task?.reason = next.reason
                return
            }
            guard task.active, next.seq >= task.seq else { return }
        }
        task = next
        lastSessionID = next.sessionId
        UserDefaults.standard.set(next.sessionId, forKey: "studio.session.\(projectId)")
        attachID = next.taskId
    }

    func finish() async {
        await appRuns.finish()
        var failures = [String]()
        do { try saveWorkspace() } catch { failures.append(error.localizedDescription) }
        if ownsTask, task?.active == true {
            do { try await syncTask("task.cancel") } catch { failures.append(error.localizedDescription) }
        }
        if notebook?.state == "running" || notebook?.state == "paused" {
            do { try await controlExploration("stop") } catch { failures.append(error.localizedDescription) }
        }
        await host?.detach()
        close()
        if !failures.isEmpty { NSAlert(error: HostFailure(failures.joined(separator: "\n"))).runModal() }
    }

    // A periodic snapshot also covers a missed notification or a busy UI during delivery.
    func monitor() async {
        await perform { try await connect() }
        while !Task.isCancelled {
            do { try await Task.sleep(for: .seconds(3)) } catch { return }
            guard online else { continue }
            if currentDevice?.kind == "physical" || shell.resource == .devices {
                await browser.scanDevices(self)
            } else {
                await browser.scanProjectSimulators(self, refresh: false)
            }
            guard !busy else { continue }
            await appRuns.refreshIfNeeded(self)
            let directory = root.appending(path: ".fliwright")
            let files = await Task.detached(priority: .utility) {
                StudioProject.revisions(in: directory)
            }.value
            guard !Task.isCancelled else { return }
            if let fileRevision, fileRevision != files {
                await browser.refresh(self)
            }
            fileRevision = files
            if hasConflicts { hasConflicts = MapRecovery(root: root, environment: environment).hasFiles }
            if task?.active == true { await refreshTask() }
            await refreshMap()
        }
    }
}

extension ProjectRuntime {
    func simulatorReadOnlyReason(for device: LocalDevice) -> String? {
        guard trusted, online else { return "Read-only preview" }
        return device.previewReadOnlyReason
    }
}
