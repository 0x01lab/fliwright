// packages/fliwright-vscode/src/webview/viewer/types.ts
import type { TimelineData, FliwrightLogEvent, TraceData, ParityReport } from '@fliwright/core';

export interface LiveRunState {
  phase: 'starting' | 'running' | 'finishing' | 'stopping';
  lastProgressAt?: number;
  recordingOff: boolean;
}

export type ViewerCaseStatus = TimelineData['status'] | 'queued';

export interface ViewerCase {
  id: string;
  name: string;
  file: string;
  titlePath: string[];
  status: ViewerCaseStatus;
  durationMs?: number;
  error?: string;
  lastProgressAt?: number;
  attempts: { id: string; status: TimelineData['status'] }[];
}

export interface RunCases {
  name: string;
  status: TimelineData['status'];
  stopping: boolean;
  reportAvailable?: boolean;
  showList: boolean;
  following: boolean;
  selectedTestId?: string;
  selectedAttemptId?: string;
  tests: ViewerCase[];
}

/**
 * Serializable mirror of {@link RunViewerService.LoadedRun}, plus the two
 * webview-URI base strings the host pre-resolves. `vscode.Uri` is not
 * JSON-serializable across the postMessage boundary, so the host converts the
 * run directory into string bases before posting:
 *   - `screenshotBaseUrl` -> `<img src="${screenshotBaseUrl}/${artifact.path}">`
 *     for node artifacts (paths are relative to the run dir).
 *   - `traceBaseUrl` -> `<img src="${traceBaseUrl}/${step.screenshotFile}">`
 *     for trace action steps (screenshots live under `<runDir>/trace`).
 *
 * Large log streams are capped in the host; `logsTruncated`/`logsTotal` let the
 * UI show how much was dropped.
 */
export interface SerializableRun {
  timeline: TimelineData;
  viewId?: string;
  live?: LiveRunState;
  cases?: RunCases;
  executionMessage?: string;
  logs: FliwrightLogEvent[];
  trace?: TraceData;
  parity?: ParityReport;
  runId: string;
  screenshotBaseUrl: string;
  traceBaseUrl: string;
  hasIosSimulatorLog?: boolean;
  logsTruncated?: boolean;
  logsTotal?: number;
}

/** Extension -> webview. */
export type ViewerInbound =
  | { type: 'activity'; label?: string }
  | { type: 'run'; run: SerializableRun }
  | { type: 'reportState'; generating: boolean }
  | { type: 'snapshot'; path: string; evidenceId: string; data: unknown | null };

/** Webview -> extension. */
export type ViewerOutbound =
  | { type: 'ready' }
  | { type: 'stopRun'; runId: string }
  | { type: 'selectTest'; viewId: string; testId: string; attemptId?: string }
  | { type: 'followRun'; viewId: string }
  | { type: 'generateReport' }
  | { type: 'openIosSimulatorLog' }
  | { type: 'openSource'; file: string; line: number; column?: number }
  | { type: 'copy'; text: string }
  | { type: 'requestSnapshot'; path: string; evidenceId: string };

/** Persisted viewer layout/selection state (vscode.getState/setState). */
export interface ViewerState {
  runId?: string;
  screenshotIndex?: number;
  followLive?: boolean;
  screenshotMode?: ScreenshotMode;
  zoom?: number;
  speed?: number;
  selectedKey: string | null;
  listMode: 'timeline' | 'actions';
  activeTab: 'details' | 'error' | 'logs' | 'widgetTree';
  filter: string;
}

export type ViewerMode = 'trace' | 'parity';

export type ScreenshotMode = 'failed' | 'all' | 'none';
