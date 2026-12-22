import Foundation

enum NodeRuntime {
    // Kept in sync with the packaged server's engines.node by NodeRuntimeTests.
    static let range = "^22.12.0 || ^24.0.0 || >=26.0.0"

    struct Unavailable: LocalizedError {
        let title: String
        var errorDescription: String? {
            "\(title). Install Node.js 24 LTS and try again. Studio also supports 22.12–22.x and 26 or later."
        }
    }

    static func supports(_ version: String) -> Bool {
        guard version.first == "v" else { return false }
        let parts = version.dropFirst().split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 3, let major = Int(parts[0]), let minor = Int(parts[1]), let patch = Int(parts[2]),
              minor >= 0, patch >= 0 else { return false }
        return (major == 22 && minor >= 12) || major == 24 || major >= 26
    }

    static func resolve(environment: [String: String] = ProcessInfo.processInfo.environment,
                        home: URL = FileManager.default.homeDirectoryForCurrentUser,
                        systemBins: [String] = ["/opt/homebrew/bin", "/usr/local/bin"]) throws -> URL {
        let files = FileManager.default
        // Finder doesn't load interactive shell profiles. Avoid relative and project-local npm bins.
        var bins = (environment["PATH"] ?? "").split(separator: ":").map(String.init).filter {
            $0.hasPrefix("/") && !$0.contains("/node_modules/")
        }
        bins += systemBins + [home.appending(path: ".volta/bin").path, home.appending(path: ".local/bin").path]
        for prefix in systemBins.map({ URL(filePath: $0).deletingLastPathComponent().path }) {
            for major in [26, 24, 22] { bins.append("\(prefix)/opt/node@\(major)/bin") }
        }
        let nvm = environment["NVM_DIR"] ?? home.appending(path: ".nvm").path
        let fnm = environment["FNM_DIR"] ?? home.appending(path: "Library/Application Support/fnm").path
        for (root, suffix) in [(nvm + "/versions/node", "bin"), (fnm + "/node-versions", "installation/bin")] where root.hasPrefix("/") {
            let versions = (try? files.contentsOfDirectory(atPath: root)) ?? []
            bins += versions.filter { $0.hasPrefix("v") }.sorted { $0.localizedStandardCompare($1) == .orderedDescending }
                .map { "\(root)/\($0)/\(suffix)" }
        }
        var candidates = bins.map { $0 + "/node" }
        if let explicit = environment["STUDIO_NODE"], explicit.hasPrefix("/") { candidates.insert(explicit, at: 0) }
        var seen = Set<String>()
        var failure: String?
        for path in candidates where files.isExecutableFile(atPath: path) {
            let executable = URL(filePath: path).resolvingSymlinksInPath()
            guard seen.insert(executable.path).inserted else { continue }
            guard let version = version(of: executable) else {
                if failure == nil { failure = "Could not run Node.js" }
                continue
            }
            if supports(version) { return executable }
            if failure == nil { failure = "Unsupported Node.js \(version)" }
        }
        throw Unavailable(title: failure ?? "Node.js not found")
    }

    private static func version(of executable: URL) -> String? {
        let process = Process()
        process.executableURL = executable
        process.arguments = ["--version"]
        process.currentDirectoryURL = URL(filePath: "/")
        let output = Pipe()
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        let finished = DispatchSemaphore(value: 0)
        process.terminationHandler = { _ in finished.signal() }
        do { try process.run() } catch { return nil }
        guard finished.wait(timeout: .now() + 2) == .success else {
            if process.isRunning { process.terminate() }
            return nil
        }
        guard process.terminationStatus == 0 else { return nil }
        let data = output.fileHandleForReading.readDataToEndOfFile()
        return String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
