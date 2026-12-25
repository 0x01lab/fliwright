import { mkdir, mkdtemp, realpath, writeFile, symlink, rm } from 'node:fs/promises';
import { expect, it, vi } from 'vitest';
import { configureDevelopmentCLI, serverDirectory, serverEntry, developmentDirectory } from '../src/index.js';

it('prefers the explicit development CLI to an installed runtime and isolates its socket', () => {
  const cli = '/checkout/packages/fliwright-cli/dist/index.js';
  expect(serverEntry({ FLIWRIGHT_SERVER_CLI: cli }, '/home')).toBe('/checkout/packages/fliwright-cli/dist/session/shared/server.js');
  expect(developmentDirectory('/home')).toBe('/home/.fliwright/server/development');
  expect(() => serverEntry({ FLIWRIGHT_SERVER_CLI: './dist/index.js' })).toThrow(/absolute/);
});

it('uses an existing npm CLI only outside development mode', async () => {
  const home = await realpath(await mkdtemp('/tmp/fw-global-'));
  const bin = home + '/bin';
  const dist = home + '/lib/node_modules/@fliwright/cli/dist';
  try {
    await mkdir(bin);
    await mkdir(dist + '/session/shared', { recursive: true });
    for (const file of ['index.js', 'session/shared/server.js', 'session/worker.js']) await writeFile(dist + '/' + file, '');
    await symlink(dist + '/index.js', bin + '/fliwright');
    expect(serverEntry({ PATH: bin }, home)).toBe(dist + '/session/shared/server.js');
    expect(serverEntry({ PATH: bin, FLIWRIGHT_SERVER_CLI: '/dev/dist/index.js' }, home)).toBe('/dev/dist/session/shared/server.js');
  } finally { await rm(home, { recursive: true, force: true }); }
});

it('uses the checkout in the extension host without changing other extensions’ environment', () => {
  vi.stubEnv('FLIWRIGHT_SERVER_DIR', undefined);
  vi.stubEnv('FLIWRIGHT_SERVER_CLI', undefined);
  try {
    configureDevelopmentCLI('/checkout/dist/index.js');
    expect(serverEntry()).toBe('/checkout/dist/session/shared/server.js');
    expect(serverDirectory()).toBe(developmentDirectory());
    expect(process.env.FLIWRIGHT_SERVER_CLI).toBeUndefined();
    vi.stubEnv('FLIWRIGHT_SERVER_DIR', '/custom/socket');
    expect(serverDirectory()).toBe('/custom/socket');
  } finally {
    configureDevelopmentCLI(undefined);
    vi.unstubAllEnvs();
  }
});
