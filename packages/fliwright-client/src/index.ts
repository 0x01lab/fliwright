import { createHash, randomUUID } from 'node:crypto';
import { access, mkdir, lstat, realpath, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { RpcError, protocolVersion, type Permission } from '@fliwright/protocol';
import { compareBuilds, developmentDirectory, installedBuild, isDevelopmentServer } from './runtime.js';
import { LocalClient } from './transport.js';
export { LocalClient, RpcError };

const globalDirectory = () => join(homedir(), '.fliwright', 'server', 'default');
export function serverDirectory() {
  return resolve(process.env.FLIWRIGHT_SERVER_DIR || (isDevelopmentServer() ? developmentDirectory() : globalDirectory()));
}

async function privateRoot(directory: string, create: boolean) {
  if (create) await mkdir(directory, { recursive: true, mode: 0o700 });
  const info = await lstat(directory).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!info) return;
  if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077)) throw new RpcError('INVALID_SERVER_DIRECTORY');
  return realpath(directory);
}

export interface ServerLocation { root: string; endpoint: string }
type Connection = Awaited<ReturnType<typeof LocalClient.connect>> & ServerLocation;

/** Resolve the same private locations in the launcher and the detached server. */
export async function serverLocations(directory: string, create: boolean): Promise<ServerLocation[]> {
  const paths = resolve(directory) === globalDirectory()
    ? [directory, ...[2, 3, 4].map(version => `${globalDirectory()}-v${version}`)] : [directory];
  const locations: ServerLocation[] = [];
  for (const path of paths) {
    const root = await privateRoot(path, create);
    if (!root) continue;
    let endpoint = join(root, 'rpc.sock');
    if (Buffer.byteLength(endpoint) > 103) {
      const key = createHash('sha256').update(root).digest('hex').slice(0, 32);
      const short = await privateRoot(`/tmp/fw-${process.getuid?.()}-${key}`, create);
      if (!short) continue;
      endpoint = join(short, 'rpc.sock');
    }
    locations.push({ root, endpoint });
  }
  return locations;
}

async function owner(root: string) {
  try { return JSON.parse(await readFile(join(root, 'instance.json'), 'utf8')) as { instanceId: string; endpoint: string }; }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
}

async function discover(locations: ServerLocation[], recheckPrimary = true): Promise<Connection[]> {
  const found = new Map<string, Connection>();
  try {
    for (const { root, endpoint } of locations) {
      const info = await owner(root);
      if (!info || (info.endpoint === endpoint && found.has(info.instanceId))) continue;
      const connection = await LocalClient.connect(endpoint).catch(error => {
        if (!['ENOENT', 'ECONNREFUSED'].includes(error.code)) throw error;
      });
      if (!connection) continue;
      if (info.instanceId !== connection.hello.instanceId || info.endpoint !== endpoint) {
        connection.client.close();
        // A concurrent replacement may publish between reading and connecting.
        if ((await owner(root))?.instanceId !== info.instanceId) throw new RpcError('SERVER_DISCONNECTED');
        throw new RpcError('SERVER_UNAVAILABLE');
      }
      found.set(info.instanceId, { ...connection, root, endpoint });
    }
    // An owner publishes the primary descriptor first. If it appeared while we
    // were scanning aliases, reconnect through the canonical socket once.
    const primary = locations[0];
    if (recheckPrimary && found.size && ![...found.values()].some(item => item.root === primary.root)
        && await owner(primary.root)) {
      for (const { client } of found.values()) client.close();
      return discover(locations, false);
    }
    return [...found.values()];
  } catch (error) {
    for (const { client } of found.values()) client.close();
    throw error;
  }
}

