import SwiftUI

struct InspectorConnections: View {
    let shell: ProjectShell
    let details: InspectorDetails

    var body: some View {
        if details.incoming.isEmpty && details.outgoing.isEmpty {
            Text("No connections").foregroundStyle(.secondary)
        } else {
            if !details.incoming.isEmpty {
                group("Incoming", icon: "arrow.down.left", edges: details.incoming, endpoint: \.fromId)
            }
            if !details.outgoing.isEmpty {
                group("Outgoing", icon: "arrow.up.right", edges: details.outgoing, endpoint: \.toId)
            }
        }
    }

    private func group(_ title: LocalizedStringKey, icon: String, edges: [MapTransition],
                       endpoint: KeyPath<MapTransition, String>) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack {
                Label(title, systemImage: icon)
                Spacer()
                Text(edges.count, format: .number).monospacedDigit()
            }
            .font(.subheadline.bold())
            .foregroundStyle(.secondary)
            .padding(.bottom, 4)
            ForEach(edges) { edge in
                let id = edge[keyPath: endpoint]
                InspectorConnectionRow(title: shell.title(for: id)) { shell.selectPage(id) }
            }
        }
    }
}

private struct InspectorConnectionRow: View {
    let title: String
    let navigate: () -> Void
    @State private var hovered = false

    var body: some View {
        Button(action: navigate) {
            HStack {
                Text(title).lineLimit(1)
                Spacer(minLength: 6)
                Image(systemName: "chevron.right").font(.caption).foregroundStyle(.tertiary)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, 8)
            .frame(minHeight: 28)
            .background(.primary.opacity(hovered ? 0.07 : 0), in: .rect(cornerRadius: 6))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovered = $0 }
        .help("Show \(title) on map")
    }
}
