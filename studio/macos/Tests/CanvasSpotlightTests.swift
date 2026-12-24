import SwiftUI
import XCTest
@testable import StudioApp

@MainActor
final class CanvasSpotlightTests: XCTestCase {
    private func graph() -> CanvasLayout {
        let centers: [(String, CGFloat, CGFloat)] = [
            ("root", 940, 600), ("left", 200, 580), ("left-low", 220, 740),
            ("right", 1460, 610), ("top", 935, 140), ("bottom", 950, 1060),
            ("background", 620, 720), ("far", 5200, 950),
        ]
        let links = [("left", "root"), ("left-low", "root"), ("root", "right"),
                     ("root", "top"), ("root", "bottom"), ("right", "top"),
                     ("bottom", "background"), ("background", "far")]
        let snapshot = MapSnapshot(projectId: "spotlight", revision: 1,
                                   surfaces: centers.map { MapSurface(id: $0.0, title: $0.0) },
                                   transitions: links.map { MapTransition(id: "\($0.0)-\($0.1)", fromId: $0.0, toId: $0.1) })
        return CanvasLayout(snapshot, fixed: Dictionary(uniqueKeysWithValues: centers.map {
            ($0.0, CGRect(x: $0.1 - 55, y: $0.2 - 70, width: 110, height: 140))
        }))
    }

    func testSpotlightCompactsAllFourSidesAndPushesBackgroundBeyondTargetWindow() throws {
        let base = graph()
        let origin = CanvasCamera(size: CGSize(width: 1000, height: 760))
        let spotlight = try XCTUnwrap(CanvasSpotlight(layout: base, root: "root", camera: origin))
        let layout = spotlight.layout
        let root = try XCTUnwrap(layout.nodes["root"]?.frame)
        let left = try XCTUnwrap(layout.nodes["left"]?.frame)
        let lower = try XCTUnwrap(layout.nodes["left-low"]?.frame)
        XCTAssertEqual(root, base.nodes["root"]?.frame)
        XCTAssertEqual(root.minX - left.maxX, 72)
        XCTAssertEqual(lower.minY - left.maxY, 72)
        XCTAssertEqual(layout.nodes["right"]!.frame.minX - root.maxX, 72)
        XCTAssertEqual(root.minY - layout.nodes["top"]!.frame.maxY, 72)
        XCTAssertEqual(layout.nodes["bottom"]!.frame.minY - root.maxY, 72)
        XCTAssertEqual(layout.nodes["far"]?.frame, base.nodes["far"]?.frame)

        let window = origin.bounds.applying(spotlight.camera.transform.inverted())
        let before = try XCTUnwrap(base.nodes["background"]?.frame)
        let after = try XCTUnwrap(layout.nodes["background"]?.frame)
        let cross = (before.midX - window.midX) * (after.midY - window.midY)
            - (before.midY - window.midY) * (after.midX - window.midX)
        XCTAssertEqual(cross, 0, accuracy: 0.001)
        XCTAssertFalse(window.insetBy(dx: -95, dy: -95).intersects(after))
        XCTAssertEqual(layout.hit(CGPoint(x: left.midX, y: left.midY), tolerance: 4).ids, ["left"])
    }

    func testAnimatedGeometryWeightsAndCameraShareProgressAndRetargetFromCurrentFrame() throws {
        let base = graph()
        var camera = CanvasCamera(size: CGSize(width: 1000, height: 760))
        camera.fit(base.bounds)
        let start = CanvasGraphFrame(layout: base, style: .init(), camera: camera)
        let spotlight = try XCTUnwrap(CanvasSpotlight(layout: base, root: "root", camera: camera))
        let target = CanvasGraphFrame(layout: spotlight.layout, style: spotlight.style, camera: spotlight.camera)
        let transition = CanvasGraphTransition(from: start, to: target)
        let middle = transition.frame(elapsed: 0.15)
        XCTAssertEqual(middle.layout.nodes["root"]?.frame, base.nodes["root"]?.frame)
        XCTAssertNotEqual(middle.layout.nodes["left"]?.frame, base.nodes["left"]?.frame)
        XCTAssertNotEqual(middle.layout.nodes["left"]?.frame, target.layout.nodes["left"]?.frame)
        XCTAssertGreaterThan(middle.camera.viewport.zoom, camera.viewport.zoom)
        XCTAssertLessThan(middle.camera.viewport.zoom, target.camera.viewport.zoom)
        let alpha = middle.style.node("background")
        XCTAssertGreaterThan(alpha, 0.55)
        XCTAssertLessThan(alpha, 1)
        XCTAssertEqual(target.style.edge("right-top", normal: 1), 0.9)
        XCTAssertEqual(target.style.edge("bottom-background", normal: 1), 0.3)
        XCTAssertEqual(target.style.edge("background-far", normal: 1), 0.08)
        XCTAssertNotEqual(middle.layout.edges["root-top"]?.points, base.edges["root-top"]?.points)
        XCTAssertNotEqual(middle.layout.edges["root-top"]?.points, target.layout.edges["root-top"]?.points)
        let port = try XCTUnwrap(middle.layout.edges["root-top"]?.points.first)
        let root = try XCTUnwrap(middle.layout.nodes["root"]?.frame)
        XCTAssertEqual(max(abs(port.x - root.midX) / (root.width / 2), abs(port.y - root.midY) / (root.height / 2)),
                       1, accuracy: 0.001)

        let interrupted = CanvasGraphTransition(from: middle, to: start)
        XCTAssertEqual(interrupted.frame(elapsed: 0).layout.nodes["left"]?.frame, middle.layout.nodes["left"]?.frame)
        XCTAssertEqual(interrupted.frame(elapsed: 0).camera.viewport, middle.camera.viewport)
        XCTAssertEqual(interrupted.frame(elapsed: 0.3).layout.edges["root-top"]?.points, base.edges["root-top"]?.points)
        XCTAssertEqual(interrupted.frame(elapsed: 0.3).camera.viewport, camera.viewport)
    }

