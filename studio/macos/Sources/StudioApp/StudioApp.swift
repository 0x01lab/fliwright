import SwiftUI

@main
struct StudioApp: App {
    @State private var discovery: ProjectShell?
    private let project = Result {
        let map = try OfflineMap.load()
        let info = ProjectInfo(name: "Exio App", branch: "main") { page in
            ["product", "cart", "payment", "delivery"].contains(page.id) ? "Checkout" : "Storefront"
        }
        let shell = ProjectShell(project: info, source: map, canvas: try MetalCanvas(assets: .offline()),
                                 devices: ["iPhone 16 Pro", "Pixel 9"], actions: MapAction.offline)
        shell.device = shell.devices.first
        return shell
    }

    var body: some Scene {
        Window("Fliwright Studio", id: "project") {
            switch project {
            case .success(let shell): ProjectWindow(shell: shell)
            case .failure(let error):
                ContentUnavailableView("Cannot load offline map", systemImage: "map",
                                       description: Text(error.localizedDescription))
            }
        }
        .defaultSize(width: 1280, height: 820)
        .windowResizability(.contentMinSize)
        .commands {
            SidebarCommands()
            DiscoveryCommands(discovery: $discovery)
            CommandMenu("Map") {
                if case .success(let shell) = project {
                    ActionItems(shell: shell, items: shell.availableActions, context: shell.context, shortcuts: true)
                }
            }
        }
        Window("Discovery Observation", id: "discovery") {
            if let discovery { ProjectWindow(shell: discovery).id(ObjectIdentifier(discovery)) }
        }
        .defaultSize(width: 1280, height: 820)
        .windowResizability(.contentMinSize)
        .commands { DiscoveryCommands(discovery: $discovery) }
    }
}

private struct DiscoveryCommands: Commands {
    @Binding var discovery: ProjectShell?
    @Environment(\.openWindow) private var openWindow

    var body: some Commands {
        CommandGroup(after: .newItem) {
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
        let project = ProjectInfo(name: preview.title, branch: "Read-only discovery") { _ in "Observed Views" }
        return ProjectShell(project: project, source: preview, canvas: try MetalCanvas(assets: preview.assets))
    }
}
