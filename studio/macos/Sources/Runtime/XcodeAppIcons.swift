import AppKit

/// Static project inspection only. Opening a launch menu must never run project scripts or xcodebuild.
struct XcodeAppIcons {
    private typealias Object = [String: Any]
    private let directory: URL
    private let project: URL
    private let objects: [String: Object]
    private let rootObject: Object
    private let filePaths: [String: URL]

    static func load(root: URL, configurations: [LaunchConfiguration]) -> [String: CGImage] {
        let root = URL(filePath: root.resolvingSymlinksInPath().path, directoryHint: .isDirectory)
        var icons = [String: CGImage]()
        var thumbnails = [URL: CGImage]()
        let groups = Dictionary(grouping: configurations) { config in
            let cwd = config.cwd.replacingOccurrences(of: "${workspaceFolder}", with: root.path)
                .replacingOccurrences(of: "${workspaceFolderBasename}", with: root.lastPathComponent)
            let app = URL(filePath: cwd, directoryHint: .isDirectory, relativeTo: root).standardizedFileURL
            let ios = app.appending(component: "ios")
            let useMac = config.deviceId == "macos" || !FileManager.default.fileExists(atPath: ios.path)
            return (useMac ? app.appending(component: "macos") : ios).resolvingSymlinksInPath()
        }
        for (directory, configs) in groups {
            guard directory.path.hasPrefix(root.path + "/"), let xcode = Self(directory) else { continue }
            for config in configs {
                guard let set = xcode.iconSet(for: config) else { continue }
                if thumbnails[set] == nil { thumbnails[set] = xcode.thumbnail(in: set) }
                icons[config.revision] = thumbnails[set]
            }
        }
        return icons
    }

