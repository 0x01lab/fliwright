import SwiftUI

struct CoverageReport: Decodable {
    struct Entry: Decodable {
        let surfaceId: String
        let targetId, actionId, branchId: String?
        let covered: Bool
        let evidenceIds: [String]
        let reasons: [String]?
    }
    struct Metric: Decodable {
        let numerator, denominator: Int
        let details: [Entry]
        var count: String { denominator == 0 ? "No baseline" : "\(numerator)/\(denominator)" }
    }
    struct Group: Decodable {
        struct Test: Decodable { let runId, status: String }
        let basis, mode: String
        let buildId: String?
        let scenarios: [String]
        let pages, targets, actions, branches, states: Metric
        let locallyVerified: Int
        let tests: [Test]
    }
    let groups: [Group]
}

struct ExplorationEvidence: Decodable {
    struct Observation: Decodable {
        struct Source: Decodable {
            struct Candidate: Decodable, Identifiable { let id, path, symbol: String; let line: Int }
            let version: String
            let candidates: [Candidate]
        }
        struct View: Decodable {
            struct Region: Decodable { let x, y, width, height: CGFloat }
            struct Target: Decodable, Identifiable {
                let id, widgetType: String
                let visibleRegion: Region?
                let actions: [InteractionLayer.Action]
            }
            let viewport: Region
            let targets: [Target]
        }
        struct Trace: Decodable { let attempts: [RobotTask.Attempt] }
        let views: [View]?
        let trace: Trace?
        let source: Source?
    }
    let evidenceId: String
    let data: Observation
}

struct CoveragePanel: View {
    @Bindable var runtime: ProjectRuntime
    @State private var selected: String?

    var body: some View {
        Section("Local coverage") {
            Button("Refresh coverage", systemImage: "arrow.clockwise") {
                Task { await runtime.perform { try await runtime.loadCoverage() } }
            }
            ForEach(runtime.coverage?.groups ?? [], id: \.basis) { group in
                DisclosureGroup("\(group.buildId ?? "Unknown build") · \(group.mode)") {
                    Text(group.scenarios.joined(separator: ", ")).foregroundStyle(.secondary)
                    LabeledContent("Visited pages", value: group.pages.count)
                    LabeledContent("Targets", value: group.targets.count)
                    LabeledContent("Actions", value: group.actions.count)
                    LabeledContent("States", value: group.states.count)
                    LabeledContent("Branches", value: group.branches.count)
                    LabeledContent("Locally verified", value: String(group.locallyVerified))
                    ForEach(group.tests, id: \.runId) { test in Text("\(test.status) · \(test.runId)") }
                    ForEach(group.branches.details, id: \.branchId) { branch in
                        if let id = branch.branchId, !branch.covered {
                            Button("Explore branch · \(id)") {
                                runtime.form.mode = group.mode
                                runtime.form.scope = "branch"
                                runtime.form.destination = id
                                runtime.form.build = group.buildId ?? ""
                                runtime.form.scenario = ""
                                runtime.form.actions = ""
                            }.disabled(runtime.task?.active == true || !runtime.trusted)
                            Text("\(branch.reasons?.joined(separator: ", ") ?? "") · \(branch.actionId ?? "")")
                        }
                    }
                    ForEach(group.pages.details, id: \.surfaceId) { page in
                        if let id = page.evidenceIds.first(where: { $0.hasPrefix("observation-") }) {
                            evidenceButton(id, label: "Inspect hotspots · \(page.surfaceId)")
                        }
                    }
                }
            }
            if let evidence = runtime.evidence {
                Text(evidence.evidenceId).font(.caption.monospaced())
                ForEach(evidence.data.trace?.attempts ?? []) { attempt in Text("\(attempt.actionId) · \(attempt.outcome)") }
                if let view = evidence.data.views?.first { hotspots(view) }
                if let source = evidence.data.source {
                    DisclosureGroup("Source · \(source.version)") {
                        ForEach(source.candidates) { item in Text("\(item.path):\(item.line) · \(item.symbol)") }
                    }
                }
            }
        }.textSelection(.enabled)
    }

    private func evidenceButton(_ id: String, label: String) -> some View {
        Button(label) { Task { await runtime.perform { try await runtime.inspectEvidence(id) } } }
    }

    @ViewBuilder private func hotspots(_ view: ExplorationEvidence.Observation.View) -> some View {
        let viewport = view.viewport
        if viewport.width > 0 && viewport.height > 0 {
            GeometryReader { box in
                let scale = min(box.size.width / viewport.width, box.size.height / viewport.height)
                ZStack(alignment: .topLeading) {
                    Color.secondary.opacity(0.06)
                    ForEach(view.targets) { target in
                        if let region = target.visibleRegion {
                            Button { selected = target.id } label: {
                                RoundedRectangle(cornerRadius: 3)
                                    .fill(Color.accentColor.opacity(selected == target.id ? 0.5 : 0.18))
                                    .frame(width: region.width * scale, height: region.height * scale)
                            }.studioGlass().accessibilityLabel(target.widgetType)
                                .offset(x: (region.x - viewport.x) * scale, y: (region.y - viewport.y) * scale)
                        }
                    }
                }.frame(width: viewport.width * scale, height: viewport.height * scale).clipped()
            }.frame(height: 260)
        }
        if let target = view.targets.first(where: { $0.id == selected }) ?? view.targets.first {
            Text("\(target.widgetType) · \(target.id)")
            ForEach(target.actions) { action in Text("\(action.id) · \(action.reason ?? action.availability.rawValue)") }
        }
    }
}
