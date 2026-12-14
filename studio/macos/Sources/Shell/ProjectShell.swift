import SwiftUI

enum Resource: String, CaseIterable, Identifiable {
    case map = "App Map", files = "Project Files", tests = "Tests", history = "History", cloud = "Cloud"
    var id: Self { self }

    var icon: String {
        switch self {
        case .map: "map"
        case .files: "folder"
        case .tests: "diamond"
        case .history: "clock"
        case .cloud: "cloud"
        }
    }
}

struct ProjectInfo {
    let name: String
    let branch: String
    let group: (MapSurface) -> String
}

@MainActor @Observable
final class ProjectShell {
    let project: ProjectInfo
    let source: any MapSource
    let canvas: any CanvasSurface
    let snapshot: MapSnapshot
    var devices: [String]
    var device: String?
    var resource = Resource.map {
        didSet { if resource != .map { interactionActive = false } }
    }
    var filter = ""
    var collapsed: Set<String> = []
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

    func locateTransition(_ id: String) {
        guard selection.kind == .path || selection.kind == .transition, selection.ids.contains(id),
              let edge = snapshot.transitions.first(where: { $0.id == id }) else { return }
        canvas.perform(.reveal(edge.toId))
    }

    private(set) var selection: SelectionIntent
    private(set) var request: InspectorRequest?
    private(set) var details: InspectorDetails?
    private(set) var inspectionError: String?
    private(set) var anchor: SelectionAnchor?
    private(set) var zoomPercent = 100.0
    @ObservationIgnored private(set) var viewport: Viewport?
    @ObservationIgnored private var browsing: Viewport?
    @ObservationIgnored private var needsReveal = false

    init(project: ProjectInfo, source: any MapSource, canvas: any CanvasSurface,
         devices: [String] = [], actions: [MapAction] = []) {
        self.project = project
        self.source = source
        self.canvas = canvas
        self.devices = devices
        self.actions = actions
        snapshot = source.snapshot
        selection = source.snapshot.selection(.none)
        canvas.onEvent = { [weak self] event in self?.receive(event) }
        if let menuCanvas = canvas as? any ContextMenuCanvas {
            installMapCommands(on: menuCanvas)
        }
        canvas.update(snapshot: snapshot, selection: selection)
    }

    var groups: [(name: String, pages: [MapSurface])] {
        let query = filter.trimmingCharacters(in: .whitespacesAndNewlines)
        let matches = snapshot.surfaces.filter {
            query.isEmpty || $0.title.localizedCaseInsensitiveContains(query) ||
                project.group($0).localizedCaseInsensitiveContains(query)
        }
        let grouped = Dictionary(grouping: matches, by: project.group)
        var seen = Set<String>()
        return matches.map(project.group).filter { seen.insert($0).inserted }.map { ($0, grouped[$0] ?? []) }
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

    var selectedPageIDs: Set<String> {
        get { Set(selection.ids).intersection(snapshot.surfaces.map(\.id)) }
        set {
            guard !newValue.isEmpty, newValue != selectedPageIDs else { return }
            let ids = snapshot.surfaces.map(\.id).filter(newValue.contains)
            select(snapshot.selection(ids.count == 1 ? .surface : .multiple, ids: ids))
        }
    }

    func select(_ intent: SelectionIntent, reveal: Bool = true) {
        guard resource == .map, intent.isValid(in: snapshot) else { return }
        if intent == selection {
            if reveal, let page = selectedPage {
                needsReveal = true
                canvas.perform(.reveal(page.id))
            }
            return
        }
        if selection.kind == .none { browsing = viewport }
        selection = intent
        notice = nil
        interactionActive = false
        observation = nil
        anchor = nil
        resetInspection()
        needsReveal = reveal && selectedPage != nil
        canvas.update(snapshot: snapshot, selection: selection)
        if let page = selectedPage {
            collapsed.remove(project.group(page))
            if !groups.contains(where: { $0.pages.contains(page) }) { filter = "" }
            if reveal { canvas.perform(.reveal(page.id)) }
        } else if selection.kind == .none {
            if let browsing { canvas.perform(.restore(browsing)) }
            browsing = nil
            canvas.view.window?.makeFirstResponder(canvas.view)
        }
    }

    func resetInspection() {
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
        else { select(snapshot.selection(.none)) }
    }

    func canvasResized() {
        if needsReveal, let page = selectedPage { canvas.perform(.reveal(page.id)) }
    }

    private func receive(_ event: CanvasEvent) {
        switch event {
        case .select(let intent):
            if intent.kind == .none && (notice != nil || interactionActive) { escape() }
            else { select(intent) }
        case .selectInteractionTarget(let id):
            selectInteractionTarget(id)
        case .viewport(let position, let userInitiated):
            guard position.isValid else { return }
            viewport = position
            let percent = (position.zoom * 100).rounded()
            if zoomPercent != percent { zoomPercent = percent }
            if userInitiated {
                browsing = position
                needsReveal = false
            }
        case .anchor(let value):
            guard let value else {
                if anchor != nil { anchor = nil }
                return
            }
            guard selectedPage?.id == value.id else { return }
            let visible = value.isVisible ? value : nil
            if anchor != visible { anchor = visible }
        }
    }
}
