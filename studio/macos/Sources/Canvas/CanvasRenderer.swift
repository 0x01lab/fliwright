import MetalKit

private typealias ColorVector = SIMD4<Float>

private struct Tile {
    let rect: SIMD4<Float>
    let color: ColorVector
    let style: SIMD4<Float>
}

private struct Batch {
    var tiles: [Tile] = []
    var images: [MTLTexture] = []

    mutating func add(_ rect: CGRect, _ color: ColorVector, radius: CGFloat = 0, mode: Float = 0,
                      image: MTLTexture? = nil) {
        guard !rect.isEmpty else { return }
        var slot: Float = -1
        if let image {
            if let existing = images.firstIndex(where: { $0 === image }) { slot = Float(existing) }
            else { slot = Float(images.count); images.append(image) }
        }
        tiles.append(Tile(rect: SIMD4(Float(rect.minX), Float(rect.minY), Float(rect.width), Float(rect.height)),
                          color: color, style: SIMD4(Float(radius), mode, slot, 0)))
    }

    mutating func route(_ edge: CanvasEdge, transform: CGAffineTransform, active: Bool,
                        small: Bool = false, muted: Bool = false, light: Bool = false) {
        let zoom = transform.a
        let opacity: Float = small || muted ? 0.45 : 1
        let color: ColorVector = light
            ? (active ? [0.10, 0.36, 0.83, 1] : [0.52, 0.59, 0.68, opacity])
            : (active ? [0.5, 0.77, 1, 1] : [0.83, 0.85, 0.91, opacity])
        let width: CGFloat = small ? 0.8 : active ? 2.5 : min(1.5, 1 + zoom * 2.5)
        let cornerRadius = small ? 0 : CanvasEdge.cornerRadius(zoom: zoom) * zoom
        if cornerRadius == 0 {
            // Keep every branch and bypass, but avoid per-edge array allocations,
            // arc geometry and subpixel arrowheads at overview scales.
            var start = edge.points[0].applying(transform)
            for point in edge.points.dropFirst() {
                let end = point.applying(transform)
                if start.y == end.y {
                    add(CGRect(x: min(start.x, end.x), y: start.y - width / 2,
                               width: abs(end.x - start.x), height: width), color)
                } else {
                    add(CGRect(x: start.x - width / 2, y: min(start.y, end.y),
                               width: width, height: abs(end.y - start.y)), color)
                }
                start = end
            }
            if !small && (active || zoom > 0.14) {
                let down = edge.points[edge.points.count - 2].x == edge.points.last?.x
                let length = active ? max(3, 15 * zoom) : 15 * zoom * min(1, (zoom - 0.14) / 0.08)
                arrow(at: start, down: down, length: length, color: color)
            }
            return
        }
        let points = edge.points.map { $0.applying(transform) }
        var start = points[0]
        for index in 1..<points.count {
            let corner = points[index]
            var end = corner
            var next = corner
            if index + 1 < points.count {
                let following = points[index + 1]
                let before = points[index - 1]
                let radius = min(cornerRadius, hypot(before.x - corner.x, before.y - corner.y) / 2,
                                 hypot(following.x - corner.x, following.y - corner.y) / 2)
                if radius > width {
                    let left = before.x < corner.x || following.x < corner.x
                    let up = before.y < corner.y || following.y < corner.y
                    let horizontal = CGPoint(x: corner.x + (left ? -radius : radius), y: corner.y)
                    let vertical = CGPoint(x: corner.x, y: corner.y + (up ? -radius : radius))
                    (end, next) = before.y == corner.y ? (horizontal, vertical) : (vertical, horizontal)
                    let extent = radius + width / 2
                    let arc = CGRect(x: horizontal.x, y: vertical.y, width: left ? extent : -extent,
                                     height: up ? extent : -extent).standardized
                    add(arc, color, radius: width / 2, mode: 5 + (left ? 0 : 1) + (up ? 0 : 2))
                }
            }
            let line = CGRect(x: start.x, y: start.y, width: end.x - start.x, height: end.y - start.y).standardized
            if start != end {
                add(line.insetBy(dx: line.width == 0 ? -width / 2 : 0, dy: line.height == 0 ? -width / 2 : 0), color)
            }
            start = next
        }
        if let end = points.last {
            arrow(at: end, down: points[points.count - 2].x == end.x, length: min(10, 15 * zoom), color: color)
        }
    }

