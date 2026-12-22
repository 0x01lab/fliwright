import Foundation
import AppKit
import CryptoKit

struct ProjectPreviews: Sendable {
    let root: URL
    static func runtimeRoot(_ root: URL, environment: [String: String] = [:]) -> URL {
        if let path = environment["FLIWRIGHT_RUNTIME_ROOT"] ?? ProcessInfo.processInfo.environment["FLIWRIGHT_RUNTIME_ROOT"], !path.isEmpty {
            return URL(filePath: (path as NSString).expandingTildeInPath, relativeTo: root).standardizedFileURL.resolvingSymlinksInPath()
        }
        return FileManager.default.homeDirectoryForCurrentUser.appending(path: ".fliwright").appending(component: root.path.replacingOccurrences(of: "/", with: "-"))
    }
    private var folder: URL { Self.runtimeRoot(root).appending(path: "app-map/thumbnails") }
    private func file(_ page: String) -> URL {
        let digest = SHA256.hash(data: Data(page.utf8)).map { String(format: "%02x", $0) }.joined()
        return folder.appending(path: "observation-\(digest).png")
    }

    func shared(_ page: String) -> String? {
        let url = file(page)
        guard url.resolvingSymlinksInPath().path == url.path, FileManager.default.fileExists(atPath: url.path) else { return nil }
        return url.path
    }

    func publish(_ original: URL, page: String) throws -> URL {
        let target = file(page)
        guard folder.resolvingSymlinksInPath().path == folder.path, target.resolvingSymlinksInPath().path == target.path,
              original.resolvingSymlinksInPath().path == original.path,
              let provider = CGDataProvider(url: original as CFURL),
              let image = CGImage(pngDataProviderSource: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
        else { throw CocoaError(.fileReadCorruptFile) }
        let scale = min(1, 480.0 / Double(max(image.width, image.height)))
        let width = max(1, Int(Double(image.width) * scale))
        let height = max(1, Int(Double(image.height) * scale))
        guard let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                                      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        else { throw CocoaError(.fileWriteUnknown) }
        context.interpolationQuality = .high
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        guard let reduced = context.makeImage(),
              let data = NSBitmapImageRep(cgImage: reduced).representation(using: .png, properties: [:])
        else { throw CocoaError(.fileWriteUnknown) }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        if let existing = try? Data(contentsOf: target) {
            if existing == data { return target }
            let conflict = Self.runtimeRoot(root).appending(path: "app-map/conflicts")
            guard conflict.resolvingSymlinksInPath().path == conflict.path else { throw CocoaError(.fileWriteNoPermission) }
            try FileManager.default.createDirectory(at: conflict, withIntermediateDirectories: true)
            try data.write(to: conflict.appending(path: target.lastPathComponent), options: .atomic)
            throw HostFailure("Thumbnail changed for \(page). Compare the local thumbnail with the conflict copy.")
        }
        try data.write(to: target, options: .withoutOverwriting)
        return target
    }
}
