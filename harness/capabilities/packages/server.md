---
package: "@fliwright/server"
path: "packages/fliwright-server"
source_fingerprint: "8d312693662d043fbc479b452d178b70c46e00b0a56d284ff27a9baafc240942"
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
