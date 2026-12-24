import SwiftUI

struct ResourceAction: View {
    let runtime: ProjectRuntime
    let action: String
    let title: String
    let icon: String

    init(_ runtime: ProjectRuntime, _ action: String, _ title: String, _ icon: String) {
        self.runtime = runtime
        self.action = action
        self.title = title
        self.icon = icon
    }

    private var unavailable: Bool {
        let browser = runtime.browser
        if !runtime.online || !runtime.trusted || runtime.busy { return true }
        if action == "stopRecording" || action == "cancel" { return false }
        if browser.running != nil || browser.recording || runtime.task?.active == true { return true }
        if action == "run" {
            return browser.selection?.test?.disabled == true || browser.collecting.contains(browser.selection?.path ?? "")
        }
        return browser.deviceID != nil
    }

    var body: some View {
        Button(title, systemImage: icon) {
            Task { await runtime.perform { try await runtime.browser.perform(action, runtime) } }
        }.disabled(unavailable)
    }
}

struct ResourceWorkspace: View {
    let runtime: ProjectRuntime
    @Bindable var browser: ResourceBrowser
    @State private var agentRequest: AgentRequest?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if runtime.shell.resource == .devices {
                deviceDetail
                    .task(id: runtime.trusted && runtime.online) { await browser.scanDevices(runtime) }
            } else {
                resourceMenu
                if let warning = browser.warning { Text(warning).foregroundStyle(.secondary) }
                if browser.asset?.kind.resource == runtime.shell.resource {
                    sourceContent
                } else {
                    ContentUnavailableView("Choose a file", systemImage: runtime.shell.resource.icon)
                }
            }
            if let message = browser.message, browser.asset?.kind.resource == runtime.shell.resource || runtime.shell.resource == .devices {
                HStack {
                    ScrollView { Text(message).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading) }
                        .frame(maxHeight: 72)
                    if let artifact = browser.artifact {
                        Button("Show in Finder") { NSWorkspace.shared.activateFileViewerSelecting([URL(filePath: artifact)]) }
                    }
                }
            }
        }
        .padding()
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .sheet(item: $agentRequest) { request in
            AgentRequestSheet(runtime: runtime, request: request)
        }
    }

    @ViewBuilder private var sourceContent: some View {
        if let error = browser.sourceError {
            ContentUnavailableView("Cannot open source", systemImage: "doc", description: Text(error))
        } else if browser.loading { ProgressView() }
        else if let asset = browser.asset, let document = browser.document {
            sourceHeader(asset)
            if asset.kind == .test, runtime.trusted {
                TestCaseList(runtime: runtime, asset: asset)
            }
            if let issue = asset.issue { Label(issue, systemImage: "exclamationmark.triangle") }
            SourcePreview(document: document, path: asset.path, selectedLine: browser.line)
                .id(document.revision)
                .id(browser.selection)
        } else { ContentUnavailableView("Select a resource", systemImage: "doc") }
    }

    private var resourceMenu: some View {
        let resource = runtime.shell.resource
        let kinds = AssetKind.allCases.filter { $0.resource == resource }
        return HStack {
            Menu(resource.rawValue, systemImage: resource.icon) {
                ForEach(kinds, id: \.self) { kind in
                    Section(kind.title) {
                        let files = browser.files.filter { $0.kind == kind }
                        if files.isEmpty { Text("No files") }
                        ForEach(files) { file in
                            Button(file.path) { read(AssetSelection(path: file.path)) }
                        }
                    }
                }
            }.fixedSize()
            if resource == .tests {
                Button("Virtual Users", systemImage: Resource.users.icon) { runtime.shell.resource = .users }
                    .help("Group test cases by virtual user")
            }
            Menu("New with Agent", systemImage: "plus") {
                ForEach(kinds, id: \.self) { kind in
                    Button("New in \(kind.title)…") { agentRequest = AgentRequest(kind: kind) }
                }
            }.fixedSize().disabled(!runtime.trusted || !runtime.online)
            if let asset = browser.asset, asset.kind.resource == resource {
                if asset.kind == .test {
                    Button("Collect test cases", systemImage: "arrow.clockwise") {
                        Task { await runtime.perform { try await browser.collect(asset, runtime) } }
                    }.disabled(!runtime.trusted || !runtime.online || runtime.busy || browser.collecting.contains(asset.path))
                }
                Spacer()
                Button("Reveal in Finder", systemImage: "folder") {
                    NSWorkspace.shared.activateFileViewerSelecting([runtime.root.appending(path: asset.path)])
                }.labelStyle(.iconOnly).help("Reveal in Finder")
            }
        }
    }

    private func read(_ selection: AssetSelection) {
        Task { await browser.read(selection, runtime) }
    }

    private var deviceDetail: some View {
        Form {
            if let warning = browser.deviceWarning { Text(warning).foregroundStyle(.secondary) }
            if browser.deviceID != nil {
                Button("Use Shared Session", systemImage: "link") { browser.selectDevice(nil) }
                    .disabled(browser.running != nil || browser.recording || runtime.busy)
            }
            if let device = browser.selectedDevice {
                Section(device.name) {
                    LabeledContent("System", value: "\(device.platform) \(device.osVersion ?? "") · \(device.kind)")
                    LabeledContent("Status", value: device.statusLabel)
                    if SimulatorCapture(device) != nil {
                        Button("View Simulator", systemImage: "iphone") { runtime.showSimulator(device) }
                    }
                    LabeledContent("Device ID", value: device.id).textSelection(.enabled)
                    Text("Run a test on this device, or choose Shared Session to attach to an already running app.")
                }
            } else {
                Section("Running Flutter app") {
                    if let app = runtime.observation.app {
                        LabeledContent("Connected", value: app.name)
                        LabeledContent("Session", value: app.id).textSelection(.enabled)
                    }
                    SecureField("Optional VM Service URL", text: $browser.endpoint)
                        .disabled(browser.recording || browser.running != nil || runtime.busy || !runtime.trusted)
                    HStack {
                        ResourceAction(runtime, "probe", "Check connection", "link")
                        Button("Clear target") { browser.endpoint = "" }
                            .disabled(browser.recording || browser.running != nil || runtime.busy)
                    }
                    HStack {
                        ResourceAction(runtime, "screenshot", "Screenshot", "camera")
                        ResourceAction(runtime, "longScreenshot", "Long screenshot", "rectangle.portrait")
                        ResourceAction(runtime, "record", "Record Flow", "record.circle")
                    }
                    Text("Leave blank to reuse the project’s running Flutter session. An address is used once to register a new session.")
                }
            }
            if !runtime.trusted { Text("Trust this project to discover physical devices and run tests.") }
        }.formStyle(.grouped)
    }

    private func sourceHeader(_ asset: ProjectAsset) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(browser.location).font(.callout.monospaced()).lineLimit(1).truncationMode(.middle).textSelection(.enabled)
                Spacer()
                Button("Copy source", systemImage: "doc.on.doc") {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(browser.document?.source ?? "", forType: .string)
                }.labelStyle(.iconOnly).help("Copy source")
                Button("Ask Agent…", systemImage: "sparkles") { agentRequest = AgentRequest(browser: browser) }.disabled(!runtime.trusted)
            }
            HStack {
                if asset.kind == .test, let test = browser.selection?.test {
                    Button("Entire file", systemImage: "doc") { read(AssetSelection(path: asset.path)) }
                    Text(test.title).lineLimit(1).help(test.title)
                } else if !asset.items.isEmpty {
                    Menu(browser.selection?.test?.title ?? browser.item ?? asset.title) {
                        Button("Entire file") { read(AssetSelection(path: asset.path)) }
                        Divider()
                        ForEach(asset.items.indices, id: \.self) { index in
                            Button(asset.items[index]) { read(AssetSelection(path: asset.path, index: index)) }
                        }
                    }.lineLimit(1)
                } else {
                    Text(asset.title).lineLimit(1).help(asset.title)
                }
                Spacer()
                switch asset.kind {
                case .script, .test:
                    ResourceAction(runtime, "run", asset.kind == .script ? "Run script" : browser.selection?.test == nil ? "Run file" : "Run test", "play")
                case .http:
                    ResourceAction(runtime, "routes", "Status", "checkmark.circle")
                    if browser.selection?.index != nil {
                        ResourceAction(runtime, "apply", "Apply rule", "play")
                        ResourceAction(runtime, "remove", "Stop rule", "stop")
                    }
                case .ws:
                    ResourceAction(runtime, "apply", "Apply profile", "play")
                    if browser.selection?.index != nil { ResourceAction(runtime, "push", "Push", "paperplane") }
                    ResourceAction(runtime, "calls", "Calls", "list.bullet")
                    ResourceAction(runtime, "remove", "Clear rules", "stop")
                case .form:
                    ResourceAction(runtime, "analyze", "Analyze", "magnifyingglass")
                    ResourceAction(runtime, "fill", "Fill form", "text.cursor")
                case .flow:
                    ResourceAction(runtime, "record", "Record Flow", "record.circle")
                    Button("Generate test…") { agentRequest = AgentRequest(browser: browser, generate: true) }.disabled(!runtime.trusted)
                case .support: Text("Declaration only").foregroundStyle(.secondary)
                }
            }
            if !runtime.trusted { Text("Trust the project to run actions or prepare an Agent request.").foregroundStyle(.secondary) }
            else if [.http, .ws, .form, .flow].contains(asset.kind), browser.deviceID != nil {
                Button("Choose Shared Session in Devices…") {
                    browser.selectDevice(nil)
                    runtime.shell.resource = .devices
                }.disabled(browser.running != nil || browser.recording)
            }
        }
    }

}

