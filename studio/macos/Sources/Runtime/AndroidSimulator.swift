import Accelerate
import AppKit

// Discovery records are created by the emulator for its local authenticated controller.
// Never put credentials on the command line, in logs, or in the project workspace.
struct AndroidEndpoint: Sendable {
    let port: UInt16
    let token: String

    static func find(serial: String, avd: String?) throws -> Self {
        let files = FileManager.default
        let directory = files.homeDirectoryForCurrentUser.appending(path: "Library/Caches/TemporaryItems/avd/running")
        let records = (try? files.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)) ?? []
        let matches = records.compactMap { url -> Self? in
            let name = url.lastPathComponent
            guard name.hasPrefix("pid_"), name.hasSuffix(".ini"), let pid = Int32(name.dropFirst(4).dropLast(4)),
                  pid > 1, kill(pid, 0) == 0,
                  let attrs = try? files.attributesOfItem(atPath: url.path), attrs[.type] as? FileAttributeType == .typeRegular,
                  (attrs[.ownerAccountID] as? NSNumber)?.uint32Value == getuid(),
                  let mode = attrs[.posixPermissions] as? Int, mode & 0o077 == 0,
                  let size = attrs[.size] as? Int, size < 65536,
                  let record = try? String(contentsOf: url, encoding: .utf8) else { return nil }
            return parse(record, serial: serial, avd: avd)
        }
        guard matches.count == 1, let match = matches.first else {
            throw HostFailure("No unique authenticated emulator controller. Restart this AVD from Studio and retry.")
        }
        return match
    }

    static func parse(_ record: String, serial: String, avd: String?) -> Self? {
        var values = [String: String]()
        for line in record.split(whereSeparator: \.isNewline) {
            let pair = line.split(separator: "=", maxSplits: 1)
            if pair.count == 2 { values[String(pair[0])] = String(pair[1]) }
        }
        guard let id = values["port.serial"], serial == "emulator-" + id,
              avd == nil || avd == values["avd.id"],
              let port = UInt16(values["grpc.port"] ?? ""), port > 0,
              let token = values["grpc.token"], !token.isEmpty, token.utf8.allSatisfy({ (33...126).contains($0) }) else { return nil }
        return Self(port: port, token: token)
    }
}

// Each client is confined to a single serial queue. Only cancellation crosses queues.
private final class AndroidChannel: @unchecked Sendable {
    let rpc: AndroidRPC
    let queue = DispatchQueue(label: "Studio.AndroidEmulator", qos: .userInitiated)

    init(_ endpoint: AndroidEndpoint) {
        rpc = AndroidRPC(port: endpoint.port, token: endpoint.token)
    }

    func call(_ method: String, _ request: Data) async throws -> Data {
        try await withCheckedThrowingContinuation { continuation in
            queue.async { [self] in
                var response: Data?
                let status = rpc.request(method, payload: request) { data in response = data; return true }
                if status == 0, let response { continuation.resume(returning: response) }
                else { continuation.resume(throwing: HostFailure("Emulator \(method) failed (gRPC \(status)).")) }
            }
        }
    }

    func frames(edge: Int) -> AsyncThrowingStream<AndroidSnapshot, Error> {
        AsyncThrowingStream(bufferingPolicy: .bufferingNewest(1)) { continuation in
            continuation.onTermination = { [self] _ in rpc.cancel() }
            queue.async { [self] in
                guard (1...2048).contains(edge), let image = AndroidSharedImage(capacity: edge * edge * 4) else {
                    continuation.finish(throwing: HostFailure("Cannot allocate shared memory for the emulator display."))
                    return
                }
                let pool = AndroidSurfacePool()
                #if DEBUG
                var received = 0
                #endif
                let request = AndroidWire.imageRequest(edge: edge, handle: image.handle)
                let status = rpc.request("streamScreenshot", payload: request) { data in
                    do {
                        guard let frame = try AndroidFrame(data, edge: edge) else { return true }
                        // Both processes hold the mapping now. Remove its name even if Studio exits unexpectedly.
                        image.unlinkHandle()
                        #if DEBUG
                        received += 1
                        let begin = CACurrentMediaTime()
                        #endif
                        guard let snapshot = try pool.snapshot(frame, image: image) else { return true }
                        #if DEBUG
                        snapshot.received = received
                        snapshot.copyMs = (CACurrentMediaTime() - begin) * 1000
                        #endif
                        if case .terminated = continuation.yield(snapshot) { return false }
                        return true
                    } catch { continuation.finish(throwing: error); return false }
                }
                continuation.finish(throwing: HostFailure("Emulator display disconnected (gRPC \(status))."))
            }
        }
    }
}

