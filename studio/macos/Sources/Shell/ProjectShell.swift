import SwiftUI

enum Resource: String, CaseIterable, Identifiable {
    case map = "App Map", explore = "Explore", changes = "Changes", files = "Project Files", tests = "Tests", users = "Virtual Users", history = "History", cloud = "Cloud"
    case data = "Test Data", devices = "Devices", flows = "Flows"
    static let workspaces: [Resource] = [.files, .map, .explore, .devices, .data, .flows, .tests, .changes, .history, .users]
    var id: Self { self }

    var icon: String {
        switch self {
        case .map: "map"
        case .explore: "figure.walk"
        case .changes: "doc.badge.plus"
        case .files: "folder"
        case .tests: "diamond"
        case .users: "person.2"
        case .history: "clock"
        case .cloud: "cloud"
        case .data: "cylinder"
        case .devices: "iphone"
        case .flows: "point.3.connected.trianglepath.dotted"
        }
    }
}

struct ProjectInfo {
    let name: String
    let branch: String
}

@MainActor @Observable
final class ProjectShell {
    var project: ProjectInfo
    private(set) var source: any MapSource
    let canvas: any CanvasSurface
    private(set) var snapshot: MapSnapshot
    private(set) var mapViewMode = MapViewMode.normal
    let browser = ResourceBrowser()
    var resource = Resource.map {
        didSet { if resource != .map { interactionActive = false } }
    }
    var actions: [MapAction]
    var notice: String?
    var interactionActive = false {
        didSet {
            (canvas as? any InteractionCanvas)?.interaction = interactionActive ? observation : nil
            if !interactionActive { selectedTargetID = nil }
        }
    }
    private(set) var observation: InteractionLayer?
    private(set) var selectedTargetID: String? {
        didSet { (canvas as? any InteractionCanvas)?.selectedTargetID = selectedTargetID }
    }

    func receiveObservation(_ layer: InteractionLayer?, for pending: InspectorRequest) {
        guard pending == request, selection.kind == .surface,
              layer == nil || layer?.selection == selection else { return }
        observation = layer
        interactionActive = false
    }

    func selectInteractionTarget(_ id: String) {
        guard resource == .map, interactionActive, observation?.targets.contains(where: { $0.id == id }) == true
        else { return }
        selectedTargetID = id
    }

    func fitMap() {
        needsReveal = false
        canvas.perform(.fit)
        browsing = viewport
    }

    func setMapViewMode(_ mode: MapViewMode) {
        guard mapViewMode != mode else { return }
        mapViewMode = mode
        needsReveal = false
        if mode == .spotlight && selectedPage != nil { followingAgent = false }
        canvas.perform(.viewMode(mode))
    }

    func locateTransition(_ id: String) {
        guard selection.kind == .path || selection.kind == .transition, selection.ids.contains(id),
              let edge = snapshot.transitions.first(where: { $0.id == id }) else { return }
        canvas.perform(.reveal(edge.toId))
    }

    private(set) var inspectorVisible = false

    func showInspector() {
        guard resource == .map, selection.kind != .none else { return }
        inspectorVisible = true
        if mapViewMode == .normal, let page = selectedPage {
            needsReveal = true
            canvas.perform(.reveal(page.id))
        }
    }

    func closeInspector() {
        inspectorVisible = false
        interactionActive = false
        canvas.view.window?.makeFirstResponder(canvas.view)
    }

    private(set) var selection: SelectionIntent
    private(set) var request: InspectorRequest?
    private(set) var details: InspectorDetails? {
        didSet { (canvas as? any PageLabelCanvas)?.selectedRoute = details?.route }
    }
    private(set) var inspectionError: String?
    private(set) var anchor: SelectionAnchor?
    private(set) var zoomPercent = 100.0
    @ObservationIgnored private(set) var viewport: Viewport?
    @ObservationIgnored private var browsing: Viewport?
    @ObservationIgnored private var needsReveal = false

    init(project: ProjectInfo, source: any MapSource, canvas: any CanvasSurface,
         actions: [MapAction] = []) {
        self.project = project
        self.source = source
        self.canvas = canvas
        self.actions = actions
        snapshot = source.snapshot
        selection = source.snapshot.selection(.none)
        canvas.onEvent = { [weak self] event in self?.receive(event) }
        if let menuCanvas = canvas as? any ContextMenuCanvas {
            installMapCommands(on: menuCanvas)
        }
        canvas.update(snapshot: snapshot, selection: selection)
    }

    private(set) var followingAgent = false
    var agentTarget: MapSurface? { snapshot.surfaces.first { $0.exploring == true } }
    func toggleFollow() {
        followingAgent.toggle()
        if followingAgent && mapViewMode == .spotlight { setMapViewMode(.normal) }
        if followingAgent, let page = agentTarget { canvas.perform(.follow(page.id)) }
    }

