import { createHash, randomUUID } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { EndpointLeaseManager, type DiscoveryAccess, readSourcePlan, robotDirectory, type RobotExplorer } from '@fliwright/core';
import { z } from 'zod';
import { CliError, type CommandContext } from '../CommandRegistry.js';
import { agentFlags, explorationAgent } from '../commands/exploration-agent.js';
import { discoveryFlags, discoveryWorkspace } from '../commands/discovery-access.js';
import { sessionListCommand, sessionOpenCommand, sessionRequest } from './client.js';

const text = z.string().min(1);
export const taskId = z.string().regex(/^[a-f0-9]{64}$/);
const shared = {
  vmUrl: text.optional(), deviceId: text.optional(), requestKey: text.optional(), scenario: text, buildId: text,
  ...discoveryFlags, strategy: z.literal('robot').default('robot'),
  allowAction: z.array(text).default([]), maxSteps: z.number().int().positive().max(1000).default(32),
  maxMs: z.number().int().positive().max(3600000).default(60000), maxNoNew: z.number().int().positive().default(5),
  maxScrolls: z.number().int().nonnegative().default(3), maxSamples: z.number().int().nonnegative().default(3),
};
export const start = z.object({ ...shared, ...agentFlags, strategy: z.enum(['robot', 'hybrid', 'agent']).default('robot'),
  planId: taskId.optional(), allowCandidate: z.array(text).optional(),
  modelBudget: z.number().int().min(0).max(100).optional(), modelTimeoutMs: z.number().int().min(1).max(30000).optional(),
  shareResults: z.boolean().optional(), shareScreenshots: z.boolean().optional(), scope: z.enum(['app', 'surface', 'target', 'branch', 'impacted']).default('app'),
  surface: text.optional(), target: text.optional(), branch: text.optional() });
export const replay = z.object({ ...shared, surface: text });
export const navigationPolicy = z.enum(['safe-navigation']).optional();
export const robotRequest = start.extend({ scope: z.enum(['app', 'surface', 'target', 'branch', 'impacted', 'replay']), policy: navigationPolicy,
  candidatePath: z.array(text).optional(), homeRoute: text.optional() }).strict();
export type RobotRequest = z.infer<typeof robotRequest>;
const locks = new EndpointLeaseManager();
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export interface RobotRecord {
  sessionId: string;
  signature: string;
  snapshot: ReturnType<RobotExplorer['snapshot']>;
}

export async function saveRobotRecord(directory: string, record: RobotRecord) {
  const path = join(directory, `${taskId.parse(record.snapshot.taskId)}.json`);
  const temporary = `${path}.${randomUUID()}.tmp`;
  await writeFile(temporary, JSON.stringify(record), { mode: 0o600, flag: 'wx' });
  await rename(temporary, path);
}

