import AppKit

enum SimulatorCapture: Sendable {
    case ios(String)
    case android(String, String?)

    init?(_ device: LocalDevice) {
        guard device.kind == "simulator", device.available else { return nil }
        switch device.platform {
        case "ios" where UUID(uuidString: device.id) != nil:
            self = .ios(device.id)
        case "android" where device.id.wholeMatch(of: /emulator-[0-9]+/) != nil:
            self = .android(device.id, device.avdName)
        default: return nil
        }
    }

    static func targets(_ devices: [LocalDevice], selection: [String]) -> [LocalDevice] {
        let candidates = selection.isEmpty ? devices : selection.compactMap { id in devices.first { $0.id == id } }
        return candidates.filter { SimulatorCapture($0) != nil }
    }

    static func screenshotArguments(id: String, frame: URL) -> [String] {
        return ["simctl", "io", id, "screenshot", "--type=jpeg", frame.path]
    }

    @MainActor func stream(feed: SimulatorFeed, connected: () -> Void) async throws {
        defer {
            feed.view?.releaseTouch()
            feed.send = nil
            feed.rotate = nil
        }
        switch self {
        case .android(let serial, let avd):
            let android = try AndroidSimulator(serial: serial, avd: avd)
            try await android.stream(feed: feed, connected: connected)
        case .ios(let id):
            let directory = try await Self.developerDirectory()
            if let apple = AppleSimulator(developerDirectory: directory, identifier: id) {
                if apple.supportsInput {
                    feed.send = apple.send
                    feed.rotate = { [weak feed] in
                        guard let feed, apple.rotateLeft(!feed.rotatedLeft) else {
                            throw HostFailure("This iOS Simulator could not change orientation.")
                        }
                        feed.rotatedLeft.toggle()
                    }
                }
                await Self.streamApple(apple, feed: feed, connected: connected)
                try Task.checkCancellation()
            }
            try await streamAppleScreenshots(id: id, feed: feed, connected: connected)
        }
    }

    @MainActor private func streamAppleScreenshots(id: String, feed: SimulatorFeed, connected: () -> Void) async throws {
        let files = FileManager.default
        let directory = files.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        try files.createDirectory(at: directory, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        defer { try? files.removeItem(at: directory) }
        let frame = directory.appending(path: "screen.jpg")
        var image = try await capture(id, frame: frame)
        try Task.checkCancellation()
        connected()
        // Older runtimes without a native stream still provide device screenshots.
        while !Task.isCancelled {
            feed.display(image, size: CGSize(width: image.width, height: image.height))
            try await Task.sleep(for: .milliseconds(50))
            image = try await capture(id, frame: frame)
        }
    }

    static func developerDirectory() async throws -> String {
        let process = Process()
        let pipe = Pipe()
        process.executableURL = URL(filePath: "/usr/bin/xcode-select")
        process.arguments = ["-p"]
        process.standardOutput = pipe
        try process.run()
        let data = try pipe.fileHandleForReading.readToEnd() ?? Data()
        try Task.checkCancellation()
        let directory = String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
        guard directory.hasPrefix("/") else { throw HostFailure("Select an Xcode developer directory.") }
        return directory
    }

    @MainActor private static func streamApple(_ apple: AppleSimulator, feed: SimulatorFeed, connected: () -> Void) async {
        guard let first = apple.surface else { return }
        feed.display(first)
        connected()
        apple.observeFrames { [weak feed] in feed?.frameReady() }
        defer {
            apple.stopObservingFrames()
            feed.stopDisplayTicks()
        }
        var previous = (IOSurfaceGetID(first), first.seed)
        var refresh = ContinuousClock.now
        for await _ in feed.displayTicks() {
            guard !Task.isCancelled, let surface = apple.surface else { return }
            let stamp = (IOSurfaceGetID(surface), surface.seed)
            // Some runtimes reuse the surface without advancing its seed.
            if previous != stamp || ContinuousClock.now >= refresh || feed.interacting {
                refresh = .now + .milliseconds(100)
                feed.display(surface)
                previous = stamp
            }
        }
    }

    private func capture(_ id: String, frame: URL) async throws -> CGImage {
        let process = Process()
        process.executableURL = URL(filePath: "/usr/bin/xcrun")
        process.arguments = Self.screenshotArguments(id: id, frame: frame)
        process.standardError = FileHandle.nullDevice
        process.standardOutput = FileHandle.nullDevice
        defer { try? FileManager.default.removeItem(at: frame) }
        try process.run()
        defer { if process.isRunning { process.terminate() } }
        let deadline = ContinuousClock.now + .seconds(5)
        while process.isRunning {
            guard ContinuousClock.now < deadline else { throw HostFailure("The simulator took too long to respond.") }
            try await Task.sleep(for: .milliseconds(20))
        }
        try Task.checkCancellation()
        guard process.terminationStatus == 0,
              let source = CGImageSourceCreateWithURL(frame as CFURL, nil),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceShouldCacheImmediately: true,
                kCGImageSourceThumbnailMaxPixelSize: 8192
              ] as CFDictionary) else {
            throw HostFailure("Check that the simulator is running, then retry.")
        }
        return image
    }
}
