import MetalKit

private typealias ColorVector = SIMD4<Float>

private struct Tile {
    let rect: SIMD4<Float>
    var color: ColorVector
    let style: SIMD4<Float>
}

private struct Batch {
    var tiles: [Tile] = []
    var images: [MTLTexture] = []

    mutating func fade(from first: Int, opacity: Float) {
        guard opacity < 1 else { return }
        for index in first..<tiles.count { tiles[index].color.w *= opacity }
    }

    mutating func add(_ rect: CGRect, _ color: ColorVector, radius: CGFloat = 0, mode: Float = 0,
                      image: MTLTexture? = nil, phase: Float = 0) {
        guard !rect.isEmpty else { return }
        var slot: Float = -1
        if let image {
            if let existing = images.firstIndex(where: { $0 === image }) { slot = Float(existing) }
            else { slot = Float(images.count); images.append(image) }
        }
        tiles.append(Tile(rect: SIMD4(Float(rect.minX), Float(rect.minY), Float(rect.width), Float(rect.height)),
                          color: color, style: SIMD4(Float(radius), mode, slot, phase)))
    }

    mutating func route(_ edge: CanvasEdge, transform: CGAffineTransform, active: Bool,
                        small: Bool = false, muted: Bool = false, light: Bool = false,
                        style: CanvasGraphStyle = .init()) {
        guard let first = edge.points.first, let last = edge.points.last else { return }
        let zoom = transform.a
        let opacity: Float = small || muted ? 0.35 : edge.secondary ? 0.46 : zoom < 0.4 ? 0.78 : 1
        var color: ColorVector = light
            ? (active ? [0.10, 0.36, 0.83, 1] : [0.52, 0.59, 0.68, opacity])
            : (active ? [0.5, 0.77, 1, 1] : [0.83, 0.85, 0.91, opacity])
        color.w = style.edge(edge.transition.id, normal: color.w)
        let width: CGFloat = small ? 0.8 : active ? 2.5 : min(1.5, 1 + zoom * 2.5)
        let pattern: Float = edge.transition.status == .candidate ? 10 : edge.transition.status == .recheck ? 11 : 0
        let arrow: (index: Int, base: CGPoint)?
        if !small && (active || zoom > 0.14) {
            let length = active ? max(3, min(10, 15 * zoom)) : min(10, 15 * zoom) * min(1, (zoom - 0.14) / 0.08)
            arrow = Self.arrowBase(on: edge.points, tip: last, length: length / zoom)
        } else {
            arrow = nil
        }
        var start = first.applying(transform)
        var phase: CGFloat = 0
        func stroke(to point: CGPoint) {
            let end = point.applying(transform)
            let dx = end.x - start.x, dy = end.y - start.y
            let length = hypot(dx, dy)
            if length > 0 {
                tiles.append(Tile(rect: SIMD4(Float(start.x), Float(start.y), Float(dx), Float(dy)),
                                  color: color, style: SIMD4(Float(width / 2), pattern == 0 ? 5 : pattern, -1, Float(phase))))
                phase += length
            }
            start = end
        }
        let bodyEnd = arrow?.index ?? edge.points.count - 1
        for point in edge.points.dropFirst().prefix(bodyEnd) { stroke(to: point) }
        if let arrow {
            stroke(to: arrow.base)
            let tip = last.applying(transform)
            tiles.append(Tile(rect: [Float(tip.x), Float(tip.y), Float(tip.x - start.x), Float(tip.y - start.y)],
                              color: color, style: [0, 12, -1, 0]))
        }
    }

    private static func arrowBase(on points: [CGPoint], tip: CGPoint, length: CGFloat) -> (index: Int, base: CGPoint)? {
        // Reserve the tail across as many tessellated segments as the arrow needs.
        var remaining = length
        for index in points.indices.dropLast().reversed() {
            let start = points[index], end = points[index + 1]
            let dx = end.x - start.x, dy = end.y - start.y
            let segment = hypot(dx, dy)
            if segment > 0 && remaining <= segment {
                let fraction = remaining / segment
                let base = CGPoint(x: end.x - fraction * dx, y: end.y - fraction * dy)
                return base == tip ? nil : (index, base)
            }
            remaining -= segment
        }
        return nil
    }

