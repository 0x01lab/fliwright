export type DiscoveryMode = 'blackbox' | 'whitebox';
export type DiscoveryCapability = 'observe' | 'analyze-source' | 'explore';

export interface DiscoveryTaskRequest {
  schemaVersion: 1;
  projectId: string;
  taskId: string;
  runId: string;
  requestKey: string;
  worktreeContext: string;
  scenarioId: string;
  mode: DiscoveryMode;
  capability: DiscoveryCapability;
}

export type DiscoveryTaskState = 'preparing' | 'running' | 'cancelling' | 'completed' | 'failed' | 'cancelled';
export interface DiscoveryTaskSnapshot {
  schemaVersion: 1;
  projectId: string;
  taskId: string;
  runId: string;
  seq: number;
  state: DiscoveryTaskState;
}

export type DiscoveryTaskError =
  | { code: 'request-conflict' | 'permission-denied' | 'invalid-state' }
  | { code: 'capability-unavailable'; capability: DiscoveryCapability };

export type DiscoveryTaskResult =
  | { status: 'accepted'; snapshot: DiscoveryTaskSnapshot }
  | { status: 'error'; error: DiscoveryTaskError };

export class DiscoveryTask {
  private readonly request: DiscoveryTaskRequest;
  private current: DiscoveryTaskSnapshot;

  constructor(request: DiscoveryTaskRequest) {
    this.request = { ...request };
    this.current = {
      schemaVersion: 1, projectId: request.projectId, taskId: request.taskId, runId: request.runId, seq: 0, state: 'preparing',
    };
  }

  snapshot(): DiscoveryTaskSnapshot {
    return { ...this.current };
  }

  retry(request: DiscoveryTaskRequest): DiscoveryTaskResult {
    const fields = Object.keys(this.request) as Array<keyof DiscoveryTaskRequest>;
    if (fields.some(field => this.request[field] !== request[field])) {
      return { status: 'error', error: { code: 'request-conflict' } };
    }
    return { status: 'accepted', snapshot: this.snapshot() };
  }

  start(preflight: { capabilities: readonly DiscoveryCapability[]; authorized: boolean }): DiscoveryTaskResult {
    if (this.current.state !== 'preparing') return { status: 'error', error: { code: 'invalid-state' } };
    const { capability, mode } = this.request;
    if (!preflight.authorized || (mode === 'blackbox' && capability === 'analyze-source')) {
      return { status: 'error', error: { code: 'permission-denied' } };
    }
    if (!preflight.capabilities.includes(capability)) {
      return { status: 'error', error: { code: 'capability-unavailable', capability } };
    }
    return this.advance('running');
  }

  cancel(): DiscoveryTaskResult {
    switch (this.current.state) {
      case 'preparing': return this.advance('cancelled');
      case 'running': return this.advance('cancelling');
      default: return { status: 'accepted', snapshot: this.snapshot() };
    }
  }

  settle(result: 'completed' | 'failed'): DiscoveryTaskResult {
    if (this.current.state === 'cancelling') return this.advance('cancelled');
    if (this.current.state === 'running') return this.advance(result);
    return { status: 'error', error: { code: 'invalid-state' } };
  }

  private advance(state: DiscoveryTaskState): DiscoveryTaskResult {
    this.current = { ...this.current, seq: this.current.seq + 1, state };
    return { status: 'accepted', snapshot: this.snapshot() };
  }
}

export interface DiscoveryArtifactRef {
  kind: 'artifact';
  path: string;
}

export function discoveryArtifactRef(path: string): DiscoveryArtifactRef {
  if (/[\\:\u0000-\u001f]/u.test(path) || path.split('/').some(part => part === '' || part === '.' || part === '..')) {
    throw new Error('Discovery artifact references must use an artifact-relative path.');
  }
  return { kind: 'artifact', path };
}

export interface InteractionTarget {
  id: string;
  surfaceId: string;
  semanticKey?: string;
}

