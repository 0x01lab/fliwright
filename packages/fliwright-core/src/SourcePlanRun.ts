import type { InteractionAttempt } from './DiscoveryContracts.js';
import { digest } from './LivingAppMap.js';
import { safePath } from './AppMapFiles.js';
import { parseTrace, type TraceEdge } from './AppMapTrace.js';
import { readJson, withDiscoveryStore, type DiscoveryWorkspace } from './DiscoveryStore.js';
import type { RobotFrame } from './RobotQueue.js';
import { pageSurfaceIds, type SourcePlan } from './SourcePlan.js';

export interface PlanObservation {
  surfaceId: string;
  stateId: string;
  evidenceId: string;
  screenshot?: string;
}

export interface PlanResult {
  entryId: string;
  name: string;
  candidateId: string;
  actionIds: string[];
  observations: { actionId: string; evidenceId: string; outcome: string; surfaceId?: string; matched: boolean }[];
}

/** Bind the reviewed source entries to live controls. An observed action may have several guarded outcomes. */
export class SourcePlanRun {
  private readonly results = new Map<string, PlanResult>();
  private readonly surfaces: Set<string>;
  private readonly steps;
  readonly frames: PlanObservation[] = [];

  constructor(readonly plan: SourcePlan, scenario: string) {
    this.surfaces = new Set(plan.pages.flatMap(page => pageSurfaceIds(plan, page.id)));
    const entries = new Map(plan.entries.map(entry => [entry.id, entry]));
    this.steps = plan.review.steps.filter(step => step.scenario === scenario).map(step => {
      const entry = entries.get(step.entryId)!;
      const result: PlanResult = { entryId: entry.id, candidateId: entry.candidateId, name: step.name, actionIds: [], observations: [] };
      this.results.set(entry.id, result);
      const destination = step.to ?? (entry.to.length === 1 ? entry.to[0] : undefined);
      return { result, priority: step.priority, from: step.from && pageSurfaceIds(plan, step.from),
        to: destination && pageSurfaceIds(plan, destination), inferred: !step.to };
    });
  }

  hasSurface(id: string) { return this.surfaces.has(id); }

  completed(candidateId: string) {
    const steps = this.steps.filter(step => step.result.candidateId === candidateId);
    return steps.length > 0 && steps.every(step => step.result.observations.some(item => item.matched));
  }

  priority(frame: RobotFrame, actionId: string, replay = false) {
    const association = frame.observation.associations?.find(item => item.actionId === actionId && item.status === 'matched');
    if (!association) return;
    let priority: number | undefined;
    for (const step of this.steps) {
      if (step.result.candidateId !== association.candidateId || (step.from && !step.from.includes(frame.surfaceId))) continue;
      if (!replay && step.result.observations.some(item => item.matched)) continue;
      if (!step.result.actionIds.includes(actionId)) step.result.actionIds.push(actionId);
      priority = Math.min(priority ?? step.priority, step.priority);
    }
    return priority;
  }

  record(before: RobotFrame, attempt: InteractionAttempt, evidenceId: string, after?: RobotFrame) {
    const association = before.observation.associations?.find(item => item.actionId === attempt.actionId && item.status === 'matched');
    for (const { result, to, inferred } of this.steps) {
      if (!result.actionIds.includes(attempt.actionId)) continue;
      const branch = association?.branches.find(item => item.id === result.entryId);
      const matched = attempt.outcome === 'transition' && !!after && !!to && to.includes(after.surfaceId) &&
        (!inferred || (!!attempt.matchedBranchId && branch?.instanceId === attempt.matchedBranchId));
      result.observations.push({ actionId: attempt.actionId, outcome: attempt.outcome, evidenceId, surfaceId: after?.surfaceId, matched });
    }
  }

  snapshot() {
    return { planId: this.plan.planId, frames: this.frames, entries: [...this.results.values()] };
  }
}

export type PlanRun = ReturnType<SourcePlanRun['snapshot']>;

export function pendingStatus(entries: SourcePlan['entries']) {
  if (!entries.length) return 'no-known-entry';
  return entries.some(entry => entry.key && !entry.key.includes('*')) ? 'unassigned' : 'no-exact-key';
}

