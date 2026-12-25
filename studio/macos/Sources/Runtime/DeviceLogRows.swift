import Foundation

/// Value snapshots let the table and a background search keep reading the previous batch.
/// A write copies only touched pages of the circular buffer, not the entire history.
struct DeviceLogRows: RandomAccessCollection, Sendable {
    typealias Row = DeviceLog.Row
    private static let pageSize = 256
    let capacity: Int
    private var pages: [[Row]]
    private var head = 0
    private var length = 0
    private var boot: [Row] = []
    private var startup: [Row] = []
    private var expired: Row?
    private(set) var generation = UUID()
    private var sourceGeneration: UUID?
    private(set) var scannedThrough = 0

    init(capacity: Int = 12_000) {
        precondition(capacity > 0)
        self.capacity = capacity
        pages = Array(repeating: [], count: (capacity + Self.pageSize - 1) / Self.pageSize)
    }

    var prefixCount: Int { boot.count + startup.count + (expired == nil ? 0 : 1) }
    var startIndex: Int { 0 }
    var endIndex: Int { prefixCount + length }
    subscript(index: Int) -> Row {
        if index < boot.count { return boot[index] }
        if index < boot.count + startup.count { return startup[index - boot.count] }
        if index < prefixCount, let expired { return expired }
        let slot = (head + index - prefixCount) % capacity
        return pages[slot / Self.pageSize][slot % Self.pageSize]
    }

    mutating func replaceBoot(_ lines: [Row]) {
        boot = lines
        generation = UUID()
    }

    mutating func append(_ row: Row) {
        let slot = (head + length) % capacity
        let page = slot / Self.pageSize, offset = slot % Self.pageSize
        if offset == pages[page].count { pages[page].append(row) }
        else { pages[page][offset] = row }
        if length == capacity {
            head = (head + 1) % capacity
            if expired == nil {
                expired = Row(id: -row.id, timestamp: row.timestamp, source: "Log", text: "Earlier output expired")
            }
        } else { length += 1 }
        scannedThrough = row.id
    }

    mutating func pinStartup() {
        startup = Array(dropFirst(boot.count))
        expired = nil
        head = 0
        length = 0
        pages = Array(repeating: [], count: pages.count)
        generation = UUID()
    }

    /// Only the live tail is ordered by ID. Boot rows may be merged in timestamp order.
    func tailIndex(atLeast id: Int) -> Int {
        var low = prefixCount, high = endIndex
        while low < high {
            let mid = (low + high) / 2
            if self[mid].id < id { low = mid + 1 } else { high = mid }
        }
        return low
    }

    func matching(_ query: String, previous: Self?) throws -> Self {
        var result: Self
        if let previous, previous.sourceGeneration == generation {
            result = previous
            let first = length > 0 ? self[prefixCount].id : scannedThrough + 1
            let removed = result.tailIndex(atLeast: first) - result.prefixCount
            result.head = (result.head + removed) % capacity
            result.length -= removed
        } else {
            result = Self(capacity: capacity)
            result.sourceGeneration = generation
            for row in prefix(boot.count + startup.count) {
                try Task.checkCancellation()
                if row.formatted.localizedCaseInsensitiveContains(query) { result.startup.append(row) }
            }
        }
        if let expired, result.expired == nil, expired.formatted.localizedCaseInsensitiveContains(query) {
            result.expired = expired
        }
        for index in tailIndex(atLeast: result.scannedThrough + 1)..<endIndex {
            try Task.checkCancellation()
            if self[index].formatted.localizedCaseInsensitiveContains(query) { result.append(self[index]) }
        }
        result.scannedThrough = scannedThrough
        return result
    }
}
