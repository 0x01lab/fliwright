import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { sessionOpenCommand } from '../src/session/client.js';

vi.mock('node:child_process', async (original) => ({
  ...await original<typeof import('node:child_process')>(),
  spawn: () => ({ exitCode: null, signalCode: null, once() {}, unref() {} }),
}));
afterEach(() => { vi.restoreAllMocks(); });

it('gives a device time to build and install Flutter and reports a startup timeout', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'fliwright-startup-'));
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort(new DOMException('Timed out', 'TimeoutError')));
  try {
    await expect(sessionOpenCommand({ cwd, deviceId: 'simulator' })).rejects.toMatchObject({ code: 'SESSION_START_TIMEOUT' });
    expect(timeout.mock.calls[0][0]).toBeGreaterThan(180_000);
    await expect(sessionOpenCommand({ cwd })).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(timeout).toHaveBeenLastCalledWith(30_000);
  } finally { await rm(cwd, { recursive: true, force: true }); }
});
