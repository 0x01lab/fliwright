import Metal
import SwiftUI

enum AndroidPreview {
    // Request the fitted content's physical pixels, not the empty space around it.
    static func edge(in bounds: CGSize, screen: CGSize, scale: CGFloat, active: Bool) -> Int {
        let fitted = SimulatorViewport(bounds: CGRect(origin: .zero, size: bounds), screen: screen).rect
        let pixels = max(fitted.width, fitted.height) * scale
        let maximum: CGFloat = active ? 2048 : 1536
        return Int(ceil(min(maximum, max(512, pixels)) / 128)) * 128
    }
}

// Keep high frequency frames out of SwiftUI observation and layout.
@MainActor final class SimulatorFeed {
    #if DEBUG
    var didRefresh: (() -> Void)?
    var didReceiveAndroid: ((Int, Double) -> Void)?
    var didPresent: (@MainActor @Sendable (Double) -> Void)?
    #endif
    weak var view: SimulatorDisplay? {
        didSet { updateDisplayLink() }
    }
    private var displayLink: CADisplayLink?
    private var ticks: AsyncStream<Void>.Continuation?
    private var lastNotification: ContinuousClock.Instant?
    private var immediateUntil = ContinuousClock.now
    var presentsImmediately: Bool { .now < immediateUntil }
    // Only geometry changes need to invalidate the SwiftUI device frame.
    @Observable final class Dimensions {
        var size = CGSize.zero
        var rotatedLeft = false
    }
    private let dimensions = Dimensions()
    var size: CGSize { dimensions.size }
    var rotatedLeft: Bool {
        get { dimensions.rotatedLeft }
        set { dimensions.rotatedLeft = newValue; view?.refresh() }
    }
    var displaySize: CGSize { rotatedLeft ? CGSize(width: size.height, height: size.width) : size }
    var rotate: (() async throws -> Void)?
    private(set) var surface: IOSurface?
    private(set) var contents: CGImage?
    var send: ((SimulatorInput) -> Bool)?
    var androidEdge = 1536 {
        didSet { if androidEdge != oldValue { resizeAndroid?() } }
    }
    private var needsPresentation = false
    var paceAndroid = false {
        didSet {
            guard paceAndroid != oldValue, resizeAndroid != nil else { return }
            updateDisplayLink()
            if !paceAndroid && needsPresentation { presentSurface() }
        }
    }
    var resizeAndroid: (() -> Void)? {
        didSet { updateDisplayLink() }
    }
    private var lastInput: ContinuousClock.Instant?
    var interacting: Bool { lastInput.map { .now - $0 < .milliseconds(600) } ?? false }

    func displayTicks() -> AsyncStream<Void> {
        let pair = AsyncStream<Void>.makeStream(bufferingPolicy: .bufferingNewest(1))
        ticks = pair.continuation
        updateDisplayLink()
        return pair.stream
    }

    func stopDisplayTicks() {
        ticks?.finish()
        ticks = nil
        updateDisplayLink()
    }

