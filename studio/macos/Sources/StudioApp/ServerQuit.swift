import AppKit

@MainActor
struct ServerQuit {
    enum Choice: String { case ask, keep, stop }
    static let key = "studio.serverOnQuit"
    var defaults: UserDefaults = .standard
    var prompt: @MainActor () -> (choice: Choice, remember: Bool)? = ask

    func run(_ server: ServerConnection.Instance?, finish: () async -> Void) async -> Bool {
        let preference = Choice(rawValue: defaults.string(forKey: Self.key) ?? "") ?? .ask
        let connection = ServerConnection()
        defer { connection.close() }
        guard preference != .keep, let server, (try? await connection.connectForQuit(server)) != nil else {
            await finish()
            return true
        }

        var choice = preference
        if preference == .ask {
            guard let answer = prompt() else { return false }
            choice = answer.choice
            if answer.remember { defaults.set(choice.rawValue, forKey: Self.key) }
        }
        await finish()
        guard choice == .stop else { return true }
        do { try await connection.stopServer(server) }
        catch {
            let busy = (error as? HostFailure)?.reason == "SERVER_BUSY"
            if !busy || preference == .ask { Self.showStopFailure(busy: busy) }
        }
        return true
    }

    private static func showStopFailure(busy: Bool) {
        let alert = NSAlert()
        alert.icon = NSImage(named: "Fliwright")
        alert.messageText = busy ? "Fliwright Server is still running" : "Couldn’t confirm that Fliwright Server stopped"
        alert.informativeText = busy
            ? "A task, app, or session is still using the server. Studio will quit and leave the server running."
            : "Studio will quit. You can check the server with “fliwright server status” in Terminal."
        alert.addButton(withTitle: "Quit Studio")
        alert.runModal()
    }

    private static func ask() -> (Choice, Bool)? {
        let alert = NSAlert()
        alert.icon = NSImage(named: "Fliwright")
        alert.messageText = "Keep Fliwright Server running?"
        alert.informativeText = "The CLI and VS Code can keep using the server. It stops automatically after 5 minutes of inactivity."
        alert.showsSuppressionButton = true
        alert.suppressionButton?.title = "Don’t ask again"
        alert.addButton(withTitle: "Keep Running")
        alert.addButton(withTitle: "Stop If Idle")
        alert.addButton(withTitle: "Cancel").keyEquivalent = "\u{1b}"
        let response = alert.runModal()
        let remember = alert.suppressionButton?.state == .on
        switch response {
        case .alertFirstButtonReturn: return (.keep, remember)
        case .alertSecondButtonReturn: return (.stop, remember)
        default: return nil
        }
    }
}
