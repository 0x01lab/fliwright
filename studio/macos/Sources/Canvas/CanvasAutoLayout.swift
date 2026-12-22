import Foundation

/// Use observed navigation ownership when available and forward paths otherwise.
struct CanvasAutoLayout {
    let frames: [String: CGRect]
    let columnSpacing: CGFloat
    let rowSpacing: CGFloat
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
        let connected = tabs + ids.indices.filter { !tabSet.contains($0) && (!inputs[$0].isEmpty || !outputs[$0].isEmpty) }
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

        // Keep siblings in navigation order. For joins, use the mean position
        // of the incoming pages to reduce crossings between adjacent layers.
        var row = Array(repeating: 0.0, count: ids.count)
        // Give each branch a contiguous block of leaf rows. A single-child
        // chain then stays horizontal, even when its neighbours are deeper.
        let forest = !tabs.isEmpty && connected.allSatisfy { node in
            inputs[node].count <= 1 && (inputs[node].isEmpty || owned.contains(node))
        }
        if forest {
            var next = 0.0
            for node in discovery where outputs[node].isEmpty {
                row[node] = next
                next += 1
            }
            for node in finished where !outputs[node].isEmpty {
                row[node] = midpoint(outputs[node], row: row)
            }
        } else {
            for column in layers.indices {
                let ordered = layers[column].map { node in
                    let parents = inputs[node].filter { depth[$0] < column }
                    let center = parents.reduce(0.0) { $0 + row[$1] } / Double(max(1, parents.count))
                    return (node, center)
                }.sorted { $0.1 < $1.1 }
                layers[column] = ordered.map(\.0)
                for (index, node) in layers[column].enumerated() {
                    row[node] = Double(index) - Double(ordered.count - 1) / 2
                }
            }

            // Center each branch over its children without moving any page out of its rank.
            for layer in layers.reversed() {
                let desired = layer.map { node -> Double in
                    let children = outputs[node].filter { depth[$0] == depth[node] + 1 }
                    if !children.isEmpty { return midpoint(children, row: row) }
                    let parents = inputs[node].filter { depth[$0] + 1 == depth[node] }
                    return parents.count > 1 ? midpoint(parents, row: row) : row[node]
                }
                for (node, position) in zip(layer, separated(desired)) { row[node] = position }
            }
        }

        let sizes = snapshot.surfaces.map { $0.capture?.displaySize ?? size }
        // Preserve a common column pitch for edge routing, including isolated pages.
        let dx = max(size.width, sizes.map(\.width).max() ?? 0) + 112
        let dy = size.height + 76
        func nodeFrame(_ node: Int, _ x: CGFloat, _ y: CGFloat) -> CGRect {
            let dimensions = sizes[node]
            return CGRect(x: x + (size.width - dimensions.width) / 2,
                          y: y + (size.height - dimensions.height) / 2,
                          width: dimensions.width, height: dimensions.height)
        }
        let low = connected.map { row[$0] }.min() ?? 0
        let high = connected.map { row[$0] }.max() ?? 0
        var left: CGFloat = 0, centerY = -CGFloat(low) * dy
        if layers.count > 2 {
            left = -CGFloat(layers.count - 1) * dx / 2 - size.width / 2
            centerY = -CGFloat(high + low) * dy / 2 - size.height / 2
        }

        // Keep the first established page stationary as exploration grows. Recompute
        // every rank, since a new path can move a whole chain of existing pages.
        func priorFrame(_ node: Int) -> CGRect? {
            fixed[ids[node]] ?? previous?.nodes[ids[node]]?.frame
        }
        if let anchor = layers.joined().first(where: { priorFrame($0) != nil }), let frame = priorFrame(anchor) {
            left = frame.midX - size.width / 2 - CGFloat(depth[anchor]) * dx
            centerY = frame.midY - size.height / 2 - CGFloat(row[anchor]) * dy
        }
        var proposed: [String: CGRect] = [:]
        var bottom = centerY - dy
        for (column, layer) in layers.enumerated() {
            let x = left + CGFloat(column) * dx
            // Appending a sibling shifts the centered column by half a row. Absorb
            // small shifts together so neighboring pages keep their order and gaps.
            var offset: CGFloat = 0
            if !forest, let first = layer.first, let old = priorFrame(first), abs(old.midX - x - size.width / 2) < 0.01 {
                let delta = old.midY - size.height / 2 - (centerY + CGFloat(row[first]) * dy)
                if abs(delta) <= dy / 2 { offset = delta }
            }
            for node in layer {
                let y = centerY + CGFloat(row[node]) * dy + offset
                proposed[ids[node]] = nodeFrame(node, x, y)
                bottom = max(bottom, y)
            }
        }

        // Unlinked pages have no navigation depth. Keep their grid below the graph.
        let isolated = ids.indices.filter { !visited.contains($0) }
        let columns = max(1, Int(ceil(sqrt(Double(isolated.count) * 2))))
        for (index, node) in isolated.enumerated() {
            let point = CGPoint(x: left + CGFloat(index % columns) * dx, y: bottom + CGFloat(index / columns + 1) * dy)
            proposed[ids[node]] = nodeFrame(node, point.x, point.y)
        }
        return Self(frames: proposed, columnSpacing: dx, rowSpacing: dy)
    }

    private static func midpoint(_ nodes: [Int], row: [Double]) -> Double {
        let positions = nodes.map { row[$0] }
        return ((positions.min() ?? 0) + (positions.max() ?? 0)) / 2
    }

    // Pool adjacent rows whose target centers conflict, sharing the displacement
    // equally instead of pushing all remaining subtrees down.
    private static func separated(_ desired: [Double]) -> [Double] {
        var runs: [(center: Double, count: Int)] = []
        for (index, y) in desired.enumerated() {
            var center = y - Double(index)
            var count = 1
            while let last = runs.last, last.center > center {
                center = (center * Double(count) + last.center * Double(last.count)) / Double(count + last.count)
                count += last.count
                runs.removeLast()
            }
            runs.append((center, count))
        }
        var positions: [Double] = []
        for run in runs {
            for _ in 0..<run.count { positions.append(run.center + Double(positions.count)) }
        }
        return positions
    }
}
