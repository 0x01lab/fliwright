import SwiftUI

struct ReviewChange: Decodable, Identifiable, Sendable {
    struct Entity: Decodable, Identifiable {
        let kind, id: String
        let name, action, targetId, surfaceId, toSurfaceId, layout, lifecycle: String?
        let retired: Bool?
        struct Variant: Decodable { let revision: String }
        let variants: [Variant]?
        let thumbnailRef: String?
        let capture: MapCapture?
        let navigation: MapNavigation?

        var label: String { [kind.capitalized, name ?? action ?? toSurfaceId ?? id].joined(separator: " · ") }
    }
    let id: String
    let before: Entity?
    let after: Entity
    let evidenceIds, dependsOn: [String]
    var retirement: Bool { after.retired == true && before?.retired != true }
}

struct ReviewPreview: Decodable {
    struct File: Decodable { let path: String; let before, after: String? }
    let previewId: String
    let changes: [ReviewChange]
    let files: [File]
}

struct SurfaceHistory: Decodable {
    struct Entry: Decodable {
        struct Change: Decodable { let key: String; let changes: [String] }
        let commit: String
        let changes: [Change]?
        let reason: String?
    }
    let history: [Entry]?
    let reason: String?
}

struct ReviewSnapshot: Decodable {
    struct Version: Decodable, Equatable {
        let kind: String
        let ref, commit: String?
        var title: String {
            if kind == "local" { return "Local · No Git" }
            return [ref?.replacingOccurrences(of: "refs/heads/", with: "") ?? "Detached",
                    commit.map { String($0.prefix(8)) } ?? "Unborn"].joined(separator: " · ")
        }
    }
    let version: Version
    let mode: String
    let localRevision, testRevision, sourceRevision, reviewDirectory: String?
    let contextKey, projectRevision, workingRevision, overlayRevision: String
    let surfaces, transitions: [ReviewChange.Entity]
    let pending: [ReviewChange]
    let missingEvidence: [String]

    func matches(_ other: Self) -> Bool {
        contextKey == other.contextKey && version == other.version && projectRevision == other.projectRevision &&
        workingRevision == other.workingRevision && overlayRevision == other.overlayRevision
    }

    func matchesCanvas(_ other: Self) -> Bool {
        matches(other) && localRevision == other.localRevision && surfaces.map(\.capture) == other.surfaces.map(\.capture) && surfaces.map(\.thumbnailRef) == other.surfaces.map(\.thumbnailRef)
    }

    // Node realpath returns /private/var while Foundation canonicalizes it to /var.
    // Only translate this system alias. CanvasAssets still rejects links below it.
    private func imagePath(_ reference: String?) -> String? {
        guard let reference, reference.hasPrefix("/private/var/") else { return reference }
        return String(reference.dropFirst("/private".count))
    }

    func source(projectId: String, revision: Int) throws -> ProjectMap {
        let snapshot = MapSnapshot(projectId: projectId, revision: revision,
            surfaces: surfaces.map { MapSurface(id: $0.id, title: $0.name ?? $0.id, thumbnailRef: imagePath($0.thumbnailRef), capture: $0.capture, stale: ["stale", "missing"].contains($0.lifecycle ?? ""), navigation: $0.navigation) },
            transitions: transitions.compactMap { edge in
                guard let from = edge.surfaceId, let to = edge.toSurfaceId, edge.retired != true else { return nil }
                return MapTransition(id: edge.id, fromId: from, toId: to)
            })
        try snapshot.validate()
        return ProjectMap(snapshot: snapshot, changes: pending)
    }
}

struct ProjectMap: MapSource {
    let snapshot: MapSnapshot
    let changes: [ReviewChange]
    var notebook: ExplorationNotebook? = nil

    func inspect(_ request: InspectorRequest) async throws -> InspectorDetails {
        let selection = request.selection
        guard selection.isValid(in: snapshot) else { throw MapError.invalidSelection }
        let ids = Set(selection.ids)
        let relevant = changes.filter { ids.contains($0.after.id) || ids.contains($0.after.surfaceId ?? "") }
        let page = notebook?.nodes.first { ids.contains($0.id) }
        let visits = page?.visits ?? notebook?.edges.filter { ids.contains($0.id) }
            .flatMap { $0.evidence.flatMap { [$0.from, $0.to] } } ?? []
        return InspectorDetails(request: request, route: page?.id, state: nil, scenario: notebook?.scenario,
            incoming: snapshot.transitions.filter { ids.contains($0.toId) },
            outgoing: snapshot.transitions.filter { ids.contains($0.fromId) },
            evidenceRefs: Set(relevant.flatMap(\.evidenceIds) + visits).sorted(), testRefs: [])
    }
}

