import XCTest
import SwiftUI
@testable import StudioApp

@MainActor
final class ProjectRuntimeTests: XCTestCase {
    private struct Endpoint: Decodable { let url: String; let actions: [String] }
    private let root = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../../..").standardizedFileURL
    private let scratch = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    private var project: URL { scratch.appending(path: "project").resolvingSymlinksInPath() }
    private var environment: [String: String] {
        ["FLIWRIGHT_SERVER_DIR": "/tmp/fw-map-" + String(scratch.lastPathComponent.prefix(12)), "FLIWRIGHT_RUNTIME_ROOT": scratch.appending(path: "runtime").path, "FLIWRIGHT_SESSION": "", "FLIWRIGHT_AI_ENABLED": "false"]
    }
    private var fixture: String { root.appending(path: "packages/fliwright-cli/tests/studio-robot-vm.mjs").path }
    private var node: URL { get throws { try ServerConnection.tools().node } }

    private func makeProject() throws -> ProjectRuntime {
        try FileManager.default.createDirectory(at: project, withIntermediateDirectories: true)
        let config = """
        export default { scenarios: {
          base: { name: 'base', layers: [{kind: 'navigation', route: '/'}] },
          guest: { name: 'guest', extends: ['base'], layers: [] }
        } }
        """
        try config.write(to: project.appending(path: "fliwright.config.ts"), atomically: true, encoding: .utf8)
        return try ProjectRuntime(root: project, environment: environment)
    }

    private func setupProject() throws -> (ProjectRuntime, Process, Endpoint) {
        let runtime = try makeProject()
        let vm = Process()
        vm.executableURL = try node
        vm.arguments = [fixture]
        vm.currentDirectoryURL = scratch
        let pipe = Pipe()
        vm.standardOutput = pipe
        try vm.run()
        let endpoint = try JSONDecoder().decode(Endpoint.self, from: pipe.fileHandleForReading.availableData)
        return (runtime, vm, endpoint)
    }

    private func run(_ executable: URL, _ args: [String], success: Bool = true, overrides: [String: String] = [:]) throws -> String {
        let process = Process()
        process.executableURL = executable
        process.arguments = args
        process.currentDirectoryURL = project
        let flutterBin = FileManager.default.homeDirectoryForCurrentUser.appending(path: "fvm/default/bin").path
        var tools = ProcessInfo.processInfo.environment
        tools["PATH"] = (tools["PATH"] ?? "/usr/bin:/bin") + ":" + flutterBin
        process.environment = tools.merging(environment) { _, value in value }.merging(overrides) { _, value in value }
        let pipe = Pipe()
        process.standardOutput = pipe
        try process.run()
        let output = String(decoding: pipe.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
        process.waitUntilExit()
        XCTAssertEqual(process.terminationStatus == 0, success, String(output.prefix(250)))
        return output.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    @discardableResult
    private func cli(_ args: [String], success: Bool = true) throws -> [String: Any] {
        let path = root.appending(path: "packages/fliwright-cli/dist/index.js").path
        let output = try run(node, [path] + args + ["--cwd", project.path, "--json"], success: success)
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(output.utf8)) as? [String: Any])
        return body[success ? "data" : "error"] as? [String: Any] ?? [:]
    }

    private func waitFor(attempts: Int = 100, _ check: () -> Bool) async throws {
        for _ in 0..<attempts {
            if check() { return }
            try await Task.sleep(for: .milliseconds(100))
        }
        throw HostFailure("Timed out waiting for the shared worker.")
    }

    func testIdleProjectToolbarKeepsWorkspaceControls() async throws {
        let runtime = try makeProject()
        defer { runtime.close(); try? FileManager.default.removeItem(at: scratch) }
        try await runtime.connect()
        try await runtime.open(trust: true)
        runtime.shell.resource = .explore
        let controller = NSHostingController(rootView: ProjectWindow(shell: runtime.shell, runtime: runtime))
        let window = NSWindow(contentViewController: controller)
        window.setContentSize(NSSize(width: 1200, height: 600))
        window.orderFront(nil)
        defer { window.orderOut(nil) }
        await Task.yield()
        window.layoutIfNeeded()
        let toolbar = try XCTUnwrap(window.toolbar)
        let labels = toolbar.items.map(\.label)
        XCTAssertTrue(labels.contains("Resources"), "\(labels)")
        for removed in ["Find resource", "Refresh", "Open Project…"] {
            XCTAssertFalse(labels.contains(removed), "\(labels)")
        }
    }

    func testDismissedNotebookFailureStaysQuietUntilRefreshRecovers() async throws {
        try FileManager.default.createDirectory(at: project, withIntermediateDirectories: true)
        let studio = try ProjectRuntime(root: project, environment: environment, rememberedTrust: ProjectDirectoryID(project))
        let directory = scratch.appending(path: "runtime/exploration")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let profile = directory.appending(path: "capture-profile.json")
        try Data("{".utf8).write(to: profile)
        let monitor = Task { await studio.monitor() }
        defer { monitor.cancel(); studio.close(); try? FileManager.default.removeItem(at: scratch) }
        try await waitFor { !studio.busy && studio.notice != nil }
        let failure = try XCTUnwrap(studio.notice)
        XCTAssertTrue(failure.contains("explore.notebook.list"), failure)
        studio.notice = nil
        try await Task.sleep(for: .seconds(4))
        XCTAssertNil(studio.notice)
        try FileManager.default.removeItem(at: profile)
        try await waitFor { studio.notebooks != nil }
        try Data("{".utf8).write(to: profile)
        try await waitFor { studio.notice == failure }
        try FileManager.default.removeItem(at: profile)
        try await waitFor { studio.notice == nil }
    }

    func testBlankAgentMapReceivesServerUpdatesWithoutSource() async throws {
        let studio = try makeProject()
        defer { studio.close(); try? FileManager.default.removeItem(at: scratch) }
        let directory = scratch.appending(path: "runtime/exploration/blank").path
        let flags = ["--directory", directory, "--scenario", "guest"]
        try await studio.connect()
        try await studio.open(trust: true)
        studio.notebookSelection = .latest
        let result = try cli(["explore", "notebook", "init"] + flags)
        let scope = flags + ["--revision", try XCTUnwrap(result["revision"] as? String)]
        try await waitFor { studio.currentNotebook?.directory == directory }
        XCTAssertTrue(studio.shell.snapshot.surfaces.isEmpty)
        try cli(["explore", "notebook", "focus", "--location", "/home"] + scope)
        try await waitFor { studio.shell.agentTarget?.id == "/home" }
        try cli(["explore", "notebook", "control", "--action", "pause"] + scope)
        try await waitFor { studio.shell.agentTarget == nil }
        XCTAssertEqual(studio.shell.snapshot.surfaces.map(\.id), ["/home"])
        try await studio.controlExploration("resume")
        XCTAssertEqual(studio.notebook?.state, "running")
        try await studio.controlExploration("stop")
        XCTAssertEqual(studio.notebook?.state, "stopped")
    }

    func testDelayedBranchRefreshRespectsResumeInAnotherWindow() async throws {
        let studio = try makeProject()
        defer { studio.close(); try? FileManager.default.removeItem(at: scratch) }
        func git(_ args: String...) throws {
            _ = try run(URL(filePath: "/usr/bin/git"), ["-c", "user.name=Studio", "-c", "user.email=studio@example.invalid",
                "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null"] + args)
        }
        try git("init", "-q", "-b", "main")
        try git("commit", "-qm", "initial", "--allow-empty")
        try await studio.connect()
        try await studio.open(trust: true)
        let directory = scratch.appending(path: "runtime/exploration/branch").path
        let flags = ["--directory", directory, "--scenario", "guest"]
        let result = try cli(["explore", "notebook", "init"] + flags)
        let scope = flags + ["--revision", try XCTUnwrap(result["revision"] as? String)]
        studio.notebookSelection = .directory(directory)
        try await studio.reload()
        XCTAssertEqual(studio.notebook?.state, "running")
        // Hold this window's main actor while a second client handles the switch.
        try git("switch", "-qc", "feature")
        for action in ["pause", "resume"] {
            try cli(["explore", "notebook", "control", "--action", action] + scope)
        }
        try await studio.reload()
        XCTAssertEqual(studio.map?.version.ref, "refs/heads/feature")
        XCTAssertEqual(studio.notebook?.state, "running")
        try git("switch", "-q", "main")
        try await studio.reload()
        XCTAssertEqual(studio.notebook?.state, "paused")
        try await studio.controlExploration("resume")
        try await studio.reload()
        XCTAssertEqual(studio.notebook?.state, "running")
    }

