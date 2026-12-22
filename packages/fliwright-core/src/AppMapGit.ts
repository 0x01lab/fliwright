import { execFile } from 'node:child_process';
import { relative, sep } from 'node:path';
import { promisify } from 'node:util';
import { decodeMap, readMapFiles } from './AppMapFiles.js';
import { blackboxMap, type DiscoveryWorkspace } from './DiscoveryStore.js';
import { sourceRoots } from './SourceAnalysis.js';
import { appMapEntityFile, appMapEntityKey, appMapEntityRevision, appMapRevision, stableId, type AppMap, type AppMapEntity } from './LivingAppMap.js';

const execute = promisify(execFile);
export type AppMapComparison = { base: string; head: string } | { from: string; to: string };

function semanticDiff(before: AppMap, after: AppMap) {
  const index = (map: AppMap) => new Map(blackboxMap(map).entities.map(entity => [appMapEntityKey(entity), entity]));
  const previous = index(before);
  const current = index(after);
  return [...new Set([...previous.keys(), ...current.keys()])].sort().flatMap(key => {
    const left = previous.get(key);
    const right = current.get(key);
    if (left && right && appMapEntityRevision(left) === appMapEntityRevision(right)) return [];
    const changes: string[] = [];
    if (!left || !right) changes.push(left ? 'definition-removed' : 'added');
    else {
      if (left.retired !== right.retired) changes.push('lifecycle');
      if (left.kind === 'surface' && right.kind === 'surface') {
        if (left.name !== right.name) changes.push('renamed');
        if (left.layout !== right.layout || left.layoutContext !== right.layoutContext) {
          changes.push(left.layout && right.layout && left.layoutContext && left.layoutContext === right.layoutContext ? 'layout' : 'layout-incomparable');
        }
      } else if (right.kind !== 'surface') {
        changes.push(({ interaction: 'action', transition: 'path', annotation: 'annotation', state: 'condition' })[right.kind]);
        if (left.kind === 'annotation' && right.kind === 'annotation' &&
          JSON.stringify([...left.testIds].sort()) !== JSON.stringify([...right.testIds].sort())) changes.push('test-links');
      }
      if (!changes.length) changes.push('definition');
    }
    return [{ key, changes, before: left, after: right }];
  });
}

// Git history queries only inspect explicitly versioned snapshots.
const mapDirectory = '.fliwright/app-map';
export class AppMapGit {
  private readonly projectPrefix: string;
  private readonly prefix: string;
  private readonly blobs = new Map<string, string>();

  constructor(private readonly workspace: DiscoveryWorkspace, private readonly signal?: AbortSignal) {
    const project = relative(workspace.worktreeRoot, workspace.projectRoot).split(sep).join('/');
    this.projectPrefix = project ? `${project}/` : '';
    this.prefix = `${this.projectPrefix}${mapDirectory}/`;
  }

