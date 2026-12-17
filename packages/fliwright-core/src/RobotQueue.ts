import type { DiscoveredAction, DiscoveredTarget, InteractionDiscovery } from './DiscoverInteractions.js';
import { observationId } from './DiscoveryStore.js';
import { digest } from './LivingAppMap.js';
import { prohibitedAction, restrictedNavigation } from './SafeNavigation.js';
import type { SourcePlanRun } from './SourcePlanRun.js';
import type { DiscoveryObservation } from './DiscoveryContracts.js';

export interface RobotOptions {
  planId?: string;
  allowCandidate?: string[];
  candidatePath?: string[];
  policy?: 'safe-navigation';
  homeRoute?: string;
  strategy?: 'robot' | 'hybrid' | 'agent';
  modelBudget?: number;
  modelTimeoutMs?: number;
  shareResults?: boolean;
  shareScreenshots?: boolean;
  scenario: string;
  buildId: string;
  scope: 'app' | 'surface' | 'target' | 'branch' | 'impacted' | 'replay';
  surface?: string;
  target?: string;
  branch?: string;
  allowAction: string[];
  maxSteps: number;
  maxMs: number;
  maxScrolls: number;
  maxSamples: number;
  maxNoNew: number;
}

export interface RobotLocation {
  surfaceId: string;
  stateId: string;
  environmentId: string;
}

export interface RobotFrame extends RobotLocation {
  screenshot?: DiscoveryObservation['screenshot'];
  png?: Buffer;
  popup: boolean;
  observation: InteractionDiscovery;
  view: InteractionDiscovery['views'][number];
}

export interface RobotStep {
  actionId: string;
  from: RobotLocation;
  to: RobotLocation;
}

export interface RobotItem extends RobotLocation {
  key: string;
  targetId: string;
  actionId: string;
  parameter: string;
  branchIds?: string[];
  reason?: string;
}

export function location(frame: RobotLocation): RobotLocation {
  const { surfaceId, stateId, environmentId } = frame;
  return { surfaceId, stateId, environmentId };
}

export function matches(frame: RobotLocation, expected: RobotLocation) {
  return frame.surfaceId === expected.surfaceId && frame.stateId === expected.stateId && frame.environmentId === expected.environmentId;
}

export function robotFrame(observation: InteractionDiscovery, plan?: SourcePlanRun): RobotFrame | undefined {
  if (observation.views.length !== 1) return;
  const [original] = observation.views;
  const popup = original.targets.some(target => target.popup);
  let view = popup ? { ...original, targets: original.targets.filter(target => target.popup) } : original;
  const stable = view.targets.filter(target => target.identityStatus === 'stable');
  let surfaces = new Set(stable.map(target => target.surfaceId));
  // A read-only destination may have no keyed controls. Only accept one
  // visible, named plan surface. Structural controls remain ineligible.
  if (!surfaces.size && plan) {
    const visible = view.targets.filter(target => target.hitPoint && target.surface !== 'current-view');
    surfaces = new Set(visible.map(target => target.surfaceId));
    if (surfaces.size !== 1 || !plan.hasSurface(visible[0].surfaceId)) return;
  }
  if (surfaces.size > 1) {
    // A non-opaque route can leave the previous page mounted behind a sheet.
    surfaces = new Set(stable.filter(target => target.hitPoint).map(target => target.surfaceId));
    view = { ...view, targets: view.targets.filter(target => surfaces.has(target.surfaceId)) };
  }
  if (surfaces.size !== 1 || !view.environmentId) return;
  const [surfaceId] = surfaces;
  const state = view.targets.filter(target => target.surfaceId === surfaceId && target.identityStatus === 'stable')
    .flatMap(target => target.actions.map(action => [action.id, action.availability, action.details?.offset, action.details?.value]))
    .sort(([left], [right]) => String(left) < String(right) ? -1 : 1);
  return { observation, view, popup, surfaceId, stateId: `state-${digest([popup, state]).slice(0, 24)}`, environmentId: view.environmentId };
}

function contains(rect: DiscoveredTarget['bounds'], point: NonNullable<DiscoveredTarget['hitPoint']>) {
  return rect && point.x >= rect.x && point.x < rect.x + rect.width && point.y >= rect.y && point.y < rect.y + rect.height;
}

