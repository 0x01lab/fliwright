import Foundation

/// The observation view deliberately excludes test output, endpoints and control tokens.
struct ObservedRun: Decodable, Identifiable, Equatable {
    struct Step: Decodable, Identifiable, Equatable {
        let id, testId, title, status: String
        let attemptId, action, target, startedAt, endedAt: String?
    }

    let taskId, runId, sessionId, kind: String
    var state: String
    let seq: Int
    let source, deviceId, title: String?
    let steps: [Step]?
    let truncated: Bool?
    let passed, failed, skipped, total: Int?
    var created: Int?
    var mode = "blackbox"

    private enum CodingKeys: String, CodingKey {
        case taskId, runId, sessionId, kind, state, seq, source, deviceId, title, steps, truncated, passed, failed, skipped, total, created
    }
    var id: String { "\(mode)/\(taskId)/\(runId)/\(sessionId)" }
    var active: Bool { ["running", "starting", "preparing", "waiting", "paused", "stopping"].contains(state) }
    var label: String { "\(source ?? "Fliwright") · \(title ?? steps?.last?.title ?? kind) · \(taskId.prefix(7))" }
    var completed: Int { (passed ?? 0) + (failed ?? 0) + (skipped ?? 0) }
}
