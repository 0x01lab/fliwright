import { acquireSession, discoverDevice, selectSession, register } from './sessions.js';
import { selectRunDevice } from '../../RunPlatform.js';
import { normalizeVmServiceUrl, verifyVmServiceEndpoint } from '@fliwright/core';
import { DeviceDiscovery } from '@fliwright/devices';
import { decide } from './proposal.js';
import { ProjectResources, ResourceError, writeResource } from './resources.js';
import { LiveMap } from './live-map.js';
import { runAppMap } from '@fliwright/core';
import { jobControl, jobKinds, isolatedProjectRead, launchJob } from './jobs.js';
import { robotDirectory, withRuntimeRoot } from '@fliwright/core';
import { discoveryWorkspace } from '../../commands/discovery-access.js';
import { z } from 'zod';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { mkdir, readdir, readFile, stat } from 'node:fs/promises';
import { serverDirectory, serverLocations } from '@fliwright/client';
import { alive, startServer, type DeviceActivity, type Project, type Runtime } from '@fliwright/server';
import { executeDomain, readImage } from './domain.js';
import { isProfile, isDomain, parseInput, RpcError, type Method, type Params } from '@fliwright/protocol';
import { CliError } from '../../CommandRegistry.js';
import { DEVICE_START_TIMEOUT_MS, SESSION_PACKAGE_VERSION, SESSION_VERSION, sessionOpenCommand, sessionListCommand, readSession, sessionDirectory, sessionRequest } from '../client.js';
import { readRecord, replay, start, submit, taskId as robotId, type RobotSnapshot } from '../RobotSession.js';
import type { Authority } from '../TaskControl.js';

import { recordings, startRecording, recordingControl, readArtifact, getRecording, updateRecording } from './recordings.js';

