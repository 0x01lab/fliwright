import SwiftUI

enum SimulatorScreenshot {
    static func png(_ image: CGImage) throws -> Data {
        let data = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(data, "public.png" as CFString, 1, nil) else {
            throw HostFailure("Could not create a PNG image.")
        }
        CGImageDestinationAddImage(destination, image, nil)
        guard CGImageDestinationFinalize(destination) else { throw HostFailure("Could not encode the screenshot.") }
        return data as Data
    }

    @MainActor static func destination(device: String, window: NSWindow, movie: Bool) async -> URL? {
        let panel = NSSavePanel()
        panel.allowedContentTypes = movie ? [.quickTimeMovie] : [.png]
        panel.canCreateDirectories = true
        let name = device.replacingOccurrences(of: "/", with: "-").replacingOccurrences(of: ":", with: "-")
        let stamp = Date.now.ISO8601Format().replacingOccurrences(of: ":", with: "-")
        panel.nameFieldStringValue = "\(name) \(stamp)." + (movie ? "mov" : "png")
        return await panel.beginSheetModal(for: window) == .OK ? panel.url : nil
    }

    @MainActor static func save(_ image: CGImage, device: String, window: NSWindow) async throws {
        guard let url = await destination(device: device, window: window, movie: false) else { return }
        try await Task.detached(priority: .userInitiated) {
            try png(image).write(to: url, options: .atomic)
        }.value
    }

    @MainActor static func copy(_ image: CGImage, to pasteboard: NSPasteboard = .general) async throws {
        let data = try await Task.detached(priority: .userInitiated) { try png(image) }.value
        pasteboard.clearContents()
        guard pasteboard.setData(data, forType: .png) else { throw HostFailure("Could not copy the screenshot.") }
    }
}
