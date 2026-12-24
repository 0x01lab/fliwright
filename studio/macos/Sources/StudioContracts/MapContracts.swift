import AppKit

struct MapNavigation: Codable, Equatable, Sendable {
    enum Role: String, Codable, Sendable { case tab, child }
    let role: Role
    let index: Int
    let parent: String?
}

struct MapCapture: Codable, Equatable, Sendable {
    let pixelWidth, pixelHeight: Int
    var deviceName, platform: String?
    var viewportWidth, viewportHeight: Double?

    var displaySize: CGSize? {
        guard pixelWidth > 0, pixelHeight > 0 else { return nil }
        let scale = 420 / CGFloat(max(pixelWidth, pixelHeight))
        return CGSize(width: CGFloat(pixelWidth) * scale, height: CGFloat(pixelHeight) * scale)
    }
}

struct MapSurface: Codable, Equatable, Identifiable, Sendable {
    let id: String
    let title: String
    var thumbnailRef: String? = nil
    var capture: MapCapture? = nil
    var widgets: [String]? = nil
    var exploring: Bool? = nil
    var stale: Bool? = nil
    var navigation: MapNavigation? = nil
}

struct MapTransition: Codable, Equatable, Identifiable, Sendable {
    let id: String
    let fromId: String
    let toId: String
    enum Status: String, Codable, Sendable { case candidate, recheck }
    var status: Status? = nil
    var isReturn: Bool? = nil
}

enum MapError: Error {
    case invalidSnapshot, invalidSelection, invalidFixture
}

struct MapSnapshot: Codable, Equatable, Sendable {
    let projectId: String
    let revision: Int
    let surfaces: [MapSurface]
    let transitions: [MapTransition]

    func validate() throws {
        let nodes = Set(surfaces.map(\.id))
        let ids = nodes.union(transitions.map(\.id))
        guard !projectId.isEmpty, revision >= 0, !ids.contains(""),
              ids.count == surfaces.count + transitions.count,
              transitions.allSatisfy({ nodes.contains($0.fromId) && nodes.contains($0.toId) })
        else { throw MapError.invalidSnapshot }
    }

    func selection(_ kind: SelectionIntent.Kind, ids: [String] = []) -> SelectionIntent {
        SelectionIntent(projectId: projectId, revision: revision, kind: kind, ids: ids)
    }
}

struct SelectionIntent: Codable, Equatable, Sendable {
    enum Kind: String, Codable, Sendable {
        case none, surface, transition, path, multiple
    }

    let projectId: String
    let revision: Int
    let kind: Kind
    let ids: [String]

    func isValid(in snapshot: MapSnapshot) -> Bool {
        guard projectId == snapshot.projectId, revision == snapshot.revision else { return false }
        switch kind {
        case .none:
            return ids.isEmpty
        case .surface:
            return ids.count == 1 && snapshot.surfaces.contains { $0.id == ids.first }
        case .transition:
            return ids.count == 1 && snapshot.transitions.contains { $0.id == ids.first }
        case .path:
            let edges = ids.compactMap { id in snapshot.transitions.first { $0.id == id } }
            return !ids.isEmpty && edges.count == ids.count &&
                zip(edges, edges.dropFirst()).allSatisfy { $0.toId == $1.fromId }
        case .multiple:
            let known = Set(snapshot.surfaces.map(\.id) + snapshot.transitions.map(\.id))
            return ids.count > 1 && Set(ids).count == ids.count && known.isSuperset(of: ids)
        }
    }
}

struct Viewport: Codable, Equatable, Sendable {
    let center: CGPoint
    let zoom: CGFloat

    var isValid: Bool { center.x.isFinite && center.y.isFinite && zoom.isFinite && zoom > 0 }
}

struct SelectionAnchor: Equatable, Sendable {
    let id: String
    let rect: CGRect
    let isVisible: Bool
}

struct InspectorRequest: Codable, Equatable, Sendable {
    let selection: SelectionIntent
    let requestId: String
}

struct InspectorDetails: Codable, Equatable, Sendable {
    let request: InspectorRequest
    let route: String?
    let state: String?
    let scenario: String?
    let incoming: [MapTransition]
    let outgoing: [MapTransition]
    let evidenceRefs: [String]
    let testRefs: [String]
}

struct ActionDescriptor: Equatable, Identifiable, Sendable {
    enum Placement: Sendable { case nearby, more }
    enum Availability: Equatable, Sendable { case enabled, disabled(reason: String), hidden }

    let id: String
    let title: String
    let icon: String
    let placement: Placement
    let availability: Availability
}

protocol MapSource: Sendable {
    var snapshot: MapSnapshot { get }
    func inspect(_ request: InspectorRequest) async throws -> InspectorDetails
}

enum MapViewMode: String, CaseIterable, Identifiable, Sendable {
    case normal = "Normal", emphasize = "Emphasize", spotlight = "Spotlight"
    var id: Self { self }
}

enum CanvasCommand: Equatable, Sendable {
    case fit, restore(Viewport), reveal(String), follow(String), focusSelection, zoomBy(CGFloat)
    case viewMode(MapViewMode)
}

enum CanvasEvent: Equatable, Sendable {
    case select(SelectionIntent)
    case inspect(SelectionIntent)
    case selectInteractionTarget(String)
    case viewport(Viewport, userInitiated: Bool)
    case spotlightViewport(Viewport, userInitiated: Bool)
    case anchor(SelectionAnchor?)
}

@MainActor
protocol CanvasSurface: AnyObject {
    var view: NSView { get }
    var onEvent: ((CanvasEvent) -> Void)? { get set }
    func update(snapshot: MapSnapshot, selection: SelectionIntent)
    func perform(_ command: CanvasCommand)
}

@MainActor
protocol PageLabelCanvas: CanvasSurface {
    var selectedRoute: String? { get set }
}

@MainActor
protocol ContextMenuCanvas: CanvasSurface {
    var menuForHit: ((SelectionIntent) -> NSMenu?)? { get set }
}
