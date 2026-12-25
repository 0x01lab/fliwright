import Darwin
import CryptoKit
import Foundation

struct HostFailure: LocalizedError {
    let reason: String
    init(_ reason: String) { self.reason = reason }
    var errorDescription: String? { reason }
}

@MainActor
final class ServerConnection {
    private struct Envelope: Decodable {
        let id: String?
        let method: String?
    }

    private typealias Object = [String: Any]
    private let grantLifetime: TimeInterval

    init(grantLifetime: TimeInterval = 3500) {
        self.grantLifetime = grantLifetime
    }

    private struct ProjectHandle {
        let id: String
        let expiresAt: Date
    }
    private var handles = [String: ProjectHandle]()
    private var opening = [String: Task<String, Error>]()
    private var changingProject = false
    private var projectID = ""
    private var projectPath = ""
    private var runtimeRoot: String?
    private var trusted = false
    private(set) var runningBuild: ServerBuild?
    private(set) var supportsSimulatorPower = false
    private(set) var supportsSimulatorDeletion = false
    private(set) var supportsLaunchFlavors = false
    private var supportsVirtualUsers = false
    var appChanged: ((AppSnapshot) -> Void)?
    var mapChanged: (() -> Void)?
    private(set) var supportsLiveMap = false
    private(set) var supportsNotebooks = false
    private var recordingID: String?
    private(set) var connectedSessionID: String?

    func reconnectExisting(_ sessionID: String) async throws {
        guard UserDefaults.standard.string(forKey: "studio.session.\(projectID)") == sessionID else {
            throw HostFailure("Unknown local session.")
        }
        let key = "session-observer"
        let observer = try await createHandle("blackbox", external: false, observing: true)
        handles[key] = observer
        let result = try await rpc("session.list", ["projectHandle": observer.id])
        guard let items = result["items"] as? [Object], items.contains(where: {
            $0["sessionId"] as? String == sessionID && $0["projectId"] as? String == projectID && $0["connected"] as? Bool == true
        }) else { throw HostFailure("Previous session unavailable.") }
        connectedSessionID = sessionID
    }

    struct SharedApp: Equatable {
        let id: String
        let name: String
        let deviceID: String?
    }

    func sharedApps() async throws -> [SharedApp] {
        guard trusted else { throw HostFailure("trust-required") }
        let handle = try await openHandle("blackbox")
        var params: Object = ["projectHandle": handle]
        var apps = [SharedApp]()
        repeat {
            let page = try await rpc("session.list", params)
            try Task.checkCancellation()
            guard handles["blackbox"]?.id == handle, let items = page["items"] as? [Object] else {
                throw HostFailure("Cannot check app sessions.")
            }
            for item in items where item["projectId"] as? String == projectID &&
                item["connected"] as? Bool == true && item["leaseScope"] as? String != "none" {
                guard let id = item["sessionId"] as? String else { continue }
                let name = item["deviceName"] as? String ?? item["appName"] as? String ?? "Flutter app"
                apps.append(SharedApp(id: id, name: name, deviceID: item["deviceId"] as? String))
            }
            params["cursor"] = page["nextCursor"] as? String
        } while params["cursor"] != nil
        return apps
    }

    func syncSharedApp() async throws -> SharedApp? {
        let previous = connectedSessionID
        let apps = try await sharedApps()
        // An explicit connection made while the list was loading takes precedence.
        if let selected = apps.first(where: { $0.id == connectedSessionID }) { return selected }
        guard previous == connectedSessionID else { throw CancellationError() }
        let app = apps.count == 1 ? apps.first : nil
        connectedSessionID = app?.id
        return app
    }

    func activeTestSession() async throws -> String? {
        let apps = try await sharedApps()
        if let selected = apps.first(where: { $0.id == connectedSessionID }) { return selected.id }
        guard apps.count < 2 else { throw HostFailure("Several apps are connected. Choose a simulator in the toolbar.") }
        return apps.first?.id
    }

    func detach() async {
        guard let connectedSessionID, let handle = handles["session-observer"] ?? handles["blackbox"] else { return }
        _ = try? await rpc("session.detach", ["projectHandle": handle.id, "sessionId": connectedSessionID])
        self.connectedSessionID = nil
    }
    private var subscriptions = [String: (id: String, handle: String)]()
    private var operationID: String { UUID().uuidString }
    private var socket: FileHandle?
    private var reader: Task<Void, Never>?
    private var requests: [String: CheckedContinuation<Data, Error>] = [:]
    private var pending = Data()
    var event: ((HostProtocol.TaskEvent) -> Void)?
    var observationEvent: ((String, String, String, Int) -> Void)?
    var disconnected: (() -> Void)?

    nonisolated static func tools() throws -> (node: URL, main: URL) {
        let runtime = try ServerRuntime.current()
        try runtime.requireInstall()
        return (try NodeRuntime.resolve(), runtime.cli)
    }

