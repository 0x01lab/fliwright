import SwiftUI

extension ObservedRun.Step {
    var caption: String { [action ?? status, target].compactMap { $0 }.joined(separator: "  ") }
    var symbol: String {
        switch status {
        case "passed": "checkmark"
        case "failed": "xmark"
        case "running": "arrow.right"
        default: "minus"
        }
    }
}

struct CaptionStream: View {
    let run: ObservedRun
    @Binding var following: Bool
    @Binding var review: ObservedRun.Step?
    @Binding var anchor: String?
    @State private var reference = ScrollReference.Box()

    private var steps: [ObservedRun.Step] { run.steps ?? [] }
    private var selectedID: String? { review?.id ?? steps.last?.id }

    var body: some View {
        if steps.isEmpty {
            VStack(spacing: 6) {
                Text(verbatim: run.label).font(.headline)
                Text(run.active ? "Waiting for test steps…" : "No steps recorded").foregroundStyle(.secondary)
            }.frame(maxWidth: .infinity)
        } else {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 2) {
                    if run.truncated == true { Text("Earlier steps unavailable").font(.caption).foregroundStyle(.secondary) }
                    ForEach(steps) { step in
                        row(step).id(step.id)
                    }
                }
                .scrollTargetLayout()
                .padding(.top, 12)
                .background(ScrollReference(box: reference))
            }
            .scrollPosition(id: $anchor, anchor: .bottom)
            .onReceive(NotificationCenter.default.publisher(for: NSScrollView.didLiveScrollNotification)) { notification in
                guard let scrollView = reference.view?.enclosingScrollView, notification.object as? NSScrollView === scrollView,
                      let document = scrollView.documentView else { return }
                following = review == nil && document.bounds.height - scrollView.documentVisibleRect.maxY < 6
            }
            .onChange(of: selectedID, initial: true) {
                if following || review != nil { anchor = selectedID }
            }
            .onChange(of: following) {
                if following { anchor = steps.last?.id }
            }
        }
    }

    private func row(_ step: ObservedRun.Step) -> some View {
        let selected = step.id == selectedID
        let color: Color = step.status == "failed" ? .red : selected ? .accentColor : step.status == "passed" ? .green : .secondary
        return Button {
            following = false
            review = step
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: 7) {
                Image(systemName: step.status == "running" && !run.active ? "minus" : step.symbol)
                    .font(.caption.weight(.semibold)).foregroundStyle(color).frame(width: 14)
                if let action = step.action {
                    Text(verbatim: action).foregroundStyle(selected ? color : .secondary)
                    if let target = step.target { Text(verbatim: target).foregroundStyle(selected ? .primary : .secondary) }
                } else {
                    Text(verbatim: step.title).font(.body.weight(.semibold))
                    if let retry = step.attemptId, retry != "attempt-0" { Text(verbatim: retry).font(.caption) }
                }
            }
            .font(.system(.callout, design: .monospaced, weight: selected ? .semibold : .regular))
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 5).padding(.top, step.action == nil ? 12 : 0)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityValue(step.status)
        .help("\(step.title) · \(step.status)")
    }
}

private struct ScrollReference: NSViewRepresentable {
    @MainActor final class Box { weak var view: NSView? }
    let box: Box
    func makeNSView(context: Context) -> NSView {
        let view = NSView()
        box.view = view
        return view
    }
    func updateNSView(_ view: NSView, context: Context) {}
}
