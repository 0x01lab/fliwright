import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { currentSourceRevision, extendExplorationPath, indexDiscoverySource, restrictedNavigation, safeNavigationBlocks,
  type DiscoveryWorkspace, type PlanRun } from '@fliwright/core';
import { z } from 'zod';
import { CliError, type CommandContext } from '../CommandRegistry.js';
import { readSession, sessionRequest } from '../session/client.js';
import { navigationPolicy, start, submit, taskId, type RobotSnapshot } from '../session/RobotSession.js';
import { checkedAccess, discoveryFlags, discoveryWorkspace } from './discovery-access.js';
import { planMapCommand, planScenarios } from './exploration-plan.js';

export const pathInput = z.object({ ...discoveryFlags, planId: taskId, buildId: start.shape.buildId,
  scenario: start.shape.scenario, allowCandidate: start.shape.allowCandidate.unwrap().min(1).optional(), policy: navigationPolicy,
  homeRoute: z.string().startsWith('/').optional(), entryId: z.array(z.string().min(1)).max(1000), maxMs: start.shape.maxMs });
type PathScope = Omit<z.infer<typeof pathInput>, 'entryId'>;
export type PlanMap = Awaited<ReturnType<typeof planMapCommand>>;
export interface PathResult {
  planId: string;
  taskId?: string;
  policy?: 'safe-navigation';
  blockedEntryId?: string;
  navigation?: RobotSnapshot['navigation'];
  entryIds: string[];
  state: string;
  reason?: string;
  steps: number;
  visited: number;
  reached: number;
  attempts: { actionId: string; evidenceId?: string; outcome: string }[];
  frames: PlanRun['frames'];
}

export async function openExploration(input: PathScope, context: CommandContext): Promise<{
  workspace: DiscoveryWorkspace; entries: PlanMap['entries']; blocks: ReadonlyMap<string, string>; readonly report: PlanMap; readonly planId: string;
  run(entryIds: string[], maxMs: number): Promise<PathResult>;
}> {
  const { signal, cwd, session } = context;
  const { scenario, buildId, allowCandidate, policy } = input;
  const access = checkedAccess(input, true);
  if (!!policy === !!allowCandidate) throw new CliError('INVALID_INPUT', 'Choose either --policy safe-navigation or --allow-candidate.', 2);
  if (!session) throw new CliError('INVALID_INPUT', 'Choose an open --session for exploration.', 2);
  await readSession(cwd, session);
  const workspace = await discoveryWorkspace(cwd, access, signal);
  let planId = input.planId;
  const load = () => planMapCommand({ ...access, planId }, context, true);
  let report = await load();
  const source = policy ? await indexDiscoverySource(workspace, buildId, signal) : undefined;
  const sameScenarios = async () => JSON.stringify(report.scenarios) === JSON.stringify(await planScenarios(cwd));
  if (report.revision !== buildId || (source ? source.version !== 'matched' : await currentSourceRevision(workspace, signal) !== buildId) ||
      !await sameScenarios()) {
    throw new CliError('PLAN_STALE', 'Refresh the source plan and check the build and configured scenarios.', 4);
  }
  if (!report.scenarios.some(item => item.name === scenario)) throw new CliError('INVALID_INPUT', 'Unknown scenario.', 2);
  if (policy && input.homeRoute && restrictedNavigation(input.homeRoute)) throw new CliError('INVALID_INPUT', 'Prohibited home route.', 2);
  if (input.homeRoute && !report.pages.some(page => page.location === input.homeRoute && report.map.pages.some(group =>
    group.pageIds.includes(page.id) && group.observations.some(item => item.scenario === scenario)))) {
    throw new CliError('INVALID_INPUT', 'Choose a home route already observed in this scenario.', 2);
  }
  const excluded = new Set(report.review.excluded.map(item => item.entryId));
  const blocks = source ? safeNavigationBlocks(report, source, scenario) : new Map<string, string>();
  const entries = report.entries.filter(entry => policy || (allowCandidate?.includes(entry.candidateId) && !excluded.has(entry.id)))
    .sort((left, right) => Number(blocks.has(left.id)) - Number(blocks.has(right.id)));
  if (allowCandidate?.some(id => !entries.some(entry => entry.candidateId === id))) {
    throw new CliError('INVALID_INPUT', 'Approval includes unknown or excluded candidates.', 2);
  }

  async function run(entryIds: string[], maxMs: number): Promise<PathResult> {
    const candidatePath = entryIds.map(id => {
      const entry = entries.find(item => item.id === id);
      if (!entry) throw new CliError('INVALID_INPUT', 'Choose entry IDs from approved candidates.', 2);
      return entry.candidateId;
    });
    const blockedEntryId = entryIds.find(id => blocks.has(id));
    if (blockedEntryId) return { planId, policy, entryIds, state: 'blocked', blockedEntryId, reason: blocks.get(blockedEntryId),
      steps: 0, visited: report.map.visited, reached: report.map.reached, attempts: [], frames: [] };
    if (!await sameScenarios()) throw new CliError('PLAN_STALE', 'Configured scenarios changed.', 4);
    planId = await extendExplorationPath(workspace, load, report, scenario, entryIds, signal);
    const request = start.parse({ ...access, planId, scenario, buildId, allowCandidate: policy ? undefined : candidatePath,
      maxSteps: Math.max(1, candidatePath.length), maxMs, requestKey: randomUUID() });
    signal.throwIfAborted();
    // Get the task ID even if cancelled while the worker is accepting the request.
    let task = await submit({ ...request, policy, candidatePath, homeRoute: input.homeRoute }, { ...context, signal: AbortSignal.timeout(30000) });
    const control = (command: 'status' | 'stop', stop: AbortSignal) => sessionRequest(cwd, task.sessionId,
      { type: 'robot', command, taskId: task.taskId, mode: access.mode }, stop) as Promise<RobotSnapshot>;
    try {
      while (!['completed', 'failed', 'lost', 'cancelled'].includes(task.state)) {
        await delay(750, undefined, { signal });
        task = await control('status', signal);
      }
    } catch (error) {
      await control('stop', AbortSignal.timeout(5000)).catch(() => {});
      throw error;
    }
    report = await load();
    const { taskId, state, reason, steps, attempts, plan } = task;
    return { planId, taskId, entryIds, state, reason, steps, visited: report.map.visited, reached: report.map.reached,
      ...(policy && { policy, navigation: task.navigation, blockedEntryId: entryIds[task.pathIndex ?? steps] }),
      attempts: attempts.map(({ actionId, evidenceId, outcome }) => ({ actionId, evidenceId, outcome })),
      frames: plan?.frames ?? [] };
  }
  return { workspace, entries, blocks, run, get report() { return report; }, get planId() { return planId; } };
}

export async function explorationPathCommand(input: z.infer<typeof pathInput>, context: CommandContext) {
  const exploration = await openExploration(input, context);
  return exploration.run(input.entryId, input.maxMs);
}
