---
package: "@fliwright/studio-host"
path: "packages/fliwright-studio-host"
source_fingerprint: "a9eab818af96982f80b0d3183c28b63bc433cafda631a9348221ec5218abcd15"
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
