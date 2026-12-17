import SwiftUI

struct ResourceSearch: View {
    let runtime: ProjectRuntime
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var selection: String?
    @FocusState private var focused: Bool

    var body: some View {
        let matches = runtime.browser.files.filter { $0.matches(query) }
        let chosen = matches.first { $0.path == selection } ?? matches.first
        VStack {
            TextField("Find by resource name, rule or path", text: $query).focused($focused)
            List(matches, selection: $selection) { file in
                VStack(alignment: .leading) {
                    Label(file.title, systemImage: file.kind.resource.icon).lineLimit(1)
                    Text(file.path).font(.caption).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle)
                }.tag(file.path)
            }.contextMenu(forSelectionType: String.self) { _ in } primaryAction: { paths in
                if let asset = matches.first(where: { paths.contains($0.path) }) { open(asset) }
            }
            HStack {
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction)
                Button("Open") { if let chosen { open(chosen) } }.disabled(chosen == nil).keyboardShortcut(.defaultAction)
            }
        }.padding().frame(width: 540, height: 420).onAppear { focused = true }
    }

    private func open(_ asset: ProjectAsset) {
        let browser = runtime.browser
        runtime.shell.resource = asset.kind.resource
        Task { await browser.read(AssetSelection(path: asset.path), runtime) }
        dismiss()
    }
}