struct AgentRequest: Identifiable {
    let id = UUID()
    let location: String
    let kind: AssetKind?
    let path: String?
    let document: AssetDocument?
    let generate: Bool

    @MainActor init(browser: ResourceBrowser, generate: Bool = false) {
        location = browser.agentContext
        kind = nil
        path = browser.asset?.path
        document = browser.document
        self.generate = generate
    }

    init(kind: AssetKind) {
        location = "New file in \(kind.title)"
        self.kind = kind
        path = nil
        document = nil
        generate = false
    }
}

struct AgentRequestSheet: View {
    private struct Proposal: Decodable {
        let id: String
        let path, source: String?
        let create: Bool?
    }

    let runtime: ProjectRuntime
    let request: AgentRequest
    @State private var name = ""
    @State private var instruction: String
    @State private var proposal: Proposal?
    @State private var sending = false
    @State private var applying = false
    @State private var errorMessage: String?
    @State private var review = ""
    @Environment(\.dismiss) private var dismiss

    init(runtime: ProjectRuntime, request: AgentRequest) {
        self.runtime = runtime
        self.request = request
        _instruction = State(initialValue: request.generate ? "Generate a Vitest test for this flow with a named scenario and explicit assertions." : "")
    }

    private var invalid: Bool {
        instruction.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
            (request.kind != nil && name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
    }

    var body: some View {
        @Bindable var runtime = runtime
        VStack(alignment: .leading, spacing: 12) {
            Text(proposal?.source == nil ? "Ask Agent" : "Review proposed changes").font(.headline)
            Text(proposal?.path ?? request.location).font(.callout.monospaced()).textSelection(.enabled)
            if proposal?.source != nil {
                ScrollView([.horizontal, .vertical]) {
                    Text(verbatim: review).font(.body.monospaced()).fixedSize().textSelection(.enabled)
                }.frame(width: 690, height: 390)
            } else if sending {
                ProgressView("Waiting for \(runtime.form.agent)…").controlSize(.small)
            } else {
                if request.kind != nil { TextField("File name without extension", text: $name) }
                TextField("Describe the change", text: $instruction, axis: .vertical).lineLimit(4...10)
                Picker("Agent", selection: $runtime.form.agent) {
                    Text("Codex").tag("codex")
                    Text("Claude").tag("claude")
                }
                Text(request.kind == nil
                     ? "Sending shares this entire file, its location and your instructions with the selected Agent. Check for sensitive content first. You review changes before they are written."
                     : "Sending shares the proposed file name and your instructions with the selected Agent. You review the file before it is created.")
                    .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
            if let errorMessage { Text(errorMessage).foregroundStyle(.secondary).textSelection(.enabled) }
            HStack {
                Spacer()
                Button(proposal?.source == nil ? "Cancel" : "Discard") { dismiss() }
                    .keyboardShortcut(.cancelAction).disabled(applying)
                if let proposal, proposal.source != nil {
                    Button("Approve and write") { Task { await approve(proposal) } }.disabled(applying)
                } else if !sending {
                    Button("Copy request") {
                        NSPasteboard.general.clearContents()
                        NSPasteboard.general.setString([request.location, name, instruction].filter { !$0.isEmpty }.joined(separator: "\n"), forType: .string)
                        dismiss()
                    }.disabled(invalid)
                    Button("Send to Agent") { sending = true }.disabled(invalid || !runtime.online || !runtime.trusted)
                }
            }
        }
        .frame(width: proposal?.source == nil ? 470 : 690, alignment: .leading).padding()
        .interactiveDismissDisabled(applying)
        .task(id: sending) { if sending { await send() } }
        .onDisappear { if let proposal { discard(proposal) } }
    }

    private func discard(_ item: Proposal) {
        Task { let _: Proposal? = try? await runtime.request("proposal.discard", [ "id": item.id]) }
    }

    private func send() async {
        errorMessage = nil
        defer { sending = false }
        var params: [String: Any] = ["location": request.location, "generate": request.generate,
            "instruction": instruction, "provider": runtime.form.agent, "shareSource": true]
        if let kind = request.kind {
            params["kind"] = kind.rawValue
            params["name"] = name
        } else if let path = request.path, let document = request.document {
            params["path"] = path
            params["revision"] = document.revision
        } else { return }
        do {
            let job: Proposal = try await runtime.request("proposal.start", params)
            proposal = job
            while true {
                try await Task.sleep(for: .milliseconds(500))
                let result: Proposal = try await runtime.request("proposal.status", [ "id": job.id])
                try Task.checkCancellation()
                guard let source = result.source else { continue }
                review = Self.diff(original: result.create == true ? "" : request.document?.source ?? "", updated: source)
                proposal = result
                return
            }
        } catch {
            if let proposal { discard(proposal) }
            proposal = nil
            errorMessage = error.localizedDescription == "agent-unavailable" ? "Check the Agent CLI installation and sign-in, or copy this request." : error.localizedDescription
        }
    }

    private func approve(_ item: Proposal) async {
        applying = true
        defer { applying = false }
        do {
            let result: Proposal = try await runtime.request("proposal.approve", [ "approved": true, "id": item.id])
            proposal = nil
            let browser = runtime.browser
            await browser.refresh(runtime)
            if result.create == true, let file = browser.files.first(where: { $0.path == result.path }) {
                runtime.shell.resource = file.kind.resource
                await browser.read(AssetSelection(path: file.path), runtime)
            }
            dismiss()
        } catch {
            errorMessage = error.localizedDescription == "resource-changed" ? "The original changed. Discard this proposal and refresh the file." : error.localizedDescription
        }
    }

    static func diff(original: String, updated: String) -> String {
        let before = original.isEmpty ? [] : original.components(separatedBy: "\n")
        let after = updated.components(separatedBy: "\n")
        if before.count + after.count > 3000 { return "Before\n\(original)\n\nAfter\n\(updated)" }
        let changes = after.difference(from: before)
        var removed = Set<Int>(), added = Set<Int>()
        for change in changes {
            switch change {
            case .remove(let offset, _, _): removed.insert(offset)
            case .insert(let offset, _, _): added.insert(offset)
            }
        }
        var i = 0, j = 0, lines: [String] = []
        while i < before.count || j < after.count {
            if removed.contains(i) { lines.append("- " + before[i]); i += 1 }
            else if added.contains(j) { lines.append("+ " + after[j]); j += 1 }
            else { lines.append("  " + after[j]); i += 1; j += 1 }
        }
        return lines.joined(separator: "\n")
    }
}
