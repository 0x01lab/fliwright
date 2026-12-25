import type { RunObservation } from '../RunObservation.js';
import { selectSession } from './sessions.js';
import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Project } from '@fliwright/server';
import { externalJobs, sessionJobs, isolatedKinds, RpcError, type Params } from '@fliwright/protocol';
import { alive } from '@fliwright/server';
import { CliError } from '../../CommandRegistry.js';
import { sessionRequest, sessionOpenCommand, readSession } from '../client.js';
import { digest, save, load, publication } from '../RecordingStore.js';
import { getRecording, recordings } from './recordings.js';

export const jobKinds = new Set<string>(isolatedKinds);
const terminal = new Set(['completed','cancelled','failed','lost']);
interface Job {
  retained?: boolean; taskId: string; runId: string; sessionId: string; generation: string; kind: string; signature: string;
  state: string; seq: number; owner?: string; instance: string; epoch: number; grant?: string;
  progress?: unknown[];
  source?: string;
  observation?: RunObservation;
  sessionDeviceId?: string;
  result?: unknown; error?: { code: string; exitCode: number; message: string };
  receipts: Array<{ operationId: string; signature: string; result: Params }>;
}
const queues = new Map<string, Promise<unknown>>();
async function serial<T>(key: string, work: () => Promise<T>) {
  const next = (queues.get(key) ?? Promise.resolve()).then(work, work);
  queues.set(key, next);
  try { return await next; } finally { if (queues.get(key) === next) queues.delete(key); }
}
export async function isolatedProjectRead(project: Project, command: 'tests.catalog' | 'project.config', input: Params, signal: AbortSignal) {
  const { cwd } = project;
  const { sessionId } = await sessionOpenCommand({ cwd, offline: true }, signal);
  const operationId = randomUUID();
  try {
    return await sessionRequest(cwd, sessionId, { type: 'execute', operationId, command, input }, signal);
  } finally {
    if (signal.aborted) await sessionRequest(cwd, sessionId, { type: 'cancel', operationId }, AbortSignal.timeout(2000)).catch(() => {});
    await sessionRequest(cwd, sessionId, { type: 'close' }, AbortSignal.timeout(5000)).catch(() => {});
  }
}
export async function launchJob(root: string, project: Project, instance: string, kind: string, key: string, input: Params, targetSession: string | undefined,
  source: string | undefined, register: (sessionId: string, taskId: string, directory: string) => Promise<void>) {
  const { cwd } = project;
  const taskId = digest(JSON.stringify([project.projectId,project.runtimeRoot,project.mode,'job',key]));
  const directory = join(root,'jobs',taskId);
  const path = join(directory,'job.json');
  const signature = digest(JSON.stringify([kind,targetSession,input]));
  return serial(path, async () => {
    const previous = await load<Job>(path).catch(error => { if (error.code !== 'ENOENT') throw new RpcError('OUTCOME_UNKNOWN'); });
    if (previous) {
      if (signature !== previous.signature) throw new RpcError('REQUEST_CONFLICT');
      return previous;
    }
    if ((input.trustProject || input.mode === 'whitebox') && project.mode !== 'whitebox') throw new RpcError('TRUST_REQUIRED');
    let sessionDeviceId = typeof input.deviceId === 'string' ? input.deviceId : undefined;
    // Vitest and script jobs run in isolated processes. Resolve their transport only here.
    if ((kind === 'run' || kind === 'script') && !input.deviceId && !input.vmUrl) {
      const selected = await selectSession(cwd, { sessionId: targetSession });
      if (selected) {
        if ((selected.activeTaskIds as string[] | undefined)?.length) throw new RpcError('RESOURCE_BUSY');
        if (typeof selected.deviceId === 'string') sessionDeviceId = selected.deviceId;
        input = { ...input, vmUrl: selected.endpoint };
        targetSession = undefined;
      }
    } else if ((kind === 'run' || kind === 'script') && typeof input.vmUrl === 'string' && !input.deviceId) {
      // Only use the exact endpoint of a unique connected project session. A bare URL need not be a simulator.
      const selected = await selectSession(cwd, { vmUrl: input.vmUrl }).catch(() => undefined);
      if (typeof selected?.deviceId === 'string') sessionDeviceId = selected.deviceId;
    } else if (!targetSession && !input.vmUrl && !input.deviceId && sessionJobs.has(kind) && !kind.startsWith('tdd.')) {
      targetSession = (await selectSession(cwd))?.sessionId;
    }
    if (kind === 'tdd.start' && !targetSession) throw new RpcError('SESSION_REQUIRED', 2);
    if (targetSession && kind !== 'recording.verify' && !sessionJobs.has(kind) && !['explore.path','explore.delegate','explore.review'].includes(kind)) throw new RpcError('INVALID_INPUT', 2);
    if (targetSession && (input.vmUrl || input.deviceId)) throw new RpcError('INVALID_INPUT', 2);
    const external = externalJobs.has(kind) || (kind === 'explore.plan' && input.shareSource === true);
    if ((external || (kind === 'init' && input.install !== false)) && !project.permissions.includes('external')) throw new RpcError('TRUST_REQUIRED');
    if (['discover.index','map.impact'].includes(kind) && project.mode !== 'whitebox') throw new RpcError('TRUST_REQUIRED');
    if ((kind.startsWith('flow.') || kind === 'init' || kind === 'generate-test' || kind === 'map.rebuild') && !project.permissions.includes('write')) throw new RpcError('TRUST_REQUIRED');
    if (kind.startsWith('artifacts.') && !project.permissions.includes('write')) throw new RpcError('TRUST_REQUIRED');
    if (kind === 'recording.verify') {
      const options = z.object({
        recordingId: z.string().min(1), revision: z.string().min(1), scenario: z.string().min(1),
        scenarioFingerprint: z.string().min(1), contentFingerprint: z.string().min(1), vmUrl: z.string().min(1).optional(),
        mode: z.enum(['script','test']), testName: z.string().optional(), homeRoute: z.string().optional(),
        resetToHomeBeforeEach: z.boolean().optional(),
      }).strict().parse(input);
      const entries = await recordings(root,project);
      const recording = await getRecording(entries,options.recordingId);
      if (options.revision !== recording.revision) throw new RpcError('REVISION_CONFLICT');
      const entry = entries.find(item => item.taskId === options.recordingId)!;
      await publication(entry.directory, options.recordingId);
      const vmUrl = options.vmUrl ?? (await sessionRequest(cwd,targetSession ?? entry.sessionId,{type:'status'},AbortSignal.timeout(5000)) as Params).endpoint;
      if (!vmUrl) throw new RpcError('SESSION_UNAVAILABLE');
      input = { ...options, vmUrl, capture: { recording: recording.recording, artifactDirectory: recording.artifactDirectory,
        selectors: recording.selectors }, checkpoints: 'checkpoints' in recording ? recording.checkpoints : undefined };
    }
    await mkdir(directory,{recursive:true,mode:0o700});
    const retained = Boolean(targetSession && sessionJobs.has(kind));
    if (targetSession) await readSession(cwd, targetSession);
    const sessionId = retained ? targetSession! : (await sessionOpenCommand({ cwd, offline:true, external }, AbortSignal.timeout(30000))).sessionId;
    const { generation } = await readSession(cwd,sessionId);
    const job: Job = { source, sessionDeviceId, retained, taskId, runId:taskId, kind, sessionId, generation, signature, state:'running', seq:1,
      owner:project.permissions.includes('control') ? project.projectHandle : undefined, instance, epoch:1, grant:project.grantId, receipts:[] };
    try {
      await save(path,job);
      await register(sessionId,taskId,directory);
    } catch (error) { if (!retained) await sessionRequest(cwd,sessionId,{type:'close'}).catch(()=>{}); throw error; }
    const finish = async (result: unknown, error?: unknown) => serial(path, async () => {
      const current = await load<Job>(path);
      if (terminal.has(current.state)) return;
      current.seq++;
      current.state = error instanceof CliError && error.code === 'CANCELLED' ? 'cancelled' : error ? 'failed' : 'completed';
      if (error) current.error = error instanceof CliError ? {code:error.code,exitCode:error.exitCode,message:error.message} : {code:'OUTCOME_UNKNOWN',exitCode:4,message:'Worker disconnected'};
      current.result = error instanceof CliError ? error.data : result;
      const status = await sessionRequest(cwd,sessionId,{type:'status',operationId:taskId,includeObservation:true},AbortSignal.timeout(2000)).catch(()=>undefined) as Params | undefined;
      current.progress = status?.progress as unknown[] | undefined;
      current.observation = (status?.observation as RunObservation | undefined) ?? current.observation;
      await save(path,current);
      if (!retained && !(current.result as Params)?.retainedSessionId) await sessionRequest(cwd,sessionId,{type:'close'},AbortSignal.timeout(5000)).catch(()=>{});
    });
    void sessionRequest(cwd,sessionId,{type:'execute',operationId:taskId,command:kind,input,targetSession,deviceId:sessionDeviceId})
      .then(value=>finish(value),error=>finish(undefined,error)).catch(()=>{});
    return job;
  });
}
export async function jobControl(project:Project, instance:string, directory:string, method:string, params:Params) {
  const path = join(directory,'job.json');
  return serial(path,async () => {
    const job = await load<Job>(path);
    const handle = project.permissions.includes('control') ? project.projectHandle : undefined;
    const view = ():Params => {
      const {owner,instance:ignored,signature,grant,receipts,epoch,retained,observation,sessionDeviceId,source,...value} = job;
      if (params.view === 'observation') {
        const {taskId, runId, sessionId, kind, seq, state} = job;
        const {steps,deviceId,...counts} = observation ?? {};
        const details = project.permissions.includes('execute') ? { steps, title: steps?.at(-1)?.title, deviceId: deviceId ?? sessionDeviceId } : {};
        return {taskId, runId, sessionId, kind, seq, state, source, ...counts, ...details};
      }
      if (!project.permissions.includes('execute')) { delete value.progress; delete value.result; delete value.error; }
      const allowedActions = !handle || terminal.has(job.state) || job.state === 'stopping' ? [] : owner === handle ? ['task.cancel','task.release'] : owner ? [] : ['task.claim'];
      return {...value, controlEpoch:epoch, allowedActions};
    };
    if (job.instance !== instance) {
      job.owner = undefined; job.instance = instance; job.epoch++; job.seq++;
      await save(path,job);
    }
    if (!terminal.has(job.state)) {
      const worker = await readSession(project.cwd,job.sessionId).catch(() => undefined);
      if (!worker || worker.generation !== job.generation || !alive(worker.pid)) {
        job.state = 'lost'; job.seq++;
        job.error = {code:'OUTCOME_UNKNOWN',message:'Worker unavailable',exitCode:4};
        await save(path,job);
      }
    }
    if (method === 'task.snapshot') {
      if (!terminal.has(job.state)) {
        const status = await sessionRequest(project.cwd,job.sessionId,{type:'status',operationId:job.taskId,includeObservation:true},AbortSignal.timeout(2000)).catch(()=>undefined) as Params | undefined;
        const observation = status?.observation as RunObservation | undefined;
        const progress = Array.isArray(status?.progress) ? status.progress : undefined;
        if ((observation && observation.revision !== job.observation?.revision) ||
            (progress && progress.at(-1)?.seq !== (job.progress?.at(-1) as Params)?.seq)) {
          if (observation) job.observation = observation;
          if (progress) job.progress = progress;
          job.seq++;
          await save(path,job);
        }
        if (status && ['failed','cancelled','succeeded'].includes(String(status.state))) {
          job.state = status.state === 'succeeded' ? 'completed' : String(status.state);
          job.result = status.data; job.error = status.error as Job['error']; job.seq++;
          await save(path,job);
          if (!job.retained && !(job.result as Params)?.retainedSessionId) await sessionRequest(project.cwd,job.sessionId,{type:'close'},AbortSignal.timeout(2000)).catch(()=>{});
        }
      }
      return view();
    }
    if (method === 'disconnect' || method === 'revoke') {
      if (method === 'revoke' && job.grant === project.grantId && !terminal.has(job.state)) {
        await sessionRequest(project.cwd,job.sessionId,{type:'cancel',operationId:job.taskId});
        job.state = 'stopping'; job.seq++;
      }
      if (handle && job.owner === handle) { job.owner = undefined; job.epoch++; job.seq++; }
      await save(path,job); return view();
    }
    const operationId = String(params.operationId);
    const signature = digest(JSON.stringify([method,params.runId,params.expectedEpoch]));
    const previous = job.receipts.find(item=>item.operationId === operationId);
    if (previous) {
      if (previous.signature !== signature) throw new RpcError('REQUEST_CONFLICT');
      return previous.result;
    }
    if (params.expectedEpoch !== job.epoch) throw new RpcError('STALE_CONTROL');
    if (!(view().allowedActions as string[]).includes(method)) throw new RpcError('ACTION_UNAVAILABLE');
    if (method === 'task.cancel') {
      job.state = 'stopping';
      await save(path, job);
      await sessionRequest(project.cwd,job.sessionId,{type:'cancel',operationId:job.taskId});
      job.state = 'stopping';
    } else { job.owner = method === 'task.claim' ? handle : undefined; job.epoch++; }
    job.seq++;
    const result = view(); job.receipts.push({operationId,signature,result});
    await save(path,job); return result;
  });
}
