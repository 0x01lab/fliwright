import SwiftUI

struct ExplorationPanel: View {
    @Bindable var runtime: ProjectRuntime

    var body: some View {
        Form {
            if runtime.needsBridge {
                Section("Connect your Flutter app") {
                    Text("Add fliwright_bridge to pubspec.yaml. In your debug entry point, call FliwrightBridge.init() before runApp(), then run the app and connect from Devices.")
                        .textSelection(.enabled)
                    Button("Open Devices") { runtime.shell.resource = .devices }
                }
            }
            Section("Generate app map") {
                HStack(spacing: 16) {
                    VStack(alignment: .leading, spacing: 5) {
                        Text("Explore with Codex").font(.headline)
                        Text("Paste the prompt into your Codex conversation. Studio shows the pages and transitions as Codex records them.")
                            .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer()
                    Button("Copy new map prompt", systemImage: "doc.on.doc") { copyPrompt(continuing: false) }
                        .buttonStyle(.borderedProminent)
                }.padding(.vertical, 6)
                if runtime.form.scope == "surface" {
                    HStack {
                        LabeledContent("Start from", value: runtime.form.destination)
                        Button("Clear") { runtime.form.scope = "app"; runtime.form.destination = "" }
                    }
                }
            }
            Section("App Map") {
                if !runtime.trusted {
                    Label("Trust this project to view local Codex maps.", systemImage: "lock")
                } else if !runtime.online {
                    Text("Reconnect to Fliwright Server to view maps.")
                } else if let list = runtime.notebooks {
                    if list.items.isEmpty {
                        Text("Waiting for the first map from Codex.").foregroundStyle(.secondary)
                    } else {
                        Picker("Show on canvas", selection: $runtime.notebookSelection) {
                            Text("Latest exploration").tag(NotebookList.Selection.latest)
                            Text("App Map · All explorations").tag(NotebookList.Selection.project)
                            Divider()
                            ForEach(list.items, id: \.directory) { entry in
                                Text(URL(filePath: entry.directory).lastPathComponent)
                                    .tag(NotebookList.Selection.directory(entry.directory))
                            }
                        }
                        .disabled(runtime.busy)
                        .onChange(of: runtime.notebookSelection) {
                            Task { await runtime.perform { try await runtime.reload() } }
                        }
                    }
                    if let notebook = runtime.notebook, let entry = runtime.currentNotebook {
                        if let state = notebook.state { LabeledContent("Exploration", value: state.capitalized) }
                        LabeledContent("Scenario", value: notebook.scenario)
                        LabeledContent("Revision", value: String(notebook.revision.prefix(12)))
                        LabeledContent("Notebook", value: entry.directory).textSelection(.enabled)
                    }
                    if !runtime.shell.snapshot.surfaces.isEmpty || runtime.currentNotebook != nil {
                        HStack {
                            let pages = runtime.shell.snapshot.surfaces.count
                            let edges = runtime.shell.snapshot.transitions.count
                            Text("\(pages) \(pages == 1 ? "page" : "pages") · \(edges) \(edges == 1 ? "transition" : "transitions")")
                            Spacer()
                            if runtime.currentNotebook != nil {
                                Button("Copy continuation prompt", systemImage: "doc.on.doc") { copyPrompt(continuing: true) }
                            }
                            Button("View map", systemImage: "map") { runtime.shell.resource = .map }
                        }
                    }
                } else if runtime.busy {
                    ProgressView().controlSize(.small)
                } else {
                    Text("Update and restart Fliwright Server to list Codex maps.")
                }
            }
        }
        .formStyle(.grouped)
    }

    private func copyPrompt(continuing: Bool) {
        let directory = continuing ? runtime.currentNotebook?.directory : runtime.notebooks.map {
            URL(filePath: $0.root).appending(component: "map-" + UUID().uuidString).path
        }
        do {
            let text = try runtime.explorationPrompt(directory: directory)
            let pasteboard = NSPasteboard.general
            pasteboard.clearContents()
            guard pasteboard.setString(text, forType: .string) else { throw HostFailure("Could not copy the prompt.") }
            if !continuing { runtime.notebookSelection = .latest }
            runtime.notice = "Prompt copied. Paste it into your Codex conversation."
        } catch { runtime.notice = error.localizedDescription }
    }
}
