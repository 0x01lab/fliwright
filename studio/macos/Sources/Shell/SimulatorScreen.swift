import SwiftUI

struct SimulatorScreen: View {
    let device: LocalDevice
    let expanded: Bool
    let readOnlyReason: String?
    var showsPauseControl = true
    var active = true
    var activate: (() -> Void)?
    @Environment(\.displayScale) private var displayScale
    @State private var panelEdge = 1024
    private var requestedEdge: Int { active ? panelEdge : min(640, panelEdge) }
    @State private var feed = SimulatorFeed()
    @State private var ready = false
    @State private var inputWarning = false
    @State private var paused = false
    @State private var failure: String?
    @State private var attempt = 0

    private var status: String? {
        if let readOnlyReason { return readOnlyReason }
        if feed.send == nil { return "Input unavailable" }
        return inputWarning ? "Simulator could not accept this input." : nil
    }

    var body: some View {
        VStack(spacing: 12) {
            Group {
                if let failure {
                    ContentUnavailableView {
                        Label("Preview interrupted", systemImage: "exclamationmark.triangle")
                    } description: {
                        Text(failure)
                    } actions: {
                        Button("Retry") { attempt += 1 }
                    }
                } else if ready {
                    SimulatorDisplayHost(feed: feed, interactive: !paused && readOnlyReason == nil && feed.send != nil, activate: activate) {
                        inputWarning = true
                    }
                    .accessibilityLabel("\(device.name) screen")
                } else {
                    ProgressView("Connecting to simulator…")
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .onGeometryChange(for: Int.self) { [displayScale] geometry in
                // Bucket the request so small changes to the pane don't restart the stream.
                let pixels = max(geometry.size.width, geometry.size.height) * displayScale
                return Int(min(8, max(4, ceil(pixels / 128)))) * 128
            } action: { edge in
                if device.platform == "android" { panelEdge = edge }
            }
            .overlay(alignment: .bottom) {
                if ready, !paused, showsPauseControl || readOnlyReason == nil, let status {
                    Text(status)
                        .font(.caption)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 5)
                        .background(.regularMaterial, in: Capsule())
                        .padding(.bottom, 8)
                        .allowsHitTesting(false)
                }
            }
            if ready, showsPauseControl {
                Button(paused ? "Resume Preview" : "Pause Preview", systemImage: paused ? "play.fill" : "pause.fill") {
                    feed.view?.releaseTouch()
                    paused.toggle()
                    attempt += 1
                }
                .controlSize(.small)
                .frame(height: expanded ? 38 : nil)
            }
        }
        .task(id: inputWarning) {
            guard inputWarning else { return }
            try? await Task.sleep(for: .seconds(2))
            if !Task.isCancelled { inputWarning = false }
        }
        .task(id: requestedEdge) {
            guard device.platform == "android" else { return }
            try? await Task.sleep(for: .milliseconds(250))
            if !Task.isCancelled { feed.androidEdge = requestedEdge }
        }
        .task(id: attempt) {
            if paused {
                feed.freeze()
                return
            }
            guard let capture = SimulatorCapture(device) else { return }
            failure = nil
            inputWarning = false
            ready = false
            let session = SimulatorFeed()
            session.androidEdge = requestedEdge
            do {
                try await capture.stream(feed: session) {
                    guard !Task.isCancelled else { return }
                    feed = session
                    session.androidEdge = requestedEdge
                    ready = true
                }
            } catch {
                guard !Task.isCancelled else { return }
                ready = false
                failure = error.localizedDescription
            }
        }
    }
}
