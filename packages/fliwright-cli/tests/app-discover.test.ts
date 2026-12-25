import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FliwrightDriver } from '@fliwright/core';
import { expect, it, vi } from 'vitest';
import { CommandRegistry } from '../src/CommandRegistry.js';
import { executeCli } from '../src/index.js';
import { registerFinite } from '../src/registry/finite.js';

it('validates discovery mode before connecting and reports bridge failures as JSON', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'fliwright-discover-contract-'));
  const driver = new FliwrightDriver();
  const send = vi.spyOn(driver, 'sendRequest');
  const sessionProvider = vi.fn(async () => ({ driver, vmServiceUrl: 'ws://localhost:9876/discovery-contract/ws' }));
  const registry = new CommandRegistry();
  registerFinite(registry, { app: { sessionProvider } });
  const run = (...args: string[]) => executeCli(['app', 'discover', '--cwd', cwd, '--json', ...args], registry);
  try {
    expect((await run()).exitCode).toBe(2);
    const denied = await run('--mode', 'whitebox');
    expect(denied.exitCode).toBe(2);
    expect(JSON.parse(denied.stdout)).toMatchObject({ ok: false, error: { code: 'DISCOVERY_MODE_DENIED' } });
    expect(sessionProvider).not.toHaveBeenCalled();

    send.mockRejectedValueOnce(new Error('VM Service error [-32601]: Method not found'));
    const unavailable = await run('--mode', 'blackbox');
    expect(unavailable.exitCode).toBe(3);
    expect(JSON.parse(unavailable.stdout)).toMatchObject({ ok: false, error: { code: 'DISCOVERY_BRIDGE_UNAVAILABLE' } });

    send.mockResolvedValueOnce({ protocolVersion: 2 });
    const incompatible = await run('--mode', 'blackbox');
    expect(incompatible.exitCode).toBe(3);
    expect(JSON.parse(incompatible.stdout)).toMatchObject({ ok: false, error: { code: 'DISCOVERY_PROTOCOL_MISMATCH' } });
    expect(send.mock.calls).toEqual(Array.from({ length: 2 }, () => ['ext.fliwright.discover', { mode: 'blackbox', protocolVersion: '1' }]));
    vi.stubEnv('FLIWRIGHT_RUNTIME_ROOT', join(cwd, 'runtime'));
    const project = await mkdtemp(join(cwd, 'project-'));
    send.mockResolvedValueOnce({ protocolVersion: 1, frameId: 'first', views: [{ viewId: '0',
      viewport: { x: 0, y: 0, width: 320, height: 640 }, targets: [] }] }).mockRejectedValueOnce(new Error('capture timed out'));
    const result = await executeCli(['app', 'discover', '--cwd', project, '--json', '--mode', 'blackbox', '--include-screenshot',
      '--build-id', 'debug', '--scenario-id', 'guest', '--state-id', 'ready'], registry);
    expect(send.mock.calls[2]).toEqual(['ext.fliwright.discover', { mode: 'blackbox', protocolVersion: '1', captureScreenshot: 'true' }]);
    expect(JSON.parse(result.stdout)).toMatchObject({ ok: true, data: { frameId: 'first', screenshotStatus: 'frame-unavailable',
      context: { buildId: 'debug', scenarioId: 'guest', stateId: 'ready' }, overlay: { pendingCount: 0 } } });
  } finally {
    vi.unstubAllEnvs();
    await driver.dispose();
    await rm(cwd, { recursive: true, force: true });
  }
});
