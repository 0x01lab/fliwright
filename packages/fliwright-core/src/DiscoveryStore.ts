import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { DiscoveryOverlay, type OverlayEntry } from './DiscoveryOverlay.js';
import type { DiscoveredTarget, InteractionDiscovery } from './DiscoverInteractions.js';
import { EndpointLeaseManager } from './EndpointLease.js';
import { appMapContextKey, appMapEntityRevision, digest, validateAppMap } from './LivingAppMap.js';
import type { AppMap, AppMapContext, AppMapEntity, AppMapSurface, AppMapVersion } from './LivingAppMap.js';
import { resolveFliwrightRuntimeRoot } from './runArtifacts.js';

const execute = promisify(execFile);
const leases = new EndpointLeaseManager();
const directories = { surfaces: 'surface', states: 'state', interactions: 'interaction', transitions: 'transition', annotations: 'annotation' } as const;

export interface DiscoveryWorkspace {
  projectRoot: string;
  worktreeRoot: string;
  version: AppMapVersion;
}

export async function readDiscoveryWorkspace(projectRoot: string, signal?: AbortSignal): Promise<DiscoveryWorkspace> {
  const root = await realpath(projectRoot);
  async function git(args: string[]): Promise<string | undefined> {
    try {
      const result = await execute('git', ['-C', root, ...args], { env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, signal });
      return result.stdout.trim();
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      const { code, stderr } = error as { code?: unknown; stderr?: string };
      if (code === 'ENOENT' || (typeof code === 'number' && (args[0] === 'symbolic-ref' && code === 1 ||
        args.includes('--verify') && args.includes('--quiet') && code === 1 || /not a git repository/i.test(stderr ?? '')))) return undefined;
      throw error;
    }
  }
  const top = await git(['rev-parse', '--show-toplevel']);
  if (!top) return { projectRoot: root, worktreeRoot: root, version: { kind: 'local' } };
  const worktreeRoot = await realpath(top);
  const symbolic = await git(['symbolic-ref', '--quiet', 'HEAD']);
  const commit = await git(['rev-parse', '--verify', '--quiet', 'HEAD']);
  return { projectRoot: root, worktreeRoot, version: { kind: 'git', ref: symbolic ?? null, commit: commit ?? null } };
}

async function canonicalExistingParent(path: string): Promise<string> {
  try { return await realpath(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || dirname(path) === path) throw error;
    return resolve(await canonicalExistingParent(dirname(path)), relative(dirname(path), path));
  }
}

async function readJson(path: string): Promise<unknown> {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

async function readMap(projectRoot: string): Promise<AppMap> {
  const root = join(projectRoot, '.fliwright', 'app-map');
  const manifest = await readJson(join(root, 'manifest.json'));
  if (manifest === undefined) return { schemaVersion: 1, entities: [] };
  if (typeof manifest !== 'object' || manifest === null || !('schemaVersion' in manifest) || manifest.schemaVersion !== 1) {
    throw new Error('Unsupported App Map manifest.');
  }
  const entities: AppMapEntity[] = [];
  for (const [directory, kind] of Object.entries(directories)) {
    const path = join(root, directory);
    const entries = await readdir(path, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    for (const file of entries) {
      if (!file.isFile() || !file.name.endsWith('.json')) continue;
      const records = await readJson(join(path, file.name));
      if (!Array.isArray(records)) throw new Error(`Invalid App Map shard: ${file.name}`);
      for (const record of records) {
        if (typeof record !== 'object' || record === null || typeof record.id !== 'string') throw new Error(`Invalid App Map shard: ${file.name}`);
        if (record.origin === 'whitebox') continue;
        entities.push({ ...record, kind, ...(kind !== 'surface' && { surfaceId: file.name.slice(0, -5) }) });
      }
    }
  }
  const map = { schemaVersion: 1, entities } as const;
  validateAppMap(map);
  return map;
}

async function writeAtomic(path: string, data: string | Uint8Array): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, data, { flag: 'wx', mode: 0o600 });
    await rename(temporary, path);
  } finally { await rm(temporary, { force: true }); }
}

