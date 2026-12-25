import { readFile, readdir } from 'node:fs/promises';
import { decodeMap, optionalStat, optionalText, safePath } from './AppMapFiles.js';
import type { parseTrace } from './AppMapTrace.js';
import type { InteractionDiscovery } from './DiscoverInteractions.js';
import { appMapContextKey, appMapEntityKey, appMapRevision, digest, type AppMap, type AppMapContext, type AppMapEntity } from './LivingAppMap.js';
import type { AppMapChange } from './DiscoveryOverlay.js';

export interface CoverageQuery {
  buildId?: string;
  scenarios?: string[];
  surface?: string;
  target?: string;
  basis?: string;
}

export interface Verification {
  buildId: string;
  scenarioId: string;
  runId: string;
  surfaceId: string;
  evidenceIds: string[];
  steps: Array<{ evidenceId: string; attemptId: string }>;
  status: 'locally-verified' | 'failed';
}

type Trace = ReturnType<typeof parseTrace>;
export interface CoverageEvidence {
  baselines?: Map<string, AppMap>;
  observations: Map<string, InteractionDiscovery>;
  traces: Trace[];
  tests: Verification[];
  failures?: Array<{ buildId: string; scenario: string; branch?: string; reason: string; taskId: string }>;
}

export interface Reference {
  surfaceId: string;
  targetId?: string;
  actionId?: string;
  parameter?: string;
  branchId?: string;
  stateId?: string;
}

class Metric {
  readonly items = new Map<string, Reference & { observed: boolean; evidenceIds: Set<string>; reasons: Set<string> }>();

  add(ref: Reference, evidenceId?: string, covered = false, reason?: string) {
    const key = JSON.stringify(ref);
    const item = this.items.get(key) ?? { ...ref, observed: false, evidenceIds: new Set<string>(), reasons: new Set<string>() };
    if (evidenceId) item.evidenceIds.add(evidenceId);
    if (reason) item.reasons.add(reason);
    item.observed ||= covered;
    this.items.set(key, item);
  }

  report() {
    const details = [...this.items.keys()].sort().map(key => {
      const { observed, evidenceIds, reasons, ...ref } = this.items.get(key)!;
      return { ...ref, covered: observed, evidenceIds: [...evidenceIds].sort(),
        ...(!observed && { reasons: reasons.size ? [...reasons].sort() : ['unobserved'] }) };
    });
    return { numerator: details.filter(item => item.covered).length, denominator: details.length,
      ...(!details.length && { message: '暂无基准' }), details };
  }
}

function validResult(trace: Trace, attempt: Trace['data']['trace']['attempts'][number]) {
  const before = trace.data.observations.find(frame => frame.id === attempt.beforeId);
  const after = trace.data.observations.find(frame => frame.id === attempt.afterId);
  if (!before || !after || before === after || before.context.buildId !== after.context.buildId ||
    before.context.scenarioId !== after.context.scenarioId || before.context.environmentId !== after.context.environmentId ||
    !before.targets.some(target => target.actions.some(item => item.actionId === attempt.actionId && item.availability === 'available'))) return;
  const samePage = before.surfaceId === after.surfaceId;
  const sameState = before.stateId === after.stateId;
  switch (attempt.outcome) {
    case 'transition': return trace.edges.some(edge => edge.attemptId === attempt.id) ? before : undefined;
    case 'state-change': return samePage && !sameState ? before : undefined;
    case 'popup': return !samePage || !sameState ? before : undefined;
    case 'no-change': return samePage && sameState ? before : undefined;
  }
}

