import AppKit

struct WorkspaceState: Codable, Equatable {
    var resource: String
    var kind: SelectionIntent.Kind
    var ids: [String]
    var inspector: Bool
    var viewport: Viewport?
    var devices: [String]
    var lastTestSimulator: String?
    var virtualUserAvatars: [String: String]?
    var notebook: NotebookList.Selection
    var taskID: String?
    var sessionID: String?

    @MainActor init(_ runtime: ProjectRuntime) {
        let shell = runtime.shell
        resource = shell.resource.rawValue
        kind = shell.selection.kind
        ids = shell.selection.ids
        inspector = shell.inspectorVisible
        viewport = shell.viewport
        devices = shell.browser.destinationKeys
        lastTestSimulator = runtime.lastTestSimulator
        virtualUserAvatars = shell.browser.avatars.isEmpty ? nil : shell.browser.avatars
        notebook = runtime.notebookSelection
        taskID = runtime.task?.taskId ?? (runtime.attachID.isEmpty ? nil : runtime.attachID)
        sessionID = runtime.task?.sessionId ?? runtime.lastSessionID
    }
}

extension ProjectRuntime {
    private var workspaceURL: URL { root.appending(path: ".fliwright/local/workspace.json") }

    func loadWorkspace() {
        guard FileManager.default.fileExists(atPath: workspaceURL.path), workspaceURL.resolvingSymlinksInPath().path == workspaceURL.path else { return }
        do {
            let data = try Data(contentsOf: workspaceURL)
            let state = try JSONDecoder().decode(WorkspaceState.self, from: data)
            pendingWorkspace = state
            savedWorkspace = state
            notebookSelection = state.notebook
            attachID = state.taskID ?? ""
            lastSessionID = state.sessionID
            lastTestSimulator = state.lastTestSimulator
            browser.avatars = state.virtualUserAvatars ?? [:]
            shell.resource = Resource.workspaces.first { $0.rawValue == state.resource } ?? .map
            browser.selectDevices(state.devices)
        } catch {
            workspaceError = "Cannot read the saved workspace. \(error.localizedDescription)"
        }
    }

    func restoreWorkspace() {
        guard let state = pendingWorkspace else { return }
        pendingWorkspace = nil
        browser.selectDevices(state.devices)
        shell.restore(state)
    }

    func saveWorkspace() throws {
        if let workspaceError { throw HostFailure(workspaceError) }
        var state = WorkspaceState(self)
        if let pendingWorkspace {
            state.ids = pendingWorkspace.ids
            state.kind = pendingWorkspace.kind
            state.viewport = pendingWorkspace.viewport
            state.inspector = pendingWorkspace.inspector
            state.devices = pendingWorkspace.devices
            state.notebook = pendingWorkspace.notebook
        }
        guard state != savedWorkspace else { return }
        guard workspaceURL.resolvingSymlinksInPath().path == workspaceURL.path else { throw CocoaError(.fileWriteNoPermission) }
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        try encoder.encode(state).write(to: workspaceURL, options: .atomic)
        savedWorkspace = state
    }
}

extension ProjectRuntime {
    func autosave() async {
        while !Task.isCancelled {
            do { try await Task.sleep(for: .milliseconds(600)) } catch { return }
            do { try saveWorkspace() } catch { notice = error.localizedDescription }
        }
    }
}
