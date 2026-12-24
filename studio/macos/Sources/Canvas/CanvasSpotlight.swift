import Foundation

struct CanvasGraphStyle: Equatable {
    private(set) var members = Set<String>()
    private var nodes: [String: Float] = [:]
    private var edges: [String: Float] = [:]
    private var normalEdgeWeight: Float = 1

    init() {}

    init(layout: CanvasLayout, root: String) {
        members.insert(root)
        for edge in layout.edges.values {
            let link = edge.transition
            if link.fromId == root { members.insert(link.toId) }
            if link.toId == root { members.insert(link.fromId) }
        }
        nodes = Dictionary(uniqueKeysWithValues: layout.nodes.keys.filter { !members.contains($0) }.map { ($0, 0.55) })
        for edge in layout.edges.values {
            let link = edge.transition
            let from = members.contains(link.fromId), to = members.contains(link.toId)
            edges[link.id] = from && to ? 0.9 : from || to ? 0.3 : 0.08
        }
        normalEdgeWeight = 0
    }

    func node(_ id: String) -> Float { nodes[id] ?? 1 }
    func edge(_ id: String, normal: Float) -> Float { (edges[id] ?? 0) + normalEdgeWeight * normal }

    func blended(to target: Self, progress: Float) -> Self {
        var result = Self()
        result.members = target.members
        result.nodes = nodes.merging(target.nodes) { a, b in a + (b - a) * progress }
        for (id, value) in nodes where target.nodes[id] == nil { result.nodes[id] = value + (1 - value) * progress }
        for (id, value) in target.nodes where nodes[id] == nil { result.nodes[id] = 1 + (value - 1) * progress }
        result.edges = edges.mapValues { $0 * (1 - progress) }.merging(target.edges.mapValues { $0 * progress }, uniquingKeysWith: +)
        result.normalEdgeWeight = normalEdgeWeight + (target.normalEdgeWeight - normalEdgeWeight) * progress
        return result
    }
}

struct CanvasSpotlight {
    static let neighborGap: CGFloat = 72
    static let pushMargin: CGFloat = 96
    static let padding: CGFloat = 80
    static let fullMapPadding: CGFloat = 48

    let layout: CanvasLayout
    let style: CanvasGraphStyle
    let camera: CanvasCamera

    init?(layout: CanvasLayout, root: String, camera: CanvasCamera, rootOffset: CGPoint = .zero) {
        guard let anchor = layout.nodes[root]?.frame, !camera.bounds.isEmpty else { return nil }
        let style = CanvasGraphStyle(layout: layout, root: root)
        var frames = layout.nodes.mapValues(\.frame)
        let neighbors = style.members.subtracting([root])
        let lanes = Dictionary(grouping: neighbors) { id in Lane(anchor, frames[id] ?? anchor) }
        let placements = Dictionary(uniqueKeysWithValues: lanes.map { lane, ids in
            (lane, lane.place(ids, beside: anchor, frames: frames))
        })

        func pack(first: [Lane], second: [Lane]) -> (frames: [String: CGRect], camera: CanvasCamera) {
            let fixed = first.flatMap { lane in placements[lane].map { Array($0.values) } ?? [] }
            var placements = placements
            for lane in second {
                if let group = placements[lane] { placements[lane] = lane.separate(group, from: fixed) }
            }
            var result = frames
            for group in placements.values { result.merge(group) { _, placed in placed } }
            var neighborhood = anchor.offsetBy(dx: rootOffset.x, dy: rootOffset.y)
            for id in neighbors { neighborhood = neighborhood.union(result[id] ?? .null) }
            var fitted = camera
            fitted.fitGraph(neighborhood, padding: Self.padding)
            return (result, fitted)
        }

        // Tall cards can cross into the horizontal lanes at their corners.
        // Keep each lane intact and choose the orientation that fits at the larger scale.
        let columns = pack(first: [.left, .right], second: [.top, .bottom])
        let rows = pack(first: [.top, .bottom], second: [.left, .right])
        let packed = rows.camera.viewport.zoom > columns.camera.viewport.zoom ? rows : columns
        frames = packed.frames
        let camera = packed.camera
        let window = camera.bounds.applying(camera.transform.inverted())
        for id in layout.nodes.keys where !style.members.contains(id) {
            if let frame = frames[id] { frames[id] = Self.push(frame, outside: window) }
        }
        var routes: [String: [CGPoint]] = [:]
        let destinations = Dictionary(grouping: layout.edges.values, by: { $0.transition.fromId })
            .mapValues { Set($0.map { $0.transition.toId }) }
        for (id, edge) in layout.edges {
            let link = edge.transition
            guard let a = frames[link.fromId], let b = frames[link.toId],
                  let from = layout.nodes[link.fromId]?.frame, let to = layout.nodes[link.toId]?.frame,
                  a != from || b != to || style.members.contains(link.fromId) && style.members.contains(link.toId)
            else { continue }
            if link.fromId == link.toId {
                routes[id] = edge.points.map { $0.applying(CGAffineTransform(translationX: a.minX - from.minX, y: a.minY - from.minY)) }
            } else {
                let reverse = style.members.contains(link.fromId) && style.members.contains(link.toId)
                    && destinations[link.toId]?.contains(link.fromId) == true
                routes[id] = Self.route(from: a, to: b, offset: reverse ? 18 : 0)
            }
        }
        self.layout = CanvasLayout(projecting: layout, frames: frames, routes: routes, foreground: style.members)
        self.style = style
        self.camera = camera
    }

