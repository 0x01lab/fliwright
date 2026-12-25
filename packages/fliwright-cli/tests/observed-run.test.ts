import { expect, it } from 'vitest';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { openProject } from '@fliwright/client';
import { connectSharedServer } from '../src/session/shared/client.js';
import { RunObserver } from '../src/session/RunObservation.js';

it.each([false, true])('observes a run without control or raw output (Fliwright runner: %s)', async (withRunner) => {
  const root = await realpath(await mkdtemp('/tmp/fw-observe-'));
  const cwd = join(root, 'app');
  await mkdir(cwd);
  await symlink(resolve('node_modules'), join(cwd, 'node_modules'));
  await writeFile(join(cwd, 'fliwright.config.ts'), 'export default {}');
  if (withRunner) {
    const runner = resolve('../fliwright-vitest/dist/runner.js');
    await writeFile(join(cwd, 'vitest.config.mjs'), `export default { test: { runner: ${JSON.stringify(runner)} } };`);
  }
  const integration = resolve('../fliwright-vitest/dist/index.js');
  await writeFile(join(cwd, 'observed.test.mjs'), `
    ${withRunner ? `import { createFliwrightTest, expect } from ${JSON.stringify(integration)};
    const test = createFliwrightTest({ vmServiceUrl: 'ws://fixture', log: { format: 'silent' } }, {
      driverProvider: async () => ({
        sendRequest: async method => {
          if (method === 'ext.fliwright.action') await hold();
          if (method === 'ext.fliwright.resolve') return { matches: [{ id: 'paid' }] };
          return { success: true, screenshot: 'YQ==', target: { kind: 'coordinate', x: 1, y: 2 } };
        },
        getDiagnostics: () => [], healing: { getReports: () => [] }, mock: {}, dispose: async () => {},
      }),
    });` : `import { test } from 'vitest';`}
    import { existsSync } from 'node:fs';
    async function hold() {
      console.log('private output');
      const end = Date.now() + 10000;
      while (!existsSync('finish') && Date.now() < end) await new Promise(r => setTimeout(r, 30));
    }
    test('checkout', ${withRunner ? `async ({ page }) => { await page.getByKey('pay').click(); await expect(page.getByKey('paid')).toBeVisible(); }` : 'hold'});`);
  const { client, hello } = (await connectSharedServer(root))!;
  const reader = (await connectSharedServer(root))!.client;
  try {
    const projectHandle = await openProject(client, cwd, 'blackbox', ['observe', 'execute', 'control'], 'run');
    const trusted = await openProject(reader, cwd, 'blackbox', ['observe', 'execute'], 'watch');
    const basic = await openProject(reader, cwd, 'blackbox', ['observe'], 'watch');
    const input = { deviceId: 'emulator-5554', test: 'observed.test.mjs', selfManagedApp: true, runsRoot: join(root, 'runs') };
    const task = await client.call<any>('task.start', { projectHandle, kind: 'run', source: 'Codex', requestKey: 'external', input });
    const ref = { taskId: task.taskId, runId: task.runId };
    const view = { ...ref, projectHandle: trusted, view: 'observation' };
    const sub = await reader.call<any>('task.subscribe', view);
    expect(sub.snapshot).toMatchObject({ source: 'Codex', ...ref });
    const events: any[] = [];
    reader.on('task.event', e => events.push(e));
    const expected = (status: string) => [
      { title: 'checkout', status },
      ...(withRunner ? [{ action: 'tap', target: 'key=pay', status }] : []),
      ...(withRunner && status === 'passed' ? [{ action: 'expect', status }] : []),
    ];
    await expect.poll(() => reader.call('task.snapshot', view), { timeout: 10000 }).toMatchObject({ deviceId: 'emulator-5554', steps: expected('running') });
    await expect.poll(() => events.some(e => e.subscriptionId === sub.subscriptionId)).toBe(true);
    expect(await reader.call('task.list', { projectHandle: trusted, view: 'observation' })).toMatchObject({ items: [{ source: 'Codex', state: 'running', title: 'checkout' }] });
    const otherRoot = join(root, 'other');
    await mkdir(otherRoot);
    await writeFile(join(otherRoot, 'fliwright.config.ts'), 'export default {}');
    const other = await openProject(reader, otherRoot, 'blackbox', ['observe', 'execute'], 'other');
    expect(await reader.call('task.list', { projectHandle: other, view: 'observation' })).toMatchObject({ items: [] });
    await expect(reader.call('task.snapshot', { ...view, projectHandle: other })).rejects.toMatchObject({ code: 'TASK_UNAVAILABLE' });
    await expect(reader.call('task.snapshot', { ...view, runId: 'stale' })).rejects.toMatchObject({ code: 'RUN_MISMATCH' });
    const limited = await reader.call<any>('task.snapshot', { ...view, projectHandle: basic });
    const basicList = await reader.call('task.list', { projectHandle: basic, view: 'observation' });
    expect(JSON.stringify(basicList)).not.toContain('checkout');
    expect(limited.steps).toBeUndefined();
    expect(limited.deviceId).toBeUndefined();
    expect(JSON.stringify(limited)).not.toContain('checkout');
    expect(await client.call('task.snapshot', { projectHandle, ...ref })).toMatchObject({ controlEpoch: task.controlEpoch, allowedActions: task.allowedActions });
    await writeFile(join(cwd, 'finish'), '');
    await expect.poll(() => reader.call('task.snapshot', view), { timeout: 10000 }).toMatchObject({ state: 'completed', passed: 1, steps: expected('passed') });
    const terminal = await reader.call<any>('task.snapshot', view);
    expect(JSON.stringify(terminal)).not.toContain('private output');
    expect(terminal.result).toBeUndefined();
    const late = await reader.call<any>('task.subscribe', view);
    expect(late.snapshot).toEqual(terminal);
    expect(await client.call('task.snapshot', { ...ref, projectHandle })).not.toHaveProperty('observation');
  } finally {
    await writeFile(join(cwd, 'finish'), '');
    reader.close();
    client.close();
    if (hello.pid) process.kill(hello.pid);
    await rm(root, { recursive: true, force: true });
  }
}, 30000);

it('keeps retry attempts separate and counts the case exactly once after truncation', async () => {
  const observer = new RunObserver();
  const taskId = 'checkout';
  const progress = (status: 'queued' | 'running' | 'failed' | 'passed', attemptId?: string) => observer.receive({
    type: 'test', value: { taskId, titlePath: ['checkout'], filePath: 'checkout.test.ts', status, attemptId },
  });
  progress('queued');
  progress('running');
  progress('failed', 'attempt-0');
  progress('running', 'attempt-1');
  expect(observer.snapshot).toMatchObject({
    total: 1, failed: 0, steps: [
      { status: 'failed', attemptId: 'attempt-0' }, { status: 'running', attemptId: 'attempt-1' },
    ]
  });
  for (let index = 1; index <= 140; index++) {
    for (const status of ['running', 'passed'] as const) {
      observer.receive({
        type: 'operation', value: {
          kind: 'operation', taskId, attemptId: 'attempt-1',
          operationId: `action-${index}`, testName: 'checkout', action: 'tap', status,
          startedAt: '2026-01-01T00:00:00.000Z'
        }
      });
    }
  }
  progress('passed', 'attempt-1');
  progress('passed');
  progress('passed');
  expect(observer.snapshot).toMatchObject({ total: 1, failed: 0, passed: 1, truncated: true });
  expect(observer.snapshot.steps).toHaveLength(128);
  expect(observer.snapshot.steps.at(-1)?.id).toBe('checkout:attempt-1:action-140');
});
