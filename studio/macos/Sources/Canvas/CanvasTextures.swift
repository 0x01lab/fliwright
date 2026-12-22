import AppKit
import MetalKit
import SwiftUI

struct CanvasImage {
    let image: CGImage
    var frame: CaptureFrame? = nil
}

@MainActor
struct CanvasAssets {
    var frames: [String: CGRect] = [:]
    var resolve: (String) -> CanvasImage? = { _ in nil }

    static func project() -> Self {
        CanvasAssets { reference in
            let file = URL(fileURLWithPath: reference)
            let notebook = file.deletingLastPathComponent().deletingLastPathComponent().lastPathComponent == "exploration"
            let pattern = notebook ? #"^[0-9a-f]{64}\.png$"# : #"^observation-[0-9a-f]{64}\.png$"#
            guard reference.hasPrefix("/"), file.path == file.resolvingSymlinksInPath().path,
                  file.lastPathComponent.range(of: pattern, options: .regularExpression) != nil,
                  let provider = CGDataProvider(url: file as CFURL),
                  let image = CGImage(pngDataProviderSource: provider, decode: nil, shouldInterpolate: true,
                                      intent: .defaultIntent) else { return nil }
            return CanvasImage(image: image)
        }
    }

    static func offline(bundle: Bundle = .main) throws -> Self {
        let pages = try OfflineMap.load(bundle: bundle).snapshot.surfaces
        guard let url = bundle.url(forResource: "StoreCatalog", withExtension: "png"),
              let provider = CGDataProvider(url: url as CFURL),
              let catalog = CGImage(pngDataProviderSource: provider, decode: nil, shouldInterpolate: true,
                                    intent: .defaultIntent) else { throw MapError.invalidFixture }
        let photos = try (0..<4).map { index in
            let side = catalog.width / 2
            let tile = CGRect(x: index % 2 * side, y: index / 2 * side, width: side, height: side)
            guard let photo = catalog.cropping(to: tile.insetBy(dx: 2, dy: 2)) else { throw MapError.invalidFixture }
            return Image(decorative: photo, scale: 2)
        }
        let frame = CGRect(origin: .zero, size: CanvasAutoLayout.size)
        let previews = try Dictionary(uniqueKeysWithValues: pages.map { page in
            guard let reference = page.thumbnailRef else { throw MapError.invalidFixture }
            let renderer = ImageRenderer(content: StorePreview(page: page, photos: photos)
                .frame(width: frame.width, height: frame.height).background(.white).environment(\.colorScheme, .light))
            guard let context = CGContext(data: nil, width: Int(frame.width) * 2, height: Int(frame.height) * 2,
                                          bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
            else { throw MapError.invalidFixture }
            context.scaleBy(x: 2, y: 2)
            renderer.render(rasterizationScale: 2) { _, draw in draw(context) }
            guard let image = context.makeImage() else { throw MapError.invalidFixture }
            return (reference, CanvasImage(image: image))
        })
        return Self { previews[$0] }
    }
}

private struct StorePreview: View {
    let page: MapSurface
    let photos: [Image]

