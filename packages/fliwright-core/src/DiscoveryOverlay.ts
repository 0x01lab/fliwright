import {
  appMapContextKey, appMapEntityFile, appMapEntityKey, appMapEntityRevision, appMapRevision, canonicalAppMapEntity, digest,
  serializeAppMap, validateAppMap,
} from './LivingAppMap.js';
import type { AppMap, AppMapContext, AppMapEntity } from './LivingAppMap.js';
import { fileRevision } from './AppMapFiles.js';

export interface AppMapChange {
  id: string;
  before?: AppMapEntity;
  after: AppMapEntity;
  evidenceIds: readonly string[];
  dependsOn: readonly string[];
}

export interface OverlayEntry {
  contextKey: string;
  status: 'pending' | 'applied' | 'discarded';
  change: AppMapChange;
}

export interface AppMapFileDiff {
  path: string;
  before?: string;
  after?: string;
}

export type OverlayBlockReason = 'approval-required' | 'stale-preview' | 'unknown-selection' | 'missing-dependency' |
  'retirement-review' | 'project-conflict' | 'mode-restricted-shard';

export interface Blocked {
  status: 'blocked';
  reason: OverlayBlockReason;
}

export interface OverlayPreview {
  status: 'ready';
  previewId: string;
  contextKey: string;
  projectRevision: string;
  workingRevision?: string;
  overlayRevision: string;
  changes: readonly AppMapChange[];
  files: readonly AppMapFileDiff[];
}

export interface OverlayApplied {
  status: 'applied';
  previewId: string;
  map: AppMap;
  files: readonly AppMapFileDiff[];
}

export interface DiscoveryOverlaySnapshot {
  schemaVersion: 1;
  observationIds?: readonly string[];
  entries: readonly OverlayEntry[];
  receipts: readonly { contextKey: string; result: OverlayApplied }[];
}

export interface AppMapView {
  baselineRevision?: string;
  projectRevision: string;
  overlayRevision: string;
  pending: readonly AppMapChange[];
  map: AppMap;
}

function blocked(reason: OverlayBlockReason): Blocked {
  return { status: 'blocked', reason };
}

function changeSignature(change: AppMapChange): string {
  return digest([change.before && appMapEntityRevision(change.before), appMapEntityRevision(change.after), change.dependsOn]);
}

function fileDiff(before: Record<string, string>, after: Record<string, string>): AppMapFileDiff[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()
    .filter(path => before[path] !== after[path])
    .map(path => ({ path, ...(path in before && { before: before[path] }), ...(path in after && { after: after[path] }) }));
}

function mergeChanges(project: AppMap, changes: readonly AppMapChange[]): AppMap | undefined {
  const entities = new Map(project.entities.map(entity => [appMapEntityKey(entity), entity]));
  const selected = new Set<string>();
  for (const change of changes) {
    const key = appMapEntityKey(change.after);
    const current = entities.get(key);
    if (selected.has(key) || current?.kind === 'annotation' ||
      (current && appMapEntityRevision(current)) !== (change.before && appMapEntityRevision(change.before))) return undefined;
    selected.add(key);
    entities.set(key, change.after);
  }
  return { schemaVersion: 1, entities: [...entities.values()] };
}

function visibleMap(project: AppMap, context: AppMapContext): AppMap {
  return context.mode === 'whitebox' ? project : { ...project, entities: project.entities.filter(entity => entity.origin !== 'whitebox') };
}