    private init?(_ directory: URL) {
        let projects = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil))?
            .filter { $0.pathExtension == "xcodeproj" } ?? []
        guard let project = projects.first(where: { $0.lastPathComponent == "Runner.xcodeproj" }) ?? (projects.count == 1 ? projects.first : nil),
              let data = Self.read(project.appending(path: "project.pbxproj"), within: directory),
              let plist = try? PropertyListSerialization.propertyList(from: data, format: nil) as? Object,
              let objects = plist["objects"] as? [String: Object], let id = plist["rootObject"] as? String,
              let root = objects[id] else { return nil }
        self.directory = directory
        self.project = project
        self.objects = objects
        self.rootObject = root
        // PBXFileReference paths are usually relative to their containing group, not the target name.
        var paths = [String: URL]()
        if let group = root["mainGroup"] as? String {
            var pending = [(group, directory)]
            while let (id, parent) = pending.popLast() {
                guard paths[id] == nil, let item = objects[id] else { continue }
                let base = item["sourceTree"] as? String == "SOURCE_ROOT" ? directory : parent
                let url = (item["path"] as? String).map { base.appending(path: $0) } ?? base
                paths[id] = url
                for child in item["children"] as? [String] ?? [] { pending.append((child, url)) }
            }
        }
        filePaths = paths
    }

    private static func read(_ url: URL, within directory: URL) -> Data? {
        let file = url.standardizedFileURL.resolvingSymlinksInPath()
        guard file.path.hasPrefix(directory.path + "/"),
              let info = try? file.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]),
              info.isRegularFile == true, let size = info.fileSize, size <= 16 * 1024 * 1024 else { return nil }
        return try? Data(contentsOf: file)
    }

    private func iconSet(for config: LaunchConfiguration) -> URL? {
        let schemeName = config.flavor ?? project.deletingPathExtension().lastPathComponent
        let scheme = project.appending(path: "xcshareddata/xcschemes").appending(component: schemeName + ".xcscheme")
        let xml = Self.read(scheme, within: directory).flatMap { try? XMLDocument(data: $0, options: .nodeLoadExternalEntitiesNever) }
        let action = switch config.flutterMode {
        case "profile": "ProfileAction"
        case "release": "ArchiveAction"
        default: "LaunchAction"
        }
        let mode = config.flutterMode.capitalized
        let schemeBuild = xml?.rootElement()?.elements(forName: action).first?.attribute(forName: "buildConfiguration")?.stringValue
        let expected = config.flavor.map { mode + "-" + $0 } ?? mode
        let ids = (rootObject["targets"] as? [String] ?? []).filter {
            objects[$0]?["productType"] as? String == "com.apple.product-type.application"
        }
        let runnable = try? xml?.nodes(forXPath: "/Scheme/LaunchAction/BuildableProductRunnable/BuildableReference/@BlueprintIdentifier").first?.stringValue
        guard let id = ids.first(where: { $0 == runnable }) ?? ids.first(where: { objects[$0]?["name"] as? String == schemeName })
                ?? (ids.count == 1 ? ids.first : nil), let target = objects[id] else { return nil }
        guard let entry = configuration(for: target, build: expected) ?? schemeBuild.flatMap({ configuration(for: target, build: $0) }),
              let build = entry["name"] as? String else { return nil }
        let key = "ASSETCATALOG_COMPILER_APPICON_NAME"
        let settings = entry["buildSettings"] as? Object
        let defaults = configuration(for: rootObject, build: build)?["buildSettings"] as? Object
        guard let name = (settings?[key] ?? defaults?[key]) as? String,
              !name.isEmpty, !name.contains("/") else { return nil }
        return iconSet(named: name, target: target)
    }

    private func iconSet(named name: String, target: Object) -> URL? {
        var catalogs = [URL]()
        for phase in target["buildPhases"] as? [String] ?? [] {
            guard let resources = objects[phase], resources["isa"] as? String == "PBXResourcesBuildPhase" else { continue }
            for file in resources["files"] as? [String] ?? [] {
                guard let ref = objects[file]?["fileRef"] as? String, let url = filePaths[ref], url.pathExtension == "xcassets" else { continue }
                catalogs.append(url)
            }
        }
        if catalogs.isEmpty {
            // File-system synchronized groups don't have individual PBXBuildFile entries.
            let folder = target["name"] as? String ?? "Runner"
            catalogs.append(directory.appending(component: folder).appending(path: "Assets.xcassets"))
        }
        return catalogs.map { $0.appending(component: name + ".appiconset").resolvingSymlinksInPath() }
            .first { $0.path.hasPrefix(directory.path + "/") && FileManager.default.fileExists(atPath: $0.path) }
    }

    private func configuration(for owner: Object, build: String) -> Object? {
        guard let list = owner["buildConfigurationList"] as? String,
              let ids = objects[list]?["buildConfigurations"] as? [String] else { return nil }
        return ids.compactMap { objects[$0] }.first {
            ($0["name"] as? String)?.caseInsensitiveCompare(build) == .orderedSame
        }
    }

    private struct Catalog: Decodable {
        struct Image: Decodable {
            let filename, size, scale: String?
            let appearances: [[String: String]]?
            var pixels: Double {
                let points = Double(size?.components(separatedBy: "x").first ?? "") ?? 0
                return points * (Double(scale?.dropLast() ?? "") ?? 1)
            }
        }
        let images: [Image]
    }

    private func thumbnail(in set: URL) -> CGImage? {
        guard let data = Self.read(set.appending(path: "Contents.json"), within: directory),
              let catalog = try? JSONDecoder().decode(Catalog.self, from: data) else { return nil }
        let images = catalog.images.filter { $0.appearances?.isEmpty != false }
            .sorted { abs($0.pixels - 40) < abs($1.pixels - 40) }
        for image in images {
            guard let file = image.filename, !file.contains("/"),
                  let data = Self.read(set.appending(component: file), within: directory),
                  let source = CGImageSourceCreateWithData(data as CFData, nil),
                  let thumbnail = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                      kCGImageSourceCreateThumbnailFromImageAlways: true,
                      kCGImageSourceShouldCacheImmediately: true,
                      kCGImageSourceThumbnailMaxPixelSize: 40
                  ] as CFDictionary) else { continue }
            return thumbnail
        }
        return nil
    }
}
