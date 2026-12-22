import SwiftUI

extension ObservedRun {
    var summary: String {
        if active { return total.flatMap { $0 > 0 ? "\(completed)/\($0)" : nil } ?? state.capitalized }
        if let failed, failed > 0 { return "\(failed) failed" }
        if state == "completed", let passed { return "\(passed) passed" }
        return state.capitalized
    }
    var statusIcon: String {
        if active { return "waveform" }
        if state == "failed" || (failed ?? 0) > 0 { return "xmark.circle" }
        return state == "completed" ? "checkmark.circle" : "minus.circle"
    }
    var name: String {
        guard let full = title ?? steps?.last?.title else { return "\(kind.capitalized) · \(taskId.prefix(7))" }
        guard full.first == "[", let end = full.firstIndex(of: "]"),
              let slash = full[..<end].lastIndex(of: "/") else { return full }
        return String(full[full.index(after: slash)..<end]) + " " + full[full.index(after: end)...].trimmingCharacters(in: .whitespaces)
    }
}

struct RunActivity: View {
    let runtime: ProjectRuntime
    let openHistory: (String?) -> Void
    @State private var showing = false
    @State private var selected: String?
    private var observation: RunObservation { runtime.observation }
    private var browser: ResourceBrowser { runtime.browser }
    private var active: [ObservedRun] { observation.activeRuns }
    private var status: String {
        if browser.preparation != nil { return "Preparing…" }
        if active.count > 1 { return "\(active.count) running" }
        if let run = active.first { return run.summary }
        if browser.running != nil { return "Running" }
        return observation.result?.summary ?? ""
    }

    private var icon: String {
        if observation.issue != nil { return "exclamationmark.triangle" }
        if browser.running != nil || browser.preparation != nil { return "waveform" }
        return observation.current?.statusIcon ?? "clock"
    }

    var body: some View {
        Button {
            selected = nil
            showing.toggle()
        } label: {
            HStack(spacing: 5) {
                Image(systemName: icon)
                if !status.isEmpty { Text(status).monospacedDigit().lineLimit(1) }
            }
        }
        .accessibilityLabel("Test activity")
        .accessibilityValue(status)
        .help("Test activity and history")
        .popover(isPresented: $showing, arrowEdge: .bottom) {
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Text(active.isEmpty ? "Test activity" : "Running").font(.headline)
                    Spacer()
                    Button("History", systemImage: "clock") {
                        let id = chosen?.id ?? browser.running?.id ?? observation.runs.first?.id ?? browser.runs.first?.id
                        showing = false
                        openHistory(id)
                    }.buttonStyle(.borderless)
                }
                if let issue = observation.issue { Label(issue, systemImage: "wifi.exclamationmark").foregroundStyle(.secondary) }
                if active.count > 1 {
                    Picker("Run", selection: Binding(get: { chosen?.id ?? "" }, set: { selected = $0 })) {
                        ForEach(active) { run in Text([run.name, run.source, run.deviceId].compactMap { $0 }.joined(separator: " · ")).tag(run.id) }
                    }.labelsHidden()
                }
                if let current = chosen {
                    RunDetails(runtime: runtime, run: current).id(current.id)
                } else if let local = browser.running {
                    RunOutput(run: local)
                } else if let preparation = browser.preparation {
                    ProgressView(preparation)
                } else {
                    ContentUnavailableView("No active tests", systemImage: "clock")
                }
                if !browser.pendingDevices.isEmpty {
                    Text("Waiting · " + browser.pendingDevices.map(\.name).joined(separator: ", "))
                        .font(.caption).foregroundStyle(.secondary)
                }
            }.padding(16).frame(width: 360, height: chosen != nil || browser.running != nil ? 410 : 190)
        }
    }

    private var chosen: ObservedRun? {
        if let live = active.first(where: { $0.id == selected }) ?? active.first { return live }
        return browser.running == nil && browser.preparation == nil ? observation.result : nil
    }
}

private struct RunOutput: View {
    let run: LocalRun
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 6) {
                Text(run.title).font(.headline)
                Text([run.destination, run.state].compactMap { $0 }.joined(separator: " · ")).foregroundStyle(.secondary)
                Text(verbatim: run.output).font(.callout.monospaced()).textSelection(.enabled)
            }.frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

