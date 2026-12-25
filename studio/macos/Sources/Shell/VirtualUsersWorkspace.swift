import SwiftUI

struct VirtualUsersWorkspace: View {
    let runtime: ProjectRuntime
    private var browser: ResourceBrowser { runtime.browser }
    private var selected: UserTestGroup? {
        browser.userGroups.first { ($0.id ?? "") == browser.selectedUserID } ?? browser.userGroups.first
    }

    var body: some View {
        GeometryReader { geometry in
            let compact = geometry.size.width < 680
            VStack(spacing: 0) {
                HStack {
                    Label("Virtual Users", systemImage: "person.2").font(.headline).lineLimit(1).fixedSize()
                    Spacer()
                    if !compact {
                        Button("Tests", systemImage: Resource.tests.icon) { runtime.shell.resource = .tests }
                            .help("Browse test files")
                    }
                    if compact, let selected {
                        Menu(selected.name) {
                            ForEach(browser.userGroups) { group in
                                Button(group.id.map { "\(group.name) · \($0)" } ?? group.name) { browser.selectedUserID = group.id ?? "" }
                            }
                        }.frame(minWidth: 70, maxWidth: 140)
                    }
                    Button("Refresh users and tests", systemImage: "arrow.clockwise") {
                        Task { await browser.refresh(runtime) }
                    }.labelStyle(.iconOnly).help("Refresh users and tests")
                        .disabled(!runtime.online || runtime.busy || browser.collectingUsers || browser.running != nil)
                }.padding(.horizontal, 16).frame(height: 46)
                Divider()
                if !runtime.online || !runtime.trusted {
                    ContentUnavailableView(runtime.online ? "Trust this project to load users" : "Reconnect to load users",
                                           systemImage: runtime.online ? "lock" : "wifi.slash")
                } else if let error = browser.userError {
                    ContentUnavailableView("Cannot collect tests", systemImage: "exclamationmark.triangle", description: Text(error))
                } else if let selected {
                    HStack(spacing: 0) {
                        if !compact {
                            sidebar(selected).frame(width: 212)
                            Divider()
                        }
                        UserTests(runtime: runtime, group: selected, compact: compact)
                            .id(selected.id ?? "")
                    }
                } else if browser.usersLoaded {
                    ContentUnavailableView("No virtual users", systemImage: "person.2", description: Text(browser.userWarning ?? "Define users in fliwright.config.ts and bind tests with test.as('alice')."))
                } else if browser.userCatalogID == nil, let warning = browser.warning {
                    ContentUnavailableView("Cannot read project", systemImage: "exclamationmark.triangle", description: Text(warning))
                } else {
                    ProgressView("Loading virtual users…").frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        }
        .task(id: runtime.online && runtime.trusted ? browser.userCatalogID : nil) { await browser.collectUsers(runtime) }
    }

    private func sidebar(_ selected: UserTestGroup) -> some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 4) {
                ForEach(browser.userGroups) { group in
                    if group.user == nil && browser.userGroups.count > 1 { Divider().padding(.vertical, 6) }
                    Button { browser.selectedUserID = group.id ?? "" } label: {
                        HStack(spacing: 10) {
                            UserAvatar(user: group.user, override: group.id.flatMap { browser.avatars[$0] }, size: 38)
                            VStack(alignment: .leading, spacing: 3) {
                                Text(group.name).font(.headline).lineLimit(1)
                                if let id = group.id { Text(id).foregroundStyle(.secondary).font(.caption).lineLimit(1) }
                            }
                            Spacer(minLength: 0)
                            if browser.usersLoaded { Text(group.tests.count, format: .number).monospacedDigit().foregroundStyle(.secondary) }
                        }
                        .padding(10).contentShape(Rectangle())
                        .background(.quaternary.opacity(group.id == selected.id ? 1 : 0), in: RoundedRectangle(cornerRadius: 9))
                    }.buttonStyle(.plain).accessibilityAddTraits(group.id == selected.id ? .isSelected : [])
                }
            }.padding(10)
        }.background(.bar)
    }
}

