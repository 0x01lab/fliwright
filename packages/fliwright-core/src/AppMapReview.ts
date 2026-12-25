import { randomUUID } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { checkMapPath, decodeMap, fileRevision, mapDirectory, optionalText, readMapFiles, safePath } from './AppMapFiles.js';
import { loadDiscoveryStore, readDiscoveryWorkspace, readJson, visibleProject, writeAtomic, writeJson, type DiscoveryStore } from './DiscoveryStore.js';
import { appMapContextKey, digest, serializeAppMap } from './LivingAppMap.js';
import type { CoverageBaseline, CoverageEvidence } from './AppMapCoverage.js';
import type { AppMapFileDiff, DiscoveryOverlaySnapshot, OverlayPreview } from './DiscoveryOverlay.js';

export type MapReviewRequest =
  | { command: 'preview'; selection: string[]; contextKey?: string; confirmRetirement?: boolean }
  | { command: 'approve'; previewId: string; approved: boolean }
  | { command: 'discard'; selection: string[]; contextKey?: string };

interface Journal {
  token: string;
  contextKey: string;
  previewId: string;
  files: readonly AppMapFileDiff[];
  attempted: number;
  baseline?: CoverageBaseline;
}

const stale = { status: 'blocked', reason: 'stale-preview' } as const;

// Retirements apply to the builds cited by the review and future builds. Keep
// earlier observed builds on their original definition even after an overlay rebuild.
function historicalBuilds(evidence: CoverageEvidence, reviewIds: readonly string[]) {
  const prior = new Set<string>();
  const reviewed = new Set<string>();
  const remember = (id: string, build?: string) => {
    if (build) (reviewIds.includes(id) ? reviewed : prior).add(build);
  };
  for (const [id, observation] of evidence.observations) remember(id, observation.context?.buildId);
  for (const trace of evidence.traces) {
    for (const frame of trace.data.observations) remember(trace.evidenceId, frame.context.buildId);
  }
  return [...prior].filter(id => !reviewed.has(id)).sort();
}

async function finishApproval(store: DiscoveryStore, journal: Journal) {
  if (journal.baseline) {
    const path = await safePath(store.partition, 'coverage-baselines.json');
    const history = (await readJson(path) ?? []) as CoverageBaseline[];
    const pinned = new Set(history.flatMap(entry => entry.buildIds));
    const buildIds = journal.baseline.buildIds.filter(id => !pinned.has(id));
    if (buildIds.length) await writeJson(path, [...history, { buildIds, files: journal.baseline.files }]);
  }
  await rm(store.journal);
}

async function checkWorkspace(store: DiscoveryStore) {
  const current = await readDiscoveryWorkspace(store.workspace.projectRoot, store.signal, store.workspace);
  if (digest(current) !== digest(store.workspace)) throw new Error('Worktree version changed during review.');
}

async function destination(store: DiscoveryStore, file: AppMapFileDiff) {
  checkMapPath(file.path);
  return safePath(store.reviewRoot, `${mapDirectory}/${file.path}`);
}

async function recover(store: DiscoveryStore, previewId: string) {
  const journal = await readJson(store.journal) as Journal | undefined;
  if (!journal) return;
  if (!/^[0-9a-f-]{36}$/.test(journal.token) || journal.contextKey !== appMapContextKey(store.context) || journal.previewId !== previewId) {
    throw new Error('Recovery required. Retry the interrupted preview in its original context.');
  }
  await checkWorkspace(store);
  const snapshot = await readJson(await safePath(store.partition, 'overlay.json')) as DiscoveryOverlaySnapshot;
  if (snapshot.receipts.some(receipt => receipt.contextKey === journal.contextKey && receipt.result.previewId === previewId)) {
    return finishApproval(store, journal);
  } else {
    const conflicts = [];
    for (const [index, file] of [...journal.files.entries()].reverse()) {
      const path = await destination(store, file);
      const temporary = await safePath(store.reviewRoot, `${mapDirectory}/${file.path}.${journal.token}.tmp`);
      const staged = await optionalText(temporary);
      if (staged !== undefined) {
        if (!file.after?.startsWith(staged) && !file.before?.startsWith(staged)) {
          conflicts.push(temporary);
          continue;
        }
        await rm(temporary);
      }
      if (index >= journal.attempted) continue;
      const current = await optionalText(path);
      if (current === file.before) continue;
      if (current !== file.after) {
        conflicts.push(file.path);
        continue;
      }
      const check = async () => {
        if (await optionalText(await destination(store, file)) !== file.after) throw new Error(`Recovery conflict: ${file.path}`);
      };
      if (file.before === undefined) {
        await check();
        await rm(path);
      } else await writeAtomic(path, file.before, check, journal.token);
    }
    if (conflicts.length) throw new Error(`Recovery required, external edits preserved: ${conflicts.join(', ')}`);
  }
  await rm(store.journal);
}

