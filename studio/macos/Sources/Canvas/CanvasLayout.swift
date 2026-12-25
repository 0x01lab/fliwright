import Foundation

struct CanvasCamera {
    // Keep revealed pages and their actions below the floating window controls.
    static let toolbarClearance: CGFloat = 56
    var size: CGSize
    var viewport = Viewport(center: .zero, zoom: 1)
    var bounds: CGRect { CGRect(origin: .zero, size: size) }
    var transform: CGAffineTransform {
        CGAffineTransform(translationX: bounds.midX, y: bounds.midY)
            .scaledBy(x: viewport.zoom, y: viewport.zoom)
            .translatedBy(x: -viewport.center.x, y: -viewport.center.y)
    }

    func world(_ point: CGPoint) -> CGPoint { point.applying(transform.inverted()) }

    mutating func fit(_ content: CGRect, maximumZoom: CGFloat = 0.72) {
        guard !content.isEmpty, size.width > 48, size.height > 180 else { return }
        let zoom = min((size.width - 48) / content.width, (size.height - 164) / content.height, maximumZoom)
        viewport = Viewport(center: CGPoint(x: content.midX, y: content.midY + 26 / zoom), zoom: zoom)
    }

    mutating func fitGraph(_ content: CGRect, padding: CGFloat) {
        guard !content.isEmpty, size.width > 0, size.height > 0 else { return }
        let top = max(padding, Self.toolbarClearance)
        let bottom = max(padding, miniMap.isEmpty ? 60 : 148)
        let horizontal = min(padding, size.width / 4)
        let verticalScale = min(1, size.height / (2 * (top + bottom)))
        let area = CGRect(x: horizontal, y: top * verticalScale, width: size.width - 2 * horizontal,
                          height: size.height - (top + bottom) * verticalScale)
        let zoom = min(area.width / content.width, area.height / content.height, 4)
        viewport = Viewport(center: CGPoint(x: content.midX + (bounds.midX - area.midX) / zoom,
                                           y: content.midY + (bounds.midY - area.midY) / zoom), zoom: zoom)
    }

    mutating func pan(_ offset: CGPoint) {
        viewport = Viewport(center: world(CGPoint(x: bounds.midX - offset.x, y: bounds.midY - offset.y)),
                            zoom: viewport.zoom)
    }

    mutating func zoom(by factor: CGFloat, at pointer: CGPoint) {
        guard factor.isFinite, factor > 0 else { return }
        let anchor = world(pointer)
        viewport = Viewport(center: viewport.center, zoom: min(4, max(0.002, viewport.zoom * factor)))
        let moved = anchor.applying(transform)
        pan(CGPoint(x: pointer.x - moved.x, y: pointer.y - moved.y))
    }

    mutating func reveal(_ rect: CGRect) {
        let target = rect.applying(transform)
        func adjustment(_ start: CGFloat, _ end: CGFloat, _ low: CGFloat, _ high: CGFloat) -> CGFloat {
            if end - start > high - low { return (high + low - start - end) / 2 }
            return max(low - start, min(0, high - end))
        }
        let horizontal = adjustment(target.minX, target.maxX, 16, size.width - 16)
        let bottom = target.maxX + horizontal > size.width - 194 ? 164.0 : 64.0
        let vertical = adjustment(target.minY, target.maxY, Self.toolbarClearance, size.height - bottom)
        if horizontal != 0 || vertical != 0 { pan(CGPoint(x: horizontal, y: vertical)) }
    }

    var miniMap: CGRect {
        guard size.width >= 410, size.height >= 360 else { return .zero }
        return CGRect(x: size.width - 184, y: size.height - 106, width: 170, height: 92)
    }

    func overview(_ content: CGRect) -> CGAffineTransform {
        let scale = min((miniMap.width - 16) / content.width, (miniMap.height - 16) / content.height)
        return CGAffineTransform(translationX: miniMap.midX, y: miniMap.midY)
            .scaledBy(x: scale, y: scale).translatedBy(x: -content.midX, y: -content.midY)
    }
}

struct CanvasNode: Sendable {
    let page: MapSurface
    let frame: CGRect
    var bounds: CGRect { frame }
}

