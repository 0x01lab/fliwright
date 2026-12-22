import SwiftUI

/// The map's neutral dot grid for full-window panels without a Metal scene.
struct CanvasBackdrop: View {
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let light = scheme == .light
        Canvas { context, size in
            let base = light ? Color(white: 0.995) : Color(red: 0.112, green: 0.112, blue: 0.139)
            context.fill(Path(CGRect(origin: .zero, size: size)), with: .color(base))
            var dots = Path()
            for y in stride(from: 0.0, through: size.height, by: 22) {
                for x in stride(from: 0.0, through: size.width, by: 22) {
                    dots.addEllipse(in: CGRect(x: x, y: y, width: 1.5, height: 1.5))
                }
            }
            context.fill(dots, with: .color(.primary.opacity(0.16)))
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}
