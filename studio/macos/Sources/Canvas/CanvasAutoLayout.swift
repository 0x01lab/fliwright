import Foundation

/// Use observed navigation ownership when available and forward paths otherwise.
struct CanvasAutoLayout {
    let frames: [String: CGRect]
    let columns: [[String]]
    static let columnGap: CGFloat = 120
    private static let isolatedColumnGap: CGFloat = 76
    static let rowGap: CGFloat = 36
    static let size = CGSize(width: 220, height: 420)

    // Keep all evidence in the snapshot. An explicit back action can precede the
    // first forward visit. For unlabelled round trips use the first direction.
    static func visibleTransitions(_ snapshot: MapSnapshot) -> [MapTransition] {
        var destinations: [String: Set<String>] = [:]
        return snapshot.transitions.filter { edge in
            guard edge.isReturn != true else { return false }
            if edge.fromId != edge.toId, edge.status == nil {
                if edge.isReturn == nil, destinations[edge.toId]?.contains(edge.fromId) == true { return false }
                destinations[edge.fromId, default: []].insert(edge.toId)
            }
            return true
        }
    }

    static func frames(for snapshot: MapSnapshot, transitions: [MapTransition], previous: CanvasLayout?,
                       fixed: [String: CGRect] = [:]) -> Self {
        let ids = snapshot.surfaces.map(\.id)
        let lookup = Dictionary(uniqueKeysWithValues: ids.enumerated().map { ($1, $0) })
        var inputs = Array(repeating: [Int](), count: ids.count)
        var outputs = inputs
        let hierarchy = snapshot.surfaces.compactMap { page -> (child: Int, parent: Int, rank: Int)? in
            guard let nav = page.navigation, let parent = nav.parent,
                  let from = lookup[parent], let to = lookup[page.id], from != to else { return nil }
            return (to, from, nav.role == .tab ? nav.index : Int.max)
        }
        let owned = Set(hierarchy.map(\.child))
        // Main navigation is a forest when exploration starts on a tab.
        // Include tabs without children and order them by their on-screen slot.
        let tabs = ids.indices.filter { snapshot.surfaces[$0].navigation?.role == .tab }
            .sorted { (snapshot.surfaces[$0].navigation?.index ?? 0) < (snapshot.surfaces[$1].navigation?.index ?? 0) }
        let tabSet = Set(tabs)
        for link in hierarchy.sorted(by: { $0.rank < $1.rank }) {
            outputs[link.parent].append(link.child)
            inputs[link.child].append(link.parent)
        }
        for edge in transitions {
            guard let from = lookup[edge.fromId], let to = lookup[edge.toId], from != to else { continue }
            guard !owned.contains(to), !tabSet.contains(to) else { continue }
            outputs[from].append(to)
            inputs[to].append(from)
        }

        // Iterative DFS also handles very deep traces and components without a root.
        let loops = Set(transitions.filter { $0.fromId == $0.toId }.map(\.fromId))
        let connected = tabs + ids.indices.filter {
            !tabSet.contains($0) && (!inputs[$0].isEmpty || !outputs[$0].isEmpty || loops.contains(ids[$0]))
        }
        var visited = Set<Int>()
        var discovery: [Int] = []
        var finished: [Int] = []
        for root in connected.filter({ inputs[$0].isEmpty }) + connected where !visited.contains(root) {
            var stack = [(root, false)]
            while let (node, leaving) = stack.popLast() {
                if leaving { finished.append(node); continue }
                guard visited.insert(node).inserted else { continue }
                discovery.append(node)
                stack.append((node, true))
                for child in outputs[node].reversed() where !visited.contains(child) {
                    stack.append((child, false))
                }
            }
        }

        // Reverse finish order is topological once DFS back edges are excluded.
        var depth = Array(repeating: 0, count: ids.count)
        var placed = Set<Int>()
        for node in finished.reversed() {
            placed.insert(node)
            for child in outputs[node] where !placed.contains(child) {
                depth[child] = max(depth[child], depth[node] + 1)
            }
        }
        var layers = Array(repeating: [Int](), count: finished.isEmpty ? 0 : (depth.max() ?? 0) + 1)
        for node in discovery { layers[depth[node]].append(node) }

        // Order joins by the mean position of their parents. Stable ties keep
        // tab and sibling discovery order without reserving rows for descendants.
        let sizes = snapshot.surfaces.map { $0.capture?.displaySize ?? size }
        var y = Array(repeating: CGFloat.zero, count: ids.count)
        var heights = Array(repeating: CGFloat.zero, count: layers.count)
        for column in layers.indices {
            let ordered = layers[column].map { node in
                let parents = inputs[node].filter { depth[$0] < column }
                let center = parents.reduce(CGFloat.zero) { $0 + y[$1] } / CGFloat(max(1, parents.count))
                return (node, center)
            }.sorted { $0.1 < $1.1 }
            layers[column] = ordered.map(\.0)
            var cursor: CGFloat = 0
            for node in layers[column] {
                y[node] = cursor + sizes[node].height / 2
                cursor += sizes[node].height + rowGap
            }
            heights[column] = cursor - rowGap
            for node in layers[column] { y[node] -= heights[column] / 2 }
        }

        // The tallest stack sets the minimum graph height. Slide each shorter
        // stack as a unit toward its neighbours, staying inside that envelope.
        if let tallest = heights.indices.max(by: { heights[$0] < heights[$1] }) {
            func align(_ column: Int, to neighbour: Int) {
                let offsets = layers[column].compactMap { node -> CGFloat? in
                    let links = neighbour > column ? outputs[node] : inputs[node]
                    let centers = links.filter { depth[$0] == neighbour }.map { y[$0] }
                    guard let top = centers.min(), let bottom = centers.max() else { return nil }
                    return (top + bottom) / 2 - y[node]
                }
                guard !offsets.isEmpty else { return }
                let limit = (heights[tallest] - heights[column]) / 2
                let shift = min(limit, max(-limit, offsets.reduce(0, +) / CGFloat(offsets.count)))
                for node in layers[column] { y[node] += shift }
            }
            for column in (0..<tallest).reversed() { align(column, to: column + 1) }
            for column in layers.indices.dropFirst(tallest + 1) { align(column, to: column - 1) }
        }

        let widths = layers.map { layer in layer.map { sizes[$0].width }.max() ?? 0 }
        let x = columnCenters(widths, gap: columnGap)
        let height = heights.max() ?? 0
        var left: CGFloat = 0, centerY = height / 2
        if layers.count > 2, let last = x.last, let width = widths.last {
            left = -(last + width / 2) / 2
            centerY = 0
        }
        func priorFrame(_ node: Int) -> CGRect? {
            fixed[ids[node]] ?? previous?.nodes[ids[node]]?.frame
        }
        if let anchor = layers.joined().first(where: { priorFrame($0) != nil }), let frame = priorFrame(anchor) {
            left = frame.midX - x[depth[anchor]]
            centerY = frame.midY - y[anchor]
        }
        var proposed: [String: CGRect] = [:]
        func place(_ node: Int, midX: CGFloat, midY: CGFloat) {
            let dimensions = sizes[node]
            proposed[ids[node]] = CGRect(x: midX - dimensions.width / 2, y: midY - dimensions.height / 2,
                                         width: dimensions.width, height: dimensions.height)
        }
        var bottom = centerY - rowGap
        for (column, layer) in layers.enumerated() {
            let midX = left + x[column]
            // Absorb small shifts when a sibling appears during live exploration.
            var shift: CGFloat = 0
            if tabs.isEmpty, let first = layer.first, let old = priorFrame(first), abs(old.midX - midX) < 0.01 {
                let delta = old.midY - centerY - y[first]
                if abs(delta) <= (size.height + rowGap) / 2 { shift = delta }
            }
            for node in layer {
                let midY = centerY + y[node] + shift
                place(node, midX: midX, midY: midY)
                bottom = max(bottom, midY + sizes[node].height / 2)
            }
        }

        // Unlinked pages have no navigation depth. Pack a separate grid below.
        let isolated = ids.indices.filter { !visited.contains($0) }
        let gridCount = max(1, Int(ceil(sqrt(Double(isolated.count) * 2))))
        var gridWidths = Array(repeating: CGFloat.zero, count: gridCount)
        for (index, node) in isolated.enumerated() {
            gridWidths[index % gridCount] = max(gridWidths[index % gridCount], sizes[node].width)
        }
        let gridX = columnCenters(gridWidths, gap: isolatedColumnGap)
        var gridBottom = Array(repeating: bottom, count: gridCount)
        for (index, node) in isolated.enumerated() {
            let column = index % gridCount
            let top = gridBottom[column] + rowGap
            place(node, midX: left + gridX[column], midY: top + sizes[node].height / 2)
            gridBottom[column] = top + sizes[node].height
        }

        // Fixed previews can place an unlinked page between two endpoints.
        // Otherwise only the navigation layers participate in edge routing.
        let columns: [[String]]
        if fixed.isEmpty {
            columns = layers.map { layer in layer.map { ids[$0] } }
        } else {
            let groups = Dictionary(grouping: ids) { (fixed[$0] ?? proposed[$0])?.midX ?? 0 }
            columns = groups.sorted { $0.key < $1.key }.map(\.value)
        }
        return Self(frames: proposed, columns: columns)
    }

    private static func columnCenters(_ widths: [CGFloat], gap: CGFloat) -> [CGFloat] {
        var left: CGFloat = 0
        return widths.map { width in
            defer { left += width + gap }
            return left + width / 2
        }
    }
}
