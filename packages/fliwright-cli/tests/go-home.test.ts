import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ConnectionHost } from '../src/session/ConnectionHost.js';

let root: string;
let host: ConnectionHost;
const reset = vi.fn();
const ready = vi.fn();
const driver = () => ({ connect: vi.fn(), dispose: async () => {}, page: { resetToHome: reset, ready },
  mock: {}, sendRequest: async () => ({ status: 'ok' }) });

beforeEach(async () => {
  vi.clearAllMocks();
  root = await mkdtemp(join(tmpdir(), 'flw-lifecycle-'));
  await mkdir(join(root, '.fliwright/support'), { recursive: true });
  host = new ConnectionHost({ cwd: root, vmUrl: 'ws://lifecycle/ws', identity: { deviceId: 'test' }, driverFactory: () => driver() as never });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await host.close();
  await rm(root, { recursive: true, force: true });
});
async function configure(source: string) {
  await writeFile(join(root, 'fliwright.config.ts'), "export default { lifecycle: { goHome: './.fliwright/support/go-home.ts' } };");
  await writeFile(join(root, '.fliwright/support/go-home.ts'), source);
}

it('runs the TypeScript project hook with the borrowed driver and reloads edits', async () => {
  await configure(
    "export async function goHome({ driver, page, mock, logger, signal }: any) {" +
    " if (page !== driver.page || !mock.activateRules || !logger.warn || signal.aborted) throw Error('invalid context');" +
    " await page.ready('home'); }");
  await expect(host.execute('app.resetHome', {})).resolves.toEqual({ reset: true, method: 'lifecycle.goHome' });
  expect(ready).toHaveBeenCalledWith('home');
  await configure("export function goHome({ page }: any) { page.ready('changed'); }");
  await host.execute('app.resetHome', {});
  expect(ready).toHaveBeenLastCalledWith('changed');
  expect(reset).not.toHaveBeenCalled();
});

it('uses the core default only when no hook was declared', async () => {
  await expect(host.execute('app.resetHome', {})).resolves.toEqual({ reset: true, method: 'page.resetToHome' });
  expect(reset).toHaveBeenCalledWith();
});

it.each([
  ['export const wrong = 1', /goHome/],
  ["export function goHome() { throw Error('home not visible'); }", /home not visible/],
])('never falls back to a route after a hook error', async (source, message) => {
  await configure(source as string);
  await expect(host.execute('app.resetHome', {})).rejects.toThrow(message as RegExp);
  expect(reset).not.toHaveBeenCalled();
  await expect(host.execute('app.handshake', {})).resolves.toEqual({ status: 'ok' });
});

it('rejects a hook outside the project', async () => {
  await writeFile(join(root, 'fliwright.config.ts'), "export default { lifecycle: { goHome: '../outside.ts' } };");
  await expect(host.execute('app.resetHome', {})).rejects.toThrow(/lifecycle.goHome/);
  expect(reset).not.toHaveBeenCalled();
});

it.each(['timeout', 'cancel'])('releases the queue after a hanging hook on %s', async reason => {
  await configure('export async function goHome({ page }: any) { page.ready(); await new Promise(() => {}); }');
  const controller = new AbortController();
  const timeout = new AbortController();
  const deadline = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal);
  const result = host.execute('app.resetHome', {}, { signal: controller.signal }).catch(error => error);
  await vi.waitFor(() => expect(ready).toHaveBeenCalledOnce());
  deadline.mockRestore();
  const next = host.execute('app.handshake', {});
  if (reason === 'timeout') timeout.abort(new DOMException('Deadline', 'TimeoutError'));
  else controller.abort();
  expect(await result).toMatchObject({ name: reason === 'timeout' ? 'TimeoutError' : 'AbortError' });
  await expect(next).resolves.toEqual({ status: 'ok' });
});
