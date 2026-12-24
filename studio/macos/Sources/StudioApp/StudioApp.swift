import SwiftUI

@main
struct StudioApp: App {
    @NSApplicationDelegateAdaptor(StudioDelegate.self) private var delegate
    @State private var projects = ProjectWindows()
    @State private var discovery: ProjectShell?

    var body: some Scene {
        Window("Welcome to Fliwright Studio", id: "welcome") {
            WelcomeView(projects: projects, delegate: delegate)
        }
        .windowStyle(.hiddenTitleBar)
        .windowResizability(.contentSize)
        .commands { StudioCommands(projects: projects, discovery: $discovery) }

        WindowGroup("Fliwright Studio", id: "project", for: String.self) { $path in
            if let path, let runtime = projects.instances[path] {
                ProjectWindow(shell: runtime.shell, runtime: runtime)
                    .frame(minWidth: 680, minHeight: 490)
                    .background(WindowRegistration { window in projects.register(window, for: runtime) })
                    .task { await runtime.monitor() }
                    .task { await runtime.autosave() }
                    .focusedSceneValue(\.projectShell, runtime.shell)
            }
        }
        .windowToolbarStyle(.unified)
        .defaultSize(width: 1280, height: 820)
        .windowResizability(.contentMinSize)
        .commands { StudioCommands(projects: projects, discovery: $discovery) }

        Window("Discovery Observation", id: "discovery") {
            if let discovery { ProjectWindow(shell: discovery).id(ObjectIdentifier(discovery)) }
        }
        .windowToolbarStyle(.unified)
        .defaultSize(width: 1280, height: 820)
        .windowResizability(.contentMinSize)
        .commands { StudioCommands(projects: projects, discovery: $discovery) }

        Settings { ServerSettings() }
    }
}

private struct ShellKey: FocusedValueKey { typealias Value = ProjectShell }
private extension FocusedValues {
    var projectShell: ProjectShell? {
        get { self[ShellKey.self] }
        set { self[ShellKey.self] = newValue }
    }
}

private struct StudioCommands: Commands {
    let projects: ProjectWindows
    @Binding var discovery: ProjectShell?
    @Environment(\.openWindow) private var openWindow
    @FocusedValue(\.projectShell) private var shell

    var body: some Commands {
        CommandGroup(replacing: .newItem) {
            Button("Open Project…") { projects.choose() }.keyboardShortcut("o")
            Menu("Open Recent") {
                ForEach(projects.library.entries) { entry in
                    Button(entry.path) { projects.open(entry) }
                }
            }
            Button("Open Discovery Observation…") {
                let panel = NSOpenPanel()
                panel.allowedContentTypes = [.json]
                panel.prompt = "Open Observation"
                guard panel.runModal() == .OK, let url = panel.url else { return }
                do {
                    let preview = try DiscoveryPreview(contentsOf: url)
                    let info = ProjectInfo(name: preview.title, branch: "Read-only discovery")
                    discovery = ProjectShell(project: info, source: preview, canvas: try MetalCanvas(assets: preview.assets))
                    openWindow(id: "discovery")
                } catch { NSAlert(error: error).runModal() }
            }
        }
        CommandGroup(after: .appInfo) {
            Button("Check Server Version…") { projects.checkServerVersion() }
        }
        CommandGroup(after: .windowList) {
            Button("Welcome to Fliwright Studio") { projects.showWelcome() }
        }
        CommandMenu("Map") {
            if let shell { ActionItems(shell: shell, items: shell.availableActions, context: shell.context, shortcuts: true) }
        }
    }
}
