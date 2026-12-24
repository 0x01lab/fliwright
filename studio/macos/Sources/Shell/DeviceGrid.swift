import SwiftUI

struct DevicePane: Identifiable {
    enum ID: Hashable { case simulator(String), inactive(AppRun.ID) }
    let device: LocalDevice
    var app: AppRun?
    var activity: ObservedRun?
    let id: ID

    @MainActor init(device: LocalDevice, app: AppRun? = nil, retainDeviceIdentity: Bool = false) {
        self.device = device
        self.app = app
        if let app, !app.state.busy, !retainDeviceIdentity { id = .inactive(app.id) }
        else { id = .simulator(device.destinationKey) }
    }

    @MainActor
    static func build(apps: [AppRun], devices: [LocalDevice], previews: [String],
                      activities: [ObservedRun], onePerDevice: Bool = false) -> [DevicePane] {
        let displayed = onePerDevice ? apps.filter { app in
            let related = apps.filter { $0.id.simulator == app.id.simulator }
            return (related.last(where: { $0.state.busy }) ?? related.last) === app
        } : apps
        var panes = displayed.map { app in
            let latest = devices.first { $0.destinationKey == app.device.destinationKey && (onePerDevice || $0.id == app.device.id) }
            return DevicePane(device: latest ?? app.device, app: app, retainDeviceIdentity: onePerDevice)
        }
        var visible = Set(displayed.filter { onePerDevice || $0.state.busy }.map { $0.id.simulator })
        let online = SimulatorCapture.targets(devices, selection: [])
        func include(_ device: LocalDevice) {
            if visible.insert(device.destinationKey).inserted { panes.append(DevicePane(device: device)) }
        }
        for key in previews {
            let candidates = onePerDevice ? devices.filter { $0.kind == "simulator" } : online
            if let device = candidates.first(where: { $0.destinationKey == key }) { include(device) }
        }
        if panes.isEmpty, previews.isEmpty, activities.isEmpty, let first = online.first { include(first) }
        for activity in activities where activity.active {
            guard let device = activity.previewDevice(in: online) else { continue }
            include(device)
            if let index = panes.firstIndex(where: { $0.id == .simulator(device.destinationKey) && $0.device.id == device.id }),
               panes[index].activity == nil {
                panes[index].activity = activity
            }
        }
        return panes
    }
}

struct DeviceGrid: View {
    let runtime: ProjectRuntime?
    let browser: ResourceBrowser
    var usesTabs = false
    var panelVisible = true
    @State private var comparing = false
    @State private var selectedPane: DevicePane.ID?
    private var apps: AppRuns? { runtime?.appRuns }
    private var activities: [ObservedRun] { runtime?.observation.activeRuns ?? [] }
    private var devices: [LocalDevice] { browser.devices }
    private var selection: String? { apps?.selection.device?.destinationKey ?? browser.destinationKeys.first }

    var body: some View {
        let requested = [runtime?.simulatorFocus].compactMap { $0 }
        let explicit = requested + (apps?.previewKeys ?? []).filter { !requested.contains($0) }
        let targets = explicit.isEmpty && (apps?.views.isEmpty ?? true) ? browser.destinationKeys : explicit
        let panes = DevicePane.build(apps: apps?.views ?? [], devices: devices, previews: targets,
                                     activities: activities, onePerDevice: usesTabs)
        Group {
            if runtime?.online == false && panes.isEmpty {
                ContentUnavailableView("Simulator preview unavailable", systemImage: "iphone",
                    description: Text("Reconnect to Fliwright Server to view devices."))
            } else if !panes.isEmpty {
                if usesTabs { tabs(panes) } else { grid(panes) }
            } else if browser.scanning {
                ProgressView("Looking for simulators…")
            } else {
                ContentUnavailableView {
                    Label("No simulator available", systemImage: "iphone.slash")
                } description: {
                    Text("Start an iOS Simulator or Android Emulator and choose it in the toolbar.")
                    if let warning = browser.deviceWarning { Text(warning).font(.caption) }
                } actions: {
                    Button("Refresh Devices") { Task { await browser.scanDevices(runtime, refresh: true) } }
                }
            }
        }
        .task(id: runtime?.online) {
            if browser.running == nil { await browser.scanDevices(runtime) }
        }
        .onChange(of: panes.map(\.id), initial: true) {
            // An external run adds its device without replacing the pane already in use.
            guard let apps else { return }
            for pane in panes where pane.app == nil { apps.includePreview(pane.device) }
        }
    }