export async function readRecord(directory: string, id: string): Promise<RobotRecord | undefined> {
  try { return JSON.parse(await readFile(join(directory, `${taskId.parse(id)}.json`), 'utf8')); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

export type RobotSnapshot = RobotRecord['snapshot'] & { sessionId: string };

async function control(context: CommandContext, record: RobotRecord, command: string): Promise<RobotSnapshot> {
  const { sessionId, snapshot } = record;
  if (context.session && context.session !== sessionId) throw new CliError('SESSION_MISMATCH', 'This task belongs to a different session.', 4);
  if (['completed', 'cancelled', 'failed'].includes(snapshot.state)) return { sessionId, ...snapshot };
  try {
    return await sessionRequest(context.cwd, sessionId, { type: 'robot', command, taskId: snapshot.taskId, mode: snapshot.mode }, context.signal) as RobotSnapshot;
  } catch (error) {
    if (command !== 'status' || !(error instanceof CliError) || !['SESSION_DISCONNECTED', 'SESSION_UNAVAILABLE', 'TASK_UNAVAILABLE'].includes(error.code)) throw error;
    return { sessionId, ...snapshot, state: 'lost', reason: 'session-unavailable' };
  }
}

export async function submit(input: RobotRequest, context: CommandContext) {
  explorationAgent(input, input.strategy !== 'robot');
  const { cwd, signal, session } = context;
  const { scope, surface, target, branch, vmUrl, deviceId } = input;
  if ((vmUrl && deviceId) || (session && (vmUrl || deviceId))) throw new CliError('INVALID_INPUT', 'Choose one endpoint, device or session.', 2);
  if ((['surface', 'replay'].includes(scope) && !surface) || (scope === 'target') !== Boolean(target) ||
    (scope === 'branch') !== Boolean(branch) || (surface && ['app', 'impacted'].includes(scope))) {
    throw new CliError('INVALID_INPUT', 'Match --surface, --target or --branch to the selected scope.', 2);
  }
  const workspace = await discoveryWorkspace(cwd, input, signal);
  if (input.allowCandidate?.length && !input.planId) throw new CliError('INVALID_INPUT', 'Candidate approval requires --plan-id.', 2);
  if (input.planId) {
    if (workspace.mode !== 'whitebox' || scope !== 'app') throw new CliError('INVALID_INPUT', 'Source plans require whitebox app scope.', 2);
    const plan = await readSourcePlan(workspace, input.planId, signal);
    if (plan.revision !== input.buildId) throw new CliError('PLAN_STALE', 'The build does not match this source plan.', 4);
    const entries = plan.review.steps.filter(step => step.scenario === input.scenario);
    if (!entries.length && input.candidatePath?.length !== 0) throw new CliError('INVALID_INPUT', 'Choose a scenario from the reviewed plan.', 2);
    const candidates = new Set(plan.entries.filter(entry => entries.some(step => step.entryId === entry.id)).map(entry => entry.candidateId));
    if (input.allowCandidate?.some(id => !candidates.has(id))) throw new CliError('INVALID_INPUT', 'Candidate outside the reviewed scenario.', 2);
  }
  const directory = await robotDirectory(workspace);
  const id = hash([directory, input.requestKey ?? context.requestId]);
  const signature = hash([session, { ...input, allowAction: [...new Set(input.allowAction)].sort() }]);
  const lock = await locks.acquire(`robot://local/${id}`, { signal });
  try {
    const previous = await readRecord(directory, id);
    if (previous) {
      if (previous.signature !== signature) throw new CliError('REQUEST_CONFLICT', 'This request key already has different task parameters.', 4);
      return control(context, previous, 'status');
    }
    const sessionId = session ?? (await sessionOpenCommand({ cwd, vmUrl, deviceId }, signal)).sessionId;
    try {
      return await sessionRequest(cwd, sessionId, { type: 'robot', command: 'start', taskId: id, signature, directory,
        input: { ...input, vmUrl: undefined, deviceId: undefined } }, signal) as RobotSnapshot;
    } catch (error) {
      if (!session) await sessionRequest(cwd, sessionId, { type: 'close' }, AbortSignal.timeout(3000)).catch(() => {});
      throw error;
    }
  } finally { await lock.release(); }
}

export async function controlRobot(command: 'status' | 'pause' | 'resume' | 'stop', id: string, context: CommandContext,
  access: DiscoveryAccess = { mode: 'blackbox' }) {
  const workspace = await discoveryWorkspace(context.cwd, access, context.signal);
  const record = await readRecord(await robotDirectory(workspace), taskId.parse(id));
  if (record) return control(context, record, command);
  // A checkout changes the evidence partition, but a live worker still owns
  // the original task. Only allow observing or stopping it across revisions.
  if (command === 'status' || command === 'stop') {
    const sessions = context.session ? [{ sessionId: context.session }] : (await sessionListCommand(context.cwd)).sessions;
    for (const { sessionId } of sessions) {
      try {
        return await sessionRequest(context.cwd, sessionId, { type: 'robot', command, taskId: id, mode: access.mode }, context.signal) as RobotSnapshot;
      } catch (error) {
        if (!(error instanceof CliError) || !['TASK_UNAVAILABLE', 'SESSION_UNAVAILABLE'].includes(error.code)) throw error;
      }
    }
  }
  throw new CliError('TASK_UNAVAILABLE', 'Unknown task in this worktree context.', 4);
}

export function startRobot(input: unknown, context: CommandContext) {
  return submit(start.strict().parse(input), context);
}

export function replayRobot(input: unknown, context: CommandContext) {
  return submit({ ...replay.strict().parse(input), scope: 'replay' }, context);
}
