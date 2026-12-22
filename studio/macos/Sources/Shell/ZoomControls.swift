import SwiftUI

struct ZoomControls: View {
    let shell: ProjectShell

    var body: some View {
        HStack(spacing: 0) {
            if shell.agentTarget != nil || shell.followingAgent || shell.snapshot.surfaces.contains(where: { $0.widgets != nil }) {
                control(shell.followingAgent ? "Stop following Agent" : "Follow Agent",
                        icon: shell.followingAgent ? "location.fill" : "location") { shell.toggleFollow() }
                Divider().frame(height: 16)
            }
            control("Zoom out", icon: "minus") { shell.canvas.perform(.zoomBy(0.8)) }
                .keyboardShortcut("-")
            Text("\(shell.zoomPercent, format: .number)%").monospacedDigit().frame(minWidth: 42)
            control("Zoom in", icon: "plus") { shell.canvas.perform(.zoomBy(1.25)) }
                .keyboardShortcut("=")
            Divider().frame(height: 16)
            control("Fit map", icon: "viewfinder") { shell.fitMap() }
                .keyboardShortcut("0")
        }
        .labelStyle(.iconOnly)
        .buttonStyle(.plain)
        .padding(.horizontal, 5)
        .floatingCapsule()
    }

    private func control(_ title: LocalizedStringKey, icon: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label(title, systemImage: icon)
                .font(.title3)
                .frame(width: 36, height: 36)
                .contentShape(Rectangle())
        }
        .help(title)
    }
}

extension View {
    @ViewBuilder func floatingCapsule() -> some View {
        if #available(macOS 26, *) {
            glassEffect(.regular, in: Capsule())
        } else {
            background(.regularMaterial, in: Capsule())
                .shadow(color: .black.opacity(0.12), radius: 8, y: 2)
        }
    }
}
