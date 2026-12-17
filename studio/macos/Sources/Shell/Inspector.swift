import SwiftUI

struct Inspector: View {
    @Bindable var shell: ProjectShell
    @State private var connections = true

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 6) {
                let title = shell.selectedPage?.title ?? shell.selection.kind.rawValue.capitalized
                Text(title).font(.headline).lineLimit(1).help(title)
                Spacer(minLength: 0)
                if shell.interactionActive && shell.notice == nil {
                    Button("Exit interaction layer", systemImage: "hand.tap.fill") { shell.escape() }
                        .keyboardShortcut(.cancelAction).help("Exit interaction layer")
                }
                Menu("Actions", systemImage: "ellipsis") {
                    ActionItems(shell: shell, items: shell.availableActions, context: shell.context)
                }.menuIndicator(.hidden).fixedSize().help("Actions")
                Button("Close inspector", systemImage: "xmark") { shell.select(shell.snapshot.selection(.none)) }
                    .help("Close inspector (Esc)")
                    .keyboardShortcut(shell.notice == nil && !shell.interactionActive ? .cancelAction : nil)
            }
            .labelStyle(.iconOnly)
            .padding(.horizontal, 14).padding(.vertical, 10)
            Divider()
            ScrollViewReader { scroll in
                ScrollView {
                    details.padding(14)
                }
                .onChange(of: shell.selectedTargetID) {
                    if let id = shell.selectedTargetID { scroll.scrollTo(id, anchor: .center) }
                }
            }
            let nearby = Array(shell.availableActions.filter { $0.placement == .nearby }.prefix(3))
            if !nearby.isEmpty {
                Divider()
                HStack {
                    ForEach(nearby) { item in
                        let context = shell.context
                        Button(item.title, systemImage: item.icon) { shell.dispatch(item.id, in: context) }
                            .disabled(item.availability != .enabled).help(item.hint)
                    }
                }
                .labelStyle(.iconOnly)
                .padding(.vertical, 9)
            }
        }
        .controlSize(.small)
        .background(.regularMaterial, in: .rect(cornerRadius: 18))
        .clipShape(.rect(cornerRadius: 18))
        .shadow(color: .black.opacity(0.16), radius: 14, y: 4)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Inspector")
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: 10) {
            Section {
                summary
                if let notice = shell.notice {
                    LabeledContent {
                        Button("Dismiss", systemImage: "xmark") { shell.notice = nil }
                            .labelStyle(.iconOnly).keyboardShortcut(.cancelAction)
                    } label: { Text(notice) }
                }
                if shell.selectedPage != nil {
                    LabeledContent("Route", value: shell.details?.route ?? "—")
                    LabeledContent("State", value: shell.details?.state ?? "—")
                    LabeledContent("Scenario", value: shell.details?.scenario ?? "—")
                }
            }
            if let layer = shell.observation {
                Section {
                    Toggle("Interaction layer", isOn: $shell.interactionActive)
                    if shell.interactionActive {
                        if let notice = layer.previewNotice { Text(notice).foregroundStyle(.secondary) }
                        if layer.targets.isEmpty { Text("No observed targets").foregroundStyle(.secondary) }
                        ForEach(layer.targets) { target in
                            targetRow(target).id(target.id)
                        }
                    }
                }
            }
            references
            if let error = shell.inspectionError {
                Text(error)
                Button("Retry") { shell.resetInspection() }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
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
        Button(shell.title(for: id)) { shell.selectPage(id) }.studioGlass().help("Show \(shell.title(for: id))")
    }

    @State private var evidenceExpanded = false
    @State private var testsExpanded = false

    private var references: some View {
        Section {
            if shell.selectedPage != nil {
                DisclosureGroup("Connections", isExpanded: $connections) {
                    ForEach(shell.details?.incoming ?? []) { edge in LabeledContent("From") { endpoint(edge.fromId) } }
                    ForEach(shell.details?.outgoing ?? []) { edge in LabeledContent("To") { endpoint(edge.toId) } }
                    if let details = shell.details, details.incoming.isEmpty && details.outgoing.isEmpty { Text("No connections") }
                    if shell.details == nil && shell.inspectionError == nil { Text("Loading…").foregroundStyle(.secondary) }
                }
            }
            DisclosureGroup("Evidence", isExpanded: $evidenceExpanded) {
                if let page = shell.selectedPage {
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