    private func tabs(_ panes: [DevicePane]) -> some View {
        let current = selectedPane.flatMap { id in panes.first { $0.id == id } }
            ?? panes.first { $0.id == .simulator(runtime?.simulatorFocus ?? "") }
            ?? panes[0]
        return VStack(spacing: 0) {
            HStack(spacing: 8) {
                ScrollView(.horizontal) {
                    HStack(spacing: 4) {
                        ForEach(panes) { pane in
                            Button { select(pane) } label: {
                                Text(pane.device.name).lineLimit(1).padding(.horizontal, 8).padding(.vertical, 5)
                                    .background(pane.id == current.id ? Color.primary.opacity(0.09) : .clear, in: Capsule())
                            }
                            .buttonStyle(.plain)
                            .help(pane.device.statusLabel)
                            .accessibilityAddTraits(pane.id == current.id ? .isSelected : [])
                        }
                    }
                }
                Text(current.device.statusLabel).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                if panes.count > 1 {
                    Toggle("Compare Simulators", systemImage: "rectangle.split.2x1", isOn: $comparing)
                        .toggleStyle(.button).labelStyle(.iconOnly)
                }
            }.padding(.horizontal, 8).padding(.vertical, 4)
            Divider()
            grid(panes, focused: current.id, compare: comparing)
        }
        .onChange(of: runtime?.simulatorReveal) { selectedPane = nil }
    }

    private func select(_ pane: DevicePane) {
        selectedPane = pane.id
        runtime?.simulatorFocus = pane.device.destinationKey
    }

    private func grid(_ panes: [DevicePane], focused: DevicePane.ID? = nil, compare: Bool = true) -> some View {
        GeometryReader { geometry in
            let limit = panes.count == 4 ? 2 : 3
            let columns = compare ? max(1, min(panes.count, limit, Int(geometry.size.width / 260))) : 1
            let rows = compare ? (panes.count + columns - 1) / columns : 1
            let width = max(1, (geometry.size.width - CGFloat(columns - 1)) / CGFloat(columns))
            let height = compare ? max(320, (geometry.size.height - CGFloat(rows - 1)) / CGFloat(rows)) : geometry.size.height
            ScrollViewReader { proxy in
                ScrollView {
                    ZStack(alignment: .topLeading) {
                        ForEach(Array(panes.enumerated()), id: \.element.id) { index, pane in
                            let visible = compare || pane.id == focused
                            DeviceView(runtime: runtime, pane: pane, selected: focused.map { $0 == pane.id } ?? selected(pane),
                                       isSplit: compare && panes.count > 1, canClose: panes.count > 1,
                                       keepsDeviceScreen: usesTabs, acceptsInput: panelVisible && visible) {
                                if usesTabs { select(pane) }
                                else if let app = pane.app { apps?.activate(app) }
                                else if let apps { apps.preview(pane.device) }
                                else { browser.selectDevice(pane.device.id) }
                            }
                            .frame(width: width, height: height)
                            .background(Color(nsColor: .windowBackgroundColor))
                            .opacity(visible ? 1 : 0)
                            .allowsHitTesting(visible)
                            .accessibilityHidden(!visible)
                            .offset(x: compare ? CGFloat(index % columns) * (width + 1) : 0,
                                    y: compare ? CGFloat(index / columns) * (height + 1) : 0)
                            .id(pane.id)
                        }
                    }
                    .frame(width: geometry.size.width, height: CGFloat(rows) * (height + 1) - 1, alignment: .topLeading)
                }
                .scrollDisabled(!compare)
                .background(.separator)
                .onChange(of: focused ?? panes.first(where: selected)?.id, initial: true) { _, id in
                    if compare, let id { proxy.scrollTo(id) }
                }
            }
        }
    }