    static func listSimulators(environment: [String: String], refresh: Bool) async throws -> DeviceInventory {
        let connection = ServerConnection()
        defer { connection.close() }
        try await connection.start(environment: environment, simulatorsOnly: true)
        return try await connection.listSimulators(refresh: refresh)
    }

    func listSimulators(refresh: Bool) async throws -> DeviceInventory {
        let result = try await rpc("simulators.list", refresh ? ["refresh": true] : [:])
        return try JSONDecoder().decode(DeviceInventory.self, from: JSONSerialization.data(withJSONObject: result))
    }

    func simulatorLogs(_ key: String, after: Int, before: Int?) async throws -> DeviceLogPage {
        var params: Object = ["id": key, "after": after]
        params["before"] = before
        let page = try await rpc("simulators.logs", params)
        return try JSONDecoder().decode(DeviceLogPage.self, from: JSONSerialization.data(withJSONObject: page))
    }

    func bootSimulator(_ device: LocalDevice) async throws {
        guard supportsSimulatorPower, device.canBoot == true else { throw HostFailure("SIMULATOR_CHANGED") }
        _ = try await rpc("simulators.boot", ["operationId": operationID, "id": device.id], timeoutSeconds: 180)
    }

    func shutdownSimulator(_ device: LocalDevice) async throws {
        guard supportsSimulatorPower, device.canShutdown == true else { throw HostFailure("SIMULATOR_CHANGED") }
        var params: Object = ["operationId": operationID, "id": device.id]
        if let name = device.avdName { params["avdName"] = name }
        _ = try await rpc("simulators.shutdown", params, timeoutSeconds: 180)
    }

    func deleteSimulators(_ confirmed: [LocalDevice]) async throws -> SimulatorDeletion {
        guard supportsSimulatorDeletion else { throw HostFailure("Restart Fliwright Server with the latest version to manage simulators.") }
        let targets = try confirmed.map { device in
            guard let removal = device.removal else { throw HostFailure("Refresh simulators before deleting.") }
            return ["id": device.id, "token": removal.token]
        }
        let result = try await rpc("simulators.delete", ["operationId": operationID, "confirmed": true, "targets": targets],
                                   timeoutSeconds: 60 * max(targets.count, 1))
        let deletion = try JSONDecoder().decode(SimulatorDeletion.self, from: JSONSerialization.data(withJSONObject: result))
        guard deletion.results.map(\.id) == confirmed.map(\.id) else { throw HostFailure("Unexpected deletion result. Refresh simulators.") }
        return deletion
    }

    func start(environment: [String: String] = [:], simulatorsOnly: Bool = false, versionOnly: Bool = false) async throws {
        let env = ProcessInfo.processInfo.environment.merging(environment) { _, value in value }
        runtimeRoot = env["FLIWRIGHT_RUNTIME_ROOT"]
        let runtime = try ServerRuntime.current(environment: env)
        let server: Instance
        if !runtime.installed, let running = try runtime.runningInstance() {
            server = running
        } else {
            try runtime.requireInstall()
            server = try await launch(runtime, environment: env)
        }
        do {
            let capabilities = simulatorsOnly ? ["simulators.logs", "simulators.list", "simulators.delete", "simulators.boot", "simulators.shutdown"] : ["project.open", "project.close", "project.authorize", "project.confirm", "tests.catalog", "resources.list", "resources.read", "resources.write", "simulators.logs", "simulators.list", "simulators.boot", "simulators.shutdown", "devices.list", "explore.notebook.list", "explore.notebook.device", "explore.notebook.graph", "explore.notebook.control", "map.plan", "map.live", "map.snapshot", "map.coverage", "map.evidence", "map.changes", "map.diff", "map.history", "map.preview", "map.apply", "map.discard", "app.logs", "app.configurations", "app.launch", "app.subscribe", "app.hotRestart", "app.stop", "session.acquire", "session.list", "session.detach", "task.start", "task.list", "task.snapshot", "task.subscribe", "task.unsubscribe", "task.claim", "task.release", "task.pause", "task.resume", "task.cancel", "recording.finish", "recording.get", "artifact.read", "app.status", "app.screenshot", "mock.routes", "mock.applyProfile", "mock.remove", "ws.apply", "ws.clear", "ws.calls", "ws.push", "form.analyze", "form.fill", "proposal.approve", "proposal.discard"]
            let (welcome, available) = try await handshake(server, capabilities: capabilities)
            if let version = welcome["serverVersion"] as? String {
                runningBuild = ServerBuild(version: version, revision: welcome["serverRevision"] as? Int ?? 0,
                                           protocolVersion: HostProtocol.version)
            }
            supportsSimulatorPower = available.contains("simulators.boot") && available.contains("simulators.shutdown")
            supportsSimulatorDeletion = available.contains("simulators.delete")
            supportsLaunchFlavors = (welcome["serverRevision"] as? Int ?? 0) >= 13
            supportsVirtualUsers = (welcome["serverRevision"] as? Int ?? 0) >= 18
            supportsLiveMap = available.contains("map.live")
            supportsNotebooks = available.contains("explore.notebook.list") && available.contains("explore.notebook.graph")
            if versionOnly {
                guard runningBuild != nil else { throw HostFailure("Missing Fliwright Server version.") }
            } else if simulatorsOnly {
                guard available.contains("simulators.list") else {
                    throw HostFailure("Restart Fliwright Server with the latest version to list simulators.")
                }
            } else if !available.contains("resources.list") || !available.contains("devices.list") {
                throw HostFailure("Incompatible shared Server.")
            }
            Self.lastServer = server
        } catch {
            close()
            throw error
        }
    }

