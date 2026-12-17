---
package: "fliwright_source_analysis"
path: "packages/fliwright-core"
source_fingerprint: "f2dc25751ac328d694647cd446ef6ef8f00d201aeb6af3d88fdd3f2d3c5e1343"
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
