import SwiftUI

@MainActor @Observable
final class ProjectRuntime {
    private struct Project: Decodable { let projectId: String; let trusted: Bool }
    private struct Receipt: Decodable { let status: String }
    private struct Refresh: Decodable { let newPendingCount: Int }

    let root: URL
    let shell: ProjectShell
    let browser = ResourceBrowser()
    private let environment: [String: String]
    private var host: HostConnection?
    private(set) var projectId = ""
    private(set) var trusted = false
    private(set) var online = false
    private(set) var busy = false
    private(set) var map: ReviewSnapshot?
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
    var selection = Set<String>() {
        didSet { preview = nil; confirmRetirement = false }
    }
    var confirmRetirement = false { didSet { preview = nil } }

    init(root: URL, environment: [String: String] = [:]) throws {
        self.root = root.resolvingSymlinksInPath()
        self.environment = environment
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
            default: message
            }
        }
    }

    func connect() async throws {
        close()
        let connection = HostConnection()
        host = connection
        connection.disconnected = { [weak self, weak connection] in
            guard let self, self.host === connection else { return }
            self.online = false
            self.browser.reset()
            self.preview = nil
            self.notice = "Connection interrupted. Reconnect to check the current state."
        }
        connection.event = { [weak self, weak connection] event in
            guard let self, self.host === connection, self.task?.needsSnapshot(event) == true else { return }
            Task { await self.perform { try await self.syncTask() } }
        }
        try await connection.start(environment: environment)
        guard host === connection else { connection.close(); throw HostFailure("Replaced while connecting") }
        do { try await open(trust: trusted) }
        catch { connection.close(); throw error }
        online = true
        await browser.refresh(self)
        if task?.active == true {
            do { try await syncTask() } catch { notice = error.localizedDescription }
        }
        try await reload()
    }

    func open(trust: Bool) async throws {
        guard let host else { throw HostFailure("Reconnect to Studio Host.") }
        let project: Project = try await host.call("project.open", ["path": root.path, "trusted": trust])
        guard self.host === host, projectId.isEmpty || projectId == project.projectId else { throw HostFailure("Project changed.") }
        projectId = project.projectId
        trusted = project.trusted
        if online { await browser.refresh(self) }
        if !trusted && form.mode == "whitebox" { form.mode = "" }
    }

    func close() {
        browser.reset()
        host?.close()
        host = nil
        online = false
        preview = nil
    }

    func request<Result: Decodable>(_ method: String, _ params: [String: Any] = [:]) async throws -> Result {
        guard online, let host else { throw HostFailure("Reconnect to Studio Host.") }
        let access = mode
        let result: Result = try await host.call(method, params.merging(["projectId": projectId, "mode": access]) { value, _ in value })
        guard access == mode else { throw HostFailure("Access mode changed.") }
        guard self.host === host else { throw HostFailure("Replaced host while requesting \(method)") }
        return result
    }

    func reload() async throws {
        let next: ReviewSnapshot
        do { next = try await request("map.snapshot") }
        catch {
            preview = nil
            history = nil
            throw error
        }
        if let map, !next.matches(map) {
            if preview != nil { notice = "Map changed. Compare the changes again before applying." }
            selection = map.contextKey == next.contextKey ? selection.intersection(next.pending.map(\.id)) : []
            history = nil
        }
        if map?.matchesCanvas(next) != true {
            let source = try next.source(projectId: projectId, revision: shell.snapshot.revision + 1)
            shell.replaceMap(source)
        }
        map = next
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
        let result: Refresh = try await request("map.refresh", ["vmUrl": form.endpoint, "mode": form.mode])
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
            notice = "Applied \(preview.changes.count) changes to .fliwright/app-map."
        } catch {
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
        let next: RobotTask = try await request(form.scope == "replay" ? "task.replay" : "task.start", form.params)
        try accept(next, replacing: true)
        form.requestKey = UUID().uuidString
    }

    func attach() async throws {
        let id = attachID.trimmingCharacters(in: .whitespacesAndNewlines)
        let next: RobotTask = try await request("task.snapshot", ["taskId": id])
        guard id == next.taskId else { throw HostFailure("Task mismatch.") }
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
        attachID = next.taskId
    }

    // A periodic snapshot also covers a missed notification or a busy UI during delivery.
    func monitor() async {
        await perform { try await connect() }
        while !Task.isCancelled {
            do { try await Task.sleep(for: .seconds(3)) } catch { return }
            guard online, !busy else { continue }
            if task?.active == true {
                do { try await syncTask() } catch { notice = error.localizedDescription }
            }
            if shell.resource != .explore {
                do { try await reload() } catch { notice = error.localizedDescription }
            }
        }
    }
}
