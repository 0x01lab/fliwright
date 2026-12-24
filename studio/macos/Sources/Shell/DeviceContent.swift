import SwiftUI

@MainActor @Observable
final class CaptionPlayback {
    var wideCollapsed = false
    var compactExpanded = false
    var following = true
    var review: ObservedRun.Step?
    var zoom = 1.0
    var anchor: String?

    func resume() {
        following = true
        review = nil
    }
}

/// The layout changes around a single device view. Resizing never replaces the feed.
struct DeviceContent<Screen: View, Controls: View>: View {
    let run: ObservedRun?
    let device: LocalDevice
    var previewRestriction: String?
    @Bindable var playback: CaptionPlayback
    let controls: (String?) -> Controls
    @ViewBuilder let display: (LocalDevice, String?) -> Screen

    private var readOnlyReason: String? { run?.active == true ? "Read-only during test run" : previewRestriction }

    var body: some View {
        GeometryReader { bounds in
            let layout = CaptionLayout(width: bounds.size.width, height: bounds.size.height)
            let compact = layout.compact
            let showSteps = run != nil && (compact ? playback.compactExpanded : !playback.wideCollapsed)
            let narrow = bounds.size.width < 340 || (bounds.size.width < 460 && ((run?.failed ?? 0) > 0 || !playback.following))
            let height = max(0, bounds.size.height - (run == nil ? 0 : narrow ? 54 : 36))
            let detail = compact && run != nil ? (showSteps ? min(220, max(112, height * 0.32)) : 54) : 0
            let width = showSteps ? layout.deviceWidth : bounds.size.width
            let stack = compact ? AnyLayout(VStackLayout(spacing: 0)) : AnyLayout(HStackLayout(spacing: 0))
            VStack(spacing: 0) {
                stack {
                    VStack(spacing: 8) {
                        screen
                        controls(readOnlyReason)
                    }
                    .frame(width: width, height: max(0, height - detail))
                    if let run, showSteps {
                        results(run, compact: compact)
                            .frame(width: compact ? bounds.size.width : bounds.size.width - width,
                                   height: compact ? detail : height, alignment: compact ? .center : .leading)
                    } else if let run, compact {
                        singleCaption(run).frame(height: detail)
                    }
                }
                .frame(width: bounds.size.width, height: height)
                if let run {
                    toolbar(run, compact: compact, narrow: narrow, expanded: showSteps)
                        .frame(height: narrow ? 54 : 36)
                        .background(.bar)
                }
            }
        }
    }

    private func results(_ run: ObservedRun, compact: Bool) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text("Test steps").font(.headline)
                if playback.review != nil {
                    Label("History", systemImage: "clock").foregroundStyle(.secondary).font(.caption)
                }
            }
            CaptionStream(run: run, following: $playback.following, review: $playback.review, anchor: $playback.anchor)
                .id(run.id)
        }
        .padding(.horizontal, compact ? 16 : 8)
        .padding(.vertical, compact ? 4 : 24)
        .frame(maxWidth: 440, maxHeight: .infinity)
    }

    private var screen: some View {
        GeometryReader { bounds in
            ScrollView([.horizontal, .vertical]) {
                display(device, readOnlyReason)
                    .id(device.id)
                    .frame(width: max(1, bounds.size.width) * playback.zoom, height: max(1, bounds.size.height) * playback.zoom)
            }
            .defaultScrollAnchor(.center)
        }
    }

    private func singleCaption(_ run: ObservedRun) -> some View {
        Button { playback.compactExpanded = true } label: {
            HStack(spacing: 10) {
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 12) { captionText(run) }.fixedSize()
                    VStack(spacing: 3) { captionText(run) }.lineLimit(1)
                }
                Image(systemName: "chevron.up").font(.caption).foregroundStyle(.secondary)
            }
            .contentShape(Rectangle())
        }.buttonStyle(.plain).padding(.horizontal, 12).help("Show all steps")
    }

    @ViewBuilder private func captionText(_ run: ObservedRun) -> some View {
        if let latest = playback.review ?? run.steps?.last {
            Text(verbatim: latest.title).foregroundStyle(.secondary)
            Text(verbatim: latest.caption).monospaced().fontWeight(.medium)
                .foregroundStyle(latest.status == "failed" ? Color.red : Color.primary)
        } else {
            Text("Waiting for test steps…").foregroundStyle(.secondary)
        }
    }

    private func toolbar(_ run: ObservedRun, compact: Bool, narrow: Bool, expanded: Bool) -> some View {
        let layout = narrow ? AnyLayout(VStackLayout(spacing: 6)) : AnyLayout(HStackLayout(spacing: 12))
        return layout {
            HStack(spacing: 7) {
                Image(systemName: readOnlyReason == nil ? "hand.tap" : "eye")
                    .accessibilityLabel(readOnlyReason ?? "Interactive")
                Text(verbatim: run.state.capitalized).foregroundStyle(.secondary)
                Spacer(minLength: 0)
                Button("Zoom out", systemImage: "minus") { playback.zoom -= 0.25 }.disabled(playback.zoom <= 0.5)
                Button(playback.zoom.formatted(.percent)) { playback.zoom = 1 }.help("Fit device")
                Button("Zoom in", systemImage: "plus") { playback.zoom += 0.25 }.disabled(playback.zoom >= 2)
            }
            HStack(spacing: 9) {
                if let total = run.total, total > 0 {
                    Text("\(run.completed)/\(total)").monospacedDigit()
                    Label("\(run.passed ?? 0)", systemImage: "checkmark").labelStyle(.titleAndIcon)
                }
                if let failed = run.failed, failed > 0 {
                    Button("\(failed) failed") {
                        playback.review = run.steps?.last(where: { $0.status == "failed" })
                        playback.anchor = playback.review?.id
                        playback.following = false
                        playback.compactExpanded = true
                        playback.wideCollapsed = false
                    }.foregroundStyle(.red)
                }
                if narrow { Spacer(minLength: 0) }
                if !playback.following || playback.review != nil {
                    Button("Follow Latest Steps") { playback.resume() }
                        .foregroundStyle(Color.accentColor)
                }
                Button(expanded ? "Collapse steps" : "Show steps", systemImage: "list.bullet") {
                    if compact { playback.compactExpanded = !expanded } else { playback.wideCollapsed.toggle() }
                }.foregroundStyle(expanded ? Color.accentColor : .secondary)
            }.fixedSize(horizontal: !narrow, vertical: false)
        }
        .buttonStyle(.borderless).labelStyle(.iconOnly).font(.caption)
        .padding(.horizontal, 12).help("\(readOnlyReason ?? "Interactive") · \(run.label)")
    }
}