    func testCrowdedAdjacentSpotlightLanesKeepCardsReadable() throws {
        let original = graph()
        var frames = original.nodes.mapValues(\.frame)
        frames["right"] = CGRect(x: 1405, y: 350, width: 110, height: 520)
        frames["top"] = CGRect(x: 635, y: 70, width: 600, height: 140)
        let layout = CanvasLayout(original.snapshot, fixed: frames)
        let camera = CanvasCamera(size: CGSize(width: 1000, height: 760))
        let spotlight = try XCTUnwrap(CanvasSpotlight(layout: layout, root: "root", camera: camera))
        let members = spotlight.style.members.sorted().compactMap { spotlight.layout.nodes[$0]?.frame }
        for (index, frame) in members.enumerated() {
            for other in members.dropFirst(index + 1) {
                XCTAssertFalse(frame.intersects(other))
            }
        }
        XCTAssertEqual(spotlight.layout.nodes["root"]?.frame, layout.nodes["root"]?.frame)
    }

    func testNativeMapUsesProjectedHitTargetsAndDiscardsRootDragOnExit() async throws {
        let source = try OfflineMap.load()
        let canvas = try MetalCanvas(assets: .offline())
        let shell = ProjectShell(project: ProjectInfo(name: "Spotlight", branch: "main"), source: source, canvas: canvas)
        let host = NSHostingController(rootView: MapWorkspace(shell: shell))
        let window = NSWindow(contentViewController: host)
        window.setContentSize(CGSize(width: 1000, height: 760))
        window.makeKeyAndOrderFront(nil)
        defer { window.orderOut(nil) }

        func settle(_ condition: () -> Bool) async throws {
            for _ in 0..<180 {
                if condition() { return }
                try await Task.sleep(for: .milliseconds(10))
            }
            XCTFail("The Map did not reach its expected presentation")
        }
        func click(_ id: String, drag offset: CGPoint = .zero) throws {
            let frame = try XCTUnwrap(canvas.presentedLayout?.nodes[id]?.frame)
            let point = CGPoint(x: frame.midX, y: frame.midY).applying(canvas.camera.transform)
            let types: [NSEvent.EventType] = offset == .zero ? [.leftMouseDown, .leftMouseUp] : [.leftMouseDown, .leftMouseDragged, .leftMouseUp]
            for type in types {
                let delta = type == .leftMouseDown ? .zero : offset
                let location = canvas.convert(CGPoint(x: point.x + delta.x, y: point.y + delta.y), to: nil)
                let event = try XCTUnwrap(NSEvent.mouseEvent(with: type, location: location, modifierFlags: [], timestamp: 0,
                                                            windowNumber: window.windowNumber, context: nil, eventNumber: 0,
                                                            clickCount: 1, pressure: 1))
                switch type {
                case .leftMouseDown: canvas.mouseDown(with: event)
                case .leftMouseUp: canvas.mouseUp(with: event)
                default: canvas.mouseDragged(with: event)
                }
            }
        }

        try await settle { canvas.scene != nil && shell.viewport != nil }
        let formal = try XCTUnwrap(canvas.scene)
        shell.selectPage("product")
        let ordinary = try XCTUnwrap(shell.viewport)
        shell.setMapViewMode(.emphasize)
        XCTAssertEqual(canvas.camera.viewport, ordinary)
        XCTAssertEqual(canvas.presentedLayout?.nodes["cart"]?.frame, formal.nodes["cart"]?.frame)

        shell.setMapViewMode(.spotlight)
        let product = try XCTUnwrap(CanvasSpotlight(layout: formal, root: "product", camera: canvas.camera))
        try await settle { canvas.camera.viewport == product.camera.viewport }
        XCTAssertEqual(shell.viewport, ordinary)
        XCTAssertEqual(canvas.presentedLayout?.nodes["product"]?.frame, formal.nodes["product"]?.frame)

        try click("cart")
        XCTAssertEqual(shell.selection.ids, ["cart"])
        let cart = try XCTUnwrap(CanvasSpotlight(layout: formal, root: "cart", camera: canvas.camera))
        try await settle { canvas.camera.viewport == cart.camera.viewport }
        try click("cart", drag: CGPoint(x: 32, y: 16))
        let moved = try XCTUnwrap(canvas.presentedLayout?.nodes["cart"]?.frame)
        let original = try XCTUnwrap(formal.nodes["cart"]?.frame)
        XCTAssertNotEqual(moved, original)
        XCTAssertEqual(canvas.scene?.nodes["cart"]?.frame, original)
        let offset = CGPoint(x: moved.minX - original.minX, y: moved.minY - original.minY)
        let dragged = try XCTUnwrap(CanvasSpotlight(layout: formal, root: "cart", camera: canvas.camera, rootOffset: offset))
        shell.fitMap()
        try await settle { canvas.camera.viewport == dragged.camera.viewport }
        XCTAssertEqual(canvas.presentedLayout?.nodes["cart"]?.frame, moved)

        shell.setMapViewMode(.normal)
        var full = canvas.camera
        full.fitGraph(formal.bounds, padding: CanvasSpotlight.fullMapPadding)
        try await settle { canvas.camera.viewport == full.viewport && shell.viewport == full.viewport }
        XCTAssertEqual(canvas.presentedLayout?.nodes["cart"]?.frame, formal.nodes["cart"]?.frame)
        XCTAssertEqual(shell.selection.ids, ["cart"])
    }
}
