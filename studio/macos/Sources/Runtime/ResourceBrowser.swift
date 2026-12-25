import SwiftUI

enum AssetKind: String, Decodable, CaseIterable {
    case script, support, http, ws, form, flow, test

    var title: String {
        switch self {
        case .script: "Scripts"
        case .support: "Support Settings"
        case .http: "Mock APIs"
        case .ws: "WebSocket Mocks"
        case .form: "Form Data"
        case .flow: "Flows"
        case .test: "Tests"
        }
    }

    var resource: Resource {
        switch self {
        case .script, .support: .files
        case .http, .ws, .form: .data
        case .flow: .flows
        case .test: .tests
        }
    }
}

struct ProjectAsset: Decodable, Identifiable, Hashable {
    let path, title: String
    let kind: AssetKind
    let items: [String]
    let issue: String?
    var id: String { path }
}

struct AssetDocument: Decodable {
    let source, revision: String

    func line(for title: String?, kind: AssetKind) -> Int? {
        guard let title, !title.isEmpty else { return nil }
        let lines = source.components(separatedBy: "\n")
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes]
        guard let literal = try? encoder.encode(title) else { return nil }
        let position = lines.firstIndex { line in
            switch kind {
            case .http, .ws, .form:
                return line.contains(kind == .form ? "\"dataKey\"" : "\"name\"") && line.contains(String(decoding: literal, as: UTF8.self))
            case .test: return line.contains(title)
            default: return false
            }
        }
        return position.map { $0 + 1 }
    }
}

struct LocalDevice: Decodable, Identifiable, Hashable {
    enum Activity: String, Decodable {
        case idle, session, appStarting, appRunning, appStopping, automation
    }

    let id, name, platform, state, kind: String
    let osVersion: String?
    struct Removal: Decodable, Hashable { let kind, token: String }
    var removal: Removal?
    var avdName: String?
    var canBoot: Bool?
    var canShutdown: Bool?
    var serverDestinationKey: String?
    var powerTransition: String?
    var activity: Activity?

    private enum CodingKeys: String, CodingKey {
        case id, name, platform, state, kind, osVersion, removal, avdName, canBoot, canShutdown, powerTransition, activity
        case serverDestinationKey = "destinationKey"
    }

    // Android assigns a new serial on boot and may reuse it for a different AVD.
    var destinationKey: String {
        if let serverDestinationKey { return serverDestinationKey }
        if platform == "android", kind == "simulator", let avdName { return "avd:" + avdName }
        return id
    }

    var testDestination: Bool { available || (kind == "simulator" && state == "shutdown" && canBoot == true) }

    var previewReadOnlyReason: String? {
        if powerTransition == "stopping" { return "Simulator stopping…" }
        return activity == .automation ? "Read-only during automation" : nil
    }

    var statusLabel: String {
        if let powerTransition { return powerTransition == "starting" ? "Simulator starting…" : "Simulator stopping…" }
        if removal?.kind == "unregister" { return "Missing entry" }
        guard available else { return state.capitalized }
        switch activity {
        case .automation: return "Automation running"
        case .session: return "Session connected"
        case .appStarting: return "App starting…"
        case .appRunning: return "App running"
        case .appStopping: return "App stopping…"
        default: return "Online"
        }
    }

    static func simulator(_ key: String, in devices: [LocalDevice]) throws -> LocalDevice {
        let matches = devices.filter { $0.kind == "simulator" && $0.destinationKey == key }
        guard matches.count == 1, let device = matches.first, device.testDestination else {
            throw HostFailure("The previous simulator is unavailable or ambiguous. Choose a simulator in the toolbar.")
        }
        return device
    }
}

struct SimulatorDeletion: Decodable {
    struct Outcome: Decodable {
        let id: String
        let removed: Bool
        let reason: String?

        var explanation: String {
            switch reason {
            case "SIMULATOR_CHANGED": "The device changed. Review it again."
            case "SIMULATOR_IN_USE": "Close the emulator and try again."
            case "SIMULATOR_TOOL_MISSING": "Install the platform tools in Xcode or Android SDK Command-line Tools."
            case "SIMULATOR_DELETE_INCOMPLETE": "Android SDK left files behind. Check the device in Android Studio."
            default: "Deletion failed. Check the device in Xcode or Android Studio."
            }
        }
    }
    let results: [Outcome]
}

