import { mkdir, rename, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, join } from 'node:path';
import { normalizeVmServiceUrl } from '@fliwright/core';
import { DeviceDiscovery } from '@fliwright/devices';
import { RpcError, type Params } from '@fliwright/protocol';
import type { Project } from '@fliwright/server';
import { readSession, sessionListCommand, sessionOpenCommand } from '../client.js';
import { discoverVmServiceUrl } from '../../vm-discovery.js';

type Worker = Params & { sessionId: string };
type Target = { vmUrl?: string; deviceId?: string; deviceName?: string; appName?: string; sessionId?: string };
type Options = Pick<Parameters<typeof sessionOpenCommand>[0], 'target' | 'config' | 'scenario' | 'projectId' | 'flutterArgs'>;
const opening = new Map<string, Promise<Worker>>();

// Only cache display metadata. Worker liveness and leases always come from the socket.
let inventory: ReturnType<DeviceDiscovery['scan']> | undefined;
let refreshAt = 0;
export async function discoverDevice(deviceId: string) {
  if (!inventory || Date.now() >= refreshAt) {
    refreshAt = Infinity;
    inventory = new DeviceDiscovery().scan({ timeoutMs: 3500 });
    void inventory.then(
      result => { refreshAt = Date.now() + (result.devices.length ? 30_000 : 5000); },
      () => { refreshAt = Date.now() + 5000; },
    );
  }
  const result = await inventory.catch(() => undefined);
  return result?.devices.find(item => item.id === deviceId);
}

/** The worker owns the endpoint. Rebuild the live inventory from its control socket after server restarts. */
export async function selectSession(cwd: string, target: Target = {}): Promise<Worker | undefined> {
  const url = target.vmUrl && normalizeVmServiceUrl(target.vmUrl);
  if (target.vmUrl && !url) throw new RpcError('INVALID_INPUT', 2);
  const { sessions } = await sessionListCommand(cwd);
  const matches = (sessions as Worker[]).filter(item => item.connected && item.leaseScope !== 'none' &&
    (!target.sessionId || target.sessionId === item.sessionId) &&
    (url ? normalizeVmServiceUrl(String(item.endpoint)) === url : !target.deviceId || item.deviceId === target.deviceId));
  if (matches.length > 1) throw new RpcError('SESSION_AMBIGUOUS', 2);
  if (!matches.length && target.sessionId) throw new RpcError('SESSION_UNAVAILABLE');
  return matches[0];
}

export function acquireSession(project: Project, target: Target = {}, options: Options = {}, signal?: AbortSignal): Promise<Worker> {
  const { cwd } = project;
  const key = JSON.stringify([cwd, project.runtimeRoot]);
  const acquire = async (): Promise<Worker> => {
    signal?.throwIfAborted();
    const existing = await selectSession(cwd, target);
    if (existing) return existing;
    const deviceId = target.deviceId;
    const vmUrl = target.vmUrl ? normalizeVmServiceUrl(target.vmUrl) : deviceId ? undefined : await discoverVmServiceUrl({ verify: true });
    if (!vmUrl && !deviceId) throw new RpcError('SESSION_UNAVAILABLE', 3);
    let deviceName = target.deviceName;
    let platform: string | undefined, osVersion: string | undefined;
    if (deviceId && !deviceName) {
      const device = await discoverDevice(deviceId);
      deviceName = device?.name;
      platform = device?.platform;
      osVersion = device?.osVersion;
    }
    const identity = { deviceId, osVersion, deviceName: deviceName ?? deviceId ?? 'Flutter device', platform, appName: target.appName ?? basename(cwd) };
    const opened = await sessionOpenCommand({ cwd, ...options, identity, ...(vmUrl ? { vmUrl } : { deviceId }) }, signal);
    await register(project, opened.sessionId);
    return opened;
  };
  const pending = (opening.get(key) ?? Promise.resolve()).then(acquire, acquire);
  opening.set(key, pending);
  const release = () => { if (opening.get(key) === pending) opening.delete(key); };
  void pending.then(release, release);
  return pending;
}

export async function register(project: Project, sessionId: string, taskId?: string, directory?: string, kind?: string) {
  const index = join(process.env.FLIWRIGHT_SERVER_DIR!, 'tasks');
  const { cwd, projectId, mode } = project;
  const { generation, pid } = await readSession(cwd, sessionId);
  const entry = { projectId, runtimeRoot: project.runtimeRoot, cwd, mode, sessionId, generation, pid, taskId, directory, kind, created: Date.now() };
  const temp = join(index, `${randomUUID()}.tmp`);
  await mkdir(index, { recursive: true, mode: 0o700 });
  await writeFile(temp, JSON.stringify(entry), { mode: 0o600 });
  await rename(temp, join(index, `${taskId ?? sessionId}.json`));
}
