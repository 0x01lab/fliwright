import SwiftUI

struct SourcePlanViewData: Decodable {
    struct Page: Decodable, Identifiable { let id, location: String }
    struct Entry: Decodable, Identifiable { let id, candidateId, path: String; let line: Int; let key: String? }
    struct Step: Decodable { let entryId, name, scenario, status: String }
    struct Coverage: Decodable {
        let pages, plannedPages, entries, scheduled, excluded, unassigned: Int
    }
    struct Destination: Decodable {
        let name, status: String
        let pageIds: [String]
        var explanation: String {
            switch status {
            case "no-known-entry": "No source entry found"
            case "no-exact-key": "Entry needs a stable key"
            case "unassigned": "Awaiting review"
            case "unobserved": "Planned control not seen"
            case "located": "Located, awaiting execution"
            case "attempted": "Attempted, destination unconfirmed"
            case "excluded": "Entries excluded by review"
            case "retargeted": "Review assigned another destination"
            default: status
            }
        }
    }
    struct Report: Decodable {
        let visited, reached: Int
        let steps: [Step]
        let pages: [Destination]
        let coverage: Coverage
    }
    let pages: [Page]
    let entries: [Entry]
    let revision: String
    let planId, reason: String?
    let map: Report?
    var scenarios: [String] { Set(map?.steps.map(\.scenario) ?? []).sorted() }
}

struct RobotForm {
    var requestKey = UUID().uuidString
    var connection = "vmUrl"
    var endpoint = ""
    var scenario = ""
    var build = ""
    var mode = ""
    var strategy = "robot"
    var agent = "codex"
    var agentCommand: String?
    var modelBudget = 4
    var scope = "app"
    var destination = ""
    var actions = ""
    var planID = ""
    var candidates = Set<String>()
    var steps = 32
    var seconds = 60
    var noNew = 5
    var samples = 3
    var scrolls = 3

    var targeted: Bool { ["surface", "target", "branch", "replay"].contains(scope) }
    var valid: Bool {
         ["blackbox", "whitebox"].contains(mode) && (0...100).contains(modelBudget) && [endpoint, scenario, build, targeted ? destination : scope].allSatisfy {
            !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        } && (1...1000).contains(steps) && (1...3600).contains(seconds) && noNew > 0 && samples >= 0 && scrolls >= 0
    }
    var params: [String: Any] {
        var input: [String: Any] = ["requestKey": requestKey, "mode": mode, "strategy": strategy,
            "scenario": scenario, "buildId": build, "scope": scope, "maxSteps": steps, "maxMs": seconds * 1000,
            "maxNoNew": noNew, "maxSamples": samples, "maxScrolls": scrolls,
            "allowAction": actions.split { $0.isWhitespace || $0 == "," }.map(String.init)]
        if mode == "whitebox", scope == "app", !planID.isEmpty {
            input["planId"] = planID
            input["allowCandidate"] = candidates.sorted()
        }
        if scope == "replay" {
            input.removeValue(forKey: "scope")
            input["surface"] = destination
            input["strategy"] = "robot"
        } else {
            if targeted { input[scope] = destination }
            if strategy != "robot" {
                input["modelBudget"] = modelBudget
                input["agent"] = agent
                input["agentCommand"] = agentCommand
            }
        }
        if connection == "sessionId" { return ["input": input, "sessionId": endpoint] }
        input[connection] = endpoint
        return ["input": input]
    }
}

struct RobotTask: Decodable {
    struct Plan: Decodable {
        struct Frame: Decodable { let screenshot: String? }
        let planId: String
        let frames: [Frame]
    }
    let plan: Plan?
    struct Limits: Decodable {
        let maxSteps, maxMs, maxNoNew, maxScrolls, maxSamples, concurrency, modelBudget: Int
    }
    struct Item: Decodable { let key, actionId: String; let reason: String? }
    struct Attempt: Decodable, Identifiable { let id, actionId, outcome: String; let evidenceId: String? }
    struct Location: Decodable { let surfaceId: String }
    let projectId, taskId, runId, sessionId, scope, scenario, buildId: String
    struct Decision: Decodable {
        struct Suggestion: Decodable { let kind, actionId: String; let value: String? }
        let status: String
        let suggestions: [Suggestion]
    }
    let decisions: [Decision]?
    let mode, strategy: String
    let limits: Limits
    let seq, steps, elapsedMs, newPendingCount: Int
    let lastTrusted: Location?
    let inFlight: String?
    let blocked, pending, unattempted: [Item]
    let attempts: [Attempt]
    let allowAction, unresolved: [String]
    var state: HostProtocol.TaskEvent.State
    var reason: String?
    var active: Bool { ![.cancelled, .failed, .completed, .lost].contains(state) }

