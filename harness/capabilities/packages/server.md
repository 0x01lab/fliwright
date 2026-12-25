---
package: "@fliwright/server"
path: "packages/fliwright-server"
source_fingerprint: "8a8f92c25fa4b5ca6d4530353d3c6107e0524718ccdff2cc96fa5308693f8519"
generated: true
---

# Server Capabilities

## Responsibility

Coordinate project access, simulator power, Flutter app lifecycle, logs and subscriptions.

## Boundary

### May Depend On

- `@fliwright/protocol`
- `@fliwright/core`
- `@fliwright/tdd`

### Must Not Own

- `CLI rendering`
- `editor UI`

## Owned Capabilities

- `local RPC server`
- `Flutter app lifecycle and launch logs`

## Package Entrypoints

- `.`

## Public Exports

- `alive`
- `editorTestLaunch`
- `Project };
export type { DeviceActivity`
- `Runtime`

## Source Anchors

- `packages/fliwright-server/src/app-lifecycle.ts`
- `packages/fliwright-server/src/index.ts`
- `packages/fliwright-server/src/launch-configurations.ts`
- `packages/fliwright-server/src/launch-log.ts`
- `packages/fliwright-server/src/launch.ts`
- `packages/fliwright-server/src/log-colors.ts`
- `packages/fliwright-server/src/projects.ts`
- `packages/fliwright-server/src/simulator-power.ts`
- `packages/fliwright-server/src/simulator-removal.ts`
- `packages/fliwright-server/src/simulators.ts`
