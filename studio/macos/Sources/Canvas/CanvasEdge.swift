import Foundation

struct CanvasEdge: Sendable {
    let transition: MapTransition
    // The renderer and the hit tester share one tessellation, including on the minimap.
    let points: [CGPoint]
    var bounds: CGRect {
        points.reduce(CGRect.null) { $0.union(CGRect(origin: $1, size: .zero)) }.insetBy(dx: -1, dy: -1)
    }

    // The full path remains selectable. In the default view the two outer
    // branches own the spine and the inner branches only draw their taps.
    private static let cornerRadius: CGFloat = 22
    let paintFrom: Int
    let secondary: Bool
    var focusOnly = false
    var structural = false

    static func routes(_ transitions: [MapTransition], pages: [String: CanvasNode], spacing: CGFloat) -> [String: Self] {
        let obstacles = pages.values.map(\.bounds).sorted { $0.minY < $1.minY }
        let groups = Dictionary(grouping: transitions, by: \.fromId)
        let targets = groups.mapValues { Set($0.map(\.toId)) }
        var result: [String: Self] = [:]
        for (source, edges) in groups {
            guard let a = pages[source]?.frame else { continue }
            // Each child column gets a spine. Distant columns share one clear
            // crossing through the intervening cards, then fan out locally.
            let forward = edges.filter { edge in
                guard let b = pages[edge.toId]?.frame else { return false }
                return b.midX - a.midX >= spacing - 0.01 && edge.status == nil && targets[edge.toId]?.contains(source) != true
            }
            let byColumn = Dictionary(grouping: forward) { pages[$0.toId]?.frame.midX }
            var spines: [CGFloat: (first: String, last: String, lane: CGFloat)] = [:]
            for (column, group) in byColumn {
                guard let x = column, group.count > 1 else { continue }
                let ordered = group.sorted { (pages[$0.toId]?.frame.midY ?? 0) < (pages[$1.toId]?.frame.midY ?? 0) }
                let lane: CGFloat
                if abs(x - a.midX - spacing) < 0.01 { lane = a.midY }
                else {
                    let between = obstacles.filter { $0.maxX > a.maxX && $0.midX < x - 0.01 }
                    lane = clearGap(near: a.midY, between: between)
                }
                spines[x] = (ordered[0].id, ordered[ordered.count - 1].id, lane)
            }
            for edge in edges {
                guard let b = pages[edge.toId]?.frame else { continue }
                let sign: CGFloat = a.midX <= b.midX ? 1 : -1
                let offset: CGFloat = targets[edge.toId]?.contains(source) == true ? sign * min(26, min(a.height, b.height) / 3) : 0
                let start = CGPoint(x: sign > 0 ? a.maxX : a.minX, y: a.midY + offset)
                let end = CGPoint(x: sign > 0 ? b.minX - 3 : b.maxX + 3, y: b.midY + offset)
                var path = [start]
                var paintFrom = 0
                let adjacent = abs(a.midX - b.midX) <= spacing + 0.01 && abs(a.midX - b.midX) > 0.01
                if abs(a.midX - b.midX) < 0.01 {
                    let loop = source == edge.toId
                    let x = max(a.maxX, b.maxX) + (loop ? 42 : 64)
                    let y = b.midY + (loop ? min(32, b.height / 3) : offset)
                    if loop { path[0].y = a.midY - min(32, a.height / 3) }
                    path += [CGPoint(x: x, y: path[0].y), CGPoint(x: x, y: y), CGPoint(x: b.maxX + 3, y: y)]
                    path = rounded(path)
                } else if let spine = spines[b.midX], offset == 0, edge.status == nil {
                    let x = b.midX - spacing / 2 - 1.5
                    let junction = CGPoint(x: x, y: spine.lane)
                    let tap = CGPoint(x: x, y: end.y)
                    if spine.lane != start.y {
                        let exit = start.x + (spacing - a.width) / 4
                        path += [CGPoint(x: exit, y: start.y), CGPoint(x: exit, y: spine.lane)]
                    }
                    // Round the whole route so both the fork and each tap have an arc.
                    // Only the first edge paints the approach. The opposite outer edge
                    // starts at the fork, and interior edges start at their own arc.
                    if tap == junction {
                        path.append(CGPoint(x: x - cornerRadius, y: spine.lane))
                        path = rounded(path)
                        if edge.id != spine.first { paintFrom = path.count - 1 }
                        path.append(end)
                    } else {
                        path += [junction, tap, end]
                        path = rounded(path)
                        if edge.id != spine.first {
                            if edge.id == spine.last && end.y > spine.lane {
                                paintFrom = path.lastIndex { $0.y == spine.lane && $0.x < x } ?? 0
                            } else {
                                paintFrom = path.lastIndex { $0.x == x } ?? 0
                            }
                        }
                    }
                } else if adjacent {
                    let x = (start.x + end.x) / 2 + (offset == 0 ? 0 : sign * 23)
                    if end.y != start.y { path += [CGPoint(x: x, y: start.y), CGPoint(x: x, y: end.y)] }
                    path.append(end)
                    path = rounded(path)
                } else {
                    let left = min(start.x, end.x), right = max(start.x, end.x)
                    let between = obstacles.filter { $0.maxX > left && $0.minX < right }
                    let lane = clearGap(near: (start.y + end.y) / 2, between: between)
                    let gutter = sign * min((spacing - a.width) * 0.25, abs(end.x - start.x) / 3)
                    if lane != start.y {
                        path += [CGPoint(x: start.x + gutter, y: start.y), CGPoint(x: start.x + gutter, y: lane)]
                    }
                    if lane != end.y {
                        path += [CGPoint(x: end.x - gutter, y: lane), CGPoint(x: end.x - gutter, y: end.y)]
                    }
                    path.append(end)
                    path = rounded(path)
                }
                result[edge.id] = Self(transition: edge, points: path, paintFrom: paintFrom,
                                       secondary: !adjacent || sign < 0)
            }
        }
        return result
    }

