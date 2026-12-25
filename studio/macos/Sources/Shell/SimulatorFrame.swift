import SwiftUI

/// The display host occupies just the screen. Its backing pixels and input coordinates
/// never include the case, side buttons or any space left over in the canvas.
struct SimulatorFrame: View {
    let display: CGSize
    let thickness: CGFloat
    let radius: CGFloat
    private let tablet: Bool
    private let android: Bool

    init(canvas: CGSize, screen: CGSize, enabled: Bool, android: Bool = false) {
        self.android = android
        let short = min(screen.width, screen.height)
        tablet = short > max(screen.width, screen.height) * 0.6
        let edge = enabled ? short * (tablet ? 0.041 : 0.034) : 0
        // Include room for the side buttons and a small shadow in the fit.
        let margin = edge * 1.5
        let bounds = CGRect(origin: .zero, size: canvas)
        let outer = CGSize(width: screen.width + 2 * margin, height: screen.height + 2 * margin)
        let fitted = SimulatorViewport(bounds: bounds, screen: outer).rect
        let scale = outer.width > 0 ? fitted.width / outer.width : 0
        display = CGSize(width: screen.width * scale, height: screen.height * scale)
        thickness = edge * scale
        radius = enabled ? short * scale * (tablet ? 0.025 : android ? 0.09 : 0.145) : 0
    }

    var body: some View {
        if thickness > 0 {
            let shape = RoundedRectangle(cornerRadius: radius + thickness, style: .circular)
            shape.fill(Color(white: 0.055))
                .overlay {
                    shape.strokeBorder(LinearGradient(colors: [.gray, Color(white: 0.18), .gray, Color(white: 0.25)],
                                                      startPoint: .topLeading, endPoint: .bottomTrailing),
                                       lineWidth: thickness * 0.26)
                }
                .frame(width: display.width + 2 * thickness, height: display.height + 2 * thickness)
                .background {
                    if !tablet { buttons }
                }
                .shadow(color: .black.opacity(0.16), radius: thickness * 0.55, y: thickness * 0.28)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
    }

    private var buttons: some View {
        let landscape = display.width > display.height
        let width = min(display.width, display.height) + 2 * thickness
        let height = max(display.width, display.height) + 2 * thickness
        return ZStack {
            if android {
                button(height * 0.07, x: width, y: height * 0.24)
                button(height * 0.12, x: width, y: height * 0.36)
            } else {
                button(height * 0.035, x: 0, y: height * 0.2)
                button(height * 0.065, x: 0, y: height * 0.30)
                button(height * 0.065, x: 0, y: height * 0.39)
                button(height * 0.10, x: width, y: height * 0.34)
            }
        }
        .frame(width: width, height: height)
        .rotationEffect(.degrees(landscape ? -90 : 0))
    }

    private func button(_ length: CGFloat, x: CGFloat, y: CGFloat) -> some View {
        Capsule().fill(Color(white: 0.32).gradient)
            .frame(width: thickness * 0.66, height: length)
            .position(x: x, y: y)
    }
}
