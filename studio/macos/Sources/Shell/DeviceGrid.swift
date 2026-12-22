import SwiftUI

struct DevicePane: Identifiable {
    enum ID: Hashable { case simulator(String), inactive(AppRun.ID) }
    let device: LocalDevice
    var app: AppRun?
    var activity: ObservedRun?
    let id: ID

    @MainActor init(device: LocalDevice, app: AppRun? = nil) {
        self.device = device
        self.app = app
        if let app, !app.state.busy { id = .inactive(app.id) }
        else { id = .simulator(device.destinationKey) }
    }

    @MainActor
    static func build(apps: [AppRun], devices: [LocalDevice], previews: [String],
                      activities: [ObservedRun]) -> [DevicePane] {
        var panes = apps.map { DevicePane(device: $0.device, app: $0) }
        var visible = Set(apps.filter { $0.state.busy }.map { $0.id.simulator })
        let online = SimulatorCapture.targets(devices, selection: [])
        func include(_ device: LocalDevice) {
            if visible.insert(device.destinationKey).inserted { panes.append(DevicePane(device: device)) }
        }
        for key in previews {
            if let device = online.first(where: { $0.destinationKey == key }) { include(device) }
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
    private var apps: AppRuns? { runtime?.appRuns }
    private var activities: [ObservedRun] { runtime?.observation.activeRuns ?? [] }
    private var devices: [LocalDevice] { browser.devices }
    private var selection: String? { apps?.selection.device?.destinationKey ?? browser.destinationKeys.first }

    var body: some View {
        let explicit = apps?.previewKeys ?? []
        let targets = explicit.isEmpty && (apps?.views.isEmpty ?? true) ? browser.destinationKeys : explicit
        let panes = DevicePane.build(apps: apps?.views ?? [], devices: devices, previews: targets, activities: activities)
        Group {
            if runtime?.online == false && panes.isEmpty {
                ContentUnavailableView("Simulator preview unavailable", systemImage: "iphone",
                    description: Text("Reconnect to Fliwright Server to view devices."))
            } else if !panes.isEmpty {
                grid(panes)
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
        .task(id: activities.map(\.deviceId)) {
            guard let runtime, !activities.isEmpty else { return }
            while !Task.isCancelled {
                await browser.scanProjectSimulators(runtime, refresh: true)
                do { try await Task.sleep(for: .seconds(5)) } catch { return }
            }
        }
        .onChange(of: panes.map(\.id), initial: true) {
            // An external run adds its device without replacing the pane already in use.
            guard let apps else { return }
            for pane in panes where pane.app == nil { apps.includePreview(pane.device) }
        }
    }

    private func grid(_ panes: [DevicePane]) -> some View {
        GeometryReader { geometry in
            let limit = panes.count == 4 ? 2 : 3
            let columns = max(1, min(panes.count, limit, Int(geometry.size.width / 260)))
            let rows = (panes.count + columns - 1) / columns
            let height = max(320, (geometry.size.height - CGFloat(rows - 1)) / CGFloat(rows))
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 1), count: columns), spacing: 1) {
                        ForEach(panes) { pane in
                            DeviceView(runtime: runtime, pane: pane, selected: selected(pane), canClose: panes.count > 1) {
                                if let app = pane.app { apps?.activate(app) }
                                else if let apps { apps.preview(pane.device) }
                                else { browser.selectDevice(pane.device.id) }
                            }
                            .frame(height: height)
                            .background(Color(nsColor: .windowBackgroundColor))
                            .id(pane.id)
                        }
                    }
                }
                .background(.separator)
                .onChange(of: panes.first(where: selected)?.id, initial: true) { _, id in
                    if let id { proxy.scrollTo(id) }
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
    let canClose: Bool
    let activate: () -> Void
    @State private var playback = CaptionPlayback()
    @State private var previewLogs = false
    @State private var previewClearPoint = DeviceLog.ClearPoint()
    @State private var expanded = false
    private var showsLogs: Bool { pane.app?.showsLogs ?? previewLogs }

    private func toggleLogs() {
        if let app = pane.app { app.showsLogs.toggle() }
        else { previewLogs.toggle() }
        expanded = false
    }

    var body: some View {
        VStack(spacing: 8) {
            Button(action: activate) {
                HStack(spacing: 6) {
                    if selected { Image(systemName: "checkmark").fontWeight(.semibold) }
                    if pane.app?.restarting == true { ProgressView().controlSize(.mini) }
                    else if pane.app?.state == .running { Circle().fill(.green).frame(width: 6, height: 6) }
                    Text(pane.device.name + (pane.app.map { " · " + $0.configuration.shortName } ?? ""))
                        .lineLimit(1).truncationMode(.middle)
                }
                .font(.callout).fontWeight(selected ? .semibold : .regular)
                .foregroundStyle(selected ? .primary : .secondary)
                .padding(.horizontal, 10).padding(.vertical, 5)
                .background(.primary.opacity(selected ? 0.07 : 0), in: Capsule())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(selected ? .isSelected : [])
            .help("\(pane.device.name) · \(pane.device.id)")
            .frame(maxWidth: .infinity).padding(.horizontal, 28)
            .overlay(alignment: .leading) {
                Button(showsLogs ? "Hide logs" : "Show logs", systemImage: "terminal") { toggleLogs() }
                    .labelStyle(.iconOnly).buttonStyle(.borderless)
                    .foregroundStyle(showsLogs ? .primary : .secondary)
                    .help((showsLogs ? "Hide logs for " : "Show logs for ") + pane.device.name)
            }
            .overlay(alignment: .trailing) {
                if let app = pane.app, !app.state.busy {
                    Button("Close view", systemImage: "xmark") { runtime?.appRuns.close(app) }
                        .labelStyle(.iconOnly).buttonStyle(.borderless)
                } else if canClose, pane.app == nil, let apps = runtime?.appRuns, pane.activity == nil {
                    Button("Close preview", systemImage: "xmark") { apps.closePreview(pane.device) }
                        .labelStyle(.iconOnly).buttonStyle(.borderless)
                }
            }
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
        }
        .padding(12)
        .onChange(of: pane.app?.id) { _, id in
            if id != nil && previewLogs { pane.app?.showsLogs = true; previewLogs = false }
        }
        .onChange(of: pane.activity?.id) { playback = CaptionPlayback() }
    }

    @ViewBuilder private var display: some View {
        if let app = pane.app, !app.showsSimulator {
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
        } else {
            DeviceContent(run: pane.activity, device: pane.device,
                          previewRestriction: runtime == nil ? "Read-only preview" : runtime?.simulatorReadOnlyReason,
                          playback: playback) { device, reason in
                SimulatorScreen(device: device, expanded: true, readOnlyReason: reason,
                                showsPauseControl: pane.activity == nil && pane.app == nil, active: selected, activate: activate)
            }
        }
    }
}
