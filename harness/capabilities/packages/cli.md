---
package: "@fliwright/cli"
path: "packages/fliwright-cli"
source_fingerprint: "da0e3ca766be72574e4105d112540e34655a24debf67c0d4ca52c0198eb79ee1"
generated: true
---

# Cli Capabilities

## Responsibility

Expose developer, coding-agent and CI command workflows, explicit local connection sessions and reusable capabilities backed by core and TDD.

## Boundary

### May Depend On

- `@fliwright/core`
- `@fliwright/tdd`
- `@fliwright/vitest`
- `@fliwright/target-playwright`
- `@fliwright/devices`
- `@fliwright/native`
- `@fliwright/protocol`
- `@fliwright/client`
- `@fliwright/server`
- `@fliwright/plugin-riverpod`

### Must Not Own

- `automation primitives`
- `agent protocol semantics`
- `editor UX`
- `Flutter instrumentation`

## Owned Capabilities

- `command-line workflows`
- `interaction capabilities`

## Package Entrypoints

- `.`
- `./artifacts`
- `./capabilities/form`
- `./capabilities/interaction`
- `./capabilities/robot`
- `./report-sheet`
- `./report-sheet.css`
- `./run`

## Binary Entrypoints

- `fliwright`

## Public Exports

- `controlRobot`
- `createProgram`
- `createRegistry`
- `createVitestProgressReporter`
- `FlutterAndroidApk`
- `FlutterAndroidBuildOptions`
- `GoHomeContext`
- `ManagedNativeGrant`
- `ManagedNativeLaunch`
- `ManagedNativeRun`
- `prepareNativeRun`
- `resolveLoadedProjectConfig`
- `RobotSnapshot`
- `startRobot`
- `TestProgress`
- `withFlutterAndroidApk`

## CLI Commands

- `app-discover`
- `app-inspect`
- `app`
- `artifact-query`
- `artifact-report`
- `artifacts`
- `check-agent`
- `codex-delegation`
- `discovery-access`
- `doctor`
- `exploration-agent`
- `exploration-delegate`
- `exploration-path`
- `exploration-plan`
- `flow-runtime`
- `flow`
- `generate-test`
- `init`
- `mock-management`
- `mock`
- `navigation-png`
- `path-test`
- `record`
- `run`
- `scenario`
- `service-runtime`
- `services`
- `tdd`

## CLI Capabilities

- `form`
- `interaction`
- `robot`
- `session`

## Source Anchors

