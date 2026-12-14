import Foundation

/// A layer is a step in the forward navigation graph. Return transitions are
/// still rendered, but do not push a previously visited ancestor to the right.
struct CanvasAutoLayout {
    let frames: [String: CGRect]
    let columnSpacing: CGFloat
    let rowSpacing: CGFloat
    static let size = CGSize(width: 220, height: 420)
    private static let wrap = 32

    static func frames(for snapshot: MapSnapshot, previous: CanvasLayout?) -> Self {
        let ids = snapshot.surfaces.map(\.id)
        let lookup = Dictionary(uniqueKeysWithValues: ids.enumerated().map { ($1, $0) })
        var inputs = Array(repeating: [Int](), count: ids.count)
        var outputs = inputs
        for edge in snapshot.transitions {
            guard let from = lookup[edge.fromId], let to = lookup[edge.toId], from != to else { continue }
            outputs[from].append(to)
            inputs[to].append(from)
        }

        // Iterative DFS also handles very deep traces and components without a root.
        let connected = ids.indices.filter { !inputs[$0].isEmpty || !outputs[$0].isEmpty }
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
        // A single entry leading to a fork fits above the fork's source.
        if layers.count >= 3, layers[0].count == 1, layers[1].count == 1, layers[2].count > 1 {
            layers[1].insert(layers[0][0], at: 0)
            layers.removeFirst()
        }

        let wrapped = layers.count > wrap
        let dx: CGFloat = wrapped ? 340 : 302
        let dy: CGFloat = wrapped ? 570 : 540
        let centered = !wrapped && layers.count > 2
        let left: CGFloat = centered ? -CGFloat(layers.count - 1) * dx / 2 - size.width / 2 : 0
        var top: CGFloat = 0
        var proposed: [String: CGRect] = [:]
        for start in stride(from: 0, to: layers.count, by: wrap) {
            let band = layers[start..<min(start + wrap, layers.count)]
            let height = band.map(\.count).max() ?? 1
            if centered { top = -CGFloat(height - 1) * dy / 2 - size.height / 2 }
            for (column, nodes) in band.enumerated() {
                let inset = CGFloat(height - nodes.count) * dy / 2
                for (index, node) in nodes.enumerated() {
                    let point = CGPoint(x: left + CGFloat(column) * dx, y: top + inset + CGFloat(index) * dy)
                    proposed[ids[node]] = CGRect(origin: point, size: size)
                }
            }
            top += CGFloat(height) * dy
        }
        let isolated = ids.indices.filter { !visited.contains($0) }
        let columns = min(wrap, max(1, Int(ceil(sqrt(Double(isolated.count) * 2)))))
        for (index, node) in isolated.enumerated() {
            let point = CGPoint(x: left + CGFloat(index % columns) * dx, y: top + CGFloat(index / columns) * dy)
            proposed[ids[node]] = CGRect(origin: point, size: size)
        }
        guard let previous, ids.contains(where: { previous.nodes[$0] != nil }) else {
            return Self(frames: proposed, columnSpacing: dx, rowSpacing: dy)
        }
        let retained = retaining(previous, ids: ids, proposed: proposed, newDx: dx, inputs: inputs, outputs: outputs)
        return Self(frames: retained, columnSpacing: previous.columnSpacing, rowSpacing: previous.rowSpacing)
    }

    private static func retaining(_ previous: CanvasLayout, ids: [String], proposed: [String: CGRect], newDx: CGFloat,
                                  inputs: [[Int]], outputs: [[Int]]) -> [String: CGRect] {
        // Use the original column lattice, even when the graph grows past the wrap threshold.
        var result: [String: CGRect] = [:]
        var occupied: [CGFloat: Set<CGFloat>] = [:]
        for id in ids {
            guard let frame = previous.nodes[id]?.frame else { continue }
            result[id] = frame
            occupied[frame.minX, default: []].insert(frame.minY)
        }
        guard let anchor = ids.first(where: { result[$0] != nil }),
              let old = result[anchor], let fresh = proposed[anchor] else { return proposed }
        let dx = previous.columnSpacing
        let step = previous.rowSpacing / 2
        var nextFree: [CGFloat: [CGFloat: CGFloat]] = [:]
        for index in ids.indices where result[ids[index]] == nil {
            let id = ids[index]
            guard let target = proposed[id] else { continue }
            let parent = inputs[index].first { result[ids[$0]] != nil }
            let child = outputs[index].first { result[ids[$0]] != nil }
            let nearby = (parent ?? child).flatMap { result[ids[$0]] }
            let localX = nearby.map { $0.minX + (parent == nil ? -dx : dx) }
            let wraps = localX.map { abs($0 - old.minX) >= CGFloat(wrap) * dx } ?? false
            let x = (wraps ? nil : localX) ?? old.minX + ((target.minX - fresh.minX) / newDx).rounded() * dx
            var y = (wraps ? nil : nearby?.minY) ?? old.minY + ((target.minY - fresh.minY) / step).rounded() * step
            let start = y
            y = nextFree[x]?[start] ?? y
            while occupied[x]?.contains(y) == true || occupied[x]?.contains(y - step) == true ||
                  occupied[x]?.contains(y + step) == true { y += step }
            nextFree[x, default: [:]][start] = y + 2 * step
            occupied[x, default: []].insert(y)
            result[id] = CGRect(origin: CGPoint(x: x, y: y), size: size)
        }
        return result
    }
}