struct DeviceInventory: Decodable {
    struct Diagnostic: Decodable { let source, code: String }
    let devices: [LocalDevice]
    let diagnostics: [Diagnostic]
}

struct CollectedTest: Decodable, Identifiable, Hashable {
    let caseId, file: String
    let titlePath: [String]
    let duplicateIndex: Int
    let disabled: Bool?
    struct Identity: Decodable, Hashable { let id, name: String }
    let virtualUser: Identity?
    var id: String { caseId }
    var title: String { titlePath.joined(separator: " › ") }
    var selection: [String: Any] {
        ["caseId": caseId, "file": file, "titlePath": titlePath, "duplicateIndex": duplicateIndex]
    }
}

struct AssetSelection: Hashable {
    let path: String
    var index: Int?
    var test: CollectedTest?
}

struct LocalRun: Identifiable {
    let id, title: String
    var state: String
    var destination: String?
    var deviceID: String?
    var caseID: String?
    var output = ""
    var cleanupWarning: String?
    var active: Bool { state == "running" || state == "stopping" }
}

@MainActor @Observable
final class ResourceBrowser {
    private struct Catalog: Decodable { let files: [ProjectAsset]; let warnings: [String] }
    private struct Result: Decodable { let message, artifact, id, state, output, deviceId: String? }

    private(set) var files: [ProjectAsset] = []
    private(set) var devices: [LocalDevice] = []
    private(set) var tests: [String: [CollectedTest]] = [:]
    private(set) var userCatalogID: UUID?
    private(set) var userGroups: [UserTestGroup] = []
    private(set) var userError: String?
    private(set) var userWarning: String?
    private(set) var collectingUsers = false
    private(set) var usersLoaded = false
    var avatars: [String: String] = [:]
    var selectedUserID: String?
    private(set) var collecting = Set<String>()
    private(set) var selection: AssetSelection?
    private(set) var document: AssetDocument?
    private(set) var sourceError: String?
    private(set) var loading = false
    private(set) var warning: String?
    private(set) var deviceWarning: String?
    private(set) var scanning = false
    private(set) var recording = false
    private(set) var runs: [LocalRun] = []
    private(set) var message: String?
    private(set) var artifact: String?
    private(set) var destinationKeys: [String] = []
    private(set) var preparation: String?
    var deviceIDs: [String] {
        destinationKeys.map { key in devices.first { $0.destinationKey == key }?.id ?? key }
    }
    private(set) var recentDevices: [String] = []
    private struct TestRequest {
        let params: [String: Any]
        let title: String
        let caseID: String?
        let target: LocalDevice?
    }
    private var pendingTests: ArraySlice<TestRequest> = []
    private(set) var batchStart: String?
    var deviceID: String? { deviceIDs.first }
    var batch: [LocalRun] {
        guard let batchStart, let last = runs.firstIndex(where: { $0.id == batchStart }) else { return [] }
        return Array(runs[...last].reversed())
    }
    var endpoint = "" { didSet { if endpoint != oldValue { message = nil; artifact = nil } } }
    var historyRunID: String?
    private var readID = UUID()
    private var catalogID = UUID()
    private var scanID = UUID()
    private var lastScan: ContinuousClock.Instant?
    private var poll: Task<Void, Never>?

    var asset: ProjectAsset? { files.first { $0.path == selection?.path } }
    var selectedDevice: LocalDevice? { devices.first { $0.id == deviceID } }
    var running: LocalRun? { runs.first.flatMap { $0.active ? $0 : nil } }
    var item: String? {
        if let test = selection?.test { return test.titlePath.last }
        guard let asset, let index = selection?.index, asset.items.indices.contains(index) else { return nil }
        return asset.items[index]
    }
    var line: Int? { asset.flatMap { document?.line(for: item, kind: $0.kind) } }
    var location: String { (selection?.path ?? "") + (line.map { ":\($0)" } ?? "") }
    var agentContext: String {
        [location, item ?? asset?.title].compactMap { $0 }.joined(separator: " · ")
    }

    private func invalidateUsers() {
        userCatalogID = nil
        userGroups = []
        userError = nil
        userWarning = nil
        collectingUsers = false
        usersLoaded = false
    }

