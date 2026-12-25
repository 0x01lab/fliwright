import Foundation

// A path or recent-project UUID alone can be reused by a different checkout.
struct ProjectDirectoryID: Codable, Equatable {
    let volume: String
    let file: UInt64

    init?(_ root: URL) {
        let url = URL(filePath: root.path, directoryHint: .isDirectory)
        guard let values = try? url.resourceValues(forKeys: [.volumeUUIDStringKey, .fileIdentifierKey, .isDirectoryKey]),
              values.isDirectory == true, let volume = values.volumeUUIDString, let file = values.fileIdentifier else { return nil }
        self.volume = volume
        self.file = file
    }
}

struct ProjectLibrary: Codable {
    struct Entry: Codable, Identifiable {
        let id: UUID
        let path: String
        let bookmark: Data
        var trustedDirectory: ProjectDirectoryID?
        var url: URL { URL(filePath: path, directoryHint: .isDirectory) }
        var available: Bool { (try? url.resourceValues(forKeys: [.isDirectoryKey]))?.isDirectory == true }

        init(_ root: URL, id: UUID = UUID()) throws {
            self.id = id
            path = root.path
            bookmark = try root.bookmarkData(options: [])
        }

        func resolving() -> Entry {
            var stale = false
            guard let root = try? URL(resolvingBookmarkData: bookmark, options: [.withoutUI, .withoutMounting], bookmarkDataIsStale: &stale) else { return self }
            let project = root.standardizedFileURL.resolvingSymlinksInPath()
            guard stale || project.path != path else { return self }
            guard var updated = try? Entry(project, id: id) else { return self }
            if project.path == path { updated.trustedDirectory = trustedDirectory }
            return updated
        }
    }

    private(set) var entries: [Entry] = []
    private var active = Set<UUID>()
    var restoring: [Entry] { entries.filter { active.contains($0.id) } }

    mutating func refresh() {
        var unique = [Entry]()
        for entry in entries.map({ $0.resolving() }) {
            if let existing = unique.first(where: { $0.path == entry.path }) {
                if active.remove(entry.id) != nil { active.insert(existing.id) }
            } else { unique.append(entry) }
        }
        entries = unique
    }

    mutating func open(_ root: URL, replacing id: UUID? = nil) throws {
        let url = root.standardizedFileURL.resolvingSymlinksInPath()
        let existing = entries.first { $0.path == url.path }
        var entry = try Entry(url, id: existing?.id ?? id ?? UUID())
        entry.trustedDirectory = existing?.trustedDirectory
        for old in entries where old.id == id || old.path == url.path { remove(old.id) }
        entries.insert(entry, at: 0)
        active.insert(entry.id)
    }

    mutating func setTrust(_ directory: ProjectDirectoryID?, for root: URL) {
        guard let index = entries.firstIndex(where: { $0.path == root.path }) else { return }
        entries[index].trustedDirectory = directory
    }

    mutating func remove(_ id: UUID) {
        entries.removeAll { $0.id == id }
        active.remove(id)
    }

    mutating func close(_ root: URL) {
        if let entry = entries.first(where: { $0.path == root.path }) { active.remove(entry.id) }
    }
}