    private mutating func arrow(at end: CGPoint, down: Bool, length: CGFloat, color: ColorVector) {
        add(CGRect(x: end.x - (down ? length / 2 : length), y: end.y - (down ? length : length / 2),
                   width: length, height: length), color, mode: down ? 3 : 2)
    }
}

@MainActor
final class CanvasRenderer {
    let device: MTLDevice
    let textures: CanvasTextures
    private let pipeline: MTLRenderPipelineState
    private let queue: MTLCommandQueue
    private(set) var drawCalls = 0
    private(set) var visibleCount = 0
    private(set) var edgeTileCount = 0
    private var overviewCache: (scene: UUID, rect: CGRect, light: Bool, tiles: [Tile])?
    private(set) var regions: [(InteractionLayer.Target, CGRect)] = []

    init(assets: CanvasAssets) throws {
        guard let device = MTLCreateSystemDefaultDevice(), let queue = device.makeCommandQueue() else {
            throw NSError(domain: "Studio.Canvas", code: 1,
                          userInfo: [NSLocalizedDescriptionKey: "Metal is unavailable on this Mac."])
        }
        self.device = device
        self.queue = queue
        textures = CanvasTextures(device: device, assets: assets)
        let library = try device.makeLibrary(source: Self.shader, options: nil)
        let descriptor = MTLRenderPipelineDescriptor()
        descriptor.vertexFunction = library.makeFunction(name: "vertexTile")
        descriptor.fragmentFunction = library.makeFunction(name: "paint")
        let attachment = descriptor.colorAttachments[0]!
        attachment.pixelFormat = .bgra8Unorm
        attachment.isBlendingEnabled = true
        attachment.sourceRGBBlendFactor = .sourceAlpha
        attachment.sourceAlphaBlendFactor = .one
        attachment.destinationRGBBlendFactor = .oneMinusSourceAlpha
        attachment.destinationAlphaBlendFactor = .oneMinusSourceAlpha
        pipeline = try device.makeRenderPipelineState(descriptor: descriptor)
    }

