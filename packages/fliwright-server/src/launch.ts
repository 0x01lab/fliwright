import { link, lstat, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { RpcError, serverRevision } from '@fliwright/protocol';

interface Owner { instanceId: string; pid: number; endpoint: string }
async function read(path: string): Promise<Owner | undefined> {
  try {
    const owner = JSON.parse(await readFile(path, 'utf8'));
    if (!Number.isSafeInteger(owner.pid) || owner.pid <= 0 || !/^[a-f0-9-]{36}$/.test(owner.instanceId)) throw new RpcError('SERVER_UNAVAILABLE');
    return owner;
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
}
export function alive(pid: number) {
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code !== 'ESRCH'; }
}

interface Location { root: string; endpoint: string }

async function acquire(root: string, file: string, lock: string, deadline: number) {
  for (;;) {
    try { await link(file, lock); break; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    const old = await read(lock);
    if (old && !alive(old.pid)) {
      // Only one contender can quarantine this precise generation.
      const tombstone = join(root, `${old.instanceId}.stale`);
      try {
        await link(lock, tombstone);
        if ((await read(lock))?.instanceId === old.instanceId) await unlink(lock);
      } catch (error) { if (!['EEXIST', 'ENOENT'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error; }
    }
    if (Date.now() > deadline) throw new RpcError('SERVER_START_BUSY');
    await delay(30);
  }
}

// A legacy launcher takes only its own lock. Acquire all of them in the same
// order before modifying any socket or descriptor, including the primary one.
export async function launch(root: string, endpoint: string, version: string,
  bind: (instanceId: string, cleanup: () => Promise<void>) => Promise<void>, aliases: Location[] = []) {
  const instanceId = randomUUID();
  const owner = { instanceId, pid: process.pid, serverVersion: version, serverRevision, startedAt: new Date().toISOString() };
  const locations = [{ root, endpoint }, ...aliases].map(({ root, endpoint }) => ({
    root, endpoint, file: join(root, `${instanceId}.tmp`), lock: join(root, 'launch.lock'), descriptor: join(root, 'instance.json'),
  }));
  const removeOwn = async (path: string) => {
    if ((await read(path))?.instanceId === instanceId) await unlink(path);
  };
  const cleanup = async () => { await Promise.all(locations.map(item => removeOwn(item.descriptor))); };
  const deadline = Date.now() + 14000;
  try {
    for (const { root, endpoint, file, lock } of locations) {
      await writeFile(file, JSON.stringify({ ...owner, endpoint }), { mode: 0o600, flag: 'wx' });
      await acquire(root, file, lock, deadline);
    }
    const staleSockets: string[] = [];
    for (const { descriptor, endpoint } of locations) {
      const previous = await read(descriptor);
      if (previous && alive(previous.pid)) return;
      const stale = await lstat(endpoint).catch(error => { if (error.code !== 'ENOENT') throw error; });
      if (stale) {
        if (!previous || previous.endpoint !== endpoint || !stale.isSocket() || stale.uid !== process.getuid?.()) throw new RpcError('SERVER_UNAVAILABLE');
        staleSockets.push(endpoint);
      }
    }
    for (const socket of staleSockets) await unlink(socket);
    try {
      for (const { file, descriptor } of locations) await rename(file, descriptor);
      await bind(instanceId, cleanup);
    } catch (error) { await cleanup(); throw error; }
  } finally {
    await Promise.all(locations.map(async ({ lock, file }) => {
      await removeOwn(lock);
      await unlink(file).catch(() => {});
    }));
  }
}
