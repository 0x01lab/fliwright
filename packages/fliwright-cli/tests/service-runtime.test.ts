import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { installRuntime } from '../src/commands/service-runtime.js';
import { cliVersion } from '../src/version.js';

const spawn = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ spawn }));
const roots: string[] = [];
afterEach(() => {
  spawn.mockReset();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function setup(version = cliVersion) {
  const root = mkdtempSync(join(tmpdir(), 'service-install-'));
  roots.push(root);
  spawn.mockImplementation((_command, args, options) => {
    expect(args).toContain('--ignore-scripts');
    expect(args).toContain(`@fliwright/cloud-worker@${cliVersion}`);
    expect(options.cwd.startsWith(join(root, '.install-'))).toBe(true);
    expect(options.stdio[0]).toBe('ignore');
    const name = '@fliwright/cloud-worker', bin = 'fliwright-worker';
    const dir = join(options.cwd, 'node_modules', name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version, bin: { [bin]: bin } }));
    writeFileSync(join(dir, bin), '');
    const child = new EventEmitter();
    queueMicrotask(() => child.emit('close', 0));
    return child;
  });
  return root;
}
it('installs once outside npx and reuses a matching release without touching stdin', async () => {
  const root = setup(), signal = new AbortController().signal;
  const bin = await installRuntime('worker', root, signal);
  expect(existsSync(bin)).toBe(true);
  expect(await installRuntime('worker', root, signal)).toBe(bin);
  expect(spawn).toHaveBeenCalledTimes(1);
  expect(readdirSync(root)).toEqual([cliVersion]);
});
it('rejects a mismatched runtime without keeping a partial installation', async () => {
  const root = setup('0.0.0');
  await expect(installRuntime('worker', root, new AbortController().signal)).rejects.toThrow('Invalid');
  expect(readdirSync(root)).toEqual([]);
});
