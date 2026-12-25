import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { discoverInteractions, EndpointLeaseManager } from '@fliwright/core';
import { WebSocketServer } from 'ws';
import { expect, it, vi } from 'vitest';
import { executeCli } from '../dist/index.js';

it('checks only the specified Agent with synthetic actions and paired PNGs, rejecting wrong or malformed replies', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'agent-check-'));
  const adapter = join(scratch, 'adapter.mjs');
  const check = async (...args: string[]) => {
    const result = await executeCli(['explore', 'check-agent', '--json', '--cwd', scratch, ...args]);
    return JSON.parse(result.stdout);
  };
  try {
    expect((await check()).ok).toBe(false);
    const selection = ['--agent', 'custom-cli', '--agent-command', process.execPath, '--agent-arg', adapter];
    await writeFile(adapter, `import {readFileSync} from 'node:fs';
      import {inflateSync} from 'node:zlib';
      const {prompt, images} = JSON.parse(readFileSync(0, 'utf8'));
      const {catalog} = JSON.parse(prompt);
      let ref = catalog.find(item => item.eligible).ref;
      if (images) {
        const [a,b] = images.map(image => inflateSync(Buffer.from(image.data, 'base64').subarray(41,-16)));
        ref = [64,192,64,192].findIndex((x,i) => {
          const offset = 1 + x + (i < 2 ? 64 : 192) * 257;
          return a[offset] !== b[offset];
        });
      }
      console.log(JSON.stringify({suggestions:[{kind:'prioritize',ref}]}));`);
    expect(await check(...selection)).toMatchObject({ ok: true, data: { images: 0 } });
    const visual = await check(...selection, '--vision');
    expect(visual).toMatchObject({ ok: true, data: { images: 2, vision: true } });
    expect(visual.data.selected).toBe(visual.data.expected);
    await writeFile(adapter, `process.stdin.resume(); console.log(JSON.stringify({suggestions:[{kind:'prioritize',ref:99}]}));`);
    expect((await check(...selection)).error.code).toBe('AGENT_WRONG_CHOICE');
    await writeFile(adapter, `process.stdin.resume(); console.log('invalid');`);
    expect((await check(...selection)).error.code).toBe('AGENT_INVALID_RESPONSE');
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

it('drives a bounded Robot through a real session worker with live controls and headless replay', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'robot-ipc-'));
  const cwd = join(scratch, 'project');
  await mkdir(cwd);
  vi.stubEnv('FLIWRIGHT_SESSION', '');
  vi.stubEnv('FLIWRIGHT_SERVER_DIR', join(scratch, 'server'));
  vi.stubEnv('FLIWRIGHT_RUNTIME_ROOT', join(scratch, 'runtime'));
  await writeFile(join(cwd, 'fliwright.config.ts'), `export default {scenarios:{base:{name:'base',layers:[{kind:'navigation',route:'/'}]},guest:{name:'guest',extends:['base'],layers:[]}}}`);
  const vm = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise<void>(resolve => vm.once('listening', resolve));
  const vmUrl = `ws://127.0.0.1:${(vm.address() as { port: number }).port}/ws`;
  let page = 'home';
  let frame = 0;
  let clicks = 0;
  let pauseObservation = false;
  let diverge = false;
  let buildId: string | undefined = 'debug';
  let moveAfter = 0;
  const methods = new Set<string>();
  const sessions = new Set<string>();
  function observation(surface: string) {
    const keys = surface === 'home' ? ['tab-assets', 'menu-news', 'pay-now', 'unknown'] : ['back'];
    return { protocolVersion: 1, buildId, frameId: `frame-${frame++}`, views: [{ viewId: '0', viewport: { x: 0, y: 0, width: 320, height: 640 },
      targets: keys.map((key, ordinal) => {
        const bounds = { x: 10, y: ordinal * 50, width: 40, height: 40 };
        return { key, identity: [key], surface, identityKind: 'key', widgetType: 'TextButton', bounds, visibleRegion: bounds,
          hitPoint: { x: 30, y: bounds.y + 20 }, actions: [{ kind: 'tap', availability: 'available', evidence: 'widget-binding' }] };
      }) }] };
  }
  const views = await Promise.all(['home', 'assets', 'news'].map(async name => (await discoverInteractions(async () => observation(name))).views[0]));
  const allowed = views.flatMap(view => view.targets.filter(target => target.key !== 'unknown').map(target => target.actions[0].id));
  const assets = views[1].targets[0].surfaceId;
  vm.on('connection', socket => socket.on('message', async raw => {
    const request = JSON.parse(String(raw));
    methods.add(request.method);
    let result: unknown = { success: true };
    if (request.method === 'getVM') result = { isolates: [{ id: 'isolates/1' }] };
    if (request.method === 'ext.fliwright.handshake') result = { status: 'ok', compatible: true, initialized: true, protocolVersion: 2, dartSdkVersion: '3.test' };
    if (request.method === 'ext.fliwright.resetRouteStack') page = 'home';
    if (request.method === 'ext.fliwright.discover') {
      if (pauseObservation) await delay(150);
      const snapshot = observation(page);
      if (moveAfter && --moveAfter === 0) {
        const control = snapshot.views[0].targets[0];
        control.bounds.x += 10;
        control.hitPoint.x += 10;
      }
      result = snapshot;
    }
    if (request.method === 'ext.fliwright.click') {
      clicks++;
      if (page === 'home') page = !diverge && Number(request.params.y) === 20 ? 'assets' : 'news';
      else page = 'home';
    }
    socket.send(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }));
  }));
  async function cli(...args: string[]) {
    const result = await executeCli([...args, '--cwd', cwd, '--json']);
    const body = JSON.parse(result.stdout);
    if (!body.ok) throw new Error(JSON.stringify(body.error));
    if (body.data.sessionId) sessions.add(body.data.sessionId);
    return body.data;
  }
  const common = ['--scenario', 'guest', '--build-id', 'debug', '--mode', 'blackbox', '--allow-action', JSON.stringify(allowed)];
  const control = (command: string, id: string) => cli('explore', command, '--task-id', id);
  async function finished(id: string) {
    for (let index = 0; index < 100; index++) {
      const snapshot = await control('status', id);
      if (['completed', 'cancelled', 'failed', 'lost'].includes(snapshot.state)) return snapshot;
      await delay(50);
    }
    throw new Error('Robot did not finish');
  }
  try {
    const invalid = await executeCli(['explore', 'start', '--mode', 'whitebox', '--scenario', 'guest', '--build-id', 'debug', '--json']);
    expect(invalid.exitCode).toBe(2);
    pauseObservation = true;
    const start = (...extra: string[]) => cli('explore', 'start', ...common, '--vm-url', vmUrl, '--request-key', 'first', ...extra);
    const { taskId, sessionId } = await start();
    expect(await control('pause', taskId)).toMatchObject({ state: 'paused' });
    await expect(cli('explore', 'start', ...common, '--session', sessionId)).rejects.toThrow('SESSION_BUSY');
    expect((await start()).taskId).toBe(taskId);
    await expect(start('--max-steps', '1')).rejects.toThrow('REQUEST_CONFLICT');
    await delay(250);
    expect(clicks).toBe(0);
    pauseObservation = false;
    await control('resume', taskId);
    const result = await finished(taskId);
    expect(result).toMatchObject({ state: 'completed', reason: 'confirmation-required', blocked: [{ reason: 'prohibited' }], pending: [{ reason: 'confirmation-required' }] });
    expect(result.visited).toHaveLength(3);
    expect(result.attempts.every((attempt: { evidenceId: string }) => attempt.evidenceId.startsWith('trace-'))).toBe(true);
    expect((await cli('map', 'summary')).transitions).toBe(4);
    const connected = ['--session', sessionId];
    const before = clicks;
    expect(await cli('map', 'refresh', ...connected, '--surface', 'absent')).toMatchObject({ reached: false });
    expect(clicks).toBe(before);
    const replay = await cli('explore', 'replay', ...common, ...connected, '--surface', assets);
    expect(await finished(replay.taskId)).toMatchObject({ reason: 'replayed', steps: 1 });
    const selected = views[0].targets[0];
    const target = await cli('explore', 'start', ...common, ...connected, '--scope', 'target', '--target', selected.id);
    expect(await finished(target.taskId)).toMatchObject({ steps: 1, attempts: [{ actionId: selected.actions[0].id }] });
    const prior = clicks;
    moveAfter = 3;
    const unstable = await cli('explore', 'start', ...common, ...connected, '--scope', 'target', '--target', selected.id);
    expect(await finished(unstable.taskId)).toMatchObject({ reason: 'unstable-target', steps: 0 });
    expect(clicks).toBe(prior);
    const branch = await cli('explore', 'start', ...common, ...connected, '--scope', 'branch', '--branch', selected.actions[0].id);
    expect(await finished(branch.taskId)).toMatchObject({ steps: 1, attempts: [{ actionId: selected.actions[0].id }] });
    diverge = true;
    const different = await cli('explore', 'replay', ...common, ...connected, '--surface', assets);
    expect(await finished(different.taskId)).toMatchObject({ reason: 'replay-diverged', steps: 1, unresolved: [assets],
      lastTrusted: { surfaceId: selected.surfaceId } });
    diverge = false;
    const bounded = await cli('explore', 'start', ...common, ...connected, '--max-steps', '1');
    expect(await finished(bounded.taskId)).toMatchObject({ reason: 'step-budget', steps: 1 });
    const missing = await cli('explore', 'start', ...common, ...connected, '--scope', 'surface', '--surface', 'unknown');
    expect(await finished(missing.taskId)).toMatchObject({ reason: 'record-path-required', steps: 0, unresolved: ['unknown'] });
    const noScenario = await cli('explore', 'start', ...common, ...connected, '--scenario', 'absent');
    expect(await finished(noScenario.taskId)).toMatchObject({ reason: 'scenario-unavailable', steps: 0 });
    const lease = await new EndpointLeaseManager().acquire(vmUrl);
    const previousClicks = clicks;
    try {
      const waiting = await cli('explore', 'start', ...common, ...connected, '--scope', 'impacted', '--max-ms', '300');
      const timedOut = await finished(waiting.taskId);
      expect(timedOut).toMatchObject({ reason: 'time-budget', steps: 0 });
      expect(timedOut.unresolved).toHaveLength(3);
      expect(timedOut.impactedPaths).toHaveLength(5);
      expect(timedOut.unobservedActions.length).toBeGreaterThan(0);
      expect(clicks).toBe(previousClicks);
      // Hold the lease until cancellation so the task cannot finish before stop reaches the worker.
      const next = await cli('explore', 'start', ...common, ...connected, '--scope', 'impacted');
      await control('stop', next.taskId);
      expect(await finished(next.taskId)).toMatchObject({ state: 'cancelled', steps: 0 });
    } finally { await lease.release(); }
    expect([...methods].filter(method => /source|model|analyzer/i.test(method))).toEqual([]);
    expect(await readdir(cwd)).toEqual(['fliwright.config.ts']);
    await cli('session', 'close', ...connected);
    expect(await control('status', taskId)).toMatchObject({ state: 'completed' });
    const path = ['generate-test', '--from', selected.surfaceId, '--to', assets, '--scenario', 'guest', '--build-id', 'debug',
      '--output-file', 'assets.test.ts'];
    const draft = await cli(...path);
    expect(draft.testCode).toContain('expect(step1).toEqual(');
    expect((await cli('map', 'evidence', '--evidence-id', draft.evidenceIds[0])).data.trace.attempts[0].outcome).toBe('transition');
    expect(await cli(...path, '--preview', draft.previewId, '--reject')).toMatchObject({ status: 'rejected' });
    await expect(cli(...path, '--preview', 'stale', '--approve')).rejects.toThrow('STALE_PREVIEW');
    expect(await readdir(cwd)).toEqual(['fliwright.config.ts']);
    await cli(...path, '--preview', draft.previewId, '--approve');
    await symlink(join(process.cwd(), 'node_modules'), join(cwd, 'node_modules'), 'dir');
    const verify = () => executeCli(['run', '--test', 'assets.test.ts', '--build-id', 'debug', '--vm-url', vmUrl,
      '--cwd', cwd, '--json', '--recording-mode', 'off', '--screenshot', 'off']);
    const coverage = async () => (await cli('map', 'coverage', '--build-id', 'debug')).groups[0];
    expect((await coverage()).locallyVerified).toBe(0);
    diverge = true;
    const failed = await verify();
    expect(failed.exitCode, failed.stdout.slice(0, 1000)).toBe(1);
    expect(JSON.parse(failed.stdout).data.results[0].error).toContain('AssertionError');
    expect(await coverage()).toMatchObject({ locallyVerified: 0, tests: [{ status: 'failed' }] });
    diverge = false;
    const beforeMismatch = clicks;
    await expect(cli('app', 'discover', '--mode', 'blackbox', '--vm-url', vmUrl, '--build-id', 'other'))
      .rejects.toThrow('DISCOVERY_BUILD_MISMATCH');
    for (buildId of ['different', undefined]) {
      const mismatch = await verify();
      expect(mismatch.exitCode).toBe(1);
      expect(JSON.parse(mismatch.stdout).data.results[0].error).toContain('FLIWRIGHT_BUILD_ID');
      expect(clicks).toBe(beforeMismatch);
      expect((await coverage()).locallyVerified).toBe(0);
    }
    buildId = 'debug';
    const passed = await verify();
    expect(passed.exitCode, passed.stdout.slice(0, 1000)).toBe(0);
    expect((await coverage()).locallyVerified).toBe(1);
    expect((await cli('map', 'coverage', '--build-id', 'other')).groups[0].locallyVerified).toBe(0);
    await writeFile(join(cwd, 'assets.test.ts'), 'test("empty", () => {});');
    expect((await verify()).exitCode).not.toBe(0);
    expect((await coverage()).locallyVerified).toBe(1);
    pauseObservation = true;
    const interrupted = await cli('explore', 'start', ...common, '--vm-url', vmUrl, '--request-key', 'lost');
    await control('pause', interrupted.taskId);
    const status = await cli('session', 'status', '--session', interrupted.sessionId);
    process.kill(status.pid, 'SIGKILL');
    await delay(150);
    expect(await control('status', interrupted.taskId)).toMatchObject({ state: 'lost', reason: 'session-unavailable' });
    expect(await cli('explore', 'start', ...common, '--vm-url', vmUrl, '--request-key', 'lost')).toMatchObject({ taskId: interrupted.taskId, state: 'lost' });
    await expect(cli('explore', 'start', ...common, '--device-id', 'other-device', '--request-key', 'lost'))
      .rejects.toThrow('REQUEST_CONFLICT');
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd });
    const paused = await cli('explore', 'start', ...common, '--vm-url', vmUrl, '--request-key', 'switch');
    await control('pause', paused.taskId);
    execFileSync('git', ['symbolic-ref', 'HEAD', 'refs/heads/other'], { cwd });
    await expect(control('resume', paused.taskId)).rejects.toThrow('TASK_UNAVAILABLE');
    await cli('explore', 'stop', '--task-id', paused.taskId, '--session', paused.sessionId);
    expect(['cancelled', 'workspace-changed']).toContain((await finished(paused.taskId)).reason);
    const released = await new EndpointLeaseManager().acquire(vmUrl, { signal: AbortSignal.timeout(3000) });
    await released.release();
  } finally {
    for (const id of sessions) await cli('session', 'close', '--session', id).catch(() => {});
    await executeCli(['server', 'stop', '--json', '--cwd', cwd]);
    for (const client of vm.clients) client.terminate();
    await new Promise<void>(resolve => vm.close(() => resolve()));
    vi.unstubAllEnvs();
    await rm(scratch, { recursive: true, force: true });
  }
}, 60000);