    private var action: String {
        switch page.id {
        case "filters": "Show results"
        case "product": "Add to cart"
        case "cart": "Checkout"
        case "payment": "Pay $478"
        case "delivery": "Continue"
        default: ""
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text(page.id == "home" ? "Exio" : page.title).font(.title2.bold())
                Spacer()
                Image(systemName: "bag")
            }
            switch page.id {
            case "filters":
                Label("Headphones", systemImage: "checkmark.circle.fill")
                Label("Earbuds", systemImage: "circle")
                Label("Speakers", systemImage: "circle")
                Divider()
                LabeledContent("Price", value: "Under $500")
                Label("Wireless", systemImage: "checkmark.square.fill")
                Label("Noise cancellation", systemImage: "square")
                Label("Water resistant", systemImage: "square")
            case "product":
                photos[1].resizable().scaledToFit()
                Text("Studio One").font(.title2.bold())
                Text("Wireless headphones").foregroundStyle(.secondary)
                LabeledContent("In stock", value: "$399")
            case "payment":
                product("Studio One", photo: 1, price: "$399")
                product("Mini Buds", photo: 2, price: "$79")
                Label("Apple Pay", systemImage: "apple.logo")
                Label("Card ending in 1234", systemImage: "creditcard")
                Label("Gift card", systemImage: "giftcard")
                Divider()
                LabeledContent("Total", value: "$478")
            case "delivery":
                Label("Ship to", systemImage: "mappin.and.ellipse").font(.headline)
                Text("Market Street\nSan Francisco, CA").foregroundStyle(.secondary)
                Divider()
                Label("Standard", systemImage: "shippingbox")
                LabeledContent("3–5 days", value: "Free")
                Divider()
                Label("Express", systemImage: "truck.box")
                LabeledContent("Next day", value: "$12")
            default:
                if page.id == "home" {
                    photos[0].resizable().scaledToFit()
                    Text("Featured").font(.headline)
                }
                if page.id == "search" { Label("Wireless audio", systemImage: "magnifyingglass").foregroundStyle(.secondary) }
                product("Studio One", photo: 1, price: "$399")
                product("Mini Buds", photo: 2, price: "$79")
                if page.id == "cart" {
                    LabeledContent("Shipping", value: "Free")
                    LabeledContent("Total", value: "$478").font(.headline)
                } else if page.id != "home" {
                    product("Pulse", photo: 3, price: "$129")
                }
            }
            Spacer(minLength: 0)
            if action.isEmpty {
                HStack {
                    ForEach(["house", "magnifyingglass", "heart", "person"], id: \.self) { icon in
                        Image(systemName: icon).frame(maxWidth: .infinity)
                    }
                }.foregroundStyle(.secondary)
            } else {
                Text(action).font(.headline).foregroundStyle(.white).frame(maxWidth: .infinity)
                    .padding(.vertical, 10).background(.black, in: .rect(cornerRadius: 8))
            }
        }.padding(14)
    }

    @ViewBuilder private func product(_ name: String, photo: Int, price: String) -> some View {
        HStack {
            photos[photo].resizable().scaledToFit().frame(maxWidth: page.id == "home" ? 40 : 60)
                .clipShape(.rect(cornerRadius: 6))
            VStack(alignment: .leading) {
                Text(name).font(.headline)
                Text(price).foregroundStyle(.secondary)
            }
        }
        Divider()
    }
}

@MainActor
final class CanvasTextures {
    private enum Key: Hashable, Sendable {
        case image(String, Int)
        case label(String)
    }

    struct Entry {
        let texture: MTLTexture
        // Interaction coordinates always refer to the original capture, even at a lower LOD.
        let size: CGSize
        weak var source: CGImage?
        var frame: CaptureFrame?
        var lastUsed: Int
    }

    private struct Request: Sendable {
        let key: Key
        let image: CanvasImage?

        func makeTexture(_ loader: MTKTextureLoader) -> MTLTexture? {
            let bitmap: CGImage?
            switch key {
            case .label(let text): bitmap = Self.title(text)
            case .image(_, let width): bitmap = image.map { Self.thumbnail($0.image, width: width) }
            }
            guard let bitmap else { return nil }
            return try? loader.newTexture(cgImage: bitmap, options: [.SRGB: false, .generateMipmaps: true])
        }

        private static func thumbnail(_ source: CGImage, width: Int) -> CGImage {
            guard source.width > width * 2 else { return source }
            let height = max(1, Int(ceil(Double(source.height) * Double(width) / Double(source.width))))
            guard let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
                                          bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return source }
            context.interpolationQuality = .medium
            context.draw(source, in: CGRect(x: 0, y: 0, width: width, height: height))
            return context.makeImage() ?? source
        }