    mutating func skeleton(_ frame: CGRect, widgets: [String], ink: ColorVector) {
        func rect(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat) -> CGRect {
            CGRect(x: frame.minX + x * frame.width, y: frame.minY + y * frame.height,
                   width: frame.width * w, height: frame.height * h)
        }
        var fill = ink
        fill.w = 0.11
        let rounding = frame.width * 0.025
        if widgets.contains("AppBar") { add(rect(0.08, 0.065, 0.47, 0.037), fill, radius: rounding) }
        if widgets.contains("TabBar") || widgets.contains("TextField") {
            add(rect(0.08, 0.14, 0.84, 0.066), fill, radius: rounding)
        }
        if widgets.contains("ListView") {
            for index in 0..<5 {
                let y = 0.26 + CGFloat(index) * 0.105
                add(rect(0.08, y, 0.12, 0.062), fill, radius: rounding * 2.4)
                add(rect(0.26, y, 0.62, 0.022), fill, radius: rounding)
                add(rect(0.26, y + 0.04, 0.39, 0.018), fill, radius: rounding)
            }
        } else if widgets.contains("GridView") {
            for i in 0..<4 { add(rect(i % 2 == 0 ? 0.08 : 0.53, i < 2 ? 0.26 : 0.49, 0.39, 0.20), fill, radius: rounding) }
        }
        if widgets.contains(where: { $0.hasSuffix("Button") }) { add(rect(0.08, 0.79, 0.84, 0.071), fill, radius: rounding) }
        if widgets.contains(where: { $0.hasSuffix("NavigationBar") }) {
            for i in 0..<4 { add(rect(0.1 + CGFloat(i) * 0.24, 0.92, 0.08, 0.04), fill, radius: rounding) }
        }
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
    private(set) var animating = false
    private var placeholders = Set<String>()
    private var fading = [String: TimeInterval]()
    private var sceneID: UUID?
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
                hoveredID: String? = nil, selectedRoute: String? = nil,
                box: CGRect? = nil, layer: InteractionLayer? = nil, selectedTargetID: String? = nil,
                drawable: CAMetalDrawable? = nil, light: Bool = false,
                presentation: CanvasGraphFrame? = nil,
                onResourcesReady: (() -> Void)? = nil) -> MTLCommandBuffer? {
        let formal = layout
        let layout = presentation?.layout ?? formal
        let style = presentation?.style ?? CanvasGraphStyle()
        let now = ProcessInfo.processInfo.systemUptime
        let motion = !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        animating = false
        if sceneID != layout.identity {
            sceneID = layout.identity
            placeholders = placeholders.filter { layout.nodes[$0] != nil }
            fading = fading.filter { layout.nodes[$0.key] != nil }
        }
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
        var highlighted: [CanvasEdge] = []
        for id in visible {
            guard let edge = layout.edges[id] else { continue }
            let active = selected.contains(id) || edge.transition.fromId == focus || edge.transition.toId == focus
            if edge.focusOnly && !active { continue }
            if active { highlighted.append(edge) }
            else {
                batch.route(edge, transform: transform, active: false, muted: !selected.isEmpty, light: light, style: style)
            }
        }
        for edge in highlighted {
            batch.route(edge, transform: transform, active: true, light: light, style: style)
        }
        edgeTileCount = batch.tiles.count - 1 // Exclude the grid.
        for id in visible {
            guard let node = layout.nodes[id] else { continue }
            if batch.images.count > 29 { flush() }
            let frame = node.frame.applying(transform)
            let active = selected.contains(id)
            let firstTile = batch.tiles.count
            let radius = min(frame.width, frame.height) * 0.14
            let hasThumbnail = node.page.thumbnailRef != nil
            let showPreview = hasThumbnail && frame.width >= 16
            if frame.width < 32 && !showPreview && !active && node.page.exploring != true {
                var fill: ColorVector = hasThumbnail ? [0.84, 0.85, 0.87, 1] : [0.71, 0.71, 0.75, 1]
                fill.w = style.node(id)
                batch.add(frame, fill, radius: radius)
                continue
            }
            let entry = textures.screenshot(node.page.thumbnailRef, pixels: frame.width * pixelsPerPoint, selected: active)
            if node.page.widgets != nil && entry == nil { placeholders.insert(id) }
            if entry != nil && placeholders.remove(id) != nil && motion { fading[id] = now }
            let opacity = Float(min(1, (now - (fading[id] ?? now - 1)) / 0.36))
            if opacity >= 1 { fading[id] = nil } else { animating = true }
            if entry == nil || opacity < 1 {
                batch.add(frame, light ? [1, 1, 1, 1] : [0.23, 0.23, 0.26, 1], radius: radius)
                if let widgets = node.page.widgets, !widgets.isEmpty {
                    batch.skeleton(frame, widgets: widgets, ink: ink)
                } else if frame.width >= 64, textures.isMissing(node.page.thumbnailRef), let label = textures.label("No image") {
                    batch.add(CGRect(x: frame.midX - CGFloat(label.width) / 4, y: frame.midY - 9,
                                     width: CGFloat(label.width) / 2, height: 18), ink, mode: 4, image: label)
                }
            }
            var screen = frame
            var rounding = radius
            if let entry {
                let scale = min(frame.width / entry.size.width, frame.height / entry.size.height)
                let image = abs(scale * entry.size.height - frame.height) < 0.001 && abs(scale * entry.size.width - frame.width) < 0.001 ? frame : CGRect(x: frame.midX - entry.size.width * scale / 2,
                                   y: frame.midY - entry.size.height * scale / 2,
                                   width: entry.size.width * scale, height: entry.size.height * scale)
                screen = image
                // Preserve every pixel of discovery captures with interactive regions at the corners.
                if entry.frame != nil { rounding = 0 }
                batch.add(image, [1, 1, 1, opacity], radius: rounding, image: entry.texture)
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
            }
            var stroke = ink
            stroke.w = active ? 0.95 : light ? 0.62 : 0.45
            batch.add(screen, stroke, radius: rounding, mode: 6, phase: active ? 1.5 : 0.75)
            if node.page.stale == true && node.page.exploring != true {
                batch.add(CGRect(x: frame.maxX - 9, y: frame.minY, width: 8, height: 8), [0.93, 0.58, 0.12, 1], radius: 4)
            }
            if node.page.exploring == true {
                let phase = motion ? Float(now.truncatingRemainder(dividingBy: 1.8) / 1.8) : 0.5
                batch.add(frame, [0.29, 0.64, 1, 0.38], radius: radius, mode: 9, phase: phase)
                if motion { animating = true }
            }
            batch.fade(from: firstTile, opacity: style.node(id))
        }
        // Text lives in screen coordinates. It never changes layout, hit targets or edge routes.
        var selectedLabel = CGRect.null
        for id in [focus, hoveredID == focus ? nil : hoveredID].compactMap({ $0 }) {
            guard let node = layout.nodes[id] else { continue }
            let frame = node.frame.applying(transform)
            guard camera.bounds.intersects(frame) else { continue }
            if batch.images.count > 29 { flush() }
            let route = selectedRoute ?? (id.hasPrefix("/") ? id : nil)
            let detail = id == focus && route != node.page.title ? route : nil
            guard let title = textures.label(node.page.title) else { continue }
            let path = detail.flatMap { $0.isEmpty ? nil : textures.label($0) }
            let titleWidth = CGFloat(title.width) / 2
            let width = 16 + titleWidth + (path.map { 8 + CGFloat($0.width) / 2 } ?? 0)
            let x = max(4, min(frame.midX - width / 2, camera.size.width - width - 4))
            let y = max(CanvasCamera.toolbarClearance, frame.minY - 30)
            let rect = CGRect(x: x.rounded(), y: y.rounded(), width: width, height: 24)
            guard !rect.intersects(selectedLabel) else { continue }
            if id == focus { selectedLabel = rect }
            let fill: ColorVector = light ? [0.91, 0.92, 0.94, 1] : [0.24, 0.25, 0.28, 1]
            let firstTile = batch.tiles.count
            batch.add(rect, fill, radius: 6)
            batch.add(CGRect(x: rect.minX + 8, y: rect.minY + 3, width: titleWidth, height: 18), ink, mode: 4, image: title)
            if let path {
                var secondary = ink
                secondary.w = 0.69
                batch.add(CGRect(x: rect.minX + 16 + titleWidth, y: rect.minY + 3, width: CGFloat(path.width) / 2,
                                 height: 18), secondary, mode: 4, image: path)
            }
            batch.fade(from: firstTile, opacity: style.node(id))
        }
        if let box { batch.add(box, [0.78, 0.86, 1, 0.2], radius: 2) }
        // The minimap remains a stable overview while the Spotlight geometry moves.
        if !camera.miniMap.isEmpty && !formal.bounds.isEmpty {
            let overview = camera.overview(formal.bounds)
            if overviewCache?.scene != formal.identity || overviewCache?.rect != camera.miniMap || overviewCache?.light != light {
                var base = Batch()
                base.add(camera.miniMap, light ? [0.96, 0.96, 0.97, 0.97] : [0.16, 0.16, 0.19, 0.97], radius: 9)
                if formal.nodes.count <= 160 {
                    for edge in formal.edges.values where !edge.focusOnly { base.route(edge, transform: overview, active: false, small: true, light: light) }
                }
                var thumbnail = ink
                thumbnail.w = 0.38
                for node in formal.nodes.values {
                    base.add(node.frame.applying(overview), thumbnail, radius: 2)
                }
                overviewCache = (formal.identity, camera.miniMap, light, base.tiles)
            }
            if let overviewCache { batch.tiles.append(contentsOf: overviewCache.tiles) }
            for id in selected {
                guard let node = formal.nodes[id] else { continue }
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
        int mode = int(tile.style.y);
        if (mode == 5 || mode == 10 || mode == 11) {
            // Each line tile spans the segment plus an antialiasing fringe at the joins.
            float len = length(tile.rect.zw);
            float2 tangent = tile.rect.zw / len;
            float fringe = tile.style.x + 0.5;
            float2 local = float2(mix(-fringe, len + fringe, uv.x), (2 * uv.y - 1) * fringe);
            point = tile.rect.xy + local.x * tangent + local.y * float2(-tangent.y, tangent.x);
            tile.rect.zw = float2(len, 0);
            uv = local;
        }
        if (mode == 12) {
            float2 delta = tile.rect.zw;
            point = tile.rect.xy - (1 - uv.x) * delta + (uv.y - 0.5) * float2(-delta.y, delta.x);
        }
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
        if (mode == 5 || mode == 10 || mode == 11) {
            float along = clamp(input.uv.x, 0.0, input.size.x);
            float d = length(input.uv - float2(along, 0.0));
            color.a *= 1 - smoothstep(radius - 0.5, radius + 0.5, d);
            if (mode != 5) {
                float t = fmod(input.style.w + along, mode == 10 ? 11.0 : 17.0);
                if (mode == 11) color.rgb = float3(0.58);
                if (t > 6.5 && !(mode == 11 && t > 10 && t < 12.5)) color.a = 0;
            }
            return color;
        }
        if (mode == 9) {
            float d = abs(input.uv.y - (input.style.w * 1.44 - 0.22));
            color.a *= 0.18 + 0.82 * (1 - smoothstep(0.0, 0.22, d));
        }
        if (mode == 12) {
            color.a *= 1 - smoothstep(0.45, 0.55, abs(input.uv.y - 0.5) + 0.5 * input.uv.x);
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
        if (mode == 6) color.a *= smoothstep(-0.5, 0.5, distance + input.style.w);
        color.a *= 1 - smoothstep(-0.5, 0.5, distance);
        return color;
    }
    """
}
