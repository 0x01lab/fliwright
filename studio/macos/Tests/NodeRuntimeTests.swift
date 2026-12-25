import SwiftUI
import XCTest
@testable import StudioApp

final class NodeRuntimeTests: XCTestCase {
    func testDevelopmentServerIsIsolatedAndOverridesInstalledServer() throws {
        let home = URL(filePath: "/home")
        let dev = try ServerRuntime(home: home, environment: ["FLIWRIGHT_SERVER_CLI": "/checkout/dist/index.js"], debugCLI: nil)
        XCTAssertEqual(dev.cli.path, "/checkout/dist/index.js")
        XCTAssertEqual(dev.directory, "/home/.fliwright/server/development")
        let release = try ServerRuntime(home: home, environment: [:], debugCLI: nil)
        XCTAssertNil(release.directory)
        XCTAssertEqual(release.cli.path, "/home/.fliwright/runtime/current/dist/index.js")
        XCTAssertThrowsError(try ServerRuntime(home: home, environment: ["FLIWRIGHT_SERVER_CLI": "relative"], debugCLI: nil))
        let debug = try ServerRuntime(home: home, environment: ["FLIWRIGHT_SERVER_DIR": "/tmp/custom"], debugCLI: dev.cli)
        XCTAssertEqual(debug.directory, "/tmp/custom")
    }

    func testUpdateNoticeProtectsNewerAndBusyServers() throws {
        let target = ServerBuild.required
        let old = ServerBuild(version: target.version, revision: target.revision - 1, protocolVersion: target.protocolVersion)
        XCTAssertEqual(ServerUpdate.check(running: old, installed: nil, development: false)?.action, .upgrade)
        XCTAssertEqual(ServerUpdate.check(running: old, installed: target, development: false)?.action, .retry)
        XCTAssertEqual(ServerUpdate.check(running: old, installed: old, development: true)?.action, .rebuild)
        XCTAssertEqual(ServerUpdate.check(running: target, installed: old, development: false)?.action, .upgrade)
        XCTAssertNil(ServerUpdate.check(running: target, installed: target, development: false))
        XCTAssertEqual(ServerUpdate.check(running: target, installed: target, development: false, latest: "0.1.10")?.action, .upgrade)
        XCTAssertNil(ServerUpdate.check(running: target, installed: target, development: true, latest: "0.1.10"))
        XCTAssertNil(ServerUpdate.check(running: .init(version: "9.0.0", revision: 1, protocolVersion: 1), installed: nil, development: false))
    }

    func testVersionRangeMatchesServer() throws {
        let root = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../../..")
        let data = try Data(contentsOf: root.appending(path: "packages/fliwright-cli/package.json"))
        let manifest = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let metadata = try Data(contentsOf: root.appending(path: "packages/fliwright-cli/dist/server-version.json"))
        XCTAssertEqual(try JSONDecoder().decode(ServerBuild.self, from: metadata), ServerBuild.required)
        XCTAssertEqual((manifest["engines"] as? [String: String])?["node"], NodeRuntime.range)
        for version in ["v22.12.0", "v22.13.1", "v24.0.0", "v26.0.0", "v27.1.2"] {
            XCTAssertTrue(NodeRuntime.supports(version), version)
        }
        for version in ["v20.0.0", "v22.11.9", "v23.0.0", "v25.0.0", "v26.0.0-rc.1", "invalid"] {
            XCTAssertFalse(NodeRuntime.supports(version), version)
        }
    }

