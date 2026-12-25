import SwiftUI

struct SimulatorControls: View {
    let device: LocalDevice
    let preview: SimulatorPreview
    let readOnlyReason: String?
    let showsStatus: Bool
    @State private var rotating = false
    @State private var choosingFile = false
    private var feed: SimulatorFeed { preview.feed }
    private var interactive: Bool { !preview.paused && readOnlyReason == nil && feed.send != nil }
    private var recording: Bool { preview.recording != nil }
    private var status: String? {
        if let notice = preview.notice { return notice }
        if preview.paused { return "Preview paused" }
        if let readOnlyReason { return showsStatus ? readOnlyReason : nil }
        return feed.send == nil ? "Input unavailable" : nil
    }

    var body: some View {
        HStack(spacing: 8) {
            HStack(spacing: 0) {
                control("Home Screen", "square.grid.3x3.fill") {
                    feed.view?.releaseTouch()
                    if !feed.input(.home) { preview.notice = "Home Screen unavailable" }
                }
                .disabled(!interactive)
                control("Save Screenshot…", "camera.viewfinder") { screenshot(copy: false) }
                    .disabled(choosingFile)
                    .contextMenu {
                        Button("Copy Screenshot", systemImage: "doc.on.doc") { screenshot(copy: true) }
                    }
                control(recording ? "Stop Recording" : "Record Screen…", recording ? "stop.circle.fill" : "record.circle") {
                    if recording { preview.stopRecording() } else { record() }
                }
                .foregroundStyle(recording ? Color.red : .primary)
                .disabled(choosingFile || preview.finishing || preview.paused)
            }
            .padding(.horizontal, 3)
            .floatingCapsule()
            control("Rotate Device", feed.displaySize.width > feed.displaySize.height ? "rotate.right" : "rotate.left") { rotate() }
                .disabled(!interactive || feed.rotate == nil || rotating || recording)
                .floatingCapsule()
        }
        .labelStyle(.iconOnly).buttonStyle(.plain).font(.title3)
        .overlay(alignment: .top) {
            if let status {
                Text(status).font(.caption).lineLimit(1).fixedSize()
                    .padding(.horizontal, 10).padding(.vertical, 5)
                    .background(.regularMaterial, in: Capsule())
                    .offset(y: -38).allowsHitTesting(false)
            }
        }
        .task(id: preview.notice) {
            guard preview.notice != nil else { return }
            do { try await Task.sleep(for: .seconds(2)) } catch { return }
            preview.notice = nil
        }
    }

    private func control(_ title: LocalizedStringKey, _ symbol: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label(title, systemImage: symbol).frame(width: 34, height: 34).contentShape(Rectangle())
        }
        .help(title)
    }

    private func screenshot(copy: Bool) {
        guard let image = feed.snapshot(), let window = feed.view?.window else {
            preview.actionError = "No frame available to capture."
            return
        }
        choosingFile = true
        Task {
            defer { choosingFile = false }
            do {
                if copy {
                    try await SimulatorScreenshot.copy(image)
                    preview.notice = "Screenshot copied"
                } else {
                    try await SimulatorScreenshot.save(image, device: device.name, window: window)
                }
            } catch { preview.actionError = error.localizedDescription }
        }
    }

    private func record() {
        guard let window = feed.view?.window else { return }
        let session = feed
        choosingFile = true
        Task {
            defer { choosingFile = false }
            guard let url = await SimulatorScreenshot.destination(device: device.name, window: window, movie: true),
                  session === feed, session.view?.window === window, !preview.paused else { return }
            do {
                let movie = try SimulatorRecording(feed: feed, url: url)
                movie.failed = { [weak preview] error in
                    preview?.recording = nil
                    preview?.actionError = error.localizedDescription
                }
                preview.recording = movie
            } catch { preview.actionError = error.localizedDescription }
        }
    }

    private func rotate() {
        guard interactive, let rotate = feed.rotate else { return }
        feed.view?.releaseTouch()
        rotating = true
        Task {
            defer { rotating = false }
            do { try await rotate() } catch { preview.actionError = error.localizedDescription }
        }
    }
}
