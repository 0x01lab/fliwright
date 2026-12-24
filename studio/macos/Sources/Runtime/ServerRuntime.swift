import CryptoKit
import Foundation

struct ServerRuntime: Sendable {
    struct Missing: LocalizedError {
        var errorDescription: String? { "Install Fliwright Server from the Welcome window." }
    }

    let cli: URL
    let directory: String?
    let development: Bool
    let home: URL

    static func current(environment: [String: String] = ProcessInfo.processInfo.environment) throws -> Self {
        var debugCLI: URL?
        #if DEBUG
        let root = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../../../..").standardizedFileURL
        debugCLI = environment["STUDIO_SERVER_CLI"].map { URL(filePath: $0) }
            ?? root.appending(path: "packages/fliwright-cli/dist/index.js")
        #endif
        return try Self(home: FileManager.default.homeDirectoryForCurrentUser, environment: environment, debugCLI: debugCLI)
    }

    init(home: URL, environment: [String: String], debugCLI: URL?) throws {
        self.home = home
        if let path = environment["FLIWRIGHT_SERVER_CLI"] {
            guard path.hasPrefix("/") else { throw HostFailure("FLIWRIGHT_SERVER_CLI must be an absolute path.") }
            cli = URL(filePath: path)
            development = true
        } else {
            let managed = home.appending(path: ".fliwright/runtime/current/dist/index.js")
            cli = debugCLI ?? (Self.complete(managed) ? managed : Self.globalCLI(environment, home: home) ?? managed)
            development = debugCLI != nil
        }
        directory = environment["FLIWRIGHT_SERVER_DIR"] ?? (development ? home.appending(path: ".fliwright/server/development").path : nil)
    }

    private static func globalCLI(_ environment: [String: String], home: URL) -> URL? {
        let bins = (environment["PATH"] ?? "").split(separator: ":").map(String.init)
            + ["/opt/homebrew/bin", "/usr/local/bin", home.appending(path: ".local/bin").path]
        for bin in bins where bin.hasPrefix("/") && !bin.contains("/node_modules/") {
            let candidate = URL(filePath: bin).appending(path: "fliwright").resolvingSymlinksInPath()
            if candidate.path.hasSuffix("/lib/node_modules/@fliwright/cli/dist/index.js"), complete(candidate) { return candidate }
        }
        return nil
    }

    var installedBuild: ServerBuild? {
        let metadata = cli.deletingLastPathComponent().appending(path: "server-version.json")
        guard installed, let data = try? Data(contentsOf: metadata) else { return nil }
        return try? JSONDecoder().decode(ServerBuild.self, from: data)
    }

    var installed: Bool { Self.complete(cli) }

    private static func complete(_ cli: URL) -> Bool {
        let dist = cli.deletingLastPathComponent()
        return [cli, dist.appending(path: "session/shared/server.js"), dist.appending(path: "session/worker.js")]
            .allSatisfy { FileManager.default.isReadableFile(atPath: $0.path) }
    }

    func requireInstall() throws {
        if installed { return }
        if development { throw HostFailure("Build the development server with pnpm --filter @fliwright/cli... build.") }
        throw Missing()
    }

    // Another client may be serving this user even before a runtime is installed.
    func runningInstance() throws -> ServerConnection.Instance? {
        guard !development else { return nil }
        let root = (directory.map { URL(filePath: $0) } ?? home.appending(path: ".fliwright/server/default"))
        let fm = FileManager.default
        guard fm.fileExists(atPath: root.path) else { return nil }
        let attributes = try fm.attributesOfItem(atPath: root.path)
        guard attributes[.type] as? FileAttributeType == .typeDirectory,
              (attributes[.ownerAccountID] as? NSNumber)?.uint32Value == getuid(),
              let permissions = attributes[.posixPermissions] as? Int, permissions & 0o077 == 0 else {
            throw HostFailure("Choose a private Server directory owned by this user with permissions 0700.")
        }
        struct Owner: Decodable { let endpoint: String; let instanceId: String; let pid: Int32 }
        let descriptor = root.appending(path: "instance.json")
        guard fm.fileExists(atPath: descriptor.path) else { return nil }
        let owner = try JSONDecoder().decode(Owner.self, from: Data(contentsOf: descriptor))
        let canonical = root.resolvingSymlinksInPath()
        var socket = canonical.appending(path: "rpc.sock")
        if socket.path.utf8.count > 103 {
            let digest = SHA256.hash(data: Data(canonical.path.utf8)).prefix(16).map { String(format: "%02x", $0) }.joined()
            socket = URL(filePath: "/private/tmp/fw-\(getuid())-\(digest)/rpc.sock")
        }
        guard owner.endpoint == socket.path else { throw HostFailure("Invalid Fliwright Server endpoint.") }
        guard owner.pid > 0, kill(owner.pid, 0) == 0, fm.fileExists(atPath: owner.endpoint) else { return nil }
        return .init(path: owner.endpoint, id: owner.instanceId)
    }