function group(context: AppMapContext, project: AppMap, pending: readonly AppMapChange[], evidence: CoverageEvidence,
  query: CoverageQuery, buildId: string | undefined) {
  const pages = new Metric(), targets = new Metric(), actions = new Metric(), branches = new Metric(), states = new Metric();
  const unknown = new Map<string, Reference & { reason: string; evidenceId: string }>();
  const scenarios = new Set(query.scenarios);
  const retired = new Set(project.entities.filter(entity => entity.retired).map(appMapEntityKey));
  const seen = new Set<string>();
  const buildEvidence = new Set<string>();
  const executed = new Set<string>();
  const includes = (surfaceId: string) => (!query.surface || query.surface === surfaceId) && !retired.has(`surface/${surfaceId}`);
  const selected = (scenarioId?: string) => {
    if (!query.scenarios && scenarioId) scenarios.add(scenarioId);
    return !query.scenarios || Boolean(scenarioId && scenarios.has(scenarioId));
  };
  function visit(surfaceId: string, stateId: string | undefined, id: string, active: boolean) {
    if (!includes(surfaceId)) return;
    pages.add({ surfaceId }, id, active);
    if (stateId) states.add({ surfaceId, stateId }, id, active);
    if (active) {
      seen.add(`surface/${surfaceId}`);
      if (stateId) seen.add(`state/${surfaceId}/${stateId}`);
    }
  }
  function action(surfaceId: string, targetId: string, actionId: string, parameter: string, id?: string, covered = false, reason?: string) {
    if (!includes(surfaceId) || (query.target && targetId !== query.target) || retired.has(`interaction/${surfaceId}/${actionId}`)) return;
    targets.add({ surfaceId, targetId }, id, covered, reason);
    actions.add({ surfaceId, targetId, actionId, parameter }, id, covered, reason);
    return { surfaceId, targetId, actionId };
  }
  for (const [id, observation] of evidence.observations) {
    if (observation.context?.buildId !== buildId) continue;
    buildEvidence.add(id);
    const active = selected(observation.context?.scenarioId);
    for (const view of observation.views) for (const target of view.targets) {
      const { surfaceId, id: targetId } = target;
      if (!includes(surfaceId) || (query.target && query.target !== targetId)) continue;
      if (target.identityStatus === 'stable') visit(surfaceId, observation.context?.stateId, id, active);
      for (const item of target.actions) {
        const actionId = item.id;
        if (target.identityStatus !== 'stable' || item.evidence === 'none' || item.kind === 'unknown') {
          unknown.set(actionId, { surfaceId, targetId, actionId, reason: item.reason ?? 'unknown', evidenceId: id });
          continue;
        }
        const directions = item.kind === 'scroll' ? item.details?.directions : undefined;
        const ref = action(surfaceId, targetId, actionId, directions?.at(-1) ?? 'default', id, false, active ? item.reason : undefined);
        if (!ref) continue;
        for (const direction of directions ?? []) action(surfaceId, targetId, actionId, direction, id);
        if (active) seen.add(`interaction/${surfaceId}/${actionId}`);
        for (const association of observation.associations ?? []) {
          if (association.actionId !== actionId || association.status !== 'matched') continue;
          for (const branch of association.branches) {
            if (!branch.instanceId || branch.kind === 'unknown') {
              unknown.set(branch.id, { ...ref, reason: 'unknown-branch', evidenceId: id });
            } else if (observation.source?.version === 'matched') {
              branches.add({ ...ref, branchId: branch.instanceId }, id, false, 'scenario-required');
            }
          }
        }
      }
    }
  }
  for (const trace of evidence.traces) {
    const { evidenceId, data: { catalog, observations } } = trace;
    const byAction = new Map(catalog.actions.map(item => [item.id, item]));
    for (const frame of observations) {
      const { surfaceId, stateId, context } = frame;
      if (context.buildId !== buildId || !includes(surfaceId)) continue;
      buildEvidence.add(evidenceId);
      const active = selected(context.scenarioId);
      if (!query.target || frame.targets.some(item => item.targetId === query.target)) visit(surfaceId, stateId, evidenceId, active);
      for (const { targetId, actions: available } of frame.targets) for (const item of available) {
        const { actionId } = item;
        if (item.availability === 'unknown') {
          if (!query.target || targetId === query.target) unknown.set(actionId, { surfaceId, targetId, actionId, reason: item.reason, evidenceId });
          continue;
        }
        const ref = action(surfaceId, targetId, actionId, item.parameter ?? 'default', evidenceId, false,
          active && item.availability === 'blocked' ? item.reason : undefined);
        if (!ref) continue;
        if (active) seen.add(`interaction/${surfaceId}/${actionId}`);
        if (catalog.sourceRevision !== buildId) continue;
        for (const branch of catalog.candidates ?? []) {
          if (branch.actionId === actionId) branches.add({ ...ref, branchId: branch.id }, evidenceId, false, 'scenario-required');
        }
      }
    }
    for (const attempt of trace.data.trace.attempts) {
      const before = validResult(trace, attempt);
      if (!before || before.context.buildId !== buildId || !selected(before.context.scenarioId)) continue;
      const { actionId, matchedBranchId } = attempt;
      const targetId = byAction.get(actionId)!.targetId;
      const available = before.targets.flatMap(target => target.actions).find(item => item.actionId === actionId)!;
      const ref = action(before.surfaceId, targetId, actionId, available.parameter ?? 'default', evidenceId, true);
      if (ref) executed.add(JSON.stringify([evidenceId, attempt.id]));
      if (ref && matchedBranchId) branches.add({ ...ref, branchId: matchedBranchId }, evidenceId, true);
      for (const edge of trace.edges) if (edge.attemptId === attempt.id) seen.add(edge.key);
    }
  }
  const stale: string[] = [], removalCandidates: string[] = [];
  const affected = new Set<string>();
  const knownActions = new Set([...actions.items.values()].map(item => item.actionId));
  function inScope(entity: AppMapEntity) {
    const surfaceId = entity.kind === 'surface' ? entity.id : entity.surfaceId;
    return (!query.surface || query.surface === surfaceId) && (!query.target || (entity.kind === 'interaction' && entity.targetId === query.target));
  }
  for (const entity of project.entities) {
    if (!inScope(entity) || entity.retired || entity.kind === 'annotation') continue;
    const surfaceId = entity.kind === 'surface' ? entity.id : entity.surfaceId;
    if (!includes(surfaceId)) continue;
    pages.add({ surfaceId });
    if (entity.kind === 'state') states.add({ surfaceId, stateId: entity.id });
    if (entity.kind === 'interaction' && !knownActions.has(entity.id)) action(surfaceId, entity.targetId, entity.id, 'default');
    const key = appMapEntityKey(entity);
    if (seen.has(key)) continue;
    if (!pending.some(change => change.after.retired && appMapEntityKey(change.after) === key)) stale.push(key);
    affected.add(surfaceId);
  }
  const traceIds = new Set(evidence.traces.map(trace => trace.evidenceId));
  const changes = pending.filter(change => inScope(change.after) && (
    change.evidenceIds.some(id => buildEvidence.has(id)) ||
    !change.evidenceIds.some(id => evidence.observations.has(id) || traceIds.has(id))));
  for (const { after } of changes) {
    if (after.retired) removalCandidates.push(appMapEntityKey(after));
    affected.add(after.kind === 'surface' ? after.id : after.surfaceId);
  }
  const impactedTests = project.entities.flatMap(entity => entity.kind === 'annotation' && !entity.retired && affected.has(entity.surfaceId) ? entity.testIds : []);
  const metrics = { pages: pages.report(), targets: targets.report(), actions: actions.report(), branches: branches.report(), states: states.report() };
  const catalogId = digest(Object.values(metrics).map(metric => metric.details.map(({ covered, evidenceIds, reasons, ...ref }) => ref)));
  const scope = { surface: query.surface, target: query.target };
  const grouping = { buildId: buildId ?? null, mode: context.mode, scope, scenarios: [...scenarios].sort(), catalogId };
  const basis = digest([appMapContextKey(context), appMapRevision(project), grouping]);
  const blockers = (evidence.failures ?? []).filter(item => item.buildId === buildId && (!query.scenarios || scenarios.has(item.scenario)) &&
    (!item.branch || metrics.branches.details.some(branch => !branch.covered && branch.branchId === item.branch)));
  const tests = evidence.tests.filter(test => test.buildId === buildId && scenarios.has(test.scenarioId) &&
    test.steps.some(step => executed.has(JSON.stringify([step.evidenceId, step.attemptId]))));
  return { ...grouping, basis, ...metrics, blockers, unknown: [...unknown.values()], tests,
    locallyVerified: tests.filter(test => test.status === 'locally-verified').length,
    review: { stale: stale.sort(), removalCandidates: removalCandidates.sort(), retired: [...retired].sort(),
      pending: changes.map(change => change.id).sort(), impactedTests: [...new Set(impactedTests)].sort() } };
}

