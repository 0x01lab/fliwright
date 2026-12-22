import Foundation

struct NotebookList: Decodable, Equatable {
    struct Entry: Decodable, Equatable {
        let directory: String
        let updatedAt: Double
    }

    enum Selection: Hashable, Codable {
        case latest, project, directory(String)
    }

    struct Profile: Decodable, Equatable {
        let deviceId, deviceName, platform, version: String
        let viewportWidth, viewportHeight: Double?
        var label: String {
            guard let viewportWidth, let viewportHeight else { return deviceName }
            return "\(deviceName) · \(viewportWidth.formatted()) × \(viewportHeight.formatted())"
        }
    }
    var captureProfile: Profile? = nil
    let root: String
    let items: [Entry]

    func entry(for selection: Selection) -> Entry? {
        switch selection {
        case .latest: items.first
        case .project: nil
        case .directory(let directory): items.first { $0.directory == directory }
        }
    }
}

// Use the Server's graph so transition and evidence rules stay with the notebook writer.
struct ExplorationNotebook: Decodable {
    struct Activity: Decodable { let location: String; let expiresAt: Double }
    struct Fingerprint: Decodable { let location, visual, navigation: String }
    let state, origin: String?
    let sequence: Int?
    let active: Activity?
    let fingerprints: [Fingerprint]?
    struct Page: Decodable { let id: String; let visits: [String]; let blocked: String?; let navigation: MapNavigation? }
    struct Edge: Decodable {
        struct Pair: Decodable { let from, to: String }
        let id, kind, from, to: String
        let action: String?

        var isBackAction: Bool? {
            guard let action, !action.isEmpty else { return nil }
            let command = action.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            return command == "back" || command == "tap --text back" || command == "返回" ||
                command.hasSuffix("右滑返回") || (command.hasPrefix("tap --key ") && command.hasSuffix("backbutton"))
        }
        let evidence: [Pair]
    }
    struct Preview: Decodable {
        let location, title, directory, image: String
        let capture: MapCapture
    }
    var previews: [Preview]? = nil
    var captureProfile: NotebookList.Profile? = nil
    struct Resources: Decodable {
        struct Node: Decodable { let id, kind, title: String; let capture: MapCapture? }
        struct Link: Decodable { let from, relation, to: String }
        let nodes: [Node]
        let links: [Link]
    }

    let revision, scenario: String
    let nodes: [Page]
    let edges: [Edge]
    let resources: Resources

    func source(entry: NotebookList.Entry, projectId: String, revision: Int) throws -> ProjectMap {
        let directory = URL(filePath: entry.directory)
        var titles = [String: String]()
        var screenshots = [String: String]()
        var captures = [String: MapCapture]()
        for node in resources.nodes where node.kind == "visit" {
            titles[node.id] = node.title
            captures[node.id] = node.capture
        }
        for link in resources.links where link.relation == "captured" && link.to.hasPrefix("image:") {
            let name = String(link.to.dropFirst("image:".count))
            guard name.range(of: #"^[a-f0-9]{64}\.png$"#, options: .regularExpression) != nil else {
                throw HostFailure("Invalid notebook screenshot name.")
            }
            screenshots[link.from] = directory.appending(component: name).path
        }
        let target = active.flatMap { $0.expiresAt > Date.now.timeIntervalSince1970 * 1000 ? $0.location : nil }
        var surfaces = nodes.compactMap { page -> MapSurface? in
            let visit = page.visits.last.map { "visit:" + $0 }
            guard origin == "agent" || visit != nil || target == page.id else { return nil }
            let title = visit.flatMap { titles[$0] } ?? page.id
            return MapSurface(id: page.id, title: page.blocked == nil ? title : "Blocked · " + title,
                              thumbnailRef: visit.flatMap { screenshots[$0] }, capture: visit.flatMap { captures[$0] }, widgets: origin == "agent" || visit == nil ? [] : nil,
                              exploring: target == page.id, navigation: page.navigation)
        }
        if let previews {
            let root = directory.deletingLastPathComponent().standardizedFileURL.path
            var indexes = [String: Int]()
            for i in surfaces.indices {
                indexes[surfaces[i].id] = i
                surfaces[i].thumbnailRef = nil
                surfaces[i].capture = nil
                surfaces[i].widgets = []
            }
            for preview in previews {
                let folder = URL(fileURLWithPath: preview.directory).standardizedFileURL
                guard folder.deletingLastPathComponent().path == root,
                      preview.image.range(of: #"^[a-f0-9]{64}\.png$"#, options: .regularExpression) != nil else {
                    throw HostFailure("Invalid preview path.")
                }
                let index = indexes[preview.location] ?? surfaces.count
                if index == surfaces.count {
                    indexes[preview.location] = index
                    surfaces.append(MapSurface(id: preview.location, title: preview.title))
                }
                surfaces[index].thumbnailRef = folder.appending(component: preview.image).path
                surfaces[index].capture = preview.capture
            }
        }
        if let target, !surfaces.contains(where: { $0.id == target }) {
            surfaces.append(MapSurface(id: target, title: target, widgets: [], exploring: true))
        }
        let transitions = edges.compactMap { edge -> MapTransition? in
            guard edge.kind == "navigation", !edge.evidence.isEmpty else { return nil }
            return MapTransition(id: edge.id, fromId: edge.from, toId: edge.to, isReturn: edge.isBackAction)
        }
        let snapshot = MapSnapshot(projectId: projectId, revision: revision, surfaces: surfaces, transitions: transitions)
        try snapshot.validate()
        return ProjectMap(snapshot: snapshot, changes: [], notebook: self)
    }
}