    private func launch(_ runtime: ServerRuntime, environment: [String: String]) async throws -> Instance {
        let node = try await Task.detached { try NodeRuntime.resolve() }.value
        try Task.checkCancellation()
        let process = Process()
        process.executableURL = node
        process.arguments = [runtime.cli.path, "server", "start", "--json"]
        let output = Pipe()
        process.standardOutput = output
        var env = environment
        env["FLIWRIGHT_SERVER_DIR"] = runtime.directory
        // Put the verified interpreter first for tools launched by the server.
        let home = FileManager.default.homeDirectoryForCurrentUser
        let paths = [node.deletingLastPathComponent().path, env["PATH"] ?? "", "/opt/homebrew/bin", "/usr/local/bin",
                     home.appending(path: ".local/bin").path, home.appending(path: "fvm/default/bin").path]
        env["PATH"] = (paths + ["/usr/bin", "/bin"]).filter { !$0.isEmpty }.joined(separator: ":")
        process.environment = env
        try process.run()
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            DispatchQueue.global().async { process.waitUntilExit(); done.resume() }
        }
        let bytes = output.fileHandleForReading.readDataToEndOfFile()
        guard let response = try? JSONSerialization.jsonObject(with: bytes) as? Object else {
            throw HostFailure("Shared Server discovery failed.")
        }
        if let error = response["error"] as? Object, let code = error["code"] as? String {
            let message = switch code {
            case "PROTOCOL_MISMATCH": "Update Studio and the running Fliwright Server to compatible versions."
            case "SERVER_CONFLICT": "Several Fliwright Servers are running. Finish active tasks and release unused sessions, then reconnect."
            case "SERVER_BUSY": "Wait for active tasks and retained sessions to finish, then reconnect."
            case "INVALID_SERVER_DIRECTORY": "Choose a private Server directory owned by this user with permissions 0700."
            default: "Shared Server discovery failed."
            }
            throw HostFailure("\(message) (\(code))")
        }
        guard process.terminationStatus == 0,
              let status = response["data"] as? Object, let instance = status["instanceId"] as? String,
              let path = status["endpoint"] as? String
        else { throw HostFailure("Shared Server discovery failed.") }
        return Instance(path: path, id: instance)
    }

    struct Instance {
        let path: String
        let id: String
    }

    // The last project window may already be closed. Never start a server to check on it.
    private(set) static var lastServer: Instance?

    private func handshake(_ server: Instance, capabilities: [String], timeout: Int = 40) async throws -> (Object, [String]) {
        let handle = try Self.connect(server.path)
        socket = handle
        let chunks = AsyncStream<Data> { stream in
            handle.readabilityHandler = { file in
                let data = file.availableData
                if data.isEmpty {
                    file.readabilityHandler = nil
                    stream.finish()
                } else { stream.yield(data) }
            }
        }
        reader = Task { [weak self] in
            for await chunk in chunks {
                guard !Task.isCancelled else { return }
                self?.receive(chunk)
            }
            if !Task.isCancelled { self?.interrupt() }
        }
        let welcome = try await rpc("server.hello", ["client": "studio", "clientVersion": "1", "protocolVersions": [HostProtocol.version], "capabilities": capabilities], timeoutSeconds: timeout)
        guard welcome["instanceId"] as? String == server.id, welcome["protocolVersion"] as? Int == HostProtocol.version,
              let available = welcome["capabilities"] as? [String]
        else { throw HostFailure("Incompatible shared Server.") }
        return (welcome, available)
    }

    func connectForQuit(_ server: Instance) async throws {
        let required = ["server.status", "server.stop"]
        let (_, available) = try await handshake(server, capabilities: required, timeout: 2)
        guard required.allSatisfy(available.contains) else { throw HostFailure("Incompatible shared Server.") }
        let status = try await rpc("server.status", [:], timeoutSeconds: 2)
        guard status["instanceId"] as? String == server.id, status["state"] as? String == "ready" else {
            throw HostFailure("Server unavailable.")
        }
    }

    func stopServer(_ server: Instance) async throws {
        let id = operationID
        let reply = try await rpc("server.stop", ["instanceId": server.id, "operationId": id], timeoutSeconds: 3)
        guard reply["accepted"] as? Bool == true, reply["operationId"] as? String == id else {
            throw HostFailure("Server stop was not confirmed.")
        }
    }

    private static func connect(_ path: String) throws -> FileHandle {
        var address = sockaddr_un()
        address.sun_family = sa_family_t(AF_UNIX)
        address.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
        guard path.utf8.count < MemoryLayout.size(ofValue: address.sun_path) else { throw HostFailure("Socket path too long.") }
        withUnsafeMutableBytes(of: &address.sun_path) { buffer in buffer.copyBytes(from: Array(path.utf8) + [0]) }
        let fd = Darwin.socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else { throw HostFailure("Cannot create socket.") }
        var flag: Int32 = 1
        let status = withUnsafePointer(to: &address) { pointer in
            pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                Darwin.connect(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size))
            }
        }
        guard status == 0, setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &flag, socklen_t(MemoryLayout.size(ofValue: flag))) == 0
        else {
            Darwin.close(fd)
            throw HostFailure("Cannot connect to shared Server.")
        }
        return FileHandle(fileDescriptor: fd, closeOnDealloc: true)
    }

    private func rpc(_ method: String, _ params: Object, timeoutSeconds: Int = 40) async throws -> Object {
        guard let socket else { throw HostFailure("shared Server disconnected.") }
        let id = UUID().uuidString
        var line = try JSONSerialization.data(withJSONObject: ["jsonrpc": "2.0", "method": method, "params": params, "id": id])
        guard line.count <= 4_194_304 else { throw HostFailure("Request too large.") }
        line.append(10)
        let timeout = Task {
            try await Task.sleep(for: .seconds(method == "explore.plan" ? 1810 : method == "task.start" ? 220 : timeoutSeconds))
            if requests[id] != nil { interrupt() }
        }
        defer { timeout.cancel() }
        let data: Data = try await withCheckedThrowingContinuation { continuation in
            requests[id] = continuation
            do { try socket.write(contentsOf: line) } catch { interrupt() }
        }
        let reply = try JSONSerialization.jsonObject(with: data) as? Object
        if let error = reply?["error"] as? Object, let message = error["message"] as? String {
            if method == "server.hello", message == "PROTOCOL_MISMATCH" || (error["data"] as? Object)?["reason"] as? String == "PROTOCOL_MISMATCH" {
                throw HostFailure("Update Studio and Server together. Restart the Server after tasks and retained sessions finish.")
            }
            if message == "REQUEST_FAILED" {
                let data = error["data"] as? Object
                let details = data?["details"] as? Object
                let cause = details?["cause"] as? String
                let title = method == "explore.notebook.list" ? "Couldn’t load exploration notebooks" : "Server request failed"
                throw HostFailure("\(title) (\(method)\(cause.map { ", " + $0 } ?? "")).")
            }
            throw HostFailure(message == "TRUST_REQUIRED" ? "trust-required" : message)
        }
        guard let result = reply?["result"] as? Object else { throw HostFailure("Missing Server result for \(method).") }
        return result
    }

    private func openHandle(_ mode: String, external: Bool = false, readingRuns: Bool = false) async throws -> String {
        guard !changingProject else { throw HostFailure("Project access is changing.") }
        let key = readingRuns ? mode + "-runs" : external ? mode + "-external" : mode
        guard trusted || (mode == "blackbox" && !external && !readingRuns) else { throw HostFailure("trust-required") }
        if let existing = handles[key], existing.expiresAt.timeIntervalSinceNow > 1 { return existing.id }
        if let pending = opening[key] { return try await pending.value }

        // Renew before dispatch so concurrent reads share a handle and mutations are never replayed.
        let pending = Task {
            if let expired = handles.removeValue(forKey: key) {
                subscriptions = subscriptions.filter { $0.value.handle != expired.id }
                _ = try await rpc("project.close", ["projectHandle": expired.id])
            }
            try Task.checkCancellation()
            let handle = try await createHandle(mode, external: external, readingRuns: readingRuns)
            try Task.checkCancellation()
            handles[key] = handle
            return handle.id
        }
        opening[key] = pending
        defer { if opening[key] == pending { opening[key] = nil } }
        return try await pending.value
    }

    private func createHandle(_ mode: String, external: Bool, observing: Bool = false, readingRuns: Bool = false) async throws -> ProjectHandle {
        var permissions = observing ? ["observe"] : readingRuns ? ["observe", "execute"] : trusted ? ["observe", "execute", "control", "write"] : ["readStatic"]
        if mode == "whitebox" { permissions.append("whitebox") }
        if external { permissions.append("external") }
        var request: Object = ["path": projectPath, "mode": mode, "requestedPermissions": permissions]
        request["runtimeRoot"] = runtimeRoot
        let opened = try await rpc("project.open", request)
        try Task.checkCancellation()
        guard let handle = opened["projectHandle"] as? String, let id = opened["projectId"] as? String,
              projectID.isEmpty || projectID == id else { throw HostFailure("Project changed.") }
        projectID = id
        let access: Object
        if trusted || observing {
            let grant = try await rpc("project.authorize", ["projectHandle": handle, "operationId": operationID,
                "permissions": permissions, "purpose": readingRuns ? "Observe trusted project test progress" : observing ? "Restore previously connected session" : external ? "Studio Agent request" : "Trusted Studio project",
                "expiresAt": ISO8601DateFormatter().string(from: Date().addingTimeInterval(grantLifetime))])
            guard let challenge = grant["challengeId"] as? String else { throw HostFailure("Missing authorization challenge.") }
            try Task.checkCancellation()
            access = try await rpc("project.confirm", ["projectHandle": handle, "operationId": operationID, "challengeId": challenge, "approved": true])
        } else {
            access = opened
        }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let expiry = access["expiresAt"] as? String,
              let expiresAt = formatter.date(from: expiry) ?? ISO8601DateFormatter().date(from: expiry)
        else { throw HostFailure("Missing project expiry.") }
        return ProjectHandle(id: handle, expiresAt: expiresAt)
    }

    private func clearHandles() {
        for pending in opening.values { pending.cancel() }
        opening.removeAll()
        handles.removeAll()
        subscriptions.removeAll()
    }

    func call<Result: Decodable>(_ method: String, _ params: [String: Any]) async throws -> Result {
        let result: Object
        if method == "project.open" {
            changingProject = true
            defer { changingProject = false }
            let previous = handles.values
            clearHandles()
            for handle in previous { _ = try await rpc("project.close", ["projectHandle": handle.id]) }
            projectPath = params["path"] as? String ?? ""
            trusted = params["trusted"] as? Bool == true
            handles["blackbox"] = try await createHandle("blackbox", external: false)
            result = ["projectId": projectID, "trusted": trusted]
        } else {
            guard params["projectId"] as? String == projectID else { throw HostFailure("Project changed.") }
            var input = params
            input.removeValue(forKey: "projectId")
            let mode = input.removeValue(forKey: "mode") as? String ?? "blackbox"
            let taskInput = input["input"] as? Object
            let strategy = taskInput?["strategy"] as? String ?? "robot"
            let external = (method == "task.start" && strategy != "robot")
                || input["shareSource"] as? Bool == true || taskInput?["shareResults"] as? Bool == true
            let handle = try await openHandle(mode, external: external)
            result = try await dispatch(method, input, mode, handle)
        }
        return try JSONDecoder().decode(Result.self, from: JSONSerialization.data(withJSONObject: result))
    }

    private func control(_ method: String, _ ref: Object, _ task: Object) async throws -> Object {
        var current = task
        if (task["allowedActions"] as? [String])?.contains("task.claim") == true {
            current = try await rpc("task.claim", ref.merging(["expectedEpoch": task["controlEpoch"] ?? 0, "operationId": operationID]) { _, v in v })
        }
        return try await rpc(method, ref.merging(["expectedEpoch": current["controlEpoch"] ?? 0, "operationId": operationID]) { _, v in v })
    }

    private func dispatch(_ method: String, _ input: Object, _ mode: String, _ handle: String) async throws -> Object {
        var params = input
        params["projectHandle"] = handle
        switch method {
        case "app.configurations", "app.subscribe", "app.logs":
            return try await rpc(method, params)
        case "app.launch", "app.hotRestart", "app.stop":
            params["operationId"] = operationID
            return try await rpc(method, params, timeoutSeconds: 65)
        case "proposal.start":
            let task = try await rpc("task.start", ["projectHandle": handle, "kind": "proposal", "requestKey": operationID, "input": input])
            return ["id": task["taskId"] ?? ""]
        case "proposal.status":
            let task = try await rpc("task.snapshot", ["projectHandle": handle, "taskId": input["id"] ?? ""])
            if let error = task["error"] as? Object { throw HostFailure(error["message"] as? String ?? "agent-unavailable") }
            var proposal = task["result"] as? Object ?? [:]
            proposal["id"] = input["id"]
            return proposal
        case "proposal.approve", "proposal.discard":
            var decision: Object = ["projectHandle": handle, "taskId": input["id"] ?? "", "operationId": operationID]
            if method == "proposal.approve" { decision["approved"] = input["approved"] }
            return try await rpc(method, decision)
        case "map.live", "map.snapshot":
            return try await rpc(method, params, timeoutSeconds: 185)
        case "tests.catalog":
            if input["patterns"] != nil && !supportsVirtualUsers {
                throw HostFailure("Update Fliwright Server to load virtual users. Reconnect after active sessions finish.")
            }
            return try await rpc(method, params, timeoutSeconds: 180)
        case "resources.list", "resources.read", "task.list", "recording.get":
            return try await rpc(method, params)
        case "task.start", "task.replay", "task.snapshot", "task.pause", "task.resume", "task.cancel":
            var task: Object
            if var start = input["input"] as? Object {
                guard let key = start.removeValue(forKey: "requestKey") else { throw HostFailure("Missing request key.") }
                var request: Object = ["projectHandle": handle, "kind": method == "task.replay" ? "replay" : "explore", "requestKey": key, "input": start]
                request["sessionId"] = input["sessionId"]
                task = try await rpc("task.start", request)
            } else {
                params.removeValue(forKey: "sessionId")
                task = try await rpc("task.snapshot", params)
                if method != "task.snapshot" { task = try await control(method, params, task) }
            }
            guard let id = task["taskId"] as? String, let run = task["runId"] as? String else { throw HostFailure("Task unavailable.") }
            let ref: Object = ["projectHandle": handle, "taskId": id, "runId": run]
            if (task["allowedActions"] as? [String])?.contains("task.release") == true { task = try await control("task.release", ref, task) }
            if subscriptions[id] == nil {
                let subscription = try await rpc("task.subscribe", ref)
                if let subscriptionID = subscription["subscriptionId"] as? String {
                    subscriptions[id] = (subscriptionID, handle)
                }
                task = subscription["snapshot"] as? Object ?? task
            }
            task["projectId"] = projectID
            return task
        case "map.refresh", "explore.plan":
            if method == "map.refresh" && mode != "blackbox" { throw HostFailure("blackbox-required") }
            var data = input
            if method == "explore.plan" { data["mode"] = mode }
            if mode == "whitebox" { data["trustProject"] = true }
            var jobRequest: Object = ["projectHandle": handle, "kind": method, "requestKey": operationID]
            jobRequest["sessionId"] = data.removeValue(forKey: "sessionId")
            jobRequest["input"] = data
            var job = try await rpc("task.start", jobRequest)
            while ["running", "starting", "stopping"].contains(job["state"] as? String ?? "") {
                await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { done.resume() }
                }
                job = try await rpc("task.snapshot", ["projectHandle": handle, "taskId": job["taskId"] ?? ""])
            }
            guard let result = job["result"] as? Object else { throw HostFailure((job["error"] as? Object)?["code"] as? String ?? "Task failed.") }
            return result["overlay"] as? Object ?? result
        case "devices.list":
            return try await rpc(method, ["projectHandle": handle, "input": input])
        default:
            var data = input
            if ["map.evidence", "map.coverage", "map.plan", "map.changes"].contains(method) {
                data["mode"] = mode
                if mode == "whitebox" { data["trustProject"] = true }
            }
            return try await rpc(method, ["projectHandle": handle, "operationId": operationID, "input": data])
        }
    }

    private func artifact(_ ref: String, _ handle: String, _ suffix: String) async throws -> String {
        var data = Data()
        var checksum: String?
        while true {
            let chunk = try await rpc("artifact.read", ["projectHandle": handle, "artifactRef": ref, "offset": data.count, "length": 1048576])
            guard let encoded = chunk["base64"] as? String, let bytes = Data(base64Encoded: encoded),
                  let digest = chunk["sha256"] as? String, checksum == nil || checksum == digest,
                  chunk["offset"] as? Int == data.count else { throw HostFailure("Invalid artifact chunk.") }
            checksum = digest
            data.append(bytes)
            if chunk["eof"] as? Bool == true {
                guard chunk["totalBytes"] as? Int == data.count,
                      SHA256.hash(data: data).map({ String(format: "%02x", $0) }).joined() == digest else { throw HostFailure("Artifact changed.") }
                let file = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString + suffix)
                try data.write(to: file, options: .atomic)
                return file.path
            }
            if bytes.isEmpty { throw HostFailure("Missing artifact bytes.") }
        }
    }

    func resource<Result: Decodable>(_ input: [String: Any]) async throws -> Result {
        guard trusted else { throw HostFailure("trust-required") }
        let handle = try await openHandle("blackbox")
        let result = try await perform(input, handle)
        return try JSONDecoder().decode(Result.self, from: JSONSerialization.data(withJSONObject: result))
    }

    private func perform(_ input: Object, _ handle: String) async throws -> Object {
        let action = input["action"] as? String ?? ""
        let endpoint = input["vmUrl"] as? String ?? ""
        let base: Object = ["projectHandle": handle]
        if action == "status" || action == "cancel" || action == "stopRecording" {
            guard let id = action == "stopRecording" ? recordingID : input["id"] as? String else { throw HostFailure("Unknown task.") }
            let ref: Object = ["taskId": id, "runId": id, "projectHandle": handle]
            var task = try await rpc("task.snapshot", ref)
            if action == "stopRecording" {
                if task["state"] as? String == "running" { task = try await control("recording.finish", ref, task) }
                guard let reference = task["artifactRef"] as? String else { throw HostFailure(task["reason"] as? String ?? "Recording incomplete.") }
                recordingID = nil
                return ["message": "Recorded \(task["operationCount"] as? Int ?? 0) operations", "artifact": try await artifact(reference, handle, ".flow.json")]
            }
            if action == "cancel" { task = try await control("task.cancel", ref, task) }
            let state = task["state"] as? String ?? "lost"
            let output = try JSONSerialization.data(withJSONObject: task["result"] ?? task["error"] ?? [:], options: [.prettyPrinted, .fragmentsAllowed])
            var status: Object = ["id": id, "output": String(decoding: output.suffix(16000), as: UTF8.self),
                                  "state": state == "completed" ? "passed" : state]
            if let reset = (task["result"] as? Object)?["homeReset"] as? Object, reset["status"] as? String == "failed" {
                status["message"] = "Could not return home. " + (reset["message"] as? String ?? "Check the app connection.")
            }
            return status
        }
        var sessionID: String?
        var deviceID: String?
        let simulator = input["simulatorId"] as? String
        if action != "run" || input["deviceId"] == nil {
            var request: Object = ["projectHandle": handle, "operationId": operationID]
            if let simulator { request["target"] = ["deviceId": simulator] }
            else if let session = input["testSession"] as? String { request["target"] = ["sessionId": session] }
            else if !endpoint.isEmpty { request["target"] = ["vmUrl": endpoint] }
            else if let connectedSessionID, input["deviceId"] == nil { request["target"] = ["sessionId": connectedSessionID] }
            // Allow the server's 10-minute build/install deadline to report its own failure.
            let session = try await rpc("session.acquire", request, timeoutSeconds: simulator == nil ? 40 : 630)
            guard let selected = session["sessionId"] as? String else { throw HostFailure("No Flutter session available.") }
            deviceID = session["deviceId"] as? String
            if let simulator, deviceID != simulator { throw HostFailure("The connected simulator changed. Refresh devices.") }
            sessionID = selected
            connectedSessionID = selected
            UserDefaults.standard.set(selected, forKey: "studio.session.\(projectID)")
        }
        if action == "record" || action == "run" {
            var data: Object = [:]
            var kind = "recording"
            if action == "run" {
                guard let path = input["path"] as? String else { throw HostFailure("Select a script or test.") }
                let file = try await rpc("resources.read", ["projectHandle": handle, "path": path, "revision": input["revision"] ?? ""])
                kind = file["kind"] as? String == "script" ? "script" : "run"
                data[kind == "script" ? "file" : "test"] = path
                data["caseSelection"] = input["selection"]
                if sessionID == nil { data["deviceId"] = input["deviceId"] }
            } else { data["testName"] = "Studio recording" }
            var request: Object = ["projectHandle": handle, "kind": kind, "input": data, "requestKey": operationID, "source": "Studio"]
            request["sessionId"] = sessionID
            let task = try await rpc("task.start", request)
            guard let id = task["taskId"] as? String else { throw HostFailure("Task unavailable.") }
            if action == "record" { recordingID = id }
            var result: Object = ["id": id, "message": action == "record" ? "Recording" : "Running"]
            result["deviceId"] = deviceID
            return result
        }
        guard let id = sessionID else { throw HostFailure("Select a Flutter session.") }
        if ["probe", "screenshot", "longScreenshot"].contains(action) {
            var data: Object = [:]
            if action != "probe" { data["fullPage"] = action == "longScreenshot" }
            let result = try await rpc(action == "probe" ? "app.status" : "app.screenshot", ["projectHandle": handle, "operationId": operationID, "sessionId": id, "input": data])
            if action == "probe" { return ["sessionId": id, "message": "Connected · Bridge \(result["protocolVersion"] as? Int ?? 0) · \(result["dartSdkVersion"] as? String ?? "Flutter")"] }
            guard let reference = result["artifactRef"] as? String else { throw HostFailure("Missing image.") }
            return ["message": "Screenshot captured", "artifact": try await artifact(reference, handle, ".png")]
        }
        guard let path = input["path"] as? String, let revision = input["revision"] as? String else { throw HostFailure("Select a resource.") }
        var args: Object = ["path": path, "revision": revision, "projectHandle": handle]
        let file = try await rpc("resources.read", args)
        let index = input["index"] as? Int ?? -1
        let method: String
        switch (file["kind"] as? String, action) {
        case ("http", "routes"): method = "mock.routes"
        case ("http", "apply"), ("http", "remove"):
            guard let rules = file["items"] as? [String], rules.indices.contains(index) else { throw HostFailure("Select a rule.") }
            method = action == "apply" ? "mock.applyProfile" : "mock.remove"
            args["ruleName"] = rules[index]
        case ("form", "analyze"): method = "form.analyze"
        case ("form", "fill"): method = "form.fill"
        case ("ws", "apply"): method = "ws.apply"
        case ("ws", "remove"): method = "ws.clear"; args = base
        case ("ws", "calls"): method = "ws.calls"; args = base; args["limit"] = 200
        case ("ws", "push"): method = "ws.push"; args["index"] = index
        default: throw HostFailure("Unsupported resource action.")
        }
        args["sessionId"] = id
        if !["mock.routes", "form.analyze", "ws.calls"].contains(method) { args["operationId"] = operationID }
        let result = try await rpc(method, args)
        let bytes = try JSONSerialization.data(withJSONObject: result, options: [.prettyPrinted])
        return ["message": String(decoding: bytes, as: UTF8.self)]
    }

    private func receive(_ data: Data) {
        pending.append(data)
        let decoder = JSONDecoder()
        while let end = pending.firstIndex(of: 10) {
            let line = pending[..<end]
            pending.removeSubrange(...end)
            guard line.count <= 4_194_304, let frame = try? decoder.decode(Envelope.self, from: line)
            else { interrupt(); return }
            if let id = frame.id, let request = requests.removeValue(forKey: id) {
                request.resume(returning: line)
            } else if frame.method == "app.event",
                      let notification = try? JSONSerialization.jsonObject(with: line) as? Object,
                      let params = notification["params"] as? Object, let handle = params["projectHandle"] as? String,
                      handles["blackbox"]?.id == handle, let run = params["run"] as? Object,
                      let bytes = try? JSONSerialization.data(withJSONObject: run),
                      let snapshot = try? decoder.decode(AppSnapshot.self, from: bytes) {
                appChanged?(snapshot)
            } else if frame.method == "map.changed",
                      let notification = try? JSONSerialization.jsonObject(with: line) as? Object,
                      let params = notification["params"] as? Object, let handle = params["projectHandle"] as? String,
                      handles.values.contains(where: { $0.id == handle }) {
                mapChanged?()
            } else if frame.method == "task.event",
                      let notification = try? JSONSerialization.jsonObject(with: line) as? Object,
                      var params = notification["params"] as? Object, let id = params["taskId"] as? String,
                      let subscriptionID = params["subscriptionId"] as? String {
                if let run = params["runId"] as? String, let seq = params["seq"] as? Int {
                    observationEvent?(subscriptionID, id, run, seq)
                }
                guard subscriptions[id]?.id == subscriptionID else { continue }
                params["projectId"] = projectID
                if let data = try? JSONSerialization.data(withJSONObject: params),
                   let update = try? decoder.decode(HostProtocol.TaskEvent.self, from: data) { event?(update) }
            }
        }
        if pending.count > 4_194_304 { interrupt() }
    }

    private func interrupt() {
        close()
        disconnected?()
    }

    func close() {
        connectedSessionID = nil
        reader?.cancel()
        socket?.readabilityHandler = nil
        try? socket?.close()
        socket = nil
        clearHandles()
        for request in requests.values { request.resume(throwing: HostFailure("shared Server disconnected.")) }
        requests.removeAll()
    }
}

