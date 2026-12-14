import Foundation

@MainActor
protocol InteractionCanvas: CanvasSurface {
    var interaction: InteractionLayer? { get set }
    var selectedTargetID: String? { get set }
}

protocol InteractionSource: MapSource {
    func observation(for selection: SelectionIntent) -> InteractionLayer?
}

struct CaptureFrame: Equatable, Sendable {
    let observationId: String
    let viewId: String
    let frameId: String
    let reference: String
}

struct InteractionLayer: Sendable {
    struct Action: Decodable, Identifiable, Sendable, Equatable {
        enum Availability: String, Decodable, Sendable { case available, blocked, unknown }
        let id: String
        let kind: String
        let evidence: String
        let availability: Availability
        let reason: String?
    }

    struct Target: Identifiable, Sendable {
        let id: String
        let name: String
        let actions: [Action]
        let path: [String]
        let visible: [CGRect]
        var stable = false
        var hitPoint: CGPoint?

        var isAvailable: Bool { actions.contains { $0.availability == .available } }
    }

    static func preferredTarget(at point: CGPoint, in regions: [(Target, CGRect)]) -> String? {
        let candidates = regions.filter { $0.1.contains(point) }
        return candidates.min { left, right in
            if left.0.stable != right.0.stable { return left.0.stable }
            if left.0.isAvailable != right.0.isAvailable { return left.0.isAvailable }
            if let leftHit = left.0.hitPoint, let rightHit = right.0.hitPoint {
                let leftDistance = hypot(point.x - leftHit.x, point.y - leftHit.y)
                let rightDistance = hypot(point.x - rightHit.x, point.y - rightHit.y)
                if leftDistance != rightDistance { return leftDistance < rightDistance }
            } else if (left.0.hitPoint == nil) != (right.0.hitPoint == nil) { return left.0.hitPoint != nil }
            return left.1.width * left.1.height < right.1.width * right.1.height
        }?.0.id
    }

    let selection: SelectionIntent
    let frame: CaptureFrame
    let logicalSize: CGSize
    let toPixels: CGAffineTransform
    let targets: [Target]
    var previewNotice: String? = nil

    func regions(for node: CanvasNode, selection current: SelectionIntent, capture: CaptureFrame?,
                 pixels: CGSize, camera: CanvasCamera) -> [(Target, CGRect)] {
        guard selection == current, current.kind == .surface, current.ids == [node.page.id],
              capture == frame, node.page.thumbnailRef == frame.reference,
              !frame.observationId.isEmpty, !frame.viewId.isEmpty, !frame.frameId.isEmpty,
              logicalSize.width > 0, logicalSize.height > 0, pixels.width > 0, pixels.height > 0,
              toPixels.a * toPixels.d != toPixels.b * toPixels.c,
              [logicalSize.width, logicalSize.height, pixels.width, pixels.height, toPixels.a, toPixels.b,
               toPixels.c, toPixels.d, toPixels.tx, toPixels.ty].allSatisfy(\.isFinite) else { return [] }
        let logical = CGRect(origin: .zero, size: logicalSize)
        let texture = CGRect(origin: .zero, size: pixels)
        let toWorld = CGAffineTransform(translationX: node.frame.minX, y: node.frame.minY)
            .scaledBy(x: node.frame.width / pixels.width, y: node.frame.height / pixels.height)
        return targets.flatMap { target in
            target.visible.compactMap { rect -> (Target, CGRect)? in
                guard !rect.isEmpty, !rect.isInfinite, rect.intersects(logical) else { return nil }
                let mapped = rect.intersection(logical).applying(toPixels).intersection(texture)
                guard !mapped.isEmpty else { return nil }
                let region = mapped.applying(toWorld).applying(camera.transform).intersection(camera.bounds)
                guard !region.isEmpty else { return nil }
                var projected = target
                projected.hitPoint = target.hitPoint?.applying(toPixels).applying(toWorld).applying(camera.transform)
                return (projected, region)
            }
        }
    }
}
