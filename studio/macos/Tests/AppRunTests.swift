import XCTest
import SwiftUI
@testable import StudioApp

final class AppRunTests: XCTestCase {
    @MainActor func testLiveAppViews() async throws {
        let env = ProcessInfo.processInfo.environment
        guard let path = env["STUDIO_LIVE_PROJECT"], let names = env["STUDIO_LIVE_SIMULATORS"]?.components(separatedBy: ","), names.count == 2 else {
            throw XCTSkip("Set a trusted Flutter fixture and two simulator names for live verification.")
        }
        let root = URL(fileURLWithPath: path).resolvingSymlinksInPath()
        let runtime = try ProjectRuntime(root: root)
        let runs = runtime.appRuns
        defer { runtime.close() }
        try await runtime.connect()
        try await runtime.open(trust: true)
        await runs.reload(runtime)
        let inventory = try await runtime.simulators(refresh: true)
        let devices = try names.map { name in
            let matches = inventory.devices.filter { $0.name == name && $0.kind == "simulator" }
            return try XCTUnwrap(matches.count == 1 ? matches.first : nil)
        }
        let window = NSWindow(contentViewController: NSHostingController(rootView:
            ProjectWindow(shell: runtime.shell, runtime: runtime, openProject: {})))
        window.setContentSize(NSSize(width: 1100, height: 680))
        window.toolbarStyle = .unified
        window.title = "Studio • App Views"
        window.center()
        window.makeKeyAndOrderFront(nil)
        defer { window.orderOut(nil) }
        try await Task.sleep(for: .seconds(1))
        for (config, device) in zip(runs.configurations.prefix(2), devices) {
            runs.choose(configuration: config)
            runs.choose(device: device)
            runs.launch(runtime)
        }
        XCTAssertEqual(runs.views.count, 2)
        for view in runs.views { view.showsLogs = true }
        let content = try XCTUnwrap(window.contentView)
        func displays(_ view: NSView) -> [SimulatorDisplay] {
            if let display = view as? SimulatorDisplay { return [display] }
            return view.subviews.flatMap { displays($0) }
        }
        func feeds() -> Set<ObjectIdentifier> {
            Set(displays(content).compactMap { display in
                guard let feed = display.feed, feed.surface != nil || feed.contents != nil else { return nil }
                return ObjectIdentifier(feed)
            })
        }
        var earlyFeeds = Set<ObjectIdentifier>()
        for _ in 0..<1800 {
            guard runs.views.contains(where: { $0.state == .starting }) else { break }
            earlyFeeds = feeds()
            if earlyFeeds.count == 2 { break }
            try await Task.sleep(for: .milliseconds(100))
        }
        XCTAssertEqual(earlyFeeds.count, 2, "Both simulators should be visible before the second app starts")
        for view in runs.views {
            for _ in 0..<480 where view.state == .starting { try await Task.sleep(for: .seconds(1)) }
            XCTAssertEqual(view.state, .running)
            guard view.state == .running else { await runs.finish(); return }
            let runID = try XCTUnwrap(view.runID)
            let page: DeviceLogPage = try await runtime.appRequest("app.logs", ["runId": runID])
            XCTAssertTrue(page.items.contains { $0.text == "Starting Flutter" })
        }
        try await Task.sleep(for: .seconds(3))
        XCTAssertEqual(feeds(), earlyFeeds, "Starting an app must keep its existing simulator feed")
        if let seconds = env["STUDIO_LIVE_PREVIEW_SECONDS"].flatMap(Int.init) { try await Task.sleep(for: .seconds(seconds)) }
        let first = try XCTUnwrap(runs.views.first)
        runs.activate(first)
        let second = try XCTUnwrap(runs.views.last)
        let runID = try XCTUnwrap(first.runID)
        let started = ContinuousClock.now
        let notice = runtime.notice
        runs.restart(first, runtime: runtime)
        XCTAssertTrue(first.restarting)
        runs.activate(second)
        for _ in 0..<600 where first.restarting { try await Task.sleep(for: .milliseconds(100)) }
        print("Flutter hot restart completed in \(started.duration(to: .now))")
        XCTAssertFalse(first.restarting)
        XCTAssertEqual(runtime.notice, notice)
        XCTAssertEqual(first.runID, runID)
        XCTAssertEqual(first.state, .running)
        XCTAssertTrue(runs.active === second)
        XCTAssertEqual(second.state, .running)
        runs.activate(first)
        runs.stop(first)
        await first.task?.value
        XCTAssertEqual(first.state, .stopped)
        let history = DeviceLog()
        await history.follow(runtime: runtime, device: first.device, app: first)
        XCTAssertNil(history.warning)
        XCTAssertTrue(history.rows.contains { $0.text.hasPrefix("Checking simulator") })
        XCTAssertTrue(history.rows.contains { $0.text == "Hot restart completed" })
        XCTAssertEqual(history.rows.last?.text, "Stopped")
        XCTAssertEqual(runs.views.last?.state, .running)
        await runs.finish()
    }

    private let configs = [LaunchConfiguration.fixture("Dev"), LaunchConfiguration.fixture("UAT")]

    private func device(_ id: String) -> LocalDevice {
        LocalDevice(id: id, name: "Phone", platform: "ios", state: "online", kind: "simulator", osVersion: nil)
    }