// This path never goes through dispatch's robot ownership and release logic.
extension ServerConnection {
    struct RunSubscription {
        let id, mode, handle: String
    }

    private func decodeRun(_ object: Object, mode: String) throws -> ObservedRun {
        var run = try JSONDecoder().decode(ObservedRun.self, from: JSONSerialization.data(withJSONObject: object))
        run.mode = mode
        return run
    }

    func listObservedRuns() async throws -> [ObservedRun] {
        var items = [ObservedRun]()
        for mode in ["blackbox", "whitebox"] {
            let handle = try await openHandle(mode, readingRuns: true)
            var cursor: String?
            repeat {
                try Task.checkCancellation()
                var params: Object = ["projectHandle": handle, "view": "observation", "limit": 100]
                params["cursor"] = cursor
                let page = try await rpc("task.list", params)
                guard let rows = page["items"] as? [Object], handles[mode + "-runs"]?.id == handle else {
                    throw HostFailure("Run list changed.")
                }
                items += try rows.map { try decodeRun($0, mode: mode) }
                cursor = page["nextCursor"] as? String
            } while cursor != nil
        }
        return items.sorted { ($0.created ?? 0) > ($1.created ?? 0) }
    }

    func valid(_ subscription: RunSubscription) -> Bool {
        guard let handle = handles[subscription.mode + "-runs"] else { return false }
        return trusted && handle.id == subscription.handle && handle.expiresAt > Date()
    }

