import AppKit

struct DiscoveryPreview: InteractionSource {
    private struct Evidence: Decodable {
        struct View: Decodable, Equatable {
            struct Target: Decodable, Equatable {
                struct Point: Decodable, Equatable {
                    let x: CGFloat
                    let y: CGFloat
                }

                let id: String
                let key: String?
                let widgetType: String
                let visibleRegion: Rect?
                let identityStatus: String?
                let hitPoint: Point?
                let actions: [InteractionLayer.Action]
            }

            let viewId: String
            let viewport: Rect?
            let targets: [Target]
        }

        struct Rect: Decodable, Equatable {
            let x: CGFloat
            let y: CGFloat
            let width: CGFloat
            let height: CGFloat

            var rect: CGRect? {
                guard [x, y, width, height].allSatisfy(\.isFinite), width > 0, height > 0 else { return nil }
                return CGRect(x: x, y: y, width: width, height: height)
            }
        }

        struct Screenshot: Decodable {
            let path: String
            let frameId: String
            let viewId: String
        }

        struct Overlay: Decodable {
            let observationPath: String?
            let screenshot: Screenshot?
        }

        let protocolVersion: Int
        let mode: String
        let frameId: String
        let views: [View]
        let screenshot: Screenshot?
        let overlay: Overlay?
    }

    private struct Envelope: Decodable {
        let data: Evidence
    }

    private enum LoadError: LocalizedError {
        case invalidObservation

        var errorDescription: String? { "Choose a blackbox discovery observation from Fliwright CLI v1." }
    }

    let snapshot: MapSnapshot
    let title: String
    private let layers: [String: InteractionLayer]
    private let images: [String: CanvasImage]
    private let frames: [String: CGRect]

    init(contentsOf url: URL) throws {
        let data = try Data(contentsOf: url)
        let decoder = JSONDecoder()
        guard let evidence = (try? decoder.decode(Evidence.self, from: data)) ??
                (try? decoder.decode(Envelope.self, from: data).data),
              evidence.protocolVersion == 1, evidence.mode == "blackbox", !evidence.frameId.isEmpty,
              !evidence.views.isEmpty, Set(evidence.views.map(\.viewId)).count == evidence.views.count,
              evidence.views.allSatisfy({ view in
                  !view.viewId.isEmpty && Set(view.targets.map(\.id)).count == view.targets.count &&
                  view.targets.allSatisfy { target in
                      !target.id.isEmpty && Set(target.actions.map(\.id)).count == target.actions.count
                  }
              })
        else { throw LoadError.invalidObservation }

        let screenshot = evidence.screenshot ?? evidence.overlay?.screenshot
        let folder = url.deletingLastPathComponent()
        let aligned = screenshot?.frameId == evidence.frameId && evidence.views.contains { $0.viewId == screenshot?.viewId }
        let bitmap = aligned ? screenshot.flatMap { Self.readCapture($0, evidence: evidence, beside: folder) } : nil
        let pages = evidence.views.map { view in
            MapSurface(id: view.viewId, title: "View \(view.viewId)",
                       thumbnailRef: bitmap != nil && view.viewId == screenshot?.viewId ? "capture/\(view.viewId)" : nil)
        }
        let map = MapSnapshot(projectId: url.absoluteString, revision: 1, surfaces: pages, transitions: [])
        var layers: [String: InteractionLayer] = [:]
        var images: [String: CanvasImage] = [:]
        var frames: [String: CGRect] = [:]
        for (index, view) in evidence.views.enumerated() {
            let page = pages[index]
            let reference = page.thumbnailRef ?? "capture/\(view.viewId)"
            let frame = CaptureFrame(observationId: url.absoluteString, viewId: view.viewId,
                                     frameId: evidence.frameId, reference: reference)
            let viewport = view.viewport?.rect
            let logicalSize = viewport?.size ?? .zero
            var toPixels = CGAffineTransform.identity
            var displaySize = CGSize(width: 440, height: 330)
            if let bitmap, page.thumbnailRef != nil {
                images[reference] = CanvasImage(image: bitmap, frame: frame)
                if logicalSize.width > 0 && logicalSize.height > 0 {
                    toPixels = CGAffineTransform(scaleX: CGFloat(bitmap.width) / logicalSize.width,
                                                 y: CGFloat(bitmap.height) / logicalSize.height)
                }
                let scale = 440 / CGFloat(max(bitmap.width, bitmap.height))
                displaySize = CGSize(width: CGFloat(bitmap.width) * scale, height: CGFloat(bitmap.height) * scale)
            }
            frames[page.id] = CGRect(origin: CGPoint(x: CGFloat(index % 3) * 540, y: CGFloat(index / 3) * 550),
                                     size: displaySize)
            let targets = view.targets.map { target in
                let visible = viewport.flatMap { viewport in
                    target.visibleRegion?.rect.map { $0.offsetBy(dx: -viewport.minX, dy: -viewport.minY) }
                }
                let hit = target.hitPoint.flatMap { sample in
                    viewport.map { CGPoint(x: sample.x - $0.minX, y: sample.y - $0.minY) }
                }
                return InteractionLayer.Target(id: target.id, name: target.key ?? target.widgetType,
                                               actions: target.actions, path: [], visible: visible.map { [$0] } ?? [],
                                               stable: target.identityStatus == "stable", hitPoint: hit)
            }
            let notice: String?
            if screenshot != nil && !aligned { notice = "The screenshot belongs to a different frame or view." }
            else if page.thumbnailRef == nil { notice = "No matching screenshot is available for this view." }
            else if !targets.contains(where: { !$0.visible.isEmpty }) { notice = "No hotspot geometry is available." }
            else { notice = nil }
            layers[page.id] = InteractionLayer(selection: map.selection(.surface, ids: [page.id]), frame: frame,
                                               logicalSize: logicalSize, toPixels: toPixels, targets: targets,
                                               previewNotice: notice)
        }
        title = url.deletingPathExtension().lastPathComponent
        snapshot = map
        self.layers = layers
        self.images = images
        self.frames = frames
    }