    func reset() {
        invalidateUsers()
        poll?.cancel()
        pendingTests.removeAll()
        devices = []
        destinationKeys = []
        preparation = nil
        deviceWarning = nil
        recentDevices = []
        readID = UUID()
        catalogID = UUID()
        collecting.removeAll()
        scanID = UUID()
        lastScan = nil
        loading = false
        scanning = false
        recording = false
        message = nil
        artifact = nil
        if running != nil { runs[0].state = "interrupted" }
        tests = [:]
    }

    func refresh(_ runtime: ProjectRuntime) async {
        let token = UUID()
        catalogID = token
        invalidateUsers()
        collecting.removeAll()
        do {
            let result: Catalog = try await runtime.request("resources.list")
            guard token == catalogID else { return }
            let previousName = item
            let previousVersion = document?.revision
            let previousCases = tests
            files = result.files
            userCatalogID = token
            warning = result.warnings.isEmpty ? nil : result.warnings.joined(separator: "\n")
            tests = [:]
            if let previous = selection {
                guard let asset else {
                    readID = UUID()
                    loading = false
                    document = nil
                    sourceError = "This file is no longer in the project."
                    return
                }
                let index = previousName.flatMap { asset.items.firstIndex(of: $0) }
                let next = AssetSelection(path: asset.path, index: index)
                await read(next, runtime)
                if selection == next, let previousVersion, previousVersion == document?.revision, runtime.trusted {
                    tests[asset.path] = previousCases[asset.path]
                    if let test = previous.test, tests[asset.path]?.contains(test) == true { selection = previous }
                }
            }
        } catch { if token == catalogID { warning = error.localizedDescription } }
    }

    func read(_ next: AssetSelection, _ runtime: ProjectRuntime) async {
        let token = UUID()
        readID = token
        selection = next
        document = nil
        message = nil
        artifact = nil
        sourceError = nil
        loading = true
        defer { if token == readID { loading = false } }
        do {
            let loaded: AssetDocument = try await runtime.request("resources.read", ["path": next.path])
            guard token == readID else { return }
            document = loaded
        } catch { if token == readID { sourceError = error.localizedDescription } }
    }

    func collect(_ asset: ProjectAsset, _ runtime: ProjectRuntime) async throws {
        guard collecting.insert(asset.path).inserted else { return }
        let token = catalogID
        defer { if token == catalogID { collecting.remove(asset.path) } }
        let result: TestCatalog = try await runtime.request("tests.catalog", ["pattern": asset.path])
        guard token == catalogID, runtime.trusted else { return }
        guard let file = result.files.first(where: { $0.file == asset.path }), file.errors.isEmpty else {
            throw HostFailure("Could not collect \(asset.path). Check project dependencies and declarations.")
        }
        tests[asset.path] = file.cases
        if let selected = selection?.test, selected.file == asset.path, !file.cases.contains(selected) {
            selection = AssetSelection(path: asset.path)
        }
        if file.cases.isEmpty { runtime.notice = "No test cases collected." }
    }

    func collectUsers(_ runtime: ProjectRuntime) async {
        guard runtime.online, runtime.trusted, !collectingUsers, !usersLoaded, let token = userCatalogID else { return }
        collectingUsers = true
        userError = nil
        defer { if token == userCatalogID { collectingUsers = false } }
        do {
            let paths = files.filter { $0.kind == .test }.map(\.path)
            // Render identities immediately, even in projects with no tests or a slow Vitest collection.
            let roster: TestCatalog = try await runtime.request("tests.catalog", ["patterns": [String]()])
            guard token == userCatalogID, runtime.trusted else { return }
            userGroups = try roster.userGroups()
            if !paths.isEmpty {
                let catalog: TestCatalog = try await runtime.request("tests.catalog", ["patterns": paths])
                guard token == userCatalogID, runtime.trusted else { return }
                userGroups = try catalog.userGroups()
                var missing = Set(paths)
                for file in catalog.files where file.errors.isEmpty {
                    tests[file.file] = file.cases
                    missing.remove(file.file)
                }
                if !missing.isEmpty {
                    userWarning = "Could not collect \(missing.count) test files. Results are partial.\n" + missing.sorted().joined(separator: "\n")
                }
            }
            usersLoaded = true
        } catch {
            if token == userCatalogID { userError = error.localizedDescription }
        }
    }

    func selectTest(_ test: CollectedTest) throws {
        guard let asset, asset.kind == .test, document != nil, !loading,
              tests[asset.path]?.contains(test) == true else {
            throw HostFailure("The test list changed. Collect test cases again.")
        }
        selection = AssetSelection(path: asset.path, test: test)
    }

