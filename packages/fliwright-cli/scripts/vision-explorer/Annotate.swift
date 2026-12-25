import AppKit

struct Box: Decodable {
    let x, y, width, height: Double
}

struct Frame: Decodable {
    struct Control: Decodable {
        let number: Int
        let region: Box
        let eligible: Bool
    }
    let viewport: Box
    let controls: [Control]
}

let input = FileHandle.standardInput.readDataToEndOfFile()

// A sort arrow may change while every row keeps its previous position.
// Compare a bounded sample of the tapped region in two Bridge screenshots.
struct Comparison: Decodable {
    let viewport, region: Box
    let before, after: Data
}

if CommandLine.arguments[1] == "--compare" {
    let pair = try JSONDecoder().decode(Comparison.self, from: input)
    guard let before = NSBitmapImageRep(data: pair.before), let after = NSBitmapImageRep(data: pair.after),
          before.pixelsWide == after.pixelsWide, before.pixelsHigh == after.pixelsHigh,
          pair.viewport.width > 0, pair.viewport.height > 0 else { exit(1) }
    let sx = Double(before.pixelsWide) / pair.viewport.width
    let sy = Double(before.pixelsHigh) / pair.viewport.height
    let x = (pair.region.x - pair.viewport.x) * sx
    let y = (pair.region.y - pair.viewport.y) * sy
    let left = max(0, Int(x.rounded(.up)))
    let top = max(0, Int(y.rounded(.up)))
    let right = min(before.pixelsWide, Int(x + pair.region.width * sx))
    let bottom = min(before.pixelsHigh, Int(y + pair.region.height * sy))
    var changed = 0
    for row in stride(from: top, to: bottom, by: max(1, (bottom - top) / 128)) {
        for col in stride(from: left, to: right, by: max(1, (right - left) / 128)) {
            guard let a = before.colorAt(x: col, y: row)?.usingColorSpace(.sRGB),
                  let b = after.colorAt(x: col, y: row)?.usingColorSpace(.sRGB) else { continue }
            if max(abs(a.redComponent - b.redComponent), abs(a.greenComponent - b.greenComponent),
                   abs(a.blueComponent - b.blueComponent)) > 0.1 { changed += 1 }
        }
    }
    print(changed)
    exit(0)
}

let frame = try JSONDecoder().decode(Frame.self, from: input)
let viewport = frame.viewport
guard let original = NSBitmapImageRep(data: try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))),
      viewport.width > 0, viewport.height > 0,
      abs(Double(original.pixelsWide) / Double(original.pixelsHigh) - viewport.width / viewport.height) < 0.01,
      let output = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: original.pixelsWide,
          pixelsHigh: original.pixelsHigh, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true,
          isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
      let context = NSGraphicsContext(bitmapImageRep: output) else { exit(1) }

let width = Double(original.pixelsWide)
let height = Double(original.pixelsHigh)
let scale = width / viewport.width
NSGraphicsContext.current = context
original.draw(in: CGRect(x: 0, y: 0, width: width, height: height))
var used = [CGRect]()
for control in frame.controls {
    let rect = control.region
    let font = NSFont.monospacedDigitSystemFont(ofSize: 11 * scale, weight: .bold)
    let label = NSAttributedString(string: String(control.number),
        attributes: [.font: font, .foregroundColor: NSColor.white])
    let size = label.size()
    let w = max(size.width + 8 * scale, 18 * scale)
    let h = 18 * scale
    let x = (rect.x - viewport.x) * scale
    let y = height - (rect.y - viewport.y) * scale
    let anchors = [CGPoint(x: x, y: y), CGPoint(x: x + rect.width * scale - w, y: y),
                   CGPoint(x: x, y: y - h), CGPoint(x: x + rect.width * scale - w, y: y - h)]
    let choices = anchors.map { point in
        CGRect(x: min(width - w, max(0, point.x)), y: min(height - h, max(0, point.y)), width: w, height: h)
    }
    let badge = choices.first { box in !used.contains(where: { $0.intersects(box) }) } ?? choices[0]
    used.append(badge)
    let color = control.eligible ? NSColor(srgbRed: 0.02, green: 0.32, blue: 0.81, alpha: 1)
                                 : NSColor(white: 0.2, alpha: 0.9)
    color.setFill()
    NSBezierPath(roundedRect: badge, xRadius: 5 * scale, yRadius: 5 * scale).fill()
    label.draw(at: CGPoint(x: badge.midX - size.width / 2, y: badge.midY - size.height / 2))
}
NSGraphicsContext.current = nil
guard let png = output.representation(using: .png, properties: [:]) else { exit(1) }
try png.write(to: URL(fileURLWithPath: CommandLine.arguments[2]), options: .atomic)