    func restore(_ state: WorkspaceState) {
        let candidate = snapshot.selection(state.kind, ids: state.ids)
        guard candidate.isValid(in: snapshot) else { fitMap(); return }
        selection = candidate
        inspectorVisible = state.inspector && candidate.kind != .none
        resetInspection()
        canvas.update(snapshot: snapshot, selection: candidate)
        if let position = state.viewport, position.isValid {
            viewport = position
            canvas.perform(.restore(position))
        }
    }

    func replaceMap(_ next: ProjectMap) {
        source = next
        snapshot = next.snapshot
        let updated = snapshot.selection(selection.kind, ids: selection.ids)
        selection = updated.isValid(in: snapshot) ? updated : snapshot.selection(.none)
        anchor = nil
        resetInspection()
        canvas.update(snapshot: snapshot, selection: selection)
        if followingAgent, let page = agentTarget { canvas.perform(.follow(page.id)) }
    }

    var selectedPage: MapSurface? {
        guard selection.kind == .surface else { return nil }
        return snapshot.surfaces.first { $0.id == selection.ids.first }
    }

    func title(for id: String) -> String {
        snapshot.surfaces.first { $0.id == id }?.title ?? id
    }

    func selectPage(_ id: String) {
        select(snapshot.selection(.surface, ids: [id]))
    }

    func select(_ intent: SelectionIntent, reveal: Bool = true) {
        guard resource == .map, intent.isValid(in: snapshot) else { return }
        let reveal = reveal && mapViewMode == .normal
        let leavingSpotlight = mapViewMode == .spotlight && selection.kind == .surface && intent.kind != .surface
        if intent == selection {
            if reveal, let page = selectedPage {
                needsReveal = true
                canvas.perform(.reveal(page.id))
            }
            return
        }
        if selection.kind == .none { browsing = viewport }
        selection = intent
        if mapViewMode == .spotlight && intent.kind == .surface { followingAgent = false }
        notice = nil
        interactionActive = false
        observation = nil
        anchor = nil
        resetInspection()
        needsReveal = reveal && selectedPage != nil
        canvas.update(snapshot: snapshot, selection: selection)
        if reveal, let page = selectedPage {
            canvas.perform(.reveal(page.id))
        } else if selection.kind == .none {
            if !leavingSpotlight, mapViewMode == .normal, let browsing { canvas.perform(.restore(browsing)) }
            browsing = nil
            canvas.view.window?.makeFirstResponder(canvas.view)
        }
    }

    func resetInspection() {
        if selection.kind == .none { inspectorVisible = false }
        details = nil
        inspectionError = nil
        request = selection.kind == .none ? nil : InspectorRequest(selection: selection, requestId: UUID().uuidString)
        if let source = source as? any InteractionSource, let request {
            receiveObservation(source.observation(for: selection), for: request)
        }
    }

    func inspect(_ pending: InspectorRequest) async {
        do {
            let reply = try await source.inspect(pending)
            guard request == pending, !Task.isCancelled else { return }
            guard reply.request == pending else {
                inspectionError = "Details did not match this selection."
                return
            }
            details = reply
        } catch {
            if request == pending && !Task.isCancelled { inspectionError = error.localizedDescription }
        }
    }

    func escape() {
        if notice != nil { notice = nil }
        else if resource != .map { resource = .map }
        else if interactionActive { interactionActive = false }
        else if inspectorVisible { closeInspector() }
        else { select(snapshot.selection(.none)) }
    }

    func canvasResized() {
        if mapViewMode == .normal, needsReveal, let page = selectedPage { canvas.perform(.reveal(page.id)) }
    }

    private func receive(_ event: CanvasEvent) {
        switch event {
        case .select(let intent):
            if intent.kind == .none && (notice != nil || interactionActive) { escape() }
            else { select(intent, reveal: inspectorVisible) }
        case .inspect(let intent):
            guard intent.kind != .none, intent.isValid(in: snapshot) else { return }
            select(intent, reveal: false)
            showInspector()
        case .selectInteractionTarget(let id):
            selectInteractionTarget(id)
        case .viewport(let position, let userInitiated):
            updateViewport(position, userInitiated: userInitiated, spotlight: false)
        case .spotlightViewport(let position, let userInitiated):
            updateViewport(position, userInitiated: userInitiated, spotlight: true)
        case .anchor(let value):
            guard let value else {
                if anchor != nil { anchor = nil }
                return
            }
            guard selection.ids.first == value.id else { return }
            let visible = value.isVisible ? value : nil
            if anchor != visible { anchor = visible }
        }
    }

    private func updateViewport(_ position: Viewport, userInitiated: Bool, spotlight: Bool) {
        guard position.isValid else { return }
        if !spotlight { viewport = position }
        let percent = (position.zoom * 100).rounded()
        if zoomPercent != percent { zoomPercent = percent }
        if userInitiated {
            followingAgent = false
            if !spotlight { browsing = position }
            needsReveal = false
        }
    }
}
