import XCTest
import SwiftUI
import CodeEditSourceEditor
@testable import StudioApp

@MainActor
final class ResourceBrowserTests: XCTestCase {
    func testServerAutomationRestrictsOnlyItsDevice() throws {
        let response = #"{"devices":[{"id":"emulator-5554","destinationKey":"avd:Pixel","name":"Pixel","platform":"android","kind":"simulator","state":"online","activity":"automation"},{"id":"emulator-5556","destinationKey":"avd:Tablet","name":"Tablet","platform":"android","kind":"simulator","state":"online","activity":"idle"}],"diagnostics":[]}"#
        let inventory = try JSONDecoder().decode(DeviceInventory.self, from: Data(response.utf8))
        let pixel = try XCTUnwrap(inventory.devices.first)
        let tablet = try XCTUnwrap(inventory.devices.last)
        XCTAssertEqual(pixel.destinationKey, "avd:Pixel")
        XCTAssertEqual(pixel.previewReadOnlyReason, "Read-only during automation")
        XCTAssertNil(tablet.previewReadOnlyReason)

        let app = AppRun(configuration: .fixture("Debug"), device: tablet)
        let running = DevicePane.build(apps: [app], devices: [pixel, tablet], previews: [pixel.destinationKey, tablet.destinationKey],
                                       activities: [], onePerDevice: true)
        app.state = .stopped
        let stopped = DevicePane.build(apps: [app], devices: [pixel, tablet], previews: [pixel.destinationKey, tablet.destinationKey],
                                       activities: [], onePerDevice: true)
        XCTAssertEqual(running.map(\.id), stopped.map(\.id))
        XCTAssertEqual(stopped.count, 2)
    }

