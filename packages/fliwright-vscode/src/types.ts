import type * as vscode from 'vscode';
import type { FliwrightFlowDocument, FormAnalyzeResult, RecordingFrame, SelectorQuery, RunError } from '@fliwright/core';
import type { GenerateRecordingAutomationOptions, RecordingResult, RecordingReadinessResult, RecordingCheckpointCandidate, ResolvedSelector } from '@fliwright/core';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS';

export interface ExtensionConfig {
  mockDir: string;
  mockIndex: string;
  autoStartMockController: boolean;
  vmServiceUrl: string | null;
  autoDiscoverVmService: boolean;
  testGlob: string;
  screenshotMode: 'file' | 'base64' | 'off';
  failureContextDir: string;
  formRulesDir: string;
  formRulesFile: string | null;
  formLocale: string;
  formPreviewBeforeFill: boolean;
  formDebug: boolean;
  formOperationTimeoutMs: number;
  codeLensEnabled: boolean;
  scriptGlob: string;
}

export interface MockIndexFile {
  version: 1;
  defaultRule?: string;
  files: string[];
}

export interface MockEndpointFile {
  version: 1;
  name: string;
  description?: string;
  method: HttpMethod;
  endpoint: string;
  baseRule?: MockRuleBase;
  rules: MockRuleOverride[];
}

export interface MockRuleBase {
  status?: number;
  delay?: number;
  headers?: Record<string, string>;
  body?: unknown;
}

export interface MockRule extends MockRuleBase {
  name: string;
  status: number;
}

export interface MockRuleOverride extends MockRuleBase {
  name: string;
  description?: string;
  removeBodyFields?: string[];
}

export interface MockEndpointEntry {
  kind: 'endpoint';
  uri: vscode.Uri;
  endpointFile: Omit<MockEndpointFile, 'rules'> & { rules: MockRule[] };
  indexed: boolean;
  defaultRule?: string;
}

export interface MockRuleEntry {
  kind: 'rule';
  uri: vscode.Uri;
  endpoint: string;
  method: HttpMethod;
  rule: MockRule;
  isDefault: boolean;
  applied?: boolean;
  appliedAt?: number;
}

export interface InvalidFileEntry {
  kind: 'invalid';
  uri: vscode.Uri;
  label: string;
  error: string;
}

export interface MockDiscoveryResult {
  root: vscode.Uri;
  indexUri: vscode.Uri;
  index?: MockIndexFile;
  endpoints: MockEndpointEntry[];
  invalid: InvalidFileEntry[];
}

export interface AppliedMockRule {
  endpoint: string;
  method: HttpMethod;
  ruleName: string;
  filePath: string;
  appliedAt: number;
}

export interface WebSocketMockRuleFile {
  id: string;
  connection: string;
  channel: string;
  suppressRemote?: boolean;
  onSubscribe?: Array<{
    payload: unknown;
    delayMs?: number;
  }>;
}

export interface WebSocketMockPushTemplate {
  name: string;
  connection: string;
  channel: string;
  payload: unknown;
  delayMs?: number;
}

export interface WebSocketMockProfileFile {
  version: 1;
  name: string;
  description?: string;
  rules: WebSocketMockRuleFile[];
  pushes?: WebSocketMockPushTemplate[];
}

export interface WebSocketMockProfileEntry {
  kind: 'websocketProfile';
  uri: vscode.Uri;
  profile: WebSocketMockProfileFile;
}

export interface WebSocketMockRuleEntry {
  kind: 'websocketRule';
  profile: WebSocketMockProfileEntry;
  rule: WebSocketMockRuleFile;
}

export interface WebSocketMockPushEntry {
  kind: 'websocketPush';
  profile: WebSocketMockProfileEntry;
  push: WebSocketMockPushTemplate;
}

export interface WebSocketMockCallEntry {
  kind: 'websocketCall';
  connection: string;
  channel?: string;
  direction: string;
  mockPayload?: unknown;
  payload?: unknown;
}