- `packages/fliwright-cli/src/ArtifactReferences.ts`
- `packages/fliwright-cli/src/CommandRegistry.ts`
- `packages/fliwright-cli/src/DeviceMetadata.ts`
- `packages/fliwright-cli/src/FlutterAndroidBuild.ts`
- `packages/fliwright-cli/src/FlutterBuildProcess.ts`
- `packages/fliwright-cli/src/HtmlReport.ts`
- `packages/fliwright-cli/src/HtmlReportAssets.ts`
- `packages/fliwright-cli/src/InitAgent.ts`
- `packages/fliwright-cli/src/InspectionOutput.ts`
- `packages/fliwright-cli/src/InstalledAndroidRun.ts`
- `packages/fliwright-cli/src/ManagedAppRun.ts`
- `packages/fliwright-cli/src/ManagedNativeRun.ts`
- `packages/fliwright-cli/src/ManagedNativeTelemetry.ts`
- `packages/fliwright-cli/src/RecordingReplay.ts`
- `packages/fliwright-cli/src/ReleaseReview.ts`
- `packages/fliwright-cli/src/ReportProjectIcon.ts`
- `packages/fliwright-cli/src/ReportSheet.ts`
- `packages/fliwright-cli/src/ReportSheetStyles.ts`
- `packages/fliwright-cli/src/ReportStep.ts`
- `packages/fliwright-cli/src/RunPlatform.ts`
- `packages/fliwright-cli/src/RunWithManagedApp.ts`
- `packages/fliwright-cli/src/VitestProgress.ts`
- `packages/fliwright-cli/src/artifacts.ts`
- `packages/fliwright-cli/src/capabilities/form.ts`
- `packages/fliwright-cli/src/capabilities/interaction.ts`
- `packages/fliwright-cli/src/capabilities/robot.ts`
- `packages/fliwright-cli/src/capabilities/session.ts`
- `packages/fliwright-cli/src/catalog.ts`
- `packages/fliwright-cli/src/commands/app-discover.ts`
- `packages/fliwright-cli/src/commands/app-inspect.ts`
- `packages/fliwright-cli/src/commands/app.ts`
- `packages/fliwright-cli/src/commands/artifact-query.ts`
- `packages/fliwright-cli/src/commands/artifact-report.ts`
- `packages/fliwright-cli/src/commands/artifacts.ts`
- `packages/fliwright-cli/src/commands/check-agent.ts`
- `packages/fliwright-cli/src/commands/codex-delegation.ts`
- `packages/fliwright-cli/src/commands/discovery-access.ts`
- `packages/fliwright-cli/src/commands/doctor.ts`
- `packages/fliwright-cli/src/commands/exploration-agent.ts`
- `packages/fliwright-cli/src/commands/exploration-delegate.ts`
- `packages/fliwright-cli/src/commands/exploration-path.ts`
- `packages/fliwright-cli/src/commands/exploration-plan.ts`
- `packages/fliwright-cli/src/commands/flow-runtime.ts`
- `packages/fliwright-cli/src/commands/flow.ts`
- `packages/fliwright-cli/src/commands/generate-test.ts`
- `packages/fliwright-cli/src/commands/init.ts`
- `packages/fliwright-cli/src/commands/mock-management.ts`
- `packages/fliwright-cli/src/commands/mock.ts`
- `packages/fliwright-cli/src/commands/navigation-png.ts`
- `packages/fliwright-cli/src/commands/path-test.ts`
- `packages/fliwright-cli/src/commands/record.ts`
- `packages/fliwright-cli/src/commands/run.ts`
- `packages/fliwright-cli/src/commands/scenario.ts`
- `packages/fliwright-cli/src/commands/service-runtime.ts`
- `packages/fliwright-cli/src/commands/services.ts`
- `packages/fliwright-cli/src/commands/tdd.ts`
- `packages/fliwright-cli/src/config.ts`
- `packages/fliwright-cli/src/index.ts`
- `packages/fliwright-cli/src/registry/apps.ts`
- `packages/fliwright-cli/src/registry/devices.ts`
- `packages/fliwright-cli/src/registry/explore.ts`
- `packages/fliwright-cli/src/registry/finite.ts`
- `packages/fliwright-cli/src/registry/flow-schemas.ts`
- `packages/fliwright-cli/src/registry/flow.ts`
- `packages/fliwright-cli/src/registry/generation-schema.ts`
- `packages/fliwright-cli/src/registry/map.ts`
- `packages/fliwright-cli/src/registry/native.ts`
- `packages/fliwright-cli/src/registry/notebook.ts`
- `packages/fliwright-cli/src/registry/services.ts`
- `packages/fliwright-cli/src/registry/session.ts`
- `packages/fliwright-cli/src/registry/tdd.ts`
- `packages/fliwright-cli/src/reporter.ts`
- `packages/fliwright-cli/src/run.ts`
- `packages/fliwright-cli/src/session/ConnectionHost.ts`
- `packages/fliwright-cli/src/session/GoHome.ts`
- `packages/fliwright-cli/src/session/ProfileActions.ts`
- `packages/fliwright-cli/src/session/ProjectExecution.ts`
- `packages/fliwright-cli/src/session/RecordingHost.ts`
- `packages/fliwright-cli/src/session/RecordingStore.ts`
- `packages/fliwright-cli/src/session/RobotHost.ts`
- `packages/fliwright-cli/src/session/RobotSession.ts`
- `packages/fliwright-cli/src/session/RunObservation.ts`
- `packages/fliwright-cli/src/session/SimulatorIdentity.ts`
- `packages/fliwright-cli/src/session/TaskControl.ts`
- `packages/fliwright-cli/src/session/VitestRunner.ts`
- `packages/fliwright-cli/src/session/VitestScriptConfig.ts`
- `packages/fliwright-cli/src/session/client.ts`
- `packages/fliwright-cli/src/session/shared/capture.ts`
- `packages/fliwright-cli/src/session/shared/client.ts`
- `packages/fliwright-cli/src/session/shared/domain.ts`
- `packages/fliwright-cli/src/session/shared/job-client.ts`
- `packages/fliwright-cli/src/session/shared/jobs.ts`
- `packages/fliwright-cli/src/session/shared/live-map.ts`
- `packages/fliwright-cli/src/session/shared/operations.ts`
- `packages/fliwright-cli/src/session/shared/proposal.ts`
- `packages/fliwright-cli/src/session/shared/recordings.ts`
- `packages/fliwright-cli/src/session/shared/resources.ts`
- `packages/fliwright-cli/src/session/shared/robot.ts`
- `packages/fliwright-cli/src/session/shared/server.ts`
- `packages/fliwright-cli/src/session/shared/sessions.ts`
- `packages/fliwright-cli/src/session/worker.ts`
- `packages/fliwright-cli/src/version.ts`
- `packages/fliwright-cli/src/vm-discovery.ts`
