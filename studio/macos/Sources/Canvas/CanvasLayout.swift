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
    var outgoing = 0
    var bounds: CGRect { frame.union(caption) }
    var caption: CGRect { CGRect(x: frame.minX, y: title.maxY, width: frame.width, height: 27) }
    var title: CGRect { CGRect(x: frame.minX, y: frame.maxY + 6, width: frame.width, height: 35) }
}

struct CanvasEdge: Sendable {
    let transition: MapTransition
    let points: [CGPoint]
    var bounds: CGRect {
        points.reduce(CGRect.null) { $0.union(CGRect(origin: $1, size: .zero)) }.insetBy(dx: -1, dy: -1)
    }

    init(_ transition: MapTransition, from: CanvasNode, to: CanvasNode, bypass: CGFloat? = nil) {
        self.transition = transition
        let source = from.frame
        let destination = to.frame
        if bypass == nil && source.midX == destination.midX && from.bounds.maxY < destination.minY {
            points = [CGPoint(x: source.midX, y: from.bounds.maxY + 2), CGPoint(x: source.midX, y: destination.minY - 3)]
        } else if bypass == nil && source.maxX < destination.minX {
            let middle = (source.maxX + destination.minX) / 2
            let level = abs(source.midY - destination.midY) < 30
            let start = CGPoint(x: source.maxX, y: level ? destination.midY : source.midY)
            let end = CGPoint(x: destination.minX - 3, y: destination.midY)
            points = level ? [start, end] :
                [start, CGPoint(x: middle, y: start.y), CGPoint(x: middle, y: end.y), end]
        } else {
            let lane = bypass ?? min(from.bounds.minY, to.bounds.minY) - 24
            points = [CGPoint(x: source.maxX, y: source.midY), CGPoint(x: source.maxX + 24, y: source.midY),
                      CGPoint(x: source.maxX + 24, y: lane), CGPoint(x: destination.minX - 24, y: lane),
                      CGPoint(x: destination.minX - 24, y: destination.midY),
                      CGPoint(x: destination.minX - 3, y: destination.midY)]
        }
    }

    // Elbows fade into straight segments over a short zoom interval. Hit testing
    // and painting must use the same world-space radius throughout that interval.
    static func cornerRadius(zoom: CGFloat) -> CGFloat {
        guard zoom > 0.22 else { return 0 }
        return min(14 / zoom, 18) * min(1, (zoom - 0.22) / 0.10)
    }

    func distance(to point: CGPoint, zoom: CGFloat) -> CGFloat {
        var distance = CGFloat.infinity
        let cornerRadius = Self.cornerRadius(zoom: zoom)
        var start = points[0]
        for index in 1..<points.count {
            let corner = points[index]
            var end = corner
            var next = corner
            if cornerRadius > 0 && index + 1 < points.count {
                let before = points[index - 1]
                let following = points[index + 1]
                let radius = min(cornerRadius, hypot(before.x - corner.x, before.y - corner.y) / 2,
                                 hypot(following.x - corner.x, following.y - corner.y) / 2)
                let directionX: CGFloat = before.x < corner.x || following.x < corner.x ? -1 : 1
                let directionY: CGFloat = before.y < corner.y || following.y < corner.y ? -1 : 1
                let horizontal = CGPoint(x: corner.x + directionX * radius, y: corner.y)
                let vertical = CGPoint(x: corner.x, y: corner.y + directionY * radius)
                (end, next) = before.y == corner.y ? (horizontal, vertical) : (vertical, horizontal)
                let deltaX = (point.x - horizontal.x) * directionX
                let deltaY = (point.y - vertical.y) * directionY
                if deltaX <= 0 && deltaY <= 0 { distance = min(distance, abs(hypot(deltaX, deltaY) - radius)) }
            }
            let closestX = max(min(start.x, end.x), min(point.x, max(start.x, end.x)))
            let closestY = max(min(start.y, end.y), min(point.y, max(start.y, end.y)))
            distance = min(distance, hypot(point.x - closestX, point.y - closestY))
            start = next
        }
        return distance
    }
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
    let columnSpacing: CGFloat
    let rowSpacing: CGFloat
    private let orderedIDs: [String]
    let identity: UUID

