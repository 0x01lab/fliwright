import { expect, it } from 'vitest';
import { promisify } from 'node:util';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { join } from 'node:path';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { connectSharedServer } from '../dist/session/shared/client.js';
import { LocalClient, openProject, restartServer } from '@fliwright/client';

it.skipIf(process.platform === 'win32')('hands recording to another client and publishes once with a verifiable receipt', async () => {
  const root = await realpath(await mkdtemp('/tmp/fw-capture-'));
  const cwd = join(root, 'project');
  const other = join(root, 'other');
  const clients: LocalClient[] = [];
  const vm = spawn(process.execPath, [fileURLToPath(new URL('./studio-robot-vm.mjs', import.meta.url))], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
  const endpoint = once(vm.stdout, 'data');
  let pid: number | undefined;
  let sessionId: string | undefined;
  async function open(control = true, path = cwd, write = false) {
    const { client, hello } = (await connectSharedServer(root))!;
    pid = hello.pid;
    clients.push(client);
    const projectHandle = await openProject(client, path, 'blackbox', write ? ['observe', 'write'] : control ? ['observe', 'execute', 'control'] : ['observe'], 'record');
    return (method: Parameters<LocalClient['call']>[0], params: Record<string, unknown>) => client.call<any>(method, { projectHandle, ...params });
  }
  try {
    for (const dir of [cwd, other]) { await mkdir(dir); await writeFile(join(dir, 'fliwright.config.ts'), 'export default {}'); }
    const { url } = JSON.parse(String((await endpoint)[0]));
    const editor = await open();
    let studio = await open(false);
    let cli = await open();
    const [firstConnection, secondConnection] = await Promise.all([editor, cli].map((rpc, index) => rpc('session.acquire', {
      target: { vmUrl: url, deviceId: 'sim', deviceName: 'Test phone', appName: 'Example' }, operationId: `attach-${index}`,
    })));
    sessionId = firstConnection.sessionId;
    expect(secondConnection.sessionId).toBe(sessionId);
    await editor('session.detach', { sessionId });
    const reusedSession = await cli('session.open', { operationId: 'auto' });
    expect(reusedSession).toMatchObject({ sessionId, deviceName: 'Test phone', appName: 'Example', connected: true });
    expect(JSON.stringify(reusedSession)).not.toContain(url);
    expect((await (await open(false, other))('session.list', {})).items).toEqual([]);
    const start = { kind: 'recording', requestKey: 'first', sessionId, input: { captureScreenshots: false } };
    const task = await editor('task.start', start);
    expect(task.sessionId).toBe(sessionId);
    const entry = fileURLToPath(new URL('../dist/session/shared/server.js', import.meta.url));
    await expect(restartServer(entry, root)).rejects.toMatchObject({ code: 'SERVER_BUSY' });
    const takeover = {sessionId,operationId:'takeover',generation:'expired'};
    await expect(studio('tdd.takeOver',takeover)).rejects.toMatchObject({code:'TRUST_REQUIRED'});
    await expect(cli('tdd.takeOver',takeover)).rejects.toMatchObject({code:'STALE_CONTROL'});
    await expect(cli('tdd.takeOver',{...takeover,generation:(await cli('session.status',{sessionId})).generation,operationId:'not-tdd'})).rejects.toMatchObject({code:'ACTION_UNAVAILABLE'});
    const ref = { taskId: task.taskId, runId: task.runId };
    expect(await editor('task.start', start)).toMatchObject(ref);
    await expect(editor('task.start', { ...start, input: { captureScreenshots: true } })).rejects.toMatchObject({ code: 'REQUEST_CONFLICT' });
    expect((await studio('task.subscribe', ref)).snapshot).toMatchObject({ state: 'running', allowedActions: [] });
    await expect(cli('session.close', { sessionId, operationId: 'busy' })).rejects.toMatchObject({ code: 'RESOURCE_BUSY' });
    await expect(cli('app.status', { sessionId, input: {} })).rejects.toMatchObject({ code: 'RESOURCE_BUSY' });
    clients[0].close();
    await expect.poll(() => cli('task.snapshot', ref)).toMatchObject({ controlEpoch: 2, allowedActions: ['task.claim'] });
    await cli('task.claim', { ...ref, operationId: 'take', expectedEpoch: 2 });
    const finish = { ...ref, operationId: 'finish', expectedEpoch: 3 };
    await expect(studio('recording.finish', finish)).rejects.toMatchObject({ code: 'TRUST_REQUIRED' });
    await expect(cli('recording.finish', { ...finish, expectedEpoch: 1 })).rejects.toMatchObject({ code: 'STALE_CONTROL' });
    const [done, retry] = await Promise.all([cli('recording.finish', finish), cli('recording.finish', finish)]);
    expect(done).toMatchObject({ state: 'completed', leaseState: 'released', completeness: 'complete' });
    expect(retry).toEqual(done);
    await expect(cli('task.cancel', finish)).rejects.toMatchObject({ code: 'REQUEST_CONFLICT' });
    const read = { artifactRef: done.artifactRef, offset: 0, length: 1048576 };
    await expect(studio('artifact.read', { ...read, length: 1048577 })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    const flow = await studio('artifact.read', read);
    const bytes = Buffer.from(flow.base64, 'base64');
    expect(flow).toMatchObject({ offset: 0, totalBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), eof: true });
    expect(JSON.parse(bytes.toString())).toBeTruthy();
    expect((await studio('artifact.read', { ...read, offset: 1, length: 2 })).base64).toBe(bytes.subarray(1,3).toString('base64'));
    await expect((await open(false, other))('artifact.read', read)).rejects.toMatchObject({ code: 'ARTIFACT_UNAVAILABLE' });
    expect(await readFile(join(root, 'captures'), 'utf8')).toBe('start\nstop\n');
    expect(await cli('app.handshake',{sessionId})).toMatchObject({compatible:true,initialized:true});
    await expect(studio('state.list',{sessionId})).rejects.toMatchObject({code:'TRUST_REQUIRED'});
    expect(await cli('tests.catalog',{patterns:['missing/**/*.test.ts']})).toEqual({files:[],virtualUsers:[]});
    const catalog = await cli('tests.catalog', { pattern: 'missing/**/*.test.ts' });
    expect(catalog.files).toEqual([]);
    const invalid = { kind: 'run', requestKey: 'bad-target', input: { vmUrl: url, deviceId: 'conflicting-device' } };
    const started = await cli('task.start', invalid);
    const runRef = { taskId: started.taskId, runId: started.runId };
    await expect.poll(() => cli('task.snapshot', runRef), { timeout: 8000 }).toMatchObject({ state: 'failed', error: { code: 'INVALID_INPUT', exitCode: 2 } });
    expect(await cli('task.start', invalid)).toMatchObject(runRef);
    await expect(cli('task.start', { ...invalid, input: { selfManagedApp: true } })).rejects.toMatchObject({ code: 'REQUEST_CONFLICT' });
    const restricted = { kind: 'flow.clean', requestKey: 'no-sharing', input: { id: 'missing' } };
    await expect(cli('task.start', restricted)).rejects.toMatchObject({ code: 'TRUST_REQUIRED' });
    await expect(cli('task.start', { kind: 'discover.index', requestKey: 'source', input: { mode: 'whitebox', trustProject: true } })).rejects.toMatchObject({ code: 'TRUST_REQUIRED' });
    await expect(cli('map.apply', { operationId: 'approval', input: { preview: 'old', approve: true } })).rejects.toMatchObject({ code: 'TRUST_REQUIRED' });
    const recordingId = task.taskId;
    const initial = await studio('recording.get', { recordingId });
    await expect(cli('task.start', { kind: 'recording.verify', requestKey: 'unbound-replay', input: {
      recordingId, revision: initial.revision, code: '// unrelated code', scenario: 'guest', scenarioFingerprint: 'wrong', vmUrl: url, mode: 'script',
    } })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    const patch = { recordingId, operationId: 'edit', revision: initial.revision, patch: { checkpoints: [] } };
    await expect(studio('recording.update', patch)).rejects.toMatchObject({ code: 'TRUST_REQUIRED' });
    const writer = await open(true, cwd, true);
    const updated = await writer('recording.update', patch);
    expect(updated.revision).not.toBe(initial.revision);
    expect(await writer('recording.update', patch)).toEqual(updated);
    await expect(writer('recording.update', { ...patch, operationId: 'stale' })).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
    expect((await studio('recording.get', { recordingId })).revision).toBe(updated.revision);
    expect(await cli('app.status', { sessionId, input: {} })).toMatchObject({ connected: true });
    await expect(studio('app.status', { sessionId, input: {} })).rejects.toMatchObject({ code: 'TRUST_REQUIRED' });
    const screenshot = { sessionId, input: {}, operationId: 'image' };
    const image = await cli('app.screenshot', screenshot);
    expect(await cli('app.screenshot', screenshot)).toEqual(image);
    await expect(cli('app.screenshot', { ...screenshot, input: { fullPage: true } })).rejects.toMatchObject({ code: 'REQUEST_CONFLICT' });
    expect((await studio('artifact.read', { ...read, artifactRef: image.artifactRef })).base64).toBe('iVBORw0KGgo=');
    const profile = '.fliwright/mocks/websocket/chat.json';
    await mkdir(join(cwd, '.fliwright/mocks/websocket'), { recursive: true });
    const source = JSON.stringify({ rules: [{ channel: 'chat' }] });
    await writeFile(join(cwd, profile), source);
    const file = { path: profile, revision: createHash('sha256').update(source).digest('hex') };
    const applied = await cli('ws.apply', { sessionId, operationId: 'set-ws', ...file });
    expect(applied).toMatchObject({ applied: true });
    const otherController = await open();
    expect(await otherController('ws.rules', { sessionId })).toMatchObject({ rules: [{ channel: 'chat' }] });
    await writeFile(join(cwd, profile), '{}');
    await expect(cli('ws.apply', { sessionId, operationId: 'stale-ws', ...file })).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
    await expect(cli('form.fill', { sessionId, operationId: 'invalid-form', ...file })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    const second = await cli('task.start', { kind: 'recording', requestKey: 'second', sessionId, input: { captureScreenshots: false } });
    const cancel = await cli('task.cancel', { taskId: second.taskId, runId: second.runId, operationId: 'cancel', expectedEpoch: 1 });
    expect(cancel).toMatchObject({ state: 'cancelled', leaseState: 'released', completeness: 'partial' });
    expect(cancel.artifactRef).toBeUndefined();
    const third = await cli('task.start', { kind: 'recording', requestKey: 'third', sessionId, input: { captureScreenshots: false } });
    await cli('task.release', { taskId: third.taskId, runId: third.runId, operationId: 'release', expectedEpoch: 1 });
    const command = fileURLToPath(new URL('../dist/index.js', import.meta.url));
    const output = await promisify(execFile)(process.execPath, [command, 'recording', 'finish', '--task-id', third.taskId, '--json', '--cwd', cwd], {
      env: { ...process.env, FLIWRIGHT_SERVER_DIR: root, FLIWRIGHT_SESSION: '' },
    });
    expect(JSON.parse(output.stdout).data).toMatchObject({ taskId: third.taskId, state: 'completed' });
    const previousPid = pid;
    await restartServer(entry, root);
    cli = await open();
    studio = await open(false);
    expect(pid).not.toBe(previousPid);
    expect(await cli('session.acquire', { operationId: 'after-restart' })).toMatchObject({
      sessionId, generation: reusedSession.generation, pid: reusedSession.pid, connected: true,
    });
    await cli('session.close', { sessionId, operationId: 'end' });
    sessionId = undefined;
    await rm(join(root, 'tasks'), { recursive: true });
    expect(await cli('recording.finish', finish)).toEqual(done);
    expect(await studio('artifact.read', read)).toEqual(flow);
    const records = join(root, 'recordings');
    const directory = join(records, (await readdir(records))[0], task.taskId);
    const journalPath = join(directory, `${task.taskId}.control.json`);
    const journal = JSON.parse(await readFile(journalPath, 'utf8'));
    delete journal.receipts.find(([id]: string[]) => id === 'finish')[1].result;
    await writeFile(journalPath, JSON.stringify(journal));
    expect(await cli('recording.finish', finish)).toEqual(done);
    await writeFile(join(directory, 'published', 'recording.flow.json'), 'truncated');
    await expect(studio('artifact.read', read)).rejects.toMatchObject({ code: 'OUTCOME_UNKNOWN' });
    await expect(cli('recording.finish', finish)).rejects.toMatchObject({ code: 'OUTCOME_UNKNOWN' });
    expect(await readFile(join(root, 'captures'), 'utf8')).toBe('start\nstop\n'.repeat(3));
  } finally {
    if (sessionId) await (await open())('session.close', { sessionId, operationId: 'cleanup' }).catch(() => {});
    for (const client of clients) client.close();
    if (pid) { try { process.kill(pid); } catch {} }
    vm.kill();
    await rm(root, { recursive: true, force: true });
  }
}, 35000);