    private func updateDisplayLink() {
        displayLink?.invalidate()
        displayLink = nil
        guard let view, ticks != nil || (paceAndroid && resizeAndroid != nil) else { return }
        let link = view.displayLink(target: self, selector: #selector(tick))
        link.add(to: .main, forMode: .common)
        displayLink = link
    }

    @objc private func tick() {
        if resizeAndroid != nil {
            if needsPresentation { presentSurface() }
            else { displayLink?.isPaused = true }
            return
        }
        if presentsImmediately, let lastNotification, .now - lastNotification < .milliseconds(40) { return }
        ticks?.yield(())
    }

    // Wake the same latest-frame stream as the display link. The link takes
    // over again if notifications stall or the user starts dragging.
    func frameReady() {
        guard presentsImmediately else { return }
        lastNotification = .now
        ticks?.yield(())
    }

    func input(_ event: SimulatorInput) -> Bool {
        let mapped: SimulatorInput
        if rotatedLeft, case .touch(let phase, let point) = event {
            mapped = .touch(phase, CGPoint(x: 1 - point.y, y: point.x))
        } else { mapped = event }
        guard send?(mapped) == true else { return false }
        lastInput = .now
        // A tap can produce several frames before the app actually responds.
        switch event {
        case .touch(.move, _): immediateUntil = .now
        default: immediateUntil = .now + .milliseconds(180)
        }
        return true
    }

    func display(_ surface: IOSurface) {
        self.surface = surface
        contents = nil
        let nextSize = CGSize(width: surface.width, height: surface.height)
        if nextSize != size {
            dimensions.size = nextSize
            view?.updateResolution()
        }
        // Only the latest Android frame needs a drawable on each refresh.
        if resizeAndroid != nil, let displayLink, !presentsImmediately {
            needsPresentation = true
            if displayLink.isPaused { displayLink.isPaused = false }
        } else {
            presentSurface()
        }
    }

    private func presentSurface() {
        needsPresentation = false
        view?.refresh()
        #if DEBUG
        didRefresh?()
        #endif
    }

    func display(_ contents: CGImage, size: CGSize) {
        surface = nil
        needsPresentation = false
        self.contents = contents
        if self.size != size { dimensions.size = size }
        view?.refresh()
        #if DEBUG
        didRefresh?()
        #endif
    }

    var currentImage: CIImage? {
        guard let surface else { return contents.map { CIImage(cgImage: $0) } }
        let source = CIImage(ioSurface: surface)
        return rotatedLeft ? source.oriented(.left) : source
    }

    // Copy eagerly. The simulator can overwrite the shared surface while a save panel is open.
    private static let snapshotContext = CIContext()
    func snapshot() -> CGImage? {
        if let contents { return contents }
        guard let source = currentImage else { return nil }
        return Self.snapshotContext.createCGImage(source, from: source.extent, format: .BGRA8,
                                                  colorSpace: CGColorSpaceCreateDeviceRGB(), deferred: false)
    }

    func freeze() {
        if let image = snapshot() { display(image, size: size) }
    }
}

struct SimulatorDisplayHost: NSViewRepresentable {
    let feed: SimulatorFeed
    let interactive: Bool
    var activate: (() -> Void)?
    var active = true
    var isSplit = false
    var radius: CGFloat = 0
    let failed: () -> Void

    func makeNSView(context: Context) -> SimulatorDisplay {
        let view = SimulatorDisplay()
        view.wantsLayer = true
        view.layer?.contentsGravity = .resizeAspect
        return view
    }

    func updateNSView(_ view: SimulatorDisplay, context: Context) {
        if view.feed !== feed {
            view.releaseTouch()
            view.feed?.view = nil
            view.feed = feed
            feed.view = view
            view.refresh()
        }
        feed.paceAndroid = isSplit
        view.active = active
        view.failed = failed
        view.activate = activate
        view.interactive = interactive
        view.layer?.cornerRadius = radius
        view.layer?.masksToBounds = radius > 0
    }

    static func dismantleNSView(_ view: SimulatorDisplay, coordinator: ()) {
        view.interactive = false
        if view.feed?.view === view { view.feed?.view = nil }
    }
}

@MainActor private final class SimulatorRenderer {
    let layer = CAMetalLayer()
    #if DEBUG
    var didPresent: (@MainActor @Sendable (Double) -> Void)?
    #endif
    private let queue: MTLCommandQueue
    // Android rotates through a bounded IOSurface pool. Keep the matching
    // Metal views across frames instead of recreating one on every swap.
    private var textures: [MTLTexture] = []

    init?() {
        guard let device = MTLCreateSystemDefaultDevice(), let queue = device.makeCommandQueue() else { return nil }
        self.queue = queue
        layer.device = device
        layer.pixelFormat = .bgra8Unorm
        layer.framebufferOnly = false
    }

    func layout(in rect: CGRect, rotatedLeft: Bool) {
        let angle: CGFloat = rotatedLeft ? .pi / 2 : 0
        let transform = CGAffineTransform(rotationAngle: angle)
        if layer.affineTransform() != transform { layer.setAffineTransform(transform) }
        let size = rotatedLeft ? CGSize(width: rect.height, height: rect.width) : rect.size
        if layer.bounds.size != size { layer.bounds = CGRect(origin: .zero, size: size) }
        let center = CGPoint(x: rect.midX, y: rect.midY)
        if layer.position != center { layer.position = center }
    }