    func prepareDevices(_ runtime: ProjectRuntime) {
        // A scan started before a trust change must not replace the new inventory.
        let token = UUID()
        scanID = token
        scanning = false
        lastScan = nil
        Task {
            guard token == scanID else { return }
            await scanDevices(runtime)
        }
    }

    func scanDevices(_ runtime: ProjectRuntime?, refresh: Bool = false) async {
        guard !scanning else { return }
        if !refresh, let lastScan, lastScan.duration(to: .now) < .seconds(5) { return }
        guard let runtime else { await scanSimulators(refresh: refresh); return }
        guard runtime.online else { return }
        let token = scanID
        await scanProjectSimulators(runtime, refresh: refresh)
        guard token == scanID, runtime.trusted else { return }
        var projectUnavailable = false
        await scan {
            do {
                let inventory: DeviceInventory = try await runtime.request("devices.list")
                return DeviceInventory(devices: devices.filter { $0.kind == "simulator" } + inventory.devices.filter { $0.kind == "physical" },
                                       diagnostics: inventory.diagnostics)
            } catch let error as HostFailure where ["INVALID_PROJECT_HANDLE", "PROJECT_CHANGED"].contains(error.reason) {
                guard token == scanID else { throw error }
                projectUnavailable = true
                devices.removeAll { $0.kind == "physical" }
                destinationKeys.removeAll { key in !devices.contains { $0.destinationKey == key } }
                return try await runtime.simulators(refresh: refresh)
            }
        }
        if token == scanID, projectUnavailable {
            deviceWarning = ["Reopen the project to access physical devices.", deviceWarning].compactMap { $0 }.joined(separator: "\n")
        }
    }

    // Live discovery must preserve the test destination list and the current physical devices.
    func scanProjectSimulators(_ runtime: ProjectRuntime, refresh: Bool) async {
        await scan {
            let inventory = try await runtime.simulators(refresh: refresh)
            return DeviceInventory(devices: inventory.devices + devices.filter { $0.kind == "physical" && runtime.trusted },
                                   diagnostics: inventory.diagnostics)
        }
    }

    func scanSimulators(environment: [String: String] = [:], refresh: Bool = false) async {
        await scan(preview: true) {
            try await ServerConnection.listSimulators(environment: environment, refresh: refresh)
        }
    }

    private func scan(preview: Bool = false, _ load: () async throws -> DeviceInventory) async {
        guard !scanning else { return }
        scanning = true
        let token = scanID
        defer { if token == scanID { scanning = false } }
        do {
            let result = try await load()
            guard token == scanID else { return }
            lastScan = .now
            let selectSoleSimulator = preview && devices.isEmpty && deviceIDs.isEmpty
            devices = result.devices
            deviceWarning = result.diagnostics.isEmpty ? nil : result.diagnostics.map { "\($0.source) · \($0.code)" }.joined(separator: "\n")
            if preview { destinationKeys.removeAll { key in !devices.contains { $0.destinationKey == key && $0.available } } }
            if selectSoleSimulator, deviceIDs.isEmpty {
                let targets = SimulatorCapture.targets(devices, selection: [])
                if targets.count == 1 { selectDevice(targets[0].id) }
            }
        } catch {
            guard token == scanID else { return }
            lastScan = nil
            deviceWarning = error.localizedDescription
        }
    }

    func selectDevice(_ id: String?) {
        selectDevices([id].compactMap { $0 })
    }

    func selectDevices(_ ids: [String]) {
        guard preparation == nil, !recording else { return }
        var seen = Set<String>()
        let next = ids.filter { seen.insert($0).inserted }
        if deviceIDs != next { endpoint = ""; message = nil; artifact = nil }
        destinationKeys = next.map { id in devices.first { $0.id == id }?.destinationKey ?? id }
        recentDevices = Array((next + recentDevices.filter { !seen.contains($0) }).prefix(4))
    }

    private func prepareSimulator(_ key: String, _ runtime: ProjectRuntime) async throws -> LocalDevice {
        preparation = "Checking simulator…"
        var inventory = try await runtime.simulators(refresh: true)
        var device = try LocalDevice.simulator(key, in: inventory.devices)
        if !device.available {
            preparation = "Starting \(device.name)…"
            try await runtime.bootTestSimulator(device)
            inventory = try await runtime.simulators(refresh: true)
            device = try LocalDevice.simulator(key, in: inventory.devices)
            guard device.available else { throw HostFailure("The simulator did not finish starting. Refresh devices.") }
        }
        devices = inventory.devices + devices.filter { $0.kind == "physical" }
        return device
    }