    static func install(from folder: URL?) throws {
        let required = try JSONEncoder().encode(ServerBuild.required)
        _ = try runInstaller([String(decoding: required, as: UTF8.self)] + (folder.map { [$0.path] } ?? []))
    }

    static func latestVersion() -> String? {
        try? runInstaller(["--latest"])
    }

    private static func runInstaller(_ arguments: [String]) throws -> String {
        guard let installer = Bundle.main.url(forResource: "InstallServer", withExtension: "mjs") else {
            throw HostFailure("Server installer unavailable. Rebuild Studio.")
        }
        let process = Process()
        let node = try NodeRuntime.resolve()
        process.executableURL = node
        process.arguments = [installer.path] + arguments
        let output = Pipe()
        process.standardOutput = output
        var env = ProcessInfo.processInfo.environment
        env["PATH"] = node.deletingLastPathComponent().path + ":" + (env["PATH"] ?? "/usr/bin:/bin")
        process.environment = env
        try process.run()
        let message = output.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        guard process.terminationStatus == 0 else {
            if !message.isEmpty { throw HostFailure(String(decoding: message, as: UTF8.self)) }
            throw HostFailure(arguments.count == 1 ? "npm installation failed. Try a FliwrightServer folder." : "Could not install this folder. Select a complete FliwrightServer distribution.")
        }
        return String(decoding: message, as: UTF8.self)
    }
}

struct ServerBuild: Codable, Equatable, Comparable, Sendable {
    let version: String
    let revision: Int
    let protocolVersion: Int

    enum CodingKeys: String, CodingKey {
        case version, revision
        case protocolVersion = "protocol"
    }

    // NodeRuntimeTests checks this against the CLI distribution built from the same checkout.
    static let required = ServerBuild(version: "0.1.2", revision: 18, protocolVersion: HostProtocol.version)
    var label: String { "\(version) r\(revision)" }

    static func < (lhs: Self, rhs: Self) -> Bool {
        if lhs.version == rhs.version { return lhs.revision < rhs.revision }
        return lhs.version.compare(rhs.version, options: .numeric) == .orderedAscending
    }
}

struct ServerUpdate {
    enum Action { case upgrade, retry, rebuild, client }
    let action: Action
    let message: String

    static func check(running: ServerBuild, installed: ServerBuild?, development: Bool, latest: String? = nil) -> Self? {
        let target = ServerBuild.required
        let current = "Running Fliwright Server \(running.label). "
        if let installed, installed.protocolVersion != target.protocolVersion {
            return Self(action: .client, message: current + "Update Studio and Server together to use the same protocol.")
        }
        if let installed, running < installed, running.revision > installed.revision {
            return Self(action: .client, message: current + "The running revision is newer. Use a matching Studio and Server build before switching.")
        }
        if (installed ?? running) < target {
            if development {
                return Self(action: .rebuild, message: current + "Run pnpm --filter @fliwright/cli... build and reconnect.")
            }
            let local = installed.flatMap { $0 == running ? nil : "Installed \($0.label). " } ?? ""
            return Self(action: .upgrade, message: current + local + "Upgrade to \(target.label) or later for all features.")
        }
        if let installed, running < installed {
            return Self(action: .retry, message: current + "\(installed.label) is installed. Finish tasks and release retained sessions, then check again.")
        }
        if !development, let latest, running.version.compare(latest, options: .numeric) == .orderedAscending {
            return Self(action: .upgrade, message: current + "Version \(latest) is available on npm.")
        }
        return nil
    }
}
