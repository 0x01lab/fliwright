---
package: "@fliwright/cloud-worker"
path: "packages/fliwright-cloud-worker"
source_fingerprint: "74771228b4373b453050675b61746f390fa1cc681fc7078ee95266ea858a1a98"
generated: true
---

# Cloud Worker Capabilities

## Responsibility

Own host device discovery and reporting, supervised test execution, cleanup and report upload. Cloud devDependency is only for network integration tests.

## Boundary

### May Depend On

- `@fliwright/cloud-protocol`
- `@fliwright/core`
- `@fliwright/cli`
- `@fliwright/tdd`
- `@fliwright/devices`
- `@fliwright/cloud`

### Must Not Own

- `server persistence`
- `browser UI`
- `central scheduling`

## Owned Capabilities

- `host device reporting`
- `test execution worker`
- `worker CLI`

## Package Entrypoints

- `.`

## Binary Entrypoints

- `fliwright-worker`

## Public Exports

- `collectCheckoutCatalog`
- `createWorker`
- `defaultSpoolRetention`
- `discoveryConfigSchema`
- `executeCatalogScan`
- `ExecutionResult`
- `executorSettings`
- `hostConfigSchema`
- `installLocalPackages`
- `pairWorker`
- `PlanSimulator`
- `readWorkerLogs`
- `readWorkerTimelineLog`
- `reportWorkerDevices`
- `reportWorkerDiagnostics`
- `retrySpool`
- `runCatalogScanner`
- `runHostWorker`
- `scanEnvironment`
- `scanFailureSummary`
- `scanProcess`
- `secureCatalogCheckout`
- `SimulatorApp`
- `SpanOptions`
- `SpoolRetention`
- `WorkerAgent`
- `WorkerAgentOptions`
- `workerConfigSchema`
- `WorkerDependencies`
- `WorkerDiagnostics`
- `WorkerTimelineChannel`
- `WorkerTimelineRecorder`

## Source Anchors

- `packages/fliwright-cloud-worker/src/ManagedNativeTimeline.ts`
- `packages/fliwright-cloud-worker/src/NativePreparationIpc.ts`
- `packages/fliwright-cloud-worker/src/PlanSimulatorApp.ts`
- `packages/fliwright-cloud-worker/src/WorkerAgent.ts`
- `packages/fliwright-cloud-worker/src/WorkerNativeOwnership.ts`
- `packages/fliwright-cloud-worker/src/WorkerTimelineChannel.ts`
- `packages/fliwright-cloud-worker/src/WorkerTimelineRecorder.ts`
- `packages/fliwright-cloud-worker/src/catalog-scanner.ts`
- `packages/fliwright-cloud-worker/src/catalog-workspace.ts`
- `packages/fliwright-cloud-worker/src/config.ts`
- `packages/fliwright-cloud-worker/src/device-reporting.ts`
- `packages/fliwright-cloud-worker/src/diagnostics.ts`
- `packages/fliwright-cloud-worker/src/executor.ts`
- `packages/fliwright-cloud-worker/src/host.ts`
- `packages/fliwright-cloud-worker/src/index.ts`
- `packages/fliwright-cloud-worker/src/local-packages.ts`
- `packages/fliwright-cloud-worker/src/main.ts`
- `packages/fliwright-cloud-worker/src/native-ownership-ipc.ts`
- `packages/fliwright-cloud-worker/src/pairing.ts`
- `packages/fliwright-cloud-worker/src/processes.ts`
- `packages/fliwright-cloud-worker/src/secure-files.ts`
- `packages/fliwright-cloud-worker/src/spool.ts`
- `packages/fliwright-cloud-worker/src/worker-timeline-ipc.ts`
- `packages/fliwright-cloud-worker/src/worker.ts`
