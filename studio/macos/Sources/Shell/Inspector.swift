import SwiftUI

struct Inspector: View {
    @Bindable var shell: ProjectShell
    @State private var connections = true

    var body: some View {
        ScrollViewReader { scroll in
            form.onChange(of: shell.selectedTargetID) {
                if let id = shell.selectedTargetID { scroll.scrollTo(id, anchor: .center) }
            }
        }
        .onChange(of: shell.selection) {
            connections = true
            evidenceExpanded = false
            testsExpanded = false
        }
        .toolbar {
            ToolbarItemGroup {
                Menu("Actions", systemImage: "ellipsis") {
                    ActionItems(shell: shell, items: shell.availableActions, context: shell.context)
                }
                if shell.interactionActive && shell.notice == nil {
                    Button("Exit interaction layer", systemImage: "hand.tap.fill") { shell.escape() }
                        .keyboardShortcut(.cancelAction).help("Exit interaction layer")
                }
                Button("Close inspector", systemImage: "sidebar.right") { shell.select(shell.snapshot.selection(.none)) }
                    .help("Close inspector (Esc)")
                    .keyboardShortcut(shell.notice == nil && !shell.interactionActive ? .cancelAction : nil)
            }
        }
    }

    private var form: some View {
        Form {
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
        .formStyle(.grouped)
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
            .buttonStyle(.plain)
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
        if let page = shell.selectedPage {
            Label(page.title, systemImage: "rectangle.portrait").font(.headline).textSelection(.enabled)
        } else {
            Text(shell.selection.kind.rawValue.capitalized).font(.headline)
            ForEach(Array(shell.selection.ids.enumerated()), id: \.offset) { _, id in
                if let edge = shell.snapshot.transitions.first(where: { $0.id == id }) {
                    HStack {
                        endpoint(edge.fromId)
                        Image(systemName: "arrow.right")
                        endpoint(edge.toId)
                        if shell.selection.kind == .path || shell.selection.kind == .transition {
                            Spacer()
                            Button("Locate destination", systemImage: "scope") { shell.locateTransition(id) }
                                .labelStyle(.iconOnly).buttonStyle(.plain).help("Locate destination on map")
                        }
                    }
                } else { endpoint(id) }
            }
            ForEach(shell.availableActions.filter { $0.placement == .nearby }.prefix(3)) { item in
                let context = shell.context
                Button(item.hint, systemImage: item.icon) { shell.dispatch(item.id, in: context) }
                    .disabled(item.availability != .enabled).help(item.hint)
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
                    Text(page.thumbnailRef ?? "Screenshot unavailable").foregroundStyle(.secondary)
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
