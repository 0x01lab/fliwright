import Foundation

struct CanvasEdge: Sendable {
    let transition: MapTransition
    // The renderer and the hit tester share one tessellation, including on the minimap.
    let points: [CGPoint]
    var bounds: CGRect {
        points.reduce(CGRect.null) { $0.union(CGRect(origin: $1, size: .zero)) }.insetBy(dx: -1, dy: -1)
    }

    let secondary: Bool
    var focusOnly = false
    var structural = false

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
