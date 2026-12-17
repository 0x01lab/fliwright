import { z } from 'zod';
import { observationScreenshotStatus, projectObservedTransitions, type DiscoveryMode, type DiscoveryObservation, type ObservedTransition } from './DiscoveryContracts.js';
import type { DiscoveryOverlay } from './DiscoveryOverlay.js';
import { discoverySurfaceId } from './DiscoverInteractions.js';
import { proposalKey } from './DiscoveryStore.js';
import { appMapEntityKey, digest, stableId, type AppMap, type AppMapContext, type AppMapEntity } from './LivingAppMap.js';

const text = z.string().min(1);
const id = text.transform(stableId);
const frame = { viewId: text, frameId: text };
const observation = z.object({
  ...frame, id: text, surfaceId: id, stateId: id,
  context: z.object({ buildId: text, runId: text, scenarioId: text, mode: z.enum(['blackbox', 'whitebox']), environmentId: text.optional() }),
  viewport: z.object({ width: z.number().positive(), height: z.number().positive() }),
  screenshot: z.object({ ...frame, artifact: z.object({ kind: z.literal('artifact'), path: text }) }).optional(),
  targets: z.array(z.object({ targetId: id, actions: z.array(z.discriminatedUnion('availability', [
    z.object({ actionId: id, parameter: id.optional(), availability: z.literal('available') }),
    z.object({ actionId: id, parameter: id.optional(), availability: z.enum(['unknown', 'blocked']), reason: text }),
  ])) })),
});
const branch = z.object({
  id, actionId: id, candidateId: id, source: z.literal('whitebox'), outcome: z.literal('unverified'),
  conditions: z.array(z.string()), destinationHint: text.optional(), destinationName: text.optional(),
});
const bundle = z.object({
  schemaVersion: z.literal(1),
  catalog: z.object({
    sourceRevision: text.optional(), candidates: z.array(branch).optional(),
    targets: z.array(z.object({ id, surfaceId: id })),
    actions: z.array(z.object({ id, targetId: id,
      kind: z.enum(['tap', 'double-tap', 'long-press', 'drag', 'scroll', 'write', 'toggle', 'adjust']) })),
  }),
  observations: z.array(observation).min(1),
  trace: z.object({ id: text, runId: text, source: z.enum(['manual', 'recording', 'robot', 'agent', 'test']),
    attempts: z.array(z.object({ id: text, actionId: id, beforeId: text, afterId: text.optional(), matchedBranchId: id.optional(),
      outcome: z.enum(['transition', 'popup', 'state-change', 'no-change', 'unknown', 'blocked']) })) }),
});

function unique<Named extends { id: string }>(items: Named[]) {
  const index = new Map(items.map(item => [item.id, item]));
  if (index.size !== items.length) throw new Error('Duplicate Trace identity.');
  return index;
}

export interface TraceEdge extends ObservedTransition {
  key: string;
  evidenceId: string;
  context: DiscoveryObservation['context'];
}

const runtimeBundle = bundle.extend({ catalog: bundle.shape.catalog.omit({ candidates: true }) });

export function matchingBranchId(candidates: readonly z.infer<typeof branch>[], actionId: string, destination: string) {
  const matches = candidates.filter(item => item.actionId === actionId && item.destinationHint &&
    (discoverySurfaceId(item.destinationHint) === destination ||
      (item.destinationName && discoverySurfaceId(item.destinationName) === destination)));
  return matches.length === 1 ? matches[0].id : undefined;
}

export function parseTrace(input: unknown, mode: DiscoveryMode = 'blackbox') {
  const data: z.infer<typeof bundle> = mode === 'blackbox' ? runtimeBundle.parse(input) : bundle.parse(input);
  const { observations, trace, catalog } = data;
  if (observations.some(item => item.context.mode !== mode) || (mode === 'blackbox' &&
    (catalog.sourceRevision || catalog.candidates || trace.attempts.some(item => item.matchedBranchId)))) {
    throw new Error('Trace access mismatch.');
  }
  const targets = unique(catalog.targets);
  const actions = unique(catalog.actions);
  const candidates = unique(catalog.candidates ?? []);
  for (const candidate of candidates.values()) {
    if (!catalog.sourceRevision || !actions.has(candidate.actionId)) throw new Error('Unresolved Trace candidate.');
  }
  const frames = unique(observations);
  const attempts = unique(trace.attempts);
  const entities = new Map<string, AppMapEntity>();
  function add(entity: AppMapEntity) { entities.set(appMapEntityKey(entity), entity); }
  for (const item of observations) {
    const { surfaceId, stateId } = item;
    if (item.context.runId !== trace.runId) throw new Error('Unrelated observation in Trace.');
    add({ kind: 'surface', id: surfaceId, name: surfaceId });
    add({ kind: 'state', id: stateId, surfaceId, name: stateId });
    for (const target of item.targets) {
      if (targets.get(target.targetId)?.surfaceId !== surfaceId) throw new Error('Unresolved Trace target.');
      for (const availability of target.actions) {
        const action = actions.get(availability.actionId);
        if (!action || action.targetId !== target.targetId) throw new Error('Unresolved Trace action.');
        if (availability.availability !== 'unknown') add({ kind: 'interaction', id: action.id, surfaceId, targetId: target.targetId, action: action.kind });
      }
    }
  }
  const transitions = projectObservedTransitions(observations, trace.attempts);
  const byAttempt = new Map(transitions.map(edge => [edge.attemptId, edge]));
  for (const attempt of trace.attempts) {
    if (!attempt.matchedBranchId) continue;
    const edge = byAttempt.get(attempt.id);
    if (!edge || matchingBranchId(catalog.candidates ?? [], attempt.actionId, edge.toSurfaceId) !== attempt.matchedBranchId ||
      frames.get(attempt.beforeId)?.context.buildId !== catalog.sourceRevision) {
      throw new Error('Trace branch does not match the observed transition.');
    }
  }
  const evidenceId = `trace-${digest(data)}`;
  const edges: TraceEdge[] = [];
  for (const transition of transitions) {
    const { fromSurfaceId, fromStateId, toSurfaceId, toStateId, actionId, attemptId } = transition;
    const context = frames.get(attempts.get(attemptId)!.beforeId)!.context;
    const entity: AppMapEntity = { kind: 'transition', surfaceId: fromSurfaceId, actionId, toSurfaceId, steps: [actionId],
      id: `edge-${digest([fromSurfaceId, fromStateId, actionId, toSurfaceId, toStateId])}` };
    add(entity);
    edges.push({ ...transition, key: appMapEntityKey(entity), evidenceId, context });
  }
  return { data, evidenceId, entities, edges, unknownAttempts: trace.attempts.filter(attempt => attempt.outcome === 'unknown').length,
    missingScreenshots: observations.filter(item => observationScreenshotStatus(item) !== 'aligned').length };
}

