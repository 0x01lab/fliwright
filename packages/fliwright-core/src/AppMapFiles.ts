import { lstat, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { appMapEntityFile, canonicalAppMapEntity, digest, stableId, validateAppMap, type AppMap, type AppMapEntity } from './LivingAppMap.js';

export const mapDirectory = 'app-map/reviewed';
const directories = { surfaces: 'surface', states: 'state', interactions: 'interaction', transitions: 'transition', annotations: 'annotation' } as const;

export function checkMapPath(path: string) {
  if (path === 'manifest.json') return;
  const [directory, file, ...extra] = path.split('/');
  if (!Object.hasOwn(directories, directory) || !file?.endsWith('.json') || extra.length) throw new Error(`Invalid App Map path: ${path}`);
  stableId(file.slice(0, -5));
}

export async function optionalStat(path: string) {
  try { return await lstat(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return undefined;
  }
}

export async function safePath(root: string, relative: string, directory = false) {
  let path = root;
  const parts = relative.split('/');
  for (const [index, part] of parts.entries()) {
    if (!part || part === '.' || part === '..' || /[\\:]/.test(part)) throw new Error(`Invalid path: ${relative}`);
    path = join(path, part);
    const stat = await optionalStat(path);
    if (stat && (directory || index < parts.length - 1 ? !stat.isDirectory() : !stat.isFile())) {
      throw new Error(`Unexpected link or file type: ${path}`);
    }
  }
  return path;
}

export async function optionalText(path: string) {
  try { return await readFile(path, 'utf8'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return undefined;
  }
}

export function fileRevision(files: Record<string, string>) {
  return digest(Object.keys(files).sort().map(path => [path, files[path]]));
}

function validateRecord(entity: AppMapEntity) {
  const strings = (values: unknown) => Array.isArray(values) && values.every(value => typeof value === 'string');
  if ((entity.retired !== undefined && typeof entity.retired !== 'boolean') ||
    (entity.origin !== undefined && !['blackbox', 'whitebox'].includes(entity.origin)) ||
    (entity.kind === 'surface' && [entity.semanticKey, entity.layout, entity.layoutContext].some(value => value !== undefined && typeof value !== 'string')) ||
    ((entity.kind === 'surface' || entity.kind === 'state') && typeof entity.name !== 'string') ||
    (entity.kind === 'interaction' && !['tap', 'double-tap', 'long-press', 'drag', 'scroll', 'write', 'toggle', 'adjust'].includes(entity.action)) ||
    (entity.kind === 'transition' && !strings(entity.steps)) ||
    (entity.kind === 'annotation' && (typeof entity.note !== 'string' || !strings(entity.testIds)))) throw new Error('Invalid entity fields');
}

export function decodeMap(files: Record<string, string>): AppMap {
  const entities: AppMapEntity[] = [];
  if (Object.keys(files).length && !Object.hasOwn(files, 'manifest.json')) throw new Error('Missing App Map manifest.json');
  for (const path of Object.keys(files).sort()) {
    checkMapPath(path);
    const text = files[path];
    if (/^(<<<<<<<|=======|>>>>>>>)/m.test(text)) throw new Error(`Unresolved Git conflict in ${path}`);
    let value;
    try { value = JSON.parse(text); } catch { throw new Error(`Invalid JSON in ${path}`); }
    if (path === 'manifest.json') {
      if (value?.schemaVersion !== 1) throw new Error(`Unsupported App Map schema in ${path}`);
      continue;
    }
    const [directory, file] = path.split('/');
    const kind = directories[directory as keyof typeof directories];
    if (!Array.isArray(value) || (kind === 'surface' && value.length !== 1)) throw new Error(`Invalid App Map shard: ${path}`);
    for (const record of value) {
      try {
        const entity = { ...record, kind, ...(kind !== 'surface' && { surfaceId: file.slice(0, -5) }) } as AppMapEntity;
        validateRecord(entity);
        const canonical = canonicalAppMapEntity(entity);
        if (appMapEntityFile(entity) !== path || Object.keys(record).some(key => key === 'surfaceId' || key === 'kind' || !Object.hasOwn(canonical, key))) {
          throw new Error('Unexpected field or misplaced ID');
        }
        entities.push(entity);
      } catch (error) { throw new Error(`Invalid App Map shard ${path}: ${error}`); }
    }
  }
  const map = { schemaVersion: 1, entities } as const;
  validateAppMap(map);
  return map;
}

export async function readMapFiles(runtimeRoot: string, directory = mapDirectory) {
  const root = await safePath(runtimeRoot, directory, true);
  const files: Record<string, string> = {};
  async function scan(directory = '') {
    const entries = await readdir(join(root, directory), { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return [];
    });
    for (const entry of entries) {
      const path = directory ? `${directory}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) throw new Error(`Unexpected link in App Map: ${path}`);
      if (!directory && Object.hasOwn(directories, path) && entry.isDirectory()) await scan(path);
      else if (entry.name.endsWith('.json')) {
        checkMapPath(path);
        files[path] = await readFile(await safePath(root, path), 'utf8');
      }
    }
  }
  await scan();
  return files;
}
