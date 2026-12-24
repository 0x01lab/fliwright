import Foundation

// Protobuf subset used by the SDK's lib/emulator_controller.proto. Video messages
// only carry metadata. The emulator writes RGBA pixels into the mapped region.
struct AndroidWire {
    static let invalid = HostFailure("Invalid response from the Android Emulator controller.")
    private var numbers: [Int: UInt64] = [:]
    private var fields: [Int: [Data]] = [:]

    init(_ data: Data) throws {
        var index = data.startIndex
        func varint() throws -> UInt64 {
            var result: UInt64 = 0
            for shift in stride(from: 0, through: 63, by: 7) {
                guard index < data.endIndex else { throw Self.invalid }
                let byte = data[index]
                index += 1
                guard shift < 63 || byte < 2 else { throw Self.invalid }
                result |= UInt64(byte & 127) << shift
                if byte < 128 { return result }
            }
            throw Self.invalid
        }
        var count = 0
        while index < data.endIndex {
            let tag = try varint()
            count += 1
            guard tag >= 8, tag <= UInt32.max, count <= 1024 else { throw Self.invalid }
            let field = Int(tag >> 3)
            switch tag & 7 {
            case 0: numbers[field] = try varint()
            case 1, 5:
                index += tag & 7 == 1 ? 8 : 4
                guard index <= data.endIndex else { throw Self.invalid }
            case 2:
                let length = try varint()
                guard length <= UInt64(data.endIndex - index) else { throw Self.invalid }
                fields[field, default: []].append(data[index..<(index + Int(length))])
                index += Int(length)
            default: throw Self.invalid
            }
        }
    }

    func number(_ field: Int) -> Int { Int(clamping: numbers[field] ?? 0) }
    func bytes(_ field: Int) -> Data? { fields[field]?.last }
    func message(_ field: Int) throws -> Self? { try bytes(field).map(Self.init) }

    func displaySize() throws -> CGSize {
        for payload in fields[1] ?? [] {
            let screen = try Self(payload)
            if screen.number(5) == 0, (1...32768).contains(screen.number(1)), (1...32768).contains(screen.number(2)) {
                return CGSize(width: screen.number(1), height: screen.number(2))
            }
        }
        throw Self.invalid
    }

    private static func varint(_ value: Int) -> Data {
        var value = UInt(value), data = Data()
        while value > 127 {
            data.append(UInt8(value & 127) | 128)
            value >>= 7
        }
        data.append(UInt8(value))
        return data
    }

    private static func field(_ tag: UInt8, _ payload: Data) -> Data {
        Data([tag << 3 | 2]) + varint(payload.count) + payload
    }

    static func imageRequest(edge: Int, handle: String) -> Data {
        // RGBA8888, bounding square. The emulator preserves aspect ratio on rotation.
        let request = Data([8, 1, 24]) + varint(edge) + Data([32]) + varint(edge)
        return request + field(6, Data([8, 1]) + field(2, Data(handle.utf8)))
    }

    static func rotate(landscape: Bool) -> Data {
        // PhysicalModelValue ROTATION, packed x/y/z angles in degrees, STEP interpolation.
        let angles: [Float] = [0, 0, landscape ? 90 : 0]
        return Data([8, 1]) + field(3, field(1, angles.withUnsafeBytes { Data($0) })) + Data([32, 1])
    }

    static func input(_ event: SimulatorInput, size: CGSize, rotation: Int) -> Data? {
        switch event {
        case .home:
            return field(1, Data([16, 2]) + field(4, Data("GoHome".utf8)))
        case .touch(let phase, let point):
            // Touch coordinates are always in the panel's natural orientation.
            let x = point.x, y = point.y
            guard x.isFinite, y.isFinite, size.width > 0, size.height > 0 else { return nil }
            let (u, v) = [(x, y), (1 - y, x), (1 - x, 1 - y), (y, 1 - x)][rotation & 3]
            let px = Int(min(size.width - 1, max(0, u * size.width)))
            let py = Int(min(size.height - 1, max(0, v * size.height)))
            let touch = Data([8]) + varint(px) + Data([16]) + varint(py)
            return field(2, field(1, touch + Data([32]) + varint(phase == .up ? 0 : 1024)))
        case .key(let code):
            guard let key = SimulatorInput.keys[code]?.android else { return nil }
            return field(1, Data([16, 2]) + field(4, Data(key.utf8)))
        case .text(let string):
            guard !string.isEmpty, string.utf8.count <= 1024, string.utf8.allSatisfy({ (32...126).contains($0) }) else { return nil }
            return field(1, field(5, Data(string.utf8)))
        }
    }
}

struct AndroidFrame: Sendable {
    let width, height, rotation: Int

    init?(_ data: Data, edge: Int) throws {
        let image = try AndroidWire(data)
        let format = try image.message(1)
        width = format?.number(3) ?? 0
        height = format?.number(4) ?? 0
        if width == 0, height == 0 { return nil } // sleeping display
        rotation = try format?.message(2)?.number(1) ?? 0
        guard format?.number(1) == 1, width > 0, height > 0, width <= edge, height <= edge,
              (0...3).contains(rotation), image.bytes(4)?.isEmpty != false else { throw AndroidWire.invalid }
    }
}
