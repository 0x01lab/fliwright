import AppKit
import XCTest
@testable import StudioApp

@MainActor
final class CanvasTests: XCTestCase {
    func testLayeredLayoutForkJoinCycleAndBypass() throws {
        let ids = ["root", "left", "right", "join", "end", "alone"]
        let pages = ids.map { MapSurface(id: $0, title: $0) }
        let links = [("root", "left"), ("root", "right"), ("left", "join"), ("right", "join"),
                     ("join", "end"), ("root", "end"), ("end", "left"), ("right", "right")]
        let edges = links.map { MapTransition(id: $0 + "-" + $1, fromId: $0, toId: $1) }
        let graph = MapSnapshot(projectId: "graph", revision: 1, surfaces: pages, transitions: edges)
        let scene = CanvasLayout(graph)
        let frames = scene.nodes.mapValues(\.frame)
        XCTAssertEqual(frames, CanvasLayout(graph).nodes.mapValues(\.frame))
        XCTAssertEqual(frames.count, ids.count)
        XCTAssertEqual(scene.edges.count, links.count)
        let left = try XCTUnwrap(frames["left"])
        let right = try XCTUnwrap(frames["right"])
        XCTAssertEqual(left.midX, right.midX)
        XCTAssertLessThan(try XCTUnwrap(frames["root"]).maxX, left.minX)
        XCTAssertGreaterThan(try XCTUnwrap(frames["join"]).minX, right.maxX)
        XCTAssertEqual(try XCTUnwrap(frames["join"]).midY, (left.midY + right.midY) / 2)
        for node in scene.nodes.values {
            for other in scene.nodes.values where other.page.id != node.page.id {
                XCTAssertFalse(node.bounds.intersects(other.bounds))
            }
            for edge in scene.edges.values {
                for (a, b) in zip(edge.points, edge.points.dropFirst()) {
                    let segment = CGRect(origin: a, size: .zero).union(CGRect(origin: b, size: .zero))
                        .insetBy(dx: -0.5, dy: -0.5)
                    XCTAssertFalse(segment.intersects(node.bounds.insetBy(dx: 1, dy: 1)),
                                   "\(edge.transition.id) crosses \(node.page.id)")
                }
            }
        }
        var renamed = pages
        renamed[0] = MapSurface(id: "root", title: "Renamed", thumbnailRef: "new")
        let metadata = CanvasLayout(MapSnapshot(projectId: "graph", revision: 2, surfaces: renamed,
                                                transitions: edges), previous: scene)
        XCTAssertEqual(metadata.identity, scene.identity)
        XCTAssertEqual(metadata.nodes["root"]?.page, renamed[0])
        let added = MapSurface(id: "next", title: "Next")
        let newEdge = MapTransition(id: "end-next", fromId: "end", toId: "next")
        let next = CanvasLayout(MapSnapshot(projectId: "graph", revision: 2, surfaces: [added] + pages,
                                            transitions: edges + [newEdge]), previous: scene)
        for id in ids { XCTAssertEqual(next.nodes[id]?.frame, frames[id]) }
        XCTAssertGreaterThan(try XCTUnwrap(next.nodes["next"]).frame.minX, try XCTUnwrap(frames["end"]).maxX)
    }

    func testAutomaticLayoutWrapsAndHitUsesPaintOrder() throws {
        let pages = (0..<100).map { MapSurface(id: "p\($0)", title: "Page \($0)") }
        let edges = (1..<pages.count).map { MapTransition(id: "e\($0)", fromId: pages[$0-1].id, toId: pages[$0].id) }
        let graph = MapSnapshot(projectId: "wrap", revision: 1, surfaces: pages, transitions: edges)
        let scene = CanvasLayout(graph)
        let prefix = CanvasLayout(MapSnapshot(projectId: "wrap", revision: 0, surfaces: Array(pages.prefix(20)),
                                              transitions: Array(edges.prefix(19))))
        let extended = CanvasLayout(graph, previous: prefix)
        XCTAssertEqual(extended.nodes["p10"]?.frame, prefix.nodes["p10"]?.frame)
        XCTAssertLessThan(extended.bounds.width, 12000)
        XCTAssertLessThan(scene.bounds.width, 12000)
        XCTAssertGreaterThan(scene.bounds.height, 1600)
        for node in scene.nodes.values {
            let point = CGPoint(x: node.frame.midX, y: node.frame.midY)
            XCTAssertEqual(scene.hit(point, tolerance: 6).ids, [node.page.id])
        }
        let shared = CGRect(origin: .zero, size: CanvasAutoLayout.size)
        let pair = MapSnapshot(projectId: "hit", revision: 1, surfaces: Array(pages.prefix(2)), transitions: [])
        let overlap = CanvasLayout(pair, fixed: ["p0": shared, "p1": shared])
        XCTAssertEqual(overlap.hit(CGPoint(x: 100, y: 120), tolerance: 6).ids, ["p1"])
    }