async function commit(store: DiscoveryStore, state: Awaited<ReturnType<typeof loadDiscoveryStore>>, plan: OverlayPreview,
  loadEvidence: () => Promise<CoverageEvidence>) {
  const { files, overlay, overlayPath, project, stored } = state;
  const result = overlay.apply(store.context, project, plan.previewId, true);
  if (result.status !== 'applied') return result;
  if (store.reviewRoot !== store.runtimeRoot && !Object.keys(await readMapFiles(store.reviewRoot)).length) {
    for (const [name, contents] of Object.entries(files)) {
      const target = await safePath(store.reviewRoot, `${mapDirectory}/${name}`);
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      await writeAtomic(target, contents);
    }
  }
  const expected = { ...files };
  const journal: Journal = { token: randomUUID(), contextKey: plan.contextKey, previewId: plan.previewId, files: plan.files, attempted: 0 };
  const retirement = plan.changes.find(change => change.after.retired && !change.before?.retired);
  if (retirement) {
    const buildIds = historicalBuilds(await loadEvidence(), retirement.evidenceIds);
    if (buildIds.length) journal.baseline = { buildIds, files: serializeAppMap(visibleProject(project, store.context.mode)) };
  }
  const verify = async () => {
    store.signal?.throwIfAborted();
    await checkWorkspace(store);
    const actual = await readMapFiles(store.reviewRoot);
    if (fileRevision(actual) !== fileRevision(expected) || digest(await readJson(overlayPath)) !== digest(stored)) {
      throw new Error('stale-preview');
    }
  };
  const proposed = { ...files };
  for (const file of plan.files) {
    await destination(store, file);
    if (!file.after) throw new Error('Review cannot delete a map shard.');
    proposed[file.path] = file.after;
  }
  decodeMap(proposed);
  try {
    await verify();
    await writeJson(store.journal, journal);
    for (const file of plan.files) {
      const path = await destination(store, file);
      await mkdir(dirname(path), { recursive: true });
      await writeAtomic(path, file.after!, async () => {
        await verify();
        journal.attempted++;
        await writeJson(store.journal, journal);
        if (await optionalText(await destination(store, file)) !== file.before) throw new Error('stale-preview');
      }, journal.token);
      expected[file.path] = file.after!;
    }
    await verify();
    decodeMap(expected);
    await writeJson(overlayPath, overlay.snapshot());
    await finishApproval(store, journal);
    return result;
  } catch (error) {
    await recover(store, plan.previewId);
    if (error instanceof Error && error.message === 'stale-preview') return stale;
    throw error;
  }
}

export async function reviewAppMap(store: DiscoveryStore, request: MapReviewRequest, loadEvidence: () => Promise<CoverageEvidence>) {
  const { partition, context } = store;
  if (request.command === 'approve') {
    if (!request.approved) return { status: 'blocked', reason: 'approval-required' } as const;
    if (!/^[a-f0-9]{64}$/.test(request.previewId)) return stale;
    await recover(store, request.previewId);
  }
  if (request.command !== 'approve' && request.contextKey !== undefined && request.contextKey !== appMapContextKey(context)) return stale;
  const state = await loadDiscoveryStore(store);
  const { overlay, project, files, overlayPath, stored, contextKey } = state;
  if (request.command === 'discard') {
    if (!request.selection.length || request.selection.some(id => !stored?.entries.some(entry => entry.change.id === id && entry.status !== 'applied'))) {
      return { status: 'blocked', reason: 'unknown-selection' } as const;
    }
    overlay.discard(context, request.selection);
    await writeJson(overlayPath, overlay.snapshot());
    return { status: 'discarded', selection: request.selection } as const;
  }
  const previewPath = (id: string) => safePath(partition, `preview-${id}.json`);
  if (request.command === 'preview') {
    await checkWorkspace(store);
    const plan = overlay.preview(context, project, request.selection, { workingFiles: files, confirmRetirement: request.confirmRetirement });
    if (plan.status === 'ready') await writeJson(await previewPath(plan.previewId), request);
    return plan;
  }
  const receipt = stored?.receipts.find(entry => entry.contextKey === contextKey && entry.result.previewId === request.previewId);
  if (receipt) return receipt.result;
  const saved = await readJson(await previewPath(request.previewId)) as Extract<MapReviewRequest, { command: 'preview' }> | undefined;
  if (!saved) return stale;
  const plan = overlay.preview(context, project, saved.selection, { workingFiles: files, confirmRetirement: saved.confirmRetirement });
  if (plan.status !== 'ready' || plan.previewId !== request.previewId) return stale;
  return commit(store, state, plan, loadEvidence);
}