export function appMapCoverage(context: AppMapContext, project: AppMap, pending: readonly AppMapChange[], evidence: CoverageEvidence, query: CoverageQuery) {
  const builds = new Set([...evidence.observations.values()].map(observation => observation.context?.buildId));
  for (const trace of evidence.traces) for (const frame of trace.data.observations) builds.add(frame.context.buildId);
  for (const failure of evidence.failures ?? []) builds.add(failure.buildId);
  if (!builds.size) builds.add(undefined);
  const groups = (query.buildId ? [query.buildId] : [...builds].sort()).map(build => {
    const baseline = build === undefined ? undefined : evidence.baselines?.get(build);
    return group(context, baseline ?? project, pending, evidence, query, build);
  });
  if (query.basis && (groups.length !== 1 || groups[0].basis !== query.basis)) throw new Error('Incomparable coverage basis.');
  return groups;
}

export interface CoverageBaseline {
  buildIds: string[];
  files: Record<string, string>;
}

export async function loadCoverageRuns(partition: string, evidence: CoverageEvidence) {
  const history = await optionalText(await safePath(partition, 'coverage-baselines.json'));
  if (history) {
    evidence.baselines = new Map();
    for (const baseline of JSON.parse(history) as CoverageBaseline[]) {
      const project = decodeMap(baseline.files);
      for (const id of baseline.buildIds) evidence.baselines.set(id, project);
    }
  }
  const directory = await safePath(partition, 'robot', true);
  if (!await optionalStat(directory)) return;
  const traces = new Map(evidence.traces.map(trace => [trace.evidenceId, trace]));
  evidence.failures = [];
  for (const name of (await readdir(directory)).sort()) {
    if (!/^(verification-)?[a-f0-9]{64}\.json$/.test(name)) continue;
    const record = JSON.parse(await readFile(await safePath(directory, name), 'utf8'));
    if (record.snapshot) {
      const { buildId, scenario, branch, reason, taskId } = record.snapshot;
      if (reason === 'scenario-unavailable' || reason === 'scenario-blocked') {
        evidence.failures.push({ buildId, scenario, branch, reason, taskId });
      }
      continue;
    }
    if (`verification-${digest(record)}.json` !== name) continue;
    const { buildId, scenarioId, surfaceId, evidenceIds, steps, runId, status, reportPath, reportHash } = record;
    // A trace may contain many independent paths. A trace-only receipt cannot prove which one ran.
    if (!Array.isArray(steps) || !steps.length || steps.length !== evidenceIds?.length || !steps.every((step, index) =>
      step?.evidenceId === evidenceIds[index] && traces.get(step.evidenceId)?.edges.some(edge =>
        edge.attemptId === step.attemptId && edge.context.buildId === buildId && edge.context.scenarioId === scenarioId))) continue;
    const report = await optionalText(reportPath);
    if (!report || digest(report) !== reportHash) continue;
    evidence.tests.push({ buildId, scenarioId, surfaceId, evidenceIds, steps, runId, status });
  }
}