function visibleChanges(entries: readonly OverlayEntry[], project: AppMap, context: AppMapContext): AppMap {
  const pending = entries.filter(entry => entry.status === 'pending' && entry.change.after.retired === entry.change.before?.retired);
  const applied = new Set(entries.filter(entry => entry.status === 'applied').map(entry => entry.change.id));
  const counts = new Map<string, number>();
  for (const { change } of pending) {
    const key = appMapEntityKey(change.after);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let map = visibleMap(project, context);
  let progressed = true;
  while (progressed) {
    progressed = false;
    for (const { change } of pending) {
      if (applied.has(change.id) || counts.get(appMapEntityKey(change.after)) !== 1 ||
        change.dependsOn.some(id => !applied.has(id))) continue;
      const next = mergeChanges(map, [change]);
      if (!next) continue;
      try {
        validateAppMap(next);
      } catch {
        continue;
      }
      map = next;
      applied.add(change.id);
      progressed = true;
    }
  }
  return map;
}

export class DiscoveryOverlay {
  private readonly observationIds: Set<string>;
  private readonly entries: OverlayEntry[];
  private readonly receipts: Array<{ contextKey: string; result: OverlayApplied }>;
  private readonly previews = new Map<string, OverlayPreview>();

  constructor(snapshot?: DiscoveryOverlaySnapshot) {
    if (snapshot && snapshot.schemaVersion !== 1) throw new Error('Unsupported Discovery Overlay schema version.');
    this.entries = structuredClone([...(snapshot?.entries ?? [])]);
    this.observationIds = new Set(snapshot?.observationIds ?? this.entries.flatMap(entry => entry.change.evidenceIds));
    this.receipts = structuredClone([...(snapshot?.receipts ?? [])]);
  }

  snapshot(): DiscoveryOverlaySnapshot {
    return structuredClone({ schemaVersion: 1, entries: this.entries, receipts: this.receipts,
      ...(this.observationIds.size && { observationIds: [...this.observationIds].sort() }) });
  }

  beginObservation(id: string): boolean {
    if (this.observationIds.has(id)) return false;
    this.observationIds.add(id);
    return true;
  }

  record(context: AppMapContext, proposal: AppMapChange): void {
    if (!proposal.id || !proposal.evidenceIds.length || proposal.after.kind === 'annotation' ||
      (proposal.before && appMapEntityKey(proposal.before) !== appMapEntityKey(proposal.after)) ||
      (context.mode === 'blackbox' && (proposal.before?.origin === 'whitebox' || proposal.after.origin === 'whitebox'))) {
      throw new Error('Invalid App Map proposal.');
    }
    const contextKey = appMapContextKey(context);
    const after = canonicalAppMapEntity({ ...proposal.after, ...(context.mode === 'whitebox' && { origin: 'whitebox' }) });
    const before = proposal.before && canonicalAppMapEntity(proposal.before);
    if (before && appMapEntityRevision(before) === appMapEntityRevision(after)) return;
    const satisfied = new Set(this.entries.filter(entry => entry.contextKey === contextKey && entry.status === 'applied')
      .map(entry => entry.change.id));
    const change: AppMapChange = {
      id: proposal.id, ...(before && { before }), after,
      evidenceIds: [...new Set(proposal.evidenceIds)].sort(), dependsOn: [...new Set(proposal.dependsOn)].filter(id => !satisfied.has(id)).sort(),
    };
    const existing = this.entries.find(entry => entry.contextKey === contextKey && entry.change.id === change.id);
    if (!existing) {
      this.entries.push({ contextKey, status: 'pending', change });
      return;
    }
    const current = { ...existing.change, dependsOn: existing.change.dependsOn.filter(id => !satisfied.has(id)) };
    if (changeSignature(current) !== changeSignature(change)) throw new Error(`Conflicting App Map change: ${change.id}`);
    if (existing.status === 'pending') {
      existing.change = { ...change, evidenceIds: [...new Set([...existing.change.evidenceIds, ...change.evidenceIds])].sort() };
    }
  }

  view(context: AppMapContext, project: AppMap, baseline?: AppMap): AppMapView {
    const entries = this.scopedEntries(appMapContextKey(context));
    return structuredClone({
      ...(context.version.kind === 'git' && baseline && { baselineRevision: appMapRevision(baseline) }),
      projectRevision: appMapRevision(project), overlayRevision: digest(entries),
      pending: entries.filter(entry => entry.status === 'pending').map(entry => entry.change),
      map: visibleChanges(entries, project, context),
    });
  }

  preview(context: AppMapContext, project: AppMap, selection: readonly string[], options?: {
    confirmRetirement?: boolean; workingFiles?: Record<string, string>;
  }): OverlayPreview | Blocked {
    const contextKey = appMapContextKey(context);
    const entries = this.scopedEntries(contextKey);
    const byId = new Map(entries.map(entry => [entry.change.id, entry]));
    const ids = [...new Set(selection)].sort();
    const changes = ids.flatMap(id => byId.get(id)?.status === 'pending' ? [byId.get(id)!.change] : []);
    if (!ids.length || changes.length !== ids.length) return blocked('unknown-selection');
    const selectedKeys = new Set(changes.map(change => appMapEntityKey(change.after)));
    if (entries.some(entry => entry.status === 'pending' && !ids.includes(entry.change.id) &&
      selectedKeys.has(appMapEntityKey(entry.change.after)))) return blocked('project-conflict');
    if (changes.some(change => change.after.retired && !change.before?.retired) && (!options?.confirmRetirement || changes.length !== 1)) {
      return blocked('retirement-review');
    }
    const available = new Set(entries.filter(entry => entry.status === 'applied').map(entry => entry.change.id));
    let remaining = changes;
    while (remaining.length) {
      const ready = remaining.filter(change => change.dependsOn.every(id => available.has(id)));
      if (!ready.length) return blocked('missing-dependency');
      for (const change of ready) available.add(change.id);
      remaining = remaining.filter(change => !available.has(change.id));
    }
    const next = mergeChanges(project, changes);
    if (!next) return blocked('project-conflict');
    try {
      const files = fileDiff(serializeAppMap(project), serializeAppMap(next));
      const working = options?.workingFiles;
      if (working) {
        for (const file of files) file.before = working[file.path];
        if (!Object.hasOwn(working, 'manifest.json')) files.unshift({ path: 'manifest.json', after: serializeAppMap(next)['manifest.json'] });
      }
      if (context.mode === 'blackbox') {
        const restricted = new Set(project.entities.filter(entity => entity.origin === 'whitebox').map(appMapEntityFile));
        if (files.some(file => restricted.has(file.path))) return blocked('mode-restricted-shard');
      }
      const plan = { contextKey, projectRevision: appMapRevision(project), ...(working && { workingRevision: fileRevision(working) }),
        overlayRevision: digest(entries), changes, files };
      const preview: OverlayPreview = { status: 'ready', ...plan, previewId: digest(plan) };
      this.previews.set(preview.previewId, preview);
      return structuredClone(preview);
    } catch {
      return blocked('project-conflict');
    }
  }

  apply(context: AppMapContext, project: AppMap, previewId: string, approved: boolean): OverlayApplied | Blocked {
    if (!approved) return blocked('approval-required');
    const contextKey = appMapContextKey(context);
    const receipt = this.receipts.find(entry => entry.contextKey === contextKey && entry.result.previewId === previewId);
    if (receipt) return structuredClone(receipt.result);
    const preview = this.previews.get(previewId);
    const entries = this.scopedEntries(contextKey);
    if (!preview || preview.contextKey !== contextKey || preview.overlayRevision !== digest(entries)) return blocked('stale-preview');
    try {
      if (preview.projectRevision !== appMapRevision(project)) return blocked('stale-preview');
      const next = mergeChanges(project, preview.changes);
      if (!next) return blocked('project-conflict');
      const result: OverlayApplied = { status: 'applied', previewId, map: structuredClone(visibleMap(next, context)), files: preview.files };
      const ids = new Set(preview.changes.map(change => change.id));
      for (const entry of entries) {
        if (ids.has(entry.change.id)) entry.status = 'applied';
        else if (entry.status === 'pending') {
          entry.change = { ...entry.change, dependsOn: entry.change.dependsOn.filter(id => !ids.has(id)) };
        }
      }
      this.previews.delete(previewId);
      this.receipts.push({ contextKey, result });
      return structuredClone(result);
    } catch {
      return blocked('project-conflict');
    }
  }

  discard(context: AppMapContext, selection: readonly string[]): void {
    const ids = new Set(selection);
    for (const entry of this.scopedEntries(appMapContextKey(context))) {
      if (entry.status === 'pending' && ids.has(entry.change.id)) entry.status = 'discarded';
    }
  }

  private scopedEntries(contextKey: string): OverlayEntry[] {
    return this.entries.filter(entry => entry.contextKey === contextKey).sort((left, right) =>
      left.change.id < right.change.id ? -1 : Number(left.change.id > right.change.id));
  }
}