    private static func clearGap(near y: CGFloat, between obstacles: [CGRect]) -> CGFloat {
        var above = y, below = y
        for rect in obstacles where below >= rect.minY - 20 && below <= rect.maxY + 20 { below = rect.maxY + 20 }
        for rect in obstacles.reversed() where above >= rect.minY - 20 && above <= rect.maxY + 20 { above = rect.minY - 20 }
        return y - above < below - y ? above : below
    }

    // Limit each quarter circle to half of either adjacent segment.
    private static func rounded(_ corners: [CGPoint]) -> [CGPoint] {
        guard corners.count > 2 else { return corners }
        var points = [corners[0]]
        for i in 1..<(corners.count - 1) {
            let p = corners[i], before = corners[i - 1], after = corners[i + 1]
            let dx = before.x - p.x, dy = before.y - p.y
            let ex = after.x - p.x, ey = after.y - p.y
            let a = hypot(dx, dy), b = hypot(ex, ey)
            let radius = min(cornerRadius, a / 2, b / 2)
            guard radius > 0 else { points.append(p); continue }
            for step in 0...8 {
                let angle = CGFloat(step) * .pi / 16
                let u = radius * (1 - sin(angle)) / a, v = radius * (1 - cos(angle)) / b
                let sample = CGPoint(x: p.x + u * dx + v * ex, y: p.y + u * dy + v * ey)
                if sample != points.last { points.append(sample) }
            }
        }
        points.append(corners[corners.count - 1])
        return points
    }

    func distance(to point: CGPoint) -> CGFloat {
        var distance = CGFloat.infinity
        for (a, b) in zip(points, points.dropFirst()) {
            let dx = b.x - a.x, dy = b.y - a.y
            let dot = (point.x - a.x) * dx + (point.y - a.y) * dy
            let t = max(0, min(1, dot / max(.ulpOfOne, dx * dx + dy * dy)))
            distance = min(distance, hypot(point.x - a.x - t * dx, point.y - a.y - t * dy))
        }
        return distance
    }
}
