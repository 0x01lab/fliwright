import SwiftUI

@main
struct StudioApp: App {
    @Environment(\.openWindow) private var openWindow
    @State private var runtime: ProjectRuntime?
    @State private var discovery: ProjectShell?
    private let project = Result {
        let map = try OfflineMap.load()
        let info = ProjectInfo(name: "Exio App", branch: "main")
        let shell = ProjectShell(project: info, source: map, canvas: try MetalCanvas(assets: .offline()),
                                 devices: ["iPhone 16 Pro", "Pixel 9"], actions: MapAction.offline)
        shell.device = shell.devices.first
        return shell
    }

    var body: some Scene {
        Window("Fliwright Studio", id: "project") {
            switch project {
            case .success(let shell): ProjectWindow(shell: shell, openProject: { openLocalProject($runtime, openWindow) })
            case .failure(let error):
                ContentUnavailableView("Cannot load offline map", systemImage: "map",
                                       description: Text(error.localizedDescription))
            }
        }
        .windowToolbarStyle(.unified)
        .defaultSize(width: 1280, height: 820)
        .windowResizability(.contentMinSize)
        .commands {
            DiscoveryCommands(discovery: $discovery, runtime: $runtime)
            CommandMenu("Map") {
                if case .success(let shell) = project {
                    ActionItems(shell: shell, items: shell.availableActions, context: shell.context, shortcuts: true)
                }
            }
        }
        Window("Local Project", id: "local") {
            if let runtime {
                ProjectWindow(shell: runtime.shell, runtime: runtime)
                    .frame(minWidth: 940, minHeight: 580)
                    .task { await runtime.monitor() }
                    .onDisappear { runtime.close() }
                    .onReceive(NotificationCenter.default.publisher(for: NSApplication.willTerminateNotification)) { _ in
                        runtime.close()
                    }
                    .id(ObjectIdentifier(runtime))
            }
        }
        .windowToolbarStyle(.unified)
        .defaultSize(width: 1280, height: 820)
        .windowResizability(.contentMinSize)
        .commands { DiscoveryCommands(discovery: $discovery, runtime: $runtime) }
        Window("Discovery Observation", id: "discovery") {
            if let discovery { ProjectWindow(shell: discovery).id(ObjectIdentifier(discovery)) }
        }
        .windowToolbarStyle(.unified)
        .defaultSize(width: 1280, height: 820)
        .windowResizability(.contentMinSize)
        .commands { DiscoveryCommands(discovery: $discovery, runtime: $runtime) }
    }
}

private struct DiscoveryCommands: Commands {
    @Binding var discovery: ProjectShell?
    @Binding var runtime: ProjectRuntime?
    @Environment(\.openWindow) private var openWindow

    var body: some Commands {
        CommandGroup(after: .newItem) {
            Button("Open Project…") {
                openLocalProject($runtime, openWindow)
            }.keyboardShortcut("o")
            Button("Open Discovery Observation…") {
                let panel = NSOpenPanel()
                panel.allowedContentTypes = [.json]
                panel.prompt = "Open Observation"
                guard panel.runModal() == .OK, let url = panel.url else { return }
                do {
                    discovery = try Self.load(url)
                    openWindow(id: "discovery")
                } catch {
                    NSAlert(error: error).runModal()
                }
            }
        }
    }

    private static func load(_ url: URL) throws -> ProjectShell {
        let preview = try DiscoveryPreview(contentsOf: url)
        let project = ProjectInfo(name: preview.title, branch: "Read-only discovery")
        return ProjectShell(project: project, source: preview, canvas: try MetalCanvas(assets: preview.assets))
    }
}

@MainActor
private func openLocalProject(_ runtime: Binding<ProjectRuntime?>, _ openWindow: OpenWindowAction) {
    let panel = NSOpenPanel()
    panel.canChooseDirectories = true
    panel.canChooseFiles = false
    panel.prompt = "Open Project"
    guard panel.runModal() == .OK, let url = panel.url else { return }
    do {
        runtime.wrappedValue = try ProjectRuntime(root: url)
        openWindow(id: "local")
    } catch { NSAlert(error: error).runModal() }
}
