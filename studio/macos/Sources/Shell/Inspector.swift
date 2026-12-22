import SwiftUI

struct Inspector: View {
    @Bindable var shell: ProjectShell
    private var primary: ActionDescriptor? {
        shell.availableActions.first { $0.placement == .nearby }
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            Divider()
            if let notice = shell.notice {
                HStack {
                    Text(notice)
                    Spacer()
                    Button("Dismiss", systemImage: "xmark") { shell.notice = nil }
                        .labelStyle(.iconOnly).keyboardShortcut(.cancelAction)
                }.padding(12)
            }
            ScrollViewReader { scroll in
                ScrollView {
                    details.padding(16)
                }
                .onChange(of: shell.selectedTargetID) {
                    if let id = shell.selectedTargetID { scroll.scrollTo(id, anchor: .center) }
                }
            }
            .id(shell.selection.ids)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Inspector")
    }

    private var header: some View {
        HStack(spacing: 10) {
            let title = shell.selectedPage?.title ?? shell.selection.kind.rawValue.capitalized
            Text(title).font(.headline).lineLimit(1).help(title)
            Spacer(minLength: 0)
            let other = shell.availableActions.filter { $0.id != primary?.id }
            if !other.isEmpty {
                Menu("More actions", systemImage: "ellipsis.circle") {
                    ActionItems(shell: shell, items: other, context: shell.context)
                }.menuIndicator(.hidden).menuStyle(.borderlessButton).fixedSize().help("More actions")
            }
            Button("Close details", systemImage: "xmark", action: shell.closeInspector)
                .buttonStyle(.plain).help("Close details (⌘I)")
                .keyboardShortcut(shell.notice == nil && !shell.interactionActive ? .cancelAction : nil)
        }
        .labelStyle(.iconOnly)
        .padding(.horizontal, 16).padding(.vertical, 12)
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: 14) {
            summary
            if shell.selectedPage != nil, let details = shell.details {
                Grid(alignment: .leading, horizontalSpacing: 12, verticalSpacing: 8) {
                    if let route = details.route { property("Route", value: route) }
                    if let state = details.state { property("State", value: state) }
                    if let scenario = details.scenario { property("Scenario", value: scenario) }
                }
            }
            if let action = primary {
                let context = shell.context
                Button { shell.dispatch(action.id, in: context) } label: {
                    Label(action.title, systemImage: action.icon).frame(maxWidth: .infinity)
                }
                .buttonStyle(.bordered)
                .disabled(action.availability != .enabled).help(action.hint)
            }
            if let layer = shell.observation {
                Toggle("Interaction layer", isOn: $shell.interactionActive)
                if shell.interactionActive {
                    if let notice = layer.previewNotice { Text(notice).foregroundStyle(.secondary) }
                    if layer.targets.isEmpty { Text("No observed targets").foregroundStyle(.secondary) }
                    ForEach(layer.targets) { target in
                        targetRow(target).id(target.id)
                    }
                }
            }
            if let error = shell.inspectionError {
                Text(error)
                Button("Retry", action: shell.resetInspection)
            } else if let details = shell.details {
                if shell.selectedPage != nil {
                    Divider()
                    InspectorConnections(shell: shell, details: details)
                }
                Divider()
                references
            } else {
                ProgressView("Loading details…").controlSize(.small)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func property(_ title: LocalizedStringKey, value: String) -> some View {
        GridRow(alignment: .firstTextBaseline) {
            Text(title).foregroundStyle(.secondary)
            Text(value).textSelection(.enabled)
        }
    }

    private func targetRow(_ target: InteractionLayer.Target) -> some View {
        let selected = shell.selectedTargetID == target.id
        return VStack(alignment: .leading, spacing: 6) {
            Button {
                shell.selectInteractionTarget(target.id)
            } label: {
                HStack {
                    Text(target.name).font(.headline)
                    Spacer()
                    if selected { Image(systemName: "checkmark") }
                }
                .contentShape(Rectangle())
            }
            .studioGlass()
            .accessibilityAddTraits(selected ? .isSelected : [])
            ForEach(target.actions) { action in
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(action.kind) · \(action.availability.rawValue)")
                    Text([action.evidence, action.reason].compactMap { $0 }.joined(separator: " · "))
                        .foregroundStyle(.secondary)
                }
            }
            Text(target.path.isEmpty ? "No known path" : target.path.joined(separator: " → "))
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(6)
        .background(.primary.opacity(selected ? 0.10 : 0), in: .rect(cornerRadius: 6))
    }

    @ViewBuilder private var summary: some View {
        if shell.selectedPage == nil {
            ForEach(Array(shell.selection.ids.enumerated()), id: \.offset) { _, id in
                if let edge = shell.snapshot.transitions.first(where: { $0.id == id }) {
                    HStack {
                        endpoint(edge.fromId)
                        Image(systemName: "arrow.right")
                        endpoint(edge.toId)
                        if shell.selection.kind == .path || shell.selection.kind == .transition {
                            Spacer()
                            Button("Locate destination", systemImage: "scope") { shell.locateTransition(id) }
                                .labelStyle(.iconOnly).studioGlass().help("Locate destination on map")
                        }
                    }
                } else { endpoint(id) }
            }
        }
    }

    private func endpoint(_ id: String) -> some View {
        Button(shell.title(for: id)) { shell.selectPage(id) }.buttonStyle(.link).help("Show \(shell.title(for: id))")
    }

    @State private var evidenceExpanded = false
    @State private var testsExpanded = false

    private var references: some View {
        Section {
            DisclosureGroup("Evidence", isExpanded: $evidenceExpanded) {
                if let page = shell.selectedPage {
                    if let capture = page.capture, page.thumbnailRef != nil {
                        Text(capture.deviceName ?? "Unknown device")
                        Text("\(capture.pixelWidth) × \(capture.pixelHeight) px · \(capture.pixelWidth > capture.pixelHeight ? "Landscape" : "Portrait")")
                        if let width = capture.viewportWidth, let height = capture.viewportHeight {
                            Text("Viewport · \(width.formatted()) × \(height.formatted())")
                        }
                    }
                    Text(page.thumbnailRef.map { ($0 as NSString).lastPathComponent } ?? "Screenshot unavailable").foregroundStyle(.secondary)
                }
                records(shell.details?.evidenceRefs ?? [])
            }
            DisclosureGroup("Tests", isExpanded: $testsExpanded) { records(shell.details?.testRefs ?? []) }
        }
    }

    @ViewBuilder private func records(_ refs: [String]) -> some View {
        if refs.isEmpty { Text("No records").foregroundStyle(.secondary) }
        ForEach(refs, id: \.self) { reference in Text(reference).textSelection(.enabled) }
    }
}
