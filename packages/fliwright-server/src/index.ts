import { randomUUID } from 'node:crypto';
import { createServer, type Socket } from 'node:net';
import { chmod } from 'node:fs/promises';
import { SourceAnalysisError } from '@fliwright/core';
import { projectWrites, isProfile, isDomain, capabilities, FrameDecoder, maxFrameBytes, maxPending, maxQueuedBytes, parseInput, protocolVersion, serverRevision, request, RpcError, type Params, type Method, type Permission } from '@fliwright/protocol';
import { launch } from './launch.js';
import { Projects, type Project } from './projects.js';
import { destinationKey, SimulatorInventory, withDeviceActivities, type DeviceActivity, type SimulatorScan } from './simulators.js';
import { AppLifecycle } from './app-lifecycle.js';
import { listConfigurations } from './launch-configurations.js';
export { alive } from './launch.js';
export { editorTestLaunch } from './launch-configurations.js';
export type { Project };
export type { DeviceActivity } from './simulators.js';

export interface Runtime {
  hasDeviceSession(project: Project, deviceId: string): Promise<boolean>;
  watchMap?(project: Project, changed: () => void): void;
  status(): Promise<{ activeCount: number; retainedCount: number }>;
  listSimulators(): Promise<SimulatorScan>;
  deviceActivities(): Promise<DeviceActivity[]>;
  release(project: Project, revoke: boolean): Promise<string[]>;
  execute(project: Project, method: Method, params: Params): Promise<unknown>;
}
interface Snapshot { taskId: string; runId: string; seq: number; state: string }
interface Subscription { project: Project; snapshot: Snapshot; projects: Projects; socket: Socket }
const terminal = new Set(['completed', 'cancelled', 'failed', 'lost']);
// Unexpected errors may contain project data or local paths. Expose only known categories.
const diagnosticCodes = new Set(['ERR_MODULE_NOT_FOUND', 'MODULE_NOT_FOUND', 'ENOENT', 'EACCES', 'EPERM', 'ENOSPC']);
function requestFailure(method: string, error: unknown): RpcError {
  if (error instanceof RpcError) return error;
  const code = error instanceof Error && 'code' in error ? error.code : undefined;
  const cause = error instanceof SourceAnalysisError ? 'SourceAnalysisError'
    : error instanceof SyntaxError ? 'SyntaxError'
    : typeof code === 'string' && diagnosticCodes.has(code) ? code : undefined;
  return new RpcError('REQUEST_FAILED', 4, { method, cause });
}

function send(socket: Socket, body: object) {
  if (socket.destroyed || socket.writableEnded) return;
  const frame = JSON.stringify({ jsonrpc: '2.0', ...body });
  const bytes = Buffer.byteLength(frame);
  if (bytes > maxFrameBytes || socket.writableLength + bytes + 1 > maxQueuedBytes) socket.destroy();
  else socket.write(frame + '\n');
}
function required(method: Method): Permission[] {
  if (method === 'app.configurations') return ['readStatic'];
  if (method === 'app.logs') return ['observe', 'execute'];
  if (method === 'app.launch') return ['execute'];
  if (['app.hotReload', 'app.hotRestart', 'app.stop'].includes(method)) return ['execute', 'control'];
  if (method === 'map.live') return ['execute', 'whitebox'];
  if (method === 'resources.list' || method === 'resources.read' || method === 'map.snapshot') return ['readStatic'];
  if (method === 'resources.write' || method.startsWith('proposal.')) return ['execute','write'];
  if (projectWrites.has(method)) return ['execute','write'];
  if (method === 'tests.catalog') return ['execute'];
  if (isProfile(method)) return ['execute'];
  if (isDomain(method)) return method === 'app.source-map' ? ['execute', 'whitebox'] : ['execute'];
  if (method === 'recording.update') return ['observe', 'write'];
  if (['session.reconnect', 'session.close', 'operation.cancel', 'tdd.takeOver'].includes(method)) return ['execute', 'control'];
  if (method === 'session.open' || method === 'session.acquire' || method === 'task.start') return ['execute'];
  if (['recording.finish','task.pause','task.resume','task.cancel','task.claim','task.release'].includes(method)) return ['control'];
  return method === 'operation.get' ? ['observe', 'execute'] : ['observe'];
}