    private func startTest(_ params: [String: Any], target: LocalDevice?, _ runtime: ProjectRuntime) async throws -> (Result, String?) {
        guard runtime.trusted, runtime.online else { throw HostFailure("Connect and trust the project to run a test.") }
        preparation = "Checking app connection…"
        defer { preparation = nil }
        var input = params
        var simulatorKey = target?.kind == "simulator" ? target?.destinationKey : nil
        if target == nil, (input["vmUrl"] as? String ?? "").isEmpty {
            if let session = try await runtime.activeTestSession() { input["testSession"] = session }
            else if let previous = runtime.lastTestSimulator { simulatorKey = previous }
            else { throw HostFailure("Choose a simulator in the toolbar or connect a running app in Devices.") }
        }
        if let simulatorKey {
            let device = try await prepareSimulator(simulatorKey, runtime)
            preparation = "Connecting to the app on \(device.name)…"
            input["simulatorId"] = device.id
        }
        input["deviceId"] = target?.kind == "physical" ? target?.id : nil
        try Task.checkCancellation()
        let result: Result = try await runtime.resource(input)
        let device = devices.first { $0.id == result.deviceId } ?? target
        if result.id != nil, let device, device.kind == "simulator" {
            runtime.lastTestSimulator = device.destinationKey
        }
        return (result, device?.name)
    }

    func runUserTests(_ cases: [CollectedTest], _ runtime: ProjectRuntime) async throws {
        guard runtime.trusted, runtime.online, usersLoaded, running == nil, preparation == nil,
              !recording, runtime.task?.active != true, let first = cases.first,
              let group = userGroups.first(where: { $0.id == first.virtualUser?.id }),
              cases == group.runnable || (cases.count == 1 && group.runnable.contains(first)) else {
            throw HostFailure("Select a runnable case or refresh Virtual Users.")
        }
        let token = userCatalogID
        let targets = destinationKeys.compactMap { key in devices.first { $0.destinationKey == key && $0.testDestination } }
        guard targets.count == destinationKeys.count else { throw HostFailure("The selected device is unavailable.") }
        let destinations: [LocalDevice?] = targets.isEmpty ? [nil] : targets
        preparation = "Checking test files…"
        defer { preparation = nil }
        var revisions = [String: String]()
        var requests = [TestRequest]()
        for test in cases {
            if revisions[test.file] == nil {
                let source: AssetDocument = try await runtime.request("resources.read", ["path": test.file])
                guard token == userCatalogID, runtime.trusted else { throw HostFailure("The project changed. Refresh Virtual Users.") }
                revisions[test.file] = source.revision
            }
            var params: [String: Any] = ["action": "run", "path": test.file, "selection": test.selection,
                                         "vmUrl": endpoint.trimmingCharacters(in: .whitespacesAndNewlines)]
            params["revision"] = revisions[test.file]
            for target in destinations {
                requests.append(TestRequest(params: params, title: test.title, caseID: test.id, target: target))
            }
        }
        endpoint = ""
        let request = requests[0]
        let (result, destination) = try await startTest(request.params, target: request.target, runtime)
        guard let id = result.id else { throw HostFailure("Task unavailable.") }
        track(LocalRun(id: id, title: request.title, state: "running", destination: destination,
                       deviceID: result.deviceId ?? request.target?.id, caseID: request.caseID),
              remaining: requests.dropFirst(), label: cases.count > 1 ? group.name : first.title, runtime)
    }

