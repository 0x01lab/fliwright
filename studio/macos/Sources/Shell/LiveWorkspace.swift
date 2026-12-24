import SwiftUI

enum LivePresentation { case hidden, side, full }

struct LiveWorkspace<Content: View>: View {
    let runtime: ProjectRuntime?
    let browser: ResourceBrowser
    @Binding var presentation: LivePresentation
    @ViewBuilder let content: () -> Content
    @State private var fraction = 0.48
    @State private var dragStart: CGFloat?
    @State private var hasOpened = false

    var body: some View {
        GeometryReader { geometry in
            let width = geometry.size.width
            let split = min(max(310, width * fraction), max(310, width - 350))
            let expanded = presentation == .full
            let visible = presentation != .hidden
            content()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .frame(width: visible ? split : width)
                .opacity(expanded ? 0 : 1)
                .allowsHitTesting(!expanded)
                .accessibilityHidden(expanded)
                .disabled(expanded)
            if visible || hasOpened {
                VStack(spacing: 0) {
                    HStack {
                        Text("Simulator").font(.headline)
                        Spacer()
                        Button(expanded ? "Restore Split" : "Expand Simulator",
                               systemImage: expanded ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right") {
                            presentation = expanded ? .side : .full
                        }
                        Button("Hide Simulator", systemImage: "xmark") { presentation = .hidden }
                    }
                    .labelStyle(.iconOnly)
                    .buttonStyle(.borderless)
                    .padding(10)
                    Divider()
                    DeviceGrid(runtime: runtime, browser: browser, usesTabs: true, panelVisible: visible)
                }
                    .frame(width: expanded ? width : width - split, height: geometry.size.height)
                    .background(Color(nsColor: .windowBackgroundColor).ignoresSafeArea(.container, edges: .top))
                    .clipped()
                    .offset(x: expanded ? 0 : split)
                    .opacity(visible ? 1 : 0)
                    .allowsHitTesting(visible)
                    .accessibilityHidden(!visible)
            }
            if presentation == .side {
                divider(width: width, split: split).offset(x: split - 5)
            }
        }
        .onChange(of: presentation, initial: true) { if presentation != .hidden { hasOpened = true } }
    }

    private func divider(width: CGFloat, split: CGFloat) -> some View {
        Rectangle().fill(.separator).frame(width: 1)
            .overlay { Capsule().fill(.secondary).frame(width: 3, height: 38) }
            .frame(width: 10).contentShape(Rectangle())
            .onTapGesture(count: 2) { fraction = 0.48 }
            .gesture(DragGesture(minimumDistance: 1, coordinateSpace: .global)
                .onChanged { value in
                    if dragStart == nil { dragStart = split }
                    fraction = min(max(310, (dragStart ?? split) + value.translation.width), width - 350) / max(width, 1)
                }.onEnded { _ in dragStart = nil })
            .accessibilityElement()
            .accessibilityLabel("Workspace split")
            .accessibilityValue(Double(split / max(width, 1)).formatted(.percent.precision(.fractionLength(0))))
            .accessibilityAdjustableAction { direction in
                fraction = min(max(310, split + (direction == .increment ? 20 : -20)), width - 350) / max(width, 1)
            }
    }
}