    func subscribeRun(_ run: ObservedRun) async throws -> (RunSubscription, ObservedRun) {
        let handle = try await openHandle(run.mode, readingRuns: true)
        let result = try await rpc("task.subscribe", ["projectHandle": handle, "taskId": run.taskId,
            "runId": run.runId, "view": "observation"])
        guard let id = result["subscriptionId"] as? String, let object = result["snapshot"] as? Object else {
            throw HostFailure("Run subscription unavailable.")
        }
        let subscription = RunSubscription(id: id, mode: run.mode, handle: handle)
        do {
            let snapshot = try decodeRun(object, mode: run.mode)
            guard valid(subscription), snapshot.id == run.id else { throw HostFailure("Run changed.") }
            return (subscription, snapshot)
        } catch {
            await unsubscribeRun(subscription)
            throw error
        }
    }

    func runSnapshot(_ run: ObservedRun) async throws -> ObservedRun {
        let handle = try await openHandle(run.mode, readingRuns: true)
        let object = try await rpc("task.snapshot", ["projectHandle": handle, "taskId": run.taskId,
            "runId": run.runId, "view": "observation"])
        guard handles[run.mode + "-runs"]?.id == handle else { throw HostFailure("Project changed.") }
        return try decodeRun(object, mode: run.mode)
    }

    func unsubscribeRun(_ subscription: RunSubscription) async {
        guard valid(subscription) else { return }
        _ = try? await rpc("task.unsubscribe", ["projectHandle": subscription.handle, "subscriptionId": subscription.id])
    }
}
