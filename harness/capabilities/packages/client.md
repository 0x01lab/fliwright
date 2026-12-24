---
package: "@fliwright/client"
path: "packages/fliwright-client"
source_fingerprint: "3692c3cb0806c6e53418a631838c6f0c32f4c992bfe7f2c20003fad22fae8c13"
generated: true
---

# Client Capabilities

## Responsibility

Discover and connect to the shared local server.

## Boundary

### May Depend On

- `@fliwright/protocol`

### Must Not Own

- `CLI rendering`
- `editor UI`

## Owned Capabilities

- `local RPC client`

## Package Entrypoints

- `.`

## Public Exports

- `...(process.versions.electron && { ELECTRON_RUN_AS_NODE: '1' })`
- `...[2`
- `'..'`
- `'.fliwright'`
- `'default');
export function serverDirectory() {
  return resolve(process.env.FLIWRIGHT_SERVER_DIR || (isDevelopmentServer() ? developmentDirectory() : globalDirectory()));
}

async function privateRoot(directory: string`
- `'ECONNREFUSED'].includes(error.code)) throw error;
      });
      if (!connection) continue;
      if (info.instanceId !== connection.hello.instanceId || info.endpoint !== endpoint) {
        connection.client.close();
        // A concurrent replacement may publish between reading and connecting.
        if ((await owner(root))?.instanceId !== info.instanceId) throw new RpcError('SERVER_DISCONNECTED');
        throw new RpcError('SERVER_UNAVAILABLE');
      }
      found.set(info.instanceId`
- `'instance.json')`
- `'package.json')`
- `'rpc.sock');
    }
    locations.push({ root`
- `'rpc.sock');
    if (Buffer.byteLength(endpoint) > 103) {
      const key = createHash('sha256').update(root).digest('hex').slice(0`
- `'server.stop'].every(method => hello.capabilities.includes(method))) return false;
  const status = await client.call<{ state: string; activeCount: number; retainedCount: number }>('server.status');
  if (status.state !== 'draining') {
    if (status.activeCount !== 0 || status.retainedCount !== 0) return false;
    // The owner rechecks in-flight requests`
- `'server'`
- `() => { failed = true; });
      child.unref();
    }
    if (failed || child.signalCode || child.exitCode) throw new RpcError('SERVER_UNAVAILABLE');
    if (child.exitCode === 0) child = undefined; // Another launch or drain won the lock.
    await delay(40);
  }
  throw new RpcError('SERVER_START_BUSY');
}

// Coalesce activation races without sharing a socket or project grants.
const starting = new Map<string`
- `() => {}));
  try { return await pending; }
  finally { starting.delete(directory); }
}


export async function restartServer(entry: string`
- `{
        detached: true`
- `{ ...connection`
- `{ ...params`
- `{ instanceId: hello.instanceId`
- `{ path`
- `{ projectHandle`
- `{ recursive: true`
- `{ version: hello.serverVersion`
- `}`
- `});
      child.once('error'`
- `3`
- `32);
      const short = await privateRoot(`/tmp/fw-${process.getuid?.()}-${key}``
- `4].map(version => `${globalDirectory()}-v${version}`)] : [directory];
  const locations: ServerLocation[] = [];
  for (const path of paths) {
    const root = await privateRoot(path`
- `approved: true`
- `appSessions`
- `args`
- `b = local.split('.').map(Number);
  if ([a`
- `b].some(parts => !parts.every(Number.isSafeInteger))) return true;
  return a[0] > b[0] || (a[0] === b[0] && (a[1] > b[1] || (a[1] === b[1] && a[2] > b[2])));
}

async function upgradePending({ hello }: Connection`
- `challengeId`
- `compareBuilds`
- `configureDevelopmentCLI`
- `Connection>();
  try {
    for (const { root`
- `create: boolean) {
  if (create) await mkdir(directory`
- `create: boolean): Promise<ServerLocation[]> {
  const paths = resolve(directory) === globalDirectory()
    ? [directory`
- `create);
      if (!short) continue;
      endpoint = join(short`