    func testNativeMenuUsesHitPreservesSelectionAndRejectsStaleActions() async throws {
        let canvas = try MetalCanvas(assets: .offline())
        let shell = ProjectShell(project: ProjectInfo(name: "Demo", branch: "main", group: { _ in "Map" }),
                                 source: try OfflineMap.load(), canvas: canvas, actions: MapAction.offline)
        let window = NSWindow(contentRect: CGRect(x: 0, y: 0, width: 1358, height: 946),
                              styleMask: [.borderless], backing: .buffered, defer: false)
        window.contentView = canvas
        window.layoutIfNeeded()
        for _ in 0..<100 where canvas.scene == nil { try await Task.sleep(for: .milliseconds(10)) }
        let scene = try XCTUnwrap(canvas.scene)
        shell.fitMap()
        func event(_ type: NSEvent.EventType, _ id: String, flags: NSEvent.ModifierFlags = []) throws -> NSEvent {
            let rect = try XCTUnwrap(scene.nodes[id]).frame.applying(canvas.camera.transform)
            let p = canvas.convert(CGPoint(x: rect.midX, y: rect.midY), to: nil)
            return try XCTUnwrap(NSEvent.mouseEvent(with: type, location: p, modifierFlags: flags, timestamp: 1,
                windowNumber: window.windowNumber, context: nil, eventNumber: 1, clickCount: 1, pressure: 1))
        }
        func menu(_ id: String) throws -> NSMenu {
            try XCTUnwrap(canvas.menu(for: event(.rightMouseDown, id)))
        }
        func index(_ menu: NSMenu, _ id: String) throws -> Int {
            try XCTUnwrap(menu.items.firstIndex { $0.identifier?.rawValue == id })
        }
        let product = try menu("product")
        XCTAssertEqual(shell.selectedPage?.id, "product")
        XCTAssertEqual(shell.anchor?.id, "product")
        XCTAssertFalse(product.items[try index(product, "live")].isEnabled)
        product.performActionForItem(at: try index(product, "replay"))
        XCTAssertTrue(shell.notice?.contains("Offline preview") == true)
        canvas.mouseDown(with: try event(.leftMouseDown, "cart", flags: .command))
        canvas.mouseUp(with: try event(.leftMouseUp, "cart", flags: .command))
        XCTAssertEqual(shell.selection.kind, .multiple)
        let multi = try menu("product")
        XCTAssertEqual(shell.selection.ids, ["product", "cart"])
        XCTAssertNotNil(try index(multi, "compare"))
        let single = try menu("search")
        XCTAssertEqual(shell.selectedPage?.id, "search")
        product.performActionForItem(at: try index(product, "replay"))
        XCTAssertNil(shell.notice)
        let original = canvas.camera.viewport
        single.performActionForItem(at: try index(single, "focus"))
        XCTAssertGreaterThan(canvas.camera.viewport.zoom, original.zoom)
        single.performActionForItem(at: try index(single, "fit"))
        XCTAssertEqual(canvas.camera.viewport, original)
    }

