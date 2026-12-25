import SwiftUI

struct SourcePlanViewData: Decodable {
    struct Page: Decodable, Identifiable { let id, location: String }
    struct Entry: Decodable, Identifiable { let id, candidateId, path: String; let line: Int; let key: String? }
    struct Step: Decodable { let entryId, name, scenario, status: String }
    struct Coverage: Decodable {
        let pages, plannedPages, entries, scheduled, excluded, unassigned: Int
    }
    struct Destination: Decodable {
        let name, status: String
        let pageIds: [String]
        var explanation: String {
            switch status {
            case "no-known-entry": "No source entry found"
            case "no-exact-key": "Entry needs a stable key"
            case "unassigned": "Awaiting review"
            case "unobserved": "Planned control not seen"
            case "located": "Located, awaiting execution"
            case "attempted": "Attempted, destination unconfirmed"
            case "excluded": "Entries excluded by review"
            case "retargeted": "Review assigned another destination"
            default: status
            }
        }
    }
    struct Report: Decodable {
        let visited, reached: Int
        let steps: [Step]
        let pages: [Destination]
        let coverage: Coverage
    }
    let pages: [Page]
    let entries: [Entry]
    let revision: String
    let planId, reason: String?
    let map: Report?
    var scenarios: [String] { Set(map?.steps.map(\.scenario) ?? []).sorted() }
}

struct RobotForm {
    var requestKey = UUID().uuidString
    var connection = "vmUrl"
    var endpoint = ""
    var scenario = ""
    var build = ""
    var mode = ""
    var strategy = "robot"
    var agent = "codex"
    var agentCommand: String?
    var modelBudget = 4
    var scope = "app"
    var destination = ""
    var actions = ""
    var planID = ""
    var candidates = Set<String>()
    var steps = 32
    var seconds = 60
    var noNew = 5
    var samples = 3
    var scrolls = 3

    var targeted: Bool { ["surface", "target", "branch", "replay"].contains(scope) }
    var valid: Bool {
         ["blackbox", "whitebox"].contains(mode) && (0...100).contains(modelBudget) && [connection == "vmUrl" ? "auto" : endpoint, scenario, build, targeted ? destination : scope].allSatisfy {
            !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        } && (1...1000).contains(steps) && (1...3600).contains(seconds) && noNew > 0 && samples >= 0 && scrolls >= 0
    }
    var params: [String: Any] {
        var input: [String: Any] = ["requestKey": requestKey, "mode": mode, "strategy": strategy,
            "scenario": scenario, "buildId": build, "scope": scope, "maxSteps": steps, "maxMs": seconds * 1000,
            "maxNoNew": noNew, "maxSamples": samples, "maxScrolls": scrolls,
            "allowAction": actions.split { $0.isWhitespace || $0 == "," }.map(String.init)]
        if mode == "whitebox", scope == "app", !planID.isEmpty {
            input["planId"] = planID
            input["allowCandidate"] = candidates.sorted()
        }
        if scope == "replay" {
            input.removeValue(forKey: "scope")
            input["surface"] = destination
            input["strategy"] = "robot"
        } else {
            if targeted { input[scope] = destination }
            if strategy != "robot" {
                input["modelBudget"] = modelBudget
                input["agent"] = agent
                input["agentCommand"] = agentCommand
            }
        }
        if connection == "sessionId" { return ["input": input, "sessionId": endpoint] }
        if !endpoint.isEmpty { input[connection] = endpoint }
        return ["input": input]
    }
}

struct RobotTask: Decodable {
    struct Plan: Decodable {
        struct Frame: Decodable { let screenshot: String? }
        let planId: String
        let frames: [Frame]
    }
    let plan: Plan?
    struct Limits: Decodable {
        let maxSteps, maxMs, maxNoNew, maxScrolls, maxSamples, concurrency, modelBudget: Int
    }
    struct Item: Decodable { let key, actionId: String; let reason: String? }
    struct Attempt: Decodable, Identifiable { let id, actionId, outcome: String; let evidenceId: String? }
    struct Location: Decodable { let surfaceId: String }
    let projectId, taskId, runId, sessionId, scope, scenario, buildId: String
    struct Decision: Decodable {
        struct Suggestion: Decodable { let kind, actionId: String; let value: String? }
        let status: String
        let suggestions: [Suggestion]
    }
    let decisions: [Decision]?
    let mode, strategy: String
    let limits: Limits
    let seq, steps, elapsedMs, newPendingCount: Int
    let lastTrusted: Location?
    let inFlight: String?
    let blocked, pending, unattempted: [Item]
    let attempts: [Attempt]
    let allowAction, unresolved: [String]
    var state: HostProtocol.TaskEvent.State
    var reason: String?
    var active: Bool { ![.cancelled, .failed, .completed, .lost].contains(state) }

    func needsSnapshot(_ event: HostProtocol.TaskEvent) -> Bool {
        active && projectId == event.projectId && taskId == event.taskId && runId == event.runId &&
        (event.seq > seq || event.state == .lost)
    }
}
