---
package: "@fliwright/studio-host"
path: "packages/fliwright-studio-host"
source_fingerprint: "af3ac1b0f644108f9fdac7dc197bbbefe37d17b1032db14619937def46d5f69e"
generated: true
---

# Studio Host Capabilities

## Responsibility

Serve the Studio desktop coordinator over a local socket and own project-scoped runtime orchestration.

## Boundary

### May Depend On

- `@fliwright/cli`
- `@fliwright/core`

### Must Not Own

- `macOS UI and rendering`
- `device drivers`
- `Flutter instrumentation`
- `Cloud scheduling`

## Owned Capabilities

- `Studio local runtime IPC`

## Package Entrypoints

- `.`

## Public Exports

- `createHost`
- `Hello`
- `protocolVersion`
- `TaskEvent`
- `Welcome`

## Source Anchors

- `packages/fliwright-studio-host/src/index.ts`
- `packages/fliwright-studio-host/src/ipc/protocol.ts`
- `packages/fliwright-studio-host/src/ipc/server.ts`
- `packages/fliwright-studio-host/src/main.ts`
- `packages/fliwright-studio-host/src/projects/resource-actions.ts`
- `packages/fliwright-studio-host/src/projects/resource-agent.ts`
- `packages/fliwright-studio-host/src/projects/resources.ts`
- `packages/fliwright-studio-host/src/projects/runtime.ts`
