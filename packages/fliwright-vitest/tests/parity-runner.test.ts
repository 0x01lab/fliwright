import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

it('writes retry and preparation reports even when Flutter evidence is unavailable', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fliwright-parity-runner-'));
  try {
    const runs = join(root, 'runs');
    const resultsPath = join(root, 'results.jsonl');
    const runner = fileURLToPath(new URL('../src/runner.ts', import.meta.url));
    const fixtureModule = fileURLToPath(new URL('../src/index.ts', import.meta.url));
    await writeFile(join(root, 'vitest.config.mjs'), `export default { test: {
      runner: ${JSON.stringify(runner)}, include: ['parity.test.mjs'], maxWorkers: 1,
    } };`);
    await writeFile(join(root, 'parity.test.mjs'), `
      import { createFliwrightTest, createParityTest } from ${JSON.stringify(fixtureModule)};
      let visits = 0;
      const driver = {
        app: { async invoke(_capability, method) { if (method === 'unavailable') throw Error('Fixture unavailable'); } },
        sendRequest: async () => ({ success: true, count: 1, matches: [{ text: '30', properties: {} }] }),
        getDiagnostics: () => [], healing: { getReports: () => [] }, mock: {}, dispose: async () => {},
      };
      const base = createFliwrightTest({
        vmServiceUrl: 'ws://parity-joint-test', recording: { mode: 'off' }, log: { format: 'silent' },
        scenarios: {
          ready: { name: 'ready', layers: [] },
          broken: { name: 'broken', layers: [{ kind: 'app', capability: 'fixture', method: 'unavailable' }] },
        },
      }, { driverProvider: async () => driver });
      const reference = {
        contractVersion: 1, kind: 'fake', actions: {}, observations: new Set(['amount']),
        async open() {
          const raw = ++visits === 1 ? '29' : '30';
          return { build: 'ref', capabilities: new Set(),
            async readReadiness() { return { ready: true, source: 'fake browser' }; },
            async observe() { return { raw, source: 'fake', observedAt: 0 }; }, async close() {} };
        },
      };
      const candidate = { build: 'test', readiness: async () => ({ ready: true, source: 'fake Flutter' }), actions: {}, observations: {
        amount: { kind: 'text', locator: ({ page }) => page.getByKey('amount') },
      } };
      const fixture = { id: 'fixture', version: '1', flutterScenario: 'ready',
        async readInput() { return { source: 'test', revision: '1', values: {} }; } };
      const definition = { id: 'case', version: '1', execution: 'ordered', steps: [{ kind: 'checkpoint', id: 'calculation',
        fields: [{ id: 'amount', observation: 'amount', rule: { kind: 'decimal' }, dependsOn: [] }] }] };
      createParityTest(base, { reference, candidate, fixture })('retries', definition, { retry: 1 });
      createParityTest(base, { reference, candidate, fixture: { ...fixture, flutterScenario: 'broken' } })('prepare fails', definition);
      let evidenceUnavailable = false;
      const unresponsive = createFliwrightTest({
        vmServiceUrl: 'ws://parity-unresponsive', log: { format: 'silent' },
        recording: { mode: 'standard', failureCaptureBudgetMs: 3000, testFinalizationBudgetMs: 500 },
        scenarios: { ready: { name: 'ready', layers: [] } },
      }, { driverProvider: async () => ({
        ...driver,
        sendRequest: (...args) => evidenceUnavailable ? new Promise(() => {}) : driver.sendRequest(...args),
      }) });
      unresponsive.beforeEach(async ({ task, page }) => {
        if (task.name === 'preparation fails with unavailable evidence') {
          evidenceUnavailable = true;
          throw Error('Preparation failed before comparison');
        }
      });
      createParityTest(unresponsive, { reference, candidate, fixture })('preparation fails with unavailable evidence', definition);
    `);
    const vitest = fileURLToPath(new URL('../../../node_modules/vitest/vitest.mjs', import.meta.url));
    let exitCode: number | undefined;
    try {
      await promisify(execFile)(process.execPath, [vitest, 'run'], { cwd: root, timeout: 15_000,
        env: { ...process.env, FLIWRIGHT_RUN_ID: 'parity-runner', FLIWRIGHT_RUNS_ROOT: runs,
          FLIWRIGHT_RECORDING_MODE: 'off', FLIWRIGHT_SESSION_RESULTS_PATH: resultsPath } });
    } catch (error) { exitCode = (error as { code?: number }).code; }
    expect(exitCode).toBe(1);

    const results = (await readFile(resultsPath, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    expect(results.map(result => result.parity?.status), JSON.stringify(results.map(result => result.runnerErrors)))
      .toEqual(['MISMATCH', 'PASS', 'ERROR', 'ERROR']);
    expect(new Set(results.slice(0, 2).map(result => result.attemptId)).size).toBe(2);
    const pass = results[1];
    const passReport = JSON.parse(await readFile(join(runs, 'parity-runner', 'tests', pass.testId, 'attempts', pass.attemptId, pass.parity.reportPath), 'utf8'));
    expect(passReport.readiness.filter(entry => entry.phase === 'initial').map(entry => [entry.role, entry.status]))
      .toEqual([['reference', 'READY'], ['candidate', 'READY']]);
    expect(passReport.execution).toBe('ordered');
    const prepare = results[2];
    const path = join(runs, 'parity-runner', 'tests', prepare.testId, 'attempts', prepare.attemptId, prepare.parity.reportPath);
    expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({
      status: 'ERROR', execution: 'ordered',
      targets: { candidate: { issue: { phase: 'prepare', message: expect.stringContaining('Fixture unavailable') } } },
    });
    const unavailable = results[3];
    const reportPath = join(runs, 'parity-runner', 'tests', unavailable.testId, 'attempts', unavailable.attemptId, unavailable.parity.reportPath);
    expect(JSON.parse(await readFile(reportPath, 'utf8'))).toMatchObject({
      status: 'ERROR',
      targets: { candidate: { issue: { phase: 'prepare', message: 'Preparation failed before comparison' } } },
    });
  } finally { await rm(root, { recursive: true, force: true }); }
}, 20_000);
