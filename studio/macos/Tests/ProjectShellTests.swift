import XCTest
import AppKit
@testable import StudioApp

@MainActor
private final class TestCanvas: CanvasSurface {
    let view = NSView()
    var onEvent: ((CanvasEvent) -> Void)?
    var selection: SelectionIntent?
    var commands: [CanvasCommand] = []

    func update(snapshot: MapSnapshot, selection: SelectionIntent) { self.selection = selection }
    func perform(_ command: CanvasCommand) { commands.append(command) }

    func anchor(_ id: String, visible: Bool = true) {
        onEvent?(.anchor(SelectionAnchor(id: id, rect: CGRect(x: 20, y: 20, width: 120, height: 200),
                                        isVisible: visible)))
    }
}

private actor DelayedSource: MapSource {
    let map: OfflineMap
    nonisolated var snapshot: MapSnapshot { map.snapshot }
    private var resume: CheckedContinuation<Void, Never>?
    private var started: CheckedContinuation<Void, Never>?

    init(map: OfflineMap) { self.map = map }

    func inspect(_ request: InspectorRequest) async throws -> InspectorDetails {
        let details = try await map.inspect(request)
        if request.selection == map.selection {
            await withCheckedContinuation { continuation in
                resume = continuation
                started?.resume()
            }
        }
        return details
    }

    func waitForProduct() async {
        if resume == nil { await withCheckedContinuation { started = $0 } }
    }

    func releaseProduct() { resume?.resume() }
}

@MainActor
final class ProjectShellTests: XCTestCase {
    private func project(_ source: any MapSource, canvas: TestCanvas) -> ProjectShell {
        let info = ProjectInfo(name: "Demo", branch: "main")
        return ProjectShell(project: info, source: source, canvas: canvas, actions: MapAction.offline)
    }

    func testTreeThenCanvasDropsOldProductResponseAndAnchor() async throws {
        let source = DelayedSource(map: try OfflineMap.load())
        let canvas = TestCanvas()
        let shell = project(source, canvas: canvas)
        XCTAssertEqual(canvas.selection, shell.snapshot.selection(.none))
        XCTAssertNil(shell.anchor)
        XCTAssertNil(shell.request)
        shell.selectPage("product")
        canvas.anchor("product")
        XCTAssertEqual(canvas.selection, shell.selection)
        let pending = try XCTUnwrap(shell.request)
        let late = Task { await shell.inspect(pending) }
        await source.waitForProduct()
        canvas.onEvent?(.select(shell.snapshot.selection(.surface, ids: ["cart"])))
        XCTAssertNil(shell.anchor)
        XCTAssertNil(shell.details)
        canvas.anchor("cart")
        await shell.inspect(try XCTUnwrap(shell.request))
        canvas.anchor("product")
        await source.releaseProduct()
        await late.value
        XCTAssertEqual(shell.selectedPage?.id, "cart")
        XCTAssertEqual(shell.anchor?.id, "cart")
        XCTAssertEqual(shell.details?.request.selection.ids, ["cart"])
        XCTAssertEqual(shell.details?.incoming.map(\.fromId), ["product"])
        XCTAssertNil(shell.details?.route)
        canvas.anchor("cart", visible: false)
        XCTAssertNil(shell.anchor)
    }

    func testResourceSwitchAndProductDetails() async throws {
        let canvas = TestCanvas()
        let shell = project(try OfflineMap.load(), canvas: canvas)
        canvas.onEvent?(.select(shell.snapshot.selection(.surface, ids: ["product"])))
        await shell.inspect(try XCTUnwrap(shell.request))
        XCTAssertEqual(shell.details?.incoming.map(\.fromId), ["search", "saved"])
        XCTAssertEqual(shell.details?.outgoing.map(\.toId), ["cart"])
        XCTAssertEqual(shell.details?.route, "/product/:id")
        let position = Viewport(center: CGPoint(x: 120, y: 90), zoom: 0.72)
        canvas.onEvent?(.viewport(position, userInitiated: true))
        let context = shell.context
        for resource in Resource.allCases where resource != .map {
            shell.resource = resource
            XCTAssertTrue(shell.availableActions.isEmpty)
            canvas.onEvent?(.select(shell.snapshot.selection(.none)))
            shell.escape()
            XCTAssertEqual(shell.resource, .map)
            XCTAssertEqual(shell.context, context)
            XCTAssertEqual(shell.viewport, position)
        }
        XCTAssertEqual(canvas.commands, [.reveal("product")])
    }

    func testEscapeAndBlankRestoreOnlyAutomaticMovement() throws {
        let canvas = TestCanvas()
        let shell = project(try OfflineMap.load(), canvas: canvas)
        let before = Viewport(center: .zero, zoom: 1)
        let auto = Viewport(center: CGPoint(x: 25, y: 40), zoom: 1)
        let moved = Viewport(center: CGPoint(x: 252, y: 420), zoom: 2)
        canvas.onEvent?(.viewport(before, userInitiated: false))
        shell.selectPage("product")
        canvas.onEvent?(.viewport(auto, userInitiated: false))
        shell.selectPage("cart")
        shell.notice = "Preview"
        shell.interactionActive = true
        shell.escape()
        XCTAssertTrue(shell.interactionActive)
        XCTAssertNil(shell.notice)
        shell.escape()
        XCTAssertFalse(shell.interactionActive)
        XCTAssertEqual(shell.selectedPage?.id, "cart")
        shell.escape()
        XCTAssertEqual(canvas.commands.last, .restore(before))
        XCTAssertNil(shell.request)
        shell.selectPage("product")
        canvas.onEvent?(.viewport(moved, userInitiated: true))
        canvas.onEvent?(.viewport(auto, userInitiated: false))
        shell.canvasResized()
        canvas.onEvent?(.select(shell.snapshot.selection(.none)))
        XCTAssertEqual(canvas.commands.suffix(2), [.reveal("product"), .restore(moved)])
        XCTAssertNil(shell.selectedPage)
    }