  private async git(args: string[], allowMissing = false) {
    try {
      const result = await execute('git', ['--literal-pathspecs', ...args], { cwd: this.workspace.worktreeRoot, signal: this.signal,
        env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', LC_ALL: 'C' }, maxBuffer: 16 * 1024 * 1024 });
      return result.stdout;
    } catch (error) {
      if (allowMissing && (error as { code?: number }).code === 1) return '';
      throw error;
    }
  }

  async assertMerged() {
    if (this.workspace.version.kind === 'git' && await this.git(['ls-files', '-u', '--', this.prefix])) {
      throw new Error(`Unresolved Git merge in ${mapDirectory}`);
    }
  }

  private async tree(commit: string) {
    const listing = await this.git(['ls-tree', '-rz', commit, '--', this.prefix]);
    const files: Record<string, string> = {};
    for (const item of listing.split('\0').filter(Boolean)) {
      const path = item.slice(item.indexOf('\t') + 1 + this.prefix.length);
      if (!path.endsWith('.json')) continue;
      const [mode, type, hash] = item.split(' ');
      if (!mode.startsWith('100') || type !== 'blob') throw new Error(`Invalid Git map file: ${path}`);
      const object = hash.split('\t')[0];
      const content = this.blobs.get(object) ?? await this.git(['cat-file', 'blob', object]);
      this.blobs.set(object, content);
      files[path] = content;
    }
    return decodeMap(files);
  }

  private async fileChanges(before: AppMap, after: AppMap, from: string, to?: string) {
    const visible = new Set(['manifest.json', ...[before, after].flatMap(map => blackboxMap(map).entities.map(appMapEntityFile))]);
    const raw = to ? await this.git(['diff', '--no-ext-diff', '--name-status', '-z', '-M', from, to, '--', this.prefix]) :
      await this.git(['status', '--porcelain=v1', '-z', '--renames', '-uall', '--', this.prefix]);
    const fields = raw.split('\0');
    const files = [];
    for (let index = 0; index < fields.length - 1;) {
      const item = fields[index++];
      const status = to ? item : item.slice(0, 2);
      const path = (to ? fields[index++] : item.slice(3)).slice(this.prefix.length);
      const other = /[RC]/.test(status) ? fields[index++].slice(this.prefix.length) : undefined;
      const name = to && other ? other : path;
      const original = to && other ? path : other;
      if (visible.has(name) || (original && visible.has(original))) {
        files.push({ status, path: name, ...(original && { original }) });
      }
    }
    return files;
  }

  private async endpoints(comparison?: AppMapComparison) {
    const { version } = this.workspace;
    if (version.kind === 'local') return { status: 'unavailable', reason: 'no-git' } as const;
    if (!version.commit && !comparison) return { status: 'unavailable', reason: 'unborn-head' } as const;
    let from = version.commit!;
    let to: string | undefined;
    let base: string | undefined;
    if (comparison) {
      const resolve = async (ref: string) => (await this.git(['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`], true)).trim();
      const branch = 'base' in comparison;
      from = await resolve(branch ? comparison.base : comparison.from);
      to = await resolve(branch ? comparison.head : comparison.to);
      const shallow = (await this.git(['rev-parse', '--is-shallow-repository'])).trim() === 'true';
      if (!from || !to) return { status: 'unavailable', reason: shallow ? 'shallow-history' : 'unknown-revision' } as const;
      if (branch) {
        base = from;
        from = (await this.git(['merge-base', base, to], true)).trim();
        if (!from) return { status: 'unavailable', reason: shallow ? 'shallow-history' : 'no-common-ancestor' } as const;
      }
    }
    return { status: 'available', from, to, base } as const;
  }

  async sourceDiff(base: string) {
    if (this.workspace.mode !== 'whitebox' || this.workspace.trustProject !== true) throw new Error('Whitebox access required.');
    const endpoints = await this.endpoints({ base, head: 'HEAD' });
    if (endpoints.status !== 'available') return endpoints;
    const { from, to } = endpoints;
    const snapshots: Record<string, string>[] = [];
    const cache = new Map<string, string>();
    for (const commit of [from, to!]) {
      const files: Record<string, string> = {};
      const pubspec = await this.git(['ls-tree', '-z', commit, '--', `${this.projectPrefix}pubspec.yaml`]);
      const manifest = pubspec.startsWith('100') ? await this.git(['cat-file', 'blob', pubspec.split('\t')[0].split(' ')[2]]) : undefined;
      const roots = await sourceRoots(this.workspace, manifest, async directory => {
        const tree = `${commit}:${this.projectPrefix}${directory}`.replace(/\/$/, '');
        const listing = await this.git(['ls-tree', '-dz', '--name-only', tree]);
        return listing.split('\0').filter(Boolean);
      }, this.signal);
      const listing = await this.git(['ls-tree', '-rz', commit, '--', ...roots.map(root => `${this.projectPrefix}${root}/`)]);
      const blobs = listing.split('\0').flatMap(entry => {
        if (!entry.startsWith('100') || !entry.endsWith('.dart')) return [];
        const [header, ...parts] = entry.split('\t');
        return [{ hash: header.split(' ')[2], path: parts.join('\t').slice(this.projectPrefix.length) }];
      });
      const missing = [...new Set(blobs.map(blob => blob.hash).filter(hash => !cache.has(hash)))];
      if (missing.length) {
        const batch = execute('git', ['cat-file', '--batch'], { cwd: this.workspace.worktreeRoot, signal: this.signal,
          env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0' }, encoding: 'buffer', maxBuffer: 128 * 1024 * 1024 });
        batch.child.stdin?.on('error', () => {}).end(`${missing.join('\n')}\n`);
        const { stdout } = await batch;
        let offset = 0;
        for (const hash of missing) {
          const end = stdout.indexOf(10, offset);
          const [object, type, size] = stdout.toString('ascii', offset, end).split(' ');
          if (object !== hash || type !== 'blob') throw new Error('Missing Git source blob.');
          offset = end + 1 + Number(size);
          cache.set(hash, stdout.toString('utf8', end + 1, offset));
          offset++;
        }
      }
      for (const blob of blobs) files[blob.path] = cache.get(blob.hash)!;
      snapshots.push(files);
    }
    const [before, after] = snapshots;
    const paths = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(path => before[path] !== after[path]).sort();
    return { ...endpoints, to: to!, paths, snapshots, project: await this.tree(to!) };
  }

  async diff(comparison?: AppMapComparison, working?: AppMap) {
    const endpoints = await this.endpoints(comparison);
    if (endpoints.status !== 'available') return endpoints;
    const { from, to, base } = endpoints;
    const before = await this.tree(from);
    const after = to ? await this.tree(to) : working ?? decodeMap(await readMapFiles(this.workspace.projectRoot, mapDirectory));
    const files = await this.fileChanges(before, after, from, to);
    return { status: 'available', from, to: to ?? 'worktree', ...(base && { base }), files,
      baselineRevision: appMapRevision(blackboxMap(before)), changes: semanticDiff(before, after) } as const;
  }

  async history(surface: string) {
    stableId(surface);
    const { version } = this.workspace;
    if (version.kind === 'local' || !version.commit) return { status: 'unavailable', reason: version.kind === 'local' ? 'no-git' : 'unborn-head' };
    const commits = (await this.git(['log', '--format=%H', version.commit, '--', this.prefix])).trim().split('\n').filter(Boolean);
    const relevant = (entity?: AppMapEntity) => entity && (entity.kind === 'surface' ? entity.id === surface :
      entity.surfaceId === surface || (entity.kind === 'transition' && entity.toSurfaceId === surface));
    const history = [];
    const shallow = (await this.git(['rev-parse', '--is-shallow-repository'])).trim() === 'true';
    for (const commit of commits) {
      const parent = (await this.git(['rev-parse', '--verify', '--quiet', `${commit}^`], true)).trim();
      const after = await this.tree(commit);
      if (!parent && shallow) {
        if (blackboxMap(after).entities.some(relevant)) history.push({ commit, reason: 'shallow-history' });
        continue;
      }
      const before = parent ? await this.tree(parent) : { schemaVersion: 1, entities: [] } as const;
      const changes = semanticDiff(before, after).filter(change => relevant(change.before) || relevant(change.after));
      if (changes.length) history.push({ commit, changes });
    }
    return { status: 'available', surface, head: version.commit, shallow, history };
  }
}