    @MainActor var assets: CanvasAssets {
        CanvasAssets(frames: frames) { images[$0] }
    }

    func observation(for selection: SelectionIntent) -> InteractionLayer? {
        guard selection.kind == .surface, let id = selection.ids.first, layers[id]?.selection == selection else { return nil }
        return layers[id]
    }

    func inspect(_ request: InspectorRequest) async throws -> InspectorDetails {
        guard request.selection.isValid(in: snapshot) else { throw MapError.invalidSelection }
        return InspectorDetails(request: request, route: nil, state: nil, scenario: nil, incoming: [], outgoing: [],
                                evidenceRefs: [], testRefs: [])
    }

    private static func readCapture(_ screenshot: Evidence.Screenshot, evidence: Evidence, beside folder: URL) -> CGImage? {
        guard screenshot.path.hasPrefix("/") else { return readPNG(screenshot.path, beside: folder) }
        guard evidence.screenshot == nil, let path = evidence.overlay?.observationPath, path.hasPrefix("/") else { return nil }
        let file = URL(fileURLWithPath: path).resolvingSymlinksInPath()
        guard file.pathExtension == "json", let data = try? Data(contentsOf: file),
              let saved = try? JSONDecoder().decode(Evidence.self, from: data),
              saved.protocolVersion == evidence.protocolVersion, saved.mode == evidence.mode,
              saved.frameId == evidence.frameId, saved.views == evidence.views,
              let capture = saved.screenshot, capture.frameId == screenshot.frameId, capture.viewId == screenshot.viewId,
              file.deletingLastPathComponent().appendingPathComponent(capture.path).standardizedFileURL ==
                URL(fileURLWithPath: screenshot.path).standardizedFileURL else { return nil }
        return readPNG(capture.path, beside: file.deletingLastPathComponent())
    }

    private static func readPNG(_ path: String, beside folder: URL) -> CGImage? {
        guard path.split(separator: "/", omittingEmptySubsequences: false).allSatisfy({
            !$0.isEmpty && $0 != "." && $0 != ".."
        }) else { return nil }
        let root = folder.resolvingSymlinksInPath().standardizedFileURL
        let file = root.appendingPathComponent(path).resolvingSymlinksInPath().standardizedFileURL
        guard file.pathComponents.starts(with: root.pathComponents),
              let provider = CGDataProvider(url: file as CFURL) else { return nil }
        return CGImage(pngDataProviderSource: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
    }
}