    func testVirtualUserGroupsUseIDsAndSummarizeLatestRuns() throws {
        let json = #"""
        {"virtualUsers":[{"id":"alice","name":"Visitor","scenarios":["guest"]},
                         {"id":"bob","name":"Visitor","scenarios":["registered"]},
                         {"id":"empty","name":"Unused","scenarios":["guest"]}],
         "files":[{"file":"a","errors":[],"cases":[
           {"caseId":"1","file":"a","titlePath":["same"],"duplicateIndex":0,"virtualUser":{"id":"alice","name":"Visitor"}},
           {"caseId":"2","file":"a","titlePath":["same"],"duplicateIndex":1,"virtualUser":{"id":"bob","name":"Visitor"}},
           {"caseId":"3","file":"a","titlePath":["alice"],"duplicateIndex":0}]},
          {"file":"b","errors":[],"cases":[
           {"caseId":"4","file":"b","titlePath":["disabled"],"duplicateIndex":0,"disabled":true,"virtualUser":{"id":"alice","name":"Visitor"}},
           {"caseId":"5","file":"b","titlePath":["new"],"duplicateIndex":0,"virtualUser":{"id":"alice","name":"Visitor"}}]}]}
        """#
        let catalog = try JSONDecoder().decode(TestCatalog.self, from: Data(json.utf8))
        let groups = try catalog.userGroups()
        XCTAssertEqual(groups.map(\.id), ["alice", "bob", "empty", nil])
        XCTAssertEqual(groups.map { $0.tests.map(\.id) }, [["1", "4", "5"], ["2"], [], ["3"]])
        XCTAssertEqual(groups[0].runnable.map(\.id), ["1", "5"])
        let summary = groups[0].summary([
            LocalRun(id: "new", title: "same", state: "passed", caseID: "1"),
            LocalRun(id: "old", title: "same", state: "failed", caseID: "1"),
            LocalRun(id: "other", title: "same", state: "failed", caseID: "2")
        ])
        XCTAssertEqual(summary.passed, 1)
        XCTAssertEqual(summary.failed, 0)
        XCTAssertEqual(summary.notRun, 1)
    }

    func testDestinationsKeepRecentUniqueAndFilterByPlatform() {
        let phone = LocalDevice(id: "usb", name: "Phone", platform: "ios", state: "online", kind: "physical", osVersion: "26")
        let ios = LocalDevice(id: "sim", name: "Phone", platform: "ios", state: "online", kind: "simulator", osVersion: "26")
        let pixel = LocalDevice(id: "emulator-1", name: "Pixel", platform: "android", state: "online", kind: "simulator", osVersion: "16")
        let stopped = LocalDevice(id: "avd:Pixel", name: "Pixel", platform: "android", state: "shutdown", kind: "simulator", osVersion: nil)
        let devices = [phone, ios, pixel, stopped]
        let groups = LocalDevice.groups(devices, recent: [pixel.id, "missing"], filter: "")
        XCTAssertEqual(groups.map(\.0), ["Recent", "Devices", "iOS Simulators", "Android Emulators"])
        XCTAssertEqual(groups.flatMap(\.1), [pixel, phone, ios, stopped])
        XCTAssertEqual(LocalDevice.groups(devices, recent: [pixel.id], filter: "android").flatMap(\.1).filter(\.available), [pixel])
        let browser = ResourceBrowser()
        browser.endpoint = "manual"
        browser.selectDevices([pixel.id, ios.id, pixel.id])
        XCTAssertEqual(browser.deviceIDs, [pixel.id, ios.id])
        XCTAssertTrue(browser.endpoint.isEmpty)
        browser.selectDevice(ios.id)
        XCTAssertEqual(browser.deviceIDs, [ios.id])
        XCTAssertEqual(browser.recentDevices, [ios.id, pixel.id])
    }

    func testSimulatorIdentitySurvivesAndroidPortChangesAndRejectsAmbiguity() throws {
        let stopped = LocalDevice(id: "avd:Pixel", name: "Pixel", platform: "android", state: "shutdown",
                                  kind: "simulator", osVersion: nil, avdName: "Pixel", canBoot: true)
        func running(_ serial: String, _ name: String) -> LocalDevice {
            LocalDevice(id: serial, name: name, platform: "android", state: "online", kind: "simulator", osVersion: nil, avdName: name)
        }
        let pixel = running("emulator-5554", "Pixel")
        let other = running(pixel.id, "Other")
        let rebooted = running("emulator-5556", "Pixel")
        XCTAssertEqual(try LocalDevice.simulator(pixel.destinationKey, in: [stopped]), stopped)
        XCTAssertEqual(try LocalDevice.simulator(stopped.destinationKey, in: [other, rebooted]), rebooted)
        XCTAssertThrowsError(try LocalDevice.simulator(pixel.destinationKey, in: [other]))
        XCTAssertThrowsError(try LocalDevice.simulator(pixel.destinationKey, in: [pixel, rebooted]))
    }

    func testReadOnlyDiff() {
        XCTAssertEqual(AgentRequestSheet.diff(original: "A\nB\nD", updated: "A\nC\nD"), "  A\n- B\n+ C\n  D")
        XCTAssertEqual(AgentRequestSheet.diff(original: "", updated: "New"), "+ New")
    }

    func testNativeSourceEditorLanguagesAndReadOnlyConfiguration() {
        let document = AssetDocument(source: "", revision: "fixture")
        for (path, language) in [("rules.flow.json", "json"), ("script.mjs", "javascript"),
                                 ("suite.test.mts", "typescript"), ("App.tsx", "tsx"),
                                 ("view.jsx", "jsx"), ("app.dart", "dart"), ("pubspec.yaml", "yaml")] {
            let preview = SourcePreview(document: document, path: path, selectedLine: nil)
            XCTAssertEqual(preview.language.id.rawValue, language)
            XCTAssertNotNil(preview.language.language, path)
            let configuration = SourcePreview.configuration(colorScheme: .light)
            XCTAssertFalse(configuration.behavior.isEditable)
            XCTAssertTrue(configuration.behavior.isSelectable)
            XCTAssertTrue(configuration.peripherals.showGutter)
            XCTAssertTrue(configuration.peripherals.showFoldingRibbon)
        }
    }

    func testSourcePreviewOmitsUnrelatedParsers() {
        let document = AssetDocument(source: "", revision: "fixture")
        for path in ["chip.v", "library.ml", "math.jl", "example.pl"] {
            let preview = SourcePreview(document: document, path: path, selectedLine: nil)
            XCTAssertNil(preview.language.language, path)
        }
    }

    func testNativeSourceEditorFindRevealsFoldedMatch() async throws {
        let source = """
        {
          "body": {
            "message": "中文😀 hidden"
          }
        }
        """
        let preview = SourcePreview(document: AssetDocument(source: source, revision: "fixture"),
                                    path: "rules.json", selectedLine: 2)
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 550, height: 320),
                              styleMask: [.titled], backing: .buffered, defer: false)
        let view = NSHostingView(rootView: preview.environment(\.colorScheme, .light))
        await show(window, content: view)
        defer { window.orderOut(nil); window.contentView = nil }

        try await Task.sleep(for: .milliseconds(350))
        let controller = try XCTUnwrap(descendants(of: view).compactMap { $0.nextResponder as? TextViewController }.first)
        let textView = try XCTUnwrap(controller.textView)
        XCTAssertEqual(textView.string, source)
        XCTAssertEqual(controller.cursorPositions.first?.start.line, 2)
        let match = (source as NSString).range(of: "中文😀 hidden")
        let theme = SourcePreview.configuration(colorScheme: .light).appearance.theme
        XCTAssertEqual(textView.textStorage.attribute(.foregroundColor, at: match.location, effectiveRange: nil) as? NSColor,
                       theme.strings.color)
        textView.replaceCharacters(in: match, with: "changed")
        XCTAssertEqual(textView.string, source)

        let gutter = try XCTUnwrap(descendants(of: view).first { $0 is GutterView })
        let ribbon = try XCTUnwrap(gutter.subviews.first { String(describing: type(of: $0)) == "LineFoldRibbonView" })
        let line = try XCTUnwrap(textView.layoutManager.textLineForIndex(1))
        let location = ribbon.convert(NSPoint(x: ribbon.bounds.midX, y: line.yPos + line.height / 2), to: nil)
        let click = try XCTUnwrap(NSEvent.mouseEvent(with: .leftMouseDown, location: location, modifierFlags: [],
                                                     timestamp: 0, windowNumber: window.windowNumber, context: nil,
                                                     eventNumber: 0, clickCount: 1, pressure: 1))
        ribbon.mouseDown(with: click)
        let attachments = textView.layoutManager.attachments
        XCTAssertFalse(attachments.getAttachmentsOverlapping(match).isEmpty)

        window.makeFirstResponder(textView)
        let find = try XCTUnwrap(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: .command,
                                                  timestamp: 0, windowNumber: window.windowNumber, context: nil,
                                                  characters: "f", charactersIgnoringModifiers: "f", isARepeat: false,
                                                  keyCode: 3))
        NSApp.sendEvent(find)
        try await Task.sleep(for: .milliseconds(350))
        let searchField = try XCTUnwrap(window.firstResponder as? NSTextView)
        XCTAssertTrue(searchField.isFieldEditor)
        searchField.insertText("中文😀 hidden", replacementRange: searchField.selectedRange())
        try await Task.sleep(for: .milliseconds(150))
        XCTAssertEqual(controller.cursorPositions.first?.range, match)
        XCTAssertTrue(attachments.getAttachmentsOverlapping(match).isEmpty)
    }

    private func descendants(of view: NSView) -> [NSView] {
        view.subviews + view.subviews.flatMap { descendants(of: $0) }
    }

    private func show(_ window: NSWindow, content: NSView) async {
        await withCheckedContinuation { continuation in
            DispatchQueue.main.async {
                window.contentView = content
                window.makeKeyAndOrderFront(nil)
                continuation.resume()
            }
        }
    }

    func testNativeProjectNavigationAndReadOnlySource() async throws {
        let scratch = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        let root = scratch.appending(path: "Storefront")
        let folder = root.appending(path: ".fliwright/mocks/api")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: scratch) }
        let text = """
        {
          "version": 1,
          "name": "Cart",
          "method": "GET",
          "endpoint": "/v1/cart",
          "rules": [
            { "name": "Cart with items", "status": 200 },
            { "name": "Empty cart", "status": 200, "body": [] }
          ]
        }
        """
        let file = folder.appending(path: "cart.json")
        try text.write(to: file, atomically: true, encoding: .utf8)
        let fixtures = [
            "mocks/api/orders.json": #"{"method":"POST","endpoint":"/v1/orders","rules":[{"name":"Order placed","status":201}]}"#,
            "mocks/websocket/orders.json": #"{"name":"Order updates","pushes":[{"name":"Shipped"}]}"#,
            "forms/shipping.json": #"{"version":1,"rules":[{"dataKey":"address","type":"PRESET_SKILL"}]}"#
        ]
        for (path, source) in fixtures {
            let url = root.appending(path: ".fliwright/" + path)
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try source.write(to: url, atomically: true, encoding: .utf8)
        }
        let runtime = try ProjectRuntime(root: root)
        defer { runtime.close() }
        try await runtime.connect()
        XCTAssertFalse(runtime.trusted)
        try await runtime.open(trust: true)
        let browser = runtime.browser
        let asset = try XCTUnwrap(browser.files.first { $0.title == "GET /v1/cart" })
        XCTAssertEqual(browser.files.first { $0.kind == .ws }?.items, ["Shipped"])
        XCTAssertEqual(browser.files.first { $0.kind == .form }?.items, ["address"])
        XCTAssertEqual(asset.items, ["Cart with items", "Empty cart"])
        runtime.shell.resource = .data
        await browser.read(AssetSelection(path: asset.path, index: 1), runtime)
        XCTAssertEqual(browser.document?.source, text)
        XCTAssertEqual(browser.line, 8)
        XCTAssertEqual(browser.agentContext, ".fliwright/mocks/api/cart.json:8 · Empty cart")
        let view = NSHostingView(rootView: ProjectWindow(shell: runtime.shell, runtime: runtime))
        view.frame = NSRect(x: 0, y: 0, width: 1150, height: 710)
        let window = NSWindow(contentRect: view.frame, styleMask: [.titled, .resizable], backing: .buffered, defer: false)
        await show(window, content: view)
        defer { window.orderOut(nil) }
        try await Task.sleep(for: .milliseconds(350))
        if let output = ProcessInfo.processInfo.environment["STUDIO_RESOURCE_CAPTURE"] {
            try String(window.windowNumber).write(toFile: output, atomically: true, encoding: .utf8)
            try await Task.sleep(for: .seconds(2))
        }
        runtime.shell.resource = .map
        await Task.yield()
        view.layoutSubtreeIfNeeded()
        runtime.shell.resource = asset.kind.resource
        await Task.yield()
        view.layoutSubtreeIfNeeded()
        XCTAssertEqual(runtime.shell.resource, .data)
        XCTAssertEqual(browser.document?.source, text)
        XCTAssertEqual(browser.item, "Empty cart")
        let reordered = text.replacingOccurrences(of: "Cart with items", with: "Temporary")
            .replacingOccurrences(of: "Empty cart", with: "Cart with items")
            .replacingOccurrences(of: "Temporary", with: "Empty cart")
        try reordered.write(to: file, atomically: true, encoding: .utf8)
        await browser.refresh(runtime)
        XCTAssertEqual(browser.item, "Empty cart")
        XCTAssertEqual(browser.line, 7)
        try FileManager.default.removeItem(at: file)
        await browser.refresh(runtime)
        XCTAssertNil(browser.document)
        XCTAssertNotNil(browser.sourceError)
    }
}
