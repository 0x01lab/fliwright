# Whitebox access belongs to the task and its evidence partition

- Status: accepted
- Date: 2026-12-14
- Scope: Core discovery, Dart source analysis and CLI Robot sessions
- Evidence: `packages/fliwright-cli/tests/whitebox.test.ts`, `packages/fliwright-bridge/test/fixtures/asset_branches.dart.fixture`
- Changed-Files: `packages/fliwright-core/package.json`, `packages/fliwright-core/pubspec.yaml`, `packages/fliwright-core/tool/source_index.dart`, `packages/fliwright-core/src/AppMapGit.ts`, `packages/fliwright-core/src/AppMapReview.ts`, `packages/fliwright-core/src/AppMapRuntime.ts`, `packages/fliwright-core/src/AppMapTrace.ts`, `packages/fliwright-core/src/DiscoverInteractions.ts`, `packages/fliwright-core/src/DiscoveryContracts.ts`, `packages/fliwright-core/src/DiscoveryStore.ts`, `packages/fliwright-core/src/RobotEvidence.ts`, `packages/fliwright-core/src/RobotExplorer.ts`, `packages/fliwright-core/src/RobotQueue.ts`, `packages/fliwright-core/src/SourceAnalysis.ts`, `packages/fliwright-core/src/SourceImpact.ts`, `packages/fliwright-core/src/index.ts`, `packages/fliwright-cli/src/commands/app-discover.ts`, `packages/fliwright-cli/src/commands/discovery-access.ts`, `packages/fliwright-cli/src/registry/explore.ts`, `packages/fliwright-cli/src/registry/finite.ts`, `packages/fliwright-cli/src/registry/map.ts`, `packages/fliwright-cli/src/session/RobotHost.ts`, `packages/fliwright-cli/src/session/RobotSession.ts`
- Supersedes: none

## Decision

Require explicit whitebox access and project trust before source reads. Keep the
Dart Analyzer dependency in Core's standalone parser and compile it outside the
app from its own manifest. A session may serve both modes. Scope task lookup,
observations, local overlays and Trace import by mode, including after reconnect.

A callback declaration may represent many list instances. Bind branch identity
to the observed action. Preserve ambiguous and blocked evidence. Only record a
navigation match when the build snapshot agrees and the observed destination
identifies a single candidate. Git dependencies produce review suggestions.
