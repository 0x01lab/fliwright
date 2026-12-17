import { createHash } from 'node:crypto';
import { open, readdir, realpath } from 'node:fs/promises';
import { basename, relative, resolve, sep } from 'node:path';
import { resolveProjectConfig } from '@fliwright/cli';
import { DEFAULT_FLIWRIGHT_CONFIG, normalizeMockEndpointConfig, resolveFliwrightPath } from '@fliwright/core';

export class ResourceError extends Error {}

interface ResourceFile {
  kind: string;
  path: string;
  title: string;
  items: string[];
  issue?: string;
  revision?: string;
}

const code = /(?<!\.d)\.[cm]?[tj]s$/i;
const json = /\.json$/i;
const maxSourceBytes = 640 * 1024;

async function local(root: string, path: string) {
  const absolute = resolve(root, path);
  if (!absolute.startsWith(root + sep) || await realpath(absolute) !== absolute) {
    throw new ResourceError('outside-project');
  }
  return absolute;
}

async function read(root: string, path: string) {
  const file = await open(await local(root, path), 'r');
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > maxSourceBytes) throw new ResourceError('source-too-large');
    const source = await file.readFile('utf8');
    return { source, revision: createHash('sha256').update(source).digest('hex') };
  } finally { await file.close(); }
}

async function describe(root: string, path: string, kind: string): Promise<ResourceFile> {
  const file: ResourceFile = { kind, path, title: basename(path), items: [] };
  if (!json.test(path)) return file;
  try {
    const document = await read(root, path);
    file.revision = document.revision;
    const data = JSON.parse(document.source);
    if (kind === 'http') {
      const api = normalizeMockEndpointConfig(data);
      if (!api.endpoint || !api.method || !api.rules.every(rule => typeof rule.name === 'string')) throw new Error();
      file.title = `${api.method.toUpperCase()} ${api.endpoint}`;
      file.items = api.rules.map(rule => rule.name);
    } else if (kind === 'ws') {
      if (typeof data.name === 'string') file.title = data.name;
      file.items = (data.pushes ?? []).map((push: { name?: string }, index: number) =>
        typeof push.name === 'string' ? push.name : `Push ${index + 1}`);
    } else if (kind === 'form') {
      file.items = (data.rules ?? []).flatMap((rule: { dataKey?: unknown }) => typeof rule.dataKey === 'string' ? [rule.dataKey] : []);
    } else if (kind === 'flow' && typeof data.title === 'string') file.title = data.title;
  } catch (error) {
    file.issue = error instanceof ResourceError ? error.message : 'Invalid resource JSON';
  }
  return file;
}

/** Only paths returned by this project's most recent scan can be read or run. */
export class ProjectResources {
  private files = new Map<string, ResourceFile>();

  private folders = new Map<string, string>();

  directory(kind: string) { return this.folders.get(kind); }

  async list(root: string, trusted: boolean) {
    let paths = DEFAULT_FLIWRIGHT_CONFIG.paths;
    const warnings: string[] = [];
    if (trusted) {
      try { paths = (await resolveProjectConfig(root)).paths; }
      catch { warnings.push('Could not load project config. Showing default folders.'); }
    }
    const files = new Map<string, ResourceFile>();
    async function walk(folder: string, kind: string, pattern: RegExp) {
      const entries = await readdir(await local(root, folder), { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === '__tests__' || entry.isSymbolicLink()) continue;
        const path = relative(root, resolve(folder, entry.name));
        if (entry.isDirectory()) await walk(resolve(root, path), kind, pattern);
        else if (entry.isFile() && pattern.test(entry.name)) files.set(path, await describe(root, path, kind));
      }
    }
    const folders: [string, string, RegExp][] = [
      ['script', paths.scripts, code], ['support', '.fliwright/support', code], ['flow', paths.flows, /\.flow\.json$/i],
      ['test', paths.tests, /\.(test|spec)\.[cm]?[tj]sx?$/i], ['http', '.fliwright/mocks/api', json],
      ['ws', '.fliwright/mocks/websocket', json], ['form', '.fliwright/forms', json],
    ];
    for (const [kind, folder, pattern] of folders) {
      try { await walk(resolveFliwrightPath(folder, root), kind, pattern); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') warnings.push(`Cannot read ${kind} directory inside project.`);
      }
    }
    this.folders = new Map(folders.map(([kind, folder]) => [kind, resolveFliwrightPath(folder, root)]));
    this.files = files;
    return { files: [...files.values()].sort((a, b) => a.path.localeCompare(b.path)), warnings };
  }

  async document(root: string, path: string, expected?: unknown) {
    const file = this.files.get(path);
    if (!file) throw new ResourceError('unknown-resource');
    const result = await read(root, path);
    if ((file.revision && result.revision !== file.revision) || (expected !== undefined && expected !== result.revision)) throw new ResourceError('resource-changed');
    return { ...file, ...result };
  }
}