- `create);
    if (!root) continue;
    let endpoint = join(root`
- `cwd: root`
- `developmentDirectory`
- `directory`
- `directory = serverDirectory()`
- `directory = serverDirectory()) {
  const current = await connectServer(entry`
- `directory: string`
- `directory);
  if (!next) throw new RpcError('SERVER_UNAVAILABLE');
  try {
    if (next.hello.instanceId === current?.hello.instanceId) throw new RpcError('SERVER_START_BUSY');
    return next.hello.instanceId;
  } finally { next.client.close(); }
}

/** Call only after local confirmation`
- `endpoint } = locations[0];
      const args = [entry`
- `endpoint } of locations) {
      const info = await owner(root);
      if (!info || (info.endpoint === endpoint && found.has(info.instanceId))) continue;
      const connection = await LocalClient.connect(endpoint).catch(error => {
        if (!['ENOENT'`
- `endpoint });
    }
    // An owner publishes the primary descriptor first. If it appeared while we
    // were scanning aliases`
- `endpoint });
  }
  return locations;
}

async function owner(root: string) {
  try { return JSON.parse(await readFile(join(root`
- `endpoint];
      if (locations.length > 1) args.push('--global');
      child = spawn(process.execPath`
- `entry`
- `entry: string`
- `entry: string) {
  const revision = hello.serverRevision ?? 0;
  try {
    const version = await release(entry);
    if (newer(hello.serverVersion`
- `entry);
      if (start && pending) {
        if (await retire(connection)) continue;
        if (method && !hello.capabilities.includes(method)) throw new RpcError('SERVER_BUSY');
      }
      if (selected) throw new RpcError('SERVER_CONFLICT');
      selected = { ...connection`
- `env: {
          HOME: process.env.HOME`
- `expiresAt`
- `false);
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
  return JSON.parse(await readFile(join(dist`
- `false);
  if (current) {
    const { client`
- `false);
  while (starting.has(directory)) await starting.get(directory);
  const pending = connect(entry`
- `FLIWRIGHT_AI_ENABLED: 'false'`
- `formatBuild`
- `hello } = connection;
  if (!['server.status'`
- `hello } = current;
    try {
      const version = await release(entry);
      const local = await installedBuild(entry);
      if (!local || local.protocol !== protocolVersion || local.version !== version ||
          (hello.serverRevision ?? 0) > local.revision || newer(hello.serverVersion`
- `hello }: Connection) {
  const deadline = Date.now() + 5000;
  while ((await owner(root))?.instanceId === hello.instanceId) {
    if (Date.now() >= deadline) throw new RpcError('SERVER_START_BUSY');
    await delay(40);
  }
}

async function retire(connection: Connection) {
  const { client`
- `installedBuild`
- `installServer`
- `isDevelopmentServer`
- `latestServerVersion`
- `local: string) {
  if (remote === local) return false;
  if (![remote`
- `local].every(value => /^\d+\.\d+\.\d+$/.test(value))) return true;
  const a = remote.split('.').map(Number)`
- `LocalClient`
- `method?: string) {
  const locations = await serverLocations(directory`
- `method?: string) {
  if (process.platform === 'win32') throw new RpcError('UNSUPPORTED_TRANSPORT');
  if (!start) return connect(entry`
- `method?: string) {
  let selected: (Connection & { upgradePending: boolean }) | undefined;
  try {
    for (const connection of connections) {
      const { hello } = connection;
      const pending = await upgradePending(connection`
- `method);
      if (existing || !start) return existing;
      if (connections.length) child = undefined;
    } catch (error) {
      // A concurrent upgrader may drain the old socket during discovery. Only
      // retry discovery`
- `method);
  starting.set(directory`
- `mode`
- `mode: 'blackbox' | 'whitebox'`
- `mode: 0o700 });
  const info = await lstat(directory).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!info) return;
  if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077)) throw new RpcError('INVALID_SERVER_DIRECTORY');
  return realpath(directory);
}

export interface ServerLocation { root: string; endpoint: string }
type Connection = Awaited<ReturnType<typeof LocalClient.connect>> & ServerLocation;


export async function serverLocations(directory: string`
- `never a project operation sent by a caller.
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
      const { root`