// Both the CLI/Studio and the bundled extension carry the CLI package version.
// A revision orders builds with the same version. Never replace a newer release.
async function release(entry: string) {
  // Never drain a working Server if this installation has lost its entry.
  await access(entry);
  const folder = dirname(entry);
  const dist = basename(folder) === 'shared' ? dirname(dirname(folder)) : dirname(folder);
  return JSON.parse(await readFile(join(dist, '..', 'package.json'), 'utf8')).version as string;
}
function newer(remote: string, local: string) {
  if (remote === local) return false;
  if (![remote, local].every(value => /^\d+\.\d+\.\d+$/.test(value))) return true;
  const a = remote.split('.').map(Number), b = local.split('.').map(Number);
  if ([a, b].some(parts => !parts.every(Number.isSafeInteger))) return true;
  return a[0] > b[0] || (a[0] === b[0] && (a[1] > b[1] || (a[1] === b[1] && a[2] > b[2])));
}

async function upgradePending({ hello }: Connection, entry: string) {
  const revision = hello.serverRevision ?? 0;
  try {
    const version = await release(entry);
    if (newer(hello.serverVersion, version)) return false;
    const local = await installedBuild(entry);
    // The extension may target a later revision than the installed CLI. Repeatedly
    // relaunching that same old CLI would never complete an upgrade.
    if (!local) return false;
    return local.protocol === protocolVersion && local.version === version && revision <= local.revision &&
      compareBuilds(local, { version: hello.serverVersion, revision, protocol: hello.protocolVersion }) > 0;
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

async function waitForExit({ root, hello }: Connection) {
  const deadline = Date.now() + 5000;
  while ((await owner(root))?.instanceId === hello.instanceId) {
    if (Date.now() >= deadline) throw new RpcError('SERVER_START_BUSY');
    await delay(40);
  }
}

async function retire(connection: Connection) {
  const { client, hello } = connection;
  if (!['server.status', 'server.stop'].every(method => hello.capabilities.includes(method))) return false;
  const status = await client.call<{ state: string; activeCount: number; retainedCount: number }>('server.status');
  if (status.state !== 'draining') {
    if (status.activeCount !== 0 || status.retainedCount !== 0) return false;
    // The owner rechecks in-flight requests, workers and the instance ID atomically.
    try { await client.call('server.stop', { instanceId: hello.instanceId, operationId: randomUUID() }); }
    catch (error) {
      if (!(error instanceof RpcError) || error.code !== 'SERVER_BUSY') throw error;
      const check = await client.call<{ state: string }>('server.status');
      if (check.state !== 'draining') return false;
    }
  }
  client.close();
  await waitForExit(connection);
  return true;
}

async function select(connections: Connection[], entry: string, start: boolean, method?: string) {
  let selected: (Connection & { upgradePending: boolean }) | undefined;
  try {
    for (const connection of connections) {
      const { hello } = connection;
      const pending = await upgradePending(connection, entry);
      if (start && pending) {
        if (await retire(connection)) continue;
        if (method && !hello.capabilities.includes(method)) throw new RpcError('SERVER_BUSY');
      }
      if (selected) throw new RpcError('SERVER_CONFLICT');
      selected = { ...connection, upgradePending: pending };
    }
    return selected;
  } catch (error) { selected = undefined; throw error; }
  finally { for (const connection of connections) if (connection.client !== selected?.client) connection.client.close(); }
}

async function connect(entry: string, directory: string, start: boolean, method?: string) {
  const locations = await serverLocations(directory, start);
  const until = Date.now() + 15000;
  let child: ReturnType<typeof spawn> | undefined;
  let failed = false;
  let launches = 0;
  while (Date.now() < until) {
    try {
      const connections = await discover(locations);
      const existing = await select(connections, entry, start, method);
      if (existing || !start) return existing;
      if (connections.length) child = undefined;
    } catch (error) {
      // A concurrent upgrader may drain the old socket during discovery. Only
      // retry discovery, never a project operation sent by a caller.
      if (!start || !(error instanceof RpcError) || error.code !== 'SERVER_DISCONNECTED') throw error;
      await delay(40);
      continue;
    }
    if (!child) {
      await access(entry).catch(error => {
        if (error.code === 'ENOENT') throw new RpcError('SERVER_NOT_INSTALLED');
        throw error;
      });
      // Bound retries if a live owner is unreachable or a mismatched entry
      // repeatedly exits without publishing a compatible instance.
      if (++launches > 2) throw new RpcError('SERVER_START_BUSY');
      const { root, endpoint } = locations[0];
      const args = [entry, root, endpoint];
      if (locations.length > 1) args.push('--global');
      child = spawn(process.execPath, args, {
        detached: true, cwd: root, stdio: 'ignore', env: {
          HOME: process.env.HOME, PATH: process.env.PATH, TMPDIR: process.env.TMPDIR,
          FLIWRIGHT_AI_ENABLED: 'false', ...(process.versions.electron && { ELECTRON_RUN_AS_NODE: '1' }),
        },
      });
      child.once('error', () => { failed = true; });
      child.unref();
    }
    if (failed || child.signalCode || child.exitCode) throw new RpcError('SERVER_UNAVAILABLE');
    if (child.exitCode === 0) child = undefined; // Another launch or drain won the lock.
    await delay(40);
  }
  throw new RpcError('SERVER_START_BUSY');
}

// Coalesce activation races without sharing a socket or project grants.
const starting = new Map<string, Promise<void>>();
export async function connectServer(entry: string, directory = serverDirectory(), start = true, method?: string) {
  if (process.platform === 'win32') throw new RpcError('UNSUPPORTED_TRANSPORT');
  if (!start) return connect(entry, directory, false);
  while (starting.has(directory)) await starting.get(directory);
  const pending = connect(entry, directory, true, method);
  starting.set(directory, pending.then(() => {}, () => {}));
  try { return await pending; }
  finally { starting.delete(directory); }
}

/** Explicit restart may retain idle workers only in the same runtime and release. */
export async function restartServer(entry: string, directory = serverDirectory()) {
  const current = await connectServer(entry, directory, false);
  if (current) {
    const { client, hello } = current;
    try {
      const version = await release(entry);
      const local = await installedBuild(entry);
      if (!local || local.protocol !== protocolVersion || local.version !== version ||
          (hello.serverRevision ?? 0) > local.revision || newer(hello.serverVersion, version)) throw new RpcError('SERVER_DOWNGRADE');
      const sameRuntime = hello.serverRevision === local.revision && hello.serverVersion === version
        && current.root === await realpath(directory).catch(() => undefined);
      const params = { instanceId: hello.instanceId, operationId: randomUUID() };
      if (sameRuntime) await client.call('server.restart', { ...params, serverRevision: local.revision });
      else await client.call('server.stop', params);
    } finally { client.close(); }
    await waitForExit(current);
  }
  const next = await connectServer(entry, directory);
  if (!next) throw new RpcError('SERVER_UNAVAILABLE');
  try {
    if (next.hello.instanceId === current?.hello.instanceId) throw new RpcError('SERVER_START_BUSY');
    return next.hello.instanceId;
  } finally { next.client.close(); }
}

/** Call only after local confirmation, with the scope selected by the caller. */
export async function openProject(client: LocalClient, path: string, mode: 'blackbox' | 'whitebox', permissions: Permission[], purpose: string) {
  const { projectHandle } = await client.call<{ projectHandle: string }>('project.open', { path, mode, requestedPermissions: permissions, runtimeRoot: process.env.FLIWRIGHT_RUNTIME_ROOT ? resolve(path, process.env.FLIWRIGHT_RUNTIME_ROOT) : undefined });
  if (permissions.some(value => value !== 'readStatic')) {
    const expiresAt = new Date(Date.now() + 3600000).toISOString();
    const { challengeId } = await client.call<{ challengeId: string }>('project.authorize', { projectHandle, permissions, purpose, expiresAt, operationId: randomUUID() });
    const grant = await client.call<{ permissions: Permission[] }>('project.confirm', { projectHandle, challengeId, approved: true, operationId: randomUUID() });
    if (permissions.some(value => !grant.permissions.includes(value))) throw new RpcError('TRUST_REQUIRED');
  }
  return projectHandle;
}

export { activeRun, appSessions, readActivity, watchActivity, uniqueSession, type ProjectActivity, type SharedRun, type SharedSession } from './activity.js';
export { compareBuilds, formatBuild, installedBuild, latestServerVersion, type ServerBuild, configureDevelopmentCLI, isDevelopmentServer, serverEntry, developmentDirectory, installServer } from './runtime.js';
