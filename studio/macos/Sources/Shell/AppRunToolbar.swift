import SwiftUI

struct AppRunToolbar: View {
    let runtime: ProjectRuntime
    @ViewBuilder let destination: () -> DestinationPicker
    @State private var choosingConfig = false
    @State private var replacement: AppRun?
    @State private var switching = false

    private var runs: AppRuns { runtime.appRuns }
    private var selection: AppRuns.Selection { runs.selection }
    private var active: AppRun? { runtime.browser.selectedDevice == nil ? nil : runs.active }
    private var hotRestart: Bool { active?.supportsRestart == true }
    private var runDisabled: Bool {
        if hotRestart { return issue != nil || active?.restarting == true || switching }
        return issue != nil || active?.state.busy == true || switching || runs.conflict?.state == .stopping
    }
    private var issue: String? {
        guard runtime.online, runtime.trusted else { return "Connect and trust this project to launch apps." }
        guard let config = selection.configuration, runs.configurations.contains(config) else {
            return runs.configIssue ?? "Select a launch configuration."
        }
        guard let device = runtime.browser.selectedDevice, device.kind == "simulator", device.testDestination else { return "Choose a simulator." }
        if device.activity == .automation { return "Automation is using this simulator." }
        return config.issue(for: device)
    }

    var body: some View {
        HStack(spacing: 8) {
            HStack(spacing: 2) {
                Button {
                    Task { await runs.reload(runtime) }
                    choosingConfig.toggle()
                } label: {
                    segment(selection.configuration?.name ?? "Launch", short: selection.configuration?.shortName,
                            open: choosingConfig) { configurationIcon(selection.configuration) }
                }
                .accessibilityLabel("Launch configuration")
                .accessibilityValue(selection.configuration?.name ?? "None")
                .help(selection.configuration?.name ?? "Choose launch configuration")
                .popover(isPresented: $choosingConfig, arrowEdge: .bottom) { configurations }
                destination()
            }
            .padding(3)
            .floatingCapsule()
            HStack(spacing: 2) {
                Button {
                    let target = selection.id
                    Task {
                        await runs.reload(runtime)
                        guard target == selection.id else { return }
                        guard issue == nil else { runtime.notice = issue; return }
                        if hotRestart, let view = runs.active { runs.restart(view, runtime: runtime) }
                        else if let conflict = runs.conflict { replacement = conflict }
                        else { launch() }
                    }
                } label: {
                    if hotRestart { control("Hot restart", icon: "arrow.clockwise") }
                    else { control("Run app", icon: "play.fill") }
                }
                .disabled(runDisabled)
                .help(issue ?? (hotRestart ? "Hot restart (⌘R) — resets Dart state without rebuilding native code" :
                                active?.state.busy == true ? "Already running" : "Run selected configuration"))
                .keyboardShortcut("r", modifiers: .command)
                Button {
                    if let active { runs.stop(active) }
                } label: { control("Stop app", icon: "stop.fill") }
                .disabled(active?.state != .running && active?.state != .starting)
                .help("Stop selected app")
            }
            .padding(.horizontal, 3).frame(height: 32).floatingCapsule()
        }
        .buttonStyle(.plain)
        .alert("Switch apps on this simulator?", isPresented: Binding(get: { replacement != nil }, set: { if !$0 { replacement = nil } }), presenting: replacement) { view in
            Button("Cancel", role: .cancel) {}
            Button("Stop & Run", role: .destructive) { replace(view) }
        } message: { view in
            Text("Stop \(view.configuration.name) on \(view.device.name) and run \(selection.configuration?.name ?? "")? The previous view will stay open.")
        }
        .onChange(of: runtime.browser.selectedDevice, initial: true) { _, device in
            if let device { runs.choose(device: device) }
        }
    }

    private func control(_ name: LocalizedStringKey, icon: String) -> some View {
        Label(name, systemImage: icon).labelStyle(.iconOnly)
            .frame(width: 28, height: 28).contentShape(Rectangle())
    }

    @ViewBuilder private func configurationIcon(_ config: LaunchConfiguration?) -> some View {
        if let config, let image = runs.configurationIcons[config.revision] {
            Image(decorative: image, scale: 2).resizable().interpolation(.high)
                .frame(width: 18, height: 18)
                .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
        } else {
            Image(systemName: "square.stack.3d.up").frame(width: 18, height: 18)
        }
    }

    private func segment(_ title: String, short: String? = nil, open: Bool, @ViewBuilder icon: () -> some View) -> some View {
        HStack(spacing: 5) {
            icon()
            ViewThatFits(in: .horizontal) {
                Text(verbatim: title).fixedSize()
                Text(verbatim: short ?? title).lineLimit(1).truncationMode(.middle)
            }
            Image(systemName: "chevron.down").font(.caption2)
        }
        .padding(.horizontal, 8).frame(maxWidth: 204, minHeight: 26)
        .background(.primary.opacity(open ? 0.07 : 0), in: Capsule()).contentShape(Capsule())
    }

    private func launch() {
        runtime.appRuns.launch(runtime)
    }

    private func replace(_ view: AppRun) {
        let target = selection.id
        guard runs.conflict === view else { return }
        switching = true
        runs.stop(view)
        Task {
            defer { switching = false }
            await view.task?.value
            guard runs.selection.id == target, view.state == .stopped, runs.canRun, issue == nil else { return }
            launch()
        }
    }

    private var configurations: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(verbatim: ".vscode/launch.json").foregroundStyle(.secondary).font(.callout).padding(.leading, 9)
            if let issue = runs.configIssue { Text(issue).padding(8) }
            ScrollView {
                VStack(spacing: 2) {
                    ForEach(runs.configurations) { config in
                        Button {
                            runs.choose(configuration: config)
                            choosingConfig = false
                        } label: {
                            HStack {
                                configurationIcon(config)
                                VStack(alignment: .leading) {
                                    Text(verbatim: config.name)
                                    if runs.configurations.filter({ $0.name == config.name }).count > 1 {
                                        Text(verbatim: config.detail).font(.caption).foregroundStyle(.secondary)
                                    }
                                }
                                Spacer()
                                if selection.configuration?.id == config.id { Image(systemName: "checkmark") }
                            }
                            .padding(8).contentShape(Rectangle())
                        }.help(config.detail)
                    }
                }
            }.frame(height: min(380, CGFloat(runs.configurations.count) * 36 + 4))
        }.padding(10).frame(width: 284).buttonStyle(.plain)
    }
}