function writeJson(path: string, value: unknown): Promise<void> {
  return writeAtomic(path, `${JSON.stringify(value, null, 2)}\n`);
}

async function persistFrame(path: string, observation: InteractionDiscovery, capture?: { viewId: string; png: Uint8Array }) {
  const viewId = observation.views[0]?.viewId;
  if (observation.views.length !== 1 || (capture && capture.viewId !== viewId)) {
    if (capture) throw new Error('Discovery screenshot view mismatch.');
    return undefined;
  }
  const existing = await readFile(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  if (capture && existing && !existing.equals(capture.png)) throw new Error('Conflicting discovery frame contents.');
  if (!existing && capture) await writeAtomic(path, capture.png);
  return existing || capture ? { path, frameId: observation.frameId, viewId } : undefined;
}

function within(root: string, child: string): boolean {
  const difference = relative(root, child);
  return difference === '' || (!isAbsolute(difference) && difference.split(/[\\/]/)[0] !== '..');
}

export interface SavedDiscovery {
  observationPath: string;
  screenshot?: { path: string; frameId: string; viewId: string };
  pendingCount: number;
  newPendingCount: number;
  observedChangeIds: string[];
}

export async function saveDiscovery(workspace: DiscoveryWorkspace, observation: InteractionDiscovery, options: {
  signal?: AbortSignal;
  capture?: { viewId: string; png: Uint8Array };
} = {}): Promise<SavedDiscovery> {
  const { projectRoot, worktreeRoot, version } = workspace;
  const root = await canonicalExistingParent(join(resolveFliwrightRuntimeRoot({ projectRoot }), 'discovery'));
  if (within(worktreeRoot, root) || within(projectRoot, root)) throw new Error('Discovery runtime storage must be outside the project worktree.');
  const context: AppMapContext = { projectId: projectRoot, worktreeId: worktreeRoot, mode: 'blackbox', version };
  const contextKey = appMapContextKey(context);
  const partition = await canonicalExistingParent(join(root, contextKey));
  if (!within(root, partition)) throw new Error('Discovery partition must be inside runtime storage.');
  const lease = await leases.acquire(`discovery://local/${digest(partition)}`, { signal: options.signal });
  try {
    return await lease.run(async () => {
      options.signal?.throwIfAborted();
      const current = await readDiscoveryWorkspace(projectRoot, options.signal);
      if (JSON.stringify(current) !== JSON.stringify(workspace)) throw new Error('Worktree version changed during discovery. Retry against the current build.');
      const project = await readMap(projectRoot);
      const overlayPath = join(partition, 'overlay.json');
      const stored = await readJson(overlayPath) as ConstructorParameters<typeof DiscoveryOverlay>[0];
      const overlay = new DiscoveryOverlay(stored);
      const previous = stored?.entries.filter(entry => entry.contextKey === contextKey) ?? [];
      const pendingBefore = new Set(previous.filter(entry => entry.status === 'pending').map(entry => entry.change.id));
      const evidence = [observation.frameId, observation.views];
      const evidenceId = `observation-${digest(observation.context ? [...evidence, observation.context] : evidence)}`;
      const observedChangeIds = recordProposals(overlay, context, project, observation, evidenceId, previous);
      const snapshot = overlay.snapshot();
      const pending = snapshot.entries.filter(entry => entry.contextKey === contextKey && entry.status === 'pending');
      const observationPath = join(partition, `${evidenceId}.json`);
      options.signal?.throwIfAborted();
      await mkdir(partition, { recursive: true, mode: 0o700 });
      const framePath = join(partition, `${evidenceId}.png`);
      const screenshot = await persistFrame(framePath, observation, options.capture);
      await writeJson(observationPath, { ...observation, ...(screenshot && { screenshot: { ...screenshot, path: relative(partition, framePath) } }) });
      if (JSON.stringify(snapshot) !== JSON.stringify(stored)) await writeJson(overlayPath, snapshot);
      return { observationPath, ...(screenshot && { screenshot }), pendingCount: pending.length,
        newPendingCount: pending.filter(entry => !pendingBefore.has(entry.change.id)).length, observedChangeIds };
    });
  } finally { await lease.release(); }
}

function observedLayout(observation: InteractionDiscovery, view: InteractionDiscovery['views'][number], targets: DiscoveredTarget[]) {
  const fixed = targets.filter(target => !target.inScrollView).sort((left, right) => left.id < right.id ? -1 : 1);
  if (!fixed.length || fixed.some(target => !target.bounds)) return {};
  const layout = digest(fixed.map(target => [target.id, target.bounds]));
  const { buildId, scenarioId, stateId } = observation.context ?? {};
  if (!buildId || !scenarioId || !stateId || !view.environmentId) return { layout };
  return { layout, layoutContext: digest([observation.fingerprintVersion, buildId, scenarioId, stateId, view.environmentId]) };
}

function proposalKey(after: AppMapEntity, before?: AppMapEntity) {
  return digest([before && appMapEntityRevision(before), appMapEntityRevision(after)]);
}

function recordProposals(overlay: DiscoveryOverlay, context: AppMapContext, project: AppMap, observation: InteractionDiscovery,
  evidenceId: string, previous: readonly OverlayEntry[]): string[] {
  const known = new Map(previous.map(({ change }) => [proposalKey(change.after, change.before), change.id]));
  const targets = new Map<string, { view?: InteractionDiscovery['views'][number]; found: DiscoveredTarget[] }>();
  for (const view of observation.views) {
    for (const target of view.targets) {
      if (target.identityStatus !== 'stable') continue;
      const group = targets.get(target.surfaceId);
      if (group) {
        if (group.view !== view) group.view = undefined;
        group.found.push(target);
      } else targets.set(target.surfaceId, { view, found: [target] });
    }
  }
  const emitted = new Set<string>();
  function record(after: AppMapEntity, before?: AppMapEntity, dependsOn: string[] = []): string | undefined {
    if (before && appMapEntityRevision(before) === appMapEntityRevision(after)) return undefined;
    const key = proposalKey(after, before);
    const id = known.get(key) ?? `change-${key}`;
    overlay.record(context, { id, ...(before && { before }), after, evidenceIds: [evidenceId], dependsOn });
    emitted.add(id);
    return id;
  }
  for (const [surfaceId, { view, found }] of targets) {
    const surface = project.entities.find((entity): entity is AppMapSurface => entity.kind === 'surface' && entity.id === surfaceId);
    if (surface?.retired) continue;
    const anchor = found[0].surface;
    const layout = view ? observedLayout(observation, view, found) : {};
    let dependency: string | undefined;
    if (!surface) {
      const pending = previous.find(({ status, change }) => status === 'pending' && !change.before &&
        change.after.kind === 'surface' && change.after.id === surfaceId);
      dependency = record(pending?.change.after ?? { kind: 'surface', id: surfaceId,
        name: anchor.split(':').slice(1).join(':') || anchor, semanticKey: anchor, ...layout });
    } else if (layout.layoutContext && (!surface.layoutContext || layout.layoutContext === surface.layoutContext)) {
      record({ ...surface, ...layout }, surface);
    }
    for (const target of found) recordActions(target, dependency);
  }
  function recordActions(target: DiscoveredTarget, dependency?: string): void {
    for (const action of target.actions) {
      if (action.kind === 'unknown' || action.evidence === 'none') continue;
      const existing = project.entities.find(entity => entity.kind === 'interaction' && entity.surfaceId === target.surfaceId && entity.id === action.id);
      if (existing) continue;
      record({ kind: 'interaction', id: action.id, surfaceId: target.surfaceId, targetId: target.id, action: action.kind }, undefined, dependency ? [dependency] : []);
    }
  }
  return [...emitted].sort();
}
