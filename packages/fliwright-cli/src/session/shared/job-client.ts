import { externalJobs, isolatedKinds } from '@fliwright/protocol';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { CliError, type CommandContext } from '../../CommandRegistry.js';
import { withProject } from './client.js';

interface JobOptions {
  entry?: string;
  onHomeReset?: () => void;
  onTestProgress?: (value: import('../../VitestProgress.js').TestProgress) => void;
  onDiagnosticProgress?: (value: import('@fliwright/core').TestDiagnosticProgress) => void;
  onRetainedApp?: (app: {sessionId:string}) => void;
  onOutput?: (chunk:string, stream:'stdout'|'stderr') => void;
}
interface Job {
  sessionId: string;
  progress?: (import('../ProjectExecution.js').Progress & {seq:number})[];
  taskId: string;
  runId: string;
  controlEpoch: number;
  state: string;
  result?: unknown;
  error?: {code: string; message: string; exitCode: number};
}
export const commands = new Set<string>(isolatedKinds);
export async function sharedJob(kind: string, input: Record<string,unknown>, context: CommandContext, options: JobOptions = {}) {
  context.signal.throwIfAborted();
  if ((input.mode === 'whitebox' && input.trustProject !== true) || (['discover.index','map.impact'].includes(kind) && input.mode !== 'whitebox')) throw new CliError('DISCOVERY_MODE_DENIED','Whitebox access requires --trust-project.',2);
  const mode = input.mode === 'whitebox' && input.trustProject === true ? 'whitebox' : 'blackbox';
  if (kind === 'explore.review' && mode !== 'whitebox') throw new CliError('DISCOVERY_MODE_DENIED', 'Whitebox access requires --trust-project.', 2);
  if (kind === 'explore.review' && input.shareResults && !input.agent) throw new CliError('INVALID_INPUT', 'Choose an explicit --agent.', 2);
  const connection = new AbortController();
  return withProject({...context, signal: connection.signal}, mode, ['observe','execute','control','write', ...(externalJobs.has(kind) || (kind === 'explore.plan' && input.shareSource) || (kind === 'init' && input.install !== false) ? ['external' as const] : [])], kind, async (client, projectHandle) => {
    const source = options.entry ? 'VS Code' : process.env.CODEX_THREAD_ID ? 'Codex' : process.env.CLAUDECODE === '1' ? 'Claude Code' : 'CLI';
    let task = await client.call<Job>('task.start',{projectHandle,source,kind,input,sessionId:context.session,requestKey:context.requestId},60000);
    const ref = { projectHandle, taskId: task.taskId, runId: task.runId };
    let cancel: Promise<unknown> | undefined;
    const abort = () => {
      cancel ??= client.call('task.cancel', { ...ref, expectedEpoch:task.controlEpoch, operationId:randomUUID() },5000).catch(()=>{});
    };
    context.signal.addEventListener('abort',abort,{once:true});
    try {
      if (context.signal.aborted) abort();
      let seq = 0;
      const notify = () => {
        for (const event of task.progress ?? []) {
          if (event.seq <= seq) continue;
          seq = event.seq;
          if (event.type === 'homeReset') options.onHomeReset?.();
          else if (event.type === 'test') options.onTestProgress?.(event.value as import('../../VitestProgress.js').TestProgress);
          else if (event.type === 'diagnostic') options.onDiagnosticProgress?.(event.value as import('@fliwright/core').TestDiagnosticProgress);
          else if (event.type === 'stdout' || event.type === 'stderr') options.onOutput?.(String(event.value), event.type);
        }
      };
      let wake: (() => void) | undefined;
      client.on('task.event',()=>wake?.());
      if (!['completed','failed','cancelled','lost'].includes(task.state)) {
        task = (await client.call<{snapshot: Job}>('task.subscribe',ref)).snapshot;
      }
      while (!['completed','failed','cancelled','lost'].includes(task.state)) {
        notify();
        if (cancel) { await cancel; context.signal.throwIfAborted(); }
        await Promise.race([delay(input.editor ? 250 : 1000,undefined,{ref:false}),new Promise<void>(resolve=>{wake=resolve;})]);
        task = await client.call<Job>('task.snapshot',ref);
      }
      context.signal.throwIfAborted();
      notify();
      const retainedSessionId = (task.result as {retainedSessionId?:string} | undefined)?.retainedSessionId;
      if (retainedSessionId) options.onRetainedApp?.({sessionId:retainedSessionId});
      if (task.error) throw new CliError(task.error.code,task.error.message,task.error.exitCode,task.result);
      if (task.state !== 'completed') throw new CliError('OUTCOME_UNKNOWN','Inspect the original task before retrying.',4);
      if (kind === 'init') {
        const { output, result } = task.result as { output: string; result: unknown };
        context.onOutput?.(output);
        return result;
      }
      return task.result;
    } finally { context.signal.removeEventListener('abort',abort); }
  }, options.entry);
}
