import SwiftUI
import XCTest
@testable import StudioApp

@MainActor
final class RunObservationTests: XCTestCase {
    private func observation(_ task: String, device: String, state: String = "running") throws -> ObservedRun {
        let data = try JSONSerialization.data(withJSONObject: [
            "taskId": task, "runId": "run", "sessionId": "session", "kind": "run", "source": "VS Code",
            "title": "[regression/otc_trade/\(task)] 接收聊天消息", "state": state, "seq": 1, "deviceId": device,
            "total": 2, "passed": 1, "steps": [["id": "1", "title": "打开订单聊天", "testId": "case", "status": "passed"],
                ["id": "2", "title": "等待回执", "testId": "case", "status": "passed", "action": "expect", "target": "key=receipt"]]
        ])
        return try JSONDecoder().decode(ObservedRun.self, from: data)
    }

    func testActivityIgnoresOldResultsAndTracksConcurrentDevicesWithoutChangingFocus() throws {
        let a = LocalDevice(id: "emulator-5554", name: "Pixel", platform: "android", state: "online", kind: "simulator", osVersion: nil)
        let b = LocalDevice(id: "emulator-5556", name: "Pixel 9", platform: "android", state: "online", kind: "simulator", osVersion: nil)
        let apps = AppRuns()
        apps.preview(a)
        let observation = RunObservation()
        let old = try self.observation("old", device: a.id, state: "failed")
        observation.update([old])
        XCTAssertTrue(observation.activeRuns.isEmpty)
        XCTAssertEqual(old.name, "old 接收聊天消息")
        var first = try self.observation("first", device: a.id)
        var second = try self.observation("second", device: b.id)
        observation.update([second, first, old])
        func panes() -> [DevicePane] {
            DevicePane.build(apps: apps.views, devices: [a, b], previews: apps.previewKeys, activities: observation.runs)
        }
        let ids = panes().map(\.id)
        XCTAssertEqual(panes().map(\.activity?.taskId), ["first", "second"])
        XCTAssertEqual(apps.selection.device, a)
        let config = LaunchConfiguration.fixture("UAT")
        apps.choose(configuration: config)
        let app = try XCTUnwrap(apps.begin())
        XCTAssertEqual(panes().map(\.id), ids)
        XCTAssertTrue(panes().first?.app === app)
        first.state = "completed"
        observation.update([second, first, old])
        XCTAssertNil(panes().first?.activity)
        XCTAssertEqual(observation.activeRuns, [second])
        second.state = "failed"
        observation.update([second, first, old])
        XCTAssertTrue(observation.activeRuns.isEmpty)
        XCTAssertEqual(observation.runs, [second, first, old])
        XCTAssertTrue(apps.active === app)
        observation.stop()
        XCTAssertTrue(observation.runs.isEmpty)
    }

    func testClosingSelectedPreviewFocusesRemainingDevice() {
        let a = LocalDevice(id: "emulator-5554", name: "Pixel", platform: "android", state: "online", kind: "simulator", osVersion: nil)
        let b = LocalDevice(id: "emulator-5556", name: "Pixel 9", platform: "android", state: "online", kind: "simulator", osVersion: nil)
        let apps = AppRuns()
        apps.updateDevices([a, b])
        apps.preview(a)
        apps.preview(b)
        apps.closePreview(b)
        XCTAssertEqual(apps.previewKeys, [a.destinationKey])
        XCTAssertEqual(apps.selection.device, a)
    }

    func testHistorySelectionStaysOnReportWhenAnotherRunStarts() async throws {
        let runtime = try ProjectRuntime(root: FileManager.default.temporaryDirectory)
        defer { runtime.close() }
        let report = try observation("TC-CHAT-027", device: "emulator-5554", state: "completed")
        runtime.observation.update([report])
        runtime.browser.historyRunID = report.id
        let view = NSHostingView(rootView: RunHistory(runtime: runtime))
        let window = NSWindow(contentRect: CGRect(x: 0, y: 0, width: 820, height: 490), styleMask: [], backing: .buffered, defer: false)
        window.contentView = view
        window.orderFront(nil)
        defer { window.orderOut(nil) }
        try await Task.sleep(for: .milliseconds(150))
        runtime.observation.update([try observation("TC-CHAT-028", device: "emulator-5556"), report])
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(runtime.browser.historyRunID, report.id)
        func containsFeed(_ view: NSView) -> Bool {
            view is SimulatorDisplay || view.subviews.contains(where: containsFeed)
        }
        XCTAssertFalse(containsFeed(view))
        let bitmap = try XCTUnwrap(view.bitmapImageRepForCachingDisplay(in: view.bounds))
        view.cacheDisplay(in: view.bounds, to: bitmap)
        let shot = XCTAttachment(image: NSImage(cgImage: try XCTUnwrap(bitmap.cgImage), size: view.bounds.size))
        shot.name = "Run history"
        shot.lifetime = .keepAlways
        add(shot)
    }

