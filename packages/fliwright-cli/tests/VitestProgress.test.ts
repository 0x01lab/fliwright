import { expect, it, vi } from 'vitest';
import { access, appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { FLIWRIGHT_TEST_PROGRESS_FILE } from '@fliwright/core';
import { createVitestProgressReporter } from '../src/VitestProgress.js';
import { runCommand } from '../src/commands/run.js';

it('parses split and batched events without treating ordinary stdout as progress', async () => {
  const updates: unknown[] = [];
  const reporter = await createVitestProgressReporter(event => updates.push(event));
  const event = { filePath: '/tests/a.ts', titlePath: ['suite > nested', '中文 / case'], status: 'passed', durationMs: 3 };
  try {
    reporter.onOutput('ordinary log\nFLIWRIGHT_TEST_PRO');
    reporter.onOutput(`GRESS=${JSON.stringify(event).slice(0, 40)}`);
    reporter.onOutput(`${JSON.stringify(event).slice(40)}\nFLIWRIGHT_TEST_PROGRESS=invalid\nFLIWRIGHT_TEST_PROGRESS={"status":"passed"}\n`);
    reporter.onOutput(`FLIWRIGHT_TEST_PROGRESS=${JSON.stringify({ ...event, status: 'running' })}\n`);
    expect(updates).toEqual([event, { ...event, status: 'running' }]);
  } finally { await reporter.dispose(); }
  await expect(access(reporter.path)).rejects.toThrow();
});

it.each([false, true])('reports live CLI progress and preserves custom runner hooks (custom=%s)', async (customRunner) => {
  const root = await mkdtemp(join(tmpdir(), 'fliwright-cli-live-progress-'));
  try {
    await writeFile(join(root, 'fliwright.config.ts'), "export default { recording: { mode: 'off' } };");
    await writeFile(join(root, 'progress.test.mjs'), `import { test, describe } from 'vitest';
      import { appendFileSync, existsSync } from 'node:fs';
      describe('suite', () => {
        test('first', () => {
          const event = { kind: 'ios-simulator', testName: 'first', attemptId: 'attempt-0', message: 'START Boot simulator' };
          appendFileSync(process.env[${JSON.stringify(FLIWRIGHT_TEST_PROGRESS_FILE)}], JSON.stringify(event) + '\\n');
        });
        test('second', async () => {
          const deadline = Date.now() + 8000;
          while (!existsSync(${JSON.stringify(join(root, 'received'))}) && Date.now() < deadline) await new Promise(r => setTimeout(r, 10));
          if (!existsSync(${JSON.stringify(join(root, 'received'))})) throw new Error('live result was not delivered');
        });
      });`);
    if (customRunner) {
      await writeFile(join(root, 'vitest.config.mjs'), "export default { test: { runner: './custom-runner.mjs' } };");
      await writeFile(join(root, 'custom-runner.mjs'), `import { TestRunner } from ${JSON.stringify(import.meta.resolve('vitest'))};
        import { writeFile } from 'node:fs/promises';
        export default class extends TestRunner {
          async onBeforeRunTask(task) { await super.onBeforeRunTask?.(task); await writeFile(${JSON.stringify(join(root, 'custom-hook'))}, 'ran'); }
        }`);
    }
    const updates: unknown[] = [];
    const diagnostics: unknown[] = [];
    const result = await runCommand({ cwd: root, testPattern: 'progress.test.mjs', runsRoot: join(root, 'runs'), print: false }, {
      resolveVmUrl: async () => 'ws://unused',
      onDiagnosticProgress: event => diagnostics.push(event),
      onTestProgress: event => {
        updates.push(event);
        if (event.titlePath.at(-1) === 'first' && event.status === 'passed' && !event.attemptId) writeFileSync(join(root, 'received'), 'ready');
      },
    });
    expect(result, JSON.stringify({ updates, result })).toMatchObject({ passed: true, passedTests: 2 });
    if (customRunner) await expect(access(join(root, 'custom-hook'))).resolves.toBeUndefined();
    expect(diagnostics).toEqual([{ kind: 'ios-simulator', testName: 'first', attemptId: 'attempt-0', message: 'START Boot simulator' }]);
    expect(updates.filter(event => !(event as { attemptId?: string }).attemptId)).toEqual([
      expect.objectContaining({ titlePath: ['suite', 'first'], status: 'queued', taskId: expect.any(String) }),
      expect.objectContaining({ titlePath: ['suite', 'second'], status: 'queued', taskId: expect.any(String) }),
      expect.objectContaining({ titlePath: ['suite', 'first'], status: 'running' }),
      expect.objectContaining({ titlePath: ['suite', 'first'], status: 'passed' }),
      expect.objectContaining({ titlePath: ['suite', 'second'], status: 'running' }),
      expect.objectContaining({ titlePath: ['suite', 'second'], status: 'passed' }),
    ]);
    expect(updates.filter(event => (event as { attemptId?: string }).attemptId)).toEqual([
      expect.objectContaining({ titlePath: ['suite', 'first'], attemptId: 'attempt-0', status: 'running' }),
      expect.objectContaining({ titlePath: ['suite', 'first'], attemptId: 'attempt-0', status: 'passed' }),
      expect.objectContaining({ titlePath: ['suite', 'second'], attemptId: 'attempt-0', status: 'running' }),
      expect.objectContaining({ titlePath: ['suite', 'second'], attemptId: 'attempt-0', status: 'passed' }),
    ]);
  } finally { await rm(root, { recursive: true, force: true }); }
}, 30000);

it('delivers split worker progress without waiting for reporter stdout', async () => {
  const updates: unknown[] = [];
  const reporter = await createVitestProgressReporter(event => updates.push(event));
  const event = { filePath: '/tests/live.ts', titlePath: ['first'], status: 'passed' };
  try {
    const encoded = JSON.stringify(event);
    await appendFile(reporter.eventsPath, encoded.slice(0, 20));
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(updates).toEqual([]);
    await appendFile(reporter.eventsPath, encoded.slice(20) + '\n');
    await vi.waitFor(() => expect(updates).toEqual([event]));
  } finally { await reporter.dispose(); }
});

it('publishes two live workers and retains a failed attempt when its retry starts', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fliwright-cli-parallel-progress-'));
  const gate = join(root, 'parallel-ready');
  try {
    await writeFile(join(root, 'vitest.config.mjs'), 'export default { test: { maxWorkers: 2, pool: "forks" } };');
    const waitForBoth = `import { existsSync } from 'node:fs';
      async function waitForBoth() {
        const deadline = Date.now() + 4000;
        while (!existsSync(${JSON.stringify(gate)}) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
        if (!existsSync(${JSON.stringify(gate)})) throw new Error('Workers were not observed together');
      }`;
    await writeFile(join(root, 'a.test.mjs'), `import { test } from 'vitest'; ${waitForBoth}
      let tries = 0;
      test('same / name', { retry: 1 }, async () => {
        await waitForBoth();
        if (++tries === 1) throw new Error('Retry this attempt');
      });`);
    await writeFile(join(root, 'b.test.mjs'), `import { test } from 'vitest'; ${waitForBoth}
      test('same / name', waitForBoth);`);
    const updates: import('../src/VitestProgress.js').TestProgress[] = [];
    const active = new Set<string>();
    const result = await runCommand({ cwd: root, testPattern: '**/*.test.mjs', runsRoot: join(root, 'runs'), print: false }, {
      resolveVmUrl: async () => 'ws://unused',
      onTestProgress(event) {
        updates.push(event);
        if (!event.attemptId && event.status === 'running' && event.taskId) {
          active.add(event.taskId);
          if (active.size === 2) writeFileSync(gate, 'both workers reached the test');
        }
      },
    });
    expect(result, JSON.stringify(updates)).toMatchObject({ passed: true, passedTests: 2 });
    expect(active.size).toBe(2);
    expect(updates.filter(event => event.filePath.endsWith('/a.test.mjs') && event.attemptId)
      .map(({ attemptId, status }) => [attemptId, status])).toEqual([
      ['attempt-0', 'running'], ['attempt-0', 'failed'], ['attempt-1', 'running'], ['attempt-1', 'passed'],
    ]);
  } finally { await rm(root, { recursive: true, force: true }); }
}, 20000);

it('uses only structured worker records for shared observation', async () => {
  const events: unknown[] = [];
  const reporter = await createVitestProgressReporter(event => events.push(event), undefined, event => events.push(event));
  const fake = { taskId: 't', filePath: '/tests/a.ts', titlePath: ['console output'], status: 'passed' };
  const operation = { kind: 'operation', taskId: 't', attemptId: 'attempt-0', testName: 'case', operationId: 'action-1',
    action: 'tap', target: 'key=pay', status: 'running', startedAt: '2026-01-01T00:00:00.000Z' };
  try {
    reporter.onOutput(`FLIWRIGHT_TEST_PROGRESS=${JSON.stringify(fake)}\nFLIWRIGHT_TEST_PROGRESS=${JSON.stringify(operation)}\n`);
    await appendFile(reporter.eventsPath, [{ ...operation, target: 'text=unsafe' }, { ...operation, raw: 'unsafe' }, operation]
      .map(event => JSON.stringify(event) + '\n').join(''));
  } finally { await reporter.dispose(); }
  expect(events).toEqual([operation]);
});
