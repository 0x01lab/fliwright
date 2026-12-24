import SwiftUI

struct ProjectWindow: View {
    @Bindable var shell: ProjectShell

    var runtime: ProjectRuntime?
    @State private var live = LivePresentation.hidden
    @Environment(\.scenePhase) private var phase
    @State private var managingSimulators = false
    @State private var confirmingTrust = false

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
            if let runtime {
                if showsAppControls(runtime) {
                    if #available(macOS 26, *) {
                        appControls(runtime).sharedBackgroundVisibility(.hidden)
                    } else {
                        appControls(runtime)
                    }
                } else {
                    ToolbarItem(placement: .principal) { destination(runtime) }
                }
                ToolbarItem {
                    Button(live == .hidden ? "Show Simulator" : "Hide Simulator", systemImage: "iphone") {
                        if live == .hidden {
                            if runtime.simulatorFocus == nil { runtime.simulatorFocus = runtime.currentDevice?.destinationKey }
                            live = .side
                        }
                        else { live = .hidden }
                    }
                    .accessibilityIdentifier("simulator-panel-toggle")
                }
                ToolbarItemGroup {
                    if runtime.browser.running != nil { ResourceAction(runtime, "cancel", "Stop run", "stop.fill") }
                    if runtime.browser.recording { ResourceAction(runtime, "stopRecording", "Stop flow recording", "stop.circle") }
                    if live == .hidden && !runtime.screenRecordings.isEmpty {
                        Menu("Screen Recording", systemImage: "record.circle.fill") {
                            ForEach(runtime.screenRecordings.keys.sorted(), id: \.self) { key in
                                let name = shell.browser.devices.first { $0.destinationKey == key }?.name ?? key
                                Button("Stop Recording \(name)") { runtime.screenRecordings[key]?.stopRecording() }
                            }
                        }.help("Stop screen recording")
                    }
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
                if let runtime {
                    Menu("Resources", systemImage: "square.grid.2x2") {
                        if shell.resource == .map {
                            Text("\(shell.snapshot.surfaces.count) pages · \(shell.snapshot.transitions.count) transitions")
                            Divider()
                        }
                        ForEach(Array(Resource.workspaces.enumerated()), id: \.element) { index, resource in
                            Button(resource.rawValue, systemImage: resource.icon) {
                                shell.resource = resource
                            }
                            .keyboardShortcut(KeyEquivalent(Character(String((index + 1) % 10))))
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
        .onChange(of: runtime?.simulatorReveal) {
            if live == .hidden { live = .side }
        }
        .onChange(of: shell.resource) {
            if live == .full { live = .side }
        }
        .onChange(of: phase) {
            if phase == .active, let runtime {
                Task { await runtime.appRuns.reload(runtime) }
                runtime.observation.refresh()
            }
        }
        .onChange(of: runtime?.browser.running?.id) { _, id in
            guard let id, let runtime, id == runtime.browser.batchStart || live != .hidden else { return }
            if let device = runtime.browser.devices.first(where: { $0.id == runtime.browser.running?.deviceID }),
               SimulatorCapture(device) != nil {
                runtime.showSimulator(device)
            }
        }
        .frame(minWidth: 680, minHeight: 490)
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
        return runtime.appRuns.hasLaunchFile || !runtime.appRuns.views.isEmpty
    }

    private func appControls(_ runtime: ProjectRuntime) -> some ToolbarContent {
        ToolbarItem(placement: .principal) {
            AppRunToolbar(runtime: runtime) { destination(runtime) }
        }
    }

    private func destination(_ runtime: ProjectRuntime) -> DestinationPicker {
        DestinationPicker(browser: shell.browser, runtime: runtime, manage: { managingSimulators = true },
                          preview: { runtime.showSimulator($0) }, sessionSettings: { shell.resource = .devices },
                          allowsMultiple: [.tests, .users].contains(shell.resource))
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
        case .users: VirtualUsersWorkspace(runtime: runtime)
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
