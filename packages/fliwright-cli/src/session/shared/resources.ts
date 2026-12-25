import { link, mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, isAbsolute, matchesGlob } from 'node:path';
import { RpcError, type Input } from '@fliwright/protocol';
import type { Project } from '@fliwright/server';
import { digest, load, save } from '../RecordingStore.js';
import { createHash } from 'node:crypto';
import { open, readdir, realpath } from 'node:fs/promises';
import { basename, relative, resolve, sep } from 'node:path';
import { resolveProjectConfig } from '../../config.js';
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
  private formats = new Map<string, RegExp>();

  directory(kind: string) { return this.folders.get(kind); }

  async list(root: string, trusted: boolean, scriptPatterns?:string[]) {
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
    if (scriptPatterns && trusted) {
      for (const pattern of scriptPatterns) {
        const prefix = pattern.split('/');
        const firstGlob = prefix.findIndex(part=>/[*?{[(]/.test(part));
        const directory = prefix.slice(0,firstGlob < 0 ? -1 : firstGlob).join('/');
        if (!directory || isAbsolute(directory) || directory.split('/').includes('..')) continue;
        try { await walk(resolve(root,directory),'script',code); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') warnings.push('Cannot read scripts.'); }
      }
      for (const [path,file] of files) if (file.kind === 'script' && !scriptPatterns.some(glob=>matchesGlob(path,glob))) files.delete(path);
    }
    this.folders = new Map(folders.map(([kind, folder]) => [kind, resolveFliwrightPath(folder, root)]));
    this.formats = new Map(folders.map(([kind,,pattern]) => [kind, pattern]));
    this.files = files;
    return { files: [...files.values()].sort((a, b) => a.path.localeCompare(b.path)), warnings };
  }

  async write(root: string, input: Input<'resources.write'>) {
    const { path, revision, source } = input;
    const target = resolve(root, path);
    const directory = dirname(target);
    if (isAbsolute(path) || relative(root, target) !== path || !target.startsWith(root + sep)) throw new RpcError('OUTSIDE_PROJECT');
    const kind = [...this.folders].find(([id, folder]) => target.startsWith(folder + sep) && this.formats.get(id)?.test(path))?.[0];
    if (!kind || Buffer.byteLength(source) > maxSourceBytes) throw new RpcError('INVALID_INPUT', 2);
    if (json.test(path)) {
      try { JSON.parse(source); } catch { throw new RpcError('INVALID_INPUT', 2); }
    }
    let parent = root;
    for (const part of relative(root, directory).split(sep)) {
      parent = resolve(parent, part);
      if (revision === null) await mkdir(parent).catch(error => { if (error.code !== 'EEXIST') throw error; });
      if (await realpath(parent).catch(() => undefined) !== parent) throw new RpcError('OUTSIDE_PROJECT');
    }
    const temp = resolve(directory, '.resource-' + randomUUID());
    const mode = revision === null ? 0o600 : (await stat(await local(root, path))).mode & 0o777;
    await writeFile(temp, source, { flag: 'wx', mode, flush: true });
    try {
      if (revision === null) await link(temp, target).catch(error => {
        if (error.code === 'EEXIST') throw new RpcError('REVISION_CONFLICT');
        throw error;
      });
      else {
        if ((await read(root, path)).revision !== revision) throw new RpcError('REVISION_CONFLICT');
        await rename(temp, target);
      }
      return { path, revision: digest(source) };
    } finally { await rm(temp, { force: true }); }
  }

  async document(root: string, path: string, expected?: unknown) {
    const file = this.files.get(path);
    if (!file) throw new ResourceError('unknown-resource');
    const result = await read(root, path);
    if ((file.revision && result.revision !== file.revision) || (expected !== undefined && expected !== result.revision)) throw new ResourceError('resource-changed');
    return { ...file, ...result };
  }
}

const writers = new Map<string, Promise<unknown>>();
export async function writeResource(root: string, project: Project, input: Input<'resources.write'>) {
  const { operationId, path, revision, source } = input;
  const scope = resolve(root, 'resource-writes', project.projectId);
  const receipt = resolve(scope, digest(operationId) + '.json');
  const signature = digest(JSON.stringify([path, revision, source, project.mode, project.runtimeRoot]));
  const apply = async () => {
    await mkdir(scope, { recursive: true, mode: 0o700 });
    const previous = await load<{signature: string; result?: {path: string; revision: string}}>(receipt).catch(error => {
      if (error.code !== 'ENOENT') throw new RpcError('OUTCOME_UNKNOWN');
    });
    if (previous) {
      if (previous.signature !== signature) throw new RpcError('REQUEST_CONFLICT');
      if (!previous.result) throw new RpcError('OUTCOME_UNKNOWN');
      return previous.result;
    }
    const resources = new ProjectResources();
    await resources.list(project.cwd, true);
    await save(receipt, { signature });
    const result = await resources.write(project.cwd, input);
    await save(receipt, { signature, result });
    return result;
  };
  const work = (writers.get(project.projectId) ?? Promise.resolve()).then(apply,apply);
  writers.set(project.projectId,work);
  try { return await work; }
  finally { if (writers.get(project.projectId) === work) writers.delete(project.projectId); }
}
