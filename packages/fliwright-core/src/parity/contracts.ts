export type TargetRole = 'reference' | 'candidate';
export type ParityStatus = 'PASS' | 'INCONCLUSIVE' | 'MISMATCH' | 'CANCELLED' | 'ERROR';
export type ParityValue = string | number | boolean | null;
export type ParityJson = ParityValue | readonly ParityJson[] | { readonly [key: string]: ParityJson };

export interface ParityCallContext {
  attemptId: string;
  role: TargetRole;
  stepId?: string;
  deadlineMs: number;
  signal: AbortSignal;
}

export interface ParityOpenContext extends ParityCallContext {
  /** Register a synchronous snapshot so opening evidence survives the runner's deadline. */
  setDiagnosticsReader?(read: () => ParityOpenDiagnostics): void;
}

export interface ParityOpenDiagnostics {
  stage: 'browser-launch' | 'browser-connect' | 'browser-context' | 'navigation';
  elapsedMs: number;
  waitUntil?: 'DOMContentLoaded';
  documentStatus?: number;
  requests?: readonly ParityRequestDiagnostic[];
}

export interface ParityRequestDiagnostic {
  url: string;
  resourceType: string;
  elapsedMs: number;
  status: 'pending' | 'failed' | 'http-error';
  httpStatus?: number;
  error?: string;
}

export interface ParityObservation {
  raw: ParityValue;
  source: string;
  locator?: string;
  observedAt: number;
}

export interface InputEvidence {
  source: string;
  revision: string;
  /** False when reads on either side of the observation did not agree. */
  stable?: boolean;
  values: Readonly<Record<string, ParityValue>>;
}

export interface ParityReadiness {
  ready: boolean;
  source: string;
  evidence?: Readonly<Record<string, ParityValue>>;
}

export interface ParityReadinessResult {
  role: TargetRole;
  phase: 'initial' | 'before-step' | 'after-checkpoint';
  stepId?: string;
  status: 'READY' | 'NOT_READY' | 'ERROR' | 'CANCELLED';
  attempts: number;
  startedAt: number;
  finishedAt: number;
  observation?: ParityReadiness;
}

export interface TargetSession {
  build: string;
  runtime?: string;
  bridgeProtocolVersion?: number;
  capabilities: ReadonlySet<string>;
  /** Navigate or prepare the target before the runner checks business readiness. */
  prepare?(context: ParityCallContext): Promise<void>;
  /** Read the current state without changing it. The runner polls until ready. */
  readReadiness(context: ParityCallContext): Promise<ParityReadiness>;
  perform(id: string, args: ParityJson, context: ParityCallContext): Promise<void>;
  observe(id: string, context: ParityCallContext): Promise<ParityObservation>;
  screenshot?(context: ParityCallContext): Promise<Uint8Array>;
  close(context: ParityCallContext): Promise<void>;
}

export interface ParityTargetContract {
  readonly actions: Readonly<Record<string, (args: ParityJson) => boolean>>;
  readonly observations: ReadonlySet<string>;
}

export interface TargetAdapter extends ParityTargetContract {
  readonly contractVersion: 1;
  readonly kind: string;
  open(context: ParityOpenContext): Promise<TargetSession>;
}

export interface ParityFixture {
  readonly id: string;
  readonly version: string;
  readonly flutterScenario: string;
  readInput(session: TargetSession, checkpointId: string, context: ParityCallContext): Promise<InputEvidence>;
}

export type ParityRule =
  | { kind: 'exact' }
  | { kind: 'decimal'; tolerance?: string }
  | { kind: 'enumMap'; values: Record<TargetRole, Readonly<Record<string, string>>> };

export interface ParityField {
  id: string;
  observation: string;
  dependsOn: readonly string[];
  rule: ParityRule;
  /** Expected normalized value, evaluated independently when this role's inputs qualify. */
  expected?: ParityValue;
  expectedInputs?: Readonly<Record<string, ParityValue>>;
}

export type ParityStep =
  | { kind: 'action'; id: string; action: string; args: ParityJson; target?: TargetRole; timeoutMs?: number }
  | { kind: 'wait'; id: string; target: TargetRole; timeoutMs?: number }
  | { kind: 'checkpoint'; id: string; fields: readonly ParityField[]; screenshot?: boolean; timeoutMs?: number };

export interface ParityCase {
  id: string;
  version: string;
  execution?: 'mirrored' | 'ordered';
  steps: readonly ParityStep[];
  openTimeoutMs?: number;
  readinessTimeoutMs?: number;
  cleanupTimeoutMs?: number;
}

export interface ParityIssue {
  phase: 'prepare' | 'open' | 'readiness' | 'action' | 'checkpoint' | 'cleanup';
  stepId?: string;
  message: string;
  status: 'ERROR' | 'CANCELLED';
  openDiagnostics?: ParityOpenDiagnostics;
}

export interface ParityFieldResult {
  fieldId: string;
  dependsOn: readonly string[];
  expected?: ParityValue;
  status: ParityStatus;
  code?: string;
  comparison: ParityStatus;
  observations: Partial<Record<TargetRole, ParityObservation>>;
  normalized: Partial<Record<TargetRole, ParityValue>>;
  assertions: Partial<Record<TargetRole, ParityStatus>>;
  errors?: Partial<Record<TargetRole, string>>;
}

export interface ParityReport {
  schemaVersion: 1;
  runId?: string;
  testId?: string;
  attemptId: string;
  caseId: string;
  caseVersion: string;
  execution?: 'ordered';
  status: ParityStatus;
  fixture: { id: string; version: string; flutterScenario: string };
  targets: Partial<Record<TargetRole, { kind: string; build?: string; runtime?: string; bridgeProtocolVersion?: number; issue?: ParityIssue }>>;
  readiness: ParityReadinessResult[];
  checkpoints: Array<{
    checkpointId: string;
    inputs: Partial<Record<TargetRole, InputEvidence>>;
    fields: ParityFieldResult[];
  }>;
  firstDifference?: { checkpointId: string; fieldId: string };
  artifacts: Array<{ role: TargetRole; checkpointId: string; path: string }>;
  cleanup: Partial<Record<TargetRole, { status: 'PASS' | 'ERROR'; message?: string }>>;
}
