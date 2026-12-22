import AppKit
import XCTest
@testable import StudioApp

@MainActor
final class CanvasTests: XCTestCase {
    func testPageLabelsDoNotExpandHitAreaOrRowSpacing() throws {
        let pages = [MapSurface(id: "/markets", title: "Markets"), MapSurface(id: "/trade", title: "Trade")]
        let graph = MapSnapshot(projectId: "canvas", revision: 1, surfaces: pages, transitions: [])
        let scene = CanvasLayout(graph)
        let node = try XCTUnwrap(scene.nodes["/markets"])
        XCTAssertEqual(node.bounds, node.frame)
        let below = CGPoint(x: node.frame.midX, y: node.frame.maxY + 15)
        XCTAssertEqual(scene.hit(below, tolerance: 4).kind, .none)
        XCTAssertEqual(scene.box(CGRect(origin: below, size: CGSize(width: 10, height: 10))).kind, .none)
        XCTAssertLessThan(scene.rowSpacing - node.frame.height, 100)
        XCTAssertLessThan(scene.columnSpacing - node.frame.width, 140)
    }

    func testCaptureAspectChangesWithoutChangingNavigation() throws {
        func layout(_ w: Int, _ h: Int, previous: CanvasLayout? = nil) throws -> CanvasLayout {
            let data = Data(#"{"id":"page","title":"Test","thumbnailRef":"image","capture":{"pixelWidth":\#(w),"pixelHeight":\#(h)}}"#.utf8)
            let page = try JSONDecoder().decode(MapSurface.self, from: data)
            return CanvasLayout(MapSnapshot(projectId: "app", revision: 1, surfaces: [page], transitions: []), previous: previous)
        }
        let first = try layout(440, 956)
        let portrait = try XCTUnwrap(first.nodes["page"]?.frame)
        XCTAssertEqual(portrait.width, 420 * 440.0 / 956, accuracy: 0.001)
        let second = try layout(956, 440, previous: first)
        let landscape = try XCTUnwrap(second.nodes["page"]?.frame)
        XCTAssertEqual(landscape.width, 420)
        XCTAssertEqual(landscape.height, portrait.width, accuracy: 0.001)
        XCTAssertNotEqual(first.identity, second.identity)
        XCTAssertEqual(try layout(1912, 880, previous: second).identity, second.identity)
    }

    func testNotebookRanksTabsByNavigationOrderIndependentOfDiscoveryAndCrossLinks() throws {
        let json = #"""
        {"revision":"one","scenario":"demo","origin":"agent","resources":{"nodes":[],"links":[]},
         "nodes":[{"id":"start","visits":["0"],"navigation":{"role":"tab","index":1}},
                  {"id":"right","visits":["1"],"navigation":{"role":"tab","index":2}},
                  {"id":"item","visits":["2"],"navigation":{"role":"child","index":2,"parent":"right"}},
                  {"id":"left","visits":["3"],"navigation":{"role":"tab","index":0}}],
         "edges":[{"kind":"navigation","id":"a","from":"start","to":"right","evidence":[{"from":"0","to":"1"}]},
                  {"kind":"navigation","id":"b","from":"right","to":"item","evidence":[{"from":"1","to":"2"}]},
                  {"kind":"navigation","id":"c","from":"item","to":"left","evidence":[{"from":"2","to":"3"}]}]}
        """#
        let book = try JSONDecoder().decode(ExplorationNotebook.self, from: Data(json.utf8))
        let map = try book.source(entry: .init(directory: "/tmp", updatedAt: 0), projectId: "demo", revision: 1)
        let layout = CanvasLayout(map.snapshot)
        func frame(_ id: String) throws -> CGRect { try XCTUnwrap(layout.nodes[id]?.frame) }
        XCTAssertEqual(try frame("left").minX, try frame("right").minX)
        XCTAssertLessThan(try frame("left").minY, try frame("start").minY)
        XCTAssertLessThan(try frame("start").minY, try frame("right").minY)
        XCTAssertEqual(try frame("right").minX, try frame("start").minX)
        XCTAssertEqual(try frame("item").minX, try frame("right").minX + layout.columnSpacing)
        XCTAssertEqual(layout.snapshot.transitions.count, 3)
        XCTAssertEqual(Set(layout.edges.values.filter { !$0.focusOnly }.map { $0.transition.toId }), ["item"])
        XCTAssertTrue(try XCTUnwrap(layout.edges["a"]).focusOnly)
        XCTAssertTrue(try XCTUnwrap(layout.edges["c"]).focusOnly)
        XCTAssertFalse(layout.edges.values.contains(where: { $0.structural }))
        XCTAssertEqual(try frame("item").midY, try frame("right").midY)
    }

    func testCapturedEntryPrecedesAllTabsWithoutInventingVisits() throws {
        let pages = [MapSurface(id: "launch", title: "Launch")] + [1, 0].map {
            MapSurface(id: String($0), title: "Tab", navigation: .init(role: .tab, index: $0, parent: "launch"))
        }
        let edge = MapTransition(id: "open", fromId: "launch", toId: "1")
        let layout = CanvasLayout(MapSnapshot(projectId: "demo", revision: 1, surfaces: pages, transitions: [edge]))
        XCTAssertEqual(layout.snapshot.transitions, [edge])
        XCTAssertLessThan(try XCTUnwrap(layout.nodes["launch"]).frame.maxX, try XCTUnwrap(layout.nodes["0"]).frame.minX)
        XCTAssertLessThan(try XCTUnwrap(layout.nodes["0"]).frame.midY, try XCTUnwrap(layout.nodes["1"]).frame.midY)
        let branch = try XCTUnwrap(layout.edges.values.first(where: { $0.structural }))
        XCTAssertEqual(layout.hit(branch.points.last!, tolerance: 1).kind, .none)
    }

    func testRoundTripSharesTheForwardTrunkAndKeepsEvidence() throws {
        let pages = ["a", "b", "c"].map { MapSurface(id: $0, title: $0) }
        let links = [("a", "b"), ("b", "a"), ("a", "c")].map {
            MapTransition(id: $0 + $1, fromId: $0, toId: $1)
        }
        let graph = MapSnapshot(projectId: "fork", revision: 1, surfaces: pages, transitions: links)
        let layout = CanvasLayout(graph)
        let curve = try XCTUnwrap(layout.edges["ab"]).points
        XCTAssertGreaterThan(curve.count, 4)
        XCTAssertNil(layout.edges["ba"])
        XCTAssertEqual(layout.snapshot.transitions, links)
        XCTAssertEqual(curve.first, layout.edges["ac"]?.points.first)
        XCTAssertEqual(layout.hit(curve[curve.count / 2], tolerance: 1).ids, ["ab"])
    }

    func testBackBeforeFirstForwardVisitAndIndependentReverseActions() throws {
        let json = #"""
        {"revision":"one","scenario":"guest","origin":"agent","resources":{"nodes":[],"links":[]},
         "nodes":[{"id":"home","visits":[]},{"id":"login","visits":[]},{"id":"signup","visits":[]}],
         "edges":[
           {"kind":"navigation","id":"back","from":"login","to":"home","action":"tap --key login.backButton","evidence":[{"from":"1","to":"2"}]},
           {"kind":"navigation","id":"open","from":"home","to":"login","action":"tap --text Login","evidence":[{"from":"2","to":"3"}]},
           {"kind":"navigation","id":"register","from":"login","to":"signup","action":"tap --text Sign up","evidence":[{"from":"3","to":"4"}]},
           {"kind":"navigation","id":"signin","from":"signup","to":"login","action":"tap --text Log in","evidence":[{"from":"4","to":"5"}]}]}
        """#
        let book = try JSONDecoder().decode(ExplorationNotebook.self, from: Data(json.utf8))
        let map = try book.source(entry: .init(directory: "/tmp", updatedAt: 0), projectId: "guest", revision: 1)
        let scene = CanvasLayout(map.snapshot)
        XCTAssertEqual(scene.edges.keys.sorted(), ["open", "register", "signin"])
        XCTAssertEqual(scene.snapshot.transitions.count, 4)
        XCTAssertLessThan(try XCTUnwrap(scene.nodes["home"]).frame.maxX, try XCTUnwrap(scene.nodes["login"]).frame.minX)
    }

    func testSharedSpineRoundsBothForksAndEveryTap() throws {
        let ids = ["source", "top", "upper", "middle", "lower", "bottom"]
        let pages = ids.map { MapSurface(id: $0, title: $0) }
        let links = ids.dropFirst().map { MapTransition(id: "to-" + $0, fromId: "source", toId: $0) }
        let graph = MapSnapshot(projectId: "fork", revision: 1, surfaces: pages, transitions: links)
        let scene = CanvasLayout(graph)
        let source = try XCTUnwrap(scene.nodes["source"]).frame
        for link in links {
            let edge = try XCTUnwrap(scene.edges[link.id])
            let target = try XCTUnwrap(scene.nodes[link.toId]).frame
            let painted = edge.points.dropFirst(edge.paintFrom)
            let arcs = zip(painted, painted.dropFirst()).filter { $0.x != $1.x && $0.y != $1.y }
            if link.toId == "middle" {
                XCTAssertTrue(edge.points.allSatisfy { $0.y == source.midY })
            } else {
                XCTAssertTrue(arcs.contains { abs($0.0.y - target.midY) < 24 }, link.id)
                if link.toId == "top" || link.toId == "bottom" {
                    XCTAssertTrue(arcs.contains { abs($0.0.y - source.midY) < 24 }, link.id)
                }
                if let point = arcs.last?.0 { XCTAssertEqual(scene.hit(point, tolerance: 1).ids, [link.id]) }
            }
        }
    }

    func testLoopAndSameColumnRoutesHaveNoSquareCorners() throws {
        let pages = ["a", "b"].map { MapSurface(id: $0, title: $0) }
        let edges = pages.map { MapTransition(id: "to-" + $0.id, fromId: "a", toId: $0.id) }
        let scene = CanvasLayout(MapSnapshot(projectId: "loops", revision: 1, surfaces: pages, transitions: edges),
                                 fixed: ["a": CGRect(origin: .zero, size: CanvasAutoLayout.size),
                                         "b": CGRect(origin: CGPoint(x: 0, y: 540), size: CanvasAutoLayout.size)])
        for link in edges {
            let points = try XCTUnwrap(scene.edges[link.id]).points
            for index in 1..<(points.count - 1) {
                let a = points[index - 1], b = points[index], c = points[index + 1]
                XCTAssertGreaterThan((b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y), 0, link.id)
            }
        }
    }

    func testAsymmetricSubtreesCenterOnTheirOwnChildrenAndShareTrunks() throws {
        let ids = ["root", "a", "b", "a0", "b0", "a1", "b1", "a2", "a3"]
        let pages = ids.map { MapSurface(id: $0, title: $0) }
        let edges = ids.dropFirst().map { id in
            MapTransition(id: "to-" + id, fromId: id.count == 1 ? "root" : String(id.prefix(1)), toId: id)
        }
        let scene = CanvasLayout(MapSnapshot(projectId: "tree", revision: 1, surfaces: pages, transitions: edges))
        let frames = scene.nodes.mapValues(\.frame)
        for (id, first, last) in [("root", "a", "b"), ("a", "a0", "a3"), ("b", "b0", "b1")] {
            let y = try XCTUnwrap(frames[id]).midY
            XCTAssertEqual(y, try (XCTUnwrap(frames[first]).midY + XCTUnwrap(frames[last]).midY) / 2)
        }
        XCTAssertLessThan(try XCTUnwrap(frames["a3"]).maxY, try XCTUnwrap(frames["b0"]).minY)
        let outer = try XCTUnwrap(scene.edges["to-a0"]).points
        let inner = try XCTUnwrap(scene.edges["to-a1"]).points
        XCTAssertEqual(outer.first, inner.first)
        XCTAssertEqual(outer[1], inner[1])
        XCTAssertEqual(outer[0].y, outer[1].y)
        XCTAssertTrue(zip(outer, outer.dropFirst()).contains { $0.x == $1.x && abs($0.y - $1.y) > 100 })
        XCTAssertTrue(zip(outer, outer.dropFirst()).contains { $0.x != $1.x && $0.y != $1.y })
        for id in ["a0", "a1", "a2", "a3"] {
            let frame = try XCTUnwrap(frames[id])
            XCTAssertEqual(scene.hit(CGPoint(x: frame.minX - 20, y: frame.midY), tolerance: 2).ids, ["to-" + id])
        }
    }

    func testLargeSiblingMenusStayInTheirRanksAndKeepTheirBranches() throws {
        let counts = [2, 8, 5, 2]
        var ids = (0..<8).map { "entry\($0)" }
        var links = (1..<8).map { ("entry\($0 - 1)", "entry\($0)") }
        for (index, count) in counts.enumerated() {
            let parent = "menu\(index)"
            ids.append(parent)
            links.append(("entry7", parent))
            for n in 0..<count {
                let child = parent + "-\(n)"
                ids.append(child)
                links.append((parent, child))
            }
        }
        let graph = MapSnapshot(projectId: "menus", revision: 1,
            surfaces: ids.map { MapSurface(id: $0, title: $0) },
            transitions: links.map { MapTransition(id: "to-" + $1, fromId: $0, toId: $1) })
        let scene = CanvasLayout(graph)
        let entry = try XCTUnwrap(scene.nodes["entry7"]).frame
        XCTAssertEqual(scene.edges.count, links.count)
        XCTAssertEqual(scene.nodes.mapValues(\.frame), CanvasLayout(graph).nodes.mapValues(\.frame))
        for (index, count) in counts.enumerated() {
            let menu = "menu\(index)"
            let parent = try XCTUnwrap(scene.nodes[menu]).frame
            let children = try (0..<count).map { try XCTUnwrap(scene.nodes[menu + "-\($0)"]).frame }
            XCTAssertEqual(parent.minX, entry.minX + scene.columnSpacing)
            XCTAssertTrue(children.allSatisfy { $0.minX == parent.minX + scene.columnSpacing })
            let centers = children.map(\.midY).sorted()
            XCTAssertEqual(parent.midY, (centers[0] + centers[count - 1]) / 2, accuracy: 1)
            let branches = scene.edges.values.filter { $0.transition.fromId == menu }
            let groups = Dictionary(grouping: branches) { scene.nodes[$0.transition.toId]?.frame.minX }
            for group in groups.values where group.count > 1 {
                XCTAssertEqual(group.filter { $0.paintFrom == 0 }.count, 1)
            }
        }
        for node in scene.nodes.values {
            XCTAssertFalse(scene.nodes.values.contains { $0.page.id != node.page.id && node.bounds.intersects($0.bounds) })
            for edge in scene.edges.values {
                for (a, b) in zip(edge.points, edge.points.dropFirst()) {
                    let segment = CGRect(origin: a, size: .zero).union(CGRect(origin: b, size: .zero))
                    XCTAssertFalse(segment.intersects(node.bounds.insetBy(dx: 1, dy: 1)))
                }
            }
        }
    }

    func testEntryAndSixBranchesKeepTheirOwnLayers() throws {
        let pages = (0...7).map { MapSurface(id: "p\($0)", title: "Page \($0)") }
        let links = (1...7).map { MapTransition(id: "e\($0)", fromId: $0 == 1 ? "p0" : "p1", toId: "p\($0)") }
        let scene = CanvasLayout(MapSnapshot(projectId: "menu", revision: 1, surfaces: pages, transitions: links))
        let menu = try XCTUnwrap(scene.nodes["p1"]).frame
        XCTAssertLessThan(try XCTUnwrap(scene.nodes["p0"]).frame.maxX, menu.minX)
        for page in pages.dropFirst(2) {
            XCTAssertEqual(scene.nodes[page.id]?.frame.minX, menu.minX + scene.columnSpacing)
        }
    }

    func testFirstConfirmedLinkPlacesDiscoveredPageBesideItsSource() throws {
        let pages = ["account", "settings", "language", "currency"].map { MapSurface(id: $0, title: $0) }
        let links = [(0, 1), (1, 2), (1, 3), (2, 1)].map {
            MapTransition(id: "e\($0)-\($1)", fromId: pages[$0].id, toId: pages[$1].id)
        }
        func graph(_ count: Int, _ edges: Int) -> MapSnapshot {
            MapSnapshot(projectId: "guest", revision: count + edges, surfaces: Array(pages.prefix(count)),
                        transitions: Array(links.prefix(edges)))
        }
        var scene = CanvasLayout(graph(2, 1))
        for index in 2...3 {
            let before = scene.nodes.mapValues(\.frame)
            let exploring = CanvasLayout(graph(index + 1, index - 1), previous: scene)
            scene = CanvasLayout(graph(index + 1, index), previous: exploring)
            for (id, frame) in before { XCTAssertEqual(scene.nodes[id]?.frame, frame) }
            let child = try XCTUnwrap(scene.nodes[pages[index].id])
            XCTAssertGreaterThan(child.frame.minX, try XCTUnwrap(before["settings"]).maxX)
            XCTAssertFalse(exploring.nodes.values.contains {
                $0.page.id != child.page.id && $0.bounds.intersects(child.bounds)
            })
        }
        let returned = CanvasLayout(graph(4, 4), previous: scene)
        XCTAssertEqual(returned.nodes.mapValues(\.frame), scene.nodes.mapValues(\.frame))
    }

    func testWideBranchKeepsOneOrderedColumnDuringExplorationAndAfterReopen() throws {
        let pages = (0...16).map { MapSurface(id: "p\($0)", title: "Page \($0)") }
        let links = pages.dropFirst().flatMap { page in
            [MapTransition(id: "open-" + page.id, fromId: "p0", toId: page.id),
             MapTransition(id: "back-" + page.id, fromId: page.id, toId: "p0")]
        }
        var live: CanvasLayout?
        for count in 1...pages.count {
            let graph = MapSnapshot(projectId: "guest", revision: count, surfaces: Array(pages.prefix(count)),
                                    transitions: Array(links.prefix(2 * (count - 1))))
            live = CanvasLayout(graph, previous: live)
        }
        guard let live else { return XCTFail("Missing graph") }
        for scene in [live, CanvasLayout(live.snapshot)] {
            let root = try XCTUnwrap(scene.nodes["p0"]).frame
            let siblings = try pages.dropFirst().map { try XCTUnwrap(scene.nodes[$0.id]).frame }
            XCTAssertTrue(siblings.allSatisfy { $0.minX == root.minX + scene.columnSpacing })
            XCTAssertTrue(zip(siblings, siblings.dropFirst()).allSatisfy { $0.maxY < $1.minY })
            for node in scene.nodes.values {
                XCTAssertFalse(scene.nodes.values.contains {
                    $0.page.id != node.page.id && $0.bounds.intersects(node.bounds)
                })
            }
        }
    }

    func testLongerPathMovesExistingJoinAndItsSuccessorsRight() throws {
        let pages = ["start", "join", "end", "detail"].map { MapSurface(id: $0, title: $0) }
        let links = [("start", "join"), ("join", "end"), ("start", "detail"), ("detail", "join")].map {
            MapTransition(id: $0 + $1, fromId: $0, toId: $1)
        }
        let initial = CanvasLayout(MapSnapshot(projectId: "join", revision: 1, surfaces: pages,
                                               transitions: Array(links.prefix(3))))
        let graph = MapSnapshot(projectId: "join", revision: 2, surfaces: pages, transitions: links)
        let live = CanvasLayout(graph, previous: initial)
        XCTAssertEqual(live.nodes["start"]?.frame, initial.nodes["start"]?.frame)
        for scene in [live, CanvasLayout(graph)] {
            for edge in links {
                let from = try XCTUnwrap(scene.nodes[edge.fromId]).frame
                let to = try XCTUnwrap(scene.nodes[edge.toId]).frame
                XCTAssertLessThan(from.maxX, to.minX, edge.id)
            }
        }
    }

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

    func testLongPathsStayLeftToRightAndHitUsesPaintOrder() throws {
        let pages = (0..<100).map { MapSurface(id: "p\($0)", title: "Page \($0)") }
        let edges = (1..<pages.count).map { MapTransition(id: "e\($0)", fromId: pages[$0-1].id, toId: pages[$0].id) }
        let graph = MapSnapshot(projectId: "wrap", revision: 1, surfaces: pages, transitions: edges)
        let scene = CanvasLayout(graph)
        let prefix = CanvasLayout(MapSnapshot(projectId: "wrap", revision: 0, surfaces: Array(pages.prefix(20)),
                                              transitions: Array(edges.prefix(19))))
        let extended = CanvasLayout(graph, previous: prefix)
        XCTAssertEqual(extended.nodes["p10"]?.frame, prefix.nodes["p10"]?.frame)
        for layout in [scene, extended] {
            let frames = try pages.map { try XCTUnwrap(layout.nodes[$0.id]).frame }
            XCTAssertTrue(zip(frames, frames.dropFirst()).allSatisfy { $0.maxX < $1.minX && $0.midY == $1.midY })
        }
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
        let shell = ProjectShell(project: ProjectInfo(name: "Demo", branch: "main"),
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
        XCTAssertFalse(shell.inspectorVisible)
        product.performActionForItem(at: try index(product, "details"))
        XCTAssertTrue(shell.inspectorVisible)
        shell.closeInspector()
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
        XCTAssertEqual(camera.viewport.zoom, (camera.size.width - 48) / layout.bounds.width, accuracy: 0.0001)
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
                    XCTAssertFalse(line.intersects(node.frame.insetBy(dx: 1, dy: 1)))
                }
            }
        }
        let curve = try XCTUnwrap(layout.edges["search-product"]).points
        let initial = curve[curve.count / 2]
        let transition = layout.hit(initial, tolerance: 1)
        XCTAssertEqual(layout.hit(initial, tolerance: 0.1, zoom: 4).ids, ["search-product"])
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
        let shell = ProjectShell(project: ProjectInfo(name: "Demo", branch: "main"),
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
        XCTAssertFalse(shell.inspectorVisible)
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
        XCTAssertEqual(shell.anchor?.id, shell.selection.ids.first)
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