    func perform(_ action: String, _ runtime: ProjectRuntime) async throws {
        var params: [String: Any] = ["action": action, "vmUrl": endpoint.trimmingCharacters(in: .whitespacesAndNewlines)]
        endpoint = ""
        if let deviceID { params["deviceId"] = deviceID }
        if let selection, let document, !["record", "stopRecording", "probe", "screenshot", "longScreenshot", "cancel"].contains(action) {
            params["path"] = selection.path
            params["revision"] = document.revision
            params["index"] = selection.index
            params["selection"] = selection.test?.selection
        }
        if action == "cancel" { params["id"] = running?.id; pendingTests.removeAll() }
        if action == "run", deviceIDs.count > 1, asset?.kind != .test {
            throw HostFailure("Choose one device to run a script.")
        }
        let testRun = action == "run" && asset?.kind == .test
        if testRun {
            guard running == nil, preparation == nil, !recording, runtime.task?.active != true,
                  let selection, document != nil, selection.test?.disabled != true else { throw HostFailure("Select a runnable test.") }
        }
        let targets = destinationKeys.compactMap { key in
            devices.first { $0.destinationKey == key && (testRun ? $0.testDestination : $0.available) }
        }
        if action == "run", targets.count != destinationKeys.count {
            throw HostFailure("The selected device is unavailable. Refresh or choose a device in the toolbar.")
        }
        let caseID = selection?.test?.caseId
        let title = selection?.test?.title ?? item ?? asset?.title ?? "Local run"
        let token = readID
        message = nil
        artifact = nil
        defer { if action == "stopRecording" { recording = false } }
        let result: Result
        let destination: String?
        if testRun {
            (result, destination) = try await startTest(params, target: targets.first, runtime)
        } else {
            result = try await runtime.resource(params)
            destination = targets.first?.name
        }
        if action == "record" { recording = true }
        if action == "run", let id = result.id {
            let remaining = targets.dropFirst().map { TestRequest(params: params, title: title, caseID: caseID, target: $0) }
            track(LocalRun(id: id, title: title, state: "running", destination: destination,
                           deviceID: result.deviceId ?? targets.first?.id, caseID: caseID),
                  remaining: remaining[...], label: title, runtime)
        } else if action == "cancel", running?.id == result.id, running != nil { runs[0].state = "stopping" }
        else if token == readID || action == "stopRecording" {
            message = result.message
            artifact = result.artifact
        }
    }

    private func track(_ first: LocalRun, remaining: ArraySlice<TestRequest>, label: String, _ runtime: ProjectRuntime) {
        batchStart = first.id
        runtime.observation.refresh()
        pendingTests = remaining
        runs.insert(first, at: 0)
        poll = Task { [weak self, weak runtime] in
            while !Task.isCancelled {
                do {
                    try await Task.sleep(for: .milliseconds(600))
                    guard let self, let runtime, let current = self.running else { return }
                    let result: Result = try await runtime.resource(["action": "status", "id": current.id])
                    guard self.running?.id == current.id, result.id == current.id else { return }
                    self.runs[0].output = result.output ?? ""
                    self.runs[0].cleanupWarning = result.message
                    let state = result.state ?? "unknown"
                    if ["passed", "failed"].contains(state), let next = self.pendingTests.first {
                        // Keep the batch busy until the host acknowledges the next case or destination.
                        do {
                            let (started, destination) = try await self.startTest(next.params, target: next.target, runtime)
                            guard !Task.isCancelled else { return }
                            guard let nextID = started.id else { throw HostFailure("Task unavailable.") }
                            let cancelled = self.pendingTests.popFirst() == nil
                            self.runs[0].state = state
                            self.runs.insert(LocalRun(id: nextID, title: next.title, state: "running", destination: destination,
                                                      deviceID: started.deviceId ?? next.target?.id, caseID: next.caseID), at: 0)
                            runtime.observation.refresh()
                            if cancelled { try await self.perform("cancel", runtime) }
                        } catch {
                            if !Task.isCancelled, self.running?.id == current.id {
                                self.runs[0].state = state
                                self.pendingTests.removeAll()
                                runtime.notice = "Could not start \(next.title). \(error.localizedDescription)"
                                return
                            }
                            throw error
                        }
                    } else {
                        self.runs[0].state = state
                        if self.running == nil {
                            self.pendingTests.removeAll()
                            runtime.notice = "\(label) · \(self.batch.contains { $0.state == "failed" } ? "failed" : state) · See History"
                            if let warning = self.batch.compactMap({ $0.cleanupWarning }).first {
                                runtime.notice = (runtime.notice ?? "") + " · " + warning
                            }
                            return
                        }
                    }
                } catch {
                    if !Task.isCancelled, let self, self.running != nil {
                        self.runs[0].state = "interrupted"
                        self.pendingTests.removeAll()
                        runtime?.notice = error.localizedDescription
                    }
                    return
                }
            }
        }
    }
}