    func testDifferentKindsAndLateActionValidation() throws {
        let canvas = TestCanvas()
        let shell = project(try OfflineMap.load(), canvas: canvas)
        let map = shell.snapshot
        let cases: [(SelectionIntent, String)] = [
            (map.selection(.surface, ids: ["product"]), "replay"),
            (map.selection(.transition, ids: ["product-cart"]), "edge"),
            (map.selection(.path, ids: ["search-product", "product-cart"]), "path"),
            (map.selection(.multiple, ids: ["product", "cart"]), "compare")
        ]
        for (intent, action) in cases {
            shell.select(intent)
            XCTAssertNil(shell.anchor)
            XCTAssertEqual(shell.availableActions.first?.id, action)
            if intent.kind == .surface { canvas.anchor("product") }
            shell.dispatch(action, in: shell.context)
            XCTAssertTrue(shell.notice?.hasPrefix("Offline preview") == true)
        }
        shell.select(map.selection(.none))
        let plugin = MapAction.preview("sample", "Sample", "map", for: .none, placement: .more, purpose: "Blank")
        shell.actions.append(plugin)
        XCTAssertEqual(shell.availableActions.map(\.id), ["sample"])
        shell.dispatch("sample", in: shell.context)
        XCTAssertEqual(shell.notice, "Offline preview · Blank")
        shell.selectPage("product")
        let old = shell.context
        shell.selectPage("cart")
        shell.selectPage("product")
        shell.dispatch("replay", in: old)
        XCTAssertNil(shell.notice)
        let current = shell.context
        shell.device = "Another device"
        shell.dispatch("replay", in: current)
        XCTAssertNil(shell.notice)
        XCTAssertEqual(shell.availableActions.last?.availability, .disabled(reason: "Connect a live device first"))
        shell.dispatch("live", in: shell.context)
        XCTAssertNil(shell.notice)
    }

    func testInspectorFollowsSelectionAndAvoidsWindowControls() throws {
        let size = CGSize(width: 1100, height: 760)
        let page = CGRect(x: 360, y: 200, width: 160, height: 300)
        let first = try XCTUnwrap(FloatingInspector.frame(around: page, within: size))
        let moved = try XCTUnwrap(FloatingInspector.frame(around: page.offsetBy(dx: 25, dy: 40), within: size))
        XCTAssertEqual(moved, first.offsetBy(dx: 25, dy: 40))
        for target in [page, CGRect(x: 0, y: 20, width: 120, height: 220),
                       CGRect(x: 940, y: 490, width: 160, height: 300)] {
            let frame = try XCTUnwrap(FloatingInspector.frame(around: target, within: size))
            XCTAssertTrue(CGRect(origin: .zero, size: size).contains(frame))
            XCTAssertFalse(frame.intersects(target))
            XCTAssertGreaterThan(frame.minY, CanvasCamera.toolbarClearance)
            XCTAssertFalse(frame.intersects(CanvasCamera(size: size).miniMap))
        }
        XCTAssertNil(FloatingInspector.frame(around: page.offsetBy(dx: 1100, dy: 0), within: size))
        let narrow = CGSize(width: 540, height: 490)
        let zoomed = try XCTUnwrap(FloatingInspector.frame(around: CGRect(origin: .zero, size: narrow), within: narrow))
        XCTAssertTrue(CGRect(origin: .zero, size: narrow).contains(zoomed))
    }

    func testDispatchRechecksPermissionWithoutChangingContext() throws {
        let shell = project(try OfflineMap.load(), canvas: TestCanvas())
        shell.selectPage("product")
        @MainActor final class Permission { var allowed = true }
        let permission = Permission()
        shell.actions = [MapAction(id: "extension", title: "Example", icon: "map", placement: .nearby,
                                   availability: { _ in permission.allowed ? .enabled : .disabled(reason: "Connect first") },
                                   perform: { _ in "Dispatched" })]
        let context = shell.context
        XCTAssertEqual(shell.availableActions.first?.availability, .enabled)
        permission.allowed = false
        shell.dispatch("extension", in: context)
        XCTAssertNil(shell.notice)
        XCTAssertEqual(shell.availableActions.first?.hint, "Example — Connect first")
        permission.allowed = true
        shell.dispatch("extension", in: context)
        XCTAssertEqual(shell.notice, "Dispatched")
    }

    func testRejectsForeignSelectionAndReplyForPreviousVisitToSamePage() async throws {
        let canvas = TestCanvas()
        let shell = project(try OfflineMap.load(), canvas: canvas)
        shell.selectPage("product")
        let first = try XCTUnwrap(shell.request)
        canvas.onEvent?(.select(SelectionIntent(projectId: "other", revision: shell.snapshot.revision,
                                               kind: .surface, ids: ["cart"])))
        canvas.onEvent?(.select(SelectionIntent(projectId: shell.snapshot.projectId, revision: 0,
                                               kind: .surface, ids: ["cart"])))
        XCTAssertEqual(shell.request, first)
        shell.selectPage("cart")
        shell.selectPage("product")
        await shell.inspect(first)
        XCTAssertNil(shell.details)
        let current = try XCTUnwrap(shell.request)
        XCTAssertNotEqual(first.requestId, current.requestId)
        await shell.inspect(current)
        XCTAssertEqual(shell.details?.request, current)
        shell.escape()
        await shell.inspect(current)
        XCTAssertNil(shell.details)
    }
}
