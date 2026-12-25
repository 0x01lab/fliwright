import MetalKit

@MainActor
final class MetalCanvas: MTKView, InteractionCanvas, ContextMenuCanvas, PageLabelCanvas {
    var view: NSView { self }
    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { true }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    var menuForHit: ((SelectionIntent) -> NSMenu?)?
    var onEvent: ((CanvasEvent) -> Void)?
    let renderer: CanvasRenderer
    private let frames: [String: CGRect]
    private(set) var scene: CanvasLayout?
    private(set) var camera = CanvasCamera(size: .zero)
    private var graphMode = MapViewMode.normal
    private var spotlightRoot: String?
    private var graphFrame: CanvasGraphFrame?
    private var graphTransition: CanvasGraphTransition?
    private var graphStartedAt: TimeInterval?
    private var graphCameraHeld = false
    private var graphDisplayPending = false
    private var spotlightDrag = false
    private var spotlightOffset = CGPoint.zero
    private var presentedGraph: CanvasGraphFrame?
    var presentedLayout: CanvasLayout? { presentedGraph?.layout ?? scene }
    private var presentingSpotlight: Bool { spotlightRoot != nil || graphTransition != nil }
    private var selection: SelectionIntent?
    private var job: Task<Void, Never>?
    private var autoFit = true
    private var pendingReveal: (id: String, follow: Bool)?
    private var origin: CGPoint?
    private var previous: CGPoint?
    private var box: CGRect?
    private var tracking: NSTrackingArea?
    private var pointer: CGPoint?
    private(set) var hoveredID: String?
    var selectedRoute: String? { didSet { needsDisplay = true } }
    private var dragging = false
    private var boxing = false
    private var hotspots: [(InteractionLayer.Target, CGRect)] = []
    var interaction: InteractionLayer? { didSet { hotspots = []; needsDisplay = true } }
    var selectedTargetID: String? { didSet { needsDisplay = true } }

    init(assets: CanvasAssets) throws {
        renderer = try CanvasRenderer(assets: assets)
        frames = assets.frames
        super.init(frame: .zero, device: renderer.device)
        isPaused = true
        enableSetNeedsDisplay = true
        colorPixelFormat = .bgra8Unorm
        setAccessibilityLabel("App Map")
    }

    required init(coder: NSCoder) { fatalError("Use init(assets:)") }

    func update(snapshot: MapSnapshot, selection: SelectionIntent) {
        guard selection.isValid(in: snapshot) else { return }
        if self.selection != selection {
            selectedRoute = nil
            interaction = nil
            pendingReveal = nil
            if selection.kind != .none { autoFit = false }
        }
        self.selection = selection
        job?.cancel()
        if scene?.snapshot == snapshot {
            updateGraphView()
            return
        }
        let prior = scene
        let fixed = frames
        job = Task { [weak self] in
            let layout = await Task.detached(priority: .userInitiated) {
                CanvasLayout(snapshot, fixed: fixed, previous: prior)
            }.value
            guard !Task.isCancelled, let self else { return }
            let sameGeometry = self.scene?.identity == layout.identity
            self.scene = layout
            if sameGeometry {
                // Live captures replace page content while the geometry keeps moving.
                if let frame = self.graphFrame {
                    var updated = frame
                    updated.layout = CanvasLayout(snapshot, previous: frame.layout)
                    self.setGraphFrame(updated)
                }
                if let frame = self.graphTransition?.to {
                    self.graphTransition?.to.layout = CanvasLayout(snapshot, previous: frame.layout)
                }
            } else if prior == nil && self.autoFit {
                self.camera.fit(layout.bounds)
            }
            self.updateGraphView(recompute: !sameGeometry)
        }
    }

    override func layout() {
        super.layout()
        guard bounds.size != camera.size, !bounds.isEmpty else { return }
        camera.size = bounds.size
        updateGraphView(recompute: true)
    }

    private func refresh() {
        guard let scene, !camera.bounds.isEmpty else { return }
        if !presentingSpotlight {
            if autoFit { camera.fit(scene.bounds) }
            if let target = pendingReveal, let node = scene.nodes[target.id] {
                if target.follow { camera.fit(node.bounds, maximumZoom: 1.05) }
                else { camera.reveal(node.bounds) }
            }
        }
        changed()
    }

