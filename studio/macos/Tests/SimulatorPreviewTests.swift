import AVFoundation
import SwiftUI
import XCTest
@testable import StudioApp

final class SimulatorPreviewTests: XCTestCase {
    private let ios = LocalDevice(id: "00000000-0000-0000-0000-000000000001", name: "iPhone", platform: "ios",
                                  state: "online", kind: "simulator", osVersion: nil)
    private let android = LocalDevice(id: "emulator-5554", name: "Pixel", platform: "android",
                                      state: "online", kind: "simulator", osVersion: nil)

    // Opt-in. Use a dedicated, unlocked emulator. Gestures are generated independently
    // of the transport under test so both previews receive the same scroll workload.
    @MainActor func testAndroidLivePreview() async throws {
        let env = ProcessInfo.processInfo.environment
        guard let serial = env["STUDIO_ANDROID_BENCH"], let adb = env["STUDIO_ANDROID_ADB"] else {
            throw XCTSkip("Set STUDIO_ANDROID_BENCH and STUDIO_ANDROID_ADB to benchmark a test AVD.")
        }
        let device = LocalDevice(id: serial, name: "Android", platform: "android", state: "online", kind: "simulator", osVersion: nil)
        let capture = try XCTUnwrap(SimulatorCapture(device))
        func shell(_ command: String) async throws {
            let process = Process()
            process.executableURL = URL(filePath: adb)
            process.arguments = ["-s", serial, "shell", command]
            try process.run()
            while process.isRunning { try await Task.sleep(for: .milliseconds(20)) }
            XCTAssertEqual(process.terminationStatus, 0)
        }
        try await shell("am start -W -a android.settings.SETTINGS >/dev/null")
        try await Task.sleep(for: .seconds(1))
        let feed = SimulatorFeed()
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 260, height: 512), styleMask: [.titled], backing: .buffered, defer: false)
        let view = SimulatorDisplay(frame: window.contentLayoutRect)
        view.wantsLayer = true
        view.layer?.contentsGravity = .resizeAspect
        view.feed = feed
        feed.view = view
        window.contentView = view
        window.center()
        window.makeKeyAndOrderFront(nil)
        let start = CACurrentMediaTime()
        var refreshes = [Double]()
        feed.didRefresh = { refreshes.append(CACurrentMediaTime()) }
        var failure: String?
        let stream = Task {
            do { try await capture.stream(feed: feed) {} }
            catch { if !Task.isCancelled { failure = error.localizedDescription } }
        }
        defer { stream.cancel(); window.orderOut(nil) }
        for _ in 0..<500 where refreshes.isEmpty && failure == nil { try await Task.sleep(for: .milliseconds(20)) }
        let first = try XCTUnwrap(refreshes.first, failure ?? "No frame")
        try await Task.sleep(for: .seconds(1))
        print("Android preview first_ms=\(Int((first-start)*1000)) screen=\(feed.size) metal=\(view.layer?.sublayers?.contains { $0 is CAMetalLayer } == true)")
        XCTAssertTrue(view.layer?.sublayers?.contains { $0 is CAMetalLayer } == true)
        for _ in 0..<3 {
            refreshes.removeAll(keepingCapacity: true)
            let begin = CACurrentMediaTime()
            try await shell("for n in 1 2; do input swipe 540 1800 540 650 900; input swipe 540 650 540 1800 900; done")
            let elapsed = CACurrentMediaTime() - begin
            let gaps = zip(refreshes, refreshes.dropFirst()).map { ($1 - $0) * 1000 }.sorted()
            print("Android preview frames=\(refreshes.count) elapsed=\(elapsed) fps=\(Double(refreshes.count) / elapsed) p95_ms=\(gaps.isEmpty ? 0 : gaps[Int(Double(gaps.count)*0.95)])")
            XCTAssertGreaterThan(refreshes.count, 1, failure ?? "No frames while scrolling")
            try await Task.sleep(for: .milliseconds(500))
        }
        // Exercise the actual control path and verify movement and Back on the Android side.
        refreshes.removeAll()
        let down = CACurrentMediaTime()
        XCTAssertTrue(feed.input(.touch(.down, CGPoint(x: 0.5, y: 0.75))))
        for i in 1...36 {
            try await Task.sleep(for: .milliseconds(16))
            XCTAssertTrue(feed.input(.touch(.move, CGPoint(x: 0.5, y: 0.75 - Double(i) / 72))))
        }
        XCTAssertTrue(feed.input(.touch(.up, CGPoint(x: 0.5, y: 0.25))))
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertGreaterThan(refreshes.count, 4)
        if let change = refreshes.first { print("Android preview drag_ms=\((change - down) * 1000) updates=\(refreshes.count)") }
        XCTAssertTrue(feed.input(.key(53)))
        try await Task.sleep(for: .seconds(1))
        try await shell("! dumpsys window | grep mCurrentFocus | grep -q com.android.settings")
        try await shell("input keyevent HOME")
        XCTAssertNil(failure)
        stream.cancel()
        await stream.value
    }

    func testAndroidControllerChecksSerialAndAvd() {
        let record = "port.serial=5554\navd.id=Pixel_10\ngrpc.port=8554\ngrpc.token=test=example"
        let endpoint = AndroidEndpoint.parse(record, serial: android.id, avd: "Pixel_10")
        XCTAssertEqual(endpoint?.port, 8554)
        XCTAssertEqual(endpoint?.token, "test=example")
        XCTAssertNil(AndroidEndpoint.parse(record, serial: android.id, avd: "other"))
        XCTAssertNil(AndroidEndpoint.parse(record, serial: "emulator-5556", avd: nil))
        XCTAssertNil(AndroidEndpoint.parse("port.serial=5554\ngrpc.port=8554", serial: android.id, avd: nil))
    }

    func testRetinaPreviewUsesFittedPixelSize() {
        let portrait = CGSize(width: 1440, height: 3120)
        let split = CGSize(width: 420, height: 750)
        for active in [true, false] {
            XCTAssertEqual(AndroidPreview.edge(in: split, screen: portrait, scale: 2, active: active), 1536)
        }
        XCTAssertEqual(AndroidPreview.edge(in: split, screen: portrait, scale: 1, active: true), 768)
        XCTAssertEqual(AndroidPreview.edge(in: split, screen: CGSize(width: 3120, height: 1440),
                                            scale: 2, active: true), 896)
        let large = CGSize(width: 800, height: 1200)
        XCTAssertEqual(AndroidPreview.edge(in: large, screen: portrait, scale: 2, active: true), 2048)
        XCTAssertEqual(AndroidPreview.edge(in: large, screen: portrait, scale: 2, active: false), 1536)
    }

    @MainActor func testFocusReusesAndroidStreamWhenBothPanesFit() async throws {
        let window = NSWindow(contentRect: CGRect(x: 0, y: 0, width: 420, height: 750),
                              styleMask: [.borderless], backing: .buffered, defer: false)
        let view = SimulatorDisplay(frame: window.contentLayoutRect)
        window.contentView = view
        let feed = SimulatorFeed()
        view.feed = feed
        feed.view = view
        let screen = CGSize(width: 708, height: 1536)
        feed.androidEdge = AndroidPreview.edge(in: view.bounds.size, screen: screen, scale: window.backingScaleFactor, active: true)
        var restarts = 0
        feed.resizeAndroid = { restarts += 1 }
        let surface = try XCTUnwrap(IOSurface(properties: [.width: 708, .height: 1536, .bytesPerElement: 4,
                                                          .pixelFormat: kCVPixelFormatType_32BGRA]))
        feed.display(surface)
        view.active = false
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertEqual(restarts, 0)
        view.frame.size = CGSize(width: 160, height: 300)
        view.updateResolution()
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertEqual(restarts, 1)
    }

    @MainActor func testAndroidSplitPreview() async throws {
        let env = ProcessInfo.processInfo.environment
        let benchmark = env["STUDIO_ANDROID_ANIMATION"] != nil
        guard let ids = env["STUDIO_ANDROID_SPLIT"]?.components(separatedBy: ","),
              (1...2).contains(ids.count), !ids.contains("") else {
            throw XCTSkip("Set STUDIO_ANDROID_SPLIT to one or two emulator serials.")
        }
        let root = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let runtime = try ProjectRuntime(root: root)
        defer { runtime.close() }
        let runs = runtime.appRuns
        let config = LaunchConfiguration.fixture("Preview")
        runs.choose(configuration: config)
        for serial in ids {
            runs.choose(device: LocalDevice(id: serial, name: serial, platform: "android", state: "online", kind: "simulator", osVersion: nil))
            _ = try XCTUnwrap(runs.begin())
        }
        let window = NSWindow(contentViewController: NSHostingController(rootView: DeviceGrid(runtime: runtime, browser: runtime.browser)))
        window.setContentSize(NSSize(width: 860, height: 800))
        if benchmark { window.level = .floating }
        window.center()
        window.makeKeyAndOrderFront(nil)
        defer { window.orderOut(nil) }
        func displays(_ view: NSView) -> [SimulatorDisplay] {
            if let screen = view as? SimulatorDisplay { return [screen] }
            return view.subviews.flatMap { displays($0) }
        }
        let content = try XCTUnwrap(window.contentView)
        for _ in 0..<150 where displays(content).count != ids.count { try await Task.sleep(for: .milliseconds(100)) }
        let screens = displays(content)
        XCTAssertEqual(screens.count, ids.count)
        let feeds = Set(screens.compactMap { $0.feed.map(ObjectIdentifier.init) })
        XCTAssertEqual(feeds.count, ids.count)
        guard screens.count == ids.count else { return }
        let ordered = screens.sorted { $0.convert(.zero as CGPoint, to: nil).x < $1.convert(.zero as CGPoint, to: nil).x }
        for screen in ordered {
            XCTAssertNotNil(screen.feed?.surface)
            XCTAssertEqual(screen.feed?.paceAndroid, ids.count > 1)
            XCTAssertTrue(screen.layer?.sublayers?.contains { $0 is CAMetalLayer } == true)
        }
        for (index, screen) in ordered.enumerated() where ordered.count == 2 {
            screen.activate?()
            XCTAssertEqual(runs.active?.id.simulator, ids[index])
            for pane in ordered {
                let feed = try XCTUnwrap(pane.feed)
                let target = AndroidPreview.edge(in: pane.bounds.size, screen: feed.size,
                                                 scale: window.backingScaleFactor, active: pane === screen)
                for _ in 0..<60 where feed.androidEdge != target {
                    try await Task.sleep(for: .milliseconds(100))
                }
                XCTAssertEqual(feed.androidEdge, target)
            }
        }
        let startingFrames = ordered.map { $0.convert($0.bounds, to: content) }
        // Only the bottom controls and outer padding should reduce the available height.
        let paneWidth = (content.bounds.width - CGFloat(ordered.count - 1)) / CGFloat(ordered.count)
        let canvas = CGSize(width: paneWidth - 24, height: content.bounds.height - 24 - 45)
        for screen in ordered {
            let feed = try XCTUnwrap(screen.feed)
            let fitted = SimulatorFrame(canvas: canvas, screen: feed.displaySize, enabled: true, android: true)
            XCTAssertEqual(screen.bounds.height, fitted.display.height, accuracy: 1,
                           "Neither single nor split previews should reserve a title row")
        }
        for run in runs.views { run.state = .running }
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertEqual(ordered.map { $0.convert($0.bounds, to: content) }, startingFrames,
                       "The preview should stay in place when the build finishes")
        XCTAssertEqual(feeds, Set(displays(content).compactMap { $0.feed.map(ObjectIdentifier.init) }))
        if benchmark { try await measureAnimation(ordered.reversed().compactMap(\.feed)) }
        if let seconds = env["STUDIO_LIVE_PREVIEW_SECONDS"].flatMap(Int.init) { try await Task.sleep(for: .seconds(seconds)) }
    }

    // Opt in on devices already displaying a continuous animation. First feed is active.
    @MainActor private func measureAnimation(_ feeds: [SimulatorFeed]) async throws {
        try await Task.sleep(for: .seconds(2))
        for round in 1...3 {
            XCTAssertTrue(feeds.allSatisfy { $0.view?.window?.occlusionState.contains(.visible) == true })
            let before = try feeds.map { try samplePixels($0) }
            var incoming = Array(repeating: [Int](), count: feeds.count)
            var copies = Array(repeating: [Double](), count: feeds.count)
            var submitted = Array(repeating: 0, count: feeds.count)
            var times = Array(repeating: [Double](), count: feeds.count)
            let start = CACurrentMediaTime()
            for (index, feed) in feeds.enumerated() {
                feed.didReceiveAndroid = { incoming[index].append($0); copies[index].append($1) }
                feed.didRefresh = { submitted[index] += 1 }
                feed.didPresent = { times[index].append($0) }
            }
            try await Task.sleep(for: .seconds(6))
            let end = CACurrentMediaTime()
            for feed in feeds { feed.didRefresh = nil; feed.didReceiveAndroid = nil }
            try await Task.sleep(for: .milliseconds(100))
            for (index, feed) in feeds.enumerated() {
                feed.didPresent = nil
                XCTAssertTrue(try samplePixels(feed) != before[index], "Mapped image did not change")
                let frames = times[index].filter { $0 >= start && $0 < end }.sorted()
                let gaps = zip(frames, frames.dropFirst()).map { ($1 - $0) * 1000 }.sorted()
                XCTAssertGreaterThan(frames.count, 1, "No Metal presentations during animation")
                let p95 = gaps.isEmpty ? 0 : gaps[Int(Double(gaps.count) * 0.95)]
                let fps = Double(frames.count) / (end - start)
                let rate = Double(submitted[index]) / (end - start)
                let samples = incoming[index]
                let received = max(0, (samples.last ?? 0) - (samples.first ?? 1) + 1)
                let copy = copies[index].sorted()
                let copy95 = copy.isEmpty ? 0 : copy[Int(Double(copy.count) * 0.95)]
                let sourceFPS = Double(received) / (end - start)
                let zero = times[index].filter { $0 == 0 }.count
                print("BENCH round=\(round) pane=\(index) size=\(feed.size) start=\(start) end=\(end) " +
                      "submit=\(rate) present=\(fps) p95=\(p95) callbacks=\(times[index].count) zero=\(zero) " +
                      "grpc=\(sourceFPS) copy95=\(copy95)")
            }
        }
    }

    @MainActor private func samplePixels(_ feed: SimulatorFeed) throws -> [UInt32] {
        let surface = try XCTUnwrap(feed.surface)
        XCTAssertEqual(surface.lock(options: .readOnly, seed: nil), 0)
        defer { surface.unlock(options: .readOnly, seed: nil) }
        var pixels = [UInt32]()
        for y in stride(from: 0, to: surface.height, by: 8) {
            for x in stride(from: 0, to: surface.width, by: 8) {
                pixels.append(surface.baseAddress.load(fromByteOffset: y * surface.bytesPerRow + x * 4, as: UInt32.self))
            }
        }
        return pixels
    }

    func testPreviewFollowsDestinationAndNeverSubstitutesAnotherDevice() {
        let phone = LocalDevice(id: "usb", name: "Phone", platform: "ios", state: "online", kind: "physical", osVersion: nil)
        let stopped = LocalDevice(id: "avd:Pixel", name: "Pixel", platform: "android", state: "shutdown", kind: "simulator", osVersion: nil)
        let devices = [phone, ios, stopped, android]
        XCTAssertEqual(SimulatorCapture.targets(devices, selection: []), [ios, android])
        XCTAssertEqual(SimulatorCapture.targets(devices, selection: [android.id, ios.id]), [android, ios])
        XCTAssertEqual(SimulatorCapture.targets(devices, selection: [phone.id, stopped.id, "missing"]), [])
    }

    func testCommandsAddressOneSimulator() throws {
        let frame = URL(filePath: "/tmp/preview frame.jpg")
        let apple = try XCTUnwrap(SimulatorCapture(ios))
        guard case .ios(let id) = apple else { return XCTFail("Expected iOS") }
        XCTAssertEqual(SimulatorCapture.screenshotArguments(id: id, frame: frame), ["simctl", "io", ios.id, "screenshot", "--type=jpeg", frame.path])
        let pixel = try XCTUnwrap(SimulatorCapture(android))
        guard case .android(let serial, _) = pixel else { return XCTFail("Expected an emulator stream") }
        XCTAssertEqual(serial, android.id)
        let ambiguous = LocalDevice(id: "booted", name: "Any", platform: "ios", state: "online", kind: "simulator", osVersion: nil)
        XCTAssertNil(SimulatorCapture(ambiguous))
    }

    func testInputUsesTheVisibleImageInBothLayouts() throws {
        for bounds in [CGRect(x: 0, y: 0, width: 320, height: 800), CGRect(x: 0, y: 0, width: 1200, height: 800)] {
            let display = SimulatorViewport(bounds: bounds, screen: CGSize(width: 400, height: 800))
            XCTAssertEqual(display.point(at: CGPoint(x: bounds.midX, y: bounds.midY)), CGPoint(x: 0.5, y: 0.5))
            XCTAssertNil(display.point(at: .zero))
            XCTAssertEqual(display.point(at: CGPoint(x: -20, y: 900), dragging: true), CGPoint(x: 0, y: 0))
            XCTAssertEqual(display.point(at: CGPoint(x: 1300, y: -10), dragging: true), CGPoint(x: 1, y: 1))
        }
        XCTAssertNil(SimulatorViewport(bounds: .zero, screen: .zero).point(at: .zero))
    }

    @MainActor func testBezelFitsBothOrientationsAndLeavesScreenCoordinatesIntact() {
        let canvas = CGSize(width: 320, height: 540)
        for screen in [CGSize(width: 400, height: 860), CGSize(width: 860, height: 400)] {
            let frame = SimulatorFrame(canvas: canvas, screen: screen, enabled: true)
            XCTAssertGreaterThan(frame.radius, frame.thickness)
            XCTAssertGreaterThan(frame.thickness, 0)
            XCTAssertLessThanOrEqual(frame.display.width + 2 * frame.thickness, canvas.width)
            XCTAssertLessThanOrEqual(frame.display.height + 2 * frame.thickness, canvas.height)
            XCTAssertEqual(frame.display.width / frame.display.height, screen.width / screen.height, accuracy: 0.001)
            let viewport = SimulatorViewport(bounds: CGRect(origin: .zero, size: frame.display), screen: screen,
                                             radius: frame.radius)
            XCTAssertNil(viewport.point(at: CGPoint(x: 1, y: 1)))
            XCTAssertEqual(viewport.point(at: .zero, dragging: true), CGPoint(x: 0, y: 1))
            XCTAssertEqual(viewport.point(at: CGPoint(x: frame.display.width / 2, y: frame.display.height / 2)),
                           CGPoint(x: 0.5, y: 0.5))
            let bare = SimulatorFrame(canvas: canvas, screen: screen, enabled: false)
            XCTAssertEqual(bare.radius, 0)
            XCTAssertEqual(bare.thickness, 0)
            XCTAssertGreaterThan(bare.display.width, frame.display.width)
        }
        XCTAssertEqual(SimulatorFrame(canvas: .zero, screen: .zero, enabled: true).display, .zero)
    }

    @MainActor func testScreenshotUsesUnframedPixelsWithoutInterruptingPreview() throws {
        let feed = SimulatorFeed()
        XCTAssertNil(feed.snapshot())
        let surface = try XCTUnwrap(IOSurface(properties: [
            .width: 120, .height: 240, .bytesPerElement: 4, .pixelFormat: kCVPixelFormatType_32BGRA
        ]))
        feed.display(surface)
        let image = try XCTUnwrap(feed.snapshot())
        XCTAssertTrue(feed.surface === surface)
        XCTAssertNil(feed.contents)
        let data = try SimulatorScreenshot.png(image)
        let source = try XCTUnwrap(CGImageSourceCreateWithData(data as CFData, nil))
        XCTAssertEqual(CGImageSourceGetType(source) as String?, "public.png")
        let saved = try XCTUnwrap(CGImageSourceCreateImageAtIndex(source, 0, nil))
        XCTAssertEqual(saved.width, 120)
        XCTAssertEqual(saved.height, 240)
        feed.freeze()
        XCTAssertTrue(feed.snapshot() === feed.contents)
    }

    @MainActor func testPausedPreviewCopiesFrozenFrameToPasteboard() async throws {
        let preview = SimulatorPreview()
        let surface = try XCTUnwrap(IOSurface(properties: [
            .width: 120, .height: 240, .bytesPerElement: 4, .pixelFormat: kCVPixelFormatType_32BGRA
        ]))
        preview.feed.display(surface)
        preview.togglePause()
        XCTAssertTrue(preview.paused)
        XCTAssertNil(preview.feed.surface)
        let image = try XCTUnwrap(preview.feed.snapshot())
        let board = NSPasteboard.withUniqueName()
        defer { board.releaseGlobally() }
        try await SimulatorScreenshot.copy(image, to: board)
        let data = try XCTUnwrap(board.data(forType: .png))
        XCTAssertEqual(NSBitmapImageRep(data: data)?.pixelsHigh, 240)
        preview.togglePause()
        XCTAssertFalse(preview.paused)
    }

    func testAndroidDeviceButtonsUseSystemHomeAndPhysicalRotation() throws {
        let payload = try XCTUnwrap(AndroidWire.input(.home, size: .zero, rotation: 0))
        let key = try XCTUnwrap(AndroidWire(payload).message(1))
        XCTAssertEqual(key.number(2), 2)
        XCTAssertEqual(key.bytes(4), Data("GoHome".utf8))
        let model = try AndroidWire(AndroidWire.rotate(landscape: true))
        XCTAssertEqual(model.number(1), 1)
        XCTAssertEqual(model.number(4), 1)
        XCTAssertEqual(try model.message(3)?.bytes(1), Data([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 180, 66]))
        XCTAssertEqual(try AndroidWire(AndroidWire.rotate(landscape: false)).message(3)?.bytes(1), Data(count: 12))
    }

    @MainActor func testRotatedSurfaceMatchesTouchAndCapture() throws {
        let feed = SimulatorFeed()
        let surface = try XCTUnwrap(IOSurface(properties: [
            .width: 120, .height: 240, .bytesPerElement: 4, .pixelFormat: kCVPixelFormatType_32BGRA
        ]))
        feed.display(surface)
        var events: [SimulatorInput] = []
        feed.send = { events.append($0); return true }
        feed.rotatedLeft = true
        XCTAssertEqual(feed.displaySize, CGSize(width: 240, height: 120))
        XCTAssertTrue(feed.input(.touch(.down, CGPoint(x: 0.2, y: 0.75))))
        XCTAssertEqual(events, [.touch(.down, CGPoint(x: 0.25, y: 0.2))])
        XCTAssertEqual(feed.snapshot()?.width, 240)
        feed.freeze()
        XCTAssertEqual(feed.snapshot()?.height, 120)
        XCTAssertEqual(feed.displaySize, CGSize(width: 240, height: 120))
    }

    @MainActor func testRecordingFinalizesPlayableMovieWithoutChangingFeed() async throws {
        let feed = SimulatorFeed()
        let surface = try XCTUnwrap(IOSurface(properties: [
            .width: 120, .height: 240, .bytesPerElement: 4, .pixelFormat: kCVPixelFormatType_32BGRA
        ]))
        feed.display(surface)
        let url = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString + ".mov")
        defer { try? FileManager.default.removeItem(at: url) }
        try Data("old".utf8).write(to: url)
        let recording = try SimulatorRecording(feed: feed, url: url)
        try await Task.sleep(for: .milliseconds(240))
        XCTAssertEqual(try Data(contentsOf: url), Data("old".utf8))
        try await recording.finish()
        XCTAssertTrue(feed.surface === surface)
        let movie = AVURLAsset(url: url)
        let duration = try await movie.load(.duration)
        XCTAssertGreaterThan(duration.seconds, 0.1)
        let tracks = try await movie.loadTracks(withMediaType: .video)
        let track = try XCTUnwrap(tracks.first)
        let size = try await track.load(.naturalSize)
        XCTAssertEqual(size, feed.displaySize)
    }

    func testSimulatorKitKeepsContactDownWhileMoving() {
        let phases: [SimulatorInput.Phase] = [.down, .move, .move, .up]
        XCTAssertEqual(phases.map { $0.simulatorEvent }, [.leftMouseDown, .leftMouseDown, .leftMouseDown, .leftMouseUp])
    }

    @MainActor func testImmediateTapFeedbackReturnsToDisplayPacingDuringDrag() {
        let feed = SimulatorFeed()
        XCTAssertFalse(feed.input(.touch(.down, .zero)))
        XCTAssertFalse(feed.presentsImmediately)
        feed.send = { _ in true }
        XCTAssertTrue(feed.input(.touch(.down, .zero)))
        XCTAssertTrue(feed.presentsImmediately)
        let point = CGPoint(x: 0.5, y: 0.5)
        XCTAssertTrue(feed.input(.touch(.move, point)))
        XCTAssertFalse(feed.presentsImmediately)
        XCTAssertTrue(feed.input(.touch(.up, point)))
        XCTAssertTrue(feed.presentsImmediately)
    }

    @MainActor func testLiveSurfaceIsPresentedDirectlyAndFrozenOnPause() throws {
        let surface = try XCTUnwrap(IOSurface(properties: [
            .width: 100, .height: 200, .bytesPerElement: 4, .pixelFormat: kCVPixelFormatType_32BGRA
        ]))
        let feed = SimulatorFeed()
        let view = SimulatorDisplay(frame: CGRect(x: 0, y: 0, width: 1200, height: 800))
        view.wantsLayer = true
        view.feed = feed
        feed.view = view
        feed.display(surface)
        let screen = try XCTUnwrap(view.layer)
        XCTAssertTrue(screen.contents as? IOSurface === surface)
        XCTAssertEqual(feed.size, CGSize(width: 100, height: 200))
        feed.freeze()
        XCTAssertNil(feed.surface)
        XCTAssertEqual(feed.contents?.width, 100)
        XCTAssertEqual(feed.contents?.height, 200)
        XCTAssertFalse(screen.contents is IOSurface)
        feed.display(surface)
        XCTAssertTrue(screen.contents as? IOSurface === surface)
        XCTAssertNil(feed.contents)
    }

    func testAndroidEmulatorWireFormat() throws {
        let size = CGSize(width: 1080, height: 2400)
        let down = SimulatorInput.touch(.down, CGPoint(x: 0.5, y: 1))
        let bytes = try XCTUnwrap(AndroidWire.input(down, size: size, rotation: 0))
        let touch = try AndroidWire(bytes).message(2)?.message(1)
        XCTAssertEqual(touch?.number(1), 540)
        XCTAssertEqual(touch?.number(2), 2399)
        XCTAssertEqual(touch?.number(4), 1024)
        let up = try XCTUnwrap(AndroidWire.input(.touch(.up, .zero), size: size, rotation: 1))
        let lift = try AndroidWire(up).message(2)?.message(1)
        XCTAssertEqual(lift?.number(1), 1079)
        XCTAssertEqual(lift?.number(2), 0)
        XCTAssertEqual(lift?.number(4), 0)
        let text = try XCTUnwrap(AndroidWire.input(.text("a b'&$"), size: size, rotation: 0))
        XCTAssertEqual(try AndroidWire(text).message(1)?.bytes(5), Data("a b'&$".utf8))
        let back = try XCTUnwrap(AndroidWire.input(.key(53), size: size, rotation: 0))
        XCTAssertEqual(try AndroidWire(back).message(1)?.bytes(4), Data("GoBack".utf8))
        XCTAssertThrowsError(try AndroidWire(Data([0x22, 0x7f])))
        XCTAssertThrowsError(try AndroidWire(Data(repeating: 0xff, count: 12)))
    }

    func testAndroidSharedImageRequest() throws {
        let request = try AndroidWire(AndroidWire.imageRequest(edge: 1024, handle: "/fw-test"))
        XCTAssertEqual(request.number(1), 1)
        XCTAssertEqual(request.number(3), 1024)
        XCTAssertEqual(request.number(4), 1024)
        let transport = try XCTUnwrap(request.message(6))
        XCTAssertEqual(transport.number(1), 1)
        XCTAssertEqual(transport.bytes(2), Data("/fw-test".utf8))
    }

    func testAndroidSharedImageBoundsAndLifetime() throws {
        let image = Data([10, 6, 8, 1, 24, 1, 32, 2])
        let frame = try XCTUnwrap(AndroidFrame(image, edge: 2))
        XCTAssertEqual(frame.width, 1)
        XCTAssertEqual(frame.height, 2)
        XCTAssertThrowsError(try AndroidFrame(image, edge: 1))
        XCTAssertThrowsError(try AndroidFrame(image + Data([34, 1, 0]), edge: 2))
        XCTAssertNil(try AndroidFrame(Data(), edge: 2))
        let first = try XCTUnwrap(AndroidSharedImage(capacity: 16))
        let second = try XCTUnwrap(AndroidSharedImage(capacity: 16))
        XCTAssertNotEqual(first.handle, second.handle)
        first.unlinkHandle()
        XCTAssertEqual(first.pixels.load(as: UInt32.self), 0)
        let result = shm_unlink(first.handle)
        let error = errno
        XCTAssertEqual(result, -1)
        XCTAssertEqual(error, ENOENT)
    }

    @MainActor func testDisablingPreviewEndsActiveGestureAndReleasesKeyboard() throws {
        let window = NSWindow(contentRect: CGRect(x: 0, y: 0, width: 400, height: 800), styleMask: [], backing: .buffered, defer: false)
        let view = SimulatorDisplay(frame: window.frame)
        window.contentView = view
        let feed = SimulatorFeed()
        let image = try XCTUnwrap(CGContext(data: nil, width: 1, height: 2, bitsPerComponent: 8, bytesPerRow: 4,
                                            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)?.makeImage())
        feed.display(image, size: view.bounds.size)
        var events: [SimulatorInput] = []
        feed.send = { events.append($0); return true }
        view.feed = feed
        view.interactive = true
        let click = try XCTUnwrap(NSEvent.mouseEvent(with: .leftMouseDown, location: CGPoint(x: 200, y: 400),
            modifierFlags: [], timestamp: 0, windowNumber: window.windowNumber, context: nil, eventNumber: 1, clickCount: 1, pressure: 1))
        view.mouseDown(with: click)
        XCTAssertTrue(window.firstResponder === view)
        let key = try XCTUnwrap(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0,
            windowNumber: window.windowNumber, context: nil, characters: "a", charactersIgnoringModifiers: "a", isARepeat: false, keyCode: 0))
        view.keyDown(with: key)
        view.interactive = false
        view.mouseDown(with: click)
        view.releaseTouch()
        XCTAssertFalse(window.firstResponder === view)
        let center = CGPoint(x: 0.5, y: 0.5)
        XCTAssertEqual(events, [.touch(.down, center), .text("a"), .touch(.up, center)])
    }
}