private struct RunDetails: View {
    let runtime: ProjectRuntime
    let run: ObservedRun
    @State private var snapshot: ObservedRun?
    @State private var issue: String?
    @State private var playback = CaptionPlayback()
    @State var output = false
    private var local: LocalRun? { runtime.browser.runs.first { $0.id == run.taskId } }
    private var device: String? { runtime.browser.devices.first { $0.id == run.deviceId }?.name ?? run.deviceId }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(run.name).font(.headline).lineLimit(3).help(run.title ?? run.name)
            Label([run.source, device, run.active ? run.summary : run.state.capitalized].compactMap { $0 }.joined(separator: " · "), systemImage: run.statusIcon)
                .foregroundStyle(.secondary).font(.callout).lineLimit(2)
            if !run.active, let total = run.total, total > 0 {
                HStack {
                    Text("\(run.passed ?? 0) passed")
                    Text("\(run.failed ?? 0) failed")
                    Text("\(run.skipped ?? 0) skipped")
                }.font(.caption).foregroundStyle(.secondary)
            }
            if local != nil {
                Picker("Details", selection: $output) {
                    Text("Steps").tag(false)
                    Text("Output").tag(true)
                }.pickerStyle(.segmented).labelsHidden()
            }
            if output, let local {
                RunOutput(run: local)
            } else if let issue {
                Text(issue).foregroundStyle(.secondary)
            } else if !run.active && run.steps == nil && snapshot == nil {
                ProgressView("Loading steps…")
            } else {
                CaptionStream(run: snapshot ?? run, following: $playback.following, review: $playback.review, anchor: $playback.anchor)
                if run.active && !playback.following { Button("Live") { playback.resume() }.buttonStyle(.link) }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .task(id: run.active) {
            guard !run.active, run.steps == nil else { return }
            do { snapshot = try await runtime.observation.history(run) }
            catch { if !Task.isCancelled { issue = error.localizedDescription } }
        }
    }
}

struct RunHistory: View {
    let runtime: ProjectRuntime
    private var browser: ResourceBrowser { runtime.browser }
    private var runs: [ObservedRun] { runtime.observation.runs }
    private var selected: ObservedRun? {
        runs.first { $0.id == browser.historyRunID || $0.taskId == browser.historyRunID }
    }
    private var outputs: [LocalRun] {
        let tasks = Set(runs.map(\.taskId))
        return browser.runs.filter { !tasks.contains($0.id) }
    }

    var body: some View {
        HSplitView {
            List(selection: Binding<String?>(get: { selected?.id ?? browser.historyRunID }, set: { browser.historyRunID = $0 })) {
                Label("Page history", systemImage: "map").tag("pages")
                Section("Runs") {
                    ForEach(runs) { run in
                        Label {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(run.name).lineLimit(2).help(run.title ?? run.name)
                                HStack {
                                    Text([run.source, run.summary].compactMap { $0 }.joined(separator: " · "))
                                    Spacer()
                                    if let created = run.created {
                                        let date = Date(timeIntervalSince1970: Double(created) / 1000)
                                        Text(date.formatted(date: Calendar.current.isDateInToday(date) ? .omitted : .numeric, time: .shortened))
                                    }
                                }.font(.caption).foregroundStyle(.secondary)
                            }
                        } icon: { Image(systemName: run.statusIcon) }.tag(run.id)
                    }
                    ForEach(outputs) { local in
                        Label(local.title + " · " + local.state, systemImage: "terminal").lineLimit(2).tag(local.id)
                    }
                }
            }.listStyle(.sidebar).frame(minWidth: 148, idealWidth: 250, maxWidth: 300)
            Group {
                if let run = selected {
                    RunDetails(runtime: runtime, run: run, output: browser.historyRunID == run.taskId).id(run.id).padding()
                } else if let local = browser.runs.first(where: { $0.id == browser.historyRunID }) {
                    RunOutput(run: local).padding()
                } else if browser.historyRunID == "pages" {
                    HistoryPanel(runtime: runtime)
                } else {
                    ContentUnavailableView("Select a run", systemImage: "clock")
                }
            }.frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .background(Color(nsColor: .windowBackgroundColor))
        .onAppear {
            if browser.historyRunID == nil { browser.historyRunID = runs.first?.id ?? outputs.first?.id ?? "pages" }
        }
    }
}