private struct QuadTree: Sendable {
    let bounds: CGRect
    let local: [(String, CGRect)]
    let children: [QuadTree]

    init(_ entries: [(String, CGRect)], bounds: CGRect, depth: Int = 0) {
        self.bounds = bounds
        guard entries.count > 16, depth < 12 else { local = entries; children = []; return }
        let quadrants = [bounds.minX, bounds.midX].flatMap { left in
            [bounds.minY, bounds.midY].map { top in
                CGRect(x: left, y: top, width: bounds.width / 2, height: bounds.height / 2)
            }
        }
        var buckets = Array(repeating: [(String, CGRect)](), count: 4)
        var crossing: [(String, CGRect)] = []
        for entry in entries {
            if let index = quadrants.firstIndex(where: { $0.contains(entry.1) }) { buckets[index].append(entry) }
            else { crossing.append(entry) }
        }
        local = crossing
        children = quadrants.indices.filter { !buckets[$0].isEmpty }.map {
            QuadTree(buckets[$0], bounds: quadrants[$0], depth: depth + 1)
        }
    }

    func query(_ area: CGRect) -> [String] {
        guard bounds.intersects(area) else { return [] }
        return local.compactMap { $0.1.intersects(area) ? $0.0 : nil } + children.flatMap { $0.query(area) }
    }
}

struct CanvasLayout: Sendable {
    func bounds(for selection: SelectionIntent) -> CGRect {
        selection.ids.reduce(CGRect.null) { result, id in
            result.union(nodes[id]?.bounds ?? edges[id]?.bounds ?? .null)
        }
    }

    let snapshot: MapSnapshot
    let nodes: [String: CanvasNode]
    let edges: [String: CanvasEdge]
    let bounds: CGRect
    private let index: QuadTree
    private let orderedIDs: [String]
    private let foreground: Set<String>
    let identity: UUID

    init(_ snapshot: MapSnapshot, fixed: [String: CGRect] = [:], previous: CanvasLayout? = nil) {
        self.snapshot = snapshot
        let retained = previous?.snapshot.projectId == snapshot.projectId ? previous : nil
        // Metadata-only revisions can keep the geometry, spatial index and minimap.
        if let retained, fixed.isEmpty, retained.snapshot.transitions == snapshot.transitions,
           retained.nodes.count == snapshot.surfaces.count,
           snapshot.surfaces.allSatisfy({ retained.nodes[$0.id]?.page.navigation == $0.navigation && retained.nodes[$0.id] != nil &&
               retained.nodes[$0.id]?.page.capture?.displaySize == $0.capture?.displaySize }) {
            var updated = retained.nodes
            for page in snapshot.surfaces {
                if let node = updated[page.id], node.page != page {
                    updated[page.id] = CanvasNode(page: page, frame: node.frame)
                }
            }
            nodes = updated
            edges = retained.edges
            bounds = retained.bounds
            index = retained.index
            orderedIDs = retained.orderedIDs
            foreground = retained.foreground
            identity = retained.identity
            return
        }
        identity = UUID()
        let transitions = CanvasAutoLayout.visibleTransitions(snapshot)
        let layout = CanvasAutoLayout.frames(for: snapshot, transitions: transitions, previous: retained, fixed: fixed)
        var pages: [String: CanvasNode] = [:]
        for page in snapshot.surfaces {
            guard let frame = fixed[page.id] ?? layout.frames[page.id] else { continue }
            pages[page.id] = CanvasNode(page: page, frame: frame)
        }
        nodes = pages

        // A captured launch can own all tabs even when it opened only one.
        // Keep structural branches separate from observed transitions.
        var parents = Dictionary(uniqueKeysWithValues: snapshot.surfaces.compactMap { page in
            page.navigation?.parent.map { (page.id, $0) }
        })
        var main: [MapTransition] = [], extra: [MapTransition] = []
        for edge in transitions {
            if let nav = pages[edge.toId]?.page.navigation, edge.status == nil {
                guard nav.parent == edge.fromId, parents.removeValue(forKey: edge.toId) != nil else {
                    extra.append(edge)
                    continue
                }
            }
            main.append(edge)
        }
        var structural = Set<String>()
        var taken = Set(snapshot.surfaces.map(\.id) + snapshot.transitions.map(\.id))
        for (child, parent) in parents.sorted(by: { $0.key < $1.key }) {
            var id = "branch:" + child
            while !taken.insert(id).inserted { id = "_" + id }
            structural.insert(id)
            main.append(MapTransition(id: id, fromId: parent, toId: child))
        }
        let router = CanvasEdgeRouter(pages: pages, layers: layout.columns)
        var routes = router.routes(main)
        for id in structural { routes[id]?.structural = true }
        if !extra.isEmpty {
            for (id, var route) in router.routes(extra) {
                route.focusOnly = true
                routes[id] = route
            }
        }
        edges = routes
        let entries = pages.map { ($0.key, $0.value.bounds) } + routes.map { ($0.key, $0.value.bounds) }
        bounds = entries.reduce(CGRect.null) { $0.union($1.1) }
        index = QuadTree(entries, bounds: bounds)
        orderedIDs = entries.map(\.0).sorted()
        foreground = []
    }

