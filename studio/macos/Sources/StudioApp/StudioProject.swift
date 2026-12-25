import Foundation

enum StudioProject {
    static func isProject(_ root: URL) -> Bool {
        let marker = root.appending(path: ".fliwright")
        let values = try? marker.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
        return values?.isDirectory == true && values?.isSymbolicLink != true
    }

    static func initialize(_ root: URL) throws {
        let fm = FileManager.default
        let folder = root.appending(path: ".fliwright")
        let local = folder.appending(path: "local")
        let ignore = folder.appending(path: ".gitignore")
        for url in [folder, local, ignore] {
            guard url.resolvingSymlinksInPath().path == url.path, (try? fm.destinationOfSymbolicLink(atPath: url.path)) == nil else {
                throw CocoaError(.fileWriteNoPermission, userInfo: [NSFilePathErrorKey: url.path])
            }
        }
        try fm.createDirectory(at: local, withIntermediateDirectories: true)
        let original = fm.fileExists(atPath: ignore.path) ? try String(contentsOf: ignore, encoding: .utf8) : ""
        let existing = Set(original.components(separatedBy: .newlines))
        let missing = ["/local/", "/cache/", "/logs/", "/screenshots/", "/artifacts/", "/runs/"].filter { !existing.contains($0) }
        if !missing.isEmpty {
            let separator = original.isEmpty || original.hasSuffix("\n") ? "" : "\n"
            try (original + separator + missing.joined(separator: "\n") + "\n").write(to: ignore, atomically: true, encoding: .utf8)
        }
    }

    static func revisions(in directory: URL) -> [String: Date] {
        var result = [String: Date]()
        if let items = FileManager.default.enumerator(at: directory, includingPropertiesForKeys: [.contentModificationDateKey, .isDirectoryKey], options: [.skipsHiddenFiles]) {
            for case let item as URL in items {
                if ["local", "cache", "logs", "artifacts", "screenshots", "runs"].contains(item.lastPathComponent) {
                    items.skipDescendants()
                    continue
                }
                if let values = try? item.resourceValues(forKeys: [.contentModificationDateKey, .isDirectoryKey]), values.isDirectory == false {
                    result[item.path] = values.contentModificationDate
                }
            }
        }
        return result
    }
}