    private func selected(_ pane: DevicePane) -> Bool {
        if let app = pane.app { return apps?.active === app }
        return apps?.active == nil && pane.device.destinationKey == selection
    }
}

private struct DeviceView: View {
    let runtime: ProjectRuntime?
    let pane: DevicePane
    let selected: Bool
    let isSplit: Bool
    let canClose: Bool
    let keepsDeviceScreen: Bool
    let acceptsInput: Bool
    let activate: () -> Void
    @State private var playback = CaptionPlayback()
    @State private var preview = SimulatorPreview()
    @State private var previewLogs = false
    @State private var previewClearPoint = DeviceLog.ClearPoint()
    @State private var expanded = false
    private var showsLogs: Bool { pane.app?.showsLogs ?? previewLogs }

    private var allowsPause: Bool { pane.activity == nil && pane.app == nil }

    private var simulatorMenu: some View {
        @Bindable var preview = preview
        return Menu {
            if isSplit {
                Button(pane.device.name, systemImage: selected ? "checkmark" : pane.device.symbol, action: activate)
                Divider()
            }
            if allowsPause || preview.paused {
                Button(preview.paused ? "Resume Preview" : "Pause Preview",
                       systemImage: preview.paused ? "play.fill" : "pause.fill") { preview.togglePause() }
                    .disabled(preview.recording != nil)
                Divider()
            }
            Toggle("Show Device Frame", isOn: $preview.framed)
            if pane.activity == nil {
                Divider()
                Button("Zoom In", systemImage: "plus.magnifyingglass") { playback.zoom += 0.25 }
                    .disabled(playback.zoom >= 2)
                Button("Zoom Out", systemImage: "minus.magnifyingglass") { playback.zoom -= 0.25 }
                    .disabled(playback.zoom <= 0.5)
                Button("Fit to Window", systemImage: "viewfinder") { playback.zoom = 1 }
            }
            if canClosePreview {
                Divider()
                closePreview
            }
            if let app = pane.app, !app.state.busy {
                Button("Close App Run", systemImage: "xmark") { runtime?.appRuns.close(app) }
            }
        } label: {
            Label("More Simulator Controls", systemImage: "ellipsis")
        }
        .labelStyle(.iconOnly).menuStyle(.borderlessButton).menuIndicator(.hidden)
        .frame(width: 34, height: 34)
        .floatingCapsule().help("More Simulator Controls")
        .accessibilityValue(isSplit ? pane.device.name : "")
        .accessibilityAddTraits(isSplit && selected ? .isSelected : [])
    }

    private func toggleLogs() {
        if let app = pane.app { app.showsLogs.toggle() }
        else { previewLogs.toggle() }
        expanded = false
    }

    private var canClosePreview: Bool {
        canClose && pane.app == nil && pane.activity == nil && runtime != nil
    }

    private var closePreview: some View {
        Button("Close preview", systemImage: "xmark") {
            if runtime?.simulatorFocus == pane.device.destinationKey { runtime?.simulatorFocus = nil }
            runtime?.appRuns.closePreview(pane.device)
        }
    }

    private var logButton: some View {
        Button(action: toggleLogs) {
            Label(showsLogs ? "Hide logs" : "Show logs", systemImage: "terminal")
                .frame(width: 34, height: 34)
                .contentShape(Rectangle())
        }
        .labelStyle(.iconOnly).buttonStyle(.borderless)
        .foregroundStyle(showsLogs ? .primary : .secondary)
        .help((showsLogs ? "Hide logs for " : "Show logs for ") + pane.device.name)
    }

    private var canShowScreen: Bool {
        if keepsDeviceScreen { return SimulatorCapture(pane.device) != nil }
        return pane.app?.showsSimulator ?? true
    }

    private var showsPreview: Bool { preview.ready && canShowScreen }

