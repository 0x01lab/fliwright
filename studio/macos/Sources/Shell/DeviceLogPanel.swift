import SwiftUI

struct DeviceLogPanel: View {
    let runtime: ProjectRuntime?
    let device: LocalDevice
    let app: AppRun?
    let clearPoint: DeviceLog.ClearPoint
    @Binding var expanded: Bool
    let close: () -> Void
    @State private var log = DeviceLog()

    var body: some View {
        DeviceLogContent(log: log, waitingForApp: app != nil, expanded: $expanded, close: close)
            .task(id: [runtime?.online, runtime?.trusted]) {
                let model = DeviceLog(clearPoint: clearPoint)
                log = model
                guard runtime?.online != false else { return }
                await model.follow(runtime: runtime, device: device, app: app)
            }
    }
}

struct DeviceLogContent: View {
    let log: DeviceLog
    let waitingForApp: Bool
    @Binding var expanded: Bool
    let close: () -> Void
    @State private var query = ""
    @State private var following = true
    @State private var searching = false
    @FocusState private var focused: Bool

    var body: some View {
        let lines = log.rows
        VStack(spacing: 0) {
            HStack(spacing: 9) {
                if searching {
                    TextField("Filter logs", text: $query).textFieldStyle(.plain).focused($focused)
                        .onExitCommand { toggleSearch() }
                } else {
                    Text("Logs").fontWeight(.medium)
                    Spacer(minLength: 0)
                }
                Button(searching ? "End search" : "Search logs", systemImage: searching ? "xmark.circle" : "magnifyingglass", action: toggleSearch)
                    .help(searching ? "End search" : "Search logs")
                Button(following ? "Pause scrolling" : "Follow latest", systemImage: following ? "pause.fill" : "arrow.down.to.line") { following.toggle() }
                    .help(following ? "Pause scrolling" : "Follow latest")
                Button("Copy logs", systemImage: "doc.on.doc") {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(lines.map(\.formatted).joined(separator: "\n"), forType: .string)
                }.disabled(lines.isEmpty).help("Copy visible logs")
                Button("Clear logs", systemImage: "trash") { log.clear() }
                    .disabled(!log.hasOutput).help("Clear all logs in this pane")
                Button(expanded ? "Restore preview" : "Expand logs", systemImage: expanded ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right") { expanded.toggle() }
                    .help(expanded ? "Restore preview" : "Expand logs")
                Button("Close logs", systemImage: "xmark", action: close).help("Close logs")
            }
            .font(.callout).labelStyle(.iconOnly).buttonStyle(.borderless).padding(.horizontal, 10).frame(height: 30)
            Divider()
            if let warning = log.warning {
                Text(warning).font(.caption).foregroundStyle(.secondary).textSelection(.enabled)
            }
            DeviceLogTable(rows: lines, following: $following)
                .padding(.vertical, 6)
                .overlay {
                    if lines.isEmpty && log.warning == nil && !log.filtering {
                        Text(emptyMessage)
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }
        }
        .background(.primary.opacity(0.04), in: RoundedRectangle(cornerRadius: 9))
        .onChange(of: query) { _, value in log.filter(value) }
        .onChange(of: ObjectIdentifier(log)) { log.filter(query) }
    }

    private var emptyMessage: String {
        if log.wasCleared && !log.hasOutput { return "Logs cleared" }
        if !query.isEmpty { return "No matching logs" }
        return waitingForApp ? "Waiting for launch output…" : "No recorded simulator startup output"
    }

    private func toggleSearch() {
        searching.toggle()
        query = ""
        focused = searching
    }
}
