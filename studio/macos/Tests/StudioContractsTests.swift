import XCTest
@testable import StudioApp

final class StudioContractsTests: XCTestCase {
    func testOfflineGraphAndViewport() throws {
        let map = try OfflineMap.load()
        XCTAssertEqual(map.snapshot.surfaces.map(\.id),
                       ["filters", "home", "search", "saved", "product", "cart", "payment", "delivery"])
        XCTAssertEqual(map.snapshot.transitions.count, 8)
        XCTAssertEqual(map.viewport, Viewport(center: .zero, zoom: 1))
        XCTAssertFalse(Viewport(center: .zero, zoom: 0).isValid)
        let encoded = try JSONEncoder().encode(map.snapshot)
        XCTAssertEqual(try JSONDecoder().decode(MapSnapshot.self, from: encoded), map.snapshot)
    }

    func testRejectsDanglingEdgesAndDuplicateIDsButAcceptsEmptyProject() throws {
        let map = try OfflineMap.load().snapshot
        let empty = MapSnapshot(projectId: "empty", revision: 0, surfaces: [], transitions: [])
        XCTAssertNoThrow(try empty.validate())
        let broken = MapSnapshot(projectId: "demo", revision: 1, surfaces: [], transitions: map.transitions)
        XCTAssertThrowsError(try broken.validate())
        let duplicate = MapSnapshot(projectId: "demo", revision: 1, surfaces: map.surfaces + map.surfaces,
                                    transitions: map.transitions)
        XCTAssertThrowsError(try duplicate.validate())
    }

    func testSelectionKindsAndOrderedPath() throws {
        let map = try OfflineMap.load().snapshot
        XCTAssertTrue(map.selection(.none).isValid(in: map))
        XCTAssertFalse(map.selection(.none, ids: ["product"]).isValid(in: map))
        XCTAssertTrue(map.selection(.transition, ids: ["product-cart"]).isValid(in: map))
        XCTAssertTrue(map.selection(.multiple, ids: ["product", "cart"]).isValid(in: map))
        XCTAssertFalse(map.selection(.multiple, ids: ["cart", "cart"]).isValid(in: map))
        XCTAssertTrue(map.selection(.path, ids: ["search-product", "product-cart"]).isValid(in: map))
        XCTAssertFalse(map.selection(.path, ids: ["product-cart", "search-product"]).isValid(in: map))
    }

    func testProductAndStaleReplies() async throws {
        let map = try OfflineMap.load()
        let request = InspectorRequest(selection: map.selection, requestId: "one")
        let details = try await map.inspect(request)
        XCTAssertEqual(details.request, request)
        XCTAssertEqual(details.request.selection.ids, ["product"])
        XCTAssertEqual(details.route, "/product/:id")
        XCTAssertEqual(details.state, "In stock")
        XCTAssertEqual(details.scenario, "Returning user")
        XCTAssertEqual(details.incoming.map(\.fromId), ["search", "saved"])
        XCTAssertEqual(details.outgoing.map(\.toId), ["cart"])
        XCTAssertNotEqual(details.request, InspectorRequest(selection: map.selection, requestId: "two"))
        let cart = map.snapshot.selection(.surface, ids: ["cart"])
        XCTAssertNotEqual(details.request, InspectorRequest(selection: cart, requestId: "one"))
        for selection in [SelectionIntent(projectId: "other", revision: 1, kind: .surface, ids: ["product"]),
                          SelectionIntent(projectId: "demo", revision: 2, kind: .surface, ids: ["product"]),
                          map.snapshot.selection(.none)] {
            do {
                _ = try await map.inspect(InspectorRequest(selection: selection, requestId: "one"))
                XCTFail("Unexpected selection accepted")
            } catch MapError.invalidSelection {}
        }
    }

    func testSharedWireMessages() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "ipc-v1", withExtension: "jsonl"))
        let lines = try Data(contentsOf: url).split(separator: 10)
        XCTAssertEqual(lines.count, 3)
        guard lines.count == 3 else { return }
        let decoder = JSONDecoder()
        let request = try decoder.decode(HostProtocol.Request<HostProtocol.Hello>.self, from: lines[0])
        let response = try decoder.decode(HostProtocol.Response<HostProtocol.Welcome>.self, from: lines[1])
        let event = try decoder.decode(HostProtocol.Request<HostProtocol.TaskEvent>.self, from: lines[2])
        XCTAssertEqual([request.jsonrpc, response.jsonrpc, event.jsonrpc], ["2.0", "2.0", "2.0"])
        XCTAssertEqual(request.method, "host.hello")
        XCTAssertEqual(request.id, response.id)
        XCTAssertEqual(request.params.protocolVersion, HostProtocol.version)
        XCTAssertEqual(response.result.protocolVersion, HostProtocol.version)
        XCTAssertEqual(response.result.instanceId, "host-01")
        XCTAssertNil(event.id)
        XCTAssertEqual(event.method, "task.event")
        XCTAssertEqual(event.params.projectId, try OfflineMap.load().snapshot.projectId)
        XCTAssertEqual(event.params.seq, 7)
        XCTAssertEqual(event.params.state, .running)
        XCTAssertEqual(event.params.artifactRef, "obs-07")
    }
}
