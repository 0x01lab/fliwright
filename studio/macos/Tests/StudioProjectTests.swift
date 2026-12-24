import AppKit
import XCTest
@testable import StudioApp

final class StudioProjectTests: XCTestCase {
    private let scratch = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString).resolvingSymlinksInPath()

    override func tearDownWithError() throws {
        if FileManager.default.fileExists(atPath: scratch.path) { try FileManager.default.removeItem(at: scratch) }
    }

    // ProjectWindows inherits the process environment when it opens a project.
    // Keep window tests away from the user's live Server, even after a rebuild.
    private func isolateServer() throws -> URL {
        let tools = try ServerConnection.tools()
        let directory = scratch.appending(path: "server")
        let key = "FLIWRIGHT_SERVER_DIR"
        let previous = ProcessInfo.processInfo.environment[key]
        guard setenv(key, directory.path, 1) == 0 else { throw CocoaError(.fileWriteUnknown) }
        addTeardownBlock {
            if let previous { setenv(key, previous, 1) } else { unsetenv(key) }
            // A window can close while its last inventory query is in flight.
            for attempt in 0..<8 {
                let stop = Process()
                stop.executableURL = tools.node
                stop.arguments = [tools.main.path, "server", "stop", "--json"]
                stop.environment = ProcessInfo.processInfo.environment.merging([key: directory.path]) { _, value in value }
                let pipe = Pipe()
                stop.standardOutput = pipe
                try stop.run()
                let result = pipe.fileHandleForReading.readDataToEndOfFile()
                stop.waitUntilExit()
                if stop.terminationStatus == 0 { return }
                let body = try JSONSerialization.jsonObject(with: result) as? [String: Any]
                guard (body?["error"] as? [String: Any])?["code"] as? String == "SERVER_BUSY", attempt < 7 else {
                    return XCTFail(String(decoding: result, as: UTF8.self))
                }
                try await Task.sleep(for: .milliseconds(250))
            }
        }
        return directory.appending(path: "instance.json")
    }

    private func app(_ name: String) throws -> URL {
        let root = scratch.appending(path: name, directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: root.appending(path: "lib"), withIntermediateDirectories: true)
        try "name: sample\ndependencies:\n  flutter:\n    sdk: flutter\n".write(to: root.appending(path: "pubspec.yaml"), atomically: true, encoding: .utf8)
        try Data().write(to: root.appending(path: "lib/main.dart"))
        return root.resolvingSymlinksInPath()
    }

    func testProjectRequiresDirectoryMarkerOnly() throws {
        let root = try app("apps/mobile")
        try Data().write(to: root.appending(path: "fliwright.config.ts"))
        XCTAssertFalse(StudioProject.isProject(root))
        let marker = scratch.appending(path: ".fliwright")
        try Data().write(to: marker)
        XCTAssertFalse(StudioProject.isProject(scratch))
        try FileManager.default.removeItem(at: marker)
        try FileManager.default.createDirectory(at: marker, withIntermediateDirectories: false)
        XCTAssertTrue(StudioProject.isProject(scratch))
        XCTAssertFalse(StudioProject.isProject(root))
    }

    @MainActor func testInitializationRequiresConfirmationOnlyOnce() throws {
        let root = try app("mobile")
        let windows = ProjectWindows()
        try windows.present(root) { _ in false }
        XCTAssertFalse(FileManager.default.fileExists(atPath: root.appending(path: ".fliwright").path))
        XCTAssertTrue(windows.instances.isEmpty)
        XCTAssertTrue(windows.library.entries.isEmpty)
        try windows.present(root) { selected in
            XCTAssertEqual(selected.path, root.path)
            return true
        }
        XCTAssertTrue(StudioProject.isProject(root))
        let reopened = ProjectWindows()
        try reopened.present(root) { _ in XCTFail("Existing project prompted for initialization"); return false }
        XCTAssertEqual(reopened.library.entries.map(\.path), [root.path])
    }

    func testInitializePreservesExistingDataAndRejectsRedirectedStorage() throws {
        let root = try app("one")
        let folder = root.appending(path: ".fliwright")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
        let ignore = folder.appending(path: ".gitignore")
        try Data("custom\n".utf8).write(to: ignore)
        try StudioProject.initialize(root)
        let first = try String(contentsOf: ignore, encoding: .utf8)
        XCTAssertTrue(first.contains("custom\n"))
        XCTAssertTrue(first.contains("/local/"))
        try StudioProject.initialize(root)
        XCTAssertEqual(try String(contentsOf: ignore, encoding: .utf8), first)
        let other = try app("two")
        try FileManager.default.createSymbolicLink(at: other.appending(path: ".fliwright"), withDestinationURL: folder)
        XCTAssertThrowsError(try StudioProject.initialize(other))
    }

    func testRestorationIsIndependentOfRecents() throws {
        let a = try app("a")
        let b = try app("b")
        var library = ProjectLibrary()
        try library.open(a)
        try library.open(b)
        try library.open(a)
        library.close(b)
        let restored = try JSONDecoder().decode(ProjectLibrary.self, from: JSONEncoder().encode(library))
        XCTAssertEqual(restored.entries.map(\.path), [a.path, b.path])
        XCTAssertEqual(restored.restoring.map(\.path), [a.path])
        library.close(a)
        XCTAssertTrue(library.restoring.isEmpty)
    }
}

