import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { launch } from '../src/launch.js';

it('quarantines a dead launcher and never removes a replacement instance', async () => {
  const root = await mkdtemp('/tmp/fw-lock-');
  const endpoint = `${root}/rpc.sock`;
  try {
    const file = `${root}/instance.json`;
    const replacement = JSON.stringify({ instanceId: randomUUID(), pid: process.pid, endpoint });
    await writeFile(`${root}/launch.lock`, JSON.stringify({ instanceId: randomUUID(), pid: 2147483647, endpoint }));
    let calls = 0;
    await launch(root, endpoint, '1', async (instanceId, cleanup) => {
      calls++;
      expect(JSON.parse(await readFile(file, 'utf8')).instanceId).toBe(instanceId);
      await writeFile(file, replacement);
      await cleanup();
    });
    expect(calls).toBe(1);
    expect(await readFile(file, 'utf8')).toBe(replacement);
  } finally { await rm(root, { recursive: true, force: true }); }
});

it('acquires every launch lock before publishing and rolls back a failed bind', async () => {
  const root = await mkdtemp('/tmp/fw-main-');
  const alias = await mkdtemp('/tmp/fw-alias-');
  const endpoint = `${alias}/rpc.sock`;
  const existing = JSON.stringify({ instanceId: randomUUID(), pid: process.pid, endpoint });
  const start = () => launch(root, `${root}/rpc.sock`, '1', async () => { throw new Error('bind failed'); }, [{ root: alias, endpoint }]);
  try {
    await writeFile(`${alias}/instance.json`, existing);
    await start();
    expect(await readFile(`${alias}/instance.json`, 'utf8')).toBe(existing);
    await expect(readFile(`${root}/instance.json`)).rejects.toMatchObject({ code: 'ENOENT' });
    await rm(`${alias}/instance.json`);
    await expect(start()).rejects.toThrow('bind failed');
    for (const dir of [root, alias]) {
      for (const file of ['launch.lock', 'instance.json']) {
        await expect(readFile(`${dir}/${file}`)).rejects.toMatchObject({ code: 'ENOENT' });
      }
    }
  } finally {
    for (const dir of [root, alias]) await rm(dir, { recursive: true, force: true });
  }
});