const [root, endpoint, scope] = process.argv.slice(2);
const locations = scope === '--global' ? await serverLocations(serverDirectory(), true) : [{ root, endpoint }];
if (locations[0].root !== root || locations[0].endpoint !== endpoint) throw new RpcError('INVALID_SERVER_DIRECTORY');
process.env.FLIWRIGHT_SERVER_DIR = root;
const index = join(root, 'tasks');
const terminal = new Set(['cancelled', 'completed', 'failed', 'lost']);
interface Entry {
  projectId: string; runtimeRoot?: string; cwd: string; mode: string; sessionId: string; generation: string; pid: number;
  taskId?: string; directory?: string; kind?: string; created: number;
}
type WorkerEntry = Pick<Entry, 'cwd' | 'runtimeRoot' | 'sessionId' | 'generation' | 'pid'>;
async function records() {
  await mkdir(index, { recursive: true, mode: 0o700 });
  return Promise.all((await readdir(index)).filter(name => name.endsWith('.json')).map(async name =>
    JSON.parse(await readFile(join(index, name), 'utf8')) as Entry));
}
function page(items: Params[], project: Project, params: Params) {
  const { cursor, limit = 50, projectHandle, ...query } = params;
  const digest = createHash('sha256').update(JSON.stringify([project.projectId, project.permissions, project.mode, query, items.map(i => [i.taskId, i.sessionId, i.seq, i.generation])])).digest('hex');
  const offset = cursor ? Number(String(cursor).split('.')[0]) : 0;
  if (cursor && (cursor !== `${offset}.${digest}` || !Number.isSafeInteger(offset) || offset < 0)) throw new RpcError('CURSOR_EXPIRED');
  const end = offset + Number(limit);
  return { items: items.slice(offset, end), nextCursor: end < items.length ? `${end}.${digest}` : undefined };
}
async function sessionView(project: Project, value: Params) {
  // A retained worker may have attached before its device became discoverable.
  let deviceName = value.deviceName;
  if (typeof value.deviceId === 'string' && (!deviceName || deviceName === value.deviceId)) {
    deviceName = (await discoverDevice(value.deviceId))?.name ?? value.deviceId;
  }
  const { sessionId, generation, connected, activeTaskIds = [], leaseScope = 'none', pid, operations } = value;
  const state = !generation ? 'recovering' : (activeTaskIds as string[]).length ? 'busy' : 'ready';
  return { projectId: project.projectId, sessionId, generation, state: connected === false ? 'lost' : state, connected, deviceId: value.deviceId, deviceName, platform: value.platform, appName: value.appName, activeTaskIds, leaseScope, pid, operations, ...(value.tdd && project.permissions.includes('execute') ? { hasTdd:true } : {}) };
}
class LocalRuntime implements Runtime {
  hasDeviceSession(project: Project, deviceId: string) {
    return withRuntimeRoot(project.runtimeRoot, async () => !!await selectSession(project.cwd, { deviceId }));
  }
  private maps = new Map<string, LiveMap>();
  watchMap(project: Project, changed: () => void) {
    if (this.maps.has(project.projectHandle) || this.releasedHandles.has(project)) return;
    const map = withRuntimeRoot(project.runtimeRoot, () => new LiveMap(project.cwd, changed));
    this.maps.set(project.projectHandle, map);
  }
  private watches = new Map<string,Map<string,{sessionId:string;key:string}>>();
  constructor(private instanceId: string) {}
  listSimulators() {
    return new DeviceDiscovery().scan({ simulatorsOnly: true });
  }
  private activityRead?: Promise<DeviceActivity[]>;
  private readonly observedWorkers = new Map<string, WorkerEntry[]>();
  deviceActivities() {
    return this.activityRead ??= this.readDeviceActivities().finally(() => { this.activityRead = undefined; });
  }
  private async readDeviceActivities(): Promise<DeviceActivity[]> {
    const sessions = new Map<string, WorkerEntry>();
    for (const entry of await records()) if (alive(entry.pid)) sessions.set(entry.sessionId, entry);
    for (const [project, workers] of this.observedWorkers) {
      const live = workers.filter(worker => alive(worker.pid));
      if (live.length) this.observedWorkers.set(project, live);
      else this.observedWorkers.delete(project);
      for (const worker of live) if (!sessions.has(worker.sessionId)) sessions.set(worker.sessionId, worker);
    }
    const results = await Promise.allSettled([...sessions.values()].map(entry => withRuntimeRoot(entry.runtimeRoot, async () => {
      const status = await sessionRequest(entry.cwd, entry.sessionId, { type: 'status' }, AbortSignal.timeout(1000)) as {
        generation: string; connected: boolean; leaseScope: string; deviceId?: string; automationDeviceIds?: string[];
        activeTaskIds?: string[];
      };
      if (status.generation !== entry.generation) return [];
      const activities: DeviceActivity[] = (status.automationDeviceIds ?? []).map(deviceId => ({ deviceId, activity: 'automation' }));
      if (status.connected && status.leaseScope !== 'none' && status.deviceId) {
        activities.push({ deviceId: status.deviceId, activity: status.activeTaskIds?.length ? 'automation' : 'session' });
      }
      return activities;
    })));
    return results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
  }
  async status() {
    const sessions = new Map<string, Entry>();
    for (const entry of await records()) if (alive(entry.pid)) sessions.set(entry.sessionId, entry);
    let activeCount = 0;
    let retainedCount = 0;
    await Promise.all([...sessions.values()].map(({ cwd, sessionId, runtimeRoot }) => withRuntimeRoot(runtimeRoot, async () => {
      // Task history outlives the worker. A reused PID alone cannot identify a retained session.
      try {
        await stat(join(sessionDirectory(cwd, sessionId), 'control.json'));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw error;
      }
      retainedCount++;
      try {
        const status = await sessionRequest(cwd, sessionId, { type: 'status' }, AbortSignal.timeout(1000)) as { activeTaskIds: string[]; operations: string[] };
        activeCount += status.activeTaskIds.length + status.operations.length;
      } catch { activeCount++; }
    })));
    return { activeCount, retainedCount };
  }
  private authority(project: Project): Authority {
    return { projectId: project.projectId, instanceId: this.instanceId, descriptor: join(root, 'instance.json'), expiresAt: project.expiresAt,
      handle: project.permissions.includes('control') ? project.projectHandle : undefined, grantId: project.grantId };
  }
  private async rebuild(project: Project, requested?: string) {
    if (requested && !robotId.safeParse(requested).success) return;
    const workspace = await discoveryWorkspace(project.cwd, { mode: project.mode, trustProject: project.mode === 'whitebox' });
    const directory = await robotDirectory(workspace);
    const ids = requested ? [requested] : (await readdir(directory)).filter(name => /^[a-f0-9]{64}\.json$/.test(name)).map(name => name.slice(0, -5));
    for (const id of ids) {
      const record = await readRecord(directory, id);
      if (!record || record.snapshot.mode !== project.mode || record.snapshot.taskId !== id) continue;
      const journal = await readFile(join(directory, `${id}.control.json`), 'utf8').catch(() => undefined);
      if (!journal) continue;
      const { descriptor, projectId } = JSON.parse(journal);
      if (descriptor !== join(root, 'instance.json') || projectId !== project.projectId) continue;
      const worker = await readSession(project.cwd, record.sessionId).catch(() => undefined);
      if (!worker) continue;
      await register(project, record.sessionId, id, directory, record.snapshot.scope === 'replay' ? 'replay' : 'explore');
    }
  }
  private async tasks(project: Project) {
    const captures = await recordings(root, project);
    const entries: Entry[] = captures.map(entry => ({ ...entry, projectId: project.projectId, cwd: project.cwd, mode: project.mode, runtimeRoot: project.runtimeRoot }));
    return entries.concat((await records()).filter(item => item.kind !== 'recording' && item.taskId && item.projectId === project.projectId && item.mode === project.mode && item.runtimeRoot === project.runtimeRoot))
      .sort((a, b) => a.created - b.created || a.taskId!.localeCompare(b.taskId!));
  }
  // Completed runs are immutable. Keep their small summaries out of the job/artifact read loop.
  private readonly finishedRuns = new Map<string, Params & { state: string }>();
  private readonly catalogs = new Map<string, Set<AbortController>>();
  private readonly sessionMutations = new Map<string, number>();
  private readonly releasedHandles = new WeakSet<Project>();
  private tddOwners = new Map<string, {handle:string;generation:string;operationId:string}>();
  async release(project: Project, revoke: boolean) {
    this.releasedHandles.add(project);
    this.maps.get(project.projectHandle)?.close();
    this.maps.delete(project.projectHandle);
    for (const [key,owner] of this.tddOwners) if (owner.handle === project.projectHandle) this.tddOwners.delete(key);
    for (const request of this.catalogs.get(project.projectHandle) ?? []) request.abort();
    const subscriptions = this.watches.get(project.projectHandle);
    this.watches.delete(project.projectHandle);
    if (subscriptions) await Promise.allSettled([...subscriptions.values()].map(({sessionId,key}) =>
      withRuntimeRoot(project.runtimeRoot,()=>executeDomain(root,project,'state.unwatch',{sessionId,input:{key,handle:project.projectHandle}},AbortSignal.timeout(5000)))));
    if (!project.permissions.includes('control') && !revoke) return [];
    const pending: string[] = [];
    await Promise.all((await this.tasks(project)).map(async entry => {
      if (!alive(entry.pid)) return;
      try { await withRuntimeRoot(project.runtimeRoot, () => this.control(project, entry, revoke ? 'revoke' : 'disconnect', {})); }
      catch { if (revoke) pending.push(entry.taskId!); }
    }));
    return pending;
  }
  private async control(project: Project, entry: Entry, method: string, params: Params) {
    const { taskId, directory, sessionId, generation, kind } = entry;
    if (params.runId && params.runId !== taskId) throw new RpcError('RUN_MISMATCH');
    if (method === 'task.resume' || method === 'task.pause') {
      const workspace = await discoveryWorkspace(project.cwd, { mode: project.mode, trustProject: project.mode === 'whitebox' });
      if (await robotDirectory(workspace) !== directory) throw new RpcError('TASK_UNAVAILABLE');
    }
    const control = { ...this.authority(project), method, runId: taskId, operationId: params.operationId, expectedEpoch: params.expectedEpoch };
    if (kind && jobKinds.has(kind)) return jobControl(project, this.instanceId, directory!, method, params) as Promise<Params & { state: string }>;
    if (kind === 'recording') return recordingControl(project, entry, directory!, { ...this.authority(project), method, runId: taskId!, operationId: params.operationId as string, expectedEpoch: params.expectedEpoch as number });
    if (method === 'recording.finish') throw new RpcError('ACTION_UNAVAILABLE');
    let state = 'recovering';
    try {
      const current = await readSession(project.cwd, sessionId);
      if (current.generation !== generation) throw new RpcError('SESSION_VERSION_MISMATCH');
      const value = await sessionRequest(project.cwd, sessionId, { type: 'robot', command: 'status', taskId, mode: project.mode, control }, AbortSignal.timeout(3000)) as RobotSnapshot;
      return { ...value, kind };
    } catch (error) {
      if (error instanceof CliError && error.code === 'SESSION_VERSION_MISMATCH') state = 'incompatible';
      else if (!(error instanceof CliError) || !['SESSION_DISCONNECTED', 'SESSION_UNAVAILABLE', 'TASK_UNAVAILABLE'].includes(error.code)) throw error;
    }
    const record = await readRecord(directory!, taskId!);
    if (!record) throw new RpcError('OUTCOME_UNKNOWN');
    const { snapshot } = record;
    const journal = JSON.parse(await readFile(join(directory!, `${taskId}.control.json`), 'utf8'));
    if (method !== 'task.snapshot') {
      const receipt = journal.receipts.find(([id]: [string]) => id === params.operationId)?.[1];
      if (receipt && receipt.signature !== JSON.stringify([method, taskId, params.expectedEpoch])) throw new RpcError('REQUEST_CONFLICT');
      if (receipt?.result) return { ...receipt.result, sessionId, kind, allowedActions: [] };
      throw new RpcError('OUTCOME_UNKNOWN');
    }
    if (terminal.has(snapshot.state)) state = snapshot.state;
    else if (!alive(entry.pid)) state = 'lost';
    return { ...snapshot, kind, sessionId, state, ...(state === 'lost' && { reason: 'session-unavailable' }), seq: snapshot.seq + journal.epoch, controlEpoch: journal.epoch, allowedActions: [] };
  }
  async execute(project: Project, method: Method, params: Params): Promise<unknown> {
    const id = typeof params.sessionId === 'string' ? params.sessionId : undefined;
    const mutation = id && (method === 'session.close' || method === 'session.reconnect' || method === 'operation.cancel'
      || method === 'task.start' || (method.startsWith('tdd.') && !['tdd.status','tdd.takeOver'].includes(method)));
    if (mutation) {
      const owner = this.tddOwners.get(id);
      if (owner && owner.handle !== project.projectHandle) throw new RpcError('RESOURCE_BUSY');
      this.sessionMutations.set(id, (this.sessionMutations.get(id) ?? 0) + 1);
    }
    try { return await withRuntimeRoot(project.runtimeRoot, () => this.dispatch(project, method, params)); }
    catch (error) {
      if (method.startsWith('explore.notebook.') && error instanceof Error) {
        const safe = error.message.match(/Unknown location|different resource|Unknown resource target|INVALID_EXPLORATION_STATE|EXPLORATION_(PAUSED|STOPPED|COMPLETED)/)?.[0];
        if (safe) throw new RpcError(safe, 2);
      }
      if (error instanceof CliError) throw new RpcError(error.code, error.exitCode, ['MAP_REVIEW_BLOCKED','VALIDATION_FAILED','ENVIRONMENT_INVALID'].includes(error.code) ? error.data : undefined);
      if (method === 'map.coverage' && error instanceof Error && error.message.includes('Incomparable')) throw new RpcError('INCOMPARABLE_COVERAGE', 3);
      if (error instanceof ResourceError) throw new RpcError(error.message);
      if (error instanceof z.ZodError) throw new RpcError('INVALID_INPUT', 2);
      throw error;
    } finally {
      if (mutation) {
        const remaining = this.sessionMutations.get(id)! - 1;
        if (remaining) this.sessionMutations.set(id, remaining);
        else this.sessionMutations.delete(id);
      }
    }
  }
  private async dispatch(project: Project, method: Method, params: Params) {
    const { cwd } = project;
    const signal = AbortSignal.timeout(180000);
    if (method === 'proposal.approve' || method === 'proposal.discard') {
      const entry = (await this.tasks(project)).find(item => item.kind === 'proposal' && item.taskId === params.taskId);
      if (!entry?.directory) throw new RpcError('TASK_UNAVAILABLE');
      return decide(root, entry.directory, project, method, params);
    }
    if (method === 'map.preview' || method === 'map.apply' || method === 'map.discard') {
      const data = params.input as Record<string, unknown>;
      if ('selection' in data || 'previewId' in data) {
        const selection = z.object({contextKey:z.string().min(1), selection:z.array(z.string().min(1)).nonempty()});
        const request = method === 'map.apply' ? {command:'approve' as const, ...z.object({ previewId:z.string().min(1), approved:z.literal(true) }).strict().parse(data)} :
          method === 'map.preview' ? {command:'preview' as const,...selection.extend({confirmRetirement:z.boolean().optional()}).strict().parse(data)} :
          {command:'discard' as const,...selection.strict().parse(data)};
        const result = await runAppMap(cwd,request,signal,{mode:project.mode,trustProject:true});
        if ('status' in result && result.status === 'blocked' && 'reason' in result) throw new RpcError(String(result.reason));
        return result;
      }
    }
    if (method === 'map.live') {
      const map = this.maps.get(project.projectHandle);
      if (!map) throw new RpcError('INVALID_PROJECT_HANDLE');
      return map.read();
    }
    if (method === 'map.snapshot') return runAppMap(cwd, { command: 'snapshot',
      inventory: project.mode === 'whitebox' ? await this.maps.get(project.projectHandle)?.read() : undefined }, signal,
      { mode: project.mode, trustProject: project.permissions.includes('execute') });
    if (method === 'resources.write') return writeResource(root, project, parseInput(method,params));
    if (method === 'resources.list' || method === 'resources.read') {
      const resources = new ProjectResources();
      const list = await resources.list(cwd, project.permissions.includes('execute'), params.scriptPatterns as string[] | undefined);
      if (method === 'resources.list') return list;
      const {path,revision} = parseInput(method,params);
      return resources.document(cwd,path,revision);
    }
    if (isProfile(method)) {
      const { projectHandle, sessionId, operationId, ...input } = params;
      if (method.startsWith('state.')) input.handle = project.projectHandle;
      const result = await executeDomain(root, project, method, { sessionId: String(sessionId), operationId: operationId as string, input }, signal);
      if (method === 'state.watch' || method === 'state.unwatch') {
        const items = this.watches.get(project.projectHandle) ?? new Map();
        const key = JSON.stringify([sessionId,input.key]);
        if (method === 'state.watch') items.set(key,{sessionId,key:input.key}); else items.delete(key);
        this.watches.set(project.projectHandle,items);
      }
      if (method === 'ws.calls') return page((result as { items: Params[] }).items, project, params);
      return result;
    }
    if (method === 'tdd.takeOver') {
      const {sessionId,generation,operationId} = parseInput(method,params);
      const status = await sessionRequest(cwd,sessionId,{type:'status'},signal) as Params;
      if (status.generation !== generation) throw new RpcError('STALE_CONTROL');
      if (!status.tdd) throw new RpcError('ACTION_UNAVAILABLE');
      const owner = this.tddOwners.get(sessionId);
      if (owner && owner.generation === generation && owner.handle !== project.projectHandle) throw new RpcError('RESOURCE_BUSY');
      if (this.releasedHandles.has(project) || Date.parse(project.expiresAt) <= Date.now()) throw new RpcError('STALE_CONTROL');
      if (this.sessionMutations.has(sessionId) || (status.operations as string[])?.length || (status.activeTaskIds as string[])?.length) throw new RpcError('RESOURCE_BUSY');
      this.tddOwners.set(sessionId,{generation,operationId,handle:project.projectHandle});
      return sessionView(project,status);
    }
    if (method === 'tdd.status' && params.sessionId) {
      const status = await sessionRequest(cwd,String(params.sessionId),{type:'status'},signal) as Params;
      return { ...await sessionView(project,status), tdd:status.tdd };
    }
    if (method === 'devices.discoverVm') {
      const { ports } = z.object({ ports: z.array(z.number().int().min(1).max(65535)).max(16) }).strict().parse(params.input);
      return Promise.all(ports.map(async port => {
        try {
          const response = await fetch(`http://127.0.0.1:${port}/json/version`, {
            signal: AbortSignal.any([signal, AbortSignal.timeout(1000)]), redirect: 'error',
          });
          if (!response.ok) return null;
          const body = await response.json() as { webSocketDebuggerUrl?: string };
          return normalizeVmServiceUrl(body.webSocketDebuggerUrl ?? `ws://127.0.0.1:${port}/ws`);
        } catch { return null; }
      }));
    }
    if (method === 'devices.select') {
      const { platform, deviceId, sessionId } = z.object({ platform: z.enum(['ios','android']).optional(),
        deviceId: z.string().optional(), sessionId: z.string().optional() }).strict().parse(params.input);
      const vmUrl = sessionId ? (await selectSession(cwd, {sessionId}))?.endpoint as string | undefined : undefined;
      if (vmUrl && platform) {
        const health = await verifyVmServiceEndpoint({ url: vmUrl, source: 'editor', scope: 'developer-workspace',
          kind: 'direct-vm', acquiredAt: new Date().toISOString() }, { signal });
        if (health.status === 'ok' && health.operatingSystem === platform) return {};
      }
      return { deviceId: await selectRunDevice(platform, deviceId, signal) };
    }
    if (isDomain(method) && method !== 'project.config') return executeDomain(root, project, method, parseInput(method, params), signal);
    if (method === 'session.open' || method === 'session.acquire') {
      const { target, options } = parseInput(method, params);
      // Allow discovery to finish before the worker starts its own device deadline.
      const startup = target && 'deviceId' in target && !('vmUrl' in target) ? AbortSignal.timeout(DEVICE_START_TIMEOUT_MS + 15_000) : signal;
      const result = await acquireSession(project, target, options, startup);
      return sessionView(project, result);
    }
    if (method === 'session.list') {
      const { sessions } = await sessionListCommand(cwd);
      const key = JSON.stringify([cwd, project.runtimeRoot]);
      const workers = sessions.flatMap(({ sessionId, generation, pid }: Params): WorkerEntry[] =>
        typeof sessionId === 'string' && typeof generation === 'string' && typeof pid === 'number'
          ? [{ cwd, runtimeRoot: project.runtimeRoot, sessionId, generation, pid }] : []);
      if (workers.length) this.observedWorkers.set(key, workers);
      else this.observedWorkers.delete(key);
      return page(await Promise.all(sessions.map(session => sessionView(project, session))), project, params);
    }
    if (method === 'session.detach') return { detached: true };
    if (method.startsWith('session.') || method.startsWith('operation.')) {
      const type = method === 'operation.get' ? 'status' : method === 'operation.cancel' ? 'cancel' : method.slice(8);
      const sessionId = String(params.sessionId);
      const value = await sessionRequest(cwd, sessionId, { type, operationId: method === 'operation.get' ? params.operationId : params.targetOperationId,
        keepAlive: method === 'session.status' && project.permissions.includes('execute'), keepAppAlive: params.keepAppAlive }, signal) as Params;
      if (method === 'session.status' || method === 'session.reconnect') return sessionView(project, { ...value, sessionId, generation: (await readSession(cwd, sessionId)).generation });
      return value;
    }
    if (method === 'artifact.read' && String(params.artifactRef).startsWith('image-')) return readImage(root, project, parseInput(method, params));
    if (method === 'artifact.read') return readArtifact(await recordings(root, project), parseInput(method, params));
    if (method === 'recording.update') return updateRecording(await recordings(root, project), parseInput(method, params));
    if (method === 'recording.get') return getRecording(await recordings(root, project), String(params.recordingId));
    if (method === 'tests.catalog' || method === 'project.config') {
      const handle = project.projectHandle;
      const active = this.catalogs.get(handle) ?? new Set<AbortController>();
      const request = new AbortController();
      active.add(request);
      this.catalogs.set(handle, active);
      try {
        const input = params.selection ? { selection: params.selection } : { patterns: params.patterns ?? [params.pattern] };
        return await isolatedProjectRead(project, method, method === 'project.config' ? {} : input, AbortSignal.any([request.signal, signal]));
      } finally {
        active.delete(request);
        if (!active.size) this.catalogs.delete(handle);
      }
    }
    if (method === 'task.start' && jobKinds.has(String(params.kind))) {
      const { kind, requestKey, input, sessionId, source } = parseInput(method, params);
      const job = await launchJob(root, project, this.instanceId, kind, requestKey, input, sessionId, source,
        (id, taskId, directory) => register(project, id, taskId, directory, kind));
      return jobControl(project, this.instanceId, join(root, 'jobs', job.taskId), 'task.snapshot', {});
    }
    if (method === 'task.start' && params.kind === 'recording') {
      const entry = await startRecording(root, project, parseInput(method, params), this.authority(project), signal);
      if (alive(entry.pid)) await register(project, entry.sessionId, entry.taskId, entry.directory, entry.kind);
      return this.control(project, { ...entry, cwd, mode: project.mode, projectId: project.projectId }, 'task.snapshot', {});
    }
    if (method === 'task.start') {
      const { requestKey, kind, input, sessionId } = parseInput(method, params);
      if ('requestKey' in input || input.mode !== project.mode) throw new RpcError('INVALID_INPUT', 2);
      if (input.strategy && input.strategy !== 'robot' && !project.permissions.includes('external')) throw new RpcError('TRUST_REQUIRED');
      const value = { ...input, requestKey, trustProject: project.mode === 'whitebox' || undefined };
      const parsed = kind === 'explore' ? start.strict().parse(value) : { ...replay.strict().parse(value), scope: 'replay' as const };
      const acquire = async () => (await acquireSession(project, {vmUrl: parsed.vmUrl, deviceId: parsed.deviceId}, {}, signal)).sessionId;
      if (sessionId && (parsed.vmUrl || parsed.deviceId)) throw new RpcError('INVALID_INPUT', 2);
      const task = await submit({ ...parsed, vmUrl: undefined, deviceId: undefined }, { cwd, session: sessionId, signal, requestId: requestKey }, this.authority(project),
        (id, taskId, directory) => register(project, id, taskId, directory, kind), acquire);
      params = { taskId: task.taskId };
      method = 'task.snapshot';
    }
    if (params.view === 'observation') {
      // Page the registry before loading jobs. Avoid loading unrelated artifacts or project code.
      const entries = (await records()).filter(entry => entry.projectId === project.projectId && entry.mode === project.mode &&
        entry.runtimeRoot === project.runtimeRoot && (entry.kind === 'run' || entry.kind === 'script'));
      if (method === 'task.list') {
        const matching = entries.filter(entry => (!params.kind || entry.kind === params.kind) && (!params.sessionId || entry.sessionId === params.sessionId))
          .sort((a,b) => b.created - a.created || a.taskId!.localeCompare(b.taskId!));
        const summary = async (entry: Entry) => {
          const key = JSON.stringify([entry.taskId, entry.generation, project.permissions.includes('execute')]);
          const cached = this.finishedRuns.get(key);
          if (cached) return cached;
          const { steps, ...snapshot } = await this.control(project, entry, 'task.snapshot', { view: 'observation' });
          const item = { ...snapshot, created: entry.created };
          if (terminal.has(item.state)) {
            if (this.finishedRuns.size >= 1024) this.finishedRuns.delete(this.finishedRuns.keys().next().value!);
            this.finishedRuns.set(key, item);
          }
          return item;
        };
        if (params.state) return page((await Promise.all(matching.map(summary))).filter(item=>item.state === params.state),project,params);
        const {items, nextCursor} = page(matching.map(({taskId, sessionId, generation})=>({taskId,sessionId,generation})),project,params);
        const byId = new Map(matching.map(entry => [entry.taskId,entry]));
        return {items:await Promise.all(items.map(item=>summary(byId.get(String(item.taskId))!))), nextCursor};
      }
      const entry = entries.find(item => item.taskId === params.taskId);
      if (!entry) throw new RpcError('TASK_UNAVAILABLE');
      return this.control(project,entry,method,params);
    }
    let tasks = await this.tasks(project);
    if (method === 'task.list' ? !tasks.some(entry => entry.kind === 'explore' || entry.kind === 'replay') && (!params.kind || params.kind === 'explore' || params.kind === 'replay') : !tasks.some(entry => entry.taskId === params.taskId)) {
      await this.rebuild(project, params.taskId as string | undefined);
      tasks = await this.tasks(project);
    }
    if (method === 'task.list') {
      const filtered = tasks.filter(item => (!params.sessionId || params.sessionId === item.sessionId) && (!params.kind || params.kind === item.kind));
      const items = await Promise.all(filtered.map(entry => this.control(project, entry, 'task.snapshot', {})));
      return page(items.filter(item => !params.state || params.state === item.state), project, params);
    }
    const entry = tasks.find(value => value.taskId === params.taskId);
    if (!entry) throw new RpcError('TASK_UNAVAILABLE');
    return this.control(project, entry, method, params);
  }
}
await startServer(root, endpoint, SESSION_PACKAGE_VERSION, String(SESSION_VERSION), id => new LocalRuntime(id), locations.slice(1));