    private enum Lane {
        case left, right, top, bottom

        init(_ root: CGRect, _ neighbor: CGRect) {
            let x = neighbor.midX - root.midX, y = neighbor.midY - root.midY
            if abs(x) >= abs(y) { self = x < 0 ? .left : .right }
            else { self = y < 0 ? .top : .bottom }
        }

        func place(_ ids: [String], beside root: CGRect, frames: [String: CGRect]) -> [String: CGRect] {
            let horizontal = self == .top || self == .bottom
            let sorted = ids.compactMap { id in frames[id].map { (id, $0) } }.sorted { a, b in
                let x = horizontal ? a.1.midX : a.1.midY, y = horizontal ? b.1.midX : b.1.midY
                return x == y ? a.0 < b.0 : x < y
            }
            let gap = CanvasSpotlight.neighborGap
            let length = sorted.reduce(0) { $0 + (horizontal ? $1.1.width : $1.1.height) }
                + CGFloat(max(0, sorted.count - 1)) * gap
            var along = (horizontal ? root.midX : root.midY) - length / 2
            return Dictionary(uniqueKeysWithValues: sorted.map { id, frame in
                let origin: CGPoint
                switch self {
                case .left: origin = CGPoint(x: root.minX - gap - frame.width, y: along)
                case .right: origin = CGPoint(x: root.maxX + gap, y: along)
                case .top: origin = CGPoint(x: along, y: root.minY - gap - frame.height)
                case .bottom: origin = CGPoint(x: along, y: root.maxY + gap)
                }
                along += (horizontal ? frame.width : frame.height) + gap
                return (id, CGRect(origin: origin, size: frame.size))
            })
        }

        func separate(_ group: [String: CGRect], from fixed: [CGRect]) -> [String: CGRect] {
            let vertical = self == .top || self == .bottom
            let negative = self == .left || self == .top
            func outward(_ frame: CGRect) -> ClosedRange<CGFloat> {
                let low = vertical ? frame.minY : frame.minX
                let high = vertical ? frame.maxY : frame.maxX
                return negative ? -high ... -low : low ... high
            }
            let gap = CanvasSpotlight.neighborGap
            var blocked: [ClosedRange<CGFloat>] = []
            for card in group.values {
                for obstacle in fixed {
                    let crosses = vertical ? card.minX < obstacle.maxX && card.maxX > obstacle.minX
                        : card.minY < obstacle.maxY && card.maxY > obstacle.minY
                    guard crosses else { continue }
                    let a = outward(card), b = outward(obstacle)
                    blocked.append((b.lowerBound - a.upperBound - gap) ... (b.upperBound - a.lowerBound + gap))
                }
            }
            var distance: CGFloat = 0
            for interval in blocked.sorted(by: { $0.lowerBound < $1.lowerBound }) {
                if distance > interval.lowerBound && distance < interval.upperBound { distance = interval.upperBound }
            }
            let shift = negative ? -distance : distance
            return group.mapValues { $0.offsetBy(dx: vertical ? 0 : shift, dy: vertical ? shift : 0) }
        }
    }

    private static func push(_ frame: CGRect, outside window: CGRect) -> CGRect {
        let x = frame.midX - window.midX
        let deltaY = frame.midY - window.midY
        let y: CGFloat = x == 0 && deltaY == 0 ? 1 : deltaY
        let halfWidth = (window.width + frame.width) / 2 + pushMargin
        let halfHeight = (window.height + frame.height) / 2 + pushMargin
        let ratio = max(abs(x) / halfWidth, abs(y) / halfHeight)
        guard ratio < 1 else { return frame }
        return frame.offsetBy(dx: x / ratio - x, dy: y / ratio - y)
    }