export function robotBlock(frame: RobotFrame, target: DiscoveredTarget, action: DiscoveredAction, options: Pick<RobotOptions, 'branch' | 'allowAction' | 'planId' | 'allowCandidate' | 'policy'>, replay = false) {
  if (target.identityStatus !== 'stable' || target.surfaceId !== frame.surfaceId) return 'ambiguous-identity';
  if (action.availability !== 'available' || action.evidence === 'none') return action.reason ?? 'unavailable';
  const point = target.hitPoint;
  if (!point || !contains(frame.view.viewport, point) || !contains(target.bounds, point) || !contains(target.visibleRegion, point)) return 'not-hittable';
  if (action.kind !== 'tap' && action.kind !== 'scroll') return 'unsupported-action';
  if (action.kind === 'scroll' && !action.details?.directions?.length) return 'no-scroll-range';
  const identity = [target.key, ...target.identity].join(' ').replace(/([a-z])([A-Z])/g, '$1 $2');
  if (prohibitedAction(identity)) return 'prohibited';
  const associations = frame.observation.associations?.filter(item => item.actionId === action.id);
  const exact = options.planId && frame.observation.source?.version === 'matched' && associations?.length === 1 &&
    associations[0].status === 'matched' && associations[0].basis === 'key' && associations[0].targetId === target.id;
  if (options.policy === 'safe-navigation') {
    if (restrictedNavigation(identity) || action.details?.risk) return 'prohibited';
    if (action.kind !== 'tap' || action.evidence !== 'widget-binding') return 'unverified-control';
    if (!exact) return 'needs-review';
    const [association] = associations;
    const candidate = frame.observation.source?.candidates.find(item => item.id === association.candidateId);
    if (!candidate?.key || candidate.key !== target.key || candidate.bindings[0]?.widget !== target.widgetType) return 'unverified-control';
    if (candidate.branches.length !== 1 || !candidate.branches[0].directNavigation) return 'unverified-callback';
    if (frame.observation.associations?.filter(item => item.candidateId === association.candidateId).length !== 1 ||
        target.actions.filter(item => item.id === action.id).length !== 1) return 'ambiguous-identity';
  } else if (!(exact && options.allowCandidate?.includes(associations[0].candidateId)) && !options.allowAction.includes(action.id)) return 'confirmation-required';
  if (associations?.some(item => item.status === 'needs-review')) return 'needs-review';
  if (!replay && options.branch && options.branch !== action.id) {
    if (!associations?.some(item => item.branches.some(branch => branch.instanceId === options.branch))) return 'target-not-observed';
    if (frame.observation.source?.version !== 'matched') return 'version-uncertain';
  }
}

export interface RobotCandidate extends RobotItem {
  candidateId?: string;
  kind: DiscoveredAction['kind'];
  evidenceId: string;
  route: RobotStep[];
  rank: number;
}

export class RobotQueue {
  private readonly candidates = new Map<string, RobotCandidate>();
  private readonly attempted = new Set<string>();
  private readonly samples = new Set<string>();
  private scrolls = 0;

  constructor(private readonly options: RobotOptions) {}

  collect(frame: RobotFrame, route: RobotStep[], plan?: SourcePlanRun) {
    const evidenceId = observationId(frame.observation);
    const { options } = this;
    let added = 0;
    for (const target of frame.view.targets) {
      if (options.target && target.id !== options.target) continue;
      for (const action of target.actions) {
        const priority = plan?.priority(frame, action.id);
        if (plan && priority === undefined) continue;
        const associations = frame.observation.associations?.filter(item => item.actionId === action.id);
        const branchIds = associations?.flatMap(item => item.branches.map(branch => branch.instanceId!));
        if (options.branch && action.id !== options.branch && !branchIds?.includes(options.branch)) continue;
        const parameter = action.kind === 'scroll' ? action.details?.directions?.at(-1) ?? 'none' : 'default';
        const key = digest([location(frame), target.id, action.id, parameter, options.scenario, options.branch]);
        if (this.attempted.has(key)) continue;
        const previous = this.candidates.get(key);
        if (!previous) added++;
        const reason = robotBlock(frame, target, action, options);
        const rank = priority ?? (action.kind === 'scroll' ? 2 : /tab|menu|navigation/i.test(`${target.widgetType} ${target.key}`) ? 0 : 1);
        this.candidates.set(key, { ...location(frame), key, kind: action.kind, evidenceId, actionId: action.id, targetId: target.id, parameter, reason, rank, ...(branchIds && { branchIds }),
          ...(plan && { candidateId: associations?.find(item => item.status === 'matched')?.candidateId }),
          route: previous && previous.route.length <= route.length ? previous.route : route });
      }
    }
    return added;
  }

  removeCompleted(plan: SourcePlanRun) {
    for (const [key, item] of this.candidates) {
      if (item.candidateId && plan.completed(item.candidateId)) this.candidates.delete(key);
    }
  }

  available(current?: RobotLocation) {
    return [...this.candidates.values()].filter(item => !item.reason).sort((left, right) =>
      (current ? Number(matches(right, current)) - Number(matches(left, current)) : 0) ||
      left.route.length - right.route.length || left.rank - right.rank || (left.key < right.key ? -1 : 1));
  }

  blocked() {
    return [...this.candidates.values()].filter(item => item.reason);
  }

  limit(target: DiscoveredTarget, action: DiscoveredAction) {
    if (action.kind === 'scroll' && this.scrolls >= this.options.maxScrolls) return 'scroll-limit';
    if (target.inScrollView && !this.samples.has(target.id) && this.samples.size >= this.options.maxSamples) return 'sample-limit';
  }

  consume(item: RobotCandidate | undefined, target: DiscoveredTarget, action: DiscoveredAction) {
    if (action.kind === 'scroll') this.scrolls++;
    if (target.inScrollView) this.samples.add(target.id);
    if (item) {
      this.attempted.add(item.key);
      this.candidates.delete(item.key);
    }
  }

  snapshot() {
    const items = [...this.candidates.values()].map(({ rank, route, ...item }) => item);
    return { blocked: items.filter(item => item.reason && item.reason !== 'confirmation-required'),
      pending: items.filter(item => item.reason === 'confirmation-required'), unattempted: items.filter(item => !item.reason) };
  }
}