    private func setGraphFrame(_ frame: CanvasGraphFrame?) {
        graphFrame = frame
        if let frame, let id = spotlightRoot, spotlightOffset != .zero {
            presentedGraph = frame.moving(id, by: spotlightOffset)
        } else {
            presentedGraph = frame
        }
    }

    private func updateGraphView(recompute: Bool = false) {
        guard let scene, let selection, selection.isValid(in: scene.snapshot), !camera.bounds.isEmpty else { return }
        let page = selection.kind == .surface ? selection.ids.first : nil
        let root = graphMode == .spotlight ? page : nil
        let style = graphMode == .normal ? CanvasGraphStyle() : page.map { CanvasGraphStyle(layout: scene, root: $0) } ?? .init()
        guard root != nil || presentingSpotlight else {
            setGraphFrame(style.members.isEmpty ? nil : CanvasGraphFrame(layout: scene, style: style, camera: camera))
            refresh()
            return
        }
        guard recompute || root != spotlightRoot || (graphTransition?.to.style ?? graphFrame?.style) != style else {
            changed()
            return
        }

        let rootChanged = root != spotlightRoot
        var start = (rootChanged ? presentedGraph : graphFrame) ?? CanvasGraphFrame(layout: scene, style: .init(), camera: camera)
        start.camera = camera
        if rootChanged { spotlightOffset = .zero }
        spotlightRoot = root
        autoFit = false
        pendingReveal = nil
        let target: CanvasGraphFrame
        if let root, let spotlight = CanvasSpotlight(layout: scene, root: root, camera: camera, rootOffset: spotlightOffset) {
            target = CanvasGraphFrame(layout: spotlight.layout, style: spotlight.style, camera: spotlight.camera)
        } else {
            var fitted = camera
            fitted.fitGraph(scene.bounds, padding: CanvasSpotlight.fullMapPadding)
            target = CanvasGraphFrame(layout: scene, style: style, camera: fitted)
        }
        graphStartedAt = nil
        graphCameraHeld = false
        if NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
            graphTransition = nil
            camera = target.camera
            setGraphFrame(target.style.members.isEmpty ? nil : target)
        } else {
            // Replace the entire job synchronously. Its source is the last frame drawn.
            let transition = CanvasGraphTransition(from: start, to: target)
            graphTransition = transition
            setGraphFrame(transition.frame(elapsed: 0))
        }
        changed()
    }

    private func advanceGraph(at time: TimeInterval) {
        guard let transition = graphTransition else { return }
        if graphStartedAt == nil { graphStartedAt = time }
        let elapsed = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
            ? CanvasGraphTransition.duration : time - (graphStartedAt ?? time)
        let complete = elapsed >= CanvasGraphTransition.duration
        let frame = transition.frame(elapsed: elapsed)
        if !graphCameraHeld { camera = frame.camera }
        if complete { graphTransition = nil }
        setGraphFrame(complete && frame.style.members.isEmpty ? nil : frame)
        if complete && pendingReveal != nil { refresh() }
        else { changed(invalidate: false) }
    }

    func perform(_ command: CanvasCommand) {
        switch command {
        case .fit:
            pendingReveal = nil
            if presentingSpotlight { updateGraphView(recompute: true); return }
            autoFit = true
            refresh()
        case .restore(let position):
            guard !presentingSpotlight, position.isValid else { return }
            pendingReveal = nil
            autoFit = false
            camera.viewport = position
            changed()
        case .reveal(let id), .follow(let id):
            if spotlightRoot != nil { return }
            pendingReveal = (id, command == .follow(id))
            autoFit = false
            refresh()
        case .focusSelection:
            guard let scene = presentedLayout, let selection, selection.isValid(in: scene.snapshot),
                  bounds.width > 48, bounds.height > 180 else { return }
            let rect = scene.bounds(for: selection)
            guard !rect.isEmpty else { return }
            camera.fit(rect, maximumZoom: 4)
            changed(user: true)
        case .zoomBy(let factor):
            camera.zoom(by: factor, at: CGPoint(x: bounds.midX, y: bounds.midY))
            changed(user: true)
        case .viewMode(let mode):
            guard graphMode != mode else { return }
            graphMode = mode
            updateGraphView()
        }
    }

    private func changed(user: Bool = false, invalidate: Bool = true) {
        if user {
            pendingReveal = nil
            autoFit = false
            graphCameraHeld = graphTransition != nil
        }
        hotspots = []
        updateHover(pointer)
        if invalidate { needsDisplay = true }
        let position = camera.viewport
        onEvent?(presentingSpotlight ? .spotlightViewport(position, userInitiated: user) : .viewport(position, userInitiated: user))
        guard let selection, let id = selection.ids.first, let scene = presentedLayout,
              selection.isValid(in: scene.snapshot) else {
            onEvent?(.anchor(nil))
            return
        }
        let rect = scene.bounds(for: selection).applying(camera.transform)
        onEvent?(.anchor(SelectionAnchor(id: id, rect: rect, isVisible: bounds.intersects(rect))))
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        defer { scheduleGraphDisplay() }
        guard let scene, let selection, scene.snapshot.projectId == selection.projectId,
              scene.snapshot.revision == selection.revision, let drawable = currentDrawable else { return }
        advanceGraph(at: ProcessInfo.processInfo.systemUptime)
        let rendered = renderer.render(to: drawable.texture, layout: scene, camera: camera, selection: selection,
                                       hoveredID: hoveredID, selectedRoute: selectedRoute,
                                       box: box, layer: interaction, selectedTargetID: selectedTargetID,
                                       drawable: drawable, light: effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .aqua,
                                       presentation: presentedGraph) { [weak self] in
            self?.needsDisplay = true
        }
        if renderer.animating && window != nil {
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.0 / 30) { [weak self] in self?.needsDisplay = true }
        }
        hotspots = rendered == nil ? [] : renderer.regions
    }

    private func scheduleGraphDisplay() {
        guard graphTransition != nil, window != nil, !graphDisplayPending else { return }
        graphDisplayPending = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.0 / 60) { [weak self] in
            guard let self else { return }
            self.graphDisplayPending = false
            if self.graphTransition != nil { self.needsDisplay = true }
        }
    }

    func interactionTarget(at point: CGPoint) -> String? {
        guard !camera.miniMap.contains(point) else { return nil }
        return InteractionLayer.preferredTarget(at: point, in: hotspots)
    }

    private func location(_ event: NSEvent) -> CGPoint { convert(event.locationInWindow, from: nil) }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let tracking { removeTrackingArea(tracking) }
        let area = NSTrackingArea(rect: .zero, options: [.activeInKeyWindow, .inVisibleRect, .mouseMoved, .mouseEnteredAndExited],
                                  owner: self, userInfo: nil)
        addTrackingArea(area)
        tracking = area
    }

    private func updateHover(_ point: CGPoint?) {
        pointer = point
        var id: String?
        if let point, bounds.contains(point), !camera.miniMap.contains(point), let scene = presentedLayout {
            let world = camera.world(point)
            let area = CGRect(origin: world, size: .zero).insetBy(dx: -0.5, dy: -0.5)
            id = scene.visible(in: area).last { scene.nodes[$0]?.frame.contains(world) == true }
        }
        if hoveredID != id {
            hoveredID = id
            needsDisplay = true
        }
    }

    override func mouseEntered(with event: NSEvent) { updateHover(location(event)) }
    override func mouseMoved(with event: NSEvent) { updateHover(location(event)) }
    override func mouseExited(with event: NSEvent) { updateHover(nil) }

    override func scrollWheel(with event: NSEvent) {
        let scale: CGFloat = event.hasPreciseScrollingDeltas ? 1 : 12
        if event.modifierFlags.contains(.command) {
            camera.zoom(by: exp(event.scrollingDeltaY * scale / 240), at: location(event))
        } else {
            camera.pan(CGPoint(x: event.scrollingDeltaX * scale, y: event.scrollingDeltaY * scale))
        }
        changed(user: true)
    }

    override func magnify(with event: NSEvent) {
        camera.zoom(by: 1 + event.magnification, at: location(event))
        changed(user: true)
    }

    private func navigate(_ point: CGPoint) {
        guard let scene, !scene.bounds.isEmpty else { return }
        let center = point.applying(camera.overview(scene.bounds).inverted())
        camera.viewport = Viewport(center: CGPoint(x: min(max(center.x, scene.bounds.minX), scene.bounds.maxX),
                                                  y: min(max(center.y, scene.bounds.minY), scene.bounds.maxY)),
                                   zoom: camera.viewport.zoom)
        changed(user: true)
    }

    private func hit(at point: CGPoint, extending: Bool = false) -> SelectionIntent? {
        guard let scene = presentedLayout, let selection, scene.snapshot.projectId == selection.projectId,
              scene.snapshot.revision == selection.revision, !camera.miniMap.contains(point) else { return nil }
        let zoom = camera.viewport.zoom
        return scene.hit(camera.world(point), tolerance: 6 / zoom, zoom: zoom,
                         focus: selection.kind == .surface ? selection.ids.first : nil,
                         extending: extending ? selection : nil)
    }

    override func menu(for event: NSEvent) -> NSMenu? {
        guard let intent = hit(at: location(event)) else { return nil }
        return menuForHit?(intent)
    }

    override func mouseDown(with event: NSEvent) {
        // AppKit can also deliver title bar drags to the full-size canvas underneath.
        // Choose the owner on mouse-down so a pan can continue across the toolbar.
        if let window, !window.contentLayoutRect.contains(event.locationInWindow) { return }
        window?.makeFirstResponder(self)
        let point = location(event)
        updateHover(nil)
        origin = point
        previous = point
        boxing = event.modifierFlags.contains(.shift)
        dragging = camera.miniMap.contains(point)
        spotlightDrag = !boxing && !dragging && spotlightRoot.map { hit(at: point)?.ids == [$0] } == true
        if dragging { navigate(point) }
    }

    override func mouseDragged(with event: NSEvent) {
        guard let origin, let previous else { return }
        let point = location(event)
        guard dragging || hypot(point.x - origin.x, point.y - origin.y) > 3 else { return }
        dragging = true
        if camera.miniMap.contains(origin) { navigate(point) }
        else if boxing {
            box = CGRect(x: origin.x, y: origin.y, width: point.x - origin.x, height: point.y - origin.y).standardized
            needsDisplay = true
        } else {
            if spotlightDrag, let frame = graphFrame {
                let zoom = camera.viewport.zoom
                spotlightOffset.x += (point.x - previous.x) / zoom
                spotlightOffset.y += (point.y - previous.y) / zoom
                setGraphFrame(frame)
                changed()
            } else {
                camera.pan(CGPoint(x: point.x - previous.x, y: point.y - previous.y))
                changed(user: true)
            }
        }
        self.previous = point
    }

    override func mouseUp(with event: NSEvent) {
        defer {
            origin = nil
            previous = nil
            box = nil
            spotlightDrag = false
            updateHover(location(event))
            needsDisplay = true
        }
        guard let scene = presentedLayout, origin != nil else { return }
        if let box {
            let intent = scene.box(box.applying(camera.transform.inverted()))
            if intent.kind != .none { onEvent?(.select(intent)) }
        } else if !dragging, !boxing, !event.modifierFlags.contains(.command),
                  let target = interactionTarget(at: location(event)) {
            onEvent?(.selectInteractionTarget(target))
        } else if !dragging, let intent = hit(at: location(event), extending: boxing) {
            if event.modifierFlags.contains(.command), intent.kind == .surface, let id = intent.ids.first,
               let selection, selection.kind == .multiple || selection.kind == .surface {
                var ids = selection.ids
                if ids.contains(id) { ids.removeAll { $0 == id } } else { ids.append(id) }
                let kind: SelectionIntent.Kind = ids.isEmpty ? .none : ids.count == 1 ? .surface : .multiple
                onEvent?(.select(scene.snapshot.selection(kind, ids: ids)))
            } else if event.clickCount == 2, !boxing, !event.modifierFlags.contains(.command), intent.kind != .none {
                onEvent?(.inspect(intent))
            } else {
                onEvent?(.select(intent))
            }
        }
    }
}
