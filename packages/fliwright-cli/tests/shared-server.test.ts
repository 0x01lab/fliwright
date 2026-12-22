import { expect, it } from 'vitest';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { connectSharedServer } from '../dist/session/shared/client.js';
import { LocalClient, openProject } from '@fliwright/client';
import type { Hello } from '@fliwright/protocol';
import { sessionDirectory } from '../dist/session/client.js';
import type { RobotSnapshot } from '../dist/session/RobotSession.js';

const run = promisify(execFile);
const moduleURL = new URL('../dist/session/shared/client.js', import.meta.url).href;
const fixture = fileURLToPath(new URL('./studio-robot-vm.mjs', import.meta.url));
const cli = fileURLToPath(new URL('../dist/index.js', import.meta.url));

it.skipIf(process.platform === 'win32')('shares one server between processes and recovers a paused worker after a crash without another tap', async () => {
  const root = await realpath(await mkdtemp('/tmp/fw-share-'));
  const cwd = join(root, 'project');
  const socket = join(root, 'rpc.sock');
  const env = { ...process.env, FLIWRIGHT_RUNTIME_ROOT: '', FLIWRIGHT_SERVER_DIR: root, FLIWRIGHT_SESSION: '' };
  const clients: LocalClient[] = [];
  const servers = new Set<number>();
  let session: string | undefined;
  const vm = spawn(process.execPath, [fixture], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
  const endpoint = once(vm.stdout, 'data');
  try {
    await mkdir(cwd);
    await writeFile(join(cwd, 'fliwright.config.ts'), `export default {scenarios:{base:{name:'base',layers:[{kind:'navigation',route:'/'}]},guest:{name:'guest',extends:['base'],layers:[]}}}`);
    expect(await connectSharedServer(root, false)).toBeUndefined();
    const launches = await Promise.allSettled(Array.from({ length: 3 }, async () => {
      const { stdout } = await run(process.execPath, ['--input-type=module', '-e', `
        import {connectSharedServer} from ${JSON.stringify(moduleURL)};
        const {hello,client} = await connectSharedServer(process.argv[1]);
        console.log(JSON.stringify(hello)); client.close();`, root], { timeout: 18000 });
      const hello = JSON.parse(stdout) as Hello;
      servers.add(hello.pid);
      return hello.instanceId;
    }));
    const ids = launches.map(result => { if (result.status === 'rejected') throw result.reason; return result.value; });
    expect(new Set(ids).size).toBe(1);
    expect(servers.size).toBe(1);
    await expect(LocalClient.connect(socket, 999)).rejects.toMatchObject({ code: 'PROTOCOL_MISMATCH' });
    const open = async (access: string) => {
      const { hello, client } = (await connectSharedServer(root))!;
      servers.add(hello.pid);
      clients.push(client);
      const projectHandle = await openProject(client, cwd, 'blackbox', access === 'control' ? ['observe', 'execute', 'control'] : ['observe'], 'test');
      return { client, hello, projectHandle };
    };
    const writer = await open('control');
    const observer = await open('observe');
    const { url, actions } = JSON.parse(String((await endpoint)[0]));
    const start = { projectHandle: writer.projectHandle, kind: 'explore', requestKey: 'first',
      input: { scenario: 'guest', buildId: 'dev', mode: 'blackbox', vmUrl: url, allowAction: actions } };
    const task = await writer.client.call<RobotSnapshot>('task.start', start);
    session = task.sessionId;
    const ref = { taskId: task.taskId, runId: task.runId };
    const status = { ...ref, projectHandle: observer.projectHandle };
    await expect(observer.client.call('task.snapshot', { ...ref, projectHandle: writer.projectHandle })).rejects.toMatchObject({ code: 'INVALID_PROJECT_HANDLE' });
    await expect(observer.client.call('task.pause', { ...status, expectedEpoch: 1, operationId: 'pause' })).rejects.toMatchObject({ code: 'TRUST_REQUIRED' });
    await expect(writer.client.call('server.stop', { instanceId: writer.hello.instanceId, operationId: 'busy' })).rejects.toMatchObject({ code: 'SERVER_BUSY' });
    const viewer = await open('control');
    await expect(viewer.client.call('task.claim', { ...ref, projectHandle: viewer.projectHandle, expectedEpoch: 1, operationId: 'take' })).rejects.toMatchObject({ code: 'CONTROL_BUSY' });
    await expect.poll(() => readFile(join(root, 'waiting'), 'utf8').catch(() => ''), { timeout: 8000 }).toBe('true');
    const events: any[] = [];
    observer.client.on('task.event', event => events.push(event));
    const subscription = await observer.client.call<any>('task.subscribe', status);
    const pause = { ...ref, projectHandle: writer.projectHandle, expectedEpoch: 1, operationId: 'pause' };
    const paused = await writer.client.call('task.pause', pause);
    expect(await writer.client.call('task.pause', pause)).toEqual(paused);
    await expect(writer.client.call('task.resume', pause)).rejects.toMatchObject({ code: 'REQUEST_CONFLICT' });
    await expect.poll(() => events.at(-1)?.state).toBe('paused');
    expect(events.at(-1).seq).toBeGreaterThan(subscription.snapshot.seq);
    await expect.poll(() => observer.client.call<RobotSnapshot>('task.snapshot', status), { timeout: 8000 }).toMatchObject({ state: 'paused', steps: 1 });
    const other = join(root, 'other');
    await mkdir(other);
    await writeFile(join(other, 'fliwright.config.ts'), 'export default {}');
    const otherHandle = { projectHandle: await openProject(writer.client, other, 'blackbox', ['observe'], 'test') };
    await expect(writer.client.call('task.snapshot', { ...ref, projectHandle: otherHandle.projectHandle })).rejects.toMatchObject({ code: 'TASK_UNAVAILABLE' });
    await expect(writer.client.call('task.cancel', { ...ref, projectHandle: writer.projectHandle, runId: 'stale', expectedEpoch: 1, operationId: 'stale' })).rejects.toMatchObject({ code: 'RUN_MISMATCH' });
    const listed = await run(process.execPath, [cli, 'session', 'list', '--cwd', other, '--json'], { env });
    expect(JSON.parse(listed.stdout).data.sessions).toEqual([]);
    const control = join(sessionDirectory(cwd, session), 'control.json');
    const before = await readFile(control, 'utf8');
    process.kill(writer.hello.pid, 'SIGKILL');
    servers.delete(writer.hello.pid);
    await expect.poll(async () => {
      try { process.kill(writer.hello.pid, 0); return false; } catch { return true; }
    }).toBe(true);
    await rm(join(root, 'tasks'), { recursive: true });
    const next = await open('control');
    expect(next.hello.instanceId).not.toBe(ids[0]);
    const target = { ...ref, projectHandle: next.projectHandle };
    expect(await next.client.call('task.snapshot', target)).toMatchObject({ ...ref, state: 'paused' });
    expect(await next.client.call('task.start', { ...start, projectHandle: next.projectHandle })).toMatchObject(ref);
    expect(await readFile(control, 'utf8')).toBe(before);
    await expect(next.client.call('task.resume', { ...target, expectedEpoch: 1, operationId: 'late' })).rejects.toMatchObject({ code: 'STALE_CONTROL' });
    const claim = await next.client.call<any>('task.claim', { ...target, expectedEpoch: 2, operationId: 'take' });
    expect(claim.controlEpoch).toBe(3);
    await next.client.call('task.resume', { ...target, expectedEpoch: 3, operationId: 'resume' });
    await next.client.call('task.cancel', { ...target, expectedEpoch: 3, operationId: 'cancel' });
    await expect.poll(() => next.client.call('task.snapshot', target), { timeout: 8000 }).toMatchObject({ ...ref, state: 'cancelled' });
    expect(await readFile(join(root, 'clicks'), 'utf8')).toBe('home\n');
    expect((await run(process.execPath, [fixture, url])).stdout.trim()).toBe('free');
  } finally {
    for (const client of clients) client.close();
    if (session) await run(process.execPath, [cli, 'session', 'close', '--session', session, '--cwd', cwd, '--json'], { env, timeout: 5000 }).catch(() => {});
    for (const pid of servers) { try { process.kill(pid, 'SIGTERM'); } catch {} }
    vm.kill();
    await rm(root, { recursive: true, force: true });
  }
}, 40000);

it.skipIf(process.platform === 'win32')('probes without launching and drains the shared instance through CLI', async () => {
  const root = await realpath(await mkdtemp('/tmp/fw-start-'));
  const directory = join(root, 'private');
  const env = { ...process.env, FLIWRIGHT_SERVER_DIR: directory };
  const invoke = async (command: string) => JSON.parse((await run(process.execPath, [cli, 'server', command, '--json'], { env })).stdout).data;
  try {
    expect(await invoke('status')).toMatchObject({ state: 'stopped' });
    await expect(realpath(directory)).rejects.toMatchObject({ code: 'ENOENT' });
    const first = await invoke('start');
    expect(first).toMatchObject({ state: 'ready', activeCount: 0, retainedCount: 0 });
    expect(await invoke('start')).toMatchObject({ instanceId: first.instanceId });
    expect(await invoke('stop')).toMatchObject({ state: 'stopped' });
    expect(await invoke('status')).toMatchObject({ state: 'stopped' });
  } finally { await rm(root, { recursive: true, force: true }); }
}, 25000);