export function recordTrace(overlay: DiscoveryOverlay, context: AppMapContext, project: AppMap, trace: ReturnType<typeof parseTrace>) {
  const known = new Map(project.entities.map(entity => [appMapEntityKey(entity), entity]));
  const proposals = new Map(overlay.snapshot().entries.map(({ change }) => [appMapEntityKey(change.after), change]));
  const pending = new Map<string, { id: string; after: AppMapEntity }>();
  for (const [key, original] of trace.entities) {
    const entity = context.mode === 'whitebox' ? { ...original, origin: context.mode } : original;
    if (known.has(key)) continue;
    const existing = proposals.get(key);
    const reuse = existing && (entity.kind === 'surface' || proposalKey(existing.after) === proposalKey(entity));
    pending.set(key, reuse ? existing : { id: `change-${proposalKey(entity)}`, after: entity });
  }
  for (const { id, after: entity } of pending.values()) {
    const refs = entity.kind === 'surface' ? [] : [`surface/${entity.surfaceId}`];
    if (entity.kind === 'transition') refs.push(`surface/${entity.toSurfaceId}`, `interaction/${entity.surfaceId}/${entity.actionId}`);
    if (refs.some(ref => known.get(ref)?.retired)) continue;
    overlay.record(context, { id, after: entity, evidenceIds: [trace.evidenceId], dependsOn: refs.flatMap(ref => pending.get(ref)?.id ?? []) });
  }
}

export function observedPath(map: AppMap, edges: TraceEdge[], from: string, to: string, buildId?: string, scenarioId?: string,
  start?: { stateId: string; environmentId: string }) {
  const active = new Map(map.entities.filter(entity => !entity.retired).map(entity => [appMapEntityKey(entity), entity]));
  for (const surface of [from, to]) {
    if (!active.has(`surface/${surface}`)) return { status: 'unavailable', reason: 'unknown-or-retired-surface', surface };
  }
  const outgoing = new Map<string, TraceEdge[]>();
  for (const edge of edges) {
    const { context, fromSurfaceId, toSurfaceId, actionId } = edge;
    const definition = active.get(edge.key);
    if ((buildId && context.buildId !== buildId) || (scenarioId && context.scenarioId !== scenarioId) ||
      definition?.kind !== 'transition' || definition.toSurfaceId !== toSurfaceId || definition.actionId !== actionId ||
      !active.has(`surface/${toSurfaceId}`) || !active.has(`interaction/${fromSurfaceId}/${actionId}`)) continue;
    const list = outgoing.get(fromSurfaceId) ?? [];
    list.push(edge);
    outgoing.set(fromSurfaceId, list);
  }
  const queue: { surface: string; steps: TraceEdge[] }[] = [{ surface: from, steps: [] }];
  const seen = new Set<string>();
  for (const { surface, steps } of queue) {
    if (surface === to) return { status: 'found', from, to, steps };
    const previous = steps.at(-1);
    for (const edge of outgoing.get(surface) ?? []) {
      const { buildId, scenarioId, environmentId } = edge.context;
      if (!previous && start && (start.stateId !== edge.fromStateId || start.environmentId !== environmentId)) continue;
      if (previous && (previous.toStateId !== edge.fromStateId || previous.context.buildId !== buildId ||
        previous.context.scenarioId !== scenarioId || previous.context.environmentId !== environmentId)) continue;
      const key = digest([edge.toSurfaceId, edge.toStateId, buildId, scenarioId, environmentId]);
      if (seen.has(key)) continue;
      seen.add(key);
      queue.push({ surface: edge.toSurfaceId, steps: [...steps, edge] });
    }
  }
  const missing = map.entities.some(entity => entity.kind === 'transition' && entity.surfaceId === from && !edges.some(edge => edge.key === appMapEntityKey(entity)));
  return { status: 'unavailable', reason: missing ? 'missing-local-evidence' : 'no-observed-path', from, to };
}
