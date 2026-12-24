import AppKit

struct SimulatorViewport {
    let rect: CGRect
    let radius: CGFloat

    init(bounds: CGRect, screen: CGSize, radius: CGFloat = 0) {
        self.radius = radius
        guard screen.width > 0, screen.height > 0 else { rect = .zero; return }
        let scale = min(bounds.width / screen.width, bounds.height / screen.height)
        let size = CGSize(width: screen.width * scale, height: screen.height * scale)
        rect = CGRect(x: bounds.midX - size.width / 2, y: bounds.midY - size.height / 2,
                      width: size.width, height: size.height)
    }

    // AppKit's origin is bottom left. Both device transports use top left.
    func point(at location: CGPoint, dragging: Bool = false) -> CGPoint? {
        guard !rect.isEmpty, dragging || rect.contains(location) else { return nil }
        if !dragging, radius > 0,
           !CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil).contains(location) {
            return nil
        }
        return CGPoint(x: min(1, max(0, (location.x - rect.minX) / rect.width)),
                       y: min(1, max(0, (rect.maxY - location.y) / rect.height)))
    }
}

enum SimulatorInput: Sendable, Equatable {
    enum Phase: String {
        case down = "DOWN", move = "MOVE", up = "UP"

        // SimulatorKit takes updated coordinates with the contact still down.
        // Its HID builder returns nil for AppKit's leftMouseDragged.
        var simulatorEvent: NSEvent.EventType {
            self == .up ? .leftMouseUp : .leftMouseDown
        }
    }

    case touch(Phase, CGPoint)
    case text(String)
    case key(UInt16)
    case home

    // macOS virtual key code to USB HID usage and EmulatorController key name.
    static let keys: [UInt16: (usb: UInt32, android: String)] = [
        36: (40, "Enter"), 76: (88, "Enter"), 48: (43, "Tab"), 51: (42, "Backspace"),
        53: (41, "GoBack"), 117: (76, "Delete"), 123: (80, "ArrowLeft"), 124: (79, "ArrowRight"),
        125: (81, "ArrowDown"), 126: (82, "ArrowUp"), 115: (74, "Home"), 119: (77, "End")
    ]
}

extension AppleSimulator {
    func send(_ input: SimulatorInput) -> Bool {
        switch input {
        case .home:
            return pressHome()
        case .touch(let phase, let point):
            return touch(point, event: phase.simulatorEvent)
        case .key(let code):
            guard let key = SimulatorInput.keys[code] else { return false }
            return stroke(key.usb)
        case .text(let string):
            return string.allSatisfy { character in
                guard let key = Self.usages[character] else { return false }
                if key.shift { _ = press(225, down: true) }
                defer { if key.shift { _ = press(225, down: false) } }
                return stroke(key.usage)
            }
        }
    }

    private func stroke(_ usage: UInt32) -> Bool {
        press(usage, down: true) && press(usage, down: false)
    }

    private static let usages: [Character: (usage: UInt32, shift: Bool)] = {
        var table = [Character: (UInt32, Bool)]()
        for (first, normal, shifted) in [(4, "abcdefghijklmnopqrstuvwxyz1234567890", "ABCDEFGHIJKLMNOPQRSTUVWXYZ!@#$%^&*()"),
                                         (44, " -=[]\\", " _+{}|"), (51, ";'`,./", ":\"~<>?")] {
            for (offset, pair) in zip(normal, shifted).enumerated() {
                let code = UInt32(first + offset)
                table[pair.1] = (code, true)
                table[pair.0] = (code, false)
            }
        }
        return table
    }()
}