extension StudioProjectTests {
    @MainActor func testWorkspaceRestoresValidSelectionAndForgetsDeletedPage() throws {
        let root = try app("project")
        try StudioProject.initialize(root)
        let runtime = try ProjectRuntime(root: root)
        let map = MapSnapshot(projectId: "one", revision: 3, surfaces: [MapSurface(id: "page", title: "Home")], transitions: [])
        runtime.shell.replaceMap(ProjectMap(snapshot: map, changes: []))
        runtime.shell.selectPage("page")
        runtime.shell.showInspector()
        runtime.browser.selectDevice("phone")
        try runtime.saveWorkspace()
        let reopened = try ProjectRuntime(root: root)
        reopened.shell.replaceMap(ProjectMap(snapshot: map, changes: []))
        reopened.restoreWorkspace()
        XCTAssertEqual(reopened.shell.selectedPage?.id, "page")
        XCTAssertTrue(reopened.shell.inspectorVisible)
        XCTAssertEqual(reopened.browser.deviceID, "phone")
        let empty = MapSnapshot(projectId: "one", revision: 4, surfaces: [], transitions: [])
        reopened.shell.replaceMap(ProjectMap(snapshot: empty, changes: []))
        XCTAssertNil(reopened.shell.selectedPage)
        XCTAssertFalse(reopened.shell.inspectorVisible)
    }
}

extension StudioProjectTests {
    func testPreviewStaysLocalAndDoesNotOverwriteExternalChanges() throws {
        let root = try app("app")
        try StudioProject.initialize(root)
        let original = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "CanvasGolden.png")
        let store = ProjectPreviews(root: root)
        let preview = try store.publish(original, page: "home")
        XCTAssertTrue(preview.path.hasPrefix(ProjectPreviews.runtimeRoot(root).appending(path: "app-map/thumbnails/").path))
        XCTAssertLessThan(try Data(contentsOf: preview).count, try Data(contentsOf: original).count)
        let external = Data("external".utf8)
        try external.write(to: preview)
        XCTAssertThrowsError(try store.publish(original, page: "home"))
        XCTAssertEqual(try Data(contentsOf: preview), external)
    }
}

extension StudioProjectTests {
    @MainActor func testServerChoiceOnQuit() async throws {
        let descriptor = try isolateServer()
        let suite = UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let connection = ServerConnection()
        try await connection.start(simulatorsOnly: true)
        connection.close()
        let server = try XCTUnwrap(ServerConnection.lastServer)
        var finishes = 0
        var quit = ServerQuit(defaults: defaults)
        quit.prompt = { nil }
        let cancelled = await quit.run(server) { finishes += 1 }
        XCTAssertFalse(cancelled)
        XCTAssertEqual(finishes, 0)
        XCTAssertNil(defaults.string(forKey: ServerQuit.key))

        quit.prompt = { (.keep, true) }
        let kept = await quit.run(server) { finishes += 1 }
        XCTAssertTrue(kept)
        quit.prompt = { XCTFail("Remembered choice should skip the prompt"); return nil }
        _ = await quit.run(server) { finishes += 1 }
        XCTAssertEqual(finishes, 2)
        XCTAssertTrue(FileManager.default.fileExists(atPath: descriptor.path))

        defaults.removeObject(forKey: ServerQuit.key)
        _ = await quit.run(.init(path: server.path, id: "replaced")) { finishes += 1 }
        XCTAssertTrue(FileManager.default.fileExists(atPath: descriptor.path))
        quit.prompt = { (.stop, false) }
        let stopped = await quit.run(server) {
            XCTAssertTrue(FileManager.default.fileExists(atPath: descriptor.path), "Finish projects before stopping the server")
            finishes += 1
        }
        XCTAssertTrue(stopped)
        XCTAssertNil(defaults.string(forKey: ServerQuit.key))
        for _ in 0..<50 where FileManager.default.fileExists(atPath: descriptor.path) {
            try await Task.sleep(for: .milliseconds(50))
        }
        quit.prompt = { XCTFail("Quitting must not revive a stopped server"); return nil }
        _ = await quit.run(server) { finishes += 1 }
        XCTAssertFalse(FileManager.default.fileExists(atPath: descriptor.path))
        XCTAssertEqual(finishes, 5)
    }

