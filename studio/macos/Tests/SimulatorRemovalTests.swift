import XCTest
@testable import StudioApp

@MainActor final class SimulatorRemovalTests: XCTestCase {
    func testStudioDeletesOnlyReviewedIDsThroughServerAndRefreshesInventory() async throws {
        let root = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false)
        let tools = try ServerConnection.tools()
        let env = ["FLIWRIGHT_SERVER_DIR": root.appending(path: "server").path, "HOME": root.path, "PATH": root.path]
        let connection = ServerConnection()
        defer {
            connection.close()
            let stop = Process()
            stop.executableURL = tools.node
            stop.arguments = [tools.main.path, "server", "stop", "--json"]
            stop.environment = env
            try? stop.run()
            stop.waitUntilExit()
            try? FileManager.default.removeItem(at: root)
        }
        let first = "00000000-0000-0000-0000-000000000001"
        let second = "00000000-0000-0000-0000-000000000002"
        let log = root.appending(path: "calls")
        func tool(_ name: String, _ command: String) throws {
            let file = root.appending(path: name)
            try ("#!/bin/sh\n" + command).write(to: file, atomically: true, encoding: .utf8)
            try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: file.path)
        }
        try tool("adb", "echo 'List of devices attached'")
        try tool("emulator", "exit 0")
        try tool("xcrun", """
        if [ "$2" = delete ]; then echo "$@" >> "\(log.path)"; exit 0; fi
        if [ "$2" = shutdown ]; then echo "$@" >> "\(log.path)"; exit 0; fi
        if [ "$2" = boot ]; then echo "$@" >> "\(log.path)"; exit 0; fi
        state=Shutdown
        if /usr/bin/grep -qs boot "\(log.path)"; then state=Booted; fi
        if /usr/bin/grep -qs shutdown "\(log.path)"; then state=Shutdown; fi
        extra=',{"udid":"\(second)","name":"Startup","state":"Shutdown"}'
        if [ -f "\(log.path)" ]; then extra=''; fi
        echo '{"devices":{"com.apple.CoreSimulator.SimRuntime.iOS-26-5":[{"udid":"\(first)","name":"Startup","state":"'"$state"'"}'"$extra"']}}'
        """)
        try await connection.start(environment: env, simulatorsOnly: true)
        XCTAssertTrue(connection.supportsSimulatorDeletion)
        let before = try await connection.listSimulators(refresh: true)
        let selected = try XCTUnwrap(before.devices.first { $0.id == second })
        XCTAssertNotNil(selected.removal)
        let result = try await connection.deleteSimulators([selected])
        XCTAssertEqual(result.results.map(\.removed), [true])
        XCTAssertEqual(try String(contentsOf: log, encoding: .utf8), "simctl delete \(second)\n")
        let after = try await connection.listSimulators(refresh: false)
        XCTAssertEqual(after.devices.map(\.id), [first])
        let retry = try await connection.deleteSimulators([selected])
        XCTAssertEqual(retry.results.first?.reason, "SIMULATOR_CHANGED")
        XCTAssertEqual(try String(contentsOf: log, encoding: .utf8), "simctl delete \(second)\n")
        let stopped = try XCTUnwrap(after.devices.first)
        XCTAssertEqual(stopped.canBoot, true)
        var launches: [[String]] = []
        try await SimulatorManager.boot(stopped, using: connection) { app, arguments in
            XCTAssertEqual(app.lastPathComponent, "Simulator.app")
            XCTAssertTrue(try String(contentsOf: log, encoding: .utf8).hasSuffix("simctl boot \(first)\n"))
            launches.append(arguments)
        }
        XCTAssertEqual(launches, [["-CurrentDeviceUDID", first]])
        let running = try await connection.listSimulators(refresh: false)
        XCTAssertEqual(running.devices.first?.state, "online")
        XCTAssertEqual(running.devices.first?.canBoot, false)
        XCTAssertEqual(try String(contentsOf: log, encoding: .utf8), "simctl delete \(second)\nsimctl boot \(first)\n")
        let online = try XCTUnwrap(running.devices.first)
        XCTAssertEqual(online.canShutdown, true)
        try await connection.shutdownSimulator(online)
        let off = try await connection.listSimulators(refresh: false)
        XCTAssertEqual(off.devices.first?.canBoot, true)
        XCTAssertEqual(off.devices.first?.canShutdown, false)
        XCTAssertEqual(try String(contentsOf: log, encoding: .utf8), "simctl delete \(second)\nsimctl boot \(first)\nsimctl shutdown \(first)\n")
    }
}
