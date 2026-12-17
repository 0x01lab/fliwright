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
        ["FLIWRIGHT_RUNTIME_ROOT": scratch.appending(path: "runtime").path, "FLIWRIGHT_SESSION": "", "FLIWRIGHT_AI_ENABLED": "false"]
    }
    private var fixture: String { root.appending(path: "packages/fliwright-cli/tests/studio-robot-vm.mjs").path }
    private var node: URL { get throws { try HostConnection.tools().node } }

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

    private func run(_ executable: URL, _ args: [String], success: Bool = true) throws -> String {
        let process = Process()
        process.executableURL = executable
        process.arguments = args
        process.currentDirectoryURL = project
        process.environment = ProcessInfo.processInfo.environment.merging(environment) { _, value in value }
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

    private func waitFor(_ check: () -> Bool) async throws {
        for _ in 0..<100 {
            if check() { return }
            try await Task.sleep(for: .milliseconds(100))
        }
        throw HostFailure("Timed out waiting for the shared worker.")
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
        try await studio.connect()
        try await studio.open(trust: true)
        let browser = studio.browser
        browser.endpoint = endpoint.url
        try await browser.perform("probe", studio)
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
        try await studio.open(trust: true)
        XCTAssertTrue(studio.shell.snapshot.surfaces.isEmpty)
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
        let manifest = project.appending(path: ".fliwright/app-map/manifest.json")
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
        try git("add", ".fliwright/app-map")
        try git("commit", "-qm", "reviewed")
        try await studio.reload()
        let head = try git("rev-parse", "HEAD")
        try await studio.loadHistory(page.after.id)
        XCTAssertEqual(studio.history?.history?.first?.commit, head)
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
}