    private static func route(from a: CGRect, to b: CGRect, offset: CGFloat) -> [CGPoint] {
        let dx = b.midX - a.midX, dy = b.midY - a.midY
        let horizontal = abs(dx) >= abs(dy)
        let sign: CGFloat = (horizontal ? dx : dy) >= 0 ? 1 : -1
        let start: CGPoint, end: CGPoint, c1: CGPoint, c2: CGPoint
        if horizontal {
            start = CGPoint(x: a.midX + sign * a.width / 2, y: a.midY + sign * min(offset, a.height / 4))
            end = CGPoint(x: b.midX - sign * (b.width / 2 + 3), y: b.midY + sign * min(offset, b.height / 4))
            let x = (start.x + end.x) / 2
            c1 = CGPoint(x: x, y: start.y); c2 = CGPoint(x: x, y: end.y)
        } else {
            start = CGPoint(x: a.midX + sign * min(offset, a.width / 4), y: a.midY + sign * a.height / 2)
            end = CGPoint(x: b.midX + sign * min(offset, b.width / 4), y: b.midY - sign * (b.height / 2 + 3))
            let y = (start.y + end.y) / 2
            c1 = CGPoint(x: start.x, y: y); c2 = CGPoint(x: end.x, y: y)
        }
        var points = [start]
        CanvasEdgeRouter.cubic(c1, c2, end, into: &points)
        return points
    }
}

struct CanvasGraphFrame {
    var layout: CanvasLayout
    let style: CanvasGraphStyle
    var camera: CanvasCamera

    func moving(_ id: String, by offset: CGPoint) -> Self {
        guard let frame = layout.nodes[id]?.frame else { return self }
        var routes: [String: [CGPoint]] = [:]
        for (key, edge) in layout.edges {
            let from = edge.transition.fromId == id, to = edge.transition.toId == id
            guard from || to, edge.points.count > 1 else { continue }
            routes[key] = edge.points.enumerated().map { index, point in
                let amount = CGFloat(index) / CGFloat(edge.points.count - 1)
                let weight = (from ? 1 - amount : 0) + (to ? amount : 0)
                return CGPoint(x: point.x + offset.x * weight, y: point.y + offset.y * weight)
            }
        }
        let moved = CanvasLayout(projecting: layout, frames: [id: frame.offsetBy(dx: offset.x, dy: offset.y)],
                                 routes: routes, foreground: style.members)
        return Self(layout: moved, style: style, camera: camera)
    }
}

struct CanvasGraphTransition {
    static let duration: TimeInterval = 0.3
    let from: CanvasGraphFrame
    var to: CanvasGraphFrame
    private let routes: [String: RouteMotion]

    init(from: CanvasGraphFrame, to: CanvasGraphFrame) {
        self.from = from
        self.to = to
        routes = to.layout.edges.compactMapValues { edge in
            let link = edge.transition
            guard let start = from.layout.edges[link.id]?.points, start != edge.points,
                  let source = from.layout.nodes[link.fromId]?.frame, let target = from.layout.nodes[link.toId]?.frame,
                  let nextSource = to.layout.nodes[link.fromId]?.frame, let nextTarget = to.layout.nodes[link.toId]?.frame
            else { return nil }
            return RouteMotion(from: start, to: edge.points, link: link,
                               startPort: RoutePort(from: start.first!, in: source, to: edge.points.first!, in: nextSource),
                               endPort: RoutePort(from: start.last!, in: target, to: edge.points.last!, in: nextTarget))
        }
    }

    func frame(elapsed: TimeInterval) -> CanvasGraphFrame {
        if elapsed <= 0, from.layout.snapshot == to.layout.snapshot { return from }
        if elapsed >= Self.duration { return to }
        let progress = Self.easeOut(max(0, elapsed / Self.duration))
        let frames = to.layout.nodes.mapValues { node -> CGRect in
            let end = node.frame
            guard let start = from.layout.nodes[node.page.id]?.frame else { return end }
            return CGRect(x: mix(start.minX, end.minX, progress), y: mix(start.minY, end.minY, progress),
                          width: mix(start.width, end.width, progress), height: mix(start.height, end.height, progress))
        }
        let points = routes.mapValues { $0.points(at: progress, frames: frames) }
        let layout = CanvasLayout(projecting: to.layout, frames: frames, routes: points,
                                  foreground: from.style.members.union(to.style.members))
        var camera = to.camera
        let a = from.camera.transform, b = to.camera.transform
        let zoom = mix(a.a, b.a, progress)
        camera.viewport = Viewport(center: CGPoint(x: (camera.bounds.midX - mix(a.tx, b.tx, progress)) / zoom,
                                                   y: (camera.bounds.midY - mix(a.ty, b.ty, progress)) / zoom), zoom: zoom)
        return CanvasGraphFrame(layout: layout, style: from.style.blended(to: to.style, progress: Float(progress)), camera: camera)
    }

