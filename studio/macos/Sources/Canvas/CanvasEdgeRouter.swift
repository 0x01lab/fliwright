import Foundation

/// A curve stays inside the convex hull of its controls. Keep the controls in
/// column gutters and traverse intervening columns only through clear gaps.
struct CanvasEdgeRouter {
    private struct Column {
        let bounds: CGRect
        let blocked: [ClosedRange<CGFloat>]

        init(_ nodes: [CanvasNode]) {
            bounds = nodes.reduce(CGRect.null) { $0.union($1.bounds) }
            var intervals: [ClosedRange<CGFloat>] = []
            for rect in nodes.map(\.bounds).sorted(by: { $0.minY < $1.minY }) {
                let low = rect.minY - 12, high = rect.maxY + 12
                if let last = intervals.last, last.upperBound >= low {
                    intervals[intervals.count - 1] = last.lowerBound...max(last.upperBound, high)
                } else {
                    intervals.append(low...high)
                }
            }
            blocked = intervals
        }

        func crossing(near y: CGFloat) -> CGFloat {
            guard let range = blocked.first(where: { $0.contains(y) }) else { return y }
            return y - range.lowerBound < range.upperBound - y ? range.lowerBound : range.upperBound
        }
    }

    private struct Bend {
        let edgeID: String
        let gutter: Int
        let start: CGPoint
        let end: CGPoint
        var top: CGFloat { min(start.y, end.y) }
        var bottom: CGFloat { max(start.y, end.y) }
        var slopesDownToRight: Bool { (start.x < end.x) == (start.y < end.y) }
    }

    private let pages: [String: CanvasNode]
    private let columns: [Column]
    private let ranks: [String: Int]

    init(pages: [String: CanvasNode], layers: [[String]]) {
        self.pages = pages
        columns = layers.map { layer in Column(layer.compactMap { pages[$0] }) }
        var ranks: [String: Int] = [:]
        for (index, layer) in layers.enumerated() {
            for id in layer { ranks[id] = index }
        }
        self.ranks = ranks
    }

    func routes(_ transitions: [MapTransition]) -> [String: CanvasEdge] {
        let targets = Dictionary(grouping: transitions, by: \.fromId).mapValues { Set($0.map(\.toId)) }
        var routes: [String: CanvasEdge] = [:]
        var pending: [(edge: MapTransition, start: CGPoint, end: CGPoint, secondary: Bool, bends: [Bend])] = []
        for edge in transitions {
            guard let a = pages[edge.fromId]?.frame, let b = pages[edge.toId]?.frame,
                  let from = ranks[edge.fromId], let to = ranks[edge.toId] else { continue }
            let loop = edge.fromId == edge.toId
            let forward = from == to ? a.midY < b.midY : from < to
            let paired = targets[edge.toId]?.contains(edge.fromId) == true
            let offset = paired ? (forward ? 1 : -1) * min(26, min(a.height, b.height) / 3) : 0
            let start = CGPoint(x: from <= to ? a.maxX : a.minX, y: a.midY + offset)
            let end = CGPoint(x: from < to ? b.minX - 3 : b.maxX + 3, y: b.midY + (loop ? -offset : offset))
            if from == to {
                let points = turnBack(start, end, column: from)
                routes[edge.id] = CanvasEdge(transition: edge, points: points, secondary: true)
            } else {
                pending.append((edge, start, end, to != from + 1, bends(edge.id, start, end, from: from, to: to)))
            }
        }
        let gutters = Dictionary(grouping: pending.flatMap(\.bends), by: \.gutter).mapValues(Self.laneOffsets)
        for route in pending {
            var points = [route.start]
            for bend in route.bends {
                points.append(bend.start)
                let x = (bend.start.x + bend.end.x) / 2 + (gutters[bend.gutter]?[bend.edgeID] ?? 0)
                Self.cubic(CGPoint(x: x, y: bend.start.y), CGPoint(x: x, y: bend.end.y), bend.end, into: &points)
            }
            points.append(route.end)
            routes[route.edge.id] = CanvasEdge(transition: route.edge, points: points, secondary: route.secondary)
        }
        return routes
    }

    private func turnBack(_ start: CGPoint, _ end: CGPoint, column: Int) -> [CGPoint] {
        var path = [start]
        let right = columns[column].bounds.maxX
        let gap = column + 1 < columns.count ? columns[column + 1].bounds.minX - right : CanvasAutoLayout.columnGap
        let x = right + min(18, gap / 4)
        path.append(CGPoint(x: x, y: start.y))
        let control = right + min(58, gap * 0.8)
        Self.cubic(CGPoint(x: control, y: start.y), CGPoint(x: control, y: end.y),
                   CGPoint(x: x, y: end.y), into: &path)
        path.append(end)
        return path
    }