export async function startServer(root: string, endpoint: string, version: string, workerVersion: string, create: (id: string) => Runtime,
  aliases: { root: string; endpoint: string }[] = []) {
  process.umask(0o077);
  await launch(root, endpoint, version, async (instanceId, cleanup) => {
    const identity = { instanceId, serverVersion: version, serverRevision, workerVersion, protocolVersion, pid: process.pid };
    const runtime = create(instanceId);
    const apps = new AppLifecycle(async (project, deviceId) =>
      (await runtime.deviceActivities()).some(activity => activity.deviceId === deviceId)
      || await runtime.hasDeviceSession(project, deviceId));
    const deviceActivities = async () => [...await runtime.deviceActivities(), ...apps.deviceActivities()];
    async function status() {
      const tasks = await runtime.status();
      return { ...tasks, activeCount: tasks.activeCount + apps.activeCount };
    }
    const simulators = new SimulatorInventory(() => runtime.listSimulators());
    const sockets = new Set<Socket>();
    const maps = new Map<Project, { projects: Projects; socket: Socket }>();
    function notifyMap(writer: Project) {
      for (const [reader, { projects, socket }] of maps) {
        if (reader.projectId !== writer.projectId || reader.runtimeRoot !== writer.runtimeRoot) continue;
        void projects.get(reader.projectHandle, 'execute').then(() => {
          send(socket, { method: 'map.changed', params: { projectHandle: reader.projectHandle } });
        }).catch(() => maps.delete(reader));
      }
    }
    const subscriptions = new Map<string, Subscription>();
    let draining = false;
    let inFlight = 0;
    let idle: NodeJS.Timeout;
    let polling = false;
    const timer = setInterval(async () => {
      if (polling || !subscriptions.size) return;
      polling = true;
      const reads = new Map<string, Promise<Snapshot>>();
      try {
        await Promise.allSettled([...subscriptions].map(async ([subscriptionId, sub]) => {
          const { project, snapshot, projects, socket } = sub;
          const { taskId, runId, seq } = snapshot;
          const key = JSON.stringify([project.projectId, project.mode, taskId, runId]);
          if (!reads.has(key)) reads.set(key, runtime.execute(project, 'task.snapshot', { taskId, runId }) as Promise<Snapshot>);
          const next = await reads.get(key)!;
          try { await projects.get(project.projectHandle, 'observe'); }
          catch { subscriptions.delete(subscriptionId); return; }
          if (next.seq <= seq || !subscriptions.has(subscriptionId)) return;
          const done = terminal.has(next.state);
          const kind = socket.writableLength > maxFrameBytes || next.seq !== seq + 1 ? 'resync' : done ? 'terminal' : 'progress';
          send(socket, { method: 'task.event', params: { subscriptionId, taskId, runId, seq: next.seq, state: next.state, kind } });
          sub.snapshot = next;
          if (done) subscriptions.delete(subscriptionId);
        }));
      } finally { polling = false; }
    }, 250);
    const stop = async (reason: 'idle' | 'stop' | 'restart') => {
      if (draining || inFlight) throw new RpcError('SERVER_BUSY');
      draining = true;
      try {
        const usage = await status();
        if (usage.activeCount || (reason !== 'restart' && usage.retainedCount) || (reason === 'idle' && sockets.size)) throw new RpcError('SERVER_BUSY');
      } catch (error) { draining = false; throw error; }
      setImmediate(() => {
        clearTimeout(idle);
        clearInterval(timer);
        void closeListeners().then(cleanup).catch(() => {});
        for (const socket of sockets) {
          send(socket, { method: 'server.draining', params: { instanceId, reason } });
          socket.end();
          socket.setTimeout(1000, () => socket.destroy());
        }
      });
    };
    function scheduleIdle() {
      clearTimeout(idle);
      if (!sockets.size && !draining) idle = setTimeout(() => void stop('idle').catch(scheduleIdle), 300000);
    }
    function accept(socket: Socket) {
      if (draining) { socket.destroy(); return; }
      sockets.add(socket);
      clearTimeout(idle);
      let negotiated: Set<string> | undefined;
      let studio = false;
      const projects = new Projects(async (project, revoke) => {
        apps.release(project);
        maps.delete(project);
        for (const [id, sub] of subscriptions) if (sub.project === project) subscriptions.delete(id);
        return runtime.release(project, revoke);
      });
      socket.once('close', () => {
        sockets.delete(socket);
        void projects.disconnect();
        scheduleIdle();
      });
      socket.on('error', () => socket.destroy());
      async function dispatch(method: Method, params: Params) {
        if (method === 'server.hello') {
          const hello = parseInput(method, params);
          if (negotiated || !hello.protocolVersions.includes(protocolVersion)) throw new RpcError('PROTOCOL_MISMATCH');
          negotiated = new Set(capabilities.filter(value => hello.capabilities.includes(value)));
          studio = hello.client === 'studio';
          if (studio && negotiated.has('simulators.list')) {
            void simulators.list().catch(() => {}); // A failed warm-up is retried on demand.
          }
          return { ...identity, maxFrameBytes, capabilities: [...negotiated] };
        }
        if (!negotiated) throw new RpcError('HANDSHAKE_REQUIRED');
        if (!negotiated.has(method)) throw new RpcError('CAPABILITY_UNAVAILABLE');
        if (method === 'server.status') {
          parseInput(method, params);
          return { ...identity, state: draining ? 'draining' : 'ready', ...await status() };
        }
        if (method === 'server.stop' || method === 'server.restart') {
          const input = parseInput(method, params);
          if (input.instanceId !== instanceId) throw new RpcError('INSTANCE_MISMATCH');
          if (method === 'server.restart' && (!('serverRevision' in input) || input.serverRevision !== serverRevision)) throw new RpcError('SERVER_DOWNGRADE');
          await stop(method === 'server.restart' ? 'restart' : 'stop');
          return { accepted: true, operationId: input.operationId };
        }
        if (draining) throw new RpcError('SERVER_BUSY');
        inFlight++;
        try {
          if (method === 'simulators.list') {
            const { refresh } = parseInput(method, params);
            return await simulators.states(await deviceActivities(), refresh);
          }
          if (method === 'simulators.logs') return simulators.logs(parseInput(method, params));
          if (method === 'simulators.boot') return await simulators.boot(parseInput(method, params), studio ? 'embedded' : 'windowed');
          if (method === 'simulators.shutdown') return await simulators.shutdown(parseInput(method, params), deviceActivities);
          if (method === 'simulators.delete') return await simulators.delete(parseInput(method, params));
          if (method === 'project.open') return await projects.open(parseInput(method, params));
          if (method === 'project.close') return await projects.close(parseInput(method, params).projectHandle);
          if (method === 'project.authorize') return await projects.authorize(parseInput(method, params));
          if (method === 'project.confirm') return await projects.confirm(parseInput(method, params));
          if (method === 'project.revoke') return await projects.revoke(parseInput(method, params));
          const input = parseInput(method, params);
          const project = await projects.get(input.projectHandle, ...required(method));
          if (project.mode === 'whitebox' && !project.permissions.includes('whitebox')) throw new RpcError('TRUST_REQUIRED');
          if (method === 'explore.notebook.list') maps.set(project, { projects, socket });
          if (method === 'app.subscribe') {
            apps.watch(project, run => {
              if (!socket.destroyed && Date.parse(project.expiresAt) > Date.now()) {
                send(socket, { method: 'app.event', params: { projectHandle: project.projectHandle, run } });
              }
            });
          }
          if (method === 'app.configurations') return await listConfigurations(project.cwd);
          if (method === 'app.list' || method === 'app.subscribe') return apps.list(project);
          if (method === 'app.logs') return apps.logs(project, parseInput(method, params));
          if (method === 'devices.list') {
            const [inventory, activities] = await Promise.all([
              runtime.execute(project, method, input) as Promise<SimulatorScan>, deviceActivities(),
            ]);
            return { ...inventory, devices: withDeviceActivities(inventory.devices.map(device => ({ ...device,
              destinationKey: destinationKey(device),
            })), activities) };
          }
          if (method === 'app.launch') return await apps.launch(project, parseInput(method, params));
          if (method === 'app.hotReload' || method === 'app.hotRestart' || method === 'app.stop') {
            return await apps.control(project, method, parseInput(method, params).runId);
          }
          if (method === 'session.open' || method === 'session.acquire') {
            const { target } = parseInput(method, params);
            if (target && 'deviceId' in target && !('vmUrl' in target)) {
              Object.assign(input, { target: apps.target(project, target.deviceId) });
            }
          }
          if (method === 'map.live') {
            runtime.watchMap?.(project, () => {
              void projects.get(project.projectHandle, 'whitebox', 'execute').then(() => {
                send(socket, { method: 'map.changed', params: { projectHandle: project.projectHandle } });
              }).catch(() => {});
            });
          }
          if (method === 'task.unsubscribe') {
            const id = String(params.subscriptionId);
            return { removed: subscriptions.get(id)?.project === project && subscriptions.delete(id) };
          }
          if (method === 'task.subscribe') {
            const snapshot = await runtime.execute(project, 'task.snapshot', input) as Snapshot;
            const subscriptionId = randomUUID();
            await projects.get(project.projectHandle, 'observe');
            if (!terminal.has(snapshot.state)) subscriptions.set(subscriptionId, { project, projects, socket, snapshot });
            return { subscriptionId, snapshot };
          }
          const result = await runtime.execute(project, method, input);
          if (method.startsWith('explore.notebook.') && projectWrites.has(method)) notifyMap(project);
          if (socket.destroyed) await runtime.release(project, false);
          return result;
        } finally { inFlight--; }
      }
      const pending = new Set<string>();
      const decoder = new FrameDecoder();
      socket.on('data', (chunk: Buffer) => {
        try {
          decoder.push(chunk, line => {
            if (socket.destroyed) return;
            const parsed = request.safeParse(JSON.parse(line));
            if (!parsed.success) { send(socket, { id: null, error: { code: -32600, message: 'INVALID_REQUEST' } }); return; }
            const { id, method, params } = parsed.data;
            if (pending.has(id) || pending.size >= maxPending) { socket.destroy(); return; }
            pending.add(id);
            void dispatch(method as Method, params).then(result => send(socket, { id, result }), error => {
              const { code: reason, details, exitCode } = requestFailure(method, error);
              send(socket, { id, error: { code: reason === 'INVALID_INPUT' ? -32602 : -32000, message: reason, data: { reason, details, exitCode } } });
            }).finally(() => pending.delete(id));
          });
        } catch { socket.destroy(); }
      });
    }
    // Legacy clients verify the exact socket path in their own descriptor.
    // All listeners dispatch into the same runtime and drain together.
    const listeners = [endpoint, ...aliases.map(alias => alias.endpoint)].map(path => ({ path, server: createServer(accept) }));
    function closeListeners() {
      return Promise.all(listeners.map(({ server }) => new Promise<void>(resolve => server.close(() => resolve()))));
    }
    try {
      for (const { path, server } of [...listeners].reverse()) {
        await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(path, resolve); });
        await chmod(path, 0o600);
      }
      scheduleIdle();
    } catch (error) {
      clearInterval(timer);
      draining = true;
      for (const socket of sockets) socket.destroy();
      await closeListeners();
      throw error;
    }
  }, aliases);
}