private struct UserTests: View {
    let runtime: ProjectRuntime
    let group: UserTestGroup
    let compact: Bool
    @State private var query = ""
    private var browser: ResourceBrowser { runtime.browser }
    private var canRun: Bool {
        runtime.online && runtime.trusted && !runtime.busy && browser.usersLoaded && browser.running == nil &&
            browser.preparation == nil && !browser.recording && runtime.task?.active != true
    }
    private var filtered: [CollectedTest] {
        guard !query.isEmpty else { return group.tests }
        return group.tests.filter { $0.title.localizedStandardContains(query) || $0.file.localizedStandardContains(query) }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                profile
                if let warning = browser.userWarning {
                    Label(warning, systemImage: "exclamationmark.triangle").foregroundStyle(.secondary).lineLimit(2).help(warning)
                }
                if browser.collectingUsers {
                    ProgressView("Collecting tests from the project…").controlSize(.small).padding(.vertical)
                } else if group.tests.isEmpty {
                    ContentUnavailableView("No tests yet", systemImage: "diamond", description: Text("Use test.as('\(group.id ?? "")') to bind a test to this user."))
                } else {
                    if let preparation = browser.preparation { ProgressView(preparation).controlSize(.small) }
                    summary
                    Divider()
                    HStack {
                        Text("Tests").font(.headline)
                        Spacer()
                        TextField("Find a test or file", text: $query).textFieldStyle(.roundedBorder).frame(maxWidth: 230)
                    }
                    cases
                }
            }.padding(compact ? 14 : 24).frame(maxWidth: .infinity, alignment: .leading)
        }.frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var profile: some View {
        @Bindable var browser = browser
        return VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 14) {
                if let user = group.user {
                    EditableUserAvatar(user: user, avatar: $browser.avatars[user.id])
                } else { UserAvatar(user: nil, override: nil, size: 58) }
                VStack(alignment: .leading, spacing: 5) {
                    Text(group.name).font(.title.bold()).textSelection(.enabled)
                    if let description = group.user?.description {
                        Text(description).foregroundStyle(.secondary).textSelection(.enabled)
                    } else if group.user == nil {
                        Text("Tests without a virtual user").foregroundStyle(.secondary)
                    }
                }
                Spacer(minLength: 0)
                if !compact { runAll }
            }
            if let user = group.user {
                HStack(alignment: .firstTextBaseline) {
                    Text("Scenarios").font(.callout.weight(.medium))
                    Text(user.scenarios.joined(separator: "  ·  ")).font(.system(.callout, design: .monospaced))
                        .textSelection(.enabled)
                }.foregroundStyle(.secondary)
            }
            if compact { runAll }
        }
    }

    @ViewBuilder private var runAll: some View {
        if !group.runnable.isEmpty && group.user != nil {
            Button("Run All (\(group.runnable.count))", systemImage: "play.fill") { run(group.runnable) }
                .buttonStyle(.borderedProminent).disabled(!canRun || browser.userWarning != nil)
                .help("Run all enabled tests for \(group.name), regardless of search")
        }
    }

    private var summary: some View {
        let counts = group.summary(browser.runs)
        return VStack(alignment: .leading, spacing: 7) {
            Text("Latest results in this window").font(.caption).foregroundStyle(.secondary)
            HStack(spacing: compact ? 10 : 18) {
                Label("\(counts.passed) passed", systemImage: "checkmark.circle").foregroundStyle(.green)
                Label("\(counts.failed) failed", systemImage: "xmark.circle").foregroundStyle(.red)
                Label("\(counts.notRun) not run", systemImage: "circle.dashed").foregroundStyle(.secondary)
            }.font(.callout.weight(.medium)).monospacedDigit()
            if counts.active > 0 { Text("\(counts.active) running") }
            if counts.incomplete > 0 { Text("\(counts.incomplete) incomplete") }
            if group.tests.count > group.runnable.count { Text("\(group.tests.count - group.runnable.count) disabled").foregroundStyle(.secondary) }
        }
    }

    @ViewBuilder private var cases: some View {
        let files = Dictionary(grouping: filtered, by: \.file)
        if files.isEmpty { ContentUnavailableView.search(text: query) }
        LazyVStack(alignment: .leading, spacing: 4) {
            ForEach(files.keys.sorted(), id: \.self) { file in
                Text(file).font(.system(.caption, design: .monospaced)).foregroundStyle(.secondary)
                    .lineLimit(1).truncationMode(.middle).help(file).padding(.vertical, 5)
                ForEach(files[file] ?? []) { test in
                    HStack(spacing: 10) {
                        Button {
                            Task {
                                await browser.read(AssetSelection(path: test.file, test: test), runtime)
                                if browser.selection?.test == test { runtime.shell.resource = .tests }
                            }
                        } label: {
                            Label(test.title, systemImage: test.disabled == true ? "minus.diamond" : "diamond")
                                .multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                        }.buttonStyle(.plain).help("Open test source")
                        if let run = browser.runs.first(where: { $0.caseID == test.id }) {
                            Button(run.state.capitalized) {
                                browser.historyRunID = run.id
                                runtime.shell.resource = .history
                            }.buttonStyle(.link).help("View output in History")
                        } else { Text(test.disabled == true ? "Disabled" : "Not run").foregroundStyle(.secondary).font(.callout) }
                        Button("Run \(test.title)", systemImage: "play.circle.fill") { run([test]) }
                            .buttonStyle(.plain).labelStyle(.iconOnly).font(.title3).help("Run \(test.title)")
                            .disabled(!canRun || test.disabled == true)
                    }.padding(.vertical, 8)
                    Divider()
                }
            }
        }
    }

    private func run(_ tests: [CollectedTest]) {
        Task { await runtime.perform { try await browser.runUserTests(tests, runtime) } }
    }
}
