import Foundation

/// Display metadata only. Arguments and environment values stay on the server.
struct LaunchConfiguration: Decodable, Identifiable, Equatable, Sendable {
    struct ID: Hashable, Sendable {
        let name, cwd, program: String
        let occurrence: Int
    }
    let name, cwd, program, revision, flutterMode: String
    let occurrence: Int
    let deviceId: String?
    let unsupported: Bool
    var flavor: String?
    var id: ID { ID(name: name, cwd: cwd, program: program, occurrence: occurrence) }
    var detail: String { "\(cwd) · \(program)" + (occurrence > 1 ? " · #\(occurrence)" : "") }
    var shortName: String {
        guard let start = name.lastIndex(of: "("), name.hasSuffix(")") else { return name }
        return String(name[name.index(after: start)..<name.index(before: name.endIndex)])
    }
    func issue(for device: LocalDevice) -> String? {
        if let deviceId, ![device.id, device.destinationKey].contains(deviceId) {
            return "This configuration requires a different device (\(deviceId))."
        }
        if unsupported { return "VS Code tasks, envFile and additional VM arguments are not supported." }
        if !["debug", "profile", "release"].contains(flutterMode) || (device.platform == "ios" && flutterMode != "debug") {
            return "Choose a supported Flutter mode. iOS simulators require debug mode."
        }
        return nil
    }
}

struct AppSnapshot: Decodable {
    let runId, deviceId, state, stage: String
    let seq: Int
    let startedAt: Double
    let configuration: LaunchConfiguration
    let supportsRestart: Bool
    let error: String?
    var terminal: Bool { state == "stopped" || state == "failed" }
}