    func needsSnapshot(_ event: HostProtocol.TaskEvent) -> Bool {
        active && projectId == event.projectId && taskId == event.taskId && runId == event.runId &&
        (event.seq > seq || event.state == .lost)
    }
}

struct RobotPanel: View {
    @Bindable var runtime: ProjectRuntime

    var body: some View {
        Form {
            if let task = runtime.task { progress(task) }
            CoveragePanel(runtime: runtime)
            if runtime.task?.active != true {
                Section("Connect to an existing task") {
                    HStack {
                        TextField("Task ID", text: $runtime.attachID)
                        Button("Connect") { Task { await runtime.perform { try await runtime.attach() } } }
                            .disabled(runtime.attachID.isEmpty)
                    }
                }
                creation.disabled(!runtime.trusted)
            }
        }
        .formStyle(.grouped)
        .disabled(!runtime.online || runtime.busy)
    }

    @ViewBuilder private var creation: some View {
        Section("New exploration") {
            Picker("Connection", selection: $runtime.form.connection) {
                Text("VM Service").tag("vmUrl")
                Text("Device ID").tag("deviceId")
                Text("Session ID").tag("sessionId")
            }.onChange(of: runtime.form.connection) {
                runtime.form.endpoint = runtime.form.connection == "deviceId" ? runtime.browser.deviceID ?? "" : ""
            }
            if runtime.form.connection == "vmUrl" {
                HStack {
                    SecureField("VM Service URL", text: $runtime.form.endpoint, prompt: Text("HTTP or WebSocket URL"))
                    Button("Observe page") { Task { await runtime.perform { try await runtime.observe() } } }
                        .disabled(runtime.form.endpoint.isEmpty || runtime.form.mode != "blackbox")
                }
            } else {
                TextField(runtime.form.connection == "sessionId" ? "Session ID" : "Device ID", text: $runtime.form.endpoint)
            }
            Picker("Access mode", selection: $runtime.form.mode) {
                Text("Choose mode…").tag("")
                Text("Blackbox").tag("blackbox")
                Text("Whitebox · Analyze project source").tag("whitebox")
            }.onChange(of: runtime.form.mode) {
                Task { await runtime.perform { try await runtime.reload() } }
            }
            if runtime.form.scope != "replay" {
                Picker("Strategy", selection: $runtime.form.strategy) {
                    Text("Robot").tag("robot")
                    Text("Hybrid").tag("hybrid")
                    Text("Agent").tag("agent")
                }
                if runtime.form.strategy != "robot" {
                    TextField("Model calls (0–100)", value: $runtime.form.modelBudget, format: .number)
                }
            }
            if runtime.form.scope != "replay" && (runtime.form.strategy != "robot" || (runtime.form.mode == "whitebox" && runtime.form.scope == "app")) {
                Picker("Agent", selection: $runtime.form.agent) {
                    Text("Codex").tag("codex")
                    Text("Claude").tag("claude")
                }
            }
            if runtime.form.mode == "whitebox" && runtime.form.scope == "app" {
                SourcePlanControls(runtime: runtime)
            }
            if let plan = runtime.sourcePlan, runtime.form.scope == "app", !plan.scenarios.isEmpty {
                Picker("Named scenario", selection: $runtime.form.scenario) {
                    ForEach(plan.scenarios, id: \.self) { Text($0).tag($0) }
                }.onChange(of: runtime.form.scenario) { runtime.form.candidates = [] }
            } else {
                TextField("Named scenario", text: $runtime.form.scenario)
            }
            TextField("Build ID", text: $runtime.form.build)
            Picker("Scope", selection: $runtime.form.scope) {
                ForEach(["app", "surface", "target", "branch", "impacted", "replay"], id: \.self) { Text($0.capitalized).tag($0) }
            }
            if runtime.form.targeted {
                TextField(runtime.form.scope == "branch" ? "Branch or action ID" : runtime.form.scope == "replay" ? "Destination surface ID" : "\(runtime.form.scope.capitalized) ID",
                          text: $runtime.form.destination)
            }
            TextField("Allowed action IDs", text: $runtime.form.actions, prompt: Text("Comma separated"), axis: .vertical)
            Text("Exploration prepares the scenario and can tap or scroll only permitted actions. Leave the list empty to review candidates first.")
                .font(.callout).foregroundStyle(.secondary)
        }
        Section("Limits") {
            TextField("Steps (1–1,000)", value: $runtime.form.steps, format: .number)
            TextField("Seconds (1–3,600)", value: $runtime.form.seconds, format: .number)
            TextField("Consecutive steps without new items", value: $runtime.form.noNew, format: .number)
            TextField("Scrolls", value: $runtime.form.scrolls, format: .number)
            TextField("List samples", value: $runtime.form.samples, format: .number)
            Button("Start task", systemImage: "play.fill") { Task { await runtime.perform { try await runtime.start() } } }
                .studioGlass(prominent: true).disabled(!runtime.form.valid || runtime.awaitingSourceReview)
        }
    }