export interface WebSocketMockDiscoveryResult {
  root: vscode.Uri;
  profiles: WebSocketMockProfileEntry[];
  invalid: InvalidFileEntry[];
}

export interface FormRulesFile {
  version: 1;
  locale?: string;
  formData?: FormDataScenario[];
  rules: FormRule[];
}

export interface FormRule {
  find?: SelectorQuery;
  match?: Record<string, string>;
  type: 'PRESET_SKILL' | 'REGEXP_MOCK' | 'LLM_GENERATE';
  dataKey?: string;
  data?: FormRuleDataEntry[];
  pattern?: string;
  action?: FormRuleAction;
}

export type FormRuleDataEntry =
  | string
  | {
      value?: string | string[];
      fixed?: string | string[];
      regex?: string;
      regexp?: string;
      prompt?: string;
      ai?: string;
      fallback?: string;
      system?: string;
      timeoutMs?: number;
      temperature?: number;
    };

export type FormDataScenarioValue = FormRuleDataEntry;

export interface FormDataScenario {
  name?: string;
  description?: string;
  note?: string;
  values: Record<string, FormDataScenarioValue>;
}

export interface FormRuleAction {
  script: string;
  args?: Record<string, unknown>;
}

export interface FormRulesEntry {
  kind: 'formRulesFile';
  uri: vscode.Uri;
  rulesFile: FormRulesFile;
}

export interface FormRuleEntry {
  kind: 'formRule';
  uri: vscode.Uri;
  rule: FormRule;
  index: number;
}

export interface FormDiscoveryResult {
  root: vscode.Uri;
  files: FormRulesEntry[];
  invalid: InvalidFileEntry[];
}

export interface FormRunSummary {
  action: 'analyze' | 'fill';
  filePath?: string;
  total: number;
  filled?: number;
  skipped?: number;
  errors?: number;
  ranAt: number;
}

export interface FormAnalyzeFieldEntry {
  kind: 'formAnalyzeField';
  field: FormAnalyzeResult['fields'][number];
}

export interface DeviceIdentity { sessionId?: string; deviceId?: string; deviceName?: string; appName?: string; platform?: string }
export type DeviceConnectionState = DeviceIdentity & (
  | { status: 'disconnected' }
  | { status: 'scanning'; label?: string }
  | { status: 'connecting' }
  | { status: 'connected'; connectedAt: number }
  | { status: 'recording'; startedAt: number }
  | { status: 'running'; startedAt: number; label: string }
  | { status: 'error'; message: string });

export interface TestFileEntry {
  kind: 'testFile';
  uri: vscode.Uri;
  label: string;
  lastResult?: TestCaseResult;
}

export interface ScriptFileEntry {
  kind: 'scriptFile';
  uri: vscode.Uri;
  label: string;
  description?: string;
  lastResult?: RunResult;
}

export interface FlowFileEntry {
  kind: 'flowFile';
  uri: vscode.Uri;
  label: string;
  description?: string;
  flow: FliwrightFlowDocument;
}

export interface TestCaseResult {
  name: string;
  filePath?: string;
  status?: 'passed' | 'failed' | 'skipped' | 'running' | 'interrupted';
  passed: boolean;
  duration: number;
  error?: string;
}

export interface RunResult {
  homeReset?: import('@fliwright/cli/run').CliRunResult['homeReset'];
  /** Canonical run identity supplied by an integrated runner. */
  runId?: string;
  status?: TestCaseResult['status'];
  runnerErrors?: RunError[];
  passed: boolean;
  totalTests: number;
  passedTests: number;
  failedTests: number;
  duration: number;
  results: TestCaseResult[];
  stdout?: string;
  stderr?: string;
}

export interface RunEntry {
  kind: 'run';
  id: string;
  label: string;
  filePath?: string;
  result: RunResult;
  ranAt: number;
}

