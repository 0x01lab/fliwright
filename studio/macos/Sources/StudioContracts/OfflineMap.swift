import Foundation

struct OfflineMap: Decodable, MapSource {
    struct Properties: Decodable, Sendable {
        let route: String?
        let state: String?
        let scenario: String?
    }

    let formatVersion: Int
    let snapshot: MapSnapshot
    let viewport: Viewport
    let selection: SelectionIntent
    let properties: [String: Properties]

    static func load(bundle: Bundle = .main) throws -> OfflineMap {
        guard let url = bundle.url(forResource: "offline-map", withExtension: "json")
        else { throw MapError.invalidFixture }
        let sample = try JSONDecoder().decode(Self.self, from: Data(contentsOf: url))
        try sample.snapshot.validate()
        guard sample.formatVersion == 1, sample.viewport.isValid,
              sample.selection.isValid(in: sample.snapshot),
              Set(sample.properties.keys).isSubset(of: sample.snapshot.surfaces.map(\.id))
        else { throw MapError.invalidFixture }
        return sample
    }

    func inspect(_ request: InspectorRequest) async throws -> InspectorDetails {
        try Task.checkCancellation()
        let intent = request.selection
        guard intent.kind != .none, intent.isValid(in: snapshot) else { throw MapError.invalidSelection }
        let nodes = Set(intent.ids)
        let details = intent.kind == .surface ? properties[intent.ids[0]] : nil
        return InspectorDetails(
            request: request, route: details?.route, state: details?.state, scenario: details?.scenario,
            incoming: snapshot.transitions.filter { nodes.contains($0.toId) },
            outgoing: snapshot.transitions.filter { nodes.contains($0.fromId) },
            evidenceRefs: [], testRefs: []
        )
    }
}
