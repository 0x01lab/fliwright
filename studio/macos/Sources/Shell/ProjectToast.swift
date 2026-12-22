import SwiftUI

struct ProjectToast: View {
    let message: String
    let session: ProjectRuntime.SessionNotice?
    let dismiss: () -> Void

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: session == nil ? "info.circle.fill" : "exclamationmark.triangle.fill")
                .font(.title2)
                .foregroundStyle(session == nil ? Color.accentColor : .orange)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                if let session {
                    Text(session.title).font(.headline)
                    Text(session.recovery).foregroundStyle(.secondary)
                } else {
                    Text(message)
                }
            }
            .textSelection(.enabled)
            .accessibilityElement(children: .combine)
            Button(action: dismiss) {
                Label("Dismiss", systemImage: "xmark.circle.fill")
                    .labelStyle(.iconOnly)
                    .font(.title3)
                    .foregroundStyle(.secondary)
                    .frame(width: 24, height: 24)
                    .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .help("Dismiss")
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .background {
            RoundedRectangle(cornerRadius: 14)
                .fill(.thickMaterial)
                .shadow(color: .black.opacity(0.16), radius: 10, y: 3)
        }
        .frame(maxWidth: 460)
        .onChange(of: message, initial: true) {
            AccessibilityNotification.Announcement(message).post()
        }
    }
}