    func testTrustedProjectMapTracksBranchWithoutChangingRobotMode() async throws {
        let studio = try makeProject()
        defer { studio.close(); try? FileManager.default.removeItem(at: scratch) }
        func git(_ args: String...) throws {
            _ = try run(URL(filePath: "/usr/bin/git"), ["-c", "user.name=Studio", "-c", "user.email=studio@example.invalid",
                                                    "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null"] + args)
        }
        try git("init", "-q", "-b", "main")
        let lib = project.appending(path: "lib")
        try FileManager.default.createDirectory(at: lib, withIntermediateDirectories: true)
        for route in ["home", "wallet"] {
            if route == "wallet" { try git("switch", "-qc", route) }
            let code = "final router = GoRouter(routes: [GoRoute(path: '/\(route)', builder: (_, s) => HomePage())]);"
            try code.write(to: lib.appending(path: "main.dart"), atomically: true, encoding: .utf8)
            try git("add", "lib/main.dart")
            try git("commit", "-qm", route)
        }
        try git("switch", "-q", "main")
        try await studio.connect()
        XCTAssertTrue(studio.shell.snapshot.surfaces.isEmpty)
        let initialMode = studio.form.mode
        try await studio.open(trust: true)
        XCTAssertEqual(studio.shell.snapshot.surfaces.map(\.id), ["/home"])
        for (branch, page) in [("wallet", "/wallet"), ("main", "/home")] {
            try git("switch", "-q", branch)
            try await waitFor { studio.shell.snapshot.surfaces.map(\.id) == [page] && studio.map?.version.ref == "refs/heads/" + branch }
        }
        XCTAssertEqual(studio.form.mode, initialMode)
        XCTAssertEqual(studio.map?.mode, "blackbox")
        try await studio.open(trust: false)
        XCTAssertTrue(studio.shell.snapshot.surfaces.isEmpty)
    }

    func testLiveSourceMap() async throws {
        let studio = try makeProject()
        defer { studio.close(); try? FileManager.default.removeItem(at: scratch) }
        let lib = project.appending(path: "lib")
        try FileManager.default.createDirectory(at: lib, withIntermediateDirectories: true)
        let file = lib.appending(path: "main.dart")
        let code = """
        final router = GoRouter(routes: [GoRoute(path: '/home', builder: (_, s) => HomePage()),
            GoRoute(path: '/wallet', builder: (_, s) => WalletPage())]);
        class HomePage extends StatelessWidget {
          Widget build(BuildContext context) => Scaffold(appBar: AppBar(), body:
            TextButton(onPressed: () => context.go('/wallet'), child: Text('Wallet')));
        }
        class WalletPage extends StatelessWidget { Widget build(BuildContext context) => ListView(); }
        """
        try code.write(to: file, atomically: true, encoding: .utf8)
        try await studio.connect()
        studio.form.mode = "whitebox"
        studio.notebookSelection = .latest
        XCTAssertTrue(studio.shell.snapshot.surfaces.isEmpty)
        try await studio.open(trust: true)
        XCTAssertEqual(Set(studio.shell.snapshot.surfaces.map(\.id)), ["/home", "/wallet"])
        XCTAssertEqual(studio.shell.snapshot.transitions.map(\.toId), ["/wallet"])
        XCTAssertEqual(studio.shell.snapshot.transitions.first?.status, .candidate)
        let draft = try cli(["explore", "plan", "--mode", "whitebox", "--trust-project", "--diagnostics", "false"])
        let revision = try XCTUnwrap(draft["revision"] as? String)
        try JSONSerialization.data(withJSONObject: ["ok": true, "data": draft]).write(to: project.appending(path: "draft.json"))
        let directory = scratch.appending(path: "runtime/exploration/guest").path
        let book = ["--directory", directory, "--scenario", "guest"]
        try cli(["explore", "notebook", "init", "--plan", "draft.json"] + book)
        let image = try XCTUnwrap(Bundle.main.url(forResource: "StoreCatalog", withExtension: "png"))
        let scope = book + ["--revision", revision]
        studio.shell.toggleFollow()
        try cli(["explore", "notebook", "focus", "--location", "/home"] + scope)
        try await waitFor { studio.shell.agentTarget?.id == "/home" }
        let visit = ["explore", "notebook", "visit", "--action", "tap", "--image", image.path] + scope
        try cli(visit + ["--id", "v1", "--start", "--location", "/home", "--title", "Home"])
        try await waitFor { studio.shell.snapshot.surfaces.first { $0.id == "/home" }?.thumbnailRef != nil }
        XCTAssertEqual(studio.shell.snapshot.surfaces.count, 2)
        XCTAssertEqual(studio.shell.snapshot.transitions.first?.status, .candidate)
        try cli(visit + ["--id", "v2", "--from", "v1", "--location", "/wallet", "--title", "Wallet"])
        try await waitFor { studio.shell.snapshot.transitions.count == 1 && studio.shell.snapshot.transitions[0].status == nil }
        let visual = code.replacingOccurrences(of: "Text('Wallet')", with: "Text('Balance')")
        try visual.write(to: file, atomically: true, encoding: .utf8)
        try await waitFor { studio.shell.snapshot.surfaces.contains { $0.id == "/home" && $0.stale == true && $0.thumbnailRef != nil } }
        XCTAssertNil(studio.shell.snapshot.transitions.first?.status)
        try code.replacingOccurrences(of: "/wallet", with: "/profile").write(to: file, atomically: true, encoding: .utf8)
        try await waitFor { studio.shell.snapshot.transitions.contains { $0.toId == "/profile" && $0.status == .candidate } }
        XCTAssertEqual(studio.shell.snapshot.transitions.first { $0.toId == "/wallet" }?.status, .recheck)
    }