@MainActor final class AndroidSimulator {
    private let endpoint: AndroidEndpoint
    private var video: AndroidChannel?
    private let input: AndroidChannel
    private var panel = CGSize.zero
    private var rotation = 0
    private var displayed: AndroidSnapshot?
    private var pending: [(move: Bool, payload: Data)] = []
    private var sending = false
    private var inputFailed = false

    init(serial: String, avd: String?) throws {
        endpoint = try AndroidEndpoint.find(serial: serial, avd: avd)
        input = AndroidChannel(endpoint)
    }

    private func send(_ event: SimulatorInput) -> Bool {
        guard !inputFailed, let payload = AndroidWire.input(event, size: panel, rotation: rotation) else { return false }
        let move: Bool
        if case .touch(.move, _) = event { move = true } else { move = false }
        if move, pending.last?.move == true { pending.removeLast() }
        pending.append((move, payload))
        if !sending {
            sending = true
            Task { await drain() }
        }
        return true
    }

    private func drain() async {
        defer { sending = false }
        do {
            while !pending.isEmpty {
                // A one-message client stream reuses the input connection, with ordered acknowledgements.
                _ = try await input.call("streamInputEvent", pending.removeFirst().payload)
            }
        } catch {
            pending.removeAll()
            inputFailed = true
            video?.rpc.cancel()
        }
    }

    func stream(feed: SimulatorFeed, connected: () -> Void) async throws {
        defer {
            feed.resizeAndroid = nil
            video?.rpc.cancel()
        }
        panel = try await AndroidWire(input.call("getDisplayConfigurations", Data())).displaySize()
        try Task.checkCancellation()
        var ready = false
        // Retain the current surface and input connection across resolution changes.
        feed.resizeAndroid = { [weak self] in
            self?.video?.rpc.cancel()
            self?.video = nil
        }
        while !Task.isCancelled {
            let channel = AndroidChannel(endpoint)
            video = channel
            do {
                for try await frame in channel.frames(edge: feed.androidEdge) {
                    try Task.checkCancellation()
                    guard video === channel else { continue }
                    if frame.rotation != rotation { feed.view?.releaseTouch() }
                    rotation = frame.rotation
                    displayed = frame
                    #if DEBUG
                    feed.didReceiveAndroid?(frame.received, frame.copyMs)
                    #endif
                    feed.display(frame.surface)
                    if !ready {
                        ready = true
                        feed.send = { [self] in send($0) }
                        feed.rotate = { [self] in
                            _ = try await input.call("setPhysicalModel", AndroidWire.rotate(landscape: rotation % 2 == 0))
                        }
                        connected()
                    }
                }
            } catch {
                if inputFailed { throw HostFailure("Emulator input disconnected. Retry the preview.") }
                if video === channel { throw error }
            }
        }
    }
}

// A snapshot pins its surface while queued or visible. Metal separately pins GPU work in flight.
private final class AndroidSnapshot: @unchecked Sendable {
    let surface: IOSurface
    let rotation: Int
    #if DEBUG
    var received = 0
    var copyMs = 0.0
    #endif

    init(_ surface: IOSurface, rotation: Int) {
        self.surface = surface
        self.rotation = rotation
        surface.incrementUseCount()
    }

    deinit { surface.decrementUseCount() }
}

// Confined to the video queue. The emulator can overwrite its one shared slot at any time.
// Snapshot immediately into a pooled BGRA surface, folding the swizzle into the only CPU copy.
private final class AndroidSurfacePool {
    private var buffers = [IOSurface]()

    func snapshot(_ frame: AndroidFrame, image: AndroidSharedImage) throws -> AndroidSnapshot? {
        let w = frame.width, h = frame.height
        buffers.removeAll { $0.width != w || $0.height != h }
        let target: IOSurface
        if let free = buffers.first(where: { !$0.isInUse }) { target = free }
        else {
            guard buffers.count < 4 else { return nil }
            guard let surface = IOSurface(properties: [.width: w, .height: h, .bytesPerElement: 4,
                                                        .pixelFormat: kCVPixelFormatType_32BGRA]) else { throw AndroidWire.invalid }
            buffers.append(surface)
            target = surface
        }
        guard target.lock(options: [], seed: nil) == 0 else { throw AndroidWire.invalid }
        defer { target.unlock(options: [], seed: nil) }
        var source = vImage_Buffer(data: UnsafeMutableRawPointer(mutating: image.pixels), height: UInt(h), width: UInt(w), rowBytes: w * 4)
        var dest = vImage_Buffer(data: target.baseAddress, height: UInt(h), width: UInt(w), rowBytes: target.bytesPerRow)
        guard vImagePermuteChannels_ARGB8888(&source, &dest, [2, 1, 0, 3], vImage_Flags(kvImageDoNotTile)) == kvImageNoError else { throw AndroidWire.invalid }
        return AndroidSnapshot(target, rotation: frame.rotation)
    }
}