    @ViewBuilder private func progress(_ task: RobotTask) -> some View {
        Section("\(task.strategy.capitalized) · \(task.mode.capitalized) · \(task.scenario) · \(task.scope) · \(task.buildId)") {
            HStack {
                Label(task.state.rawValue.capitalized, systemImage: task.active ? "figure.walk" : "stop.circle")
                    .font(.headline)
                if let reason = task.reason { Text(reason).foregroundStyle(.secondary) }
                Spacer()
                if task.active && task.state != .stopping {
                    Button(task.state == .paused ? "Resume" : "Pause") {
                        Task { await runtime.perform { try await runtime.syncTask(task.state == .paused ? "task.resume" : "task.pause") } }
                    }.disabled(!runtime.trusted)
                    Button("Cancel task", role: .destructive) {
                        Task { await runtime.perform { try await runtime.syncTask("task.cancel") } }
                    }.disabled(!runtime.trusted)
                }
            }
            ProgressView(value: Double(task.steps), total: Double(task.limits.maxSteps))
            Text("\(task.steps)/\(task.limits.maxSteps) steps · \(task.elapsedMs)/\(task.limits.maxMs) ms · \(task.newPendingCount) new changes · Event \(task.seq)")
                .monospacedDigit()
            Text("Queued \(task.unattempted.count) · Blocked \(task.blocked.count) · Awaiting permission \(task.pending.count)")
            if let plan = task.plan {
                LabeledContent("Source plan", value: plan.planId)
                let paths = Set(plan.frames.compactMap(\.screenshot)).sorted()
                DisclosureGroup("Screenshots · \(paths.count)") {
                    ForEach(paths, id: \.self) { path in
                        Link(URL(filePath: path).lastPathComponent, destination: URL(filePath: path))
                    }
                }
            }
            if let last = task.lastTrusted { LabeledContent("Last trusted page", value: last.surfaceId) }
            if let action = task.inFlight { LabeledContent("In flight", value: action) }
            LabeledContent("Task ID", value: task.taskId)
            DisclosureGroup("Session and permissions") {
                LabeledContent("Run ID", value: task.runId)
                LabeledContent("Session ID", value: task.sessionId)
                Text("Concurrency \(task.limits.concurrency) · Model budget \(task.limits.modelBudget) · Scrolls \(task.limits.maxScrolls) · Samples \(task.limits.maxSamples) · No new items \(task.limits.maxNoNew)")
                Text("Allowed actions · \(task.allowAction.joined(separator: ", "))")
            }
            if !task.pending.isEmpty || !task.blocked.isEmpty || !task.unresolved.isEmpty {
                DisclosureGroup("Review before starting a new task") {
                    ForEach(task.pending + task.blocked, id: \.key) { item in
                        LabeledContent(item.reason ?? "Pending", value: item.actionId)
                    }
                    ForEach(task.unresolved, id: \.self) { Text("Unresolved · \($0)") }
                }
            }
            if let decisions = task.decisions, !decisions.isEmpty {
                DisclosureGroup("Model calls · \(decisions.count)") {
                    ForEach(decisions.indices, id: \.self) { index in
                        let decision = decisions[index]
                        Text(decision.status)
                        ForEach(decision.suggestions.indices, id: \.self) { offset in
                            let item = decision.suggestions[offset]
                            Text("\(item.kind) · \(item.actionId) \(item.value ?? "")")
                        }
                    }
                }
            }
            if !task.attempts.isEmpty {
                DisclosureGroup("Attempts and evidence") {
                    ForEach(task.attempts) { attempt in
                        VStack(alignment: .leading) {
                            Text("\(attempt.outcome) · \(attempt.actionId)")
                            if let id = attempt.evidenceId {
                                Button(id) { Task { await runtime.perform { try await runtime.inspectEvidence(id) } } }
                                    .font(.caption.monospaced())
                            }
                        }
                    }
                }
            }
            if task.active { Text("Closing this window leaves the task running. Save the task ID to reconnect.").foregroundStyle(.secondary) }
        }.textSelection(.enabled)
    }
}