    func present(_ surface: IOSurface, in parent: CALayer, rect: CGRect, rotatedLeft: Bool, immediate: Bool, android: Bool) -> Bool {
        let source: MTLTexture
        if let cached = textures.first(where: { $0.iosurface === surface }) {
            source = cached
        } else {
            let descriptor = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .bgra8Unorm, width: surface.width,
                                                                      height: surface.height, mipmapped: false)
            descriptor.storageMode = .shared
            guard let texture = queue.device.makeTexture(descriptor: descriptor, iosurface: surface, plane: 0) else { return false }
            source = texture
            if !android || textures.first?.width != surface.width || textures.first?.height != surface.height {
                textures.removeAll(keepingCapacity: true)
            } else if textures.count == 4 {
                textures.removeFirst()
            }
            textures.append(source)
        }
        if layer.displaySyncEnabled == immediate { layer.displaySyncEnabled = !immediate }
        if layer.superlayer !== parent { parent.addSublayer(layer) }
        layout(in: rect, rotatedLeft: rotatedLeft)
        let size = CGSize(width: source.width, height: source.height)
        if layer.drawableSize != size { layer.drawableSize = size }
        // Snapshot the changing simulator surface into the next display buffer on the GPU.
        guard let drawable = layer.nextDrawable(), let buffer = queue.makeCommandBuffer(),
              let blit = buffer.makeBlitCommandEncoder() else { return false }
        blit.copy(from: source, to: drawable.texture)
        blit.endEncoding()
        surface.incrementUseCount()
        buffer.addCompletedHandler { _ in surface.decrementUseCount() }
        #if DEBUG
        if let didPresent {
            drawable.addPresentedHandler { frame in
                let time = frame.presentedTime
                Task { @MainActor in didPresent(time) }
            }
        }
        #endif
        buffer.present(drawable)
        buffer.commit()
        return true
    }
}

final class SimulatorDisplay: NSView {
    private var renderer: SimulatorRenderer?
    var feed: SimulatorFeed? {
        didSet {
            resize?.cancel()
            pendingEdge = nil
            updateResolution()
        }
    }
    var active = true {
        didSet { if active != oldValue { updateResolution() } }
    }
    private var pendingEdge: Int?
    private var resize: Task<Void, Never>?

    // Wait for live resizing to settle. Switching focus at the same resolution
    // keeps the existing gRPC subscription, input channel and Metal textures.
    func updateResolution() {
        guard let feed, feed.resizeAndroid != nil, let window, !bounds.isEmpty, feed.size != .zero else { return }
        let edge = AndroidPreview.edge(in: bounds.size, screen: feed.size,
                                       scale: window.backingScaleFactor, active: active)
        if pendingEdge == edge { return }
        resize?.cancel()
        pendingEdge = nil
        guard edge != feed.androidEdge else { return }
        pendingEdge = edge
        resize = Task { [weak self, weak feed] in
            do { try await Task.sleep(for: .milliseconds(180)) } catch { return }
            guard let self, let feed, self.feed === feed, self.window != nil else { return }
            self.pendingEdge = nil
            feed.androidEdge = edge
        }
    }

    override func viewDidChangeBackingProperties() {
        super.viewDidChangeBackingProperties()
        updateResolution()
    }

    var failed: (() -> Void)?
    var activate: (() -> Void)?
    var interactive = false {
        didSet {
            if !interactive {
                releaseTouch()
                if window?.firstResponder === self { window?.makeFirstResponder(nil) }
            }
        }
    }
    private var contact: CGPoint?
    private var scrollEnd: Task<Void, Never>?
    private var viewport: SimulatorViewport {
        SimulatorViewport(bounds: bounds, screen: feed?.displaySize ?? .zero, radius: layer?.cornerRadius ?? 0)
    }
    override var acceptsFirstResponder: Bool { interactive }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { interactive }
    override var mouseDownCanMoveWindow: Bool { false }
    override var wantsUpdateLayer: Bool { true }
    override func updateLayer() { refresh() }

