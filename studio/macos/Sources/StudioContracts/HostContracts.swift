import Foundation

enum HostProtocol {
    static let version = 1

    struct Request<Params: Codable & Sendable>: Codable, Sendable {
        let jsonrpc: String
        let id: String?
        let method: String
        let params: Params
    }

    struct Response<Result: Codable & Sendable>: Codable, Sendable {
        let jsonrpc: String
        let id: String
        let result: Result
    }

    struct Hello: Codable, Sendable {
        let protocolVersions: [Int]
        let capabilities: [String]
    }

    struct Welcome: Codable, Sendable {
        let protocolVersion: Int
        let capabilities: [String]
        let instanceId: String
    }

    struct TaskEvent: Codable, Sendable {
        enum State: String, Codable, Sendable {
            case preparing, running, waiting, paused, takeover, stopping, completed, failed, cancelled, lost
            case findingReview = "finding-review"
        }

        var projectId: String? = nil
        let taskId: String
        let runId: String
        let seq: Int
        let state: State
        let kind: String
        let artifactRef: String?
    }
}