private struct SourcePlanControls: View {
    @Bindable var runtime: ProjectRuntime
    @State private var confirmSharing = false
    @State private var savedID = ""

    var body: some View {
        HStack {
            Button("Index pages") {
                Task { await runtime.perform { try await runtime.analyzeSource(shareSource: false) } }
            }
            Button("Review with Agent…") { confirmSharing = true }
                .confirmationDialog("Send source excerpts, routes and scenario names to \(runtime.form.agent)?", isPresented: $confirmSharing) {
                    Button("Send and review") {
                        Task { await runtime.perform { try await runtime.analyzeSource(shareSource: true) } }
                    }
                }
        }
        HStack {
            TextField("Saved plan ID", text: $savedID)
            Button("Load plan") {
                Task { await runtime.perform { try await runtime.loadPlan(savedID) } }
            }.disabled(savedID.isEmpty)
        }
        if let plan = runtime.sourcePlan {
            DisclosureGroup("\(plan.pages.count) candidate pages · \(plan.entries.count) entries") {
                ForEach(plan.pages) { Text($0.location) }
            }
            if let reason = plan.reason { Text(reason).foregroundStyle(.secondary) }
            if plan.map == nil {
                Text("Review with Agent or load a reviewed plan before starting.")
                Button("Clear inventory") { runtime.clearPlan() }
            }
            if let report = plan.map {
                LabeledContent("Plan ID", value: runtime.form.planID).textSelection(.enabled)
                let coverage = report.coverage
                Text("\(report.visited) of \(coverage.pages) pages visited · \(coverage.plannedPages) targeted")
                Text("\(report.reached) of \(report.steps.count) planned steps reached their destination")
                Text("\(coverage.scheduled) of \(coverage.entries) entries planned · \(coverage.unassigned) awaiting review · \(coverage.excluded) excluded")
                    .foregroundStyle(.secondary)
                if report.visited < coverage.pages {
                    DisclosureGroup("Unvisited pages (\(coverage.pages - report.visited))") {
                        ForEach(report.pages.filter { $0.status != "visited" }, id: \.pageIds) { page in
                            LabeledContent(page.name, value: page.explanation)
                        }
                    }
                }
                DisclosureGroup("Approve exact source keys for this scenario") {
                    ForEach(report.steps.filter { $0.scenario == runtime.form.scenario }, id: \.entryId) { step in
                        if let entry = plan.entries.first(where: { $0.id == step.entryId }) {
                            Toggle(isOn: Binding(get: { runtime.form.candidates.contains(entry.candidateId) }, set: { selected in
                                if selected { runtime.form.candidates.insert(entry.candidateId) }
                                else { runtime.form.candidates.remove(entry.candidateId) }
                            })) {
                                Text("\(step.name) · \(step.status)")
                                Text("\(entry.key ?? "Needs runtime approval") · \(entry.path):\(entry.line)")
                            }.disabled(entry.key == nil || entry.key?.contains("*") == true)
                        }
                    }
                }
                HStack {
                    Button("Refresh plan") { Task { await runtime.perform { try await runtime.loadPlan(runtime.form.planID) } } }
                    Button("Clear plan") { runtime.clearPlan() }
                }
            }
        }
    }
}
