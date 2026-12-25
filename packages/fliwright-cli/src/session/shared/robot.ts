import { randomUUID } from 'node:crypto';
import type { DiscoveryAccess } from '@fliwright/core';
import { CliError, type CommandContext } from '../../CommandRegistry.js';
import { explorationAgent } from '../../commands/exploration-agent.js';
import { checkedAccess } from '../../commands/discovery-access.js';
import { start, replay, type RobotSnapshot } from '../RobotSession.js';
import { withProject } from './client.js';

type Task = RobotSnapshot & { controlEpoch: number; allowedActions: string[] };
function launch(kind: 'explore' | 'replay', raw: unknown, context: CommandContext): Promise<RobotSnapshot> {
  const parsed = (kind === 'explore' ? start : replay).strict().parse(raw);
  const { mode } = checkedAccess(parsed);
  if (kind === 'explore') explorationAgent(start.parse(parsed), parsed.strategy !== 'robot');
  const { requestKey = context.requestId, ...input } = parsed;
  return withProject(context, mode, ['observe', 'execute', 'control', ...(input.strategy === 'robot' ? [] : ['external' as const])], `Start ${kind}`,
    (client, projectHandle) => client.call<Task>('task.start', { projectHandle, sessionId: context.session, kind, requestKey, input }, 210000));
}
export function startRobot(input: unknown, context: CommandContext) { return launch('explore', input, context); }
export function replayRobot(input: unknown, context: CommandContext) { return launch('replay', input, context); }
export function controlRobot(command: 'status' | 'pause' | 'resume' | 'stop', taskId: string, context: CommandContext,
  access: DiscoveryAccess = { mode: 'blackbox' }): Promise<RobotSnapshot> {
  const { mode } = checkedAccess(access);
  return withProject(context, mode, command === 'status' ? ['observe'] : ['observe', 'control'], `Robot ${command}`, async (client, projectHandle) => {
    const task = await client.call<Task>('task.snapshot', { projectHandle, taskId });
    if (context.session && context.session !== task.sessionId) throw new CliError('SESSION_MISMATCH', 'This task belongs to another session.', 4);
    if (command === 'status' || ['cancelled', 'completed', 'failed', 'lost'].includes(task.state)) return task;
    const ref = { projectHandle, taskId, runId: task.runId };
    const claim = await client.call<Task>('task.claim', { ...ref, expectedEpoch: task.controlEpoch, operationId: randomUUID() });
    return client.call<Task>(command === 'stop' ? 'task.cancel' : `task.${command}`, { ...ref, expectedEpoch: claim.controlEpoch, operationId: context.requestId });
  });
}

export async function watchRobot(cwd: string, task: RobotSnapshot, notify: (snapshot: RobotSnapshot) => void, signal: AbortSignal) {
  const { connectSharedServer } = await import('./client.js');
  const { openProject } = await import('@fliwright/client');
  let seq = task.seq;
  while (!signal.aborted) {
    const { client } = (await connectSharedServer())!;
    const close = () => client.close();
    signal.addEventListener('abort', close, { once: true });
    try {
      signal.throwIfAborted();
      const projectHandle = await openProject(client, cwd, task.mode, task.mode === 'whitebox' ? ['observe', 'whitebox'] : ['observe'], 'Watch exploration');
      const ref = { projectHandle, taskId: task.taskId, runId: task.runId };
      let wake: (() => void) | undefined;
      let dirty = false;
      let disconnected = false;
      client.on('task.event', () => { dirty = true; wake?.(); });
      client.on('disconnect', () => { disconnected = true; wake?.(); });
      const { snapshot } = await client.call<{ snapshot: RobotSnapshot }>('task.subscribe', { ...ref, afterSeq: seq });
      let current = snapshot;
      while (!signal.aborted && !disconnected) {
        if (current.seq > seq || current.state === 'lost') { seq = current.seq; notify(current); }
        if (['cancelled', 'completed', 'failed', 'lost'].includes(current.state)) return;
        if (!dirty) await new Promise<void>(resolve => { wake = resolve; });
        if (disconnected || signal.aborted) break;
        dirty = false;
        current = await client.call<RobotSnapshot>('task.snapshot', ref);
      }
    } finally { signal.removeEventListener('abort', close); close(); }
  }
}
