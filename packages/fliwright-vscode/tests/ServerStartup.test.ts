import { expect, it, vi } from 'vitest';
import { ensureServer } from '../src/session/ServerStartup.js';

it('reuses a compatible server and prompts only on missing installation', async () => {
  const start = vi.fn().mockResolvedValue(undefined);
  const install = vi.fn().mockResolvedValue(true);
  expect(await ensureServer(start, install)).toBe(true);
  expect(install).not.toHaveBeenCalled();
  start.mockRejectedValueOnce({ code: 'SERVER_NOT_INSTALLED' });
  expect(await ensureServer(start, install)).toBe(true);
  expect(start).toHaveBeenCalledTimes(3);
  start.mockRejectedValueOnce({ code: 'SERVER_NOT_INSTALLED' });
  install.mockResolvedValueOnce(false);
  expect(await ensureServer(start, install)).toBe(false);
  expect(start).toHaveBeenCalledTimes(4);
  start.mockRejectedValueOnce({ code: 'SERVER_BUSY' });
  await expect(ensureServer(start, install)).rejects.toMatchObject({ code: 'SERVER_BUSY' });
  expect(install).toHaveBeenCalledTimes(2);
});

it('distinguishes a missing upgrade, a pending switch and a stale development checkout', async () => {
  const { serverUpdate } = await import('../src/session/ServerStartup.js');
  const required = { version: '0.1.2', revision: 18, protocol: 1 };
  const old = { ...required, revision: 14 };
  expect(serverUpdate(required, required, required, false, '0.1.10')?.message).toContain('0.1.10');
  expect(serverUpdate(required, required, required, false, '0.1.1')).toBeUndefined();
  expect(serverUpdate(required, required, required, true, '0.1.10')).toBeUndefined();
  expect(serverUpdate(required, { ...old, version: '0.1.1', revision: 200 }, required, false)?.action).toBe('client');
  expect(serverUpdate(required, old, undefined, false)?.action).toBe('upgrade');
  expect(serverUpdate(required, old, old, false)?.message).toContain('0.1.2 r14');
  expect(serverUpdate(required, old, required, false)?.action).toBe('retry');
  expect(serverUpdate(required, old, old, true)?.action).toBe('rebuild');
  expect(serverUpdate(required, required, old, false)?.action).toBe('upgrade');
  expect(serverUpdate(required, { ...required, version: '0.1.1' }, undefined, false)?.action).toBe('upgrade');
  expect(serverUpdate(required, { ...old, version: '0.2.0' }, undefined, false)).toBeUndefined();
  expect(serverUpdate(required, required, required, false)).toBeUndefined();
});