    @MainActor func testPreviewFollowsSimulatorReadinessBeforeFlutterStarts() throws {
        let configuration = configs[0]
        let run = AppRun(configuration: configuration, device: device("one"))
        XCTAssertTrue(run.showsSimulator)
        run.device = LocalDevice(id: "one", name: "Phone", platform: "ios", state: "shutdown", kind: "simulator", osVersion: nil)
        XCTAssertFalse(run.showsSimulator)
        run.device = device("one")
        XCTAssertEqual(run.state, .starting)
        XCTAssertTrue(run.showsSimulator)
        run.state = .running
        XCTAssertTrue(run.showsSimulator)
        run.state = .stopped
        XCTAssertFalse(run.showsSimulator)
    }

    @MainActor func testConfigurationSwitchAndDeviceConflictAreIndependent() throws {
        let runs = AppRuns()
        runs.choose(device: device("one"))
        runs.choose(configuration: configs[0])
        let original = try XCTUnwrap(runs.begin())
        runs.choose(configuration: configs[1])
        XCTAssertNil(runs.active)
        XCTAssertTrue(runs.conflict === original)
        XCTAssertNil(runs.begin())
        runs.choose(device: device("two"))
        XCTAssertEqual(runs.selection.configuration, configs[1])
        let other = try XCTUnwrap(runs.begin())
        runs.stop(other)
        runs.close(other)
        XCTAssertTrue(runs.active === original)
        runs.close(original)
        XCTAssertEqual(runs.views.count, 1)
        runs.choose(device: device("two"))
        runs.restoreActive()
        XCTAssertTrue(runs.active === original)
    }

    @MainActor func testServerProgressRespectsRunIdentityAndSequence() throws {
        let runs = AppRuns()
        let config = configs[0]
        func update(_ state: String, _ seq: Int) -> AppSnapshot {
            AppSnapshot(runId: "remote", deviceId: "one", state: state, stage: "Building with Gradle", seq: seq,
                        startedAt: 1000, configuration: config, supportsRestart: true, error: nil)
        }
        runs.receive(update("starting", 1))
        runs.updateDevices([device("one")])
        let view = try XCTUnwrap(runs.views.first)
        XCTAssertEqual(view.startTime, Date(timeIntervalSince1970: 1))
        XCTAssertEqual(view.stage, "Building with Gradle")
        runs.receive(update("running", 3))
        runs.receive(update("starting", 2))
        XCTAssertTrue(view.supportsRestart)
        runs.receive(update("stopped", 4))
        XCTAssertEqual(view.state, .stopped)
        XCTAssertEqual(runs.views.count, 1)
    }

    @MainActor func testLogsMergeBootAndLaunchWithoutDuplicatesOrCrossDeviceUpdates() {
        let one = DeviceLog(), two = DeviceLog()
        let checking = DeviceLogLine(seq: 1, time: 10, source: "Studio", text: "Checking")
        let online = DeviceLogLine(seq: 1, time: 20, source: "Device", text: "Online")
        let boot = DeviceLogPage(startedAt: 15, items: [online], more: false)
        one.updateBoot(boot, preparation: [checking])
        let first = DeviceLogLine(seq: 1, time: 30, source: "Flutter", text: "Building")
        let app = DeviceLogPage(startedAt: nil, items: [first], more: false)
        one.updateApp(app)
        one.updateApp(app)
        one.updateBoot(boot, preparation: [checking])
        XCTAssertEqual(one.rows.map(\.text), ["Checking", "Online", "Building"])
        XCTAssertTrue(two.rows.isEmpty)
        one.updateApp(DeviceLogPage(startedAt: nil, items: [.init(seq: 4, time: 40, source: "App", text: "Done")], more: false))
        XCTAssertEqual(one.rows.suffix(2).map(\.text), ["Earlier output expired", "Done"])
    }

    @MainActor func testSelectionAndRunIdentity() async throws {
        let runs = AppRuns()
        let c = configs[0]
        let first = device("one"), second = device("two")
        runs.choose(configuration: c)
        runs.choose(device: first)
        XCTAssertTrue(runs.views.isEmpty)
        let a = try XCTUnwrap(runs.begin())
        XCTAssertNil(runs.begin())
        runs.choose(device: second)
        XCTAssertNil(runs.active)
        let b = try XCTUnwrap(runs.begin())
        XCTAssertEqual(runs.views.count, 2)
        runs.activate(a)
        XCTAssertEqual(runs.selection.device?.id, "one")
        XCTAssertTrue(runs.active === a)
        XCTAssertFalse(runs.canRun)
        runs.choose(device: second)
        XCTAssertTrue(runs.active === b)
        runs.stop(b)
        XCTAssertEqual(b.state, .stopped)
        XCTAssertEqual(a.state, .starting)
        XCTAssertTrue(runs.begin() === b)
        XCTAssertEqual(runs.views.count, 2)
    }
}

extension LaunchConfiguration {
    static func fixture(_ name: String) -> Self {
        .init(name: name, cwd: ".", program: "lib/main.dart", revision: name, flutterMode: "debug",
              occurrence: 0, deviceId: nil, unsupported: false)
    }
}