    func testOfflineRoutesRetinaAndPath() throws {
        let snapshot = try OfflineMap.load().snapshot
        let assets = try CanvasAssets.offline()
        let layout = CanvasLayout(snapshot, fixed: assets.frames)
        var camera = CanvasCamera(size: CGSize(width: 1358, height: 946))
        camera.fit(layout.bounds)
        XCTAssertEqual(camera.viewport.zoom, 0.72, accuracy: 0.0001)
        for node in layout.nodes.values {
            let texture = try XCTUnwrap(assets.resolve(try XCTUnwrap(node.page.thumbnailRef)))
            let pixel = CGPoint(x: texture.image.width / 2, y: texture.image.height / 2)
            let world = CGAffineTransform(translationX: node.frame.minX, y: node.frame.minY)
                .scaledBy(x: node.frame.width / CGFloat(texture.image.width), y: node.frame.height / CGFloat(texture.image.height))
            let backing = world.concatenating(camera.transform).scaledForRetina
            let restored = pixel.applying(backing).applying(backing.inverted())
            XCTAssertEqual(restored.x, pixel.x, accuracy: 0.0001)
            XCTAssertEqual(restored.y, pixel.y, accuracy: 0.0001)
            XCTAssertEqual(layout.hit(pixel.applying(world), tolerance: 6).ids, [node.page.id])
        }
        for edge in layout.edges.values {
            for (start, end) in zip(edge.points, edge.points.dropFirst()) {
                let line = CGRect(x: start.x, y: start.y, width: end.x - start.x, height: end.y - start.y)
                    .standardized.insetBy(dx: -0.5, dy: -0.5)
                for node in layout.nodes.values {
                    XCTAssertFalse(line.intersects(node.title))
                    XCTAssertFalse(line.intersects(node.frame.insetBy(dx: 1, dy: 1)))
                }
            }
        }
        let corner = try XCTUnwrap(layout.edges["search-product"]?.points[1])
        let offset = 14 * (1 - sqrt(0.5))
        let initial = CGPoint(x: corner.x - offset, y: corner.y + offset)
        let transition = layout.hit(initial, tolerance: 1)
        XCTAssertEqual(layout.hit(corner, tolerance: 1).kind, .none)
        let magnified = CGPoint(x: corner.x - offset / 4, y: corner.y + offset / 4)
        XCTAssertEqual(layout.hit(magnified, tolerance: 0.1, zoom: 4).ids, ["search-product"])
        XCTAssertEqual(transition.ids, ["search-product"])
        let cart = try XCTUnwrap(layout.nodes["cart"])
        let path = layout.hit(CGPoint(x: cart.frame.minX - 25, y: cart.frame.midY), tolerance: 6, extending: transition)
        XCTAssertEqual(path, snapshot.selection(.path, ids: ["search-product", "product-cart"]))
        XCTAssertTrue(path.isValid(in: snapshot))
        let pointer = CGPoint(x: 854, y: 378)
        let before = camera.world(pointer)
        camera.zoom(by: 1.87, at: pointer)
        camera.pan(CGPoint(x: 56, y: -32))
        let moved = before.applying(camera.transform)
        XCTAssertEqual(moved.x, pointer.x + 56, accuracy: 0.001)
        XCTAssertEqual(moved.y, pointer.y - 32, accuracy: 0.001)
        let region = try XCTUnwrap(layout.nodes["product"]).frame.union(cart.frame).applying(camera.transform)
        XCTAssertEqual(layout.box(region.applying(camera.transform.inverted())).ids, ["cart", "product"])
    }

    func testMissingImageLongTitleAndRepeatedVisit() throws {
        let empty = MapSnapshot(projectId: "empty", revision: 1, surfaces: [], transitions: [])
        XCTAssertTrue(CanvasLayout(empty).nodes.isEmpty)
        let pages = [MapSurface(id: "missing", title: String(repeating: "Long title ", count: 20), thumbnailRef: "missing"),
                     MapSurface(id: "other", title: "Other")]
        let graph = MapSnapshot(projectId: "test", revision: 1, surfaces: pages,
                                transitions: [MapTransition(id: "visit", fromId: "missing", toId: "other"),
                                              MapTransition(id: "return", fromId: "other", toId: "missing")])
        XCTAssertTrue(graph.selection(.path, ids: ["visit", "return", "visit"]).isValid(in: graph))
        let scene = CanvasLayout(graph)
        XCTAssertEqual(scene.nodes.count, 2)
        XCTAssertEqual(scene.hit(CGPoint(x: 100, y: 100), tolerance: 4).ids, ["missing"])
        let changed = MapSnapshot(projectId: graph.projectId, revision: 2,
                                  surfaces: [MapSurface(id: "new", title: "New")] + pages, transitions: graph.transitions)
        let next = CanvasLayout(changed, previous: scene)
        XCTAssertEqual(next.nodes["other"]?.frame, scene.nodes["other"]?.frame)
        XCTAssertNotEqual(next.nodes["new"]?.frame, scene.nodes["missing"]?.frame)
    }

