import SwiftUI

struct LiveWorkspace<Content: View>: View {
    let runtime: ProjectRuntime?
    @Binding var presentation: LivePresentation
    @ViewBuilder let content: () -> Content

    private let sidebarWidth: CGFloat = 365

    var body: some View {
        let expanded = presentation == .full
        // Keep the canvas and its selection at the same size while Live Run covers it.
        content()
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .padding(.trailing, presentation == .hidden ? 0 : sidebarWidth)
            .opacity(expanded ? 0 : 1)
            .allowsHitTesting(!expanded)
            .accessibilityHidden(expanded)
            .disabled(expanded)
            .overlay(alignment: .trailing) {
                if let runtime, presentation != .hidden {
                    LivePanel(runtime: runtime, presentation: $presentation)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                        .frame(width: expanded ? nil : sidebarWidth)
                        .background(.regularMaterial)
                        .overlay(alignment: .leading) {
                            if !expanded { Divider() }
                        }
                }
            }
    }
}
