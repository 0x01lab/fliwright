import SwiftUI

enum LivePresentation { case hidden, side, full }

struct LivePanel: View {
    let runtime: ProjectRuntime
    @Binding var presentation: LivePresentation
    private var browser: ResourceBrowser { runtime.browser }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Label("Live Run", systemImage: "waveform").font(.headline)
                Spacer()
                if browser.running != nil { ResourceAction(runtime, "cancel", "Stop", "stop.fill") }
                let expand = presentation == .side
                Button(expand ? "Expand Live Run" : "Return Live Run to sidebar",
                       systemImage: expand ? "arrow.up.left.and.arrow.down.right" : "arrow.down.right.and.arrow.up.left") {
                    presentation = expand ? .full : .side
                }
                .labelStyle(.iconOnly)
                .help(expand ? "Expand Live Run to fill window" : "Return Live Run to sidebar")
                Button("Close Live Run", systemImage: "xmark") { presentation = .hidden }
                    .labelStyle(.iconOnly).help("Close Live Run")
            }
            Divider()
            if browser.batch.isEmpty {
                ContentUnavailableView {
                    Label("No runs yet", systemImage: "play.rectangle")
                } actions: {
                    Button("Browse Tests") { presentation = .hidden; runtime.shell.resource = .tests }
                }
            } else {
                ScrollView {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: presentation == .side ? 230 : 430), spacing: 16, alignment: .top)], spacing: 14) {
                        ForEach(browser.batch) { run in
                            VStack(alignment: .leading, spacing: 8) {
                                HStack {
                                    Text(run.destination ?? "Local Run").font(.headline)
                                    Spacer()
                                    if run.active { ProgressView().controlSize(.small) }
                                    Text(run.state).foregroundStyle(run.state == "failed" ? Color.red : .secondary)
                                }
                                Text(run.title).font(.subheadline).foregroundStyle(.secondary)
                                Text(verbatim: run.output).font(.caption.monospaced()).textSelection(.enabled)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                            }.padding(14).background(.quaternary, in: RoundedRectangle(cornerRadius: 14))
                        }
                        ForEach(browser.pendingDevices) { device in
                            LabeledContent(device.name, value: "Waiting").padding(14)
                        }
                    }
                }
            }
        }
        .padding(16)
        .studioGlass()
    }
}