    private func bends(_ edgeID: String, _ start: CGPoint, _ end: CGPoint, from: Int, to: Int) -> [Bend] {
        let step = from < to ? 1 : -1
        let sign = CGFloat(step)
        let span = columns[to].bounds.midX - columns[from].bounds.midX
        var y = start.y
        var bends: [Bend] = []
        for index in stride(from: from, to: to, by: step) {
            let next = index + step
            let a = columns[index].bounds, b = columns[next].bounds
            let exit = step > 0 ? a.maxX : a.minX
            let entry = step > 0 ? b.minX : b.maxX
            let fraction = (b.midX - columns[from].bounds.midX) / span
            let target = next == to ? end.y : columns[next].crossing(near: start.y + (end.y - start.y) * fraction)
            if target == y { continue }
            let lead = min(16, (abs(entry - exit) - 3) / 4)
            let p = CGPoint(x: exit + sign * lead, y: y)
            let q = CGPoint(x: entry - sign * (lead + 3), y: target)
            bends.append(Bend(edgeID: edgeID, gutter: min(index, next), start: p, end: q))
            y = target
        }
        return bends
    }

    private static func laneOffsets(_ bends: [Bend]) -> [String: CGFloat] {
        let clearance: CGFloat = 12
        let ordered = bends.sorted { a, b in
            if a.top != b.top { return a.top < b.top }
            if a.bottom != b.bottom { return a.bottom < b.bottom }
            return a.edgeID < b.edgeID
        }
        var offsets: [String: CGFloat] = [:]
        var group: [(bend: Bend, lane: Int)] = []
        var laneEnds: [CGFloat] = []
        var firstLane = 0
        var groupEnd = -CGFloat.infinity

        func finishGroup() {
            guard laneEnds.count > 1, let first = group.first?.bend else { return }
            // Keep both control points between the horizontal approaches so the curve cannot double back.
            let width = abs(first.end.x - first.start.x)
            let center = CGFloat(laneEnds.count - 1) / 2
            let spacing = min(22, width * 0.8 / (2 * center))
            for (bend, lane) in group {
                offsets[bend.edgeID] = (CGFloat(lane - firstLane) - center) * spacing
            }
        }

        for bend in ordered {
            if bend.top > groupEnd {
                finishGroup()
                group.removeAll(keepingCapacity: true)
                laneEnds.removeAll(keepingCapacity: true)
                firstLane = 0
            }
            // Prefer the side that preserves the order of parallel bends as they move down the gutter.
            let available = bend.slopesDownToRight ? laneEnds.firstIndex(where: { $0 < bend.top })
                : laneEnds.lastIndex(where: { $0 < bend.top })
            let end = bend.bottom + clearance
            let lane: Int
            if let available {
                laneEnds[available] = end
                lane = firstLane + available
            } else if bend.slopesDownToRight, !laneEnds.isEmpty {
                firstLane -= 1
                laneEnds.insert(end, at: 0)
                lane = firstLane
            } else {
                lane = firstLane + laneEnds.count
                laneEnds.append(end)
            }
            group.append((bend, lane))
            groupEnd = max(groupEnd, end)
        }
        finishGroup()
        return offsets
    }

    // Adaptive de Casteljau subdivision keeps the Metal stroke, minimap and
    // hit testing on the same polyline, even at the maximum 4x zoom.
    static func cubic(_ b: CGPoint, _ c: CGPoint, _ d: CGPoint, into points: inout [CGPoint], depth: Int = 0) {
        let a = points[points.count - 1]
        let dx = d.x - a.x, dy = d.y - a.y
        func deviation(_ p: CGPoint) -> CGFloat { abs((p.x - a.x) * dy - (p.y - a.y) * dx) }
        if depth == 10 || max(deviation(b), deviation(c)) <= 0.2 * hypot(dx, dy) {
            points.append(d)
            return
        }
        func half(_ p: CGPoint, _ q: CGPoint) -> CGPoint { CGPoint(x: (p.x + q.x) / 2, y: (p.y + q.y) / 2) }
        let ab = half(a, b), bc = half(b, c), cd = half(c, d)
        let left = half(ab, bc), right = half(bc, cd)
        cubic(ab, left, half(left, right), into: &points, depth: depth + 1)
        cubic(right, cd, d, into: &points, depth: depth + 1)
    }
}
