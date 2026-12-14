import SwiftUI

struct AppMapNavigator: View {
    @Bindable var shell: ProjectShell
    @FocusState private var filterFocused: Bool

    var body: some View {
        VStack(spacing: 0) {
            pageList
            filterBar
                .padding(8)
        }
    }

    private var pageList: some View {
        ScrollViewReader { proxy in
            List(selection: $shell.selectedPageIDs) {
                Section("App Map") {
                    ForEach(shell.groups, id: \.name) { group in
                        DisclosureGroup(isExpanded: expansion(for: group.name)) {
                            ForEach(group.pages) { page in
                                Label(page.title, systemImage: "doc")
                                    .lineLimit(1).help(page.title).tag(page.id)
                            }
                        } label: {
                            Label(group.name, systemImage: "folder")
                        }
                    }
                }
            }
            .listStyle(.sidebar)
            .overlay {
                if shell.groups.isEmpty {
                    if shell.filter.isEmpty { ContentUnavailableView("No pages", systemImage: "map") }
                    else { ContentUnavailableView.search(text: shell.filter) }
                }
            }
            .onChange(of: shell.selectedPage?.id, initial: true) { _, page in
                if let page { proxy.scrollTo(page) }
            }
        }
    }

    private var filterBar: some View {
        HStack(spacing: 6) {
            Button("Focus page filter", systemImage: "magnifyingglass") { filterFocused = true }
                .keyboardShortcut("f", modifiers: .command)
            TextField("Filter pages", text: $shell.filter)
                .textFieldStyle(.plain)
                .focused($filterFocused)
            if !shell.filter.isEmpty {
                Button("Clear filter", systemImage: "xmark.circle.fill") {
                    shell.filter = ""
                    filterFocused = true
                }
                .help("Clear filter")
            }
        }
        .labelStyle(.iconOnly)
        .buttonStyle(.borderless)
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(.quaternary, in: Capsule())
    }

    private func expansion(for group: String) -> Binding<Bool> {
        Binding(get: { !shell.collapsed.contains(group) || !shell.filter.isEmpty }, set: { expanded in
            if expanded { shell.collapsed.remove(group) } else { shell.collapsed.insert(group) }
        })
    }
}
