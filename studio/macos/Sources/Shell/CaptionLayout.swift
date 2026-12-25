import Foundation

struct CaptionLayout {
    let width: CGFloat
    let height: CGFloat
    var compact: Bool { width < 660 || height < 540 }
    var deviceWidth: CGFloat { compact ? width : width * 2 / 3 }
}
