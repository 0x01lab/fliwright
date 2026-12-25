import { createHash } from 'node:crypto';
import type { DiscoveryActionKind, DiscoveryMode } from './DiscoveryContracts.js';

interface EntityFields {
  id: string;
  retired?: boolean;
  origin?: DiscoveryMode;
}

export interface AppMapSurface extends EntityFields {
  kind: 'surface';
  name: string;
  semanticKey?: string;
  layout?: string;
  layoutContext?: string;
}

export type AppMapEntity = AppMapSurface | (EntityFields & { surfaceId: string } & (
  | { kind: 'state'; name: string }
  | { kind: 'interaction'; targetId: string; action: DiscoveryActionKind }
  | { kind: 'transition'; toSurfaceId: string; actionId: string; steps: readonly string[] }
  | { kind: 'annotation'; note: string; testIds: readonly string[] }
));

export interface AppMap {
  schemaVersion: 1;
  entities: readonly AppMapEntity[];
}

export type AppMapVersion =
  | { kind: 'local'; contentRevision?: string }
  | { kind: 'git'; ref: string | null; commit: string | null; contentRevision?: string };

export interface AppMapContext {
  projectId: string;
  worktreeId: string;
  mode: DiscoveryMode;
  version: AppMapVersion;
}

export function appMapContextKey(context: AppMapContext): string {
  const { projectId, worktreeId, mode, version } = context;
  const git = version.kind === 'git' ? [version.ref, version.commit] : [];
  return digest([projectId, worktreeId, mode, version.kind, ...git, version.contentRevision]);
}

const entityDirectories = {
  surface: 'surfaces', state: 'states', interaction: 'interactions', transition: 'transitions', annotation: 'annotations',
} as const;

export function stableId(id: string): string {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(id) || id.endsWith('.') || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(id)) {
    throw new Error(`Invalid App Map ID: ${id}`);
  }
  return id;
}

export function appMapEntityKey(entity: AppMapEntity): string {
  return `${entity.kind}/${entity.kind === 'surface' ? '' : `${stableId(entity.surfaceId)}/`}${stableId(entity.id)}`;
}

export function appMapEntityFile(entity: AppMapEntity): string {
  const surfaceId = entity.kind === 'surface' ? entity.id : entity.surfaceId;
  return `${entityDirectories[entity.kind]}/${stableId(surfaceId)}.json`;
}

export function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function canonicalAppMapEntity(entity: AppMapEntity): AppMapEntity {
  appMapEntityKey(entity);
  const shared = { id: entity.id, retired: entity.retired || undefined, origin: entity.origin };
  switch (entity.kind) {
    case 'surface': return { ...shared, kind: entity.kind, name: entity.name, semanticKey: entity.semanticKey,
      layout: entity.layout, layoutContext: entity.layoutContext };
    case 'state': return { ...shared, kind: entity.kind, surfaceId: entity.surfaceId, name: entity.name };
    case 'interaction': return { ...shared, kind: entity.kind, surfaceId: entity.surfaceId, targetId: stableId(entity.targetId), action: entity.action };
    case 'transition': return { ...shared, kind: entity.kind, surfaceId: entity.surfaceId, toSurfaceId: stableId(entity.toSurfaceId),
      actionId: stableId(entity.actionId), steps: [...entity.steps] };
    case 'annotation': return { ...shared, kind: entity.kind, surfaceId: entity.surfaceId, note: entity.note,
      testIds: [...new Set(entity.testIds.map(stableId))].sort() };
  }
}

export function appMapEntityRevision(entity: AppMapEntity): string {
  return digest(canonicalAppMapEntity(entity));
}

export function validateAppMap(map: AppMap): void {
  if (map.schemaVersion !== 1) throw new Error('Unsupported App Map schema version.');
  const entities = new Map<string, AppMapEntity>();
  const portableKeys = new Set<string>();
  for (const entity of map.entities) {
    const key = appMapEntityKey(entity);
    if (portableKeys.has(key.toLowerCase())) throw new Error(`Duplicate App Map entity: ${key}`);
    portableKeys.add(key.toLowerCase());
    entities.set(key, entity);
  }
  for (const entity of entities.values()) {
    if (entity.kind === 'surface') continue;
    const refs = [`surface/${entity.surfaceId}`];
    if (entity.kind === 'transition') refs.push(`surface/${entity.toSurfaceId}`, `interaction/${entity.surfaceId}/${entity.actionId}`);
    if (refs.some(ref => !entities.has(ref) || (entity.origin !== 'whitebox' && entities.get(ref)?.origin === 'whitebox'))) {
      throw new Error(`Unresolved App Map reference: ${appMapEntityKey(entity)} in ${appMapEntityFile(entity)}`);
    }
  }
}

