import SwiftUI

struct TestCaseList: View {
    let runtime: ProjectRuntime
    let asset: ProjectAsset
    private var browser: ResourceBrowser { runtime.browser }
    private var canRun: Bool {
        runtime.online && !runtime.busy && browser.running == nil && browser.preparation == nil &&
            !browser.recording && runtime.task?.active != true
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let progress = browser.preparation {
                HStack { ProgressView().controlSize(.small); Text(progress) }
            }
            if browser.collecting.contains(asset.path) {
                ProgressView("Collecting test cases…").controlSize(.small)
            } else if let tests = browser.tests[asset.path], !tests.isEmpty {
                ScrollView {
                    LazyVStack(spacing: 2) {
                        ForEach(tests) { test in
                            HStack {
                                Button { select(test) } label: {
                                    Label(test.title, systemImage: test.disabled == true ? "minus.diamond" : "diamond")
                                        .lineLimit(1).frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                                }.buttonStyle(.plain).help(test.title)
                                if let run = browser.runs.first(where: { $0.caseID == test.id }) {
                                    if let destination = run.destination {
                                        Text(destination).font(.callout).foregroundStyle(.secondary)
                                            .lineLimit(1).truncationMode(.middle).help(destination)
                                    }
                                    Text(run.state).font(.callout).fixedSize()
                                    Button("View output") {
                                        browser.historyRunID = run.id
                                        runtime.shell.resource = .history
                                    }.buttonStyle(.link).fixedSize()
                                }
                                Button("Run \(test.title)", systemImage: "play.circle.fill") { run(test) }
                                    .buttonStyle(.plain).labelStyle(.iconOnly).font(.title3)
                                    .help("Run \(test.title)")
                                    .disabled(!canRun || test.disabled == true)
                            }
                            .padding(.horizontal, 8).padding(.vertical, 4)
                            .background(.quaternary.opacity(browser.selection?.test == test ? 1 : 0), in: RoundedRectangle(cornerRadius: 6))
                        }
                    }
                }.frame(height: min(160, CGFloat(tests.count) * 34))
            }
        }
        .task(id: runtime.online ? asset.path : nil) {
            guard browser.tests[asset.path] == nil, runtime.online else { return }
            do { try await browser.collect(asset, runtime) }
            catch { if !Task.isCancelled { runtime.notice = error.localizedDescription } }
        }
    }

    private func select(_ test: CollectedTest) {
        do { try browser.selectTest(test) } catch { runtime.notice = error.localizedDescription }
    }

    private func run(_ test: CollectedTest) {
        Task {
            await runtime.perform {
                try browser.selectTest(test)
                try await browser.perform("run", runtime)
            }
        }
    }
}
