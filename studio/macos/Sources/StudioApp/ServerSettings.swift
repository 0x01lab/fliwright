import SwiftUI

struct ServerSettings: View {
    @AppStorage(ServerQuit.key) private var choice = ServerQuit.Choice.ask

    var body: some View {
        Form {
            Section {
                Picker("When Studio quits", selection: $choice) {
                    Text("Ask Every Time").tag(ServerQuit.Choice.ask)
                    Text("Keep Running").tag(ServerQuit.Choice.keep)
                    Text("Stop If Idle").tag(ServerQuit.Choice.stop)
                }
            } header: {
                Text("Fliwright Server")
            } footer: {
                Text("Studio, the CLI, and VS Code share this server. Active tasks, apps, and sessions prevent it from stopping.")
            }
        }
        .formStyle(.grouped)
        .frame(width: 440)
        .fixedSize(horizontal: false, vertical: true)
    }
}
