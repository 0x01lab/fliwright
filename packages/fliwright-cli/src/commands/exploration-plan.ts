import { readdir } from 'node:fs/promises';
import { reviewExploration, explorationHandoff, createSourcePlan, projectSourcePlan, readSourcePlan, robotDirectory, ScenarioResolver, sourceReviewSchema,
  type DiscoveryAccess, type PlanRun } from '@fliwright/core';
import { z } from 'zod';
import { CliError, type CommandContext } from '../CommandRegistry.js';
import { loadConfig } from '../config.js';
import { startRobot } from '../session/shared/robot.js';
import { readRecord, start, taskId } from '../session/RobotSession.js';
import { agentFlags, explorationAgent } from './exploration-agent.js';
import { checkedAccess, discoveryFlags, discoveryWorkspace } from './discovery-access.js';

export const planInput = z.object({ ...discoveryFlags, ...agentFlags, review: sourceReviewSchema.optional(),
  shareSource: z.boolean().describe('Send bounded Dart source excerpts and candidate metadata to the configured AI adapter').optional(),
  diagnostics: z.boolean().describe('Collect dart analyze diagnostics for the project').default(true),
});

export async function planScenarios(cwd: string) {
  const config = await loadConfig(cwd);
  const resolver = new ScenarioResolver(config.scenarios ?? {});
  return Object.keys(config.scenarios ?? {}).sort().map(name => {
    const { layers } = resolver.resolve(name);
    const auth = layers.find(layer => layer.kind === 'auth');
    return { name, auth: auth?.state, mocks: layers.some(layer => layer.kind === 'mocks') };
  });
}

export async function sourcePlanCommand(input: z.infer<typeof planInput>, { cwd, signal }: Pick<CommandContext, 'cwd' | 'signal'>): ReturnType<typeof createSourcePlan> {
  const access = checkedAccess(input, true);
  const adapter = explorationAgent(input, input.shareSource === true);
  const workspace = await discoveryWorkspace(cwd, access, signal);
  const scenarios = await planScenarios(cwd);
  return createSourcePlan(workspace, scenarios, { ...input, adapter }, signal);
}

export const handoffInput = z.object({ ...discoveryFlags, planId: taskId.optional(),
  offset: z.number().int().nonnegative().default(0), limit: z.number().int().min(1).max(100).default(32) });

export const reviewInput = handoffInput.extend({
  ...agentFlags,
  shareResults: z.boolean().optional(), shareSource: z.boolean().optional(), run: z.boolean().optional(),
  shareScreenshots: start.shape.shareScreenshots, modelBudget: start.shape.modelBudget, modelTimeoutMs: start.shape.modelTimeoutMs,
  scenario: start.shape.scenario.optional(), buildId: start.shape.buildId.optional(),
  allowCandidate: start.shape.allowCandidate, requestKey: start.shape.requestKey,
  deviceId: start.shape.deviceId, vmUrl: start.shape.vmUrl,
  maxSteps: start.shape.maxSteps, maxMs: start.shape.maxMs, maxNoNew: start.shape.maxNoNew,
});

async function snapshot(input: z.infer<typeof handoffInput>, context: Pick<CommandContext, 'cwd' | 'signal'>, reviewing = false) {
  const access = checkedAccess(input, true);
  if (input.planId) return planMapCommand({ ...access, planId: input.planId }, context, reviewing);
  const draft = await sourcePlanCommand({ ...access, diagnostics: true }, context);
  if (draft.status !== 'awaiting-review') throw new Error('Expected a local source inventory.');
  return draft;
}

export async function explorationHandoffCommand(input: z.infer<typeof handoffInput>, context: Pick<CommandContext, 'cwd' | 'signal'>) {
  return explorationHandoff(await snapshot(input, context), input.offset, input.limit);
}

export async function explorationReviewCommand(input: z.infer<typeof reviewInput>, context: CommandContext) {
  const access = checkedAccess(input, true);
  if (!input.shareResults) throw new CliError('INVALID_INPUT', 'Exploration review requires --share-results.', 2);
  const adapter = explorationAgent(input, true);
  const workspace = await discoveryWorkspace(context.cwd, access, context.signal);
  const { run, buildId, scenario, allowCandidate } = input;
  if (run && (!scenario || !buildId || !allowCandidate?.length)) {
    throw new CliError('INVALID_INPUT', '--run requires --scenario, --build-id and --allow-candidate.', 2);
  }
  const result = await reviewExploration(workspace, async () => {
    const current = await snapshot(input, context, true);
    if (run && current.revision !== buildId) throw new CliError('PLAN_STALE', 'The build does not match this source plan.', 4);
    if (input.planId && JSON.stringify(current.scenarios) !== JSON.stringify(await planScenarios(context.cwd))) {
      throw new CliError('PLAN_STALE', 'Configured scenarios changed. Refresh the inventory.', 4);
    }
    return current;
  }, { ...input, adapter }, context.signal);
  if (!run || result.status !== 'ready') return result;
  if (!result.candidates.some(item => item.scenario === scenario && allowCandidate?.includes(item.candidateId))) {
    return { ...result, reason: 'no-approved-new-step' };
  }
  const robot = await startRobot(start.parse({ ...checkedAccess(input, true), planId: result.planId,
    ...(input.shareScreenshots && { agent: input.agent, agentModel: input.agentModel,
      agentCommand: input.agentCommand, agentArg: input.agentArg, strategy: 'agent', shareScreenshots: true, shareResults: true,
      modelBudget: input.modelBudget, modelTimeoutMs: input.modelTimeoutMs }),
    scenario, buildId, allowCandidate, requestKey: input.requestKey, deviceId: input.deviceId, vmUrl: input.vmUrl,
    maxSteps: input.maxSteps, maxMs: input.maxMs, maxNoNew: input.maxNoNew }), context);
  return { ...result, robot };
}

export async function planMapCommand(input: DiscoveryAccess & { planId: string },
  { cwd, signal }: Pick<CommandContext, 'cwd' | 'signal'>, reviewing = false): ReturnType<typeof projectSourcePlan> {
  const workspace = await discoveryWorkspace(cwd, checkedAccess(input, true), signal);
  const plan = await readSourcePlan(workspace, input.planId, signal);
  const directory = await robotDirectory(workspace);
  const inherited = new Set(plan.origin?.runs.map(run => run.taskId));
  const runs: Array<PlanRun & { taskId: string; scenario: string }> = [];
  for (const file of (await readdir(directory)).sort()) {
    if (!/^[a-f0-9]{64}\.json$/.test(file)) continue;
    signal.throwIfAborted();
    const record = await readRecord(directory, file.slice(0, -5));
    const task = record?.snapshot;
    if (!task?.plan || task.buildId !== plan.revision || task.mode !== 'whitebox') continue;
    if (task.plan.planId !== plan.planId && !inherited.has(task.taskId)) continue;
    if (reviewing && !['completed', 'cancelled', 'failed'].includes(task.state)) {
      throw new CliError('PLAN_BUSY', 'Finish outstanding Robot tasks before reviewing this plan.', 4);
    }
    runs.push({ ...task.plan, taskId: task.taskId, scenario: task.scenario });
  }
  return projectSourcePlan(workspace, plan, runs, signal);
}
