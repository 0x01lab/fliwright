import SwiftUI

/// One per pane. The controls stay fixed outside the scrollable, zoomed screen.
@MainActor @Observable final class SimulatorPreview {
    var feed = SimulatorFeed()
    var ready = false
    var paused = false
    var framed = true
    var failure: String?
    var attempt = 0
    var notice: String?
    var recording: SimulatorRecording?
    var finishing = false
    var actionError: String?

    func togglePause() {
        feed.view?.releaseTouch()
        paused.toggle()
        if paused { feed.freeze() }
        attempt += 1
    }

    func stopRecording() {
        guard let recording else { return }
        self.recording = nil
        finishing = true
        Task {
            defer { finishing = false }
            do {
                try await recording.finish()
                notice = "Recording saved"
            } catch { actionError = error.localizedDescription }
        }
    }

    func connect(_ device: LocalDevice) async {
        guard !paused, let capture = SimulatorCapture(device) else { return }
        failure = nil
        notice = nil
        ready = false
        let session = SimulatorFeed()
        session.rotatedLeft = feed.rotatedLeft
        do {
            try await capture.stream(feed: session) {
                guard !Task.isCancelled else { return }
                feed = session
                ready = true
            }
        } catch {
            guard !Task.isCancelled else { return }
            stopRecording()
            ready = false
            failure = error.localizedDescription
        }
    }
}