export function serializeAppMap(map: AppMap): Record<string, string> {
  validateAppMap(map);
  const shards = new Map<string, Record<string, unknown>[]>();
  const entities = new Map(map.entities.map(entity => [appMapEntityKey(entity), entity]));
  for (const key of [...entities.keys()].sort()) {
    const entity = canonicalAppMapEntity(entities.get(key)!);
    const path = appMapEntityFile(entity);
    const records = shards.get(path) ?? [];
    const stored: Record<string, unknown> = { ...entity };
    delete stored.kind;
    delete stored.surfaceId;
    records.push(Object.fromEntries(Object.keys(stored).sort().map(field => [field, stored[field]])));
    shards.set(path, records);
  }
  return Object.fromEntries([
    ['manifest.json', `${JSON.stringify({ schemaVersion: map.schemaVersion }, null, 2)}\n`],
    ...[...shards.keys()].sort().map(path => [path, `${JSON.stringify(shards.get(path), null, 2)}\n`]),
  ]);
}

export function appMapRevision(map: AppMap): string {
  return digest(serializeAppMap(map));
}

export type AppMapLifecycle = 'active' | 'stale' | 'missing' | 'removal-candidate' | 'retired' | 'needs-review';
export interface AppMapEvidenceContext {
  buildId: string;
  scenarioId: string;
  stateId: string;
  mode: DiscoveryMode;
  environmentId: string;
}

export interface AppMapEvidence {
  entityId: string;
  context: AppMapEvidenceContext;
  evidenceId: string;
  outcome: 'seen' | 'verified' | 'absent' | 'removal-indicated' | 'ambiguous' | 'retired';
  complete?: boolean;
}

export interface AppMapEvidenceRecord {
  entityId: string;
  context: AppMapEvidenceContext;
  lifecycle: AppMapLifecycle;
  verified: boolean;
  observed: boolean;
  evidenceIds: readonly string[];
}

export function updateAppMapEvidence(history: readonly AppMapEvidenceRecord[], evidence: AppMapEvidence): AppMapEvidenceRecord[] {
  const { entityId, context, outcome, evidenceId } = evidence;
  const comparable = history.filter(record => record.entityId === entityId && record.context.mode === context.mode &&
    record.context.scenarioId === context.scenarioId && record.context.stateId === context.stateId && record.context.environmentId === context.environmentId);
  const existing = comparable.find(record => record.context.buildId === context.buildId);
  if (existing?.evidenceIds.includes(evidenceId)) return [...history];
  const record: AppMapEvidenceRecord = existing ? { ...existing } : {
    entityId, context: { ...context }, lifecycle: 'stale', verified: false, observed: false, evidenceIds: [],
  };
  switch (outcome) {
    case 'seen':
    case 'verified':
      record.observed = true;
      record.lifecycle = record.lifecycle === 'retired' || record.lifecycle === 'needs-review' ? 'needs-review' : 'active';
      if (record.lifecycle === 'active' && outcome === 'verified') record.verified = true;
      break;
    case 'absent':
      if (evidence.complete && comparable.some(previous => previous.observed) &&
        (record.lifecycle === 'stale' || record.lifecycle === 'active')) {
        record.lifecycle = 'missing';
        record.verified = false;
      }
      break;
    case 'removal-indicated':
      if (record.lifecycle === 'missing') record.lifecycle = 'removal-candidate';
      break;
    case 'ambiguous':
    case 'retired':
      record.lifecycle = outcome === 'retired' ? 'retired' : 'needs-review';
      record.verified = false;
      break;
  }
  record.evidenceIds = [...record.evidenceIds, evidenceId];
  return existing ? history.map(entry => entry === existing ? record : entry) : [...history, record];
}
