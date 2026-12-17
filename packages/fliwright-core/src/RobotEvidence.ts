import { mkdir } from 'node:fs/promises';
import { safePath } from './AppMapFiles.js';
import { matchingBranchId, observedPath, parseTrace, recordTrace } from './AppMapTrace.js';
import { readProjection } from './AppMapRuntime.js';
import { appMapEntityKey } from './LivingAppMap.js';
import { visibleProject, loadDiscoveryStore, withDiscoveryStore, writeJson, type DiscoveryWorkspace } from './DiscoveryStore.js';
import type { ActionSpec, ActionAvailability, InteractionAttempt, InteractionTarget } from './DiscoveryContracts.js';
import type { RobotFrame, RobotOptions, RobotStep } from './RobotQueue.js';

export async function robotDirectory(workspace: DiscoveryWorkspace) {
  return withDiscoveryStore(workspace, undefined, async ({ partition }) => {
    const directory = await safePath(partition, 'robot', true);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    return directory;
  });
}

export async function robotImpact(workspace: DiscoveryWorkspace) {
  return withDiscoveryStore(workspace, undefined, async store => {
    const { pending, map, edges } = await readProjection(store, { command: 'summary' });
    const direct = new Set<string>();
    const actions = new Set<string>();
    for (const { after } of pending) {
      direct.add(after.kind === 'surface' ? after.id : after.surfaceId);
      if (after.kind === 'transition') direct.add(after.toSurfaceId);
      if (after.kind === 'interaction') actions.add(after.id);
    }
    const impacted = new Set(direct);
    const paths = [];
    for (const entity of map.entities) {
      if (entity.kind !== 'transition' || entity.retired) continue;
      if (direct.has(entity.surfaceId)) impacted.add(entity.toSurfaceId);
      if (direct.has(entity.toSurfaceId)) impacted.add(entity.surfaceId);
      if (direct.has(entity.surfaceId) || direct.has(entity.toSurfaceId)) {
        const scenarios = new Set(edges.filter(edge => edge.key === appMapEntityKey(entity)).map(edge => edge.context.scenarioId));
        paths.push({ from: entity.surfaceId, to: entity.toSurfaceId, actionId: entity.actionId, scenarios: [...scenarios].sort() });
        actions.add(entity.actionId);
      }
    }
    return { surfaces: [...impacted].sort(), actions: [...actions].sort(), paths };
  });
}

export async function robotPath(workspace: DiscoveryWorkspace, options: RobotOptions, from: RobotFrame, to: string): Promise<RobotStep[] | undefined> {
  const { map, edges } = await withDiscoveryStore(workspace, undefined, store => readProjection(store, { command: 'summary' }));
  const result = observedPath(map, edges, from.surfaceId, to, options.buildId, options.scenario, from);
  if (!result.steps) return;
  return result.steps.map(edge => {
    const environmentId = edge.context.environmentId ?? '';
    return { actionId: edge.actionId, from: { surfaceId: edge.fromSurfaceId, stateId: edge.fromStateId, environmentId },
      to: { surfaceId: edge.toSurfaceId, stateId: edge.toStateId, environmentId } };
  });
}

export async function saveRobotAttempt(workspace: DiscoveryWorkspace, options: RobotOptions, runId: string,
  attempt: InteractionAttempt, before: RobotFrame, after?: RobotFrame) {
  const actions = new Map<string, ActionSpec>();
  const targets = new Map<string, InteractionTarget>();
  function observation(frame: RobotFrame, id: string) {
    const { surfaceId, stateId, environmentId, view } = frame;
    return { id, surfaceId, stateId, viewId: view.viewId, frameId: frame.observation.frameId, viewport: view.viewport,
      ...(frame.screenshot && { screenshot: frame.screenshot }),
      context: { buildId: options.buildId, runId, scenarioId: options.scenario, mode: workspace.mode, environmentId },
      targets: view.targets.filter(target => target.surfaceId === surfaceId && target.identityStatus === 'stable').map(target => {
        targets.set(target.id, { id: target.id, surfaceId });
        const available: ActionAvailability[] = [];
        for (const action of target.actions) {
          if (action.kind === 'unknown' || action.evidence === 'none') continue;
          actions.set(action.id, { id: action.id, targetId: target.id, kind: action.kind });
          const parameter = action.kind === 'scroll' ? action.details?.directions?.at(-1) : undefined;
          available.push({ parameter, ...(action.availability === 'available' ? { actionId: action.id, availability: 'available' } :
            { actionId: action.id, availability: action.availability, reason: action.reason ?? 'unavailable' }) });
        }
        return { targetId: target.id, actions: available };
      }) };
  }
  const observations = [observation(before, attempt.beforeId)];
  if (after && attempt.afterId) observations.push(observation(after, attempt.afterId));
  const { source, associations } = before.observation;
  const association = associations?.find(item => item.actionId === attempt.actionId && item.status === 'matched');
  const declaration = source?.candidates.find(candidate => candidate.id === association?.candidateId);
  const candidates = association && declaration ? association.branches.flatMap(branch => branch.instanceId && branch.kind !== 'unknown' ? [{
    id: branch.instanceId, candidateId: declaration.id, actionId: attempt.actionId,
    conditions: [...declaration.conditions, ...branch.conditions], destinationHint: branch.destinationHint, destinationName: branch.destinationName,
    source: 'whitebox' as const, outcome: 'unverified' as const,
  }] : []) : [];
  const matchedBranchId = source?.version === 'matched' && after && attempt.outcome === 'transition'
    ? matchingBranchId(candidates, attempt.actionId, after.surfaceId) : undefined;
  const catalog = { ...(source && { sourceRevision: source.revision, candidates }), targets: [...targets.values()], actions: [...actions.values()] };
  const trace = parseTrace({ schemaVersion: 1, catalog, observations,
    trace: { id: attempt.id, runId, source: options.strategy === 'agent' ? 'agent' : 'robot', attempts: [{ ...attempt, matchedBranchId }] } }, workspace.mode);
  const persist = async (partition: string) => writeJson(await safePath(partition, `${trace.evidenceId}.json`), trace.data);
  return withDiscoveryStore(workspace, undefined, async store => {
    const { overlay, project, overlayPath, stored } = await loadDiscoveryStore(store);
    let newPendingCount = 0;
    if (overlay.beginObservation(trace.evidenceId)) {
      recordTrace(overlay, store.context, visibleProject(project, store.context.mode), trace);
      await persist(store.partition);
      const snapshot = overlay.snapshot();
      newPendingCount = snapshot.entries.length - (stored?.entries.length ?? 0);
      await writeJson(overlayPath, snapshot);
    }
    return { evidenceId: trace.evidenceId, newPendingCount, matchedBranchId, workspaceChanged: false };
  }, async partition => {
    await persist(partition);
    return { evidenceId: trace.evidenceId, newPendingCount: 0, matchedBranchId, workspaceChanged: true };
  });
}
