import Darwin
import Foundation

struct HostFailure: LocalizedError {
    let reason: String
    init(_ reason: String) { self.reason = reason }
    var errorDescription: String? { reason }
}

@MainActor
final class HostConnection {
    private struct Envelope: Decodable {
        struct Failure: Decodable { let message: String }
        let id: String?
        let method: String?
        let error: Failure?
    }

    private let process = Process()
    private let directory = URL(filePath: "/tmp/fw-\(UUID().uuidString)", directoryHint: .isDirectory)
    private var socket: FileHandle?
    private var reader: Task<Void, Never>?
    private var requests: [String: CheckedContinuation<Data, Error>] = [:]
    private var pending = Data()
    var event: ((HostProtocol.TaskEvent) -> Void)?
    var disconnected: (() -> Void)?

    static func tools() throws -> (node: URL, main: URL) {
        let contents = Bundle.main.bundleURL.appending(path: "Contents")
        let node = contents.appending(path: "Helpers/node")
        let main = contents.appending(path: "Resources/host/dist/main.js")
        if FileManager.default.isExecutableFile(atPath: node.path), FileManager.default.fileExists(atPath: main.path) {
            return (node, main)
        }
        #if DEBUG
        let root = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../../../..").standardizedFileURL
        let env = ProcessInfo.processInfo.environment
        let devHost = env["STUDIO_HOST"].map { URL(filePath: $0) }
            ?? root.appending(path: "packages/fliwright-studio-host/dist/main.js")
        let candidates: [String?] = [env["STUDIO_NODE"], root.appending(path: "studio/build/Studio.app/Contents/Helpers/node").path,
                          "/opt/homebrew/bin/node", "/usr/local/bin/node"]
        if let path = candidates.compactMap({ $0 }).first(where: FileManager.default.isExecutableFile(atPath:)),
           FileManager.default.fileExists(atPath: devHost.path) {
            return (URL(filePath: path), devHost)
        }
        #endif
        throw HostFailure("Missing Studio runtime. Build the Studio app with studio/scripts/package.sh.")
    }

    func start(environment: [String: String] = [:]) async throws {
        let tools = try Self.tools()
        let path = directory.appending(path: "host.sock").path
        guard mkdir(directory.path, 0o700) == 0 else { throw HostFailure("Cannot create private socket directory.") }
        process.executableURL = tools.node
        process.currentDirectoryURL = directory
        process.arguments = [tools.main.path, "--socket", path]
        process.standardOutput = FileHandle.nullDevice
        var env = ProcessInfo.processInfo.environment.merging(environment) { _, value in value }
        // Finder launches apps with a minimal PATH. Include the bundled Node and common local CLI locations.
        let home = FileManager.default.homeDirectoryForCurrentUser
        let versions = home.appending(path: ".nvm/versions/node")
        let installed = (try? FileManager.default.contentsOfDirectory(atPath: versions.path)) ?? []
        let bins = installed.filter { $0.hasPrefix("v") }.sorted { $0.localizedStandardCompare($1) == .orderedDescending }
            .map { versions.appending(path: "\($0)/bin").path }
        let paths = [tools.node.deletingLastPathComponent().path, env["PATH"] ?? "", "/opt/homebrew/bin", "/usr/local/bin",
                     home.appending(path: ".local/bin").path, home.appending(path: "fvm/default/bin").path]
        env["PATH"] = (paths + bins).filter { !$0.isEmpty }.joined(separator: ":")
        process.environment = env
        do {
            try process.run()
            for _ in 0..<250 where process.isRunning {
                if FileManager.default.fileExists(atPath: path) { break }
                try await Task.sleep(for: .milliseconds(40))
            }
            let handle = try Self.connect(path)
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
            let capabilities = ["project.open", "tests.catalog", "resources.list", "resources.read", "resources.action", "resources.agent", "devices.list", "robot", "explore.plan", "map.plan", "map.coverage", "map.evidence", "task.replay", "map.review", "task.event"]
            let welcome: HostProtocol.Welcome = try await call("host.hello", [
                "protocolVersion": HostProtocol.version, "capabilities": capabilities
            ])
            guard welcome.protocolVersion == HostProtocol.version, Set(capabilities).isSubset(of: welcome.capabilities)
            else { throw HostFailure("This Host lacks required project capabilities. Rebuild Studio.") }
        } catch {
            close()
            throw error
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
            throw HostFailure("Cannot connect to Studio Host.")
        }
        return FileHandle(fileDescriptor: fd, closeOnDealloc: true)
    }

    func call<Result: Decodable>(_ method: String, _ params: [String: Any]) async throws -> Result {
        guard let socket else { throw HostFailure("Studio Host disconnected.") }
        let id = UUID().uuidString
        var line = try JSONSerialization.data(withJSONObject: ["jsonrpc": "2.0", "method": method, "params": params, "id": id])
        guard line.count <= 1_048_576 else { throw HostFailure("Request too large.") }
        line.append(10)
        let timeout = Task {
            try await Task.sleep(for: .seconds(method == "explore.plan" ? 1810 : method == "task.start" ? 220 : 40))
            if requests[id] != nil { interrupt() }
        }
        defer { timeout.cancel() }
        let data: Data = try await withCheckedThrowingContinuation { continuation in
            requests[id] = continuation
            do { try socket.write(contentsOf: line) } catch { interrupt() }
        }
        return try JSONDecoder().decode(Reply<Result>.self, from: data).result
    }

    private struct Reply<Result: Decodable>: Decodable { let result: Result }

    private func receive(_ data: Data) {
        pending.append(data)
        let decoder = JSONDecoder()
        while let end = pending.firstIndex(of: 10) {
            let line = pending[..<end]
            pending.removeSubrange(...end)
            guard line.count <= 1_048_576, let frame = try? decoder.decode(Envelope.self, from: line)
            else { interrupt(); return }
            if let id = frame.id, let request = requests.removeValue(forKey: id) {
                if let error = frame.error { request.resume(throwing: HostFailure(error.message)) }
                else { request.resume(returning: line) }
            } else if frame.method == "task.event",
                      let message = try? decoder.decode(HostProtocol.Request<HostProtocol.TaskEvent>.self, from: line) {
                event?(message.params)
            }
        }
        if pending.count > 1_048_576 { interrupt() }
    }

    private func interrupt() {
        close()
        disconnected?()
    }

    func close() {
        reader?.cancel()
        socket?.readabilityHandler = nil
        try? socket?.close()
        socket = nil
        if process.isRunning { process.terminate() }
        try? FileManager.default.removeItem(at: directory)
        for request in requests.values { request.resume(throwing: HostFailure("Studio Host disconnected.")) }
        requests.removeAll()
    }
}
