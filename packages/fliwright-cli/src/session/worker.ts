import { createServer } from 'node:net';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { RunObserver } from './RunObservation.js';
import { ConnectionHost } from './ConnectionHost.js';
import { RecordingHost } from './RecordingHost.js';
import { RobotHost } from './RobotHost.js';
import { SESSION_VERSION, SESSION_PACKAGE_VERSION, sessionDirectory, sessionSocket } from './client.js';
import { classifyError, CliError } from '../CommandRegistry.js';

async function main(startup: string) {
  const options = JSON.parse(await readFile(startup, 'utf8'));
  await rm(startup, { force: true });
  const directory = sessionDirectory(options.cwd, options.id);
  const socketPath = sessionSocket(options.cwd, options.id);
  const generation = randomUUID();
  const host = new ConnectionHost(options);
  const robots = new RobotHost(options.cwd, options.id, host);
  const recordings = new RecordingHost(host, options.cwd, options.id);
  const active = new Map<string, AbortController>();
  const observers = new Map<string, RunObserver>();
  const progress = new Map<string, unknown[]>();
  const claimed = new Set<string>();
  let closing = false;
  let recoveryTimer: NodeJS.Timeout | undefined;
  let idleTimer: NodeJS.Timeout;
  const touch = () => { clearTimeout(idleTimer); idleTimer = setTimeout(() => { if (!active.size && !robots.busy && !recordings.activeTaskIds.length) void close(); else touch(); }, 30 * 60 * 1000); };
  async function persist(id: string, value: unknown) {
    const path = join(directory, 'operations', `${id}.json`);
    await mkdir(join(directory, 'operations'), { recursive: true, mode: 0o700 });
    await writeFile(`${path}.tmp`, JSON.stringify(value), { mode: 0o600 });
    await rename(`${path}.tmp`, path);
  }
  async function close(keepAppAlive = false) {
    if (closing) return;
    closing = true;
    clearInterval(recoveryTimer);
    clearTimeout(idleTimer);
    for (const controller of active.values()) controller.abort(new DOMException('Session closing.', 'AbortError'));
    try { await recordings.close(); await robots.close(); await host.close(keepAppAlive); }
    finally { if (server.listening) server.close(); if (process.platform !== 'win32') await rm(socketPath, { force: true }); await rm(join(directory, 'control.json'), { force: true }); }
  }
  const server = createServer((socket) => {
    let body = '';
    socket.setEncoding('utf8');
    socket.on('error', () => {});
    socket.on('data', (chunk) => {
      body += chunk;
      if (body.length > 4 * 1024 * 1024) { socket.destroy(); return; }
      if (!body.includes('\n')) return;
      socket.removeAllListeners('data');
      void (async () => {
        let request: Record<string, any>;
        try {
          request = JSON.parse(body.split('\n')[0]);
          if (request.generation !== generation || request.version !== SESSION_VERSION || request.packageVersion !== SESSION_PACKAGE_VERSION) throw new Error('Session generation/version mismatch.');
          if (request.type !== 'status' && !(['robot','recording'].includes(request.type) && request.command === 'status')) touch();
          let data: unknown;
          if ((robots.busy || recordings.activeTaskIds.length) && ['execute', 'reconnect', 'close'].includes(request.type)) throw new CliError('RESOURCE_BUSY', 'A session task is active.', 4);
          if ((request.type === 'recording' && request.input && (robots.busy || active.size)) ||
            (request.type === 'robot' && request.command === 'start' && recordings.activeTaskIds.length)) throw new CliError('RESOURCE_BUSY', 'A session task is active.', 4);
          if (request.type === 'recording' && !closing) data = await recordings.request(request);
          else if (request.type === 'robot' && !closing) data = await robots.request(request);
          else if (request.type === 'status') {
            if (request.operationId) {
              if (!/^[a-zA-Z0-9-]{1,64}$/.test(request.operationId)) throw new Error('Invalid operationId.');
              data = JSON.parse(await readFile(join(directory, 'operations', `${request.operationId}.json`), 'utf8'));
              const observation = observers.get(request.operationId)?.snapshot;
              if (request.includeObservation && observation) Object.assign(data as object, { observation });
              if (progress.has(request.operationId)) Object.assign(data as object, {progress:progress.get(request.operationId)});
            } else {
              const status = host.status();
              // Only a direct health check renews the connection. Inventory polling must allow idle workers to exit.
              if (request.keepAlive && status.connected && !closing) touch();
              const automationDeviceIds = new Set<string>();
              for (const id of active.keys()) {
                const deviceId = observers.get(id)?.snapshot.deviceId;
                if (deviceId) automationDeviceIds.add(deviceId);
              }
              const activeTaskIds = [...robots.activeTaskIds, ...recordings.activeTaskIds];
              const sessionDeviceId = status.deviceId ?? options.identity?.deviceId;
              if (!options.offline && sessionDeviceId && (active.size || activeTaskIds.length)) {
                automationDeviceIds.add(sessionDeviceId);
              }
              data = { ...options.identity, ...status, sessionId: options.id, pid: process.pid, generation, version: SESSION_VERSION,
                operations: [...active.keys()], activeTaskIds: [...activeTaskIds, ...(options.offline ? active.keys() : [])],
                leaseScope: options.offline ? 'none' : options.deviceId ? 'device' : 'endpoint', automationDeviceIds: [...automationDeviceIds] };
            }
          } else if (request.type === 'cancel') {
            active.get(request.operationId)?.abort(new DOMException('Operation cancelled.', 'AbortError'));
            data = { operationId: request.operationId, cancellationRequested: active.has(request.operationId) };
          } else if (request.type === 'close') { await close(request.keepAppAlive); data = { closed: true }; }
          else if (request.type === 'reconnect') { await host.reconnect(); data = host.status(); }
          else if (request.type === 'execute' && !closing) {
            const operationId = request.operationId;
            if (!/^[a-zA-Z0-9-]{1,64}$/.test(operationId)) throw new Error('Invalid operationId.');
            // Never replay an operation after a lost response.
            if (claimed.has(operationId)) { socket.end(JSON.stringify({ data: { operationId, state: active.has(operationId) ? 'running' : 'unknown', statusCommand: 'session.status' } }) + '\n'); return; }
            claimed.add(operationId);
            const existing = await readFile(join(directory, 'operations', `${operationId}.json`), 'utf8').catch(() => undefined);
            if (existing) { data = JSON.parse(existing); socket.end(JSON.stringify({ data }) + '\n'); return; }
            const controller = new AbortController(); active.set(operationId, controller);
            const observer = request.command === 'run' || request.command === 'script' ? new RunObserver() : undefined;
            if (observer) {
              if (typeof request.deviceId === 'string') observer.snapshot.deviceId = request.deviceId;
              observers.set(operationId, observer);
            }
            await persist(operationId, { operationId, state: 'queued', command: request.command });
            try {
              data = await host.execute(request.command, request.input, { session: request.targetSession, requestId: operationId, signal: controller.signal,
                onProgress: event => {
                  observer?.receive(event);
                  if (event.type === 'operation' || event.type === 'device') return;
                  if ((event.type === 'test' || event.type === 'diagnostic') && !request.input?.editor) return;
                  const events = progress.get(operationId) ?? [];
                  events.push({ ...event, seq: ((events.at(-1) as {seq:number})?.seq ?? 0) + 1 });
                  if (events.length > 128) events.shift();
                  progress.set(operationId, events);
                }, onStart: () => persist(operationId, { operationId, state: 'running', command: request.command }) });
              socket.end(JSON.stringify({ data }) + '\n');
              await host.whenIdle();
              await persist(operationId, { operationId, state: 'succeeded', data });
            } catch (error) {
              const failure = classifyError(controller.signal.aborted ? controller.signal.reason : error);
              socket.end(JSON.stringify({ error: { code: failure.code, message: failure.message, exitCode: failure.exitCode }, data: failure.data }) + '\n');
              await host.whenIdle();
              await persist(operationId, { operationId, state: controller.signal.aborted ? 'cancelled' : 'failed', error: { code: failure.code, message: failure.message, exitCode: failure.exitCode }, data: failure.data });
            } finally { active.delete(operationId); }
            return;
          } else throw new Error('Unsupported session control request.');
          socket.end(JSON.stringify({ data }) + '\n');
        } catch (error) { socket.end(JSON.stringify({ error: (() => { const failure = classifyError(error); return { code: failure.code, message: failure.message, exitCode: failure.exitCode }; })() }) + '\n'); }
      })();
    });
  });
  const startupController = new AbortController();
  active.set(generation, startupController);
  process.once('SIGINT', () => void close()); process.once('SIGTERM', () => void close());
  try {
    startupController.signal.throwIfAborted();
    if (options.deviceId) {
      const { id: _id, cwd: _cwd, identity: _identity, ...input } = options;
      await host.execute('tdd.start', input, { requestId: generation, signal: startupController.signal });
    }
    startupController.signal.throwIfAborted();
    if (!options.offline) await host.open(startupController.signal);
    startupController.signal.throwIfAborted();
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(socketPath, resolve); });
    if (process.platform !== 'win32') await chmod(socketPath, 0o600);
    await writeFile(join(directory, 'control.json'), JSON.stringify({ id: options.id, cwd: options.cwd, socket: socketPath, generation, version: SESSION_VERSION, packageVersion: SESSION_PACKAGE_VERSION, pid: process.pid }), { mode: 0o600 });
    active.delete(generation);
    if (options.vmUrl && !options.offline && host.status().deviceId) {
      recoveryTimer = setInterval(() => {
        if (!closing && !active.size && !robots.busy && !recordings.activeTaskIds.length) {
          void host.recoverSimulator().catch(() => {}); // The rebuilt bridge may still be starting.
        }
      }, 4000);
    }
    touch();
  } catch (error) {
    await writeFile(join(directory, 'startup-error.json'), JSON.stringify({ message: error instanceof Error ? error.message : String(error) }));
    await close();
    process.exitCode = 3;
  }
}
void main(process.argv[2]).catch((error) => { console.error(error); process.exitCode = 3; });
