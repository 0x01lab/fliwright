import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { getIosSimulatorDiagnostics } from '../src/index.js';
import { requireAttemptContext } from '../src/AttemptContext.js';

const { collect } = vi.hoisted(() => ({ collect: vi.fn(async function* () {
  yield { source: 'CoreSimulator', stdout: 'device-specific boot failure' };
}) }));
vi.mock('@fliwright/native', async importOriginal => ({
  ...await importOriginal<typeof import('@fliwright/native')>(), collectIosSimulatorLogs: collect,
}));

afterEach(() => vi.unstubAllEnvs());

it('persists running steps and failed command output, then captures registered device logs once', async ({ task }) => {
  const dir = await mkdtemp(join(tmpdir(), 'fliwright-ios-progress-'));
  try {
    const events = join(dir, 'progress.jsonl');
    vi.stubEnv('FLIWRIGHT_TEST_PROGRESS_FILE', events);
    const diagnostics = await getIosSimulatorDiagnostics(task);
    const path = join(requireAttemptContext(task).artifactStore.runDir, 'logs/ios-simulator.log');
    const device = 'F643C25F-CCE5-40E5-89BA-51EC907F5752';
    await diagnostics.registerDevice(device);
    diagnostics.setAppProcess('Example Runner');
    const failure = Object.assign(new Error('simctl failed'), { code: 149, stdout: 'boot pending', stderr: 'device busy' });

    await expect(diagnostics.step('Boot simulator', async () => {
      expect(await readFile(path, 'utf8')).toMatch(/START.*Boot simulator/);
      expect(await readFile(events, 'utf8')).toContain('Boot simulator');
      throw failure;
    })).rejects.toBe(failure);
    await diagnostics.step('Read app metadata', async () => ({ stdout: 'build=123', stderr: '' }), result => result);
    await Promise.all([diagnostics.collectFailureLogs(), diagnostics.collectFailureLogs()]);

    expect(collect).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ deviceId: device, appProcess: 'Example Runner' }));
    expect(await readFile(path, 'utf8')).toMatch(/FAIL.*Boot simulator.*exit 149[\s\S]*boot pending[\s\S]*device busy[\s\S]*build=123[\s\S]*device-specific boot failure/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