    @ViewBuilder private func controls(_ reason: String?) -> some View {
        if showsPreview {
            HStack(spacing: 8) {
                logButton.floatingCapsule()
                SimulatorControls(device: pane.device, preview: preview, readOnlyReason: reason,
                                  showsStatus: pane.activity == nil)
                simulatorMenu
            }
            .overlay(alignment: .trailing) {
                if !isSplit && pane.app?.restarting == true {
                    ProgressView().controlSize(.mini).offset(x: 24)
                }
            }
            .padding(.bottom, 3)
        }
    }

    var body: some View {
        VStack(spacing: 8) {
            GeometryReader { area in
                let logHeight = expanded ? area.size.height : min(240, max(104, area.size.height * 0.34))
                VStack(spacing: 0) {
                    display.frame(maxWidth: .infinity, maxHeight: .infinity)
                        .contentShape(Rectangle())
                        .simultaneousGesture(TapGesture().onEnded { activate() })
                        .frame(height: showsLogs ? max(0, area.size.height - logHeight) : area.size.height)
                        .clipped().accessibilityHidden(showsLogs && expanded)
                    if showsLogs {
                        DeviceLogPanel(runtime: runtime, device: pane.device, app: pane.app,
                                           clearPoint: pane.app?.logClearPoint ?? previewClearPoint, expanded: $expanded, close: toggleLogs)
                            .id(pane.app?.startTime)
                            .frame(height: logHeight)
                    }
                }
            }
            if !showsPreview {
                HStack(spacing: 8) {
                    logButton.floatingCapsule()
                    if let app = pane.app, !app.state.busy {
                        Button("Close view", systemImage: "xmark") { runtime?.appRuns.close(app) }
                    } else if canClosePreview {
                        closePreview
                    }
                }
                .labelStyle(.iconOnly).buttonStyle(.borderless)
                .padding(.bottom, 3)
            }
        }
        .padding(12)
        .overlay(alignment: .topLeading) {
            if isSplit && pane.app?.restarting == true {
                ProgressView().controlSize(.mini).padding(5).allowsHitTesting(false)
            } else if isSplit && selected {
                Image(systemName: "checkmark")
                    .font(.caption.bold()).foregroundStyle(.secondary)
                    .padding(5).allowsHitTesting(false).accessibilityHidden(true)
            }
        }
        .onChange(of: pane.app?.id) { _, id in
            if id != nil && previewLogs { pane.app?.showsLogs = true; previewLogs = false }
        }
        .onChange(of: pane.activity?.id) { playback = CaptionPlayback() }
        .onChange(of: allowsPause) {
            if !allowsPause && preview.paused { preview.togglePause() }
        }
        .onChange(of: preview.recording != nil) { _, recording in
            runtime?.screenRecordings[pane.device.destinationKey] = recording ? preview : nil
        }
        .onDisappear { runtime?.screenRecordings[pane.device.destinationKey] = nil }
        .alert("Simulator", isPresented: Binding(get: { preview.actionError != nil }, set: { if !$0 { preview.actionError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: { Text(preview.actionError ?? "") }
    }

    @ViewBuilder private var display: some View {
        if let app = pane.app, !canShowScreen {
            switch app.state {
            case .starting, .running: Image(systemName: app.device.symbol).font(.largeTitle).foregroundStyle(.tertiary)
            case .stopping: ProgressView("Stopping…")
            case .stopped: Label("Stopped", systemImage: "stop.circle").foregroundStyle(.secondary)
            case .failed(let message):
                VStack(spacing: 10) {
                    Label("Launch failed", systemImage: "exclamationmark.triangle").font(.headline)
                    Text(message).foregroundStyle(.secondary).multilineTextAlignment(.center).textSelection(.enabled)
                }
            }
        } else if canShowScreen {
            DeviceContent(run: pane.activity, device: pane.device,
                          previewRestriction: runtime == nil ? "Read-only preview" : runtime?.simulatorReadOnlyReason(for: pane.device),
                          playback: playback, controls: controls) { device, reason in
                SimulatorScreen(device: device, preview: preview, readOnlyReason: reason,
                                active: selected && acceptsInput, isSplit: isSplit, acceptsInput: acceptsInput, activate: activate)
            }
        } else {
            ContentUnavailableView(pane.device.statusLabel, systemImage: "iphone.slash")
        }
    }
}