export async function projectSourcePlan(workspace: DiscoveryWorkspace, plan: SourcePlan,
  runs: Array<PlanRun & { scenario: string; taskId: string }>, signal?: AbortSignal) {
  if (workspace.mode !== 'whitebox' || !workspace.trustProject) throw new Error('Whitebox access required.');
  // Pin the exact task snapshots used in the review. Later runs on another plan stay independent.
  const inherited = new Map(plan.origin?.runs.map(run => [run.taskId, run]));
  const selected = runs.filter(run => run.planId === plan.planId || inherited.get(run.taskId)?.planId === run.planId);
  const references = selected.map(run => ({ taskId: run.taskId, planId: run.planId, hash: digest(run) }));
  for (const reference of references) {
    const previous = inherited.get(reference.taskId);
    if (previous && previous.hash !== reference.hash) throw new Error('Inherited Robot evidence changed. Refresh the review.');
    inherited.delete(reference.taskId);
  }
  if (inherited.size) throw new Error('Inherited Robot evidence unavailable.');
  const transitions = await withDiscoveryStore(workspace, signal, async ({ partition }) => {
    const edges = new Map<string, TraceEdge>();
    for (const run of selected) {
      const evidence = new Set(run.entries.flatMap(entry => entry.observations.map(item => item.evidenceId)));
      for (const id of evidence) {
        signal?.throwIfAborted();
        if (!/^trace-[a-f0-9]{64}$/.test(id)) throw new Error('Invalid plan evidence reference.');
        const data = await readJson(await safePath(partition, `${id}.json`));
        if (!data) continue;
        const trace = parseTrace(data, 'whitebox');
        if (trace.evidenceId !== id || trace.data.trace.runId !== run.taskId || trace.data.catalog.sourceRevision !== plan.revision) {
          throw new Error('Plan evidence mismatch.');
        }
        for (const edge of trace.edges) {
          if (edge.context.scenarioId === run.scenario && edge.context.buildId === plan.revision) edges.set(id, edge);
        }
      }
    }
    return [...edges.values()];
  });
  const grouped = new Set(plan.review.groups.flatMap(group => group.pageIds));
  const groups = [...plan.review.groups, ...plan.pages.filter(page => !grouped.has(page.id)).map(page => ({
    name: page.location, pageIds: [page.id], reason: 'source',
  }))];
  const steps = plan.review.steps.map(step => {
    const results = selected.filter(run => run.scenario === step.scenario)
      .flatMap(run => run.entries.filter(item => item.entryId === step.entryId));
    const observations = results.flatMap(result => result.observations);
    const reached = observations.some(item => item.matched && transitions.some(edge => edge.evidenceId === item.evidenceId &&
      edge.actionId === item.actionId && edge.toSurfaceId === item.surfaceId));
    const status = reached ? 'reached' : observations.length ? 'attempted' :
      results.some(item => item.actionIds.length) ? 'located' : 'unobserved';
    const entry = plan.entries.find(item => item.id === step.entryId)!;
    return { ...step, fromPages: step.from ? [step.from] : entry.from, toPages: step.to ? [step.to] : entry.to, status, observations };
  });
  const unassigned = new Set(plan.unassigned);
  const scheduled = new Set(steps.map(step => step.entryId));
  const pages = groups.map(group => {
    const surfaces = new Set(group.pageIds.flatMap(id => pageSurfaceIds(plan, id)));
    const observations = selected.flatMap(run => run.frames.filter(frame => surfaces.has(frame.surfaceId)).map(frame => ({
      ...frame, taskId: run.taskId, scenario: run.scenario,
    })));
    const incoming = plan.entries.filter(entry => entry.to.some(id => group.pageIds.includes(id)));
    const planned = steps.filter(step => step.toPages.some(id => group.pageIds.includes(id)));
    const pending = incoming.filter(entry => unassigned.has(entry.id));
    const visited = observations.length > 0;
    let status: string;
    if (visited) status = 'visited';
    else if (planned.some(step => step.observations.length)) status = 'attempted';
    else if (planned.some(step => step.status === 'located')) status = 'located';
    else if (planned.length) status = 'unobserved';
    else if (!incoming.length || pending.length) status = pendingStatus(pending);
    else status = incoming.some(entry => scheduled.has(entry.id)) ? 'retargeted' : 'excluded';
    return { ...group, observations, visited, status, incoming: incoming.map(entry => entry.id), planned: planned.length };
  });
  const coverage = {
    candidates: plan.pages.length, pages: pages.length, plannedPages: pages.filter(page => page.planned).length,
    entries: plan.entries.length, scheduled: scheduled.size, excluded: plan.review.excluded.length, unassigned: unassigned.size,
  };
  const known = new Set(pages.flatMap(page => page.observations.map(frame => frame.surfaceId)));
  const unmapped = selected.flatMap(run => run.frames.filter(frame => !known.has(frame.surfaceId))
    .map(frame => ({ ...frame, taskId: run.taskId, scenario: run.scenario })));
  return { ...plan, map: { pages, steps, transitions, coverage, unmapped, runs: references, visited: pages.filter(page => page.visited).length,
    reached: steps.filter(step => step.status === 'reached').length, tasks: selected.map(run => run.taskId) } };
}