export type DiscoveryActionKind = 'tap' | 'double-tap' | 'long-press' | 'drag' | 'scroll' | 'write' | 'toggle' | 'adjust';
export interface ActionSpec {
  id: string;
  targetId: string;
  kind: DiscoveryActionKind;
}

export interface BranchCandidate {
  id: string;
  actionId: string;
  destinationHint?: string;
  outcome: 'unverified';
  source: 'whitebox' | 'inferred';
}

export interface DiscoveryCatalog {
  targets: readonly InteractionTarget[];
  actions: readonly ActionSpec[];
  candidates: readonly BranchCandidate[];
}

export interface ObservationContext {
  buildId: string;
  runId: string;
  scenarioId: string;
  mode: DiscoveryMode;
  environmentId?: string;
}

export interface ObservationFrame {
  viewId: string;
  frameId: string;
}

export type ActionAvailability =
  | { actionId: string; parameter?: string; availability: 'available' }
  | { actionId: string; parameter?: string; availability: 'blocked' | 'unknown'; reason: string };

export interface TargetObservation {
  targetId: string;
  handle?: string;
  geometry?: ObservationFrame & { rect: { x: number; y: number; width: number; height: number } };
  actions: readonly ActionAvailability[];
}

export interface DiscoveryObservation extends ObservationFrame {
  id: string;
  surfaceId: string;
  stateId: string;
  context: ObservationContext;
  viewport: { width: number; height: number };
  screenshot?: ObservationFrame & { artifact: DiscoveryArtifactRef };
  targets: readonly TargetObservation[];
}

export function observationScreenshotStatus(observation: DiscoveryObservation): 'aligned' | 'missing' | 'wrong-view' | 'wrong-frame' {
  const { screenshot } = observation;
  if (!screenshot) return 'missing';
  if (observation.viewId !== screenshot.viewId) return 'wrong-view';
  return observation.frameId === screenshot.frameId ? 'aligned' : 'wrong-frame';
}

export interface InteractionAttempt {
  matchedBranchId?: string;
  id: string;
  actionId: string;
  beforeId: string;
  afterId?: string;
  outcome: 'transition' | 'popup' | 'state-change' | 'no-change' | 'unknown' | 'blocked';
}

export interface DiscoveryTrace {
  id: string;
  source: 'manual' | 'recording' | 'robot' | 'agent' | 'test';
  runId: string;
  attempts: readonly InteractionAttempt[];
}

export interface ObservedTransition {
  fromSurfaceId: string;
  fromStateId: string;
  toSurfaceId: string;
  toStateId: string;
  actionId: string;
  attemptId: string;
}

export function projectObservedTransitions(
  observations: readonly DiscoveryObservation[], attempts: readonly InteractionAttempt[],
): ObservedTransition[] {
  const byId = new Map(observations.map(observation => [observation.id, observation]));
  const transitions = new Map<string, ObservedTransition>();
  for (const attempt of attempts) {
    if (attempt.outcome !== 'transition' || !attempt.afterId || transitions.has(attempt.id)) continue;
    const before = byId.get(attempt.beforeId);
    const after = byId.get(attempt.afterId);
    if (!before || !after || before.id === after.id || before.context.runId !== after.context.runId ||
      before.context.buildId !== after.context.buildId || before.context.scenarioId !== after.context.scenarioId ||
      before.context.mode !== after.context.mode || before.context.environmentId !== after.context.environmentId ||
      (before.surfaceId === after.surfaceId && before.stateId === after.stateId)) continue;
    if (!before.targets.some(target => target.actions.some(action => action.actionId === attempt.actionId && action.availability === 'available'))) continue;
    transitions.set(attempt.id, {
      fromSurfaceId: before.surfaceId, fromStateId: before.stateId, toSurfaceId: after.surfaceId,
      toStateId: after.stateId, actionId: attempt.actionId, attemptId: attempt.id,
    });
  }
  return [...transitions.values()];
}