    func testShellWithMetalAndRealWindowEvents() async throws {
        let canvas = try MetalCanvas(assets: .offline())
        let shell = ProjectShell(project: ProjectInfo(name: "Demo", branch: "main", group: { _ in "Example" }),
                                 source: try OfflineMap.load(), canvas: canvas, actions: MapAction.offline)
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1358, height: 946),
                              styleMask: [.borderless], backing: .buffered, defer: false)
        window.contentView = canvas
        window.layoutIfNeeded()
        for _ in 0..<100 where canvas.scene == nil { try await Task.sleep(for: .milliseconds(10)) }
        let layout = try XCTUnwrap(canvas.scene)
        shell.fitMap()
        let before = try XCTUnwrap(shell.viewport)
        func send(_ type: NSEvent.EventType, _ point: CGPoint, shift: Bool = false) throws {
            let event = try XCTUnwrap(NSEvent.mouseEvent(with: type, location: canvas.convert(point, to: nil),
                modifierFlags: shift ? [.shift] : [], timestamp: 1, windowNumber: window.windowNumber,
                context: nil, eventNumber: 1, clickCount: 1, pressure: 1))
            switch type {
            case .leftMouseDown: canvas.mouseDown(with: event)
            case .leftMouseDragged: canvas.mouseDragged(with: event)
            default: canvas.mouseUp(with: event)
            }
        }
        func click(_ point: CGPoint, shift: Bool = false) throws {
            try send(.leftMouseDown, point, shift: shift)
            try send(.leftMouseUp, point, shift: shift)
        }
        for id in ["search", "product", "cart", "product"] {
            let target = try XCTUnwrap(layout.nodes[id]).frame.applying(canvas.camera.transform)
            try click(CGPoint(x: target.midX, y: target.midY))
            XCTAssertEqual(shell.anchor?.id, id)
            await shell.inspect(try XCTUnwrap(shell.request))
        }
        XCTAssertEqual(shell.details?.incoming.count, 2)
        XCTAssertEqual(shell.details?.outgoing.count, 1)
        shell.selectPage("delivery")
        window.setContentSize(CGSize(width: 480, height: 570))
        window.layoutIfNeeded()
        shell.canvasResized()
        let anchor = try XCTUnwrap(shell.anchor)
        XCTAssertTrue(canvas.bounds.contains(anchor.rect))
        XCTAssertNotNil(SelectionTools.position(around: anchor.rect, toolbar: CGSize(width: 144, height: 36), within: canvas.bounds.size))
        XCTAssertNotEqual(shell.viewport, before)
        shell.escape()
        XCTAssertEqual(shell.viewport, before)
        XCTAssertNil(shell.anchor)
        XCTAssertTrue(window.firstResponder === canvas)
        window.setContentSize(CGSize(width: 1358, height: 946))
        window.layoutIfNeeded()
        shell.selectPage("product")
        let mini = canvas.camera.miniMap
        try send(.leftMouseDown, CGPoint(x: mini.midX, y: mini.midY))
        try send(.leftMouseDragged, CGPoint(x: mini.midX + 20, y: mini.midY))
        try send(.leftMouseUp, CGPoint(x: mini.midX + 20, y: mini.midY))
        XCTAssertEqual(shell.selectedPage?.id, "product")
        XCTAssertNotEqual(before, shell.viewport)
        let wheel = try XCTUnwrap(CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2,
                                         wheel1: 42, wheel2: 16, wheel3: 0))
        let event = try XCTUnwrap(NSEvent(cgEvent: wheel))
        XCTAssertTrue(event.hasPreciseScrollingDeltas)
        let center = canvas.camera.viewport.center
        canvas.scrollWheel(with: event)
        XCTAssertNotEqual(center.x, canvas.camera.viewport.center.x)
        XCTAssertNotEqual(center.y, canvas.camera.viewport.center.y)
        XCTAssertEqual(shell.selectedPage?.id, "product")
        canvas.perform(.zoomBy(1.25))
        let moved = shell.viewport
        shell.resource = .tests
        shell.resource = .map
        try click(CGPoint(x: 10, y: 10))
        XCTAssertEqual(shell.selection.kind, .none)
        XCTAssertEqual(shell.viewport, moved)
        shell.fitMap()
        let start = try XCTUnwrap(layout.edges["search-product"]).points[1].applying(canvas.camera.transform)
        try click(start)
        XCTAssertEqual(shell.selection.kind, .transition)
        let end = try XCTUnwrap(layout.edges["product-cart"]).points.last!.applying(canvas.camera.transform)
        try click(CGPoint(x: end.x - 12, y: end.y), shift: true)
        XCTAssertEqual(shell.selection.kind, .path)
        XCTAssertNil(shell.anchor)
        canvas.perform(.restore(Viewport(center: CGPoint(x: -1900, y: 0), zoom: 1)))
        shell.locateTransition("product-cart")
        XCTAssertEqual(shell.selection.kind, .path)
        XCTAssertTrue(canvas.bounds.contains(try XCTUnwrap(layout.nodes["cart"]).bounds.applying(canvas.camera.transform)))
        shell.selectPage("cart")
        XCTAssertEqual(shell.anchor?.id, "cart")
        shell.escape()
        let product = try XCTUnwrap(layout.nodes["product"]).frame.applying(canvas.camera.transform)
        try send(.leftMouseDown, CGPoint(x: product.minX - 10, y: product.midY), shift: true)
        try send(.leftMouseDragged, CGPoint(x: end.x + 35, y: end.y + 10))
        try send(.leftMouseUp, end)
        XCTAssertEqual(shell.selection.ids, ["cart", "product"])
    }
}

private extension CGAffineTransform {
    var scaledForRetina: CGAffineTransform { concatenating(CGAffineTransform(scaleX: 2, y: 2)) }
}
