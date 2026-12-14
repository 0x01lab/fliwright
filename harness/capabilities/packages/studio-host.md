---
package: "@fliwright/studio-host"
path: "packages/fliwright-studio-host"
source_fingerprint: "1878d27f07a1dcfecff6bc5897e50ff482b99c7a4e4b095deb9331f65bfb3724"
generated: true
---

# Studio Host Capabilities

## Responsibility

Serve the Studio desktop coordinator over a local socket and own project-scoped runtime orchestration.

## Boundary

### May Depend On

- None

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