    func refresh() {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        guard let surface = feed?.surface else {
            renderer?.layer.removeFromSuperlayer()
            renderer = nil
            layer?.contents = feed?.contents
            return
        }
        if let layer, window != nil, !bounds.isEmpty, surface.pixelFormat == kCVPixelFormatType_32BGRA {
            if renderer == nil { renderer = SimulatorRenderer() }
            #if DEBUG
            renderer?.didPresent = feed?.didPresent
            #endif
            if let renderer, renderer.present(surface, in: layer, rect: viewport.rect,
                                              rotatedLeft: feed?.rotatedLeft == true,
                                              immediate: feed?.presentsImmediately == true, android: feed?.resizeAndroid != nil) {
                layer.contents = nil
                return
            }
        }
        renderer?.layer.removeFromSuperlayer()
        layer?.contents = nil
        if feed?.rotatedLeft == true { layer?.contents = feed?.snapshot() }
        else { layer?.contents = surface }
    }

    override func layout() {
        super.layout()
        updateResolution()
        if let renderer {
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            renderer.layout(in: viewport.rect, rotatedLeft: feed?.rotatedLeft == true)
            CATransaction.commit()
        }
    }

    override func resignFirstResponder() -> Bool {
        releaseTouch()
        return super.resignFirstResponder()
    }

    override func viewWillMove(toWindow newWindow: NSWindow?) {
        if newWindow == nil { releaseTouch() }
        super.viewWillMove(toWindow: newWindow)
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        resize?.cancel()
        pendingEdge = nil
        updateResolution()
        NotificationCenter.default.removeObserver(self, name: NSWindow.didResignKeyNotification, object: nil)
        if let window {
            NotificationCenter.default.addObserver(self, selector: #selector(releaseTouch),
                                                   name: NSWindow.didResignKeyNotification, object: window)
            if feed?.surface != nil { refresh() }
        }
    }

    private func send(_ input: SimulatorInput) {
        if feed?.input(input) != true { failed?() }
    }

    @objc func releaseTouch() {
        scrollEnd?.cancel()
        scrollEnd = nil
        if let contact { send(.touch(.up, contact)) }
        contact = nil
    }

    override func mouseDown(with event: NSEvent) {
        activate?()
        guard interactive, let point = viewport.point(at: convert(event.locationInWindow, from: nil)) else { return }
        releaseTouch()
        window?.makeFirstResponder(self)
        contact = point
        send(.touch(.down, point))
    }

    override func mouseDragged(with event: NSEvent) {
        guard contact != nil else { return }
        move(to: convert(event.locationInWindow, from: nil))
    }

    private func move(to location: CGPoint) {
        guard let point = viewport.point(at: location, dragging: true), point != contact else { return }
        contact = point
        send(.touch(.move, point))
    }

    override func mouseUp(with event: NSEvent) {
        guard contact != nil else { return }
        move(to: convert(event.locationInWindow, from: nil))
        releaseTouch()
    }

    override func scrollWheel(with event: NSEvent) {
        guard interactive, contact == nil || scrollEnd != nil else { return }
        let location = convert(event.locationInWindow, from: nil)
        guard let point = viewport.point(at: location) else { return }
        if contact == nil {
            window?.makeFirstResponder(self)
            contact = point
            send(.touch(.down, point))
        }
        let rect = viewport.rect
        let scale: CGFloat = event.hasPreciseScrollingDeltas ? 1 : 14
        if let contact {
            move(to: CGPoint(x: rect.minX + contact.x * rect.width + event.scrollingDeltaX * scale,
                             y: rect.maxY - contact.y * rect.height + event.scrollingDeltaY * scale))
        }
        scrollEnd?.cancel()
        scrollEnd = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(85))
            if !Task.isCancelled { self?.releaseTouch() }
        }
    }

    override func keyDown(with event: NSEvent) {
        guard interactive, event.modifierFlags.isDisjoint(with: [.command, .control]) else {
            super.keyDown(with: event)
            return
        }
        if SimulatorInput.keys[event.keyCode] != nil {
            send(.key(event.keyCode))
        } else if let text = event.characters, !text.isEmpty {
            send(.text(text))
        }
    }
}
