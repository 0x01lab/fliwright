---
package: "fliwright_source_analysis"
path: "packages/fliwright-core"
source_fingerprint: "a8b4bdbb5f2518070be6f6a863de24c38474e5e33eda8036e42175e2248d1b20"
generated: true
---

# Source Analysis Capabilities

## Responsibility

Parse project source snapshots for discovery candidates and dependency evidence in a standalone tool.

## Boundary

### May Depend On

- None

### Must Not Own

- `Flutter app instrumentation`
- `device input`
- `task authorization`

## Owned Capabilities

- `whitebox Dart source analysis`

## Source Anchors

- `packages/fliwright-core/tool/source_index.dart`
- `packages/fliwright-core/tool/source_routes.dart`
