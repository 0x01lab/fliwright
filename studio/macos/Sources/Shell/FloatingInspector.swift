import SwiftUI

struct FloatingInspector: View {
    let shell: ProjectShell
    let size: CGSize

    var body: some View {
        if let anchor = shell.anchor, let frame = Self.frame(around: anchor.rect, within: size) {
            Inspector(shell: shell)
                .id(shell.request?.requestId)
                .frame(width: frame.width, height: frame.height)
                .position(x: frame.midX, y: frame.midY)
        }
    }

    static func frame(around target: CGRect, within size: CGSize) -> CGRect? {
        let margin: CGFloat = 12
        let top = CanvasCamera.toolbarClearance + margin
        let overview = CanvasCamera(size: size).miniMap
        let bottom = overview.isEmpty ? 64 : size.height - overview.minY + margin
        let area = CGRect(x: margin, y: top, width: size.width - 2 * margin, height: size.height - top - bottom)
        guard area.size.width > 0, area.size.height > 0, CGRect(origin: .zero, size: size).intersects(target) else { return nil }
        let width = min(280, area.width)
        let height = min(336, area.height)
        let left = target.minX - margin - area.minX
        let right = area.maxX - target.maxX - margin
        let above = target.minY - margin - area.minY
        let below = area.maxY - target.maxY - margin
        let x = min(max(target.midX - width / 2, area.minX), area.maxX - width)
        let y = min(max(target.midY - height / 2, area.minY), area.maxY - height)
        // Prefer the outside of the map, leaving the central nodes available for selection.
        let preferLeft = target.midX.rounded() <= area.midX.rounded()
        if left >= width && (preferLeft || right < width) {
            return CGRect(x: target.minX - margin - width, y: y, width: width, height: height)
        }
        if right >= width {
            return CGRect(x: target.maxX + margin, y: y, width: width, height: height)
        }
        if max(above, below) >= 150 {
            let h = min(height, max(above, below))
            return CGRect(x: x, y: above > below ? target.minY - margin - h : target.maxY + margin,
                          width: width, height: h)
        }
        // At high zoom there may be no clear space beside the selected page.
        let w = min(width, max(218, left, right))
        return CGRect(x: left > right ? area.minX : area.maxX - w, y: y, width: w, height: height)
    }
}
