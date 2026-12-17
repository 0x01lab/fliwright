import SwiftUI

struct ProjectWindow: View {
    @Bindable var shell: ProjectShell

    var runtime: ProjectRuntime?
    var openProject: (() -> Void)?
    @State private var live = LivePresentation.hidden
    @State private var searching = false
    @State private var confirmingTrust = false

    var body: some View {
        LiveWorkspace(runtime: runtime, presentation: $live) {
            workspace
        }
        .navigationTitle(shell.project.name)
        .canvasToolbarBackground(shell.resource == .map && live != .full)
        .safeAreaInset(edge: .top) {
            if let runtime, let notice = runtime.notice {
                HStack {
                    Text(notice).textSelection(.enabled)
                    Spacer()
                    Button("Dismiss", systemImage: "xmark") { runtime.notice = nil }.labelStyle(.iconOnly)
                }.padding(10).background(.bar)
            }
        }
        .toolbar {
            ToolbarItem(placement: .principal) {
                DestinationPicker(shell: shell, runtime: runtime) {
                    live = .hidden
                    shell.resource = .devices
                }
            }
            if let runtime {
                ToolbarItem {
                    Button("Live Run", systemImage: runtime.browser.running == nil ? "rectangle.righthalf.inset.filled" : "waveform") {
                        live = live == .hidden ? .side : .hidden
                    }.help("Live Run")
                }
                ToolbarItemGroup {
                    Button("Find resource", systemImage: "magnifyingglass") { live = .hidden; searching = true }.keyboardShortcut("k")
                    if runtime.browser.running != nil { ResourceAction(runtime, "cancel", "Stop run", "stop.fill") }
                    if runtime.browser.recording { ResourceAction(runtime, "stopRecording", "Stop recording", "stop.circle") }
                    if runtime.busy { ProgressView().controlSize(.small) }
                    if !runtime.online {
                        Button("Reconnect") { Task { await runtime.perform { try await runtime.connect() } } }
                            .disabled(runtime.busy)
                    } else {
                        if !runtime.trusted {
                            Button("Trust project…") { confirmingTrust = true }
                                .disabled(runtime.busy)
                        }
                        Button("Refresh", systemImage: "arrow.clockwise") {
                            Task { await runtime.perform {
                                await runtime.browser.refresh(runtime)
                                if shell.resource == .devices { await runtime.browser.scanDevices(runtime) }
                                try await runtime.reload()
                            } }
                        }.disabled(runtime.busy)
                    }
                }
            }
            ToolbarItemGroup {
                if let openProject {
                    Button("Open Project…", systemImage: "folder", action: openProject)
                        .help("Open Project…")
                }
                if runtime != nil {
                    Menu("Resources", systemImage: "square.grid.2x2") {
                        if shell.resource == .map {
                            Text("\(shell.snapshot.surfaces.count) pages · \(shell.snapshot.transitions.count) transitions")
                            Divider()
                        }
                        ForEach(Array(Resource.workspaces.enumerated()), id: \.element) { index, resource in
                            Button(resource.rawValue, systemImage: resource.icon) {
                                live = .hidden
                                shell.resource = resource
                            }
                            .keyboardShortcut(KeyEquivalent(Character(String(index + 1))))
                        }
                    }
                    .menuIndicator(.hidden)
                    .help("Resources")
                }
            }
        }
        .studioGlass()
        .onChange(of: runtime?.browser.batchStart) { _, id in
            if id != nil, live == .hidden { live = .side }
        }
        .onChange(of: runtime?.browser.deviceID) { old, id in
            guard let runtime else { return }
            if let id {
                runtime.form.connection = "deviceId"
                runtime.form.endpoint = id
            } else if runtime.form.connection == "deviceId", runtime.form.endpoint == old {
                runtime.form.endpoint = ""
            }
        }
        .frame(minWidth: 680, minHeight: 490)
        .sheet(isPresented: $searching) {
            if let runtime { ResourceSearch(runtime: runtime) }
        }
        .alert("Trust this project?", isPresented: $confirmingTrust) {
            Button("Trust project") {
                if let runtime { Task { await runtime.perform { try await runtime.open(trust: true) } } }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Allow Studio to load project code, run tests and scripts, operate a device and write approved resource and map changes for this window.\n\n\(runtime?.root.path ?? "")")
        }
        .task(id: shell.request?.requestId) {
            if let request = shell.request { await shell.inspect(request) }
        }
    }

    @ViewBuilder private var workspace: some View {
        if shell.resource == .map {
            CanvasHost(canvas: shell.canvas)
                .overlay(alignment: .bottomLeading) {
                    if !shell.snapshot.surfaces.isEmpty { ZoomControls(shell: shell).padding(14) }
                }
                .overlay {
                    if shell.snapshot.surfaces.isEmpty {
                        ContentUnavailableView {
                            Label("No recorded pages", systemImage: "map")
                        } actions: {
                            if runtime != nil { Button("Open Explore") { shell.resource = .explore } }
                        }
                    } else {
                        GeometryReader { space in
                            FloatingInspector(shell: shell, size: space.size)
                        }
                    }
                }
                .onExitCommand {
                    if shell.selection.kind != .none { shell.escape() }
                }
                .ignoresSafeArea(.container, edges: .top)
                .onAppear { if shell.viewport == nil { shell.canvas.perform(.fit) } }
                .onGeometryChange(for: CGSize.self, of: \.size) { _ in shell.canvasResized() }
        } else if let runtime {
            switch shell.resource {
            case .explore: RobotPanel(runtime: runtime)
            case .changes: MapReview(runtime: runtime)
            case .history:
                VStack(alignment: .leading) {
                    if !runtime.browser.runs.isEmpty {
                        @Bindable var browser = runtime.browser
                        Picker("History", selection: $browser.historyRunID) {
                            Text("Page history").tag(String?.none)
                            ForEach(browser.runs) { run in
                                Text("\(run.title) · \(run.state)").tag(Optional(run.id))
                            }
                        }
                        .padding(.horizontal)
                    }
                    historyContent(runtime)
                }
            case .files, .tests, .devices, .data, .flows:
                ResourceWorkspace(runtime: runtime, browser: runtime.browser)
            default: EmptyView()
            }
        } else {
            ContentUnavailableView {
                Label(shell.resource.rawValue, systemImage: shell.resource.icon)
            } description: {
                Text("Unavailable in the offline map preview.")
            } actions: {
                Button("Return to App Map") { shell.resource = .map }.keyboardShortcut(.cancelAction)
            }
        }
    }

    @ViewBuilder private func historyContent(_ runtime: ProjectRuntime) -> some View {
        if let run = runtime.browser.runs.first(where: { $0.id == runtime.browser.historyRunID }) {
            ScrollView {
                VStack(alignment: .leading) {
                    Text(run.title).font(.headline)
                    Text(run.state)
                    Text(verbatim: run.output).font(.body.monospaced()).textSelection(.enabled)
                }.frame(maxWidth: .infinity, alignment: .leading).padding()
            }
        } else { HistoryPanel(runtime: runtime) }
    }
}

private struct CanvasHost: NSViewRepresentable {
    let canvas: any CanvasSurface
    func makeNSView(context: Context) -> NSView { canvas.view }
    func updateNSView(_ view: NSView, context: Context) {}
}

private extension View {
    @ViewBuilder func canvasToolbarBackground(_ overCanvas: Bool) -> some View {
        let visibility: Visibility = overCanvas ? .hidden : .automatic
        if #available(macOS 15, *) {
            toolbarBackgroundVisibility(visibility, for: .windowToolbar)
        } else {
            toolbarBackground(visibility, for: .windowToolbar)
        }
    }
}