    @MainActor func testTrustSurvivesClosingAndReopeningProjectWindow() async throws {
        let descriptor = try isolateServer()
        let root = try app("mobile")
        try StudioProject.initialize(root)
        let windows = ProjectWindows()
        try windows.present(root)
        let first = try XCTUnwrap(windows.instances[root.path])
        let window = NSWindow(contentRect: CGRect(x: 0, y: 0, width: 800, height: 600),
                              styleMask: [.titled, .closable], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        windows.register(window, for: first)
        try await first.connect()
        XCTAssertTrue(FileManager.default.fileExists(atPath: descriptor.path))
        XCTAssertFalse(first.trusted)
        try await first.open(trust: true)
        try windows.present(root)
        var saved = try JSONDecoder().decode(ProjectLibrary.self, from: JSONEncoder().encode(windows.library))
        saved.refresh()
        let restored = try XCTUnwrap(saved.restoring.first)
        XCTAssertEqual(try XCTUnwrap(restored.trustedDirectory), ProjectDirectoryID(root))
        window.close()
        for task in windows.closing.values { await task.value }

        try windows.present(root)
        let reopened = try XCTUnwrap(windows.instances[root.path])
        defer { reopened.close() }
        XCTAssertFalse(first === reopened)
        try await reopened.connect()
        XCTAssertTrue(reopened.trusted)
        try await reopened.open(trust: false)
        XCTAssertFalse(reopened.trusted)
        XCTAssertNil(windows.library.entries.first?.trustedDirectory)
        try await reopened.connect()
        XCTAssertFalse(reopened.trusted)
    }

    @MainActor func testTrustDoesNotFollowAReplacementDirectory() async throws {
        let root = try app("mobile")
        try StudioProject.initialize(root)
        let descriptor = try isolateServer()
        let approved = try XCTUnwrap(ProjectDirectoryID(root))
        var library = ProjectLibrary()
        try library.open(root)
        library.setTrust(approved, for: root)
        let id = try XCTUnwrap(library.entries.first?.id)
        try library.open(app("other"), replacing: id)
        XCTAssertNil(library.entries.first?.trustedDirectory)

        try FileManager.default.moveItem(at: root, to: scratch.appending(path: "original"))
        let replacement = try app("mobile")
        try StudioProject.initialize(replacement)
        let runtime = try ProjectRuntime(root: replacement, rememberedTrust: approved)
        defer { runtime.close() }
        try await runtime.connect()
        XCTAssertTrue(FileManager.default.fileExists(atPath: descriptor.path))
        XCTAssertFalse(runtime.trusted)
    }

    @MainActor func testRealWindowLifecycleAndDuplicateRoots() async throws {
        let first = try app("alpha")
        let second = try app("beta")
        try StudioProject.initialize(first)
        try StudioProject.initialize(second)
        let windows = ProjectWindows()
        let a = NSWindow(contentRect: CGRect(x: 0, y: 0, width: 1100, height: 720), styleMask: [.titled, .closable], backing: .buffered, defer: false)
        let b = NSWindow(contentRect: a.frame, styleMask: [.titled, .closable], backing: .buffered, defer: false)
        a.isReleasedWhenClosed = false
        b.isReleasedWhenClosed = false
        try windows.present(first)
        let original = try XCTUnwrap(windows.instances[first.path])
        windows.register(a, for: original)
        try windows.present(second)
        windows.register(b, for: try XCTUnwrap(windows.instances[second.path]))
        try windows.present(first)
        XCTAssertTrue(windows.instances[first.path] === original)
        XCTAssertEqual(windows.instances.count, 2)
        a.close()
        XCTAssertEqual(windows.library.restoring.map(\.path), [second.path])
        b.close()
        XCTAssertTrue(windows.instances.isEmpty)
        XCTAssertTrue(windows.library.restoring.isEmpty)
        for task in windows.closing.values { await task.value }
    }

    func testConflictPreservesBothVersions() throws {
        let root = try app("app")
        try StudioProject.initialize(root)
        let folder = ProjectPreviews.runtimeRoot(root).appending(path: "app-map/reviewed")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let file = folder.appending(path: "manifest.json")
        try Data("theirs".utf8).write(to: file)
        let recovery = MapRecovery(root: root)
        try recovery.retain(ReviewPreview(previewId: "id", changes: [], files: [.init(path: "manifest.json", before: "base", after: "ours")]))
        let copy = try XCTUnwrap(FileManager.default.contentsOfDirectory(at: recovery.directory, includingPropertiesForKeys: nil).first)
        let versions = try JSONDecoder().decode([[String: String]].self, from: Data(contentsOf: copy))
        XCTAssertEqual(versions.first?["disk"], "theirs")
        XCTAssertEqual(versions.first?["proposed"], "ours")
        XCTAssertEqual(try String(contentsOf: file, encoding: .utf8), "theirs")
    }
}


extension StudioProjectTests {
    @MainActor func testWelcomeInRunningStudio() async throws {
        let window = try XCTUnwrap(NSApp.windows.first { $0.title == "Welcome to Fliwright Studio" })
        let view = try XCTUnwrap(window.contentView)
        view.layoutSubtreeIfNeeded()
        XCTAssertGreaterThanOrEqual(view.bounds.width, 680)
        XCTAssertGreaterThanOrEqual(view.bounds.height, 420)
        XCTAssertTrue(window.isVisible)
        let image = try XCTUnwrap(view.bitmapImageRepForCachingDisplay(in: view.bounds))
        view.cacheDisplay(in: view.bounds, to: image)
        let preview = XCTAttachment(image: NSImage(cgImage: try XCTUnwrap(image.cgImage), size: view.bounds.size))
        preview.name = "Welcome"
        preview.lifetime = .keepAlways
        add(preview)
    }
}