    init(projecting layout: CanvasLayout, frames: [String: CGRect], routes: [String: [CGPoint]],
         foreground: Set<String>) {
        snapshot = layout.snapshot
        nodes = layout.nodes.mapValues { CanvasNode(page: $0.page, frame: frames[$0.page.id] ?? $0.frame) }
        edges = layout.edges.mapValues { edge in
            guard let points = routes[edge.transition.id] else { return edge }
            return CanvasEdge(transition: edge.transition, points: points, secondary: edge.secondary,
                              focusOnly: edge.focusOnly, structural: edge.structural)
        }
        let entries = nodes.map { ($0.key, $0.value.bounds) } + edges.map { ($0.key, $0.value.bounds) }
        bounds = entries.reduce(CGRect.null) { $0.union($1.1) }
        index = QuadTree(entries, bounds: bounds)
        self.foreground = foreground
        orderedIDs = entries.map(\.0).sorted { Self.drawsBefore($0, $1, foreground: foreground) }
        identity = layout.identity
    }

    private static func drawsBefore(_ a: String, _ b: String, foreground: Set<String>) -> Bool {
        if foreground.contains(a) != foreground.contains(b) { return foreground.contains(b) }
        return a < b
    }

    func visible(in area: CGRect) -> [String] {
        if area.contains(bounds) { return orderedIDs }
        let ids = index.query(area)
        return foreground.isEmpty ? ids.sorted() : ids.sorted { Self.drawsBefore($0, $1, foreground: foreground) }
    }

    func hit(_ point: CGPoint, tolerance: CGFloat, zoom: CGFloat = 1, focus: String? = nil, extending selection: SelectionIntent? = nil) -> SelectionIntent {
        let nearby = visible(in: CGRect(origin: point, size: .zero).insetBy(dx: -tolerance, dy: -tolerance))
        if let id = nearby.last(where: { nodes[$0]?.bounds.contains(point) == true }) {
            return snapshot.selection(.surface, ids: [id])
        }
        let candidates = nearby.compactMap { edges[$0] }.filter { edge in
            !edge.structural && (!edge.focusOnly || edge.transition.fromId == focus || edge.transition.toId == focus || selection?.ids.contains(edge.transition.id) == true)
        }.map { ($0, $0.distance(to: point)) }
            .filter { $0.1 <= tolerance }.sorted { $0.1 < $1.1 }.map(\.0)
        if let selection, selection.kind == .transition || selection.kind == .path,
           let last = selection.ids.last.flatMap({ edges[$0] }),
           let next = candidates.first(where: { $0.transition.fromId == last.transition.toId }) {
            return snapshot.selection(.path, ids: selection.ids + [next.transition.id])
        }
        if let closest = candidates.first {
            return snapshot.selection(.transition, ids: [closest.transition.id])
        }
        return snapshot.selection(.none)
    }

    func box(_ area: CGRect) -> SelectionIntent {
        let ids = visible(in: area).filter { nodes[$0] != nil }
        return snapshot.selection(ids.isEmpty ? .none : ids.count == 1 ? .surface : .multiple, ids: ids)
    }
}
