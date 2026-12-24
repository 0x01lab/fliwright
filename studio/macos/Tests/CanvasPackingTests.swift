import XCTest
@testable import StudioApp

final class CanvasPackingTests: XCTestCase {
    func testWideCaptureOnlyWidensItsOwnLayer() throws {
        let pages = (0..<4).map { i in
            MapSurface(id: String(i), title: "Page", capture: i == 2
                ? MapCapture(pixelWidth: 840, pixelHeight: 400) : MapCapture(pixelWidth: 400, pixelHeight: 840))
        }
        let edges = (1..<4).map { MapTransition(id: "e\($0)", fromId: String($0 - 1), toId: String($0)) }
        let scene = CanvasLayout(MapSnapshot(projectId: "mixed", revision: 1, surfaces: pages, transitions: edges))
        let frames = try pages.map { try XCTUnwrap(scene.nodes[$0.id]).frame }
        for (a, b) in zip(frames, frames.dropFirst()) {
            XCTAssertEqual(b.minX - a.maxX, CanvasAutoLayout.columnGap, accuracy: 0.001)
            XCTAssertEqual(a.midY, b.midY)
        }
    }

    func testTabsAndBranchesPackIndependentlyAtEachDepth() throws {
        var pages = [0, 1, 2].map { MapSurface(id: "tab\($0)", title: "Tab", navigation: .init(role: .tab, index: $0, parent: nil)) }
        for i in 0..<6 {
            pages.append(MapSurface(id: "item\(i)", title: "Item", capture: i == 2 ? .init(pixelWidth: 840, pixelHeight: 400) : nil,
                                    navigation: .init(role: .child, index: 1, parent: "tab1")))
        }
        let scene = CanvasLayout(MapSnapshot(projectId: "tabs", revision: 1, surfaces: pages, transitions: []))
        let frames = try pages.map { try XCTUnwrap(scene.nodes[$0.id]).frame }
        for layer in [frames.prefix(3), frames.dropFirst(3)] {
            for (a, b) in zip(layer, layer.dropFirst()) {
                XCTAssertEqual(a.midX, b.midX)
                XCTAssertTrue((24...48).contains(b.minY - a.maxY), "gap \(b.minY - a.maxY)")
            }
        }
        XCTAssertLessThan(frames[0].maxX, frames[3].minX)
    }

    func testCrossLayerCurveUsesLocalGapsInStaggeredColumns() throws {
        let fixed = ["a": CGRect(x: 0, y: 0, width: 220, height: 420),
                     "b": CGRect(x: 300, y: -240, width: 220, height: 420),
                     "c": CGRect(x: 600, y: 130, width: 220, height: 420),
                     "d": CGRect(x: 900, y: 0, width: 220, height: 420)]
        let pages = fixed.keys.sorted().map { MapSurface(id: $0, title: $0) }
        let edges = [MapTransition(id: "forward", fromId: "a", toId: "d", isReturn: false),
                     MapTransition(id: "reverse", fromId: "d", toId: "a", isReturn: false)]
        let scene = CanvasLayout(MapSnapshot(projectId: "bypass", revision: 1, surfaces: pages, transitions: edges), fixed: fixed)
        for edge in edges {
            let points = try XCTUnwrap(scene.edges[edge.id]).points
            XCTAssertTrue(points.allSatisfy { (0...420).contains($0.y) }, "Should use the gap below b and above c")
            for (p, q) in zip(points, points.dropFirst()) {
                let box = CGRect(origin: p, size: .zero).union(CGRect(origin: q, size: .zero))
                for id in ["b", "c"] { XCTAssertFalse(box.intersects(try XCTUnwrap(fixed[id]).insetBy(dx: -8, dy: -8))) }
            }
        }
    }

    func testAdjacentCurveBendsAcrossTheGapAndIsSelectable() throws {
        let pages = ["a", "b"].map { MapSurface(id: $0, title: $0) }
        let edges = [MapTransition(id: "ab", fromId: "a", toId: "b")]
        let scene = CanvasLayout(MapSnapshot(projectId: "curve", revision: 1, surfaces: pages, transitions: edges),
                                 fixed: ["a": CGRect(x: 0, y: 0, width: 220, height: 420),
                                         "b": CGRect(x: 300, y: 320, width: 220, height: 420)])
        let points = try XCTUnwrap(scene.edges["ab"]).points
        XCTAssertGreaterThan(points.count, 6)
        XCTAssertTrue(zip(points, points.dropFirst()).allSatisfy { $0.x < $1.x })
        for p in points.dropFirst().dropLast() { XCTAssertEqual(scene.hit(p, tolerance: 1).ids, ["ab"]) }
    }

    func testOverlappingBendsSeparateInsideTheGutter() throws {
        let size = CanvasAutoLayout.size
        let right = size.width + 120
        let fixed = ["a": CGRect(origin: .zero, size: size),
                     "b": CGRect(origin: CGPoint(x: 0, y: 456), size: size),
                     "c": CGRect(origin: CGPoint(x: right, y: 4000), size: size),
                     "d": CGRect(origin: CGPoint(x: right, y: 4456), size: size),
                     "e": CGRect(origin: CGPoint(x: 0, y: 5100), size: size),
                     "f": CGRect(origin: CGPoint(x: right, y: 5600), size: size)]
        let pages = fixed.keys.sorted().map { MapSurface(id: $0, title: $0) }
        let links = [("a", "c"), ("b", "d"), ("e", "f")].map {
            MapTransition(id: $0 + $1, fromId: $0, toId: $1)
        }
        func layout(_ transitions: [MapTransition]) -> CanvasLayout {
            CanvasLayout(MapSnapshot(projectId: "gutter", revision: 1, surfaces: pages, transitions: transitions), fixed: fixed)
        }
        let scene = layout(links)
        let reordered = layout(links.reversed())
        func point(on id: String, at y: CGFloat) throws -> CGPoint {
            let points = try XCTUnwrap(scene.edges[id]).points
            XCTAssertEqual(points, reordered.edges[id]?.points)
            let (a, b) = try XCTUnwrap(zip(points, points.dropFirst()).first { $0.y <= y && y < $1.y })
            return CGPoint(x: a.x + (b.x - a.x) * (y - a.y) / (b.y - a.y), y: y)
        }
        let a = try point(on: "ac", at: 2438)
        let b = try point(on: "bd", at: 2438)
        XCTAssertGreaterThan(a.x - b.x, 12)
        XCTAssertEqual(scene.hit(a, tolerance: 1).ids, ["ac"])
        XCTAssertEqual(scene.hit(b, tolerance: 1).ids, ["bd"])
        XCTAssertEqual(scene.edges["ef"]?.points, layout([links[2]]).edges["ef"]?.points)
    }
}
