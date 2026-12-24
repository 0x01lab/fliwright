import SwiftUI

struct SimulatorScreen: View {
    let device: LocalDevice
    let preview: SimulatorPreview
    let readOnlyReason: String?
    var active = true
    var isSplit = false
    var acceptsInput = true
    var activate: (() -> Void)?
    private var feed: SimulatorFeed { preview.feed }

    var body: some View {
        Group {
            if let failure = preview.failure {
                ContentUnavailableView {
                    Label("Preview interrupted", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(failure)
                } actions: {
                    Button("Retry") { preview.attempt += 1 }
                }
            } else if preview.ready {
                GeometryReader { area in
                    let frame = SimulatorFrame(canvas: area.size, screen: feed.displaySize,
                                               enabled: preview.framed, android: device.platform == "android")
                    SimulatorDisplayHost(feed: feed, interactive: acceptsInput && !preview.paused && readOnlyReason == nil && feed.send != nil,
                                         activate: activate, active: active, isSplit: isSplit, radius: frame.radius) {
                        preview.notice = "Simulator could not accept this input."
                    }
                    .accessibilityLabel("\(device.name) screen")
                    .frame(width: frame.display.width, height: frame.display.height)
                    .background { frame }
                    .position(x: area.size.width / 2, y: area.size.height / 2)
                }
            } else {
                ProgressView("Connecting to simulator…")
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .task(id: preview.attempt) { await preview.connect(device) }
        .onDisappear { preview.stopRecording() }
    }
}