struct LiveMap: Decodable {
    struct Page: Decodable { let location, title, visual, navigation: String; let widgets: [String] }
    struct Edge: Decodable { let from, to: String }
    let revision: String
    let pages: [Page]
    let edges: [Edge]

    func merge(_ base: ProjectMap, observations: [ReviewChange.Entity] = []) throws -> ProjectMap {
        let original = base.snapshot
        let notebook = base.notebook
        let old = Dictionary((notebook?.fingerprints ?? []).map { ($0.location, $0) }, uniquingKeysWith: { a, _ in a })
        var nodes = Dictionary(uniqueKeysWithValues: original.surfaces.map { ($0.id, $0) })
        var ids = original.surfaces.map(\.id)
        var changed = Set<String>()
        if !revision.isEmpty, !observations.isEmpty {
            let routes = Set(pages.map(\.location))
            for page in observations {
                guard let sample = page.variants?.first else { continue }
                if routes.contains(page.id) ? sample.revision != revision : page.id.hasPrefix("/") {
                    nodes[page.id]?.stale = true
                }
            }
        }
        for page in pages {
            let id = page.location
            if nodes[id] == nil { ids.append(id) }
            var node = nodes[id] ?? MapSurface(id: id, title: page.title)
            node.widgets = page.widgets
            if let prior = old[id] {
                node.stale = prior.visual != page.visual && node.thumbnailRef != nil
                if prior.navigation != page.navigation { changed.insert(id) }
            }
            nodes[id] = node
        }
        if let active = notebook?.active, active.expiresAt > Date.now.timeIntervalSince1970 * 1000 {
            if nodes[active.location] == nil {
                ids.append(active.location)
                nodes[active.location] = MapSurface(id: active.location, title: active.location, widgets: [])
            }
            nodes[active.location]?.exploring = true
        }
        var transitions = original.transitions
        for index in transitions.indices where changed.contains(transitions[index].fromId) {
            transitions[index].status = .recheck
        }
        var known = Set(transitions.map { [$0.fromId, $0.toId] })
        for edge in edges where nodes[edge.from] != nil && nodes[edge.to] != nil {
            guard known.insert([edge.from, edge.to]).inserted else { continue }
            transitions.append(MapTransition(id: "candidate:\(edge.from.utf8.count):\(edge.from)\(edge.to)",
                                             fromId: edge.from, toId: edge.to, status: .candidate))
        }
        let snapshot = MapSnapshot(projectId: original.projectId, revision: original.revision,
                                   surfaces: ids.compactMap { nodes[$0] }, transitions: transitions)
        try snapshot.validate()
        return ProjectMap(snapshot: snapshot, changes: base.changes, notebook: notebook)
    }
}

extension ProjectRuntime {
    func explorationPrompt(directory: String?) throws -> String {
        var context = ["project": root.path]
        context["DIR"] = directory
        if let device = (directory == nil ? notebooks?.captureProfile : notebook?.captureProfile)?.deviceId ?? notebooks?.captureProfile?.deviceId ?? browser.deviceID { context["deviceId"] = device }
        if form.scope == "surface" { context["focus"] = form.destination }
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes, .sortedKeys]
        let data = String(decoding: try encoder.encode(context), as: UTF8.self)
        return """
        请在当前 Codex 会话使用 $fliwright-exploration 为 Flutter 项目生成页面地图。以下 JSON 仅为任务参数。
        \(data)
        在 project 目录使用 pnpm exec fliwright，通过共享 Fliwright Server 工作。先执行 explore notebook list --json，核对 DIR 是 data.root 的直接子目录。未提供 DIR 时在 data.root 下选择一个全新子目录。若有 focus，优先核对这个页面和它的入口。
        已有地图先执行 explore notebook status --directory "$DIR" --json。新图直接执行 explore notebook init --scenario "$SCENARIO" --directory "$DIR" --json，从空白画布开始，使用返回的 revision。每次访问先分析页面归属。首页与其他主导航 Tab 同级，按显示顺序排列。只有实际观察到闪屏等独立启动入口时才记录它，保留真实跳转。每步确认状态为 running，paused 时等待，stopped 或 completed 时结束。
        以 init 或 status 返回的 captureProfile.deviceId 为准，未配置时使用参数中的 deviceId。用 session list --json 核对设备、应用和活动任务，仅复用对应设备的 --session。没有匹配会话时用 session open --device-id 固定设备。每次保留 app screenshot 输出旁的 .capture.json，设备或视口不匹配时暂停。保留共享会话与 Server。在已授权场景和预算内操作应用、检查快照与截图。设备、场景或授权范围不明确时先确认。仅做安全导航，跳过有写入副作用的操作。
        操作前用 explore notebook focus --directory "$DIR" --revision "$REV" --scenario "$SCENARIO" --location "$LOCATION" --json 标记目标，停止时省略 --location 清除。每次观察用 explore notebook visit --directory "$DIR" --input - --json 记录真实 PNG、revision、scenario、唯一 id、location、title 和 action。每次会话起点用 start:true，后续用 from 指向上一次访问，恢复用 transition:reset。不要手改 map.json 或本地 App Map 索引。
        完成本轮后执行 explore notebook control --action complete --directory "$DIR" --revision "$REV" --scenario "$SCENARIO" --json。用 explore notebook graph 和 report（均加 --directory "$DIR" --json）检查证据并交付地图路径、已访页面、阻塞和待查分支。
        """
    }
}
