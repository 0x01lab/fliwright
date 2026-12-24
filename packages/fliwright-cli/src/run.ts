import { protocolVersion, serverRevision } from '@fliwright/protocol';
import { cliVersion } from './version.js';

export const serverBuild = { version: cliVersion, revision: serverRevision, protocol: protocolVersion };

export {
  parseVitestOutput,
  runCommand,
  runVitest,
  finalizeRunArtifacts,
  RunFinalizationError,
  type RunOptions,
  type RunDeps,
} from './commands/run.js';
export { runWithManagedApp, type ManagedRunDeps, type ManagedRunOptions, type RetainedRunApp } from './RunWithManagedApp.js';
export { prepareNativeRun, type ManagedNativeRun, type ManagedNativeGrant, type ManagedNativeLaunch } from './ManagedNativeRun.js';
export { ManagedNativeTelemetry, type ManagedNativePhase, type ManagedNativePhaseEvent, type ManagedNativePhaseObserver } from './ManagedNativeTelemetry.js';
export { startManagedAppControl } from './ManagedAppRun.js';
export { withFlutterAndroidApk, type FlutterAndroidBuildOptions, type FlutterAndroidApk } from './FlutterAndroidBuild.js';
export type { DeviceMetadata } from './DeviceMetadata.js';

export type {
  CliFailureEntry,
  CliRunArtifacts,
  CliRunResult,
  CliTestResult,
} from './reporter.js';

export { verifyRecordingReplay, type RecordingReplayOptions, type RecordingReplayResult } from './RecordingReplay.js';

export { artifactsExportCommand, artifactsShowCommand, type ArtifactOptions } from './commands/artifacts.js';
export { artifactsReportCommand } from './commands/artifact-report.js';
export { releaseMetadataSchema, releaseReviewSchema, type ReleaseMetadata, type ReleaseReview } from './ReleaseReview.js';
export { createVitestProgressReporter, type TestProgress } from './VitestProgress.js';

export { collectCatalog, collectTestCases, type CollectedCatalogFile, collectedCases, catalogCaseId, type CatalogCase, type CatalogSelection } from './catalog.js';

export { collectRunSelection, selectRunDevice } from './RunPlatform.js';

export { sharedJob } from './session/shared/job-client.js';
export { parseVitestJson } from './session/VitestRunner.js';
export { SharedRecording } from './session/shared/capture.js';
export { sharedOperation, sharedProfile } from './session/shared/operations.js';