    func render(to target: MTLTexture, layout: CanvasLayout, camera: CanvasCamera, selection: SelectionIntent,
                box: CGRect? = nil, layer: InteractionLayer? = nil, selectedTargetID: String? = nil,
                drawable: CAMetalDrawable? = nil, light: Bool = false,
                onResourcesReady: (() -> Void)? = nil) -> MTLCommandBuffer? {
        let pass = MTLRenderPassDescriptor()
        pass.colorAttachments[0].texture = target
        pass.colorAttachments[0].loadAction = .dontCare
        pass.colorAttachments[0].storeAction = .store
        guard !camera.bounds.isEmpty, let buffer = queue.makeCommandBuffer(),
              let encoder = buffer.makeRenderCommandEncoder(descriptor: pass) else { return nil }
        encoder.setRenderPipelineState(pipeline)
        let transform = camera.transform
        var uniforms = SIMD4<Float>(Float(camera.size.width), Float(camera.size.height),
                                    Float(transform.tx), Float(transform.ty))
        encoder.setVertexBytes(&uniforms, length: MemoryLayout.size(ofValue: uniforms), index: 1)
        let area = camera.bounds.insetBy(dx: -12, dy: -12).applying(transform.inverted())
        let visible = layout.visible(in: area)
        let selected = Set(selection.ids)
        visibleCount = visible.count
        drawCalls = 0
        regions = []
        textures.begin(layout.snapshot, zoom: camera.viewport.zoom, onReady: onResourcesReady)
        let pixelsPerPoint = CGFloat(target.width) / camera.size.width
        var batch = Batch()
        func flush() {
            guard !batch.tiles.isEmpty, let storage = device.makeBuffer(bytes: batch.tiles,
                    length: batch.tiles.count * MemoryLayout<Tile>.stride) else { return }
            encoder.setVertexBuffer(storage, offset: 0, index: 0)
            for (index, image) in batch.images.enumerated() { encoder.setFragmentTexture(image, index: index) }
            encoder.drawPrimitives(type: .triangleStrip, vertexStart: 0, vertexCount: 4, instanceCount: batch.tiles.count)
            drawCalls += 1
            batch = Batch()
        }
        let ink: ColorVector = light ? [0.12, 0.17, 0.24, 1] : [1, 1, 1, 1]
        batch.add(camera.bounds, light ? [0.995, 0.995, 0.995, 1] : [0.112, 0.112, 0.139, 1], radius: camera.viewport.zoom, mode: 1)
        let focus = selection.kind == .surface ? selection.ids.first : nil
        for id in visible {
            guard let edge = layout.edges[id] else { continue }
            let active = selected.contains(id) || edge.transition.fromId == focus || edge.transition.toId == focus
            batch.route(edge, transform: transform, active: active, muted: !selected.isEmpty, light: light)
        }
        edgeTileCount = batch.tiles.count - 1 // Exclude the grid.
        for id in visible {
            guard let node = layout.nodes[id] else { continue }
            if batch.images.count > 29 { flush() }
            let frame = node.frame.applying(transform)
            let active = selected.contains(id)
            let radius = min(frame.width * 0.06, 12)
            if frame.width < 32 && !active {
                batch.add(frame, [0.71, 0.71, 0.75, 1], radius: radius)
                continue
            }
            let title = node.title.applying(transform)
            if active {
                let textWidth = (node.page.title as NSString).size(withAttributes: [
                    .font: NSFont.systemFont(ofSize: title.height * 44 / 70, weight: .semibold)
                ]).width
                var fill = title
                fill.size.width = min(title.width, textWidth + title.height * 0.6)
                batch.add(fill, light ? [0.26, 0.47, 1, 0.14] : [1, 1, 1, 0.17], radius: 6)
            }
            if (title.height >= 10 || active), let label = textures.label(node.page.title) {
                batch.add(title, ink, mode: 4, image: label)
            }
            if title.height >= 15, let count = textures.label(node.outgoing == 1 ? "1 transition" : "\(node.outgoing) transitions") {
                var caption = node.caption.applying(transform)
                caption.size.width *= 27.0 / 35.0
                var secondary = ink
                secondary.w = 0.65
                batch.add(caption, secondary, mode: 4, image: count)
            }
            batch.add(frame.offsetBy(dx: 0, dy: 2).insetBy(dx: -2, dy: -2), [0, 0, 0, light ? 0.07 : 0.34], radius: radius + 2)
            if let entry = textures.screenshot(node.page.thumbnailRef, pixels: frame.width * pixelsPerPoint, selected: active) {
                batch.add(frame, [1, 1, 1, 1], radius: entry.frame == nil ? radius : 0, image: entry.texture)
                if active, let layer {
                    regions = layer.regions(for: node, selection: selection, capture: entry.frame,
                                            pixels: entry.size, camera: camera)
                    for (target, rect) in regions {
                        batch.add(rect, target.isAvailable ? [0.12, 0.52, 1, 0.34] : [0.4, 0.4, 0.4, 0.48])
                    }
                    for (target, rect) in regions where target.id == selectedTargetID {
                        batch.add(rect, [0.12, 0.52, 1, 0.44])
                    }
                }
            } else {
                batch.add(frame, light ? [1, 1, 1, 1] : [0.23, 0.23, 0.26, 1], radius: radius)
                if textures.isMissing(node.page.thumbnailRef), let label = textures.label("No image") {
                    batch.add(title.offsetBy(dx: 0, dy: frame.midY - title.midY), ink,
                              mode: 4, image: label)
                }
            }
        }
        if let box { batch.add(box, [0.78, 0.86, 1, 0.2], radius: 2) }
        if !camera.miniMap.isEmpty && !layout.bounds.isEmpty {
            let overview = camera.overview(layout.bounds)
            if overviewCache?.scene != layout.identity || overviewCache?.rect != camera.miniMap || overviewCache?.light != light {
                var base = Batch()
                base.add(camera.miniMap, light ? [0.96, 0.96, 0.97, 0.97] : [0.16, 0.16, 0.19, 0.97], radius: 9)
                if layout.nodes.count <= 160 {
                    for edge in layout.edges.values { base.route(edge, transform: overview, active: false, small: true, light: light) }
                }
                var thumbnail = ink
                thumbnail.w = 0.38
                for node in layout.nodes.values {
                    base.add(node.frame.applying(overview), thumbnail, radius: 2)
                }
                overviewCache = (layout.identity, camera.miniMap, light, base.tiles)
            }
            if let overviewCache { batch.tiles.append(contentsOf: overviewCache.tiles) }
            for id in selected {
                guard let node = layout.nodes[id] else { continue }
                batch.add(node.frame.applying(overview), ink, radius: 2)
            }
            let window = camera.bounds.applying(transform.inverted()).applying(overview)
            var viewport = ink
            viewport.w = 0.09
            batch.add(window.intersection(camera.miniMap.insetBy(dx: 3, dy: 3)), viewport, radius: 4)
        }
        flush()
        textures.finish(clear: visible.isEmpty)
        encoder.endEncoding()
        if let drawable { buffer.present(drawable) }
        buffer.commit()
        return buffer
    }