    private static func easeOut(_ progress: CGFloat) -> CGFloat {
        // Solve x(t) for the CSS ease-out curve, then read y(t).
        var low: CGFloat = 0, high: CGFloat = 1
        for _ in 0..<14 {
            let t = (low + high) / 2
            if t * t * (1.74 * (1 - t) + t) < progress { low = t } else { high = t }
        }
        let t = (low + high) / 2
        return t * t * (3 - 2 * t)
    }

    private struct RouteMotion {
        let from: [CGPoint]
        let to: [CGPoint]
        let link: MapTransition
        let startPort: RoutePort
        let endPort: RoutePort

        init(from: [CGPoint], to: [CGPoint], link: MapTransition, startPort: RoutePort, endPort: RoutePort) {
            let a = Self.knots(from), b = Self.knots(to)
            let stops = Set(a + b).sorted()
            self.from = Self.sample(from, at: stops, knots: a)
            self.to = Self.sample(to, at: stops, knots: b)
            self.link = link
            self.startPort = startPort
            self.endPort = endPort
        }

        func points(at progress: CGFloat, frames: [String: CGRect]) -> [CGPoint] {
            var points = zip(from, to).map { a, b in CGPoint(x: mix(a.x, b.x, progress), y: mix(a.y, b.y, progress)) }
            guard let a = frames[link.fromId], let b = frames[link.toId], let oldStart = points.first, let oldEnd = points.last
            else { return points }
            let start = startPort.point(in: a, at: progress), end = endPort.point(in: b, at: progress)
            // Move the nearby samples with their port so a change of side never detaches the line.
            for index in points.indices {
                let fraction = CGFloat(index) / CGFloat(max(1, points.count - 1))
                let lead = max(0, 1 - fraction * 4), tail = max(0, fraction * 4 - 3)
                points[index].x += (start.x - oldStart.x) * lead + (end.x - oldEnd.x) * tail
                points[index].y += (start.y - oldStart.y) * lead + (end.y - oldEnd.y) * tail
            }
            return points
        }

        private static func knots(_ points: [CGPoint]) -> [CGFloat] {
            var stops: [CGFloat] = [0]
            for (a, b) in zip(points, points.dropFirst()) { stops.append(stops.last! + hypot(b.x - a.x, b.y - a.y)) }
            let length = stops.last!
            return stops.map { length > 0 ? $0 / length : 0 }
        }

        // Include every original vertex of both paths to retain both endpoint shapes exactly.
        private static func sample(_ points: [CGPoint], at stops: [CGFloat], knots: [CGFloat]) -> [CGPoint] {
            var index = 0
            return stops.map { stop in
                while index + 1 < knots.count && knots[index + 1] <= stop { index += 1 }
                guard index + 1 < knots.count else { return points[index] }
                let amount = (stop - knots[index]) / (knots[index + 1] - knots[index])
                let a = points[index], b = points[index + 1]
                return CGPoint(x: mix(a.x, b.x, amount), y: mix(a.y, b.y, amount))
            }
        }
    }

    private struct RoutePort {
        let angle: CGFloat
        let sweep: CGFloat
        let startScale: CGFloat
        let endScale: CGFloat

        init(from: CGPoint, in a: CGRect, to: CGPoint, in b: CGRect) {
            func normalized(_ point: CGPoint, in frame: CGRect) -> CGPoint {
                CGPoint(x: (point.x - frame.midX) / (frame.width / 2), y: (point.y - frame.midY) / (frame.height / 2))
            }
            let start = normalized(from, in: a), end = normalized(to, in: b)
            angle = atan2(start.y, start.x)
            let delta = atan2(end.y, end.x) - angle
            sweep = atan2(sin(delta), cos(delta))
            startScale = max(abs(start.x), abs(start.y))
            endScale = max(abs(end.x), abs(end.y))
        }

        func point(in frame: CGRect, at progress: CGFloat) -> CGPoint {
            let radians = angle + sweep * progress
            let x = cos(radians), y = sin(radians)
            let scale = mix(startScale, endScale, progress) / max(abs(x), abs(y))
            return CGPoint(x: frame.midX + x * scale * frame.width / 2, y: frame.midY + y * scale * frame.height / 2)
        }
    }
}

private func mix(_ from: CGFloat, _ to: CGFloat, _ progress: CGFloat) -> CGFloat {
    from + (to - from) * progress
}
