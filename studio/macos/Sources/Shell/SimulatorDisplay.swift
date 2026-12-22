import Metal
import SwiftUI

// Keep high frequency frames out of SwiftUI observation and layout.
@MainActor final class SimulatorFeed {
    #if DEBUG
    var didRefresh: (() -> Void)?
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
    private(set) var size = CGSize.zero
    private(set) var surface: IOSurface?
    private(set) var contents: CGImage?
    var send: ((SimulatorInput) -> Bool)?
    var androidEdge = 1024 {
        didSet { if androidEdge != oldValue { resizeAndroid?() } }
    }
    var resizeAndroid: (() -> Void)?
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
        guard let view, ticks != nil else { return }
        let link = view.displayLink(target: self, selector: #selector(tick))
        link.add(to: .main, forMode: .common)
        displayLink = link
    }

    @objc private func tick() {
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
        guard send?(event) == true else { return false }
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
        size = CGSize(width: surface.width, height: surface.height)
        view?.refresh()
        #if DEBUG
        didRefresh?()
        #endif
    }

    func display(_ contents: CGImage, size: CGSize) {
        surface = nil
        self.contents = contents
        self.size = size
        view?.refresh()
        #if DEBUG
        didRefresh?()
        #endif
    }

    // The simulator keeps writing to shared memory even while Studio is paused.
    func freeze() {
        guard let surface else { return }
        let source = CIImage(ioSurface: surface)
        if let image = CIContext().createCGImage(source, from: source.extent, format: .BGRA8,
                                                colorSpace: CGColorSpaceCreateDeviceRGB(), deferred: false) {
            display(image, size: size)
        }
    }
}

struct SimulatorDisplayHost: NSViewRepresentable {
    let feed: SimulatorFeed
    let interactive: Bool
    var activate: (() -> Void)?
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
        view.failed = failed
        view.activate = activate
        view.interactive = interactive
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
    private var texture: MTLTexture?

    init?() {
        guard let device = MTLCreateSystemDefaultDevice(), let queue = device.makeCommandQueue() else { return nil }
        self.queue = queue
        layer.device = device
        layer.pixelFormat = .bgra8Unorm
        layer.framebufferOnly = false
    }

    func present(_ surface: IOSurface, in parent: CALayer, rect: CGRect, immediate: Bool) -> Bool {
        if texture?.iosurface !== surface {
            let descriptor = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .bgra8Unorm, width: surface.width,
                                                                      height: surface.height, mipmapped: false)
            descriptor.storageMode = .shared
            texture = queue.device.makeTexture(descriptor: descriptor, iosurface: surface, plane: 0)
        }
        guard let source = texture else { return false }
        layer.displaySyncEnabled = !immediate
        if layer.superlayer !== parent { parent.addSublayer(layer) }
        if layer.frame != rect { layer.frame = rect }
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
    var feed: SimulatorFeed?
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
    private var viewport: SimulatorViewport { SimulatorViewport(bounds: bounds, screen: feed?.size ?? .zero) }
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
            if let renderer, renderer.present(surface, in: layer, rect: viewport.rect, immediate: feed?.presentsImmediately == true) {
                layer.contents = nil
                return
            }
        }
        renderer?.layer.removeFromSuperlayer()
        layer?.contents = nil
        layer?.contents = surface
    }

    override func layout() {
        super.layout()
        if let renderer {
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            renderer.layer.frame = viewport.rect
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