- `NodeJS`
- `operationId: randomUUID() };
      if (sameRuntime) await client.call('server.restart'`
- `operationId: randomUUID() });
    const grant = await client.call<{ permissions: Permission[] }>('project.confirm'`
- `operationId: randomUUID() });
    if (permissions.some(value => !grant.permissions.includes(value))) throw new RpcError('TRUST_REQUIRED');
  }
  return projectHandle;
}

export { activeRun`
- `operationId: randomUUID() }); }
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

async function select(connections: Connection[]`
- `params);
    } finally { client.close(); }
    await waitForExit(current);
  }
  const next = await connectServer(entry`
- `PATH: process.env.PATH`
- `path: string`
- `pending.then(() => {}`
- `permissions`
- `permissions: Permission[]`
- `process.env.FLIWRIGHT_RUNTIME_ROOT) : undefined });
  if (permissions.some(value => value !== 'readStatic')) {
    const expiresAt = new Date(Date.now() + 3600000).toISOString();
    const { challengeId } = await client.call<{ challengeId: string }>('project.authorize'`
- `ProjectActivity`
- `Promise<void>>();
export async function connectServer(entry: string`
- `purpose`
- `purpose: string) {
  const { projectHandle } = await client.call<{ projectHandle: string }>('project.open'`
- `readActivity`
- `recheckPrimary = true): Promise<Connection[]> {
  const found = new Map<string`
- `reconnect through the canonical socket once.
    const primary = locations[0];
    if (recheckPrimary && found.size && ![...found.values()].some(item => item.root === primary.root)
        && await owner(primary.root)) {
      for (const { client } of found.values()) client.close();
      return discover(locations`
- `requestedPermissions: permissions`
- `revision`
- `root`
- `RpcError };

const globalDirectory = () => join(homedir()`
- `runtimeRoot: process.env.FLIWRIGHT_RUNTIME_ROOT ? resolve(path`
- `ServerBuild`
- `serverDirectory`
- `serverEntry`
- `ServerLocation`
- `serverRevision: local.revision });
      else await client.call('server.stop'`
- `SharedRun`
- `SharedSession`
- `start`
- `start = true`
- `start: boolean`
- `start);
  const until = Date.now() + 15000;
  let child: ReturnType<typeof spawn> | undefined;
  let failed = false;
  let launches = 0;
  while (Date.now() < until) {
    try {
      const connections = await discover(locations);
      const existing = await select(connections`
- `stdio: 'ignore'`
- `string`
- `TMPDIR: process.env.TMPDIR`
- `true`
- `uniqueSession`
- `upgradePending: pending };
    }
    return selected;
  } catch (error) { selected = undefined; throw error; }
  finally { for (const connection of connections) if (connection.client !== selected?.client) connection.client.close(); }
}

async function connect(entry: string`
- `version)) return false;
    const local = await installedBuild(entry);
    // The extension may target a later revision than the installed CLI. Repeatedly
    // relaunching that same old CLI would never complete an upgrade.
    if (!local) return false;
    return local.protocol === protocolVersion && local.version === version && revision <= local.revision &&
      compareBuilds(local`
- `version)) throw new RpcError('SERVER_DOWNGRADE');
      const sameRuntime = hello.serverRevision === local.revision && hello.serverVersion === version
        && current.root === await realpath(directory).catch(() => undefined);
      const params = { instanceId: hello.instanceId`
- `watchActivity`
- `with the scope selected by the caller. */
export async function openProject(client: LocalClient`
- `workers and the instance ID atomically.
    try { await client.call('server.stop'`

## Source Anchors

- `packages/fliwright-client/src/activity.ts`
- `packages/fliwright-client/src/index.ts`
- `packages/fliwright-client/src/runtime.ts`
- `packages/fliwright-client/src/transport.ts`