    init(_ snapshot: MapSnapshot, fixed: [String: CGRect] = [:], previous: CanvasLayout? = nil) {
        self.snapshot = snapshot
        let retained = previous?.snapshot.projectId == snapshot.projectId ? previous : nil
        // Metadata-only revisions can keep the geometry, spatial index and minimap.
        if let retained, fixed.isEmpty, retained.snapshot.transitions == snapshot.transitions,
           retained.nodes.count == snapshot.surfaces.count,
           snapshot.surfaces.allSatisfy({ retained.nodes[$0.id] != nil }) {
            var updated = retained.nodes
            for page in snapshot.surfaces {
                if let node = updated[page.id], node.page != page {
                    updated[page.id] = CanvasNode(page: page, frame: node.frame, outgoing: node.outgoing)
                }
            }
            nodes = updated
            edges = retained.edges
            bounds = retained.bounds
            columnSpacing = retained.columnSpacing
            rowSpacing = retained.rowSpacing
            index = retained.index
            orderedIDs = retained.orderedIDs
            identity = retained.identity
            return
        }
        identity = UUID()
        let layout = CanvasAutoLayout.frames(for: snapshot, previous: retained)
        columnSpacing = layout.columnSpacing
        rowSpacing = layout.rowSpacing
        var pages: [String: CanvasNode] = [:]
        for page in snapshot.surfaces {
            guard let frame = fixed[page.id] ?? layout.frames[page.id] else { continue }
            pages[page.id] = CanvasNode(page: page, frame: frame)
        }
        for edge in snapshot.transitions where pages[edge.toId] != nil {
            pages[edge.fromId]?.outgoing += 1
        }
        nodes = pages

        // A bypass runs through the nearest clear horizontal gap above the lower endpoint.
        // The short vertical legs stay in the gutters outside the two columns.
        var lanes: [String: CGFloat] = [:]
        var bottom = -CGFloat.infinity
        var lane: CGFloat = 0
        for node in pages.values.sorted(by: { $0.bounds.minY < $1.bounds.minY }) {
            if node.bounds.minY - bottom >= 48 { lane = node.bounds.minY - 24 }
            lanes[node.page.id] = lane
            bottom = max(bottom, node.bounds.maxY)
        }
        var routes: [String: CanvasEdge] = [:]
        for edge in snapshot.transitions {
            guard let from = pages[edge.fromId], let to = pages[edge.toId] else { continue }
            let dx = to.frame.minX - from.frame.minX
            let dy = to.frame.minY - from.frame.minY
            let direct = dx == columnSpacing || (dx == 0 && dy == rowSpacing)
            let bypass = direct ? nil : lanes[dy > 0 ? edge.toId : edge.fromId]
            routes[edge.id] = CanvasEdge(edge, from: from, to: to, bypass: bypass)
        }
        edges = routes
        let entries = pages.map { ($0.key, $0.value.bounds) } + routes.map { ($0.key, $0.value.bounds) }
        bounds = entries.reduce(CGRect.null) { $0.union($1.1) }
        index = QuadTree(entries, bounds: bounds)
        orderedIDs = entries.map(\.0).sorted()
    }

    func visible(in area: CGRect) -> [String] {
        area.contains(bounds) ? orderedIDs : index.query(area).sorted()
    }

    func hit(_ point: CGPoint, tolerance: CGFloat, zoom: CGFloat = 1, extending selection: SelectionIntent? = nil) -> SelectionIntent {
        let nearby = visible(in: CGRect(origin: point, size: .zero).insetBy(dx: -tolerance, dy: -tolerance))
        if let id = nearby.last(where: { nodes[$0]?.bounds.contains(point) == true }) {
            return snapshot.selection(.surface, ids: [id])
        }
        let candidates = nearby.compactMap { edges[$0] }.map { ($0, $0.distance(to: point, zoom: zoom)) }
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
