import { expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { connectServer, installServer, latestServerVersion, serverEntry } from '../src/index.js';

it.skipIf(process.platform === 'win32')('reads stable npm releases and rejects invalid registry results', async () => {
  const bin = await mkdtemp(join(tmpdir(), 'fw-release-'));
  try {
    await writeFile(join(bin, 'npm'), '#!/bin/sh\n[ "$1 $2 $3" = "view @fliwright/cli@latest version" ] || exit 1\necho "$RESULT"\n', { mode: 0o700 });
    vi.stubEnv('PATH', bin);
    vi.stubEnv('RESULT', JSON.stringify('0.1.10'));
    await expect(latestServerVersion()).resolves.toBe('0.1.10');
    vi.stubEnv('RESULT', JSON.stringify('0.2.0-rc.1'));
    await expect(latestServerVersion()).rejects.toThrow(/Invalid npm release/);
  } finally {
    vi.unstubAllEnvs();
    await rm(bin, { recursive: true, force: true });
  }
});

it('reports missing installs and publishes only a complete external runtime', async () => {
  const home = await mkdtemp(join(tmpdir(), 'fw runtime '));
  try {
    const entry = serverEntry({}, home);
    expect(entry).toBe(join(home, '.fliwright/runtime/current/dist/session/shared/server.js'));
    await expect(connectServer(entry, join(home, 'socket'))).rejects.toMatchObject({ code: 'SERVER_NOT_INSTALLED' });
    const source = join(home, 'FliwrightServer');
    await mkdir(join(source, 'dist/session/shared'), { recursive: true });
    await writeFile(join(source, 'package.json'), JSON.stringify({ name: '@fliwright/cli', version: '0.1.2' }));
    for (const f of ['index.js', 'session/shared/server.js', 'session/worker.js']) await writeFile(join(source, 'dist', f), '');
    await expect(installServer(source, home)).rejects.toThrow();
    await expect(readFile(entry)).rejects.toMatchObject({ code: 'ENOENT' });
    await writeFile(join(source, 'dist/index.js'), 'console.log(JSON.stringify({ok:true,data:{state:"stopped"}}))');
    await installServer(source, home);
    expect(await readFile(entry, 'utf8')).toBe('');
    await rm(join(source, 'dist/session/worker.js'));
    await expect(installServer(source, home)).rejects.toThrow();
    expect(await readFile(entry, 'utf8')).toBe('');
  } finally { await rm(home, { recursive: true, force: true }); }
});

it('refuses an obsolete distribution without replacing the installed runtime', async () => {
  const home = await mkdtemp(join(tmpdir(), 'fw-upgrade-'));
  const source = join(home, 'FliwrightServer');
  try {
    await mkdir(join(source, 'dist/session/shared'), { recursive: true });
    await writeFile(join(source, 'package.json'), JSON.stringify({ name: '@fliwright/cli', version: '0.1.2' }));
    await writeFile(join(source, 'dist/index.js'), 'console.log(JSON.stringify({ok:true,data:{state:"stopped"}}))');
    await writeFile(join(source, 'dist/session/worker.js'), '');
    const required = { version: '0.1.2', revision: 18, protocol: 1 };
    const stage = async (revision: number, protocol = 1) => {
      await writeFile(join(source, 'dist/server-version.json'), JSON.stringify({ ...required, revision, protocol }));
      await writeFile(join(source, 'dist/session/shared/server.js'), String(revision));
      return installServer(source, home, required);
    };
    await expect(stage(14)).rejects.toThrow(/0.1.2 r18/);
    await stage(20);
    await expect(stage(18)).rejects.toThrow(/downgrade/i);
    await expect(stage(21, 2)).rejects.toThrow(/protocol/i);
    expect(await readFile(serverEntry({}, home), 'utf8')).toBe('20');
  } finally { await rm(home, { recursive: true, force: true }); }
});
