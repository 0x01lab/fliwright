import Foundation

struct MapRecovery {
    let root: URL
    var environment: [String: String] = [:]
    var reviewDirectory: String? = nil
    var storage: URL { ProjectPreviews.runtimeRoot(root, environment: environment).appending(path: "app-map") }
    var directory: URL { storage.appending(path: "conflicts") }

    func retain(_ preview: ReviewPreview) throws {
        let fm = FileManager.default
        let local = root.appending(path: ".fliwright/local")
        guard fm.fileExists(atPath: local.path) else { return }
        guard directory.resolvingSymlinksInPath().path == directory.path else { throw CocoaError(.fileWriteNoPermission) }
        try fm.createDirectory(at: directory, withIntermediateDirectories: true)
        let files = preview.files.map { file -> [String: String] in
            var item = ["path": file.path]
            item["base"] = file.before
            item["proposed"] = file.after
            let folder = reviewDirectory.map { URL(filePath: $0) } ?? storage.appending(path: "reviewed")
            guard folder.standardizedFileURL.path.hasPrefix(storage.path + "/") else { return item }
            let url = folder.appending(path: file.path).standardizedFileURL
            if url.resolvingSymlinksInPath().path.hasPrefix(folder.path + "/") {
                item["disk"] = try? String(contentsOf: url, encoding: .utf8)
            }
            return item
        }
        let data = try JSONEncoder().encode(files)
        try data.write(to: directory.appending(path: UUID().uuidString + ".json"), options: .withoutOverwriting)
    }

    var hasFiles: Bool {
        directory.resolvingSymlinksInPath().path == directory.path && (try? FileManager.default.contentsOfDirectory(atPath: directory.path).isEmpty) == false
    }
}
