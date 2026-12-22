import type { DiscoveryMode } from './DiscoveryContracts.js';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { DiscoveryOverlay, type OverlayEntry } from './DiscoveryOverlay.js';
import type { DiscoveredTarget, InteractionDiscovery } from './DiscoverInteractions.js';
import { EndpointLeaseManager } from './EndpointLease.js';
import { appMapContextKey, appMapEntityRevision, digest } from './LivingAppMap.js';
import { decodeMap, optionalStat, readMapFiles, safePath } from './AppMapFiles.js';
import type { AppMap, AppMapContext, AppMapEntity, AppMapSurface, AppMapVersion } from './LivingAppMap.js';
import { resolveFliwrightRuntimeRoot } from './runArtifacts.js';

const execute = promisify(execFile);
const leases = new EndpointLeaseManager();

export interface DiscoveryAccess {
  mode: DiscoveryMode;
  trustProject?: boolean;
}

export function discoveryModeAllowed(access: DiscoveryAccess) {
  return access.mode === 'blackbox' || (access.mode === 'whitebox' && access.trustProject === true);
}

export interface DiscoveryWorkspace extends DiscoveryAccess {
  projectRoot: string;
  worktreeRoot: string;
  version: AppMapVersion;
}

export async function readDiscoveryWorkspace(projectRoot: string, signal?: AbortSignal,
  access: DiscoveryAccess = { mode: 'blackbox' }): Promise<DiscoveryWorkspace> {
  if (!discoveryModeAllowed(access)) throw new Error('Explicit whitebox mode and project trust required.');
  const scope: DiscoveryAccess = access.mode === 'whitebox' ? { mode: access.mode, trustProject: access.trustProject } : { mode: 'blackbox' };
  signal?.throwIfAborted();
  const root = await realpath(projectRoot);
  if (!process.env.GIT_DIR) {
    let directory = root;
    while (!(await optionalStat(join(directory, '.git')))) {
      if (dirname(directory) === directory) return { ...scope, projectRoot: root, worktreeRoot: root, version: { kind: 'local' } };
      directory = dirname(directory);
    }
  }
  async function git(args: string[]): Promise<string | undefined> {
    try {
      const result = await execute('git', ['-C', root, ...args], { env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', LC_ALL: 'C' }, signal });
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
  if (!top) throw new Error('Git metadata unavailable for this worktree.');
  const worktreeRoot = await realpath(top);
  const symbolic = await git(['symbolic-ref', '--quiet', 'HEAD']);
  const commit = await git(['rev-parse', '--verify', '--quiet', 'HEAD']);
  return { ...scope, projectRoot: root, worktreeRoot, version: { kind: 'git', ref: symbolic ?? null, commit: commit ?? null } };
}

async function canonicalExistingParent(path: string): Promise<string> {
  try { return await realpath(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || dirname(path) === path) throw error;
    return resolve(await canonicalExistingParent(dirname(path)), relative(dirname(path), path));
  }
}

export async function readJson(path: string): Promise<unknown> {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

export async function writeAtomic(path: string, data: string | Uint8Array, check?: () => Promise<void>, token: string = randomUUID()): Promise<void> {
  const temporary = `${path}.${token}.tmp`;
  try {
    await writeFile(temporary, data, { flag: 'wx', mode: 0o600, flush: true });
    await check?.();
    await rename(temporary, path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') await rm(temporary, { force: true });
    throw error;
  }
}

export function writeJson(path: string, value: unknown): Promise<void> {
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

export interface DiscoveryStore {
  workspace: DiscoveryWorkspace;
  context: AppMapContext;
  runtimeRoot: string;
  reviewRoot: string;
  partition: string;
  journal: string;
  signal?: AbortSignal;
}

export async function withDiscoveryStore<Result>(workspace: DiscoveryWorkspace, signal: AbortSignal | undefined,
  run: (store: DiscoveryStore) => Promise<Result>, appendLateEvidence?: (partition: string) => Promise<Result>): Promise<Result> {
  const { projectRoot, worktreeRoot, version } = workspace;
  const runtimeRoot = await canonicalExistingParent(resolveFliwrightRuntimeRoot({ projectRoot }));
  const root = await safePath(runtimeRoot, 'discovery', true);
  if (within(worktreeRoot, runtimeRoot) || within(projectRoot, runtimeRoot)) throw new Error('Discovery runtime storage must be outside the project worktree.');
  const context: AppMapContext = { projectId: projectRoot, worktreeId: worktreeRoot, mode: workspace.mode, version };
  const contextKey = appMapContextKey(context);
  const partition = await safePath(root, contextKey, true);
  const scope = digest([projectRoot, worktreeRoot]);
  const journal = await safePath(root, `review-${scope}.json`);
  const lease = await leases.acquire(`discovery://local/${scope}`, { signal });
  try {
    return await lease.run(async () => {
      signal?.throwIfAborted();
      const current = await readDiscoveryWorkspace(projectRoot, signal, workspace);
      if (JSON.stringify(current) !== JSON.stringify(workspace)) {
        // An already dispatched action still owns its evidence. Only the original
        // partition is available here. Reconciliation waits for its next rebuild.
        if (appendLateEvidence) return appendLateEvidence(partition);
        throw new Error('Worktree version changed during discovery. Retry against the current build.');
      }
      // Reuse a common base, then fork reviewed files on first modification of a Git version.
      const reviewRoot = version.kind === 'git'
        ? await safePath(runtimeRoot, `app-map/versions/${digest([version.ref, version.commit])}`, true) : runtimeRoot;
      return run({ workspace, context, runtimeRoot, reviewRoot, partition, journal, signal });
    });
  } finally { await lease.release(); }
}

export async function loadDiscoveryStore({ runtimeRoot, reviewRoot, context, partition, journal }: DiscoveryStore) {
  if (await readJson(journal)) throw new Error('App Map recovery required. Retry the interrupted approval in its original worktree context.');
  let files = await readMapFiles(reviewRoot);
  if (reviewRoot !== runtimeRoot && !Object.keys(files).length) files = await readMapFiles(runtimeRoot);
  const project = decodeMap(files);
  const overlayPath = await safePath(partition, 'overlay.json');
  const stored = await readJson(overlayPath) as ConstructorParameters<typeof DiscoveryOverlay>[0];
  const overlay = new DiscoveryOverlay(stored);
  const contextKey = appMapContextKey(context);
  if (stored?.entries.some(entry => entry.contextKey !== contextKey ||
    (context.mode === 'blackbox' && (entry.change.after.origin === 'whitebox' || entry.change.before?.origin === 'whitebox')))) {
    throw new Error('Invalid Discovery Overlay context.');
  }
  return { files, project, overlayPath, stored, overlay, contextKey };
}

export async function saveDiscovery(workspace: DiscoveryWorkspace, observation: InteractionDiscovery, options: {
  signal?: AbortSignal;
  capture?: { viewId: string; png: Uint8Array };
  retainOnCheckout?: boolean;
} = {}): Promise<SavedDiscovery> {
  if (observation.mode !== workspace.mode || (workspace.mode === 'blackbox' && (observation.source || observation.associations))) {
    throw new Error('Discovery observation access mismatch.');
  }
  const evidenceId = observationId(observation);
  async function persist(partition: string) {
    const observationPath = await safePath(partition, `${evidenceId}.json`);
    options.signal?.throwIfAborted();
    await mkdir(partition, { recursive: true, mode: 0o700 });
    const framePath = await safePath(partition, `${evidenceId}.png`);
    const screenshot = await persistFrame(framePath, observation, options.capture);
    await writeJson(observationPath, { ...observation, ...(screenshot && { screenshot: { ...screenshot, path: relative(partition, framePath) } }) });
    return { observationPath, ...(screenshot && { screenshot }) };
  }
  return withDiscoveryStore<SavedDiscovery>(workspace, options.signal, async store => {
    const { context, partition } = store;
    const { project, overlayPath, stored, overlay } = await loadDiscoveryStore(store);
    const previous = stored?.entries ?? [];
    const pendingBefore = new Set(previous.filter(entry => entry.status === 'pending').map(entry => entry.change.id));
    const observedChangeIds = overlay.beginObservation(evidenceId)
      ? recordProposals(overlay, context, visibleProject(project, context.mode), observation, evidenceId, previous)
      : previous.filter(entry => entry.change.evidenceIds.includes(evidenceId)).map(entry => entry.change.id).sort();
    const snapshot = overlay.snapshot();
    const pending = snapshot.entries.filter(entry => entry.status === 'pending');
    const saved = await persist(partition);
    if (JSON.stringify(snapshot) !== JSON.stringify(stored)) await writeJson(overlayPath, snapshot);
    return { ...saved, pendingCount: pending.length,
      newPendingCount: pending.filter(entry => !pendingBefore.has(entry.change.id)).length, observedChangeIds };
  }, options.retainOnCheckout ? async partition => ({ ...await persist(partition), pendingCount: 0, newPendingCount: 0, observedChangeIds: [] }) : undefined);
}

export function observationId(observation: InteractionDiscovery) {
  const evidence: unknown[] = [observation.frameId, observation.views];
  if (observation.runtimeBuildId) evidence.push(observation.runtimeBuildId);
  if (observation.mode === 'whitebox') evidence.push(observation.source, observation.associations);
  return `observation-${digest(observation.context ? [...evidence, observation.context] : evidence)}`;
}

export function visibleProject(map: AppMap, mode: DiscoveryMode): AppMap {
  return mode === 'whitebox' ? map : blackboxMap(map);
}

export function blackboxMap(map: AppMap): AppMap {
  return { ...map, entities: map.entities.filter(entity => entity.origin !== 'whitebox') };
}

function observedLayout(observation: InteractionDiscovery, view: InteractionDiscovery['views'][number], targets: DiscoveredTarget[]) {
  const fixed = targets.filter(target => !target.inScrollView).sort((left, right) => left.id < right.id ? -1 : 1);
  if (!fixed.length || fixed.some(target => !target.bounds)) return {};
  const layout = digest(fixed.map(target => [target.id, target.bounds]));
  const { buildId, scenarioId, stateId } = observation.context ?? {};
  if (!buildId || !scenarioId || !stateId || !view.environmentId) return { layout };
  return { layout, layoutContext: digest([observation.fingerprintVersion, buildId, scenarioId, stateId, view.environmentId]) };
}

export function proposalKey(after: AppMapEntity, before?: AppMapEntity) {
  return digest([before && appMapEntityRevision(before), appMapEntityRevision(after)]);
}

export function recordProposals(overlay: DiscoveryOverlay, context: AppMapContext, project: AppMap, observation: InteractionDiscovery,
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
    if (context.mode === 'whitebox') after = { ...after, origin: 'whitebox' };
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
    // Keep dynamic route arguments and private URL components in local evidence only.
    const raw = found[0].surface;
    const anchor = /^(?:scaffold:|route:)?[\p{L}_/][\p{L}\p{N}_.\/-]{0,95}$/u.test(raw) && !/\d{6}|[a-f0-9]{24}/i.test(raw) ? raw : surfaceId;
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