    func testExternalNotebookOnCanvas() async throws {
        let studio = try makeProject()
        defer {
            studio.close()
            try? FileManager.default.removeItem(at: scratch)
        }
        try await studio.connect()
        let directory = scratch.appending(path: "runtime/exploration/guest").path
        let plan = #"{"ok":true,"data":{"revision":"rev","scenarios":[{"name":"guest"}],"pages":[{"id":"home","location":"/"},{"id":"pending","location":"/pending"}]}}"#
        try plan.write(to: project.appending(path: "plan.json"), atomically: true, encoding: .utf8)
        let png = try XCTUnwrap(Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="))
        try png.write(to: project.appending(path: "shot.png"))
        let book = ["--directory", directory, "--scenario", "guest"]
        try cli(["explore", "notebook", "init", "--plan", "plan.json"] + book)
        func visit(_ id: String, _ location: String, _ flags: [String]) throws {
            try cli(["explore", "notebook", "visit", "--revision", "rev", "--image", "shot.png",
                     "--title", id, "--action", "tap", "--id", id, "--location", location] + flags + book)
        }
        try visit("Home", "/", ["--start"])
        try await studio.reload()
        XCTAssertEqual(studio.notebookSelection, .project)
        XCTAssertEqual(studio.shell.snapshot.surfaces.map(\.title), ["Home"])
        let localImage = try XCTUnwrap(studio.shell.snapshot.surfaces.first?.thumbnailRef)
        let localFile = URL(filePath: localImage)
        XCTAssertEqual(localFile.path, localFile.resolvingSymlinksInPath().path)
        XCTAssertEqual(try Data(contentsOf: localFile), png)
        XCTAssertNotNil(CanvasAssets.project().resolve(localImage), localImage)
        studio.notebookSelection = .latest
        try await studio.open(trust: true)
        try await studio.reload()
        XCTAssertEqual(studio.shell.snapshot.surfaces.map(\.title), ["Home"])
        try cli(["explore", "notebook", "focus", "--revision", "rev", "--location", "/pending"] + book)
        try await waitFor { studio.shell.snapshot.surfaces.contains { $0.id == "/pending" && $0.exploring == true } }
        try visit("Menu", "view:menu", ["--from", "Home"])
        try await waitFor { studio.shell.snapshot.transitions.first?.toId == "view:menu" }
        try visit("Restored", "/", ["--from", "Menu", "--transition", "reset"])
        try await studio.reload()
        let snapshot = studio.shell.snapshot
        XCTAssertEqual(snapshot.surfaces.map(\.title), ["Restored", "Menu"])
        XCTAssertEqual(snapshot.transitions.map(\.toId), ["view:menu"])
        let image = try XCTUnwrap(snapshot.surfaces.first?.thumbnailRef)
        XCTAssertNotNil(CanvasAssets.project().resolve(image))
        studio.shell.selectPage("view:menu")
        studio.shell.dispatch("explore", in: studio.shell.context)
        let prompt = try studio.explorationPrompt(directory: studio.currentNotebook?.directory)
        for value in ["$fliwright-exploration", project.path, directory, "view:menu", "notebook list", "notebook visit"] {
            XCTAssertTrue(prompt.contains(value), value)
        }
        XCTAssertFalse(prompt.contains("explore start"))
        XCTAssertNil(studio.task)
        let view = NSHostingView(rootView: ProjectWindow(shell: studio.shell, runtime: studio))
        view.frame = NSRect(x: 0, y: 0, width: 1000, height: 650)
        view.layoutSubtreeIfNeeded()
        XCTAssertFalse(view.subviews.isEmpty)
        studio.notebookSelection = .project
        try await studio.reload()
        XCTAssertEqual(studio.shell.snapshot.surfaces.count, 2)
        studio.notebookSelection = .directory(directory)
        try await studio.reload()
        XCTAssertEqual(studio.shell.snapshot.surfaces.count, 2)
        try await studio.open(trust: false)
        try await studio.reload()
        XCTAssertEqual(studio.shell.snapshot.surfaces.count, 2)
    }

    func testSharedRecordingAcrossWindows() async throws {
        let (studio, vm, endpoint) = try setupProject()
        let observer = try ProjectRuntime(root: project, environment: environment)
        defer {
            studio.close()
            observer.close()
            vm.terminate()
            try? FileManager.default.removeItem(at: scratch)
        }
        try await studio.connect()
        try await studio.open(trust: true)
        studio.browser.endpoint = endpoint.url
        try await studio.browser.perform("record", studio)
        try await observer.connect()
        try await observer.open(trust: true)
        struct Entry: Decodable { let taskId: String; let sessionId: String }
        struct Page: Decodable { let items: [Entry] }
        let page: Page = try await observer.request("task.list", ["kind": "recording", "state": "running"])
        let recording = try XCTUnwrap(page.items.first)
        studio.close()
        try await Task.sleep(for: .milliseconds(200))
        let result = try cli(["recording", "finish", "--task-id", recording.taskId])
        XCTAssertEqual(result["state"] as? String, "completed")
        try cli(["session", "close", "--session", recording.sessionId])
    }

    func testServerDiscoveryPreservesFailureCode() async throws {
        try FileManager.default.createDirectory(at: scratch, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: scratch) }
        let invalid = scratch.appending(path: "invalid-server")
        try FileManager.default.createDirectory(at: invalid, withIntermediateDirectories: false)
        try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: invalid.path)
        let connection = ServerConnection()
        defer { connection.close() }
        do {
            try await connection.start(environment: ["FLIWRIGHT_SERVER_DIR": invalid.path])
            XCTFail("Discovery should reject a public directory")
        } catch {
            XCTAssertTrue(error.localizedDescription.contains("INVALID_SERVER_DIRECTORY"), error.localizedDescription)
        }
    }

    func testStoppedPaneReplaysColdBootThroughAppOutput() async throws {
        let env = environment.merging(["HOME": scratch.path, "PATH": scratch.path]) { _, new in new }
        let id = "00000000-0000-4000-8000-000000000008"
        let config = project.appending(path: ".vscode/launch.json")
        try FileManager.default.createDirectory(at: config.deletingLastPathComponent(), withIntermediateDirectories: true)
        try #"{"configurations":[{"name":"Dev","type":"dart","request":"launch"}]}"#.write(to: config, atomically: true, encoding: .utf8)
        let runtime = try ProjectRuntime(root: project, environment: env, rememberedTrust: ProjectDirectoryID(project))
        let runs = runtime.appRuns
        defer {
            runtime.close()
            _ = try? cli(["server", "stop"])
            try? FileManager.default.removeItem(at: scratch)
        }
        func tool(_ name: String, _ script: String) throws {
            let path = scratch.appending(path: name)
            try ("#!/bin/sh\n" + script + "\n").write(to: path, atomically: true, encoding: .utf8)
            try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: path.path)
        }
        try tool("adb", "echo List of devices attached")
        try tool("emulator", "exit 0")
        try tool("xcrun", """
        if [ "$1" != simctl ]; then echo '[]'; exit; fi
        if [ "$2" = boot ]; then echo 'Initializing test phone'; echo booted > "$HOME/ready"; exit; fi
        state=Shutdown
        if [ -f "$HOME/ready" ]; then state=Booted; fi
        echo '{"devices":{"com.apple.CoreSimulator.SimRuntime.iOS-26-5":[{"udid":"\(id)","name":"Test phone","state":"'"$state"'"}]}}'
        """)
        try tool("flutter", """
        echo '[{"event":"app.start","params":{"appId":"demo"}},{"event":"app.log","params":{"log":"Flutter ready"}},{"event":"app.started","params":{"appId":"demo"}}]'
        read -r line
        echo '[{"id":0,"result":true}]'
        """)
        try await runtime.connect()
        await runs.reload(runtime)
        let devices = try await runtime.simulators(refresh: true).devices
        let phone = try LocalDevice.simulator(id, in: devices)
        XCTAssertFalse(phone.available)
        runs.choose(device: phone)
        runs.launch(runtime)
        let view = try XCTUnwrap(runs.views.first)
        await view.task?.value
        try await waitFor { view.state != .starting }
        XCTAssertEqual(view.state, .running)
        await runs.finish()
        let history = DeviceLog()
        await history.follow(runtime: runtime, device: view.device, app: view)
        XCTAssertNil(history.warning)
        let expected = ["Checking simulator · Test phone", "Starting iOS simulator", "Initializing test phone",
                        "Simulator online · " + id, "Simulator ready · " + id, "Starting Flutter", "Flutter ready", "Running", "Stopped"]
        XCTAssertEqual(history.rows.map(\.text).filter(expected.contains), expected)
    }

    func testStudioControlsAppLaunchedByCLI() async throws {
        try FileManager.default.createDirectory(at: project, withIntermediateDirectories: true)
        let env = environment.merging(["HOME": scratch.path, "PATH": scratch.path]) { _, new in new }
        for (name, command) in ["emulator": "exit 0", "adb": "echo List of devices attached",
                                "xcrun": "if [ \"$1\" = simctl ]; then echo '{\"devices\":{}}'; else echo '[]'; fi"] {
            let tool = scratch.appending(path: name)
            try ("#!/bin/sh\n" + command + "\n").write(to: tool, atomically: true, encoding: .utf8)
            try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: tool.path)
        }
        let runtime = try ProjectRuntime(root: project, environment: env, rememberedTrust: ProjectDirectoryID(project))
        let tools = try ServerConnection.tools()
        let config = project.appending(path: ".vscode/launch.json")
        let flutter = project.appending(path: ".fvm/flutter_sdk/bin/flutter")
        for file in [config, flutter] {
            try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        }
        try #"{"configurations":[{"name":"Dev","type":"dart","request":"launch"}]}"#.write(to: config, atomically: true, encoding: .utf8)
        try """
        #!\(tools.node.path)
        const send = event => console.log(JSON.stringify([event]));
        send({event:'app.start',params:{appId:'owned',supportsRestart:true}});
        send({event:'app.progress',params:{id:'1',message:'Running Gradle task assembleDebug'}});
        send({event:'app.log',params:{appId:'owned',log:'\\x1b[38;2;11;22;33mFlutter startup log\\x1b[0m'}});
        setTimeout(()=>send({event:'app.started',params:{appId:'owned'}}),1200);
        require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
          const [request]=JSON.parse(line);
          require('node:fs').appendFileSync('commands',request.method+' ');
          send({id:request.id,result:{code:0}});
          if(request.method==='app.stop') process.exit();
        });
        """.write(to: flutter, atomically: true, encoding: .utf8)
        try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: flutter.path)
        var runID: String?
        defer {
            runtime.close()
            if let runID { _ = try? run(tools.node, [tools.main.path,"app","stop","--run-id",runID,"--cwd",project.path]) }
            _ = try? run(tools.node, [tools.main.path,"server","stop","--json"])
            try? FileManager.default.removeItem(at: scratch)
        }
        try await runtime.connect()
        XCTAssertTrue(runtime.trusted)
        let apps = runtime.appRuns
        let phone = LocalDevice(id: "fake-device", name: "Phone", platform: "android", state: "online", kind: "simulator", osVersion: nil)
        apps.updateDevices([phone])
        let output = try run(tools.node, [tools.main.path,"app","launch","--device-id",phone.id,"--configuration","Dev","--cwd",project.path,"--json"])
        let result = try JSONSerialization.jsonObject(with: Data(output.utf8)) as? [String: Any]
        runID = (result?["data"] as? [String: Any])?["runId"] as? String
        for _ in 0..<50 where apps.views.first?.stage != "Building with Gradle" { try await Task.sleep(for: .milliseconds(50)) }
        let view = try XCTUnwrap(apps.views.first)
        XCTAssertEqual(view.stage, "Building with Gradle")
        for _ in 0..<50 where view.state != .running { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertTrue(view.supportsRestart)
        apps.activate(view)
        apps.restart(view, runtime: runtime)
        for _ in 0..<50 where view.restarting { try await Task.sleep(for: .milliseconds(50)) }
        let suite = UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        defaults.set(ServerQuit.Choice.stop.rawValue, forKey: ServerQuit.key)
        var quit = ServerQuit(defaults: defaults)
        quit.prompt = { XCTFail("Stop If Idle was already selected"); return nil }
        let server = try XCTUnwrap(ServerConnection.lastServer)
        let confirmed = await quit.run(server) { await apps.finish() }
        XCTAssertTrue(confirmed)
        XCTAssertEqual(try cli(["server", "status"])["instanceId"] as? String, server.id)
        XCTAssertEqual(view.state, .running, "Closing Studio leaves CLI-owned apps running")
        apps.stop(view)
        await view.task?.value
        XCTAssertEqual(view.state, .stopped)
        let history: DeviceLogPage = try await runtime.appRequest("app.logs", ["runId": try XCTUnwrap(runID)])
        let color = history.items.first(where: { $0.text == "Flutter startup log" })?.styles?.first
        XCTAssertEqual(color?.foreground, 0x0b1621)
        let lines = history.items.map(\.text)
        XCTAssertTrue(lines.contains("Flutter startup log"))
        XCTAssertTrue(lines.contains("Running Gradle task assembleDebug"))
        XCTAssertTrue(lines.contains("Hot restart completed"))
        XCTAssertEqual(lines.last, "Stopped")
        XCTAssertEqual(try String(contentsOf: project.appending(path: "commands"), encoding: .utf8), "app.restart app.stop ")
    }

    func testTrustedDeviceDiscoveryAfterGrantExpires() async throws {
        struct Opened: Decodable { let projectId: String }
        let tools = try ServerConnection.tools()
        try FileManager.default.createDirectory(at: project, withIntermediateDirectories: true)
        let env = ["FLIWRIGHT_SERVER_DIR": scratch.appending(path: "server").path, "HOME": scratch.path, "PATH": scratch.path]
        let server = ServerConnection(grantLifetime: 3)
        defer {
            server.close()
            _ = try? run(tools.node, [tools.main.path, "server", "stop", "--json"], overrides: env)
            try? FileManager.default.removeItem(at: scratch)
        }
        for (name, command) in ["emulator": "echo Test_AVD", "adb": "echo List of devices attached",
                                "xcrun": "if [ \"$1\" = simctl ]; then echo '{\"devices\":{}}'; else echo '[]'; fi"] {
            let tool = scratch.appending(path: name)
            try ("#!/bin/sh\n" + command + "\n").write(to: tool, atomically: true, encoding: .utf8)
            try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: tool.path)
        }
        try await server.start(environment: env)
        let opened: Opened = try await server.call("project.open", ["path": project.path, "trusted": true])
        try await Task.sleep(for: .seconds(3))
        do {
            let inventory: DeviceInventory = try await server.call("devices.list", ["projectId": opened.projectId])
            XCTAssertTrue(inventory.devices.contains { $0.id == "avd:Test_AVD" })
        } catch {
            XCTFail("Device discovery after expiry failed with \(error.localizedDescription)")
        }
    }

    func testServerSimulatorInventoryBeforeAndAfterOpeningProject() async throws {
        let tools = try ServerConnection.tools()
        try FileManager.default.createDirectory(at: project, withIntermediateDirectories: true)
        let env = ["FLIWRIGHT_SERVER_DIR": scratch.appending(path: "server").path, "HOME": scratch.path, "PATH": scratch.path]
        defer {
            _ = try? run(tools.node, [tools.main.path, "server", "stop", "--json"], overrides: env)
            try? FileManager.default.removeItem(at: scratch)
        }
        let id = "00000000-0000-0000-0000-000000000007"
        func install(_ name: String, _ command: String) throws {
            let url = scratch.appending(path: name)
            try ("#!/bin/sh\n" + command + "\n").write(to: url, atomically: true, encoding: .utf8)
            try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: url.path)
        }
        try install("xcrun", """
        if [ "$1" = simctl ]; then
          echo '{"devices":{"com.apple.CoreSimulator.SimRuntime.iOS-26-5":[{"udid":"\(id)","name":"Server iPhone","state":"Booted"}]}}'
        else echo '[]'; fi
        """)
        try install("adb", "printf 'List of devices attached\\nusb offline\\n'")
        try install("emulator", "echo Server_AVD")
        let browser = ResourceBrowser()
        await browser.scanSimulators(environment: env)
        XCTAssertNil(browser.deviceWarning)
        XCTAssertEqual(browser.devices.map(\.id), ["avd:Server_AVD", id])
        XCTAssertEqual(SimulatorCapture.targets(browser.devices, selection: []).map(\.name), ["Server iPhone"])
        XCTAssertEqual(browser.deviceID, id)
        browser.selectDevice(id)
        XCTAssertEqual(browser.selectedDevice?.osVersion, "26.5")

        let studio = try ProjectRuntime(root: project, environment: env)
        defer { studio.close() }
        try await studio.connect()
        try await waitFor { studio.browser.devices.contains { $0.id == id } }
        await studio.browser.scanDevices(studio)
        XCTAssertFalse(studio.trusted)
        XCTAssertEqual(studio.browser.devices.map(\.id), ["avd:Server_AVD", id])
        XCTAssertNil(studio.browser.deviceID, "Keep Shared Session selected for project runs")
        try await studio.open(trust: true)
        XCTAssertTrue(studio.browser.devices.contains { $0.id == id })
        try await waitFor { studio.browser.devices.contains { $0.id == "usb" } }
        XCTAssertEqual(Set(studio.browser.devices.map(\.id)), ["avd:Server_AVD", id, "usb"])
        XCTAssertNil(studio.browser.deviceID, "Keep Shared Session selected for project runs")
        studio.browser.selectDevice(id)
        try await studio.open(trust: false)
        XCTAssertFalse(studio.browser.devices.contains { $0.kind == "physical" })
        XCTAssertNil(studio.browser.deviceID)
        try await waitFor { studio.browser.devices.contains { $0.id == id } }
        XCTAssertEqual(studio.browser.devices.map(\.id), ["avd:Server_AVD", id])

        try await studio.open(trust: true)
        try await waitFor { studio.browser.devices.contains { $0.id == "usb" } }
        let original = scratch.appending(path: "original")
        try FileManager.default.moveItem(at: project, to: original)
        try FileManager.default.createDirectory(at: project, withIntermediateDirectories: true)
        await studio.browser.scanDevices(studio, refresh: true)
        XCTAssertEqual(studio.browser.devices.map(\.id), ["avd:Server_AVD", id])
        try install("emulator", "echo Updated_AVD")
        await studio.browser.scanDevices(studio, refresh: true)
        XCTAssertEqual(studio.browser.devices.map(\.id), ["avd:Updated_AVD", id])
        XCTAssertTrue(studio.browser.deviceWarning?.contains("Reopen") == true)
        try install("emulator", "echo Server_AVD")

        try install("adb", """
        case "$1 $3" in
          'devices ') printf 'List of devices attached\\nemulator-5554 device\\n' ;;
          '-s emu') echo Server_AVD ;;
          *) echo 16 ;;
        esac
        """)
        let multiple = ResourceBrowser()
        await multiple.scanSimulators(environment: env, refresh: true)
        XCTAssertEqual(multiple.devices.map(\.id), ["emulator-5554", id])
        XCTAssertNil(multiple.deviceID)
        multiple.selectDevice("emulator-5554")
        await multiple.scanSimulators(environment: env)
        XCTAssertEqual(multiple.selectedDevice?.name, "Server_AVD")

        try install("adb", "printf 'List of devices attached\\n'")
        try install("xcrun", "echo invalid")
        await browser.scanSimulators(environment: env, refresh: true)
        XCTAssertNil(browser.deviceID)
        XCTAssertEqual(browser.devices.map(\.id), ["avd:Server_AVD"])
        XCTAssertTrue(browser.deviceWarning?.contains("ios-simulator") == true)
    }

    func testObservesExternalCLIThroughCompletionWithoutTakingControl() async throws {
        let studio = try makeProject()
        defer { studio.close(); try? FileManager.default.removeItem(at: scratch) }
        try FileManager.default.createSymbolicLink(at: project.appending(path: "node_modules"),
            withDestinationURL: root.appending(path: "packages/fliwright-cli/node_modules"))
        let config = "export default { test: { runner: '@fliwright/vitest/runner' } };"
        try config.write(to: project.appending(path: "vitest.config.mjs"), atomically: true, encoding: .utf8)
        let source = """
        import { createFliwrightTest, expect } from '@fliwright/vitest';
        import { existsSync } from 'node:fs';
        const test = createFliwrightTest({ vmServiceUrl: 'ws://fixture', log: { format: 'silent' } }, {
          driverProvider: async () => ({
            sendRequest: async method => {
              if (method === 'ext.fliwright.action') {
                const deadline = Date.now() + 60000;
                while (!existsSync('finish') && Date.now() < deadline) await new Promise(r=>setTimeout(r,30));
              }
              if (method === 'ext.fliwright.resolve') return { matches: [{ id: 'paid' }] };
              return { success: true, screenshot: 'YQ==', target: { kind: 'coordinate', x: 1, y: 2 } };
            },
            getDiagnostics: () => [], healing: { getReports: () => [] }, mock: {}, dispose: async () => {},
          }),
        });
        test('external checkout', async ({ page }) => {
          await page.getByKey('pay').click();
          await expect(page.getByKey('paid')).toBeVisible();
        }, 65000);
        """
        try source.write(to: project.appending(path: "external.test.mjs"), atomically: true, encoding: .utf8)
        try await studio.connect()
        let process = Process()
        process.executableURL = try node
        process.currentDirectoryURL = project
        process.arguments = [root.appending(path: "packages/fliwright-cli/dist/index.js").path, "run", "--test", "external.test.mjs", "--self-managed-app", "--device-id", "emulator-5554", "--json"]
        process.environment = ProcessInfo.processInfo.environment.merging(environment) { _, value in value }
        process.standardOutput = FileHandle.nullDevice
        try process.run()
        defer { if process.isRunning { process.terminate() } }
        XCTAssertTrue(studio.observation.runs.isEmpty)
        try await studio.open(trust: true)
        // Include the CLI and Vitest cold start in the discovery budget.
        try await waitFor(attempts: 600) { studio.observation.activeRuns.first?.steps?.last?.action == "tap" || !process.isRunning }
        XCTAssertTrue(process.isRunning, "CLI exited before the observer received the live tap step.")
        let observed = try XCTUnwrap(studio.observation.activeRuns.first)
        XCTAssertTrue(observed.active)
        XCTAssertNotNil(studio.simulatorReadOnlyReason)
        XCTAssertEqual(observed.steps?.last?.title, "external checkout")
        XCTAssertEqual(observed.steps?.last?.target, "key=pay")
        XCTAssertEqual(observed.steps?.last?.status, "running")
        XCTAssertEqual(observed.deviceId, "emulator-5554")
        XCTAssertNil(studio.task)
        XCTAssertNil(studio.browser.running)
        let late = try ProjectRuntime(root: project, environment: environment)
        defer { late.close() }
        try await late.connect()
        try await late.open(trust: true)
        try await waitFor { late.observation.activeRuns.contains { $0.id == observed.id } }
        late.close()
        XCTAssertTrue(process.isRunning)
        try "done".write(to: project.appending(path: "finish"), atomically: true, encoding: .utf8)
        func observedRun() -> ObservedRun? { studio.observation.runs.first { $0.id == observed.id } }
        try await waitFor { observedRun()?.state == "completed" && !process.isRunning }
        let completed = try XCTUnwrap(observedRun())
        XCTAssertNil(studio.simulatorReadOnlyReason)
        XCTAssertEqual(process.terminationStatus, 0)
        XCTAssertEqual(completed.passed, 1)
        XCTAssertEqual(completed.steps?.last?.status, "passed")
        XCTAssertEqual(completed.steps?.compactMap(\.action), ["tap", "expect"])
        let history = try await studio.observation.history(observed)
        XCTAssertEqual(history.state, "completed")
        XCTAssertEqual(history.steps?.last?.status, "passed")
        XCTAssertTrue(studio.observation.activeRuns.isEmpty)
        XCTAssertNil(studio.simulatorReadOnlyReason)
        try await studio.open(trust: false)
        XCTAssertNotNil(studio.simulatorReadOnlyReason)
        XCTAssertTrue(studio.observation.runs.isEmpty)
    }

    func testColdSimulatorThenConnectedCaseRun() async throws {
        let (_, vm, endpoint) = try setupProject()
        var env = environment
        env["HOME"] = scratch.path
        env["PATH"] = scratch.path + ":/usr/bin:/bin"
        let studio = try ProjectRuntime(root: project, environment: env)
        let id = "00000000-0000-4000-8000-000000000007"
        let log = scratch.appending(path: "launches")
        defer {
            studio.close()
            if let session = studio.lastSessionID { _ = try? cli(["session", "close", "--session", session]) }
            _ = try? cli(["server", "stop"])
            vm.terminate()
            try? FileManager.default.removeItem(at: scratch)
        }
        func install(_ name: String, _ command: String) throws {
            let url = scratch.appending(path: name)
            try ("#!/bin/sh\n" + command + "\n").write(to: url, atomically: true, encoding: .utf8)
            try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: url.path)
        }
        try install("adb", "echo List of devices attached")
        try install("emulator", "exit 0")
        try install("xcrun", """
        if [ "$1" != simctl ]; then echo '[]'; exit; fi
        if [ "$2" = boot ]; then echo "boot $3" >> '\(log.path)'; exit; fi
        state=Shutdown
        if [ -f '\(log.path)' ]; then state=Booted; fi
        echo '{"devices":{"com.apple.CoreSimulator.SimRuntime.iOS-26-5":[{"udid":"\(id)","name":"Test iPhone","state":"'"$state"'"}]}}'
        """)
        try install("flutter", """
        echo "launch $4" >> '\(log.path)'
        echo '[{"event":"app.start","params":{"appId":"demo"}},{"event":"app.debugPort","params":{"appId":"demo","wsUri":"\(endpoint.url)"}},{"event":"app.started","params":{"appId":"demo"}}]'
        read -r line
        echo '[{"id":0,"result":true}]'
        """)
        try StudioProject.initialize(project)
        let folder = project.appending(path: ".fliwright/tests")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try FileManager.default.createSymbolicLink(at: project.appending(path: "node_modules"),
            withDestinationURL: root.appending(path: "packages/fliwright-cli/node_modules"))
        let source = """
        import { test, expect } from 'vitest';
        test('selected', () => expect(process.env.FLIWRIGHT_VM_SERVICE_URL).toBeTruthy());
        test.skip('skipped', () => {});
        test('excluded', () => { throw new Error('wrong test') });
        """
        try source.write(to: folder.appending(path: "sample.test.ts"), atomically: true, encoding: .utf8)
        try await studio.connect()
        try await studio.open(trust: true)
        let browser = studio.browser
        try await waitFor { !browser.scanning && browser.devices.contains { $0.id == id } }
        browser.selectDevice(id)
        await browser.scanDevices(studio, refresh: true)
        XCTAssertEqual(browser.selectedDevice?.state, "shutdown")
        let asset = try XCTUnwrap(browser.files.first { $0.kind == .test })
        await browser.read(AssetSelection(path: asset.path), studio)
        let view = NSHostingView(rootView: TestCaseList(runtime: studio, asset: asset).frame(width: 560, height: 180))
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 560, height: 180),
                              styleMask: [.titled], backing: .buffered, defer: false)
        defer { window.orderOut(nil); window.contentView = nil }
        await studio.perform {
            window.contentView = view
            window.orderFront(nil)
            try await waitFor { browser.tests[asset.path] != nil }
        }
        let test = try XCTUnwrap(browser.tests[asset.path]?.first { $0.title == "selected" }, studio.notice ?? "No cases")
        let skipped = try XCTUnwrap(browser.tests[asset.path]?.first { $0.title == "skipped" })
        try browser.selectTest(skipped)
        do {
            try await browser.perform("run", studio)
            XCTFail("A skipped test must never start an app.")
        } catch let error as HostFailure {
            XCTAssertEqual(error.reason, "Select a runnable test.")
        }
        XCTAssertFalse(FileManager.default.fileExists(atPath: log.path))
        try browser.selectTest(test)
        var originalSession: String?
        for index in 0..<3 {
            if index == 2 { browser.selectDevice(nil) }
            try await browser.perform("run", studio)
            try await waitFor { browser.running == nil }
            let run = try XCTUnwrap(browser.runs.first)
            XCTAssertEqual(run.caseID, test.id)
            XCTAssertEqual(run.destination, "Test iPhone")
            XCTAssertEqual(run.state, "passed", run.output)
            XCTAssertEqual(browser.devices.first { $0.id == id }?.state, "online")
            let sessionID = try XCTUnwrap(studio.connectedSessionID)
            if let originalSession { XCTAssertEqual(sessionID, originalSession) }
            originalSession = sessionID
        }
        XCTAssertEqual(browser.runs.count, 3)
        try studio.saveWorkspace()
        let reopened = try ProjectRuntime(root: project, environment: env)
        XCTAssertEqual(reopened.lastTestSimulator, id)
        XCTAssertNil(reopened.browser.deviceID)
        XCTAssertEqual(try String(contentsOf: log, encoding: .utf8), "boot \(id)\nlaunch \(id)\n")

        // Leave Shared Session selected, then reopen with neither a live app nor a booted device.
        let session = try XCTUnwrap(studio.lastSessionID)
        studio.close()
        try cli(["session", "close", "--session", session])
        studio.lastSessionID = nil
        try FileManager.default.removeItem(at: log)
        defer {
            reopened.close()
            if let id = reopened.lastSessionID, id != session { _ = try? cli(["session", "close", "--session", id]) }
        }
        try await reopened.connect()
        try await reopened.open(trust: true)
        await reopened.browser.read(AssetSelection(path: asset.path), reopened)
        try await reopened.browser.collect(asset, reopened)
        try reopened.browser.selectTest(test)
        try await reopened.browser.perform("run", reopened)
        try await waitFor { reopened.browser.running == nil }
        XCTAssertEqual(reopened.browser.runs.first?.state, "passed")
        XCTAssertNotEqual(try XCTUnwrap(reopened.connectedSessionID), session)
        XCTAssertEqual(try String(contentsOf: log, encoding: .utf8), "boot \(id)\nlaunch \(id)\n")
    }

    func testFollowsCliSessionWithoutManualProbe() async throws {
        let (studio, vm, endpoint) = try setupProject()
        defer { studio.close(); vm.terminate(); try? FileManager.default.removeItem(at: scratch) }
        try await studio.connect()
        try await studio.open(trust: true)
        studio.notice = "Previous app session ended. Run a test to reconnect to the app."
        let opened = try cli(["session", "open", "--vm-url", endpoint.url])
        let id = try XCTUnwrap(opened["sessionId"] as? String)
        var closed = false
        defer { if !closed { _ = try? cli(["session", "close", "--session", id]) } }
        try await waitFor { studio.connectedSessionID == id }
        XCTAssertNil(studio.notice)
        _ = try cli(["session", "close", "--session", id])
        closed = true
        try await waitFor { studio.connectedSessionID == nil }
    }

    func testVirtualUserWorkspaceAndExactGroupRun() async throws {
        let (studio, vm, endpoint) = try setupProject()
        defer { studio.close(); vm.terminate(); try? FileManager.default.removeItem(at: scratch) }
        try StudioProject.initialize(project)
        let folder = project.appending(path: ".fliwright/tests")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try FileManager.default.createSymbolicLink(at: project.appending(path: "node_modules"),
            withDestinationURL: root.appending(path: "packages/fliwright-cli/node_modules"))
        let config = """
        export default { users: {
          alice: { name: 'Alice', description: 'First visit', avatar: '👩🏻‍🚀', scenarios: ['guest'] },
          bob: { name: 'Bob', scenarios: ['registered'] }
        }, scenarios: {
          guest: { name: 'guest', layers: [{ kind: 'auth', state: 'guest' }] },
          registered: { name: 'registered', layers: [{ kind: 'navigation', route: '/' }] }
        } }
        """
        try config.write(to: project.appending(path: "fliwright.config.ts"), atomically: true, encoding: .utf8)
        let source = """
        import { createFliwrightTest } from '@fliwright/vitest';
        import { test as plain, expect } from 'vitest';
        const calls = [];
        const driver = { app: { invoke: async (_, method) => { calls.push(method); return { isAuthenticated: false }; } },
          getDiagnostics: () => [], healing: { getReports: () => [] }, mock: {}, dispose: async () => {} };
        const test = createFliwrightTest({ vmServiceUrl: 'ws://unused', recording: { mode: 'off' } }, { driverProvider: async () => driver });
        """
        try (source + """

        test.as('alice')('first', () => { throw Error('expected failure') });
        test.as('bob')('other', () => { throw Error('wrong user') });
        plain('Alice', () => { throw Error('unassigned') });
        """).write(to: folder.appending(path: "a.test.ts"), atomically: true, encoding: .utf8)
        try (source + "\ntest.as('alice')('second', () => expect(calls).toEqual(['clearSession', 'getStatus']));").write(
            to: folder.appending(path: "b.test.ts"), atomically: true, encoding: .utf8)
        try await studio.connect()
        try await studio.open(trust: true)
        let browser = studio.browser
        await browser.collectUsers(studio)
        let alice = try XCTUnwrap(browser.userGroups.first, browser.userError ?? "No users")
        XCTAssertEqual(alice.user?.avatar, "👩🏻‍🚀")
        XCTAssertEqual(alice.tests.map(\.title), ["first", "second"])
        XCTAssertEqual(browser.userGroups.map { $0.tests.count }, [2, 1, 1])
        studio.shell.resource = .users
        browser.avatars["alice"] = "🦊"
        try studio.saveWorkspace()
        let restored = try ProjectRuntime(root: project, environment: environment)
        XCTAssertEqual(restored.shell.resource, .users)
        XCTAssertEqual(restored.browser.avatars, ["alice": "🦊"])
        browser.avatars["alice"] = nil
        try studio.saveWorkspace()
        XCTAssertTrue(try ProjectRuntime(root: project, environment: environment).browser.avatars.isEmpty)
        restored.close()
        let other = try XCTUnwrap(browser.userGroups.first { $0.id == "bob" }?.tests.first)
        do {
            try await browser.runUserTests(alice.runnable + [other], studio)
            XCTFail("A user batch cannot mix identities.")
        } catch let error as HostFailure {
            XCTAssertEqual(error.reason, "Select a runnable case or refresh Virtual Users.")
        }
        let session = try cli(["session", "open", "--vm-url", endpoint.url])
        let sessionID = try XCTUnwrap(session["sessionId"] as? String)
        defer { _ = try? cli(["session", "close", "--session", sessionID]) }
        try await browser.perform("probe", studio)
        try await browser.runUserTests(alice.runnable, studio)
        try await waitFor(attempts: 300) { browser.running == nil }
        XCTAssertEqual(browser.batch.compactMap(\.caseID), alice.tests.map(\.id))
        XCTAssertEqual(browser.batch.map(\.state), ["failed", "passed"], browser.batch.map(\.output).joined())
        XCTAssertTrue(browser.batch.first?.output.contains("expected failure") == true)
        XCTAssertFalse(browser.batch.first?.output.contains("wrong user") == true)
        XCTAssertNil(browser.selection)
    }

    func testDeviceProbeAndSingleCaseRun() async throws {
        let (studio, vm, endpoint) = try setupProject()
        defer {
            studio.close()
            vm.terminate()
            try? FileManager.default.removeItem(at: scratch)
        }
        let folder = project.appending(path: ".fliwright/tests")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try FileManager.default.createSymbolicLink(at: project.appending(path: "node_modules"),
            withDestinationURL: root.appending(path: "packages/fliwright-cli/node_modules"))
        let source = """
        import { test, expect } from 'vitest';
        test('selected', () => { expect(2 + 2).toBe(4) });
        test('excluded', () => { throw new Error('wrong test') });
        """
        try source.write(to: folder.appending(path: "sample.test.ts"), atomically: true, encoding: .utf8)
        let hook = """
        import { appendFileSync } from 'node:fs';
        export async function goHome({ page }) {
          await page.resetToHome({ homeRoute: '/studio' });
          appendFileSync(new URL('./finished', import.meta.url), '1');
        }
        """
        try hook.write(to: project.appending(path: "go-home.ts"), atomically: true, encoding: .utf8)
        try "export default { lifecycle: { goHome: './go-home.ts' } }".write(
            to: project.appending(path: "fliwright.config.ts"), atomically: true, encoding: .utf8)
        try await studio.connect()
        try await studio.open(trust: true)
        let browser = studio.browser
        let session = try cli(["session", "open", "--vm-url", endpoint.url])
        let sessionID = try XCTUnwrap(session["sessionId"] as? String)
        defer { _ = try? cli(["session", "close", "--session", sessionID]) }
        try await browser.perform("probe", studio)
        XCTAssertEqual(studio.lastSessionID, sessionID)
        try StudioProject.initialize(project)
        try studio.saveWorkspace()
        let restored = try ProjectRuntime(root: project, environment: environment)
        defer { restored.close() }
        try await restored.connect()
        XCTAssertEqual(restored.connectedSessionID, sessionID)
        XCTAssertFalse(restored.trusted)
        let reused = try cli(["session", "open"])
        XCTAssertEqual(reused["sessionId"] as? String, sessionID)
        XCTAssertTrue(browser.message?.contains("Bridge 2") == true)
        let asset = try XCTUnwrap(browser.files.first { $0.kind == .test })
        try await browser.collect(asset, studio)
        let test = try XCTUnwrap(browser.tests[asset.path]?.first { $0.title == "selected" })
        await browser.read(AssetSelection(path: asset.path, test: test), studio)
        XCTAssertEqual(browser.line, 2)
        try await browser.perform("run", studio)
        try await waitFor { browser.running == nil }
        let result = try XCTUnwrap(browser.runs.first)
        XCTAssertEqual(result.state, "passed", result.output)
        let receipt = project.appending(path: "finished")
        XCTAssertEqual(try String(contentsOf: receipt, encoding: .utf8), "1")
        XCTAssertTrue(result.output.contains("lifecycle.goHome"))

        try "export function goHome() { throw Error('home unavailable') }".write(
            to: project.appending(path: "go-home.ts"), atomically: true, encoding: .utf8)
        try await browser.perform("run", studio)
        try await waitFor { browser.running == nil }
        XCTAssertEqual(browser.runs.first?.state, "passed")
        XCTAssertTrue(studio.notice?.contains("home unavailable") == true)
        XCTAssertEqual(try String(contentsOf: receipt, encoding: .utf8), "1")
    }

    func testSharedTaskBothDirections() async throws {
        let (studio, vm, endpoint) = try setupProject()
        var sessions = Set<String>()
        defer {
            studio.close()
            for session in sessions { _ = try? cli(["session", "close", "--session", session]) }
            vm.terminate()
            try? FileManager.default.removeItem(at: scratch)
        }
        try await studio.connect()
        try await studio.open(trust: true)
        let common = ["--scenario", "guest", "--build-id", "dev", "--mode", "blackbox", "--vm-url", endpoint.url] +
            endpoint.actions.flatMap { ["--allow-action", $0] }
        let waiting = scratch.appending(path: "waiting")
        for fromCLI in [true, false] {
            if fromCLI {
                let result = try cli(["explore", "start", "--request-key", "cli"] + common)
                sessions.insert(try XCTUnwrap(result["sessionId"] as? String))
                studio.attachID = try XCTUnwrap(result["taskId"] as? String)
                try await studio.attach()
            } else {
                studio.form.endpoint = endpoint.url
                studio.form.scenario = "guest"
                studio.form.build = "dev"
                studio.form.actions = endpoint.actions.joined(separator: ",")
                XCTAssertFalse(studio.form.valid)
                studio.form.mode = "blackbox"
                studio.form.requestKey = "studio"
                try await studio.start()
                sessions.insert(try XCTUnwrap(studio.task?.sessionId))
                let same = try cli(["explore", "start", "--request-key", "studio"] + common)
                XCTAssertEqual(same["taskId"] as? String, studio.task?.taskId)
            }
            let initial = try XCTUnwrap(studio.task)
            let target = ["--task-id", initial.taskId, "--session", initial.sessionId]
            try await waitFor { FileManager.default.fileExists(atPath: waiting.path) }
            try FileManager.default.removeItem(at: waiting)
            if fromCLI { try await studio.syncTask("task.pause") }
            else { try cli(["explore", "pause"] + target) }
            try await waitFor { studio.task?.state == .paused }
            let paused = try XCTUnwrap(studio.task)
            XCTAssertGreaterThan(paused.seq, initial.seq)
            XCTAssertEqual(paused.steps, 1)
            XCTAssertTrue(paused.attempts.first?.evidenceId?.hasPrefix("trace-") == true)
            XCTAssertEqual(Set(paused.allowAction), Set(endpoint.actions))
            let event = { (id: String, n: Int) in
                HostProtocol.TaskEvent(projectId: paused.projectId, taskId: paused.taskId, runId: id,
                                       seq: n, state: .running, kind: "snapshot", artifactRef: nil)
            }
            XCTAssertFalse(paused.needsSnapshot(event("stale", paused.seq + 1)))
            XCTAssertFalse(paused.needsSnapshot(event(paused.runId, paused.seq)))
            XCTAssertFalse(paused.needsSnapshot(event(paused.runId, paused.seq - 1)))
            XCTAssertTrue(paused.needsSnapshot(event(paused.runId, paused.seq + 3)))
            studio.close()
            XCTAssertEqual(try run(node, [fixture, endpoint.url]), "owned")
            if fromCLI { try cli(["explore", "resume"] + target) }
            try await studio.connect()
            if !fromCLI { try await studio.syncTask("task.resume") }
            XCTAssertEqual(studio.task?.state, .running)
            XCTAssertGreaterThan(try XCTUnwrap(studio.task?.seq), paused.seq)
            if fromCLI { try await studio.syncTask("task.cancel") }
            else { try cli(["explore", "stop"] + target) }
            try await waitFor { studio.task?.state == .cancelled }
            let final = try cli(["explore", "status"] + target)
            XCTAssertEqual(final["state"] as? String, "cancelled")
            XCTAssertEqual(final["runId"] as? String, paused.runId)
            XCTAssertEqual(final["seq"] as? Int, studio.task?.seq)
            XCTAssertEqual(final["steps"] as? Int, 1)
            let attempts = try XCTUnwrap(final["attempts"] as? [[String: Any]])
            XCTAssertEqual(attempts.first?["evidenceId"] as? String, paused.attempts.first?.evidenceId)
            XCTAssertEqual(try run(node, [fixture, endpoint.url]), "free")
            try await studio.reload()
            XCTAssertEqual(studio.shell.snapshot.transitions.count, 1)
            XCTAssertEqual(try cli(["map", "summary"])["pendingCount"] as? Int, studio.map?.pending.count)
            XCTAssertFalse(FileManager.default.fileExists(atPath: project.appending(path: ".fliwright/app-map").path))
        }
        let clicks = try String(contentsOf: scratch.appending(path: "clicks"), encoding: .utf8)
        XCTAssertEqual(clicks, "home\nhome\n")
    }

    func testCoverageAcrossModesAndScenarios() async throws {
        let (studio, vm, endpoint) = try setupProject()
        var session: String?
        defer {
            studio.close()
            if let session { _ = try? cli(["session", "close", "--session", session]) }
            vm.terminate()
            try? FileManager.default.removeItem(at: scratch)
        }
        try Data().write(to: scratch.appending(path: "branches"))
        try FileManager.default.createDirectory(at: project.appending(path: "lib"), withIntermediateDirectories: true)
        let source = """
        class Home {
          Widget build(context) => TextButton(key: Key('menu-detail'), onPressed: open);
          void open() {
            if (member) { Navigator.pushNamed(context, '/details'); }
            else { Navigator.pushNamed(context, '/verify'); }
          }
        }
        """
        try source.write(to: project.appending(path: "lib/home.dart"), atomically: true, encoding: .utf8)
        let config = """
        export default { scenarios: {
          base: { name: 'base', layers: [{kind:'navigation',route:'/'}] },
          member: { name:'member', extends:['base'], layers:[{kind:'auth',state:'authenticated'}] },
          guest: { name:'guest', extends:['base'], layers:[{kind:'auth',state:'guest'}] }
        } }
        """
        try config.write(to: project.appending(path: "fliwright.config.ts"), atomically: true, encoding: .utf8)
        let access = ["--mode", "whitebox", "--trust-project"]
        let build = try XCTUnwrap(cli(["discover", "index"] + access)["revision"] as? String)
        try build.write(to: scratch.appending(path: "build-id"), atomically: true, encoding: .utf8)
        try await studio.connect()
        XCTAssertTrue(studio.shell.snapshot.surfaces.isEmpty)
        try await studio.open(trust: true)
        XCTAssertFalse(studio.shell.snapshot.surfaces.isEmpty)
        XCTAssertTrue(studio.shell.snapshot.surfaces.allSatisfy { $0.thumbnailRef == nil })
        XCTAssertEqual(studio.map?.mode, "blackbox")
        studio.form.mode = "whitebox"
        studio.form.build = build
        studio.form.endpoint = endpoint.url
        studio.form.steps = 1
        studio.form.scenario = "member"
        studio.form.actions = endpoint.actions[0]
        func explore() async throws -> CoverageReport.Group {
            try await studio.start()
            session = studio.task?.sessionId
            for _ in 0..<200 where studio.task?.active == true {
                try await Task.sleep(for: .milliseconds(100))
                if !studio.busy { try await studio.syncTask() }
            }
            XCTAssertEqual(studio.task?.state, .completed, studio.task?.reason ?? "")
            try await studio.reload()
            try await studio.loadCoverage()
            let task = try XCTUnwrap(studio.task)
            let status = try cli(["explore", "status", "--task-id", task.taskId] + access)
            let attempts = try XCTUnwrap(status["attempts"] as? [[String: Any]])
            XCTAssertEqual(attempts.compactMap { $0["actionId"] as? String }, task.attempts.map(\.actionId))
            XCTAssertEqual(attempts.compactMap { $0["outcome"] as? String }, task.attempts.map(\.outcome))
            for (key, items) in [("pending", task.pending), ("blocked", task.blocked)] {
                let entries = try XCTUnwrap(status[key] as? [[String: Any]])
                XCTAssertEqual(entries.compactMap { $0["actionId"] as? String }, items.map(\.actionId))
                XCTAssertEqual(entries.compactMap { $0["reason"] as? String }, items.compactMap(\.reason))
            }
            let report = try XCTUnwrap(studio.coverage?.groups.first)
            let other = try cli(["map", "coverage", "--build-id", build] + access)
            let groups = try XCTUnwrap(other["groups"] as? [[String: Any]])
            XCTAssertEqual(groups.first?["basis"] as? String, report.basis)
            XCTAssertEqual(groups.first?["locallyVerified"] as? Int, report.locallyVerified)
            XCTAssertEqual(report.locallyVerified, 0)
            XCTAssertEqual(try cli(["map", "summary"] + access)["pendingCount"] as? Int, studio.map?.pending.count)
            return report
        }
        let first = try await explore()
        XCTAssertEqual(first.branches.count, "1/2")
        let missing = try XCTUnwrap(first.branches.details.first { !$0.covered })
        let observation = try XCTUnwrap(missing.evidenceIds.first { $0.hasPrefix("observation-") })
        try await studio.inspectEvidence(observation)
        XCTAssertEqual(studio.evidence?.data.source?.version, "matched")
        XCTAssertEqual(studio.evidence?.data.views?.first?.targets.first?.id, missing.targetId)
        studio.form.connection = "sessionId"
        studio.form.endpoint = try XCTUnwrap(session)
        studio.form.scope = "branch"
        studio.form.destination = try XCTUnwrap(missing.branchId)
        studio.form.strategy = "agent"
        studio.form.agentCommand = "/usr/bin/false" // Exercise the unavailable Agent without invoking a real model.
        studio.form.scenario = "guest"
        let second = try await explore()
        XCTAssertEqual(second.branches.count, "2/2")
        XCTAssertEqual(studio.task?.decisions?.first?.status, "unavailable")
        XCTAssertEqual(studio.shell.snapshot.transitions.count, 2)
        try await studio.inspectEvidence(XCTUnwrap(studio.task?.attempts.first?.evidenceId))
        XCTAssertEqual(studio.evidence?.data.trace?.attempts.first?.outcome, "transition")
        studio.form.scope = "replay"
        studio.form.destination = try XCTUnwrap(studio.task?.lastTrusted?.surfaceId)
        _ = try await explore()
        XCTAssertEqual(studio.task?.reason, "replayed")
        try cli(["session", "close", "--session", try XCTUnwrap(session)])
        session = nil
        try FileManager.default.createSymbolicLink(at: project.appending(path: "node_modules"),
            withDestinationURL: root.appending(path: "packages/fliwright-cli/node_modules"))
        let candidate = ["generate-test", "--from", missing.surfaceId, "--to", studio.form.destination,
                         "--scenario", "guest", "--build-id", build, "--output-file", "verify.test.ts"] + access
        let draft = try cli(candidate)
        try cli(candidate + ["--preview", try XCTUnwrap(draft["previewId"] as? String), "--approve"])
        try cli(["run", "--test", "verify.test.ts", "--build-id", build, "--vm-url", endpoint.url,
                 "--recording-mode", "off", "--screenshot", "off"] + access)
        try await studio.loadCoverage()
        XCTAssertEqual(studio.coverage?.groups.first?.tests.first?.status, "locally-verified")
        let verified = try cli(["map", "coverage", "--build-id", build] + access)
        let groups = try XCTUnwrap(verified["groups"] as? [[String: Any]])
        XCTAssertEqual(groups.first?["locallyVerified"] as? Int, studio.coverage?.groups.first?.locallyVerified)
        studio.form.mode = "blackbox"
        XCTAssertNil(studio.evidence)
        try await studio.reload()
        try await studio.loadCoverage()
        XCTAssertEqual(studio.coverage?.groups.first?.branches.denominator, 0)
        XCTAssertTrue(studio.shell.snapshot.transitions.isEmpty)
    }

    func testReviewAcrossClientsAndWorktrees() async throws {
        let (studio, vm, endpoint) = try setupProject()
        defer {
            studio.close()
            vm.terminate()
            try? FileManager.default.removeItem(at: scratch)
        }
        @discardableResult func git(_ args: String...) throws -> String {
            try run(URL(filePath: "/usr/bin/git"), ["-c", "user.name=Studio", "-c", "user.email=studio@example.invalid",
                                                    "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null"] + args)
        }
        try git("init", "-q", "-b", "main")
        try git("add", "fliwright.config.ts")
        try git("commit", "-qm", "baseline")
        try await studio.connect()
        XCTAssertTrue(studio.shell.snapshot.surfaces.isEmpty)
        try cli(["app", "discover", "--mode", "blackbox", "--vm-url", endpoint.url])
        try await studio.reload()
        let page = try XCTUnwrap(studio.map?.pending.first { $0.after.kind == "surface" })
        XCTAssertEqual(studio.map?.pending.count, 4)
        studio.shell.selectPage(page.after.id)
        studio.shell.dispatch("explore", in: studio.shell.context)
        XCTAssertEqual(studio.shell.resource, .explore)
        XCTAssertEqual(studio.form.destination, page.after.id)
        XCTAssertEqual(studio.form.scope, "surface")
        XCTAssertNil(studio.task)
        studio.selection = [page.id]
        do { try await studio.compare(); XCTFail("Untrusted review") }
        catch { XCTAssertEqual(error.localizedDescription, "trust-required") }
        try await studio.open(trust: true)
        try await studio.compare()
        XCTAssertEqual(studio.preview?.files.count, 2)
        for resource in [Resource.map, .explore, .changes, .history] {
            studio.shell.resource = resource
            let view = NSHostingView(rootView: ProjectWindow(shell: studio.shell, runtime: studio))
            view.frame = NSRect(x: 0, y: 0, width: 1280, height: 820)
            view.layoutSubtreeIfNeeded()
            XCTAssertFalse(view.subviews.isEmpty)
        }
        try await studio.approve()
        XCTAssertEqual(studio.map?.pending.count, 3)
        XCTAssertEqual(try git("diff", "--cached", "--name-only"), "")
        studio.form.endpoint = endpoint.url
        do { try await studio.observe(); XCTFail("Observation without explicit access mode") }
        catch { XCTAssertEqual(error.localizedDescription, "blackbox-required") }
        studio.form.mode = "blackbox"
        let previous = Set(try XCTUnwrap(studio.map?.pending.map(\.id)))
        try Data().write(to: scratch.appending(path: "extra"))
        try await studio.observe()
        let newID = try XCTUnwrap(studio.map?.pending.first { !previous.contains($0.id) }?.id)
        let plan = try cli(["map", "apply", "--change", newID, "--dry-run"])
        try cli(["map", "apply", "--preview", try XCTUnwrap(plan["previewId"] as? String), "--approve"])
        try await studio.reload()
        let remaining = try XCTUnwrap(studio.map?.pending)
        XCTAssertEqual(remaining.count, 3)
        studio.selection = [remaining[0].id]
        try await studio.compare()
        let other = try cli(["map", "apply", "--change", remaining[1].id, "--dry-run"])
        let preview = try XCTUnwrap(other["previewId"] as? String)
        try cli(["map", "apply", "--preview", preview, "--approve"])
        func stale() async throws {
            do { try await studio.approve(); XCTFail("Stale preview applied") }
            catch { XCTAssertEqual(error.localizedDescription, "stale-preview") }
            XCTAssertNil(studio.preview)
        }
        try await stale()
        XCTAssertEqual(studio.map?.pending.count, 2)
        studio.selection = [remaining[0].id]
        try await studio.compare()
        let manifest = URL(filePath: try XCTUnwrap(studio.map?.reviewDirectory)).appending(path: "manifest.json")
        let edited = try String(contentsOf: manifest, encoding: .utf8) + "\n"
        try edited.write(to: manifest, atomically: true, encoding: .utf8)
        try await stale()
        XCTAssertEqual(try String(contentsOf: manifest, encoding: .utf8), edited)
        studio.selection = [remaining[0].id]
        try await studio.compare()
        try git("switch", "-qc", "side")
        try await stale()
        XCTAssertTrue(studio.selection.isEmpty)
        try git("switch", "-q", "main")
        try await studio.reload()
        XCTAssertEqual(studio.map?.pending.count, 2)
        studio.selection = [remaining[0].id]
        try await studio.compare()
        try cli(["map", "apply", "--preview", try XCTUnwrap(studio.preview?.previewId), "--approve"])
        try await studio.reload()
        XCTAssertNil(studio.preview)
        XCTAssertEqual(studio.map?.pending.count, 1)
        studio.selection = [remaining[2].id]
        let status = try git("status", "--porcelain")
        try await studio.discard()
        XCTAssertEqual(status, try git("status", "--porcelain"))
        XCTAssertTrue(studio.map?.pending.isEmpty == true)
        XCTAssertFalse(FileManager.default.fileExists(atPath: project.appending(path: ".fliwright/app-map").path))
        try git("commit", "--allow-empty", "-qm", "reviewed")
        try await studio.reload()
        try await studio.loadHistory(page.after.id)
        XCTAssertTrue(studio.history?.history?.isEmpty == true)
        XCTAssertEqual(try git("branch", "--show-current"), "main")
        XCTAssertEqual(try git("status", "--porcelain"), "")
    }

    func testLiveFlutterRobot() async throws {
        guard let binary = ProcessInfo.processInfo.environment["FLIWRIGHT_STUDIO_ROBOT_FIXTURE"] else {
            throw XCTSkip("Set FLIWRIGHT_STUDIO_ROBOT_FIXTURE to the debug robot_exploration.dart.fixture executable.")
        }
        let studio = try makeProject()
        let runner = Process()
        runner.executableURL = URL(filePath: binary)
        runner.arguments = ["--vm-service-port=0"]
        let log = scratch.appending(path: "runner.log")
        FileManager.default.createFile(atPath: log.path, contents: nil)
        let output = try FileHandle(forWritingTo: log)
        runner.standardOutput = output
        runner.standardError = output
        try runner.run()
        defer {
            studio.close()
            if let id = studio.task?.sessionId { _ = try? cli(["session", "close", "--session", id]) }
            if runner.isRunning { runner.terminate() }
            try? output.close()
            try? FileManager.default.removeItem(at: scratch)
        }
        var service: String?
        try await waitFor {
            let text = (try? String(contentsOf: log, encoding: .utf8)) ?? ""
            service = text.split(whereSeparator: \.isWhitespace).first { $0.hasPrefix("http://127.0.0.1:") }.map(String.init)
            return service != nil && text.contains("robot-ready")
        }
        try await studio.connect()
        try await studio.open(trust: true)
        let url = try XCTUnwrap(service).replacingOccurrences(of: "http://", with: "ws://") + "ws"
        let discovery = try cli(["app", "discover", "--mode", "blackbox", "--vm-url", url])
        let views = try XCTUnwrap(discovery["views"] as? [[String: Any]])
        let targets = try XCTUnwrap(views.first?["targets"] as? [[String: Any]])
        let assets = try XCTUnwrap(targets.first { $0["key"] as? String == "assets" })
        let actions = try XCTUnwrap(assets["actions"] as? [[String: Any]])
        studio.form.endpoint = try XCTUnwrap(service)
        studio.form.mode = "blackbox"
        studio.form.build = "fixture"
        studio.form.scenario = "guest"
        studio.form.steps = 1
        studio.form.actions = try XCTUnwrap(actions.first?["id"] as? String)
        try await studio.start()
        try await studio.syncTask("task.pause")
        let paused = try XCTUnwrap(studio.task)
        XCTAssertEqual(paused.state, .paused)
        let resume = try cli(["explore", "resume", "--task-id", paused.taskId])
        XCTAssertEqual(resume["sessionId"] as? String, paused.sessionId)
        try await waitFor { studio.task?.active == false && !studio.busy }
        XCTAssertEqual(studio.task?.reason, "step-budget")
        XCTAssertEqual(studio.task?.attempts.first?.outcome, "transition")
        XCTAssertEqual(studio.shell.snapshot.transitions.count, 1)
        let taps = try String(contentsOf: log, encoding: .utf8).components(separatedBy: "robot-tap ")
        XCTAssertEqual(taps.count, 2)
        XCTAssertTrue(taps.last?.hasPrefix("assets") == true)
        let page = try XCTUnwrap(studio.map?.pending.first { $0.after.kind == "surface" })
        studio.selection = [page.id]
        try await studio.compare()
        try await studio.approve()
        XCTAssertEqual(try cli(["map", "summary"])["pendingCount"] as? Int, studio.map?.pending.count)
    }

    func testMonorepoOpensOnceAndSavesWorkspaceAtSelectedRoot() async throws {
        _ = try makeProject()
        defer { try? FileManager.default.removeItem(at: scratch) }
        let apps = ["mobile", "components"].map { project.appending(path: "apps/\($0)", directoryHint: .isDirectory) }
        for app in apps {
            try FileManager.default.createDirectory(at: app.appending(path: "lib"), withIntermediateDirectories: true)
            try Data("dependencies:\n  flutter:\n    sdk: flutter\n".utf8).write(to: app.appending(path: "pubspec.yaml"))
            try Data().write(to: app.appending(path: "lib/main.dart"))
        }
        try Data("{}".utf8).write(to: apps[0].appending(path: "package.json"))
        try FileManager.default.createDirectory(at: project.appending(path: ".fliwright"), withIntermediateDirectories: false)
        let windows = ProjectWindows()
        try windows.present(project) { _ in XCTFail("Existing project"); return false }
        try windows.present(project)
        XCTAssertEqual(windows.library.entries.map(\.path), [project.path])
        XCTAssertEqual(windows.library.restoring.first?.available, true)
        XCTAssertEqual(windows.instances.count, 1)
        let runtime = try ProjectRuntime(root: project, environment: environment)
        defer { runtime.close() }
        try await runtime.connect()
        XCTAssertTrue(runtime.online)
        XCTAssertEqual(runtime.root.path, project.path)
        runtime.shell.resource = .devices
        try runtime.saveWorkspace()
        XCTAssertTrue(FileManager.default.fileExists(atPath: project.appending(path: ".fliwright/local/workspace.json").path))
        for app in apps { XCTAssertFalse(FileManager.default.fileExists(atPath: app.appending(path: ".fliwright").path)) }
    }
}