        private static func title(_ text: String) -> CGImage? {
            let font = NSFont.systemFont(ofSize: 24, weight: .medium)
            let width = min(360, Int(ceil((text as NSString).size(withAttributes: [.font: font]).width)) + 4)
            guard let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: width, pixelsHigh: 36,
                    bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
                    bytesPerRow: 0, bitsPerPixel: 0), let context = NSGraphicsContext(bitmapImageRep: bitmap)
            else { return nil }
            NSGraphicsContext.saveGraphicsState()
            defer { NSGraphicsContext.restoreGraphicsState() }
            NSGraphicsContext.current = context
            let paragraph = NSMutableParagraphStyle()
            paragraph.lineBreakMode = .byTruncatingTail
            (text as NSString).draw(in: NSRect(x: 2, y: 3, width: width - 4, height: 31), withAttributes: [
                .font: font, .foregroundColor: NSColor.white,
                .paragraphStyle: paragraph
            ])
            return bitmap.cgImage
        }
    }

    // MetalKit lacks Sendable annotations. Only the serial worker uses this loader, and
    // textures are immutable after publication. No command encoders cross this boundary.
    private struct Uploads: @unchecked Sendable {
        let textures: [MTLTexture?]
    }

    private actor Worker {
        private let loader: MTKTextureLoader

        init(device: MTLDevice) { loader = MTKTextureLoader(device: device) }

        func upload(_ batch: [Request]) -> Uploads {
            Uploads(textures: batch.map { request in autoreleasepool { request.makeTexture(loader) } })
        }
    }

    private let worker: Worker
    private let loader: MTKTextureLoader
    private let assets: CanvasAssets
    private var entries: [Key: Entry] = [:]
    private var missing = Set<Key>()
    private var generation = 0
    private(set) var byteCount = 0
    private let budget: Int
    private var project: String?
    private var revision = 0
    private var epoch = 0

    // The levels of one screenshot share a capture and revision. Each level
    // participates in the same byte-based LRU as labels and other screenshots.
    private static let preview = 144
    private struct Pyramid {
        var widths = Set<Int>()
        var target = 0
        var nativeWidth = 0
        var revision = 0
    }
    private var pyramids: [String: Pyramid] = [:]

    private var wanted = Set<Key>()
    private var previews = Queue()
    private var refinements = Queue()
    private var loading = false
    private var ready: (() -> Void)?
    private var lastZoom: CGFloat?
    private var refineAfter: ContinuousClock.Instant?
    private var settle: Task<Void, Never>?

    private struct Queue {
        var selected: [Key] = []
        var normal: [Key] = []
        var isEmpty: Bool { selected.isEmpty && normal.isEmpty }

        mutating func push(_ key: Key, priority: Bool) {
            if priority { selected.append(key) } else { normal.append(key) }
        }

        mutating func pop() -> Key? { selected.popLast() ?? normal.popLast() }
    }

    var count: Int { entries.count }
    var isLoading: Bool { loading || !previews.isEmpty || !refinements.isEmpty }

    init(device: MTLDevice, assets: CanvasAssets, budget: Int = 64 * 1024 * 1024) {
        loader = MTKTextureLoader(device: device)
        worker = Worker(device: device)
        self.assets = assets
        self.budget = budget
    }

    private func clear() {
        entries.removeAll()
        pyramids.removeAll()
        byteCount = 0
        missing.removeAll()
        epoch += 1
        settle?.cancel()
        settle = nil
        lastZoom = nil
        refineAfter = nil
    }

    func begin(_ snapshot: MapSnapshot, zoom: CGFloat? = nil, onReady: (() -> Void)? = nil) {
        if project != snapshot.projectId { clear() }
        if project != snapshot.projectId || revision != snapshot.revision {
            epoch += 1
            missing.removeAll()
            project = snapshot.projectId
            revision = snapshot.revision
        }
        generation += 1
        wanted.removeAll(keepingCapacity: true)
        previews = Queue()
        refinements = Queue()
        ready = onReady

        // A texture completion can redraw the same camera. Only actual zoom
        // changes postpone expensive upgrades. Previews continue immediately.
        if onReady != nil, let zoom, let lastZoom, lastZoom != zoom {
            refineAfter = .now + .milliseconds(70)
        }
        lastZoom = onReady == nil ? nil : zoom
    }

    func finish(clear: Bool) {
        if clear { self.clear(); return }
        evict()
        startBatch()
    }

    private func remove(_ key: Key) {
        guard let entry = entries.removeValue(forKey: key) else { return }
        byteCount -= entry.texture.allocatedSize
        if case .image(let ref, let width) = key {
            pyramids[ref]?.widths.remove(width)
            if pyramids[ref]?.widths.isEmpty == true { pyramids.removeValue(forKey: ref) }
        }
    }

    private func evict() {
        guard byteCount > budget else { return }
        let inactive = entries.filter { $0.value.lastUsed != generation }
        for (key, _) in inactive.sorted(by: { $0.value.lastUsed < $1.value.lastUsed }) {
            remove(key)
            if byteCount <= budget { break }
        }
    }

    private func request(_ key: Key, resolved: CanvasImage? = nil) -> Request? {
        switch key {
        case .image(let ref, _):
            guard let image = resolved ?? assets.resolve(ref) else { missing.insert(key); return nil }
            return Request(key: key, image: image)
        case .label: return Request(key: key, image: nil)
        }
    }

    private func install(_ request: Request, _ texture: MTLTexture?) {
        guard let texture else { missing.insert(request.key); return }
        let image = request.image?.image
        let size = CGSize(width: image?.width ?? texture.width, height: image?.height ?? texture.height)
        let entry = Entry(texture: texture, size: size, source: image, frame: request.image?.frame,
                          lastUsed: generation)
        if case .image(let ref, let width) = request.key {
            for previous in pyramids[ref]?.widths ?? [] {
                let key = Key.image(ref, previous)
                if entries[key]?.lastUsed == generation { entries[key]?.lastUsed = generation - 1 }
            }
            pyramids[ref, default: Pyramid()].widths.insert(width)
            pyramids[ref]?.target = width
            pyramids[ref]?.nativeWidth = Int(size.width)
            pyramids[ref]?.revision = revision
        }
        let old = entries.updateValue(entry, forKey: request.key)
        byteCount += texture.allocatedSize - (old?.texture.allocatedSize ?? 0)
    }

    private func enqueue(_ key: Key, priority: Bool, refine: Bool) {
        guard !missing.contains(key), wanted.insert(key).inserted else { return }
        if refine { refinements.push(key, priority: priority) }
        else { previews.push(key, priority: priority) }
    }

    private func startBatch() {
        guard !loading, ready != nil else { return }
        // Publish the preview batch before starting any high-resolution work.
        let refining = previews.isEmpty
        if refining {
            guard !refinements.isEmpty else { return }
            if let deadline = refineAfter, deadline > .now {
                // One wake-up for the entire gesture. A subsequent change can move
                // the deadline without creating a timer for every input event.
                if settle == nil {
                    settle = Task { [weak self] in
                        do { try await Task.sleep(until: deadline, clock: .continuous) } catch { return }
                        guard !Task.isCancelled else { return }
                        self?.settle = nil
                        self?.startBatch()
                    }
                }
                return
            }
        }
        let limit = refining ? 3 : 8
        var batch: [Request] = []
        let missingBefore = missing.count
        while batch.count < limit, var key = refining ? refinements.pop() : previews.pop() {
            if case .image(let ref, let width) = key {
                guard !missing.contains(.image(ref, Self.preview)) else { continue }
                // A cold request learns the source dimensions from its preview.
                let level = Self.level(for: CGFloat(width), native: pyramids[ref]?.nativeWidth)
                if level != width {
                    key = .image(ref, level)
                    wanted.insert(key)
                }
            }
            guard entries[key] == nil, !missing.contains(key) else { continue }
            if let item = request(key) { batch.append(item) }
        }
        if missing.count != missingBefore { ready?() }
        guard !batch.isEmpty else {
            if !refining { startBatch() }
            return
        }
        loading = true
        let token = epoch
        let worker = worker
        Task { [weak self, batch] in
            let result = await worker.upload(batch).textures
            guard let self else { return }
            loading = false
            if token == epoch {
                for (item, texture) in zip(batch, result) where wanted.contains(item.key) {
                    install(item, texture)
                }
                evict()
                ready?()
            }
            startBatch()
        }
    }

    // The last nominal level includes the native image. Never store duplicate
    // native textures under different zoom levels.
    private static func level(for pixels: CGFloat, native: Int?) -> Int {
        var width = preview
        while CGFloat(width) < pixels && width < 16384 && (native ?? Int.max) > width * 2 { width *= 2 }
        return width
    }

    private func validate(_ ref: String) -> CanvasImage? {
        guard let widths = pyramids[ref]?.widths else { return nil }
        let resolved = assets.resolve(ref)
        if let resolved, widths.allSatisfy({ entries[.image(ref, $0)]?.source === resolved.image }) {
            pyramids[ref]?.revision = revision
            for width in widths {
                entries[.image(ref, width)]?.frame = resolved.frame
            }
        } else {
            for width in widths { remove(.image(ref, width)) }
            if resolved == nil { missing.insert(.image(ref, Self.preview)) }
        }
        return resolved
    }

    private func use(_ key: Key) -> Entry? {
        guard var entry = entries[key] else { return nil }
        if entry.lastUsed != generation {
            entry.lastUsed = generation
            entries[key] = entry
        }
        return entry
    }

    func screenshot(_ reference: String?, pixels: CGFloat, selected: Bool) -> Entry? {
        guard let ref = reference else { return nil }
        var pyramid = pyramids[ref]
        var resolved: CanvasImage?
        if let previous = pyramid?.revision, previous != revision {
            resolved = validate(ref)
            pyramid = pyramids[ref]
        }
        let preview = Key.image(ref, Self.preview)
        var width = Self.level(for: pixels, native: pyramid?.nativeWidth)
        if let prior = pyramid?.target, prior == 2 * width, pixels > CGFloat(width) * 0.90 {
            // Keep the higher level until zoom-out clears a small dead band.
            width = prior
        }
        let key = Key.image(ref, width)
        if let hit = use(key) {
            if pyramid?.target != width { pyramids[ref]?.target = width }
            return hit
        }
        guard !missing.contains(preview) else { return nil }
        // Avoid repeatedly re-creating a recently evicted preview. The adjacent
        // higher level already has mipmaps and can serve a small zoom excursion.
        if byteCount > budget * 9 / 10, byteCount <= budget,
           let higher = use(.image(ref, width * 2)) { return higher }

        if ready == nil {
            // Offscreen exports need the final level on the first draw.
            guard let image = resolved ?? assets.resolve(ref) else { missing.insert(preview); return nil }
            let exact = Key.image(ref, Self.level(for: CGFloat(width), native: image.image.width))
            guard !missing.contains(exact), let item = request(exact, resolved: image) else { return nil }
            install(item, item.makeTexture(loader))
            return entries[exact]
        }

        if let widths = pyramid?.widths {
            // Prefer the smallest sufficient texture, otherwise the sharpest preview.
            let fallback = widths.filter { $0 > width }.min() ?? widths.max()
            enqueue(key, priority: selected, refine: true)
            return fallback.flatMap { use(.image(ref, $0)) }
        }
        enqueue(preview, priority: selected, refine: false)
        if width > Self.preview { enqueue(key, priority: selected, refine: true) }
        return nil
    }

    func isMissing(_ reference: String?) -> Bool {
        guard let reference else { return true }
        return missing.contains(.image(reference, Self.preview))
    }

    func label(_ text: String) -> MTLTexture? {
        let key = Key.label(text)
        if let hit = use(key) { return hit.texture }
        guard !missing.contains(key) else { return nil }
        if ready != nil { enqueue(key, priority: false, refine: false); return nil }
        guard let item = request(key) else { return nil }
        install(item, item.makeTexture(loader))
        return entries[key]?.texture
    }
}
