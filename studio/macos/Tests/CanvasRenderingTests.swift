import MetalKit
import SwiftUI
import XCTest
@testable import StudioApp

@MainActor
final class CanvasRenderingTests: XCTestCase {
    func testProjectMapLoadsCapturedPNGAndRefreshesWhenOnlyEvidenceChanges() throws {
        let image = try XCTUnwrap(Bundle.main.url(forResource: "StoreCatalog", withExtension: "png"))
        let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString).resolvingSymlinksInPath()
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let file = folder.appending(path: "observation-\(String(repeating: "a", count: 64)).png")
        try FileManager.default.copyItem(at: image, to: file)
        func decode(_ ref: String?) throws -> ReviewSnapshot {
            let json = """
            {"version":{"kind":"local"},"contextKey":"context","mode":"blackbox","projectRevision":"p",
             "workingRevision":"w","overlayRevision":"o","pending":[],"missingEvidence":[],"transitions":[],
             "surfaces":[{"kind":"surface","id":"home","name":"Home","thumbnailRef":\(ref.map { "\"\($0)\"" } ?? "null")}]}
            """
            return try JSONDecoder().decode(ReviewSnapshot.self, from: Data(json.utf8))
        }
        let review = try decode(file.path)
        let source = try review.source(projectId: "project", revision: 1)
        let reference = try XCTUnwrap(source.snapshot.surfaces.first?.thumbnailRef)
        XCTAssertFalse(try review.matchesCanvas(decode(nil)))
        let cache = try CanvasRenderer(assets: .project()).textures
        cache.begin(source.snapshot)
        defer { cache.finish(clear: true) }
        XCTAssertNotNil(cache.screenshot(reference, pixels: 144, selected: false))
        try FileManager.default.removeItem(at: file)
        XCTAssertNil(CanvasAssets.project().resolve(reference))
    }

    func testZoomReusesLevelsAndInvalidatesAllLevelsOnReplacement() throws {
        let assets = try CanvasAssets.offline()
        var source = try XCTUnwrap(assets.resolve("demo/home"))
        var loads = 0
        let cache = try CanvasRenderer(assets: CanvasAssets { _ in
            loads += 1
            return source
        }).textures
        func draw(_ pixels: CGFloat, revision: Int = 1) throws -> CanvasTextures.Entry {
            cache.begin(MapSnapshot(projectId: "zoom", revision: revision, surfaces: [], transitions: []))
            defer { cache.finish(clear: false) }
            return try XCTUnwrap(cache.screenshot("page", pixels: pixels, selected: false))
        }
        let preview = try draw(120)
        let sharp = try draw(310)
        XCTAssertEqual(cache.count, 2)
        XCTAssertEqual(cache.byteCount, preview.texture.allocatedSize + sharp.texture.allocatedSize)
        for _ in 0..<12 {
            XCTAssertTrue(try draw(140).texture === sharp.texture)
            XCTAssertTrue(try draw(120).texture === preview.texture)
            XCTAssertTrue(try draw(170).texture === sharp.texture)
            XCTAssertTrue(try draw(560).texture === sharp.texture)
        }
        XCTAssertEqual(loads, 2)
        source.frame = CaptureFrame(observationId: "o", viewId: "v", frameId: "2", reference: "page")
        XCTAssertEqual(try draw(120, revision: 2).frame, source.frame)
        XCTAssertEqual(try draw(310, revision: 2).frame, source.frame)
        XCTAssertEqual(loads, 3)
        source = try XCTUnwrap(assets.resolve("demo/cart"))
        XCTAssertFalse(try draw(310, revision: 3).texture === sharp.texture)
        XCTAssertEqual(cache.count, 1)
        XCTAssertFalse(try draw(120, revision: 3).texture === preview.texture)
    }

    func testProgressiveZoomKeepsPreviewAndCancelsUnwantedUpgrade() async throws {
        let assets = try CanvasAssets.offline()
        let cache = try CanvasRenderer(assets: assets).textures
        let map = try OfflineMap.load().snapshot
        var widths: [Int] = []
        func draw(_ zoom: CGFloat) -> Int? {
            cache.begin(map, zoom: zoom) { [weak cache] in
                if let entry = cache?.screenshot("demo/home", pixels: 440, selected: true) {
                    widths.append(entry.texture.width)
                }
            }
            defer { cache.finish(clear: false) }
            return cache.screenshot("demo/home", pixels: 440 * zoom, selected: true)?.texture.width
        }
        XCTAssertNil(draw(1))
        for _ in 0..<200 where cache.isLoading { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(widths, [144, 440])
        XCTAssertEqual(draw(0.25), 144)
        XCTAssertEqual(draw(1), 440)
        XCTAssertFalse(cache.isLoading)

        let other = try CanvasRenderer(assets: assets).textures
        other.begin(map, zoom: 0.25)
        _ = other.screenshot("demo/home", pixels: 110, selected: true)
        other.finish(clear: false)
        // Establish the initial interactive camera, then cross the threshold and reverse.
        for zoom in [0.25, 0.9, 0.25] {
            other.begin(map, zoom: zoom) { XCTFail("An obsolete level was published") }
            XCTAssertEqual(other.screenshot("demo/home", pixels: 440 * zoom, selected: true)?.texture.width, 144)
            other.finish(clear: false)
        }
        try await Task.sleep(for: .milliseconds(120))
        XCTAssertFalse(other.isLoading)
        XCTAssertEqual(other.count, 1)
        other.begin(map, zoom: 1) {}
        XCTAssertEqual(other.screenshot("demo/home", pixels: 440, selected: true)?.texture.width, 144)
        other.finish(clear: false)
        for _ in 0..<200 where other.isLoading { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(other.count, 2)
    }

    func testLevelEvictionPinsDisplayedTextureOnly() throws {
        let assets = try CanvasAssets.offline()
        let renderer = try CanvasRenderer(assets: assets)
        let cache = CanvasTextures(device: renderer.device, assets: assets, budget: 1)
        let map = try OfflineMap.load().snapshot
        for pixels: CGFloat in [100, 400, 100] {
            cache.begin(map)
            let entry = try XCTUnwrap(cache.screenshot("demo/home", pixels: pixels, selected: false))
            cache.finish(clear: false)
            XCTAssertEqual(entry.texture.width, pixels == 100 ? 144 : 440)
            XCTAssertEqual(cache.count, 1)
            XCTAssertEqual(cache.byteCount, entry.texture.allocatedSize)
        }
        cache.begin(map)
        cache.finish(clear: true)
        XCTAssertEqual(cache.byteCount, 0)
    }

    func testEdgeDetailPreservesRoutesAndSelectedDirection() throws {
        let pages = [MapSurface(id: "a", title: "A"), MapSurface(id: "b", title: "B")]
        let edge = MapTransition(id: "ab", fromId: "a", toId: "b")
        let graph = MapSnapshot(projectId: "edges", revision: 1, surfaces: pages, transitions: [edge])
        let layout = CanvasLayout(graph, fixed: [
            "a": CGRect(x: 0, y: 0, width: 220, height: 420),
            "b": CGRect(x: 302, y: 540, width: 220, height: 420)
        ])
        let renderer = try CanvasRenderer(assets: CanvasAssets())
        let size = CGSize(width: 800, height: 800)
        let output = try target(renderer, size: size)
        func tiles(_ zoom: CGFloat, selected: Bool = false, scene: CanvasLayout? = nil) throws -> Int {
            let camera = CanvasCamera(size: size, viewport: Viewport(center: CGPoint(x: 260, y: 480), zoom: zoom))
            let selection = selected ? graph.selection(.transition, ids: ["ab"]) : graph.selection(.none)
            _ = try complete(renderer.render(to: output, layout: scene ?? layout, camera: camera, selection: selection))
            return renderer.edgeTileCount
        }
        let points = try XCTUnwrap(layout.edges["ab"]).points
        XCTAssertEqual(try tiles(0.72), points.count)
        XCTAssertEqual(try tiles(0.20), points.count)
        XCTAssertEqual(try tiles(0.10), points.count - 1)
        XCTAssertLessThan(try tiles(0.10, selected: true), points.count, "The arrowhead replaces the curved tail")
        let straight = CanvasLayout(projecting: layout, frames: [:], routes: [edge.id: [points[0], points[points.count - 1]]], foreground: [])
        XCTAssertEqual(try tiles(0.10, scene: straight), 1)
        XCTAssertEqual(try tiles(0.10, selected: true, scene: straight), 2, "Selection shows the arrowhead below the usual zoom threshold")
        let midpoint = CGPoint(x: 259.5, y: 480)
        XCTAssertEqual(layout.hit(midpoint, tolerance: 0.1, zoom: 0.10).ids, ["ab"])
        XCTAssertEqual(layout.hit(midpoint, tolerance: 0.1, zoom: 0.72).ids, ["ab"])
        XCTAssertEqual(layout.hit(CGPoint(x: 261, y: 210), tolerance: 1).kind, .none)
    }

    func testSpotlightArrowheadsTaperTowardTheirDestination() throws {
        let neighbors: [(id: String, dx: CGFloat, dy: CGFloat)] = [
            ("left", -1, 0), ("right", 1, 0), ("top", 0, -1), ("bottom", 0, 1)
        ]
        let pages = (["root"] + neighbors.map(\.id)).map { MapSurface(id: $0, title: $0) }
        let edges = neighbors.map { MapTransition(id: $0.id, fromId: "root", toId: $0.id) }
        let graph = MapSnapshot(projectId: "arrows", revision: 1, surfaces: pages, transitions: edges)
        let root = CGRect(x: 176, y: 176, width: 48, height: 48)
        var frames = ["root": root]
        for (id, dx, dy) in neighbors {
            frames[id] = root.offsetBy(dx: 140 * dx, dy: 140 * dy)
        }
        let base = CanvasLayout(graph, fixed: frames)
        let size = CGSize(width: 400, height: 400)
        let camera = CanvasCamera(size: size, viewport: Viewport(center: CGPoint(x: 200, y: 200), zoom: 1))
        let spotlight = try XCTUnwrap(CanvasSpotlight(layout: base, root: "root", camera: camera))
        let renderer = try CanvasRenderer(assets: CanvasAssets())
        let output = try target(renderer, size: size)
        _ = try complete(renderer.render(to: output, layout: base, camera: camera,
                                         selection: graph.selection(.surface, ids: ["root"]), light: true,
                                         presentation: CanvasGraphFrame(layout: spotlight.layout, style: spotlight.style, camera: camera)))

        for (id, dx, dy) in neighbors {
            let tip = try XCTUnwrap(spotlight.layout.edges[id]?.points.last).applying(camera.transform)
            func redChannel(behindTip distance: CGFloat) -> UInt8 {
                // Sample beside the thin stroke, where only the wide end of the arrow is painted.
                let x = Int(tip.x - dx * distance - dy * 3)
                let y = Int(tip.y - dy * distance + dx * 3)
                var pixel = [UInt8](repeating: 0, count: 4)
                output.getBytes(&pixel, bytesPerRow: 4, from: MTLRegionMake2D(x, y, 1, 1), mipmapLevel: 0)
                return pixel[2]
            }
            XCTAssertLessThan(redChannel(behindTip: 8), 128, id)
            XCTAssertGreaterThan(redChannel(behindTip: 2), 128, id)
        }
    }

    func testCurvedStrokeLeavesRoomForTheArrowhead() throws {
        let pages = ["a", "b"].map { MapSurface(id: $0, title: $0) }
        let edge = MapTransition(id: "ab", fromId: "a", toId: "b")
        let graph = MapSnapshot(projectId: "arrow-room", revision: 1, surfaces: pages, transitions: [edge])
        let base = CanvasLayout(graph, fixed: [
            "a": CGRect(x: 30, y: 124, width: 36, height: 48),
            "b": CGRect(x: 220, y: 118, width: 36, height: 48)
        ])
        let layout = CanvasLayout(projecting: base, frames: [:], routes: [edge.id: [
            CGPoint(x: 66, y: 148), CGPoint(x: 213, y: 148),
            CGPoint(x: 216, y: 147), CGPoint(x: 217, y: 145), CGPoint(x: 217, y: 142)
        ]], foreground: [])
        let size = CGSize(width: 300, height: 260)
        let camera = CanvasCamera(size: size, viewport: Viewport(center: CGPoint(x: 150, y: 130), zoom: 1))
        let renderer = try CanvasRenderer(assets: CanvasAssets())
        let output = try target(renderer, size: size)
        _ = try complete(renderer.render(to: output, layout: layout, camera: camera,
                                         selection: graph.selection(.transition, ids: [edge.id]), light: true))

        func red(_ x: Int, _ y: Int) -> UInt8 {
            var pixel = [UInt8](repeating: 0, count: 4)
            output.getBytes(&pixel, bytesPerRow: 4, from: MTLRegionMake2D(x, y, 1, 1), mipmapLevel: 0)
            return pixel[2]
        }
        XCTAssertLessThan(red(209, 148), 100, "The curve reaches the arrowhead")
        XCTAssertLessThan(red(215, 145), 100, "The arrowhead follows the curve into the node")
        XCTAssertGreaterThan(red(217, 147), 180, "The old curve does not protrude beside the arrowhead")
        XCTAssertGreaterThan(red(217, 141), 180, "The stroke cap does not extend past the tip")
    }

    func testTextureLODRevalidatesContentAndCaptureAcrossRevisions() throws {
        let assets = try CanvasAssets.offline()
        var image = try XCTUnwrap(assets.resolve("demo/home"))
        let renderer = try CanvasRenderer(assets: CanvasAssets { _ in image })
        let cache = renderer.textures
        func load(_ revision: Int, pixels: CGFloat = 132, project: String = "map") throws -> CanvasTextures.Entry {
            cache.begin(MapSnapshot(projectId: project, revision: revision, surfaces: [], transitions: []))
            let entry = try XCTUnwrap(cache.screenshot("same-ref", pixels: pixels, selected: true))
            cache.finish(clear: false)
            return entry
        }
        let low = try load(1)
        XCTAssertLessThan(low.texture.width, image.image.width)
        XCTAssertGreaterThanOrEqual(low.texture.width, 132)
        XCTAssertEqual(low.size, CGSize(width: 440, height: 840))
        let label = try XCTUnwrap(cache.label("Home"))
        image.frame = CaptureFrame(observationId: "n", viewId: "main", frameId: "2", reference: "same-ref")
        let updated = try load(2)
        XCTAssertTrue(updated.texture === low.texture)
        XCTAssertEqual(updated.frame, image.frame)
        XCTAssertTrue(cache.label("Home") === label)
        image = try XCTUnwrap(assets.resolve("demo/product"))
        let changed = try load(3)
        XCTAssertFalse(changed.texture === low.texture)
        XCTAssertNil(changed.frame)
        let high = try load(3, pixels: 410)
        XCTAssertEqual(high.texture.width, 440)
        XCTAssertFalse(try load(3, pixels: 410, project: "other").texture === high.texture)
        XCTAssertEqual(cache.count, 1)
    }

    func testAsyncViewportDropsStaleBatchesAndDrainsVisibleRequests() async throws {
        let assets = try CanvasAssets.offline()
        let sample = try XCTUnwrap(assets.resolve("demo/home"))
        var loads: [String] = []
        let renderer = try CanvasRenderer(assets: CanvasAssets { reference in
            loads.append(reference)
            return sample
        })
        let cache = renderer.textures
        let first = MapSnapshot(projectId: "a", revision: 1, surfaces: [], transitions: [])
        let second = MapSnapshot(projectId: "a", revision: 2, surfaces: [], transitions: [])
        var invalidations = 0
        cache.begin(first) { invalidations += 1 }
        XCTAssertNil(cache.screenshot("stale", pixels: 120, selected: false))
        cache.finish(clear: false)
        for _ in 0..<2 {
            cache.begin(second) { invalidations += 1 }
            for id in 0..<20 {
                XCTAssertNil(cache.screenshot("p\(id)", pixels: 120, selected: id == 0))
                XCTAssertNil(cache.label("Page \(id)"))
            }
            cache.finish(clear: false)
        }
        XCTAssertEqual(cache.count, 0)
        for _ in 0..<300 where cache.count < 40 { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(cache.count, 40)
        XCTAssertEqual(loads.first, "stale")
        XCTAssertEqual(loads.dropFirst().first, "p0")
        XCTAssertEqual(loads.count, 21)
        XCTAssertEqual(invalidations, 5)
        cache.begin(second)
        let firstVisible = try XCTUnwrap(cache.screenshot("p0", pixels: 120, selected: true))
        XCTAssertLessThan(firstVisible.texture.width, sample.image.width)
        XCTAssertEqual(loads.count, 21)
        cache.finish(clear: false)
        cache.begin(second) { invalidations += 1 }
        _ = cache.screenshot("leaving", pixels: 120, selected: true)
        cache.finish(clear: false)
        cache.begin(second) { invalidations += 1 }
        cache.finish(clear: true)
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(cache.count, 0)
        XCTAssertEqual(cache.byteCount, 0)
    }

    func testRepeatedPanAndZoomReusesPageTextures() throws {
        let map = try OfflineMap.load().snapshot
        let assets = try CanvasAssets.offline()
        var loads = 0
        let renderer = try CanvasRenderer(assets: CanvasAssets(frames: assets.frames) { reference in
            loads += 1
            return assets.resolve(reference)
        })
        let scene = CanvasLayout(map, fixed: assets.frames)
        var camera = CanvasCamera(size: CGSize(width: 1024, height: 760))
        camera.fit(scene.bounds)
        let output = try target(renderer, size: CGSize(width: 2048, height: 1520))
        let selected = map.selection(.surface, ids: ["product"])
        _ = try complete(renderer.render(to: output, layout: scene, camera: camera, selection: selected))
        let initialLoads = loads
        XCTAssertEqual(initialLoads, map.surfaces.count)
        var times: [Double] = []
        var encode: [Double] = []
        for step in 0..<96 {
            let forwards = step % 24 < 12
            camera.pan(CGPoint(x: forwards ? 36 : -36, y: 0))
            camera.zoom(by: forwards ? 1.025 : 1 / 1.025, at: CGPoint(x: 512, y: 380))
            let start = ProcessInfo.processInfo.systemUptime
            let buffer = renderer.render(to: output, layout: scene, camera: camera, selection: selected)
            encode.append((ProcessInfo.processInfo.systemUptime - start) * 1000)
            _ = try complete(buffer)
            times.append((ProcessInfo.processInfo.systemUptime - start) * 1000)
        }
        print("PanBench reloads \(loads - initialLoads) encode p95 ms \(encode.sorted()[91]) sync p95 ms \(times.sorted()[91]) max ms \(times.max() ?? 0)")
        XCTAssertEqual(loads, initialLoads)
    }

    func testLiveRunReturnsToSelectedMapAfterExpansion() async throws {
        let runtime = try ProjectRuntime(root: FileManager.default.temporaryDirectory)
        defer { runtime.close() }
        let canvas = try MetalCanvas(assets: .offline())
        let shell = ProjectShell(project: ProjectInfo(name: "Demo", branch: "main"),
                                 source: try OfflineMap.load(), canvas: canvas)
        let window = NSWindow(contentRect: CGRect(x: 0, y: 0, width: 1280, height: 820),
                              styleMask: [.titled, .closable, .resizable, .fullSizeContentView],
                              backing: .buffered, defer: false)
        func workspace(_ mode: LivePresentation) -> some View {
            LiveWorkspace(runtime: runtime, browser: runtime.browser, presentation: .constant(mode)) {
                MapWorkspace(shell: shell, runtime: runtime)
                    .background(CanvasWindowStyle())
            }
        }
        let host = NSHostingView(rootView: workspace(.hidden))
        window.contentView = host
        window.makeKeyAndOrderFront(nil)
        defer { window.orderOut(nil) }
        for _ in 0..<150 where canvas.scene == nil || canvas.bounds.isEmpty {
            try await Task.sleep(for: .milliseconds(10))
        }
        shell.selectPage("product")
        let request = try XCTUnwrap(shell.request)
        let initial = canvas.bounds.width
        func show(_ mode: LivePresentation, _ name: String) async throws {
            host.rootView = workspace(mode)
            try await Task.sleep(for: .milliseconds(250))
            window.layoutIfNeeded()
            if let folder = ProcessInfo.processInfo.environment["STUDIO_CAPTURE"] {
                try "\(window.windowNumber) \(name)\n".write(toFile: "\(folder)/window", atomically: true, encoding: .utf8)
                try await Task.sleep(for: .milliseconds(600))
            }
            XCTAssertEqual(shell.request, request)
            XCTAssertTrue(window.titlebarAppearsTransparent)
            XCTAssertEqual(window.titlebarSeparatorStyle, .none)
        }
        try await show(.side, "07-live-side")
        let sideWidth = canvas.bounds.width
        XCTAssertGreaterThan(sideWidth, 0)
        XCTAssertLessThan(sideWidth, initial)
        XCTAssertEqual(shell.anchor?.id, "product")
        try await show(.full, "08-live-full")
        XCTAssertEqual(canvas.bounds.width, sideWidth)
        let center = canvas.convert(CGPoint(x: canvas.bounds.midX, y: canvas.bounds.midY), to: nil)
        XCTAssertFalse(host.hitTest(center) === canvas, "Live Run owns input across the full window")
        try await show(.side, "09-live-restored")
        XCTAssertTrue(canvas.window === window)
        XCTAssertEqual(canvas.bounds.width, sideWidth)
        XCTAssertEqual(shell.anchor?.id, "product")
        try await show(.hidden, "10-live-closed")
        XCTAssertEqual(canvas.bounds.width, initial)
        XCTAssertEqual(shell.anchor?.id, "product")

        window.setContentSize(CGSize(width: 850, height: 650))
        try await show(.side, "11-narrow")
        let compactSize = canvas.bounds.size
        shell.showInspector()
        try await show(.side, "12-narrow-details")
        XCTAssertEqual(canvas.bounds.width, compactSize.width)
        XCTAssertLessThan(canvas.bounds.height, compactSize.height)
        XCTAssertGreaterThan(canvas.bounds.height, 180)
        XCTAssertEqual(shell.anchor?.id, "product")
    }

    func testProjectWindowWalkthrough() async throws {
        let map = try OfflineMap.load()
        let canvas = try MetalCanvas(assets: .offline())
        let info = ProjectInfo(name: "Exio App", branch: "main")
        let shell = ProjectShell(project: info, source: map, canvas: canvas, actions: MapAction.offline)
        let capture = ProcessInfo.processInfo.environment["STUDIO_CAPTURE"]
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1586, height: 992),
                              styleMask: [.titled, .closable, .resizable, .miniaturizable, .fullSizeContentView],
                              backing: .buffered, defer: false)
        window.title = info.name
        let host = NSHostingView(rootView: ProjectWindow(shell: shell))
        host.frame = window.contentLayoutRect
        window.contentView = host
        window.makeKeyAndOrderFront(nil)
        defer { window.orderOut(nil) }
        window.setFrame(CGRect(x: 0, y: 0, width: 1586, height: 992), display: true)
        for _ in 0..<150 where canvas.scene == nil || canvas.bounds.width < 1 {
            try await Task.sleep(for: .milliseconds(10))
        }
        let scene = try XCTUnwrap(canvas.scene)
        shell.fitMap()
        let browsing = shell.viewport
        func settle(_ name: String) async throws {
            try await Task.sleep(for: .milliseconds(450))
            if let capture {
                try "\(window.windowNumber) \(name)\n".write(toFile: "\(capture)/window", atomically: true, encoding: .utf8)
                try await Task.sleep(for: .milliseconds(950))
            }
        }
        func click(_ point: CGPoint, count: Int = 1) throws {
            XCTAssertTrue(window.contentView?.hitTest(canvas.convert(point, to: nil)) === canvas)
            for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
                let event = try XCTUnwrap(NSEvent.mouseEvent(with: type, location: canvas.convert(point, to: nil),
                    modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                    context: nil, eventNumber: 1, clickCount: count, pressure: 1))
                if type == .leftMouseDown { canvas.mouseDown(with: event) }
                else { canvas.mouseUp(with: event) }
            }
        }
        try await settle("01-default")
        let canvasFrame = canvas.convert(canvas.bounds, to: nil)
        XCTAssertEqual(canvasFrame.maxY, window.frame.height, accuracy: 1)
        XCTAssertEqual(canvasFrame.minY, 0, accuracy: 1)
        XCTAssertEqual(canvasFrame.width, window.frame.width, accuracy: 1)

        // A full-size content view can receive the same drag as the window toolbar.
        func drag(from start: CGPoint, to end: CGPoint) throws {
            for type in [NSEvent.EventType.leftMouseDown, .leftMouseDragged, .leftMouseUp] {
                let event = try XCTUnwrap(NSEvent.mouseEvent(with: type, location: type == .leftMouseDown ? start : end,
                    modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                    context: nil, eventNumber: 1, clickCount: 1, pressure: 1))
                switch type {
                case .leftMouseDown: canvas.mouseDown(with: event)
                case .leftMouseDragged: canvas.mouseDragged(with: event)
                default: canvas.mouseUp(with: event)
                }
            }
        }
        let top = CGPoint(x: canvasFrame.midX, y: canvasFrame.maxY - 10)
        let inside = CGPoint(x: canvasFrame.midX, y: window.contentLayoutRect.maxY - 40)
        try drag(from: top, to: inside)
        XCTAssertEqual(shell.viewport, browsing, "Dragging the window must not pan the map")
        try drag(from: inside, to: top)
        XCTAssertNotEqual(shell.viewport, browsing, "A map drag continues across the toolbar")
        shell.fitMap()

        // Browsing needs only the preview and full screenshot for each page.
        let expected = map.snapshot.surfaces.count * 2
        for _ in 0..<200 where canvas.renderer.textures.count < expected {
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTAssertEqual(canvas.renderer.textures.count, expected)
        let search = try XCTUnwrap(scene.nodes["search"]).frame.applying(canvas.camera.transform)
        let point = canvas.convert(CGPoint(x: search.midX, y: search.midY), to: nil)
        let move = try XCTUnwrap(NSEvent.mouseEvent(with: .mouseMoved, location: point, modifierFlags: [],
            timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil,
            eventNumber: 1, clickCount: 0, pressure: 0))
        canvas.mouseMoved(with: move)
        XCTAssertEqual(canvas.hoveredID, "search")
        XCTAssertEqual(shell.selection.kind, .none)
        XCTAssertNil(canvas.selectedRoute)
        canvas.mouseExited(with: move)
        XCTAssertNil(canvas.hoveredID)
        for (index, id) in ["search", "product", "cart", "product"].enumerated() {
            let frame = try XCTUnwrap(scene.nodes[id]).frame.applying(canvas.camera.transform)
            try click(CGPoint(x: frame.midX, y: frame.midY))
            try await settle("0\(index + 2)-\(id)")
            XCTAssertEqual(canvas.bounds.size, canvasFrame.size, "Selection must not resize the map")
            XCTAssertEqual(shell.selectedPage?.id, id)
            XCTAssertEqual(shell.anchor?.id, id)
            XCTAssertEqual(shell.details?.request, shell.request)
            XCTAssertEqual(shell.viewport?.zoom, browsing?.zoom)
        }
        XCTAssertEqual(shell.details?.incoming.map(\.fromId), ["search", "saved"])
        XCTAssertEqual(shell.details?.outgoing.map(\.toId), ["cart"])
        XCTAssertEqual(canvas.selectedRoute, "/product/:id")
        let product = try XCTUnwrap(shell.anchor).rect
        try click(CGPoint(x: product.midX, y: product.midY), count: 2)
        try await settle("05-details")
        XCTAssertLessThan(canvas.bounds.width, canvasFrame.width, "Details must have their own space beside the map")
        XCTAssertEqual(shell.selectedPage?.id, "product")
        shell.escape()
        try await settle("05-closed")
        XCTAssertEqual(canvas.bounds.size, canvasFrame.size)
        XCTAssertEqual(shell.selectedPage?.id, "product", "Closing details keeps the selection")
        let rightOfPage = CGPoint(x: product.maxX + 32, y: product.midY)
        XCTAssertTrue(host.hitTest(canvas.convert(rightOfPage, to: nil)) === canvas)
        let blank = CGPoint(x: canvas.bounds.midX, y: 90)
        XCTAssertEqual(scene.hit(canvas.camera.world(blank), tolerance: 10).kind, .none)
        try click(blank)
        try await settle("06-restored")
        XCTAssertEqual(shell.viewport, browsing)
        XCTAssertNil(shell.request)
        XCTAssertNil(shell.anchor)
    }

    private func target(_ renderer: CanvasRenderer, size: CGSize) throws -> MTLTexture {
        let descriptor = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .bgra8Unorm,
            width: Int(size.width), height: Int(size.height), mipmapped: false)
        descriptor.usage = .renderTarget
        descriptor.storageMode = .shared
        return try XCTUnwrap(renderer.device.makeTexture(descriptor: descriptor))
    }

    private func complete(_ command: MTLCommandBuffer?) throws -> Double {
        let buffer = try XCTUnwrap(command)
        buffer.waitUntilCompleted()
        XCTAssertNil(buffer.error)
        XCTAssertEqual(buffer.status, .completed)
        return (buffer.gpuEndTime - buffer.gpuStartTime) * 1000
    }

    func testFollowAgentMakesTargetReadableOnLargeMap() async throws {
        let pages = (0..<131).map { MapSurface(id: "p\($0)", title: "Page \($0)", widgets: [], exploring: $0 == 0) }
        let map = MapSnapshot(projectId: "large", revision: 1, surfaces: pages, transitions: [])
        let canvas = try MetalCanvas(assets: .project())
        canvas.frame = CGRect(x: 0, y: 0, width: 960, height: 640)
        canvas.layout()
        let shell = ProjectShell(project: ProjectInfo(name: "Example", branch: "main"),
                                 source: ProjectMap(snapshot: map, changes: []), canvas: canvas)
        for _ in 0..<200 where canvas.scene == nil { try await Task.sleep(for: .milliseconds(10)) }
        let page = try XCTUnwrap(canvas.scene?.nodes["p0"])
        XCTAssertLessThan(page.frame.applying(canvas.camera.transform).width, 32)
        shell.toggleFollow()
        let frame = page.frame.applying(canvas.camera.transform)
        XCTAssertGreaterThan(frame.width, 140)
        XCTAssertEqual(frame.midX, canvas.bounds.midX, accuracy: 1)
        XCTAssertTrue(canvas.bounds.contains(page.bounds.applying(canvas.camera.transform)))
    }

    func testOverviewDistinguishesVisitedPages() throws {
        let context = try XCTUnwrap(CGContext(data: nil, width: 8, height: 16, bitsPerComponent: 8, bytesPerRow: 0,
            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.setFillColor(red: 1, green: 0, blue: 0, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: 8, height: 16))
        let image = CanvasImage(image: try XCTUnwrap(context.makeImage()))
        var requests: [String] = []
        let renderer = try CanvasRenderer(assets: CanvasAssets { reference in
            requests.append(reference)
            return image
        })
        let visited = MapSurface(id: "visited", title: "Visited", thumbnailRef: "capture")
        let unvisited = MapSurface(id: "unvisited", title: "Unvisited")
        let map = MapSnapshot(projectId: "overview", revision: 1, surfaces: [visited, unvisited], transitions: [])
        let frame = CGRect(x: 0, y: 0, width: 200, height: 400)
        let scene = CanvasLayout(map, fixed: [visited.id: frame, unvisited.id: frame.offsetBy(dx: 250, dy: 0)])
        let size = CGSize(width: 400, height: 300)
        let output = try target(renderer, size: size)
        func pixels(width: CGFloat, selected: Bool = false) throws -> (visited: [UInt8], unvisited: [UInt8]) {
            let camera = CanvasCamera(size: size, viewport: Viewport(center: .zero, zoom: width / frame.width))
            let selection = selected ? map.selection(.surface, ids: [visited.id]) : map.selection(.none)
            _ = try complete(renderer.render(to: output, layout: scene, camera: camera, selection: selection, light: true))
            func sample(_ id: String) throws -> [UInt8] {
                let rect = try XCTUnwrap(scene.nodes[id]).frame.applying(camera.transform)
                var bytes = [UInt8](repeating: 0, count: 4)
                output.getBytes(&bytes, bytesPerRow: 4,
                                from: MTLRegionMake2D(Int(rect.midX), Int(rect.midY), 1, 1), mipmapLevel: 0)
                return bytes
            }
            return try (sample(visited.id), sample(unvisited.id))
        }
        let capture: [UInt8] = [0, 0, 255, 255]
        let compact = try pixels(width: 12)
        XCTAssertTrue(requests.isEmpty)
        XCTAssertNotEqual(compact.visited, compact.unvisited)
        XCTAssertNotEqual(compact.visited, capture)
        XCTAssertEqual(try pixels(width: 16).visited, capture)
        XCTAssertEqual(requests, ["capture"])
        XCTAssertEqual(try pixels(width: 12).visited, compact.visited)
        XCTAssertEqual(try pixels(width: 12, selected: true).visited, capture)
    }

    func testLiveMapRendering() throws {
        let renderer = try CanvasRenderer(assets: .project())
        func frame(_ exploring: Bool, _ widgets: [String], _ status: MapTransition.Status?) throws -> Data {
            let map = MapSnapshot(projectId: "sample", revision: 1,
                surfaces: [MapSurface(id: "/home", title: "Home", widgets: widgets, exploring: exploring),
                           MapSurface(id: "/wallet", title: "Wallet", widgets: [])],
                transitions: [MapTransition(id: "edge", fromId: "/home", toId: "/wallet", status: status)])
            let scene = CanvasLayout(map)
            var camera = CanvasCamera(size: CGSize(width: 800, height: 640))
            camera.fit(scene.bounds, maximumZoom: 1)
            let output = try target(renderer, size: camera.size)
            _ = try complete(renderer.render(to: output, layout: scene, camera: camera, selection: map.selection(.none), light: true))
            var bitmap = [UInt8](repeating: 0, count: output.width * output.height * 4)
            output.getBytes(&bitmap, bytesPerRow: output.width * 4, from: MTLRegionMake2D(0, 0, output.width, output.height), mipmapLevel: 0)
            if exploring, let folder = ProcessInfo.processInfo.environment["STUDIO_CAPTURE"] {
                let context = try XCTUnwrap(CGContext(data: nil, width: output.width, height: output.height, bitsPerComponent: 8,
                    bytesPerRow: output.width * 4, space: CGColorSpaceCreateDeviceRGB(),
                    bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue))
                context.data?.copyMemory(from: bitmap, byteCount: bitmap.count)
                let image = NSBitmapImageRep(cgImage: try XCTUnwrap(context.makeImage()))
                try image.representation(using: .png, properties: [:])?.write(to: URL(filePath: folder).appending(path: "LiveMap.png"))
            }
            return Data(bitmap)
        }
        let widgets = ["AppBar", "ListView", "TextButton"]
        let initial = try frame(false, widgets, .candidate)
        XCTAssertNotEqual(initial, try frame(false, [], .candidate))
        XCTAssertNotEqual(initial, try frame(false, widgets, nil))
        XCTAssertNotEqual(initial, try frame(true, widgets, .candidate))
    }

    func testLabelsOnlyDrawAboveTheHoveredAndSelectedScreens() throws {
        let map = try OfflineMap.load().snapshot
        let renderer = try CanvasRenderer(assets: .offline())
        let scene = CanvasLayout(map)
        var camera = CanvasCamera(size: CGSize(width: 1358, height: 946))
        camera.fit(scene.bounds)
        let output = try target(renderer, size: camera.size)
        func render(_ selection: SelectionIntent, hover: String? = nil, route: String? = nil) throws -> [UInt8] {
            _ = try complete(renderer.render(to: output, layout: scene, camera: camera, selection: selection,
                                             hoveredID: hover, selectedRoute: route, light: true))
            var data = [UInt8](repeating: 0, count: output.width * output.height * 4)
            output.getBytes(&data, bytesPerRow: output.width * 4, from: MTLRegionMake2D(0, 0, output.width, output.height), mipmapLevel: 0)
            return data
        }
        func above(_ id: String, _ data: [UInt8]) throws -> ArraySlice<UInt8> {
            let screen = try XCTUnwrap(scene.nodes[id]).frame.applying(camera.transform)
            let start = (Int(screen.minY) - 24) * output.width * 4
            return data[start..<(start + 12 * output.width * 4)]
        }
        let browse = try render(map.selection(.none))
        let hover = try render(map.selection(.none), hover: "search", route: "/product/:id")
        XCTAssertNotEqual(try above("search", browse), try above("search", hover))
        XCTAssertEqual(try above("product", browse), try above("product", hover))
        let selected = map.selection(.surface, ids: ["product"])
        let title = try render(selected, hover: "search")
        let details = try render(selected, hover: "search", route: "/product/:id")
        XCTAssertNotEqual(try above("product", title), try above("product", details))
        XCTAssertEqual(try above("search", title), try above("search", details))
        if let folder = ProcessInfo.processInfo.environment["STUDIO_CAPTURE"] {
            let format = CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
            let context = try XCTUnwrap(CGContext(data: nil, width: output.width, height: output.height,
                    bitsPerComponent: 8, bytesPerRow: output.width * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: format))
            context.data?.copyMemory(from: details, byteCount: details.count)
            let image = NSBitmapImageRep(cgImage: try XCTUnwrap(context.makeImage()))
            let png = try XCTUnwrap(image.representation(using: .png, properties: [:]))
            try png.write(to: URL(fileURLWithPath: folder).appendingPathComponent("PageLabels.png"))
        }
    }

    func testMetalGolden() throws {
        let assets = try CanvasAssets.offline()
        let renderer = try CanvasRenderer(assets: assets)
        let map = try OfflineMap.load().snapshot
        let scene = CanvasLayout(map, fixed: assets.frames)
        var camera = CanvasCamera(size: CGSize(width: 1358, height: 946))
        camera.fit(scene.bounds)
        let output = try target(renderer, size: camera.size)
        _ = try complete(renderer.render(to: output, layout: scene, camera: camera, selection: map.selection(.none)))
        XCTAssertEqual(renderer.drawCalls, 1)
        XCTAssertEqual(renderer.textures.count, map.surfaces.count)
        let count = output.width * output.height * 4
        var actual = [UInt8](repeating: 0, count: count)
        output.getBytes(&actual, bytesPerRow: output.width * 4, from: MTLRegionMake2D(0, 0, output.width, output.height), mipmapLevel: 0)
        let format = CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
        let space = CGColorSpaceCreateDeviceRGB()
        let bundle = Bundle(for: Self.self)
        if let folder = ProcessInfo.processInfo.environment["STUDIO_CAPTURE"] {
            let context = try XCTUnwrap(CGContext(data: nil, width: output.width, height: output.height,
                    bitsPerComponent: 8, bytesPerRow: output.width * 4, space: space, bitmapInfo: format))
            context.data?.copyMemory(from: actual, byteCount: count)
            let image = NSBitmapImageRep(cgImage: try XCTUnwrap(context.makeImage()))
            let png = try XCTUnwrap(image.representation(using: .png, properties: [:]))
            try png.write(to: URL(fileURLWithPath: folder).appendingPathComponent("CanvasGolden.png"))
        }
        let path = try XCTUnwrap(bundle.url(forResource: "CanvasGolden", withExtension: "png"))
        let golden = try XCTUnwrap(NSBitmapImageRep(data: Data(contentsOf: path))?.cgImage)
        XCTAssertEqual(golden.width, output.width)
        XCTAssertEqual(golden.height, output.height)
        let context = try XCTUnwrap(CGContext(data: nil, width: output.width, height: output.height,
                bitsPerComponent: 8, bytesPerRow: output.width * 4, space: space, bitmapInfo: format))
        context.draw(golden, in: camera.bounds)
        let bytes = try XCTUnwrap(context.data?.assumingMemoryBound(to: UInt8.self))
        var mismatched = 0
        for index in 0..<count where abs(Int(bytes[index]) - Int(actual[index])) > 10 { mismatched += 1 }
        XCTAssertLessThan(mismatched, count / 1000)
    }

    func testMissingTextureAndEmptyScene() throws {
        let assets = try CanvasAssets.offline()
        let renderer = try CanvasRenderer(assets: assets)
        let missing = MapSurface(id: "missing", title: String(repeating: "Title ", count: 100), thumbnailRef: "absent")
        let map = MapSnapshot(projectId: "missing", revision: 1, surfaces: [missing], transitions: [])
        let scene = CanvasLayout(map)
        var camera = CanvasCamera(size: CGSize(width: 700, height: 650))
        camera.fit(scene.bounds)
        let output = try target(renderer, size: camera.size)
        _ = try complete(renderer.render(to: output, layout: scene, camera: camera,
                                         selection: map.selection(.surface, ids: [missing.id])))
        XCTAssertEqual(renderer.textures.count, 2)
        let empty = MapSnapshot(projectId: "empty", revision: 1, surfaces: [], transitions: [])
        _ = try complete(renderer.render(to: output, layout: CanvasLayout(empty), camera: camera,
                                         selection: empty.selection(.none)))
        XCTAssertEqual(renderer.textures.count, 0)
    }

    func testSelectedCaptureOnlyAndStaleGeometry() async throws {
        let map = try OfflineMap.load()
        let assets = try CanvasAssets.offline()
        let capture = CaptureFrame(observationId: "obs", viewId: "main", frameId: "13", reference: "demo/product")
        let canvas = try MetalCanvas(assets: CanvasAssets(frames: assets.frames) { reference in
            guard var image = assets.resolve(reference) else { return nil }
            image.frame = capture
            return image
        })
        let shell = ProjectShell(project: ProjectInfo(name: "Example", branch: "main"),
                                 source: map, canvas: canvas)
        let layout = CanvasLayout(map.snapshot, fixed: assets.frames)
        var camera = CanvasCamera(size: CGSize(width: 700, height: 650))
        let output = try target(canvas.renderer, size: camera.size)
        let tap = InteractionLayer.Action(id: "add.tap", kind: "tap", evidence: "fixture", availability: .available, reason: nil)
        let target = InteractionLayer.Target(id: "add", name: "Add to cart", actions: [tap], path: ["search-product"],
                                             visible: [CGRect(x: 10, y: 10, width: 30, height: 10)])
        func layer(_ frame: CaptureFrame) -> InteractionLayer {
            InteractionLayer(selection: map.selection, frame: frame, logicalSize: CGSize(width: 220, height: 420),
                             toPixels: CGAffineTransform(scaleX: 2, y: 2), targets: [target])
        }
        func draw() throws -> [CGRect] {
            _ = try complete(canvas.renderer.render(to: output, layout: layout, camera: camera,
                                                     selection: shell.selection, layer: canvas.interaction))
            return canvas.renderer.regions.map(\.1)
        }
        shell.selectPage("product")
        let pending = try XCTUnwrap(shell.request)
        shell.receiveObservation(layer(capture), for: pending)
        XCTAssertTrue(try draw().isEmpty)
        shell.interactionActive = true
        let node = try XCTUnwrap(layout.nodes["product"])
        camera.pan(CGPoint(x: 20, y: -24))
        camera.zoom(by: 1.4, at: CGPoint(x: 160, y: 300))
        let expected = CGPoint(x: node.frame.minX + 10, y: node.frame.minY + 10).applying(camera.transform)
        let region = try XCTUnwrap(draw().first)
        XCTAssertEqual(region.minX, expected.x, accuracy: 0.01)
        XCTAssertEqual(region.minY, expected.y, accuracy: 0.01)
        XCTAssertEqual(region.width, 30 * 1.4, accuracy: 0.01)
        shell.escape()
        XCTAssertTrue(try draw().isEmpty)
        XCTAssertEqual(shell.selectedPage?.id, "product")
        shell.receiveObservation(layer(CaptureFrame(observationId: "obs", viewId: "main", frameId: "12",
                                                     reference: capture.reference)), for: pending)
        shell.interactionActive = true
        XCTAssertTrue(try draw().isEmpty)
        XCTAssertEqual(shell.observation?.targets.first?.id, "add")
        XCTAssertEqual(shell.observation?.targets.first?.path, ["search-product"])
        shell.selectPage("cart")
        shell.receiveObservation(layer(capture), for: pending)
        XCTAssertNil(shell.observation)
        XCTAssertNil(canvas.interaction)
    }

    func testObservationPreviewFallbackAndViewIdentity() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: folder) }
        let json = folder.appendingPathComponent("observation.json")
        let context = try XCTUnwrap(CGContext(data: nil, width: 240, height: 200, bitsPerComponent: 8,
                                             bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                             bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        let image = NSBitmapImageRep(cgImage: try XCTUnwrap(context.makeImage()))
        try XCTUnwrap(image.representation(using: .png, properties: [:])).write(to: folder.appendingPathComponent("frame.png"))
        let viewport = ["x": 10, "y": 20, "width": 120, "height": 100]
        let target: [String: Any] = ["id": "target", "key": "control", "widgetType": "Button",
                                     "actions": [["id": "target.tap", "kind": "tap", "evidence": "semantics",
                                                  "availability": "blocked", "reason": "disabled"]]]
        var positioned = target
        positioned["visibleRegion"] = ["x": 8, "y": 38, "width": 50, "height": 12]
        let views: [[String: Any]] = [["viewId": "first", "viewport": viewport, "targets": [positioned]],
                                     ["viewId": "second", "viewport": viewport, "targets": [target]]]

        func load(frame: String = "same", view: String = "first", path: String = "frame.png",
                  views: [[String: Any]], includeScreenshot: Bool = true) throws -> DiscoveryPreview {
            var data: [String: Any] = ["protocolVersion": 1, "mode": "blackbox", "frameId": "same", "views": views]
            if includeScreenshot { data["screenshot"] = ["frameId": frame, "viewId": view, "path": path] }
            try JSONSerialization.data(withJSONObject: data).write(to: json)
            return try DiscoveryPreview(contentsOf: json)
        }

        func layer(_ preview: DiscoveryPreview, _ view: String = "first") throws -> InteractionLayer {
            try XCTUnwrap(preview.observation(for: preview.snapshot.selection(.surface, ids: [view])))
        }

        let preview = try load(views: views)
        let first = try layer(preview)
        let second = try layer(preview, "second")
        XCTAssertEqual(first.targets.first?.visible, [CGRect(x: -2, y: 18, width: 50, height: 12)])
        XCTAssertEqual(first.toPixels, CGAffineTransform(scaleX: 2, y: 2))
        XCTAssertEqual(preview.assets.resolve(first.frame.reference)?.frame, first.frame)
        XCTAssertNil(preview.assets.resolve(second.frame.reference))
        XCTAssertTrue(preview.snapshot.transitions.isEmpty)
        let scene = CanvasLayout(preview.snapshot, fixed: preview.assets.frames)
        let node = try XCTUnwrap(scene.nodes["first"])
        let camera = CanvasCamera(size: CGSize(width: 180, height: 160), viewport: Viewport(center: CGPoint(x: 95, y: 78), zoom: 1))
        func regions(_ layer: InteractionLayer, capture: CaptureFrame?) -> [CGRect] {
            layer.regions(for: node, selection: first.selection, capture: capture,
                          pixels: CGSize(width: 240, height: 200), camera: camera).map(\.1)
        }
        let clipped = try XCTUnwrap(regions(first, capture: first.frame).first)
        XCTAssertEqual(clipped.minX, 0, accuracy: 0.01)
        XCTAssertEqual(clipped.maxX, 171, accuracy: 0.01)
        XCTAssertEqual(clipped.height, 44, accuracy: 0.01)
        XCTAssertTrue(regions(first, capture: second.frame).isEmpty)

        let output = folder.appendingPathComponent("stdout.json")
        func importOutput(frame: String) throws -> DiscoveryPreview {
            let overlay: [String: Any] = ["observationPath": json.path, "screenshot": [
                "path": folder.appendingPathComponent("frame.png").path, "frameId": frame, "viewId": "first"]]
            let data: [String: Any] = ["protocolVersion": 1, "mode": "blackbox", "frameId": frame, "views": views, "overlay": overlay]
            try JSONSerialization.data(withJSONObject: ["ok": true, "data": data]).write(to: output)
            return try DiscoveryPreview(contentsOf: output)
        }
        XCTAssertNil(try layer(importOutput(frame: "same")).previewNotice)
        XCTAssertNotNil(try layer(importOutput(frame: "stale")).previewNotice)

        let fallbackCases = [try load(frame: "stale", views: views), try load(view: "unknown", views: views),
                             try load(path: "missing.png", views: views), try load(path: "../frame.png", views: views),
                             try load(views: views, includeScreenshot: false)]
        for fallback in fallbackCases {
            let observation = try layer(fallback)
            XCTAssertNil(fallback.assets.resolve(observation.frame.reference))
            XCTAssertEqual(observation.targets.first?.actions.first?.reason, "disabled")
            XCTAssertNotNil(observation.previewNotice)
            XCTAssertTrue(regions(observation, capture: nil).isEmpty)
        }
        let noGeometry = try load(view: "second", views: views)
        let observation = try layer(noGeometry, "second")
        XCTAssertNotNil(noGeometry.assets.resolve(observation.frame.reference))
        XCTAssertEqual(observation.targets.first?.name, "control")
        XCTAssertEqual(observation.targets.first?.visible, [])
        XCTAssertNotNil(observation.previewNotice)
    }

    func testHotspotOwnershipAndHitSamplesTakePriorityOverArea() {
        let tap = InteractionLayer.Action(id: "tap", kind: "tap", evidence: "widget-binding", availability: .available, reason: nil)
        let button = InteractionLayer.Target(id: "button", name: "Button", actions: [tap], path: [], visible: [],
                                             stable: true, hitPoint: CGPoint(x: 20, y: 20))
        var inner = InteractionLayer.Target(id: "inner", name: "Inner", actions: [tap], path: [], visible: [],
                                            hitPoint: CGPoint(x: 30, y: 30))
        let area = CGRect(x: 0, y: 0, width: 50, height: 50)
        func hit(_ point: CGPoint) -> String? {
            InteractionLayer.preferredTarget(at: point, in: [(inner, area.insetBy(dx: 5, dy: 5)), (button, area)])
        }
        XCTAssertEqual(hit(CGPoint(x: 30, y: 30)), "button")
        inner.stable = true
        XCTAssertEqual(hit(CGPoint(x: 30, y: 30)), "inner")
        XCTAssertEqual(hit(CGPoint(x: 20, y: 20)), "button")
    }

    func testLiveFlutterObservationHotspotWalkthrough() async throws {
        guard let evidence = ProcessInfo.processInfo.environment["FLIWRIGHT_DISCOVERY_EVIDENCE"] else {
            throw XCTSkip("Set FLIWRIGHT_DISCOVERY_EVIDENCE to the Flutter fixture output directory.")
        }
        let url = URL(fileURLWithPath: evidence).appendingPathComponent("discovery-observation.json")
        let preview = try DiscoveryPreview(contentsOf: url)
        let canvas = try MetalCanvas(assets: preview.assets)
        let info = ProjectInfo(name: preview.title, branch: "Read-only discovery")
        let shell = ProjectShell(project: info, source: preview, canvas: canvas)
        let window = NSWindow(contentRect: CGRect(x: 0, y: 0, width: 1280, height: 820),
                              styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
        window.contentView = NSHostingView(rootView: ProjectWindow(shell: shell))
        window.makeKeyAndOrderFront(nil)
        defer { window.orderOut(nil) }
        for _ in 0..<150 where canvas.scene == nil || shell.viewport == nil {
            try await Task.sleep(for: .milliseconds(10))
        }
        let page = try XCTUnwrap(preview.snapshot.surfaces.first)
        let browse = try XCTUnwrap(shell.viewport)
        XCTAssertNil(shell.observation)
        shell.selectPage(page.id)
        let layer = try XCTUnwrap(shell.observation)
        let nested = try XCTUnwrap(layer.targets.first { $0.name == "nested" })
        let disabled = try XCTUnwrap(layer.targets.first { $0.name == "disabled" })
        XCTAssertEqual(layer.targets.count, 14)
        XCTAssertEqual(nested.actions.map(\.kind), ["tap", "long-press"])
        XCTAssertEqual(disabled.actions.first?.evidence, "widget-binding")
        XCTAssertEqual(disabled.actions.first?.reason, "disabled")
        XCTAssertNil(layer.previewNotice)
        XCTAssertTrue(canvas.renderer.regions.isEmpty)
        shell.interactionActive = true
        for _ in 0..<150 where canvas.renderer.regions.isEmpty {
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTAssertEqual(canvas.renderer.regions.count, layer.targets.count)
        shell.escape()
        shell.escape()
        XCTAssertEqual(shell.selection.kind, .none)
        XCTAssertNil(shell.selectedTargetID)
        XCTAssertEqual(shell.viewport, browse)

        shell.selectPage(page.id)
        shell.interactionActive = true
        canvas.perform(.zoomBy(1.4))
        let node = try XCTUnwrap(canvas.scene?.nodes[page.id])
        canvas.perform(.restore(Viewport(center: CGPoint(x: node.frame.midX - 32, y: node.frame.midY - 66),
                                         zoom: canvas.camera.viewport.zoom)))
        let logicalRegion = CGRect(x: node.frame.minX + 357.25 * node.frame.width / 800,
                                   y: node.frame.minY + 62 * node.frame.height / 600,
                                   width: 85.5 * node.frame.width / 800, height: 20 * node.frame.height / 600)
        let center = CGPoint(x: logicalRegion.midX, y: logicalRegion.midY)
        for _ in 0..<150 where canvas.interactionTarget(at: center.applying(canvas.camera.transform)) != nested.id {
            try await Task.sleep(for: .milliseconds(10))
        }
        let expected = logicalRegion.applying(canvas.camera.transform)
        let point = center.applying(canvas.camera.transform)
        let actual = try XCTUnwrap(canvas.renderer.regions.first { $0.0.id == nested.id }?.1)
        XCTAssertEqual(actual.minX, expected.minX, accuracy: 0.01)
        XCTAssertEqual(actual.minY, expected.minY, accuracy: 0.01)
        XCTAssertEqual(actual.size.width, expected.size.width, accuracy: 0.01)
        XCTAssertEqual(canvas.interactionTarget(at: point), nested.id)
        let windowPoint = canvas.convert(point, to: nil)
        XCTAssertTrue(window.contentView?.hitTest(windowPoint) === canvas)
        for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
            let event = try XCTUnwrap(NSEvent.mouseEvent(with: type, location: windowPoint, modifierFlags: [],
                timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil,
                eventNumber: 1, clickCount: 1, pressure: 1))
            if type == .leftMouseDown { canvas.mouseDown(with: event) }
            else { canvas.mouseUp(with: event) }
        }
        XCTAssertEqual(shell.selectedTargetID, nested.id)
        XCTAssertEqual(shell.selectedPage?.id, page.id)
        XCTAssertTrue(shell.snapshot.transitions.isEmpty)
        shell.escape()
        XCTAssertEqual(shell.selectedPage?.id, page.id)
        XCTAssertNil(shell.selectedTargetID)
        XCTAssertNil(canvas.interactionTarget(at: point))
    }

    func testLargeGraphZoomAndEviction() async throws {
        let assets = try CanvasAssets.offline()
        let renderer = try CanvasRenderer(assets: assets)
        let pages = (0..<2048).map { MapSurface(id: "page-\($0)", title: "Page \($0)", thumbnailRef: "demo/home") }
        let edges = (1..<pages.count).map { MapTransition(id: "edge-\($0)", fromId: pages[$0 - 1].id, toId: pages[$0].id) }
        let graph = MapSnapshot(projectId: "large", revision: 1, surfaces: pages, transitions: edges)
        let scene = await Task.detached { CanvasLayout(graph) }.value
        let node = try XCTUnwrap(scene.nodes["page-528"])
        let center = CGPoint(x: node.frame.midX, y: node.frame.midY)
        var camera = CanvasCamera(size: CGSize(width: 1358, height: 946),
                                  viewport: Viewport(center: center, zoom: 0.72))
        let output = try target(renderer, size: camera.size)
        let pointer = CGPoint(x: camera.bounds.midX, y: camera.bounds.midY)
        var gpu: [Double] = []
        var elapsed: [Double] = []
        var maxError: CGFloat = 0
        var peak: UInt64 = 0
        for index in 0..<42 {
            camera.zoom(by: index < 21 ? 1.025 : 1 / 1.025, at: pointer)
            let start = ProcessInfo.processInfo.systemUptime
            let duration = try autoreleasepool {
                try complete(renderer.render(to: output, layout: scene, camera: camera, selection: graph.selection(.none)))
            }
            if index >= 2 {
                elapsed.append((ProcessInfo.processInfo.systemUptime - start) * 1000)
                gpu.append(duration)
            }
            XCTAssertLessThan(renderer.visibleCount, 100)
            XCTAssertLessThanOrEqual(renderer.drawCalls, 3)
            let projected = center.applying(camera.transform)
            let point = camera.world(CGPoint(x: (projected.x * 2).rounded() / 2, y: (projected.y * 2).rounded() / 2))
            XCTAssertEqual(scene.hit(point, tolerance: 6).ids, [node.page.id])
            maxError = max(maxError, hypot(point.x - center.x, point.y - center.y) * camera.viewport.zoom)
            peak = max(peak, UInt64(renderer.device.currentAllocatedSize))
        }
        XCTAssertLessThan(maxError, 0.36)
        XCTAssertGreaterThan(renderer.textures.count, 0)
        camera.pan(CGPoint(x: 0, y: -80000))
        _ = try complete(renderer.render(to: output, layout: scene, camera: camera, selection: graph.selection(.none)))
        XCTAssertEqual(renderer.textures.count, 0)
        var usage = rusage()
        getrusage(RUSAGE_SELF, &usage)
        print("CanvasBench \(renderer.device.name) GPU ms p50/p95 \(gpu.sorted()[19])/\(gpu.sorted()[37]) " +
              "sync ms p50/p95 \(elapsed.sorted()[19])/\(elapsed.sorted()[37]) peak Metal bytes \(peak) " +
              "process maxRSS \(usage.ru_maxrss) hit error pt \(maxError)")
    }
}
