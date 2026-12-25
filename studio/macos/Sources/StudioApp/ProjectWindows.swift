import SwiftUI

@MainActor final class StudioDelegate: NSObject, NSApplicationDelegate {
    weak var projects: ProjectWindows?

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows visible: Bool) -> Bool {
        if !visible { projects?.showWelcome() }
        return true
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard let projects, !projects.instances.isEmpty || !projects.closing.isEmpty || ServerConnection.lastServer != nil else {
            return .terminateNow
        }
        guard !projects.quitting else { return .terminateLater }
        projects.quitting = true
        Task {
            let confirmed = await ServerQuit().run(ServerConnection.lastServer) {
                for runtime in projects.instances.values { await runtime.finish() }
                for task in projects.closing.values { await task.value }
            }
            if !confirmed { projects.quitting = false }
            sender.reply(toApplicationShouldTerminate: confirmed)
        }
        return .terminateLater
    }
}

@MainActor @Observable final class ProjectWindows: NSObject {
    private let key = "studio.projectLibrary.v1"
    private(set) var library = ProjectLibrary()
    private(set) var instances: [String: ProjectRuntime] = [:]
    private var windows: [String: NSWindow] = [:]
    private weak var welcome: NSWindow?
    private var launch: OpenWindowAction?
    var closing: [String: Task<Void, Never>] = [:]
    var quitting = false
    var warning: String?

    private var restored = false

    func start(_ window: NSWindow, launch: OpenWindowAction, delegate: StudioDelegate) {
        welcome = window
        window.isRestorable = false
        delegate.projects = self
        guard self.launch == nil else { return }
        self.launch = launch
        guard ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] == nil else { return }
        if let data = UserDefaults.standard.data(forKey: key), let previous = try? JSONDecoder().decode(ProjectLibrary.self, from: data) {
            library = previous
            library.refresh()
        }
    }

    func restoreAfterServerStart() {
        guard launch != nil, !restored, !quitting else { return }
        restored = true
        var missing = [String]()
        for entry in library.restoring.reversed() {
            do {
                guard entry.available, StudioProject.isProject(entry.url) else { throw CocoaError(.fileNoSuchFile) }
                try present(entry.url)
            } catch {
                library.close(entry.url)
                missing.append(entry.path)
            }
        }
        save()
        if !missing.isEmpty {
            let message = "Could not restore \(missing.joined(separator: ", ")). Locate the project in Welcome."
            warning = message
            instances.values.first?.notice = message
        }
    }

    var serverCheckID = 0
    private(set) var registryCheckID: Int?

    func checkServerVersion() {
        serverCheckID += 1
        registryCheckID = serverCheckID
        showWelcome()
    }

    func showWelcome() {
        library.refresh()
        launch?(id: "welcome")
    }

    private func save() {
        guard ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] == nil else { return }
        if let data = try? JSONEncoder().encode(library) { UserDefaults.standard.set(data, forKey: key) }
    }

    func remove(_ entry: ProjectLibrary.Entry) {
        library.remove(entry.id)
        save()
    }

    func choose(replacing id: UUID? = nil) {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.prompt = id == nil ? "Open Project" : "Locate Project"
        guard panel.runModal() == .OK, let directory = panel.url else { return }
        openFolder(directory, replacing: id)
    }

    private static func confirmInitialization(_ root: URL) -> Bool {
        let alert = NSAlert()
        alert.messageText = "Initialize a Fliwright project?"
        alert.informativeText = "This folder has no .fliwright directory. Studio will create one here for project data and local workspace settings.\n\n\(root.appending(path: ".fliwright").path)"
        alert.addButton(withTitle: "Initialize and Open")
        alert.addButton(withTitle: "Cancel")
        return alert.runModal() == .alertFirstButtonReturn
    }

    func openFolder(_ directory: URL, replacing id: UUID? = nil) {
        do { try present(directory, replacing: id) }
        catch { NSAlert(error: error).runModal() }
    }

    func open(_ entry: ProjectLibrary.Entry) {
        let resolved = entry.resolving()
        guard resolved.available else { choose(replacing: entry.id); return }
        openFolder(resolved.url, replacing: entry.id)
    }

    func present(_ url: URL, replacing id: UUID? = nil, confirm: @MainActor (URL) -> Bool = ProjectWindows.confirmInitialization) throws {
        let root = url.standardizedFileURL.resolvingSymlinksInPath()
        let path = root.path
        if let pending = closing[path] {
            Task {
                await pending.value
                do { try present(root, replacing: id) } catch { NSAlert(error: error).runModal() }
            }
            return
        }
        if instances[path] == nil {
            guard try root.resourceValues(forKeys: [.isDirectoryKey]).isDirectory == true else { throw CocoaError(.fileNoSuchFile) }
            guard StudioProject.isProject(root) || confirm(root) else { return }
            try StudioProject.initialize(root)
            let trust = library.entries.first { $0.path == path }?.trustedDirectory
            let runtime = try ProjectRuntime(root: root, rememberedTrust: trust)
            try library.open(root, replacing: id)
            runtime.trustChanged = { [weak self] directory in
                guard let self else { return }
                self.library.setTrust(directory, for: root)
                self.save()
            }
            instances[path] = runtime
        } else { try library.open(root, replacing: id) }
        save()
        warning = nil
        if let window = windows[path] {
            window.deminiaturize(nil)
            window.makeKeyAndOrderFront(nil)
            welcome?.close()
        } else { launch?(id: "project", value: path) }
    }

    func register(_ window: NSWindow, for runtime: ProjectRuntime) {
        let path = runtime.root.path
        guard windows[path] !== window else { return }
        windows[path] = window
        window.isRestorable = false
        window.representedURL = runtime.root
        if let entry = library.entries.first(where: { $0.path == path }) {
            window.setFrameAutosaveName("Studio-\(entry.id.uuidString)")
        }
        NotificationCenter.default.addObserver(self, selector: #selector(didClose), name: NSWindow.willCloseNotification, object: window)
        welcome?.close()
    }

    @objc private func didClose(_ notification: Notification) {
        guard !quitting, let window = notification.object as? NSWindow,
              let path = windows.first(where: { $0.value === window })?.key,
              let runtime = instances.removeValue(forKey: path) else { return }
        NotificationCenter.default.removeObserver(self, name: NSWindow.willCloseNotification, object: window)
        windows.removeValue(forKey: path)
        library.close(runtime.root)
        save()
        closing[path] = Task {
            await runtime.finish()
            closing.removeValue(forKey: path)
        }
        if instances.isEmpty { showWelcome() }
    }
}