    private static let shader = """
    #include <metal_stdlib>
    using namespace metal;
    struct Tile { float4 rect, color, style; };
    struct Raster {
        float4 position [[position]];
        float2 uv, size, offset;
        float4 color, style;
    };
    vertex Raster vertexTile(uint vertexId [[vertex_id]], uint instance [[instance_id]],
                             device const Tile *tiles [[buffer(0)]], constant float4 &view [[buffer(1)]]) {
        Tile tile = tiles[instance];
        float2 uv = float2(vertexId & 1, vertexId >> 1);
        float2 point = tile.rect.xy + uv * tile.rect.zw;
        float2 clip = (point / view.xy * 2 - 1) * float2(1, -1);
        return {float4(clip, 0, 1), uv, tile.rect.zw, point - view.zw, tile.color, tile.style};
    }
    fragment float4 paint(Raster input [[stage_in]], array<texture2d<float>, 32> images [[texture(0)]]) {
        float4 color = input.color;
        float radius = input.style.x;
        int mode = int(input.style.y);
        if (mode == 1) {
            float spacing = 22 * radius;
            spacing *= exp2(ceil(log2(10.0 / spacing)));
            float2 cell = round(input.offset / spacing);
            float dist = length(input.offset - cell * spacing);
            float intensity = any(fmod(abs(cell), 2.0) > 0.5) ? smoothstep(10.0, 20.0, spacing) : 1.0;
            color.rgb += (color.r > 0.5 ? -0.17 : 0.13) * intensity * (1 - smoothstep(0.2, 0.95, dist));
            return color;
        }
        if (mode >= 5) {
            int quadrant = mode - 5;
            float2 center = float2(quadrant & 1, quadrant >> 1);
            float dist = abs(length((input.uv - center) * input.size) - (input.size.x - radius));
            color.a *= 1 - smoothstep(radius - 0.5, radius + 0.5, dist);
            return color;
        }
        if (mode == 2 || mode == 3) {
            float2 uv = mode == 2 ? input.uv : input.uv.yx;
            color.a *= 1 - smoothstep(0.45, 0.55, abs(uv.y - 0.5) + 0.5 * uv.x);
            return color;
        }
        int slot = int(input.style.z);
        if (slot >= 0) {
            constexpr sampler linearFilter(filter::linear, mip_filter::linear, address::clamp_to_edge);
            float4 texel = images[slot].sample(linearFilter, input.uv);
            if (mode == 4) color.a *= texel.a;
            else color *= texel;
        }
        radius = min(radius, min(input.size.x, input.size.y) * 0.5);
        float2 delta = abs(input.uv - 0.5) * input.size - 0.5 * input.size + radius;
        float distance = length(max(delta, 0.0)) + min(max(delta.x, delta.y), 0.0) - radius;
        color.a *= 1 - smoothstep(-0.5, 0.5, distance);
        return color;
    }
    """
}
