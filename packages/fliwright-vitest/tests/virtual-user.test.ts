import { expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

it('applies the selected virtual user once per attempt, retaining project fixtures, platform and identity', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fliwright-virtual-user-'));
  const sessions = join(root, 'sessions.jsonl');
  const integration = fileURLToPath(new URL('../src/index.ts', import.meta.url));
  const runner = fileURLToPath(new URL('../src/runner.ts', import.meta.url));
  try {
    await writeFile(join(root, 'vitest.config.mjs'), `export default { test: {
      include: ['cases.test.mjs'], runner: ${JSON.stringify(runner)}, maxWorkers: 1,
    } };`);
    await writeFile(join(root, 'cases.test.mjs'), `
      import { expect } from 'vitest';
      import { createFliwrightTest, extendFliwrightTest } from ${JSON.stringify(integration)};
      const calls = [];
      let loggedIn = false;
      const driver = { app: { invoke: async (capability, method, input) => {
          if (method === 'seedLoggedIn') loggedIn = input.preset === 'bob';
          if (method === 'clearSession') loggedIn = false;
          calls.push(method);
          return { isAuthenticated: loggedIn };
        } },
        sendRequest: async () => ({ success: true, operatingSystem: 'Android' }), getDiagnostics: () => [],
        healing: { getReports: () => [] }, mock: {}, dispose: async () => {} };
      const users = { alice: { name: 'Alice', description: 'First visit', scenarios: ['guest', 'ready'] },
        bob: { name: 'Bob', scenarios: ['member'] } };
      const config = { vmServiceUrl: 'ws://unused', recording: { mode: 'standard', testFinalScreenshots: false },
        requireAssertions: false, log: { format: 'silent' }, users, scenarios: {
          guest: { name: 'guest', layers: [{ kind: 'auth', state: 'guest' }] },
          member: { name: 'member', layers: [{ kind: 'auth', state: 'authenticated', preset: 'bob' }] },
          outage: { name: 'outage', layers: [{ kind: 'app', capability: 'fixture', method: 'outage' }] },
          ready: { name: 'ready', layers: [{ kind: 'app', capability: 'fixture', method: 'prepare' }] },
        } };
      const provider = { driverProvider: async () => driver };
      const base = createFliwrightTest(config, provider);
      const test = extendFliwrightTest(base, {
        project: async ({}, use) => { await use('injected'); },
      });
      expect(() => test.as('alice').scenario('member')).toThrow(/auth.*more than once/);
      expect(() => test.as('unknown')).toThrow(/unknown virtual user/i);
      const selected = createFliwrightTest({ ...config, defaultScenario: 'outage' }, provider);
      expect(() => selected.as('bob').scenario('ready')).toThrow(/conflicts/);
      selected.as('bob')('default extra', () => {
        expect(calls.splice(0)).toEqual(['seedLoggedIn', 'getStatus', 'outage']);
      });
      const alice = test.as('alice');
      let tries = 0;
      alice.scenario('outage').platform('android').for(['market'])('alice %s', { retry: 1 }, async (_, { task, project }) => {
        expect(project).toBe('injected');
        expect(task.meta.fliwrightUser).toEqual({ id: 'alice', name: 'Alice' });
        expect(calls.splice(0)).toEqual(['clearSession', 'getStatus', 'prepare', 'outage']);
        loggedIn = true;
        expect(++tries).toBe(2);
      });
      test.as('bob')('bob baseline', () => {
        expect(calls.splice(0)).toEqual(['seedLoggedIn', 'getStatus']);
      });
      alice('alice baseline', () => {
        expect(calls.splice(0)).toEqual(['clearSession', 'getStatus', 'prepare']);
      });
    `);
    const child = spawn(process.execPath, [fileURLToPath(new URL('../../../node_modules/vitest/vitest.mjs', import.meta.url)),
      'run', '--config', join(root, 'vitest.config.mjs')], {
      cwd: root, timeout: 20_000, env: { ...process.env, FLIWRIGHT_RUN_ID: 'virtual-user',
        FLIWRIGHT_RUNS_ROOT: join(root, 'runs'), FLIWRIGHT_SESSION_RESULTS_PATH: sessions },
    });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    const code = await new Promise<number | null>((resolve, reject) => { child.once('error', reject); child.once('close', resolve); });
    expect(code, output).toBe(0);
    const results = (await readFile(sessions, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    expect(results.map(result => result.testOutcome)).toEqual(Array(5).fill('passed'));
    expect(results.map(result => result.virtualUser.id)).toEqual(['bob', 'alice', 'alice', 'bob', 'alice']);
    for (const result of results) {
      const attempt = join(root, 'runs', result.runId, 'tests', encodeURIComponent(result.testId), 'attempts', result.attemptId);
      const timeline = JSON.parse(await readFile(join(attempt, 'timeline.json'), 'utf8'));
      expect(timeline.nodes.filter((node: { metadata?: { virtualUser?: unknown } }) => node.metadata?.virtualUser))
        .toEqual([expect.objectContaining({ metadata: expect.objectContaining({ virtualUser: result.virtualUser }) })]);
    }
  } finally { await rm(root, { recursive: true, force: true }); }
}, 30_000);
