import Foundation

struct VirtualUser: Decodable, Identifiable {
    let id, name: String
    let description, avatar: String?
    let scenarios: [String]
}

struct TestCatalog: Decodable {
    struct File: Decodable { let file: String; let cases: [CollectedTest]; let errors: [String] }
    let files: [File]
    let virtualUsers: [VirtualUser]?

    func userGroups() throws -> [UserTestGroup] {
        guard let virtualUsers else {
            throw HostFailure("Update Fliwright Server to load virtual users. Reconnect after active sessions finish.")
        }
        let byID = Dictionary(grouping: files.flatMap(\.cases)) { $0.virtualUser?.id }
        let ids = Set(virtualUsers.map(\.id))
        guard byID.keys.compactMap({ $0 }).allSatisfy(ids.contains) else {
            throw HostFailure("A test references an unknown virtual user. Check the project configuration and refresh.")
        }
        var groups = virtualUsers.map { UserTestGroup(user: $0, tests: byID[$0.id] ?? []) }
        if let unassigned = byID[nil] { groups.append(UserTestGroup(user: nil, tests: unassigned)) }
        return groups
    }
}

struct UserTestGroup: Identifiable {
    let user: VirtualUser?
    let tests: [CollectedTest]
    var id: String? { user?.id }
    var name: String { user?.name ?? "Unassigned" }
    var runnable: [CollectedTest] { tests.filter { $0.disabled != true } }

    struct Summary {
        var passed = 0, failed = 0, notRun = 0, active = 0, incomplete = 0
    }

    func summary(_ runs: [LocalRun]) -> Summary {
        var result = Summary()
        for test in runnable {
            switch runs.first(where: { $0.caseID == test.id })?.state {
            case "passed": result.passed += 1
            case "failed": result.failed += 1
            case "running", "stopping": result.active += 1
            case nil: result.notRun += 1
            default: result.incomplete += 1
            }
        }
        return result
    }
}