    func testTwoToOneAndSingleCaptionThresholds() {
        XCTAssertEqual(CaptionLayout(width: 900, height: 700).deviceWidth, 600)
        XCTAssertFalse(CaptionLayout(width: 660, height: 540).compact)
        XCTAssertTrue(CaptionLayout(width: 659, height: 900).compact)
        XCTAssertTrue(CaptionLayout(width: 680, height: 490).compact)
    }

    func testDeviceMustMatchObservedRunAndBeOnline() throws {
        let data = Data(#"{"taskId":"t","runId":"r","sessionId":"s","kind":"run","state":"running","seq":1,"deviceId":"emulator-5554"}"#.utf8)
        var run = try JSONDecoder().decode(ObservedRun.self, from: data)
        let other = LocalDevice(id: "emulator-5556", name: "Pixel", platform: "android", state: "online", kind: "simulator", osVersion: nil)
        let exact = LocalDevice(id: "emulator-5554", name: "Pixel", platform: "android", state: "online", kind: "simulator", osVersion: nil)
        XCTAssertNil(run.previewDevice(in: [other]))
        XCTAssertEqual(run.previewDevice(in: [other, exact]), exact)
        for state in ["completed", "failed", "cancelled"] {
            run.state = state
            XCTAssertNil(run.previewDevice(in: [other, exact]))
            XCTAssertNil(run.previewDevice(in: [other]))
            XCTAssertNil(run.previewDevice(in: []))
        }
    }

    func testHistoryNeverBorrowsALiveSimulator() throws {
        let data = Data(#"{"taskId":"t","runId":"r","sessionId":"s","kind":"run","state":"completed","seq":2}"#.utf8)
        let run = try JSONDecoder().decode(ObservedRun.self, from: data)
        let phone = LocalDevice(id: "usb", name: "Phone", platform: "ios", state: "online", kind: "physical", osVersion: nil)
        let pixel = LocalDevice(id: "emulator-5554", name: "Pixel", platform: "android", state: "online", kind: "simulator", osVersion: nil)
        let other = LocalDevice(id: "emulator-5556", name: "Other", platform: "android", state: "online", kind: "simulator", osVersion: nil)
        XCTAssertNil(run.previewDevice(in: [phone, pixel]))
        XCTAssertNil(run.previewDevice(in: [other, pixel]))
        XCTAssertNil(run.previewDevice(in: [phone]))
    }
}

extension RunObservationTests {
    func testResultsReturnSimulatorControlWithoutChangingSelection() async throws {
        let data = Data(#"{"taskId":"t","runId":"r","sessionId":"s","kind":"run","state":"running","seq":1,"deviceId":"emulator-5554"}"#.utf8)
        let device = LocalDevice(id: "emulator-5554", name: "Pixel", platform: "android", state: "online", kind: "simulator", osVersion: nil)
        let playback = CaptionPlayback()
        var run = try JSONDecoder().decode(ObservedRun.self, from: data)
        let feed = SimulatorFeed()
        var events: [SimulatorInput] = []
        feed.send = { events.append($0); return true }
        let surface = try XCTUnwrap(IOSurface(properties: [
            .width: 100, .height: 200, .bytesPerElement: 4, .pixelFormat: kCVPixelFormatType_32BGRA
        ]))
        feed.display(surface)
        func workspace() -> some View {
            DeviceContent(run: run.active ? run : nil, device: device, playback: playback, controls: { _ in EmptyView() }) { _, reason in
                SimulatorDisplayHost(feed: feed, interactive: reason == nil) { XCTFail("Input failed") }
            }
        }
        let window = NSWindow(contentRect: CGRect(x: 0, y: 0, width: 900, height: 650), styleMask: [], backing: .buffered, defer: false)
        let view = NSHostingView(rootView: workspace())
        window.contentView = view
        window.orderFront(nil)
        defer { window.orderOut(nil) }
        var first: SimulatorDisplay?
        for state in ["running", "completed", "failed", "cancelled", "starting"] {
            run.state = state
            view.rootView = workspace()
            try await Task.sleep(for: .milliseconds(100))
            let display = try XCTUnwrap(feed.view)
            if first == nil { first = display }
            XCTAssertTrue(display === first)
            XCTAssertEqual(display.interactive, !run.active, state)
            let center = display.convert(CGPoint(x: display.bounds.midX, y: display.bounds.midY), to: nil)
            let click = try XCTUnwrap(NSEvent.mouseEvent(with: .leftMouseDown, location: center, modifierFlags: [],
                timestamp: 0, windowNumber: window.windowNumber, context: nil, eventNumber: 1, clickCount: 1, pressure: 1))
            events.removeAll()
            display.mouseDown(with: click)
            display.releaseTouch()
            XCTAssertEqual(events.count, run.active ? 0 : 2, state)
        }
    }

    func testCaptionFollowAcrossResizesAndReview() async throws {
        let device = LocalDevice(id: "emulator-5554", name: "Pixel 9", platform: "android", state: "online", kind: "simulator", osVersion: nil)
        let assets = try CanvasAssets.offline()
        let page = try XCTUnwrap(OfflineMap.load().snapshot.surfaces.first { $0.id == "product" })
        let image = try XCTUnwrap(assets.resolve(try XCTUnwrap(page.thumbnailRef))?.image)
        let playback = CaptionPlayback()
        var appearances = 0
        var disappearances = 0
        func workspace(_ count: Int, finished: Bool = false) throws -> some View {
            let steps = (0..<count).map { index -> [String: String] in
                let test = index / 4
                let title = ["Open saved product", "Add from search", "Check order"][test % 3]
                var step = ["id": String(index), "testId": String(test), "title": title,
                            "status": !finished && test == (count - 1) / 4 && (index == count - 1 || index % 4 == 0) ? "running" : "passed"]
                if index % 4 > 0 {
                    step["action"] = ["", "tap", "expect", "tap"][index % 4]
                    step["target"] = ["", "key=search", "key=product", "key=add_to_cart"][index % 4]
                }
                return step
            }
            let data = try JSONSerialization.data(withJSONObject: ["taskId": "t", "runId": "r", "sessionId": "s", "kind": "run",
                "state": finished ? "completed" : "running", "seq": count, "source": "Codex", "deviceId": device.id,
                "steps": steps, "total": 15, "passed": finished ? count / 4 : (count - 1) / 4, "skipped": finished ? 15 - count / 4 : 0])
            let run = try JSONDecoder().decode(ObservedRun.self, from: data)
            return DeviceContent(run: finished ? nil : run, device: device, playback: playback, controls: { _ in EmptyView() }) { _, _ in
                Image(decorative: image, scale: 2).resizable().scaledToFit().clipShape(RoundedRectangle(cornerRadius: 22))
                    .onAppear { appearances += 1 }
                    .onDisappear { disappearances += 1 }
            }.background(Color(nsColor: .windowBackgroundColor))
        }
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 900, height: 650), styleMask: [.borderless], backing: .buffered, defer: false)
        let view = NSHostingView(rootView: try workspace(8))
        window.contentView = view
        window.orderFront(nil)
        defer { window.orderOut(nil) }
        func inspect(_ name: String) async throws {
            try await Task.sleep(for: .milliseconds(250))
            window.layoutIfNeeded()
            let bitmap = try XCTUnwrap(view.bitmapImageRepForCachingDisplay(in: view.bounds))
            view.cacheDisplay(in: view.bounds, to: bitmap)
            let preview = XCTAttachment(image: NSImage(cgImage: try XCTUnwrap(bitmap.cgImage), size: view.bounds.size))
            preview.name = name
            preview.lifetime = .keepAlways
            add(preview)
        }
        try await inspect("Captions wide")
        window.setContentSize(CGSize(width: 390, height: 500))
        try await inspect("Captions single")
        playback.compactExpanded = true
        view.rootView = try workspace(40)
        try await inspect("Captions expanded")
        XCTAssertEqual(playback.anchor, "39")
        func scrollViews(_ view: NSView) -> [NSScrollView] {
            if let scroll = view as? NSScrollView { return [scroll] }
            return view.subviews.flatMap { scrollViews($0) }
        }
        let scroll = try XCTUnwrap(scrollViews(view).first { $0.documentVisibleRect.height < 200 })
        let document = try XCTUnwrap(scroll.documentView)
        XCTAssertLessThan(document.bounds.height - scroll.documentVisibleRect.maxY, 15)
        scroll.contentView.scroll(to: .zero)
        scroll.reflectScrolledClipView(scroll.contentView)
        NotificationCenter.default.post(name: NSScrollView.didLiveScrollNotification, object: scroll)
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertFalse(playback.following)
        playback.anchor = "15"
        try await Task.sleep(for: .milliseconds(150))
        view.rootView = try workspace(48)
        try await Task.sleep(for: .milliseconds(150))
        XCTAssertEqual(playback.anchor, "15")
        playback.resume()
        try await Task.sleep(for: .milliseconds(150))
        XCTAssertEqual(playback.anchor, "47")
        XCTAssertLessThan(document.bounds.height - scroll.documentVisibleRect.maxY, 15)
        window.setContentSize(CGSize(width: 900, height: 650))
        playback.review = ObservedRun.Step(id: "1", testId: "0", title: "Open saved product", status: "passed",
                                         attemptId: nil, action: "tap", target: "key=search", startedAt: nil, endedAt: nil)
        try await inspect("Review with live simulator")
        XCTAssertEqual(disappearances, 0)
        playback.resume()
        view.rootView = try workspace(48, finished: true)
        try await inspect("Device after completion")
        playback.compactExpanded = false
        window.setContentSize(CGSize(width: 390, height: 500))
        try await inspect("Compact device after completion")
        XCTAssertEqual(scrollViews(view).count, 1)
        XCTAssertEqual(appearances, 1)
        XCTAssertEqual(disappearances, 0)
    }
}