export interface FailureEntry {
  testName: string;
  assertion?: {
    matcher?: string;
    expected?: string;
    actual?: string;
    timeout?: number;
  };
  widgetTree?: unknown;
  source?: {
    file: string;
    line: number;
    snippet?: string;
  };
  healingSuggestion?: {
    originalSelector: string;
    suggestedSelector: string;
    confidence: number;
    scores?: Record<string, number>;
  };
  screenshotPath?: string;
  timestamp: string;
  error?: string;
}

export interface FailureTreeEntry {
  kind: 'failure';
  failure: FailureEntry;
}

export interface RecordingSession {
  status: 'idle' | 'recording' | 'preview';
  startedAt?: number;
  rawEventCount: number;
  operationCount: number;
  frames?: RecordingFrame[];
  generatedCode?: string;
  flow?: FliwrightFlowDocument;
  targetFile?: string;
  testName?: string;
  recordingId?: string;
  recordingDir?: string;
  /** Runtime base for the frame references, separate from the portable manifest. */
  artifactDirectory?: string;
  flowFile?: string;
  recording?: RecordingResult;
  recordedSelectors?: Array<[number, ResolvedSelector]>;
  generationOptions?: GenerateRecordingAutomationOptions;
  readiness?: RecordingReadinessResult;
  checkpoints?: RecordingCheckpointCandidate[];
}

export interface StateProviderEntry {
  kind: 'stateProvider';
  key: string;
  value?: unknown;
  type?: string;
  valueType?: string;
  readable?: boolean;
  overridable?: boolean;
  watching?: boolean;
  error?: string;
}

export type DeviceTreeNode =
  | { kind: 'deviceStatus'; state: DeviceConnectionState }
  | { kind: 'deviceCapability'; label: string; description: string; available: boolean }
  | { kind: 'empty'; label: string; description?: string; command?: vscode.Command };

export type MockTreeNode =
  | { kind: 'mockRoot'; label: string; description?: string }
  | MockEndpointEntry
  | MockRuleEntry
  | { kind: 'runtimeRule'; activeRule: AppliedMockRule }
  | InvalidFileEntry
  | { kind: 'empty'; label: string; description?: string; command?: vscode.Command };

export type WebSocketMockTreeNode =
  | WebSocketMockProfileEntry
  | WebSocketMockRuleEntry
  | WebSocketMockPushEntry
  | WebSocketMockCallEntry
  | InvalidFileEntry
  | { kind: 'websocketCallsRoot'; label: string }
  | { kind: 'empty'; label: string; description?: string; command?: vscode.Command };

export type FormTreeNode =
  | { kind: 'formRoot'; label: string; description?: string }
  | FormRulesEntry
  | FormRuleEntry
  | FormAnalyzeFieldEntry
  | InvalidFileEntry
  | { kind: 'empty'; label: string; description?: string; command?: vscode.Command };

export interface TestStepEntry {
  kind: 'step';
  label: string;
  status: string;
  stepIndex: number;
  fileUri: vscode.Uri;
}

export type TestTreeNode =
  | TestFileEntry
  | TestStepEntry
  | { kind: 'empty'; label: string; description?: string; command?: vscode.Command };

export type ScriptTreeNode =
  | ScriptFileEntry
  | { kind: 'empty'; label: string; description?: string; command?: vscode.Command };

export type FlowTreeNode =
  | FlowFileEntry
  | { kind: 'empty'; label: string; description?: string; command?: vscode.Command };

export type RunTreeNode =
  | RunEntry
  | TestCaseResult
  | FailureTreeEntry
  | { kind: 'empty'; label: string; description?: string; command?: vscode.Command };

export type StateTreeNode =
  | StateProviderEntry
  | { kind: 'stateRoot'; label: string; description?: string }
  | { kind: 'empty'; label: string; description?: string; command?: vscode.Command };
