import AVFoundation
import AppKit

/// Record only the selected feed. The encoder keeps a fixed canvas across window resizes.
@MainActor final class SimulatorRecording {
    private let destination: URL
    private let temporary: URL
    private let writer: AVAssetWriter
    private let input: AVAssetWriterInput
    private let adaptor: AVAssetWriterInputPixelBufferAdaptor
    private let context = CIContext()
    private let canvas: CGRect
    private let start = ContinuousClock.now
    private var sampling: Task<Void, Never>?
    var failed: ((Error) -> Void)?

    init(feed: SimulatorFeed, url: URL) throws {
        destination = url
        temporary = url.deletingLastPathComponent().appending(path: ".studio-\(UUID().uuidString).mov")
        let size = feed.displaySize
        let width = Int(size.width) & ~1, height = Int(size.height) & ~1
        guard width > 0, height > 0 else { throw HostFailure("No frame available to record.") }
        canvas = CGRect(x: 0, y: 0, width: width, height: height)
        writer = try AVAssetWriter(outputURL: temporary, fileType: .mov)
        input = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: width, AVVideoHeightKey: height
        ])
        input.expectsMediaDataInRealTime = true
        adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
            kCVPixelBufferWidthKey as String: width, kCVPixelBufferHeightKey as String: height,
            kCVPixelBufferIOSurfacePropertiesKey as String: [:] as [String: Any]
        ])
        guard writer.canAdd(input) else { throw HostFailure("Recording is unavailable at this resolution.") }
        writer.add(input)
        guard writer.startWriting() else { throw writer.error ?? HostFailure("Could not start recording.") }
        writer.startSession(atSourceTime: .zero)
        sampling = Task { [weak self] in
            do {
                while !Task.isCancelled {
                    try self?.append(feed)
                    try await Task.sleep(for: .milliseconds(33))
                }
            } catch is CancellationError { return }
            catch {
                guard let self else { return }
                writer.cancelWriting()
                try? FileManager.default.removeItem(at: temporary)
                failed?(error)
            }
        }
    }

    private var elapsed: CMTime {
        let parts = (ContinuousClock.now - start).components
        return CMTime(seconds: Double(parts.seconds) + Double(parts.attoseconds) / 1e18, preferredTimescale: 600)
    }

    private func append(_ feed: SimulatorFeed) throws {
        guard writer.status == .writing else { throw writer.error ?? HostFailure("Recording was interrupted.") }
        guard input.isReadyForMoreMediaData, let image = feed.currentImage else { return }
        var buffer: CVPixelBuffer?
        guard let pool = adaptor.pixelBufferPool,
              CVPixelBufferPoolCreatePixelBuffer(nil, pool, &buffer) == kCVReturnSuccess, let buffer else {
            throw HostFailure("Could not allocate a video frame.")
        }
        let rect = SimulatorViewport(bounds: canvas, screen: image.extent.size).rect
        let scale = rect.width / image.extent.width
        let frame = image.transformed(by: CGAffineTransform(translationX: rect.minX, y: rect.minY).scaledBy(x: scale, y: scale))
        context.render(frame.composited(over: CIImage(color: .black).cropped(to: canvas)), to: buffer)
        guard adaptor.append(buffer, withPresentationTime: elapsed) else {
            throw writer.error ?? HostFailure("Could not write a video frame.")
        }
    }

    func finish() async throws {
        sampling?.cancel()
        sampling = nil
        defer { try? FileManager.default.removeItem(at: temporary) }
        writer.endSession(atSourceTime: elapsed)
        input.markAsFinished()
        await writer.finishWriting()
        guard writer.status == .completed else { throw writer.error ?? HostFailure("Could not finish recording.") }
        if FileManager.default.fileExists(atPath: destination.path) {
            _ = try FileManager.default.replaceItemAt(destination, withItemAt: temporary)
        } else {
            try FileManager.default.moveItem(at: temporary, to: destination)
        }
    }

    deinit { sampling?.cancel() }
}
