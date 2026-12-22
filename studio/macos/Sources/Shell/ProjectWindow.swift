import SwiftUI

struct ProjectWindow: View {
    @Bindable var shell: ProjectShell

    var runtime: ProjectRuntime?
    var openProject: (() -> Void)?
    @State private var live = LivePresentation.hidden
    @Environment(\.scenePhase) private var phase
    @State private var searching = false
    @State private var managingSimulators = false
    @State private var confirmingTrust = false

    private enum WorkspaceLayout: Hashable { case resource(Resource), split, simulator }

    private var layout: Binding<WorkspaceLayout> {
        Binding {
            switch live {
            case .hidden: .resource(shell.resource)
            case .side: .split
            case .full: .simulator
            }
        } set: { selection in
            switch selection {
            case .resource(let resource):
                shell.resource = resource
                live = .hidden
            case .split: live = .side
            case .simulator: live = .full
            }
        }
    }

    var body: some View {
        LiveWorkspace(runtime: runtime, browser: shell.browser, presentation: $live) {
            workspace
        }
        .navigationTitle(shell.project.name)
        .canvasToolbarBackground()
        .background(CanvasWindowStyle())
        .overlay(alignment: .top) {
            if let runtime, let notice = runtime.notice, live != .full || runtime.sessionNotice == nil {
                ProjectToast(message: notice, session: runtime.sessionNotice) { runtime.notice = nil }
                    .padding(12)
            }
        }
        .safeAreaInset(edge: .top) {
            if let runtime, runtime.hasConflicts {
                HStack {
                    Label("Saved conflicting changes", systemImage: "exclamationmark.triangle")
                    Spacer()
                    Button("Show Copies in Finder") { runtime.inspectConflicts() }
                }.padding(10).background(.bar)
            }
        }
        .toolbar {
            if runtime != nil || openProject != nil {
                if let runtime, showsAppControls(runtime) {
                    if #available(macOS 26, *) {
                        appControls(runtime).sharedBackgroundVisibility(.hidden)
                    } else {
                        appControls(runtime)
                    }
                } else {
                    ToolbarItem(placement: .principal) {
                        DestinationPicker(browser: shell.browser, runtime: runtime, manage: { managingSimulators = true },
                                          preview: { device in
                            if live != .full && (shell.resource == .tests || shell.resource == .devices) { return }
                            if live == .hidden { live = .full }
                            runtime?.appRuns.preview(device)
                        }) {
                            live = .hidden
                            shell.resource = .devices
                        }
                    }
                }
                ToolbarItem {
                    Picker("Workspace layout", selection: layout) {
                        Label("Map", systemImage: "map").tag(WorkspaceLayout.resource(.map))
                        Label("Split", systemImage: "rectangle.split.2x1").tag(WorkspaceLayout.split)
                        Label("Simulator", systemImage: "iphone").tag(WorkspaceLayout.simulator)
                        if shell.resource != .map {
                            Text(shell.resource.rawValue).tag(WorkspaceLayout.resource(shell.resource))
                        }
                    }.pickerStyle(.segmented).labelsHidden().fixedSize()
                }
                if let runtime, runtime.trusted {
                    ToolbarItem {
                        RunActivity(runtime: runtime) { id in
                            runtime.browser.historyRunID = id
                            shell.resource = .history
                            live = .hidden
                        }
                    }
                }
            }
            if let runtime {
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
                        if shell.resource == .map, let state = runtime.notebook?.state,
                           state == "running" || state == "paused" {
                            let paused = state == "paused"
                            Button(paused ? "Resume exploration" : "Pause exploration", systemImage: paused ? "play.fill" : "pause.fill") {
                                Task { await runtime.perform { try await runtime.controlExploration(paused ? "resume" : "pause") } }
                            }.disabled(runtime.busy).help(paused ? "Resume exploration" : "Pause exploration")
                            Button("Stop exploration", systemImage: "stop.fill") {
                                Task { await runtime.perform { try await runtime.controlExploration("stop") } }
                            }.disabled(runtime.busy).help("Stop exploration")
                        }
                        Button("Refresh", systemImage: "arrow.clockwise") {
                            Task { await runtime.perform {
                                await runtime.browser.refresh(runtime)
                                if shell.resource == .devices { await runtime.browser.scanDevices(runtime, refresh: true) }
                                try await runtime.reload()
                            } }
                        }.disabled(runtime.busy)
                    }
                }
            }
            ToolbarItemGroup {
                if shell.resource == .map, live != .full {
                    Button(shell.inspectorVisible ? "Hide details" : "Show details", systemImage: "sidebar.right") {
                        if shell.inspectorVisible { shell.closeInspector() } else { shell.showInspector() }
                    }
                    .disabled(shell.selection.kind == .none)
                    .keyboardShortcut("i")
                    .help(shell.inspectorVisible ? "Hide details (⌘I)" : "Show details (⌘I or double-click a selection)")
                }
                if let openProject {
                    Button("Open Project…", systemImage: "folder", action: openProject)
                        .help("Open Project…")
                }
                if let runtime {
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
                        if runtime.trusted {
                            Divider()
                            Button("Revoke Project Trust", systemImage: "lock") {
                                Task { await runtime.perform { try await runtime.open(trust: false) } }
                            }
                            .disabled(runtime.busy || !runtime.online || runtime.browser.running != nil || runtime.browser.recording || runtime.task?.active == true)
                        }
                    }
                    .menuIndicator(.hidden)
                    .help("Resources")
                }
            }
        }
        .studioGlass()
        .onChange(of: shell.browser.devices, initial: true) { _, devices in
            runtime?.appRuns.updateDevices(devices)
        }
        .onChange(of: runtime?.appRuns.views.count) { before, after in
            if (after ?? 0) > (before ?? 0), live == .hidden { live = .full }
        }
        .onChange(of: phase) {
            if phase == .active, let runtime {
                Task { await runtime.appRuns.reload(runtime) }
                runtime.observation.refresh()
            }
        }
        .onChange(of: runtime?.browser.running?.id) { _, id in
            guard id != nil, shell.resource != .history, let runtime else { return }
            if live == .hidden { live = .side }
            if let device = runtime.browser.devices.first(where: { $0.id == runtime.browser.running?.deviceID }),
               SimulatorCapture(device) != nil {
                runtime.appRuns.preview(device)
            }
        }
        .frame(minWidth: 680, minHeight: 490)
        .sheet(isPresented: $searching) {
            if let runtime { ResourceSearch(runtime: runtime) }
        }
        .sheet(isPresented: $managingSimulators) {
            SimulatorManager(browser: shell.browser, runtime: runtime)
        }
        .alert("Trust this project?", isPresented: $confirmingTrust) {
            Button("Trust project") {
                if let runtime { Task { await runtime.perform { try await runtime.open(trust: true) } } }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Studio can analyze Dart source, load project code, run tests and scripts, control a device, and save approved resource and map changes.\n\nStudio will remember this folder on this Mac. You can revoke trust in the Resources menu.\n\n\(runtime?.root.path ?? "")")
        }
        .task(id: shell.request?.requestId) {
            if let request = shell.request { await shell.inspect(request) }
        }
    }

    private func showsAppControls(_ runtime: ProjectRuntime) -> Bool {
        if live != .full && (shell.resource == .tests || shell.resource == .devices) { return false }
        return runtime.appRuns.hasLaunchFile || !runtime.appRuns.views.isEmpty
    }

    private func appControls(_ runtime: ProjectRuntime) -> some ToolbarContent {
        ToolbarItem(placement: .principal) {
            AppRunToolbar(runtime: runtime, presentation: $live, manage: { managingSimulators = true })
        }
    }

    @ViewBuilder private var workspace: some View {
        if shell.resource == .map {
            MapWorkspace(shell: shell, runtime: runtime)
        } else if let runtime {
            resourceContent(runtime)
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

    @ViewBuilder private func resourceContent(_ runtime: ProjectRuntime) -> some View {
        switch shell.resource {
        case .explore: ExplorationPanel(runtime: runtime)
        case .changes: MapReview(runtime: runtime)
        case .history: RunHistory(runtime: runtime)
        case .files, .tests, .devices, .data, .flows:
            ResourceWorkspace(runtime: runtime, browser: runtime.browser)
        default: EmptyView()
        }
    }
}

struct CanvasWindowStyle: NSViewRepresentable {
    final class WindowView: NSView {
        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            guard let window else { return }
            window.styleMask.insert(.fullSizeContentView)
            window.titlebarAppearsTransparent = true
            window.titlebarSeparatorStyle = .none
        }
    }

    func makeNSView(context: Context) -> WindowView { WindowView() }
    func updateNSView(_ view: WindowView, context: Context) {}
}

private extension View {
    @ViewBuilder func canvasToolbarBackground() -> some View {
        if #available(macOS 15, *) {
            toolbarBackgroundVisibility(.hidden, for: .windowToolbar)
        } else {
            toolbarBackground(.hidden, for: .windowToolbar)
        }
    }
}