struct MapReview: View {
    @Bindable var runtime: ProjectRuntime
    @State private var discarding = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Changes").font(.title2.bold())
                Text("\(runtime.selection.count) selected").foregroundStyle(.secondary)
                Spacer()
                if runtime.preview != nil {
                    Button("Apply preview") { Task { await runtime.perform { try await runtime.approve() } } }
                        .studioGlass(prominent: true)
                } else {
                    Button("Discard…") { discarding = true }
                    Button("Preview changes") { Task { await runtime.perform { try await runtime.compare() } } }
                        .studioGlass(prominent: true)
                }
            }
            .disabled(!runtime.trusted || runtime.selection.isEmpty || runtime.busy || !runtime.online)
            if let map = runtime.map {
                if !map.missingEvidence.isEmpty {
                    Label("\(map.missingEvidence.count) missing evidence files", systemImage: "exclamationmark.triangle")
                }
                if map.pending.contains(where: { $0.retirement && runtime.selection.contains($0.id) }) {
                    Toggle("I reviewed this retirement separately", isOn: $runtime.confirmRetirement)
                }
                if map.pending.isEmpty {
                    ContentUnavailableView("No pending changes", systemImage: "checkmark.circle",
                                           description: Text("Codex notebooks appear in App Map. This view lists project change proposals."))
                } else {
                    HSplitView {
                        List(map.pending) { change in row(change, map) }
                            .listStyle(.inset).frame(minWidth: 280)
                        if let preview = runtime.preview {
                            diff(preview).frame(minWidth: 280)
                        }
                    }
                }
            }
        }
        .padding(20)
        .confirmationDialog("Discard selected local proposals?", isPresented: $discarding) {
            Button("Discard \(runtime.selection.count) changes", role: .destructive) {
                Task { await runtime.perform { try await runtime.discard() } }
            }
        } message: { Text("Project files and evidence will be retained.") }
    }

    private func row(_ change: ReviewChange, _ map: ReviewSnapshot) -> some View {
        let required = Set(change.dependsOn).intersection(map.pending.map(\.id)).subtracting(runtime.selection)
        return HStack(alignment: .top) {
            Toggle("Select \(change.after.label)", isOn: Binding(get: { runtime.selection.contains(change.id) },
                set: { on in
                    if on { runtime.selection.insert(change.id) } else { runtime.selection.remove(change.id) }
                })).labelsHidden()
            VStack(alignment: .leading, spacing: 4) {
                Text(change.after.label).font(.headline)
                Text([change.retirement ? "Retire" : change.before == nil ? "Add" : "Update",
                      change.after.surfaceId, change.after.id].compactMap { $0 }.joined(separator: " · "))
                    .font(.callout).foregroundStyle(.secondary)
                if !required.isEmpty {
                    Button("Include \(required.count) required changes") { runtime.selection.formUnion(required) }
                        .studioGlass()
                }
                DisclosureGroup("Evidence (\(change.evidenceIds.count))") {
                    Text(change.evidenceIds.joined(separator: "\n")).font(.caption.monospaced())
                }
            }.textSelection(.enabled)
        }.padding(.vertical, 6).disabled(runtime.busy)
    }

    private func diff(_ preview: ReviewPreview) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text("Review \(preview.files.count) project files").font(.headline)
                ForEach(preview.changes) { change in
                    Text("\(change.retirement ? "Retire" : change.before == nil ? "Add" : "Update") \(change.after.label)")
                    if let before = change.before {
                        Text("\(before.name ?? before.id) → \(change.after.name ?? change.after.id)")
                    }
                }
                Text("Preview ID  \(preview.previewId)").font(.caption).foregroundStyle(.secondary)
                ForEach(preview.files, id: \.path) { file in
                    Divider()
                    Text(file.path).font(.headline)
                    Text("Before").foregroundStyle(.secondary)
                    Text(file.before ?? "New file").font(.caption.monospaced())
                    Text("After").foregroundStyle(.secondary)
                    Text(file.after ?? "Removed").font(.caption.monospaced())
                }
            }.frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled).padding()
        }
    }
}

struct HistoryPanel: View {
    @Bindable var runtime: ProjectRuntime
    @State private var surface = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Page history").font(.title2.bold())
            Text("Read-only Git history · Your working tree stays on its current branch.").foregroundStyle(.secondary)
            HStack {
                TextField("Surface ID", text: $surface)
                Menu("Pages") {
                    ForEach(runtime.shell.snapshot.surfaces) { page in Button(page.title) { surface = page.id } }
                }.fixedSize()
                Button("Show history") {
                    Task { await runtime.perform { try await runtime.loadHistory(surface) } }
                }.disabled(surface.isEmpty || !runtime.online || runtime.busy)
            }.disabled(runtime.busy)
            if let result = runtime.history {
                if let reason = result.reason { Text("History unavailable · \(reason)") }
                else if result.history?.isEmpty == true { Text("No recorded commits for this page.") }
                List(result.history ?? [], id: \.commit) { item in
                    VStack(alignment: .leading, spacing: 6) {
                        Text(item.commit).font(.body.monospaced())
                        if let reason = item.reason { Text(reason) }
                        ForEach(item.changes ?? [], id: \.key) { change in
                            Text("\(change.changes.joined(separator: ", ")) · \(change.key)").foregroundStyle(.secondary)
                        }
                    }.textSelection(.enabled).padding(.vertical, 4)
                }
            }
            Spacer()
        }
        .padding(20)
        .onAppear { surface = runtime.shell.selectedPage?.id ?? runtime.shell.snapshot.surfaces.first?.id ?? "" }
        .onChange(of: surface) { runtime.history = nil }
    }
}