    func testFinderDiscoveryAndRecoveryAfterInstallation() throws {
        let home = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: home) }
        let old = home.appending(path: "bin/node")
        let current = home.appending(path: ".nvm/versions/node/v24.2.0/bin/node")
        func install(_ url: URL, _ version: String) throws {
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try "#!/bin/sh\necho '\(version)'\n".write(to: url, atomically: true, encoding: .utf8)
            try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: url.path)
        }
        func resolve(_ environment: [String: String]) throws -> URL {
            try NodeRuntime.resolve(environment: environment, home: home, systemBins: [])
        }
        XCTAssertThrowsError(try resolve(["PATH": "/usr/bin:/bin"])) { error in
            XCTAssertTrue(error.localizedDescription.contains("Node.js not found"))
        }
        try install(old, "v20.0.0")
        let env = ["PATH": old.deletingLastPathComponent().path]
        XCTAssertThrowsError(try resolve(env)) { error in
            XCTAssertTrue(error.localizedDescription.contains("v20.0.0"))
        }
        try install(current, "v24.2.0")
        XCTAssertEqual(try resolve(env).path, current.path)
        XCTAssertEqual(try resolve([:]).path, current.path)
        try install(old, "v22.12.0")
        XCTAssertEqual(try resolve(["STUDIO_NODE": old.path]).path, old.path)
    }

    @MainActor private func attachWelcome(_ name: String, in window: NSWindow) throws {
        let view = try XCTUnwrap(window.contentView)
        window.displayIfNeeded()
        let rep = try XCTUnwrap(view.bitmapImageRepForCachingDisplay(in: view.bounds))
        view.cacheDisplay(in: view.bounds, to: rep)
        XCTAssertTrue(window.isVisible)
        XCTAssertGreaterThanOrEqual(view.bounds.height, 420)
        let preview = XCTAttachment(image: NSImage(cgImage: try XCTUnwrap(rep.cgImage), size: view.bounds.size))
        preview.name = name
        preview.lifetime = .keepAlways
        add(preview)
    }

    @MainActor func testWelcomeOffersInstallationAndRetries() async throws {
        var attempts = 0
        let view = NSHostingView(rootView: WelcomeView(projects: ProjectWindows(), delegate: StudioDelegate(), startServer: {
            attempts += 1
            if attempts == 1 { throw ServerRuntime.Missing() }
            return nil
        }, findNode: { URL(filePath: "/node") }))
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 700, height: 440),
                              styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = view
        window.makeKeyAndOrderFront(nil)
        defer { window.orderOut(nil); window.contentView = nil }
        try await Task.sleep(for: .milliseconds(400))
        try attachWelcome("Install shared Server", in: window)
        XCTAssertEqual(attempts, 1)
        for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
            let event = try XCTUnwrap(NSEvent.mouseEvent(with: type, location: NSPoint(x: view.bounds.width - 74, y: 27),
                modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                context: nil, eventNumber: 0, clickCount: 1, pressure: 1))
            window.sendEvent(event)
        }
        try await Task.sleep(for: .milliseconds(400))
        XCTAssertEqual(attempts, 2)
    }

    @MainActor func testWelcomeOffersUpgradeForOldServer() async throws {
        let old = ServerBuild(version: "0.1.2", revision: 14, protocolVersion: 1)
        let view = NSHostingView(rootView: WelcomeView(projects: ProjectWindows(), delegate: StudioDelegate(),
            startServer: { (old, old, false) }, findNode: { URL(filePath: "/node") }))
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 700, height: 440),
                              styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = view
        window.makeKeyAndOrderFront(nil)
        defer { window.orderOut(nil); window.contentView = nil }
        try await Task.sleep(for: .milliseconds(400))
        try attachWelcome("Upgrade shared Server", in: window)
    }

    @MainActor func testWelcomeWithoutNode() async throws {
        let home = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: home) }
        let recovered = XCTestExpectation(description: "Check again resolves the newly installed runtime")
        let view = NSHostingView(rootView: WelcomeView(projects: ProjectWindows(), delegate: StudioDelegate(), findNode: {
            let url = try NodeRuntime.resolve(environment: [:], home: home, systemBins: [])
            recovered.fulfill()
            return url
        }))
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 700, height: 440),
                              styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = view
        window.makeKeyAndOrderFront(nil)
        defer { window.orderOut(nil); window.contentView = nil }
        try await Task.sleep(for: .milliseconds(500))
        try attachWelcome("Welcome without Node.js", in: window)
        let node = home.appending(path: ".volta/bin/node")
        try FileManager.default.createDirectory(at: node.deletingLastPathComponent(), withIntermediateDirectories: true)
        try "#!/bin/sh\necho v24.0.0\n".write(to: node, atomically: true, encoding: .utf8)
        try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: node.path)
        // Send a local click to the Check again button in the fixed-size footer.
        let point = NSPoint(x: view.bounds.width - 74, y: 36)
        for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
            let event = try XCTUnwrap(NSEvent.mouseEvent(with: type, location: point, modifierFlags: [],
                timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                context: nil, eventNumber: 0, clickCount: 1, pressure: 1))
            window.sendEvent(event)
        }
        let result = await XCTWaiter.fulfillment(of: [recovered], timeout: 3)
        XCTAssertEqual(result, .completed)
        try await Task.sleep(for: .milliseconds(250))
        try attachWelcome("Welcome after retry", in: window)
    }

    @MainActor func testWelcomeWithRecentProjects() async throws {
        let root = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let projects = ProjectWindows()
        defer { for runtime in projects.instances.values { runtime.close() } }
        for name in ["Storefront", "Flutter Gallery", "Mobile"] {
            let folder = root.appending(path: name)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try projects.present(folder) { _ in true }
        }
        try FileManager.default.removeItem(at: root.appending(path: "Storefront"))
        let view = NSHostingView(rootView: WelcomeView(projects: projects, delegate: StudioDelegate(), findNode: {
            throw NodeRuntime.Unavailable(title: "Unsupported Node.js v20.0.0")
        }))
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 700, height: 440),
                              styleMask: [.titled], backing: .buffered, defer: false)
        window.appearance = NSAppearance(named: .darkAqua)
        window.contentView = view
        window.orderFront(nil)
        defer { window.orderOut(nil); window.contentView = nil }
        try await Task.sleep(for: .milliseconds(500))
        try attachWelcome("Recent Projects", in: window)
        XCTAssertEqual(projects.library.entries.map(\.available), [true, true, false])
        XCTAssertNotNil(NSImage(named: "Fliwright"))
    }
}
