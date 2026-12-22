import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { fileRevision, optionalStat, optionalText, safePath } from './AppMapFiles.js';
import type { InteractionDiscovery } from './DiscoverInteractions.js';
import { withDiscoveryStore, type DiscoveryWorkspace } from './DiscoveryStore.js';
import { digest } from './LivingAppMap.js';

const execute = promisify(execFile);
const site = z.object({ path: z.string(), symbol: z.string(), line: z.number(), column: z.number() });
const effect = z.object({ kind: z.enum(['navigation', 'menu', 'dialog', 'state-change', 'unknown']),
  interaction: z.enum(['branch-switch', 'back', 'page-switch', 'state-update', 'notifier-call', 'haptic']).optional(),
  directNavigation: z.literal(true).optional(),
  conditions: z.array(z.string()), destinationHint: z.string().optional(), destinationName: z.string().optional(), callback: site.optional(), reference: z.string().optional() });
const declaration = site.extend({ widget: z.string(), parameter: z.string(), arguments: z.array(z.string()), key: z.string().optional(),
  action: z.enum(['tap', 'double-tap', 'long-press', 'toggle', 'write', 'adjust', 'drag']), conditions: z.array(z.string()),
  bindings: z.array(site.extend({ widget: z.string() })), branches: z.array(effect) });
const route = site.extend({ location: z.string(), name: z.string().optional(), conditions: z.array(z.string()),
  kind: z.enum(['page', 'redirect']), router: z.string() });
const analysis = z.object({ candidates: z.array(declaration), incomplete: z.array(z.string()),
  routes: z.array(route), unresolvedRoutes: z.array(site),
  symbols: z.array(z.object({ name: z.string(), path: z.string(), body: z.string(), routes: z.array(z.string()), references: z.array(z.string()), surfaces: z.array(z.string()) })) });

export class SourceAnalysisError extends Error {
  constructor() { super('Dart source analysis unavailable. Check the Dart SDK (3.9+) and the analyzer 10.1.0 package cache.'); }
}

// Compile only the bundled parser. Pub runs in a private directory with the tool's
// own manifest, never with the project's dependencies or build hooks.
async function parser(workspace: DiscoveryWorkspace, signal?: AbortSignal) {
  const tool = await readFile(new URL('../tool/source_index.dart', import.meta.url));
  const routes = await readFile(new URL('../tool/source_routes.dart', import.meta.url));
  const manifest = await readFile(new URL('../pubspec.yaml', import.meta.url));
  const lock = await readFile(new URL('../pubspec.lock', import.meta.url));
  const root = await withDiscoveryStore(workspace, signal, store => safePath(store.partition, 'analyzer', true));
  await mkdir(root, { recursive: true, mode: 0o700 });
  const options = { cwd: root, signal };
  const version = await execute('dart', ['--version'], options);
  const kernel = await safePath(root, `${digest([version.stdout, version.stderr, tool.toString(), routes.toString(), manifest.toString(), lock.toString()])}.dill`);
  if (await optionalStat(kernel)) return { root, kernel };
  const cwd = await mkdtemp(join(root, 'compile-'));
  try {
    await writeFile(join(cwd, 'pubspec.yaml'), manifest);
    await writeFile(join(cwd, 'pubspec.lock'), lock);
    await writeFile(join(cwd, 'source_index.dart'), tool);
    await writeFile(join(cwd, 'source_routes.dart'), routes);
    await execute('dart', ['pub', 'get', '--offline'], { cwd, signal });
    await execute('dart', ['compile', 'kernel', 'source_index.dart', '-o', 'index.dill'], { cwd, signal });
    await rename(join(cwd, 'index.dill'), kernel);
  } finally { await rm(cwd, { recursive: true, force: true }); }
  return { root, kernel };
}

async function runParser<T>(workspace: DiscoveryWorkspace, input: string | Record<string, string>[], schema: z.ZodType<T>, signal?: AbortSignal) {
  if (workspace.mode !== 'whitebox' || workspace.trustProject !== true) throw new Error('Whitebox access required.');
  try {
    const { root, kernel } = await parser(workspace, signal);
    const process = execute('dart', [kernel], { cwd: root, signal, maxBuffer: 128 * 1024 * 1024 });
    process.child.stdin?.on('error', () => { /* execFile reports child failures. */ }).end(JSON.stringify(input));
    const { stdout } = await process;
    return schema.parse(JSON.parse(stdout));
  } catch {
    signal?.throwIfAborted();
    throw new SourceAnalysisError();
  }
}

export function analyzeSources(workspace: DiscoveryWorkspace, snapshots: Record<string, string>[], signal?: AbortSignal) {
  return runParser(workspace, snapshots, z.array(analysis).length(snapshots.length), signal);
}

// Use the same declared members for working files and historical Git trees.
export async function sourceRoots(workspace: DiscoveryWorkspace, manifest: string | undefined,
  children: (directory: string) => Promise<string[]>, signal?: AbortSignal) {
  const roots = new Set(['lib']);
  if (!manifest) return [...roots];
  const members = await runParser(workspace, manifest, z.array(z.string()), signal);
  for (const member of members) {
    let directories = [''];
    for (const part of member.replace(/^\.\//, '').replace(/\/$/, '').split('/')) {
      if (!part || part === '.' || part === '..' || /[\\:\0]/.test(part) || (part !== '*' && /[*?[\]{}]/.test(part))) {
        throw new Error(`Invalid or unsupported Dart workspace member: ${member}`);
      }
      const next: string[] = [];
      for (const directory of directories) {
        signal?.throwIfAborted();
        const names = part === '*' ? await children(directory) : [part];
        for (const name of names) next.push(directory ? `${directory}/${name}` : name);
      }
      directories = next;
    }
    for (const directory of directories) roots.add(`${directory}/lib`);
  }
  return [...roots].sort();
}

async function sourceFiles(workspace: DiscoveryWorkspace, signal?: AbortSignal) {
  const root = workspace.projectRoot;
  const manifest = await optionalText(await safePath(root, 'pubspec.yaml'));
  const roots = await sourceRoots(workspace, manifest, async directory => {
    const path = directory ? await safePath(root, directory, true) : root;
    if (!await optionalStat(path)) return [];
    return (await readdir(path, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name);
  }, signal);
  const files: Record<string, string> = {};
  async function scan(directory: string) {
    const path = await safePath(root, directory, true);
    if (!await optionalStat(path)) return;
    for (const entry of await readdir(path, { withFileTypes: true })) {
      signal?.throwIfAborted();
      const file = `${directory}/${entry.name}`;
      if (entry.isDirectory()) await scan(file);
      else if (entry.isFile() && entry.name.endsWith('.dart')) files[file] = await readFile(await safePath(root, file), { encoding: 'utf8', signal });
    }
  }
  const scanned: string[] = [];
  for (const directory of roots) {
    if (!await optionalStat(await safePath(root, directory, true))) continue;
    scanned.push(directory);
    await scan(directory);
  }
  return { files, roots: scanned };
}

export async function currentSourceRevision(workspace: DiscoveryWorkspace, signal?: AbortSignal) {
  if (workspace.mode !== 'whitebox' || workspace.trustProject !== true) throw new Error('Whitebox access required.');
  return fileRevision((await sourceFiles(workspace, signal)).files);
}

export async function indexDiscoverySource(workspace: DiscoveryWorkspace, buildId?: string, signal?: AbortSignal) {
  if (workspace.mode !== 'whitebox' || workspace.trustProject !== true) throw new Error('Whitebox access required.');
  const { files, roots } = await sourceFiles(workspace, signal);
  const fileCount = Object.keys(files).length;
  if (!fileCount) throw new Error('No Dart sources found in lib/ or declared workspace members. Check the project root and pubspec.yaml.');
  const revision = fileRevision(files);
  const [{ symbols, incomplete, candidates, routes, unresolvedRoutes }] = await analyzeSources(workspace, [files], signal);
  // Only send layout hints and hashes to the map. Keep Dart bodies inside the indexer.
  const layouts = symbols.flatMap(symbol => {
    const locations = symbol.surfaces.filter(location => location.startsWith('/'));
    if (!locations.length && /(?:Page|Screen)$/.test(symbol.name) && /\bbuild\s*\(/.test(symbol.body)) {
      locations.push(`widget:${symbol.name}`);
    }
    const widgets = [...new Set([...symbol.body.matchAll(/\b(AppBar|TabBar|ListView|GridView|NavigationBar|BottomNavigationBar|TextField|ElevatedButton|TextButton|FilledButton)\b/g)].map(match => match[1]))];
    return locations.map(location => ({ location, title: symbol.name, widgets, visual: digest(symbol.body) }));
  });
  const occurrences = new Map<string, number>();
  function unique(prefix: string, identity: unknown) {
    const hash = digest(identity);
    const ordinal = occurrences.get(hash) ?? 0;
    occurrences.set(hash, ordinal + 1);
    return `${prefix}-${hash.slice(0, 24)}-${ordinal}`;
  }
  const version = buildId === revision && !incomplete.length ? 'matched' as const : 'uncertain' as const;
  // Flutter may expose a GoRoute name in ModalRoute.settings instead of the
  // path. Only use an alias when both ends are unique in this snapshot.
  const aliases = new Map<string, string>();
  for (const { location, name, kind } of routes) {
    if (!name || kind !== 'page' || name.startsWith('/')) continue;
    if (routes.filter(item => item.location === location || item.name === name).length === 1) aliases.set(location, name);
  }
  // The same binding may be seen both at its call site and through a wrapper.
  const surfacesBySymbol = new Map(symbols.map(symbol => [`${symbol.path}#${symbol.name}`, symbol.surfaces]));
  const bindings = new Map<string, z.infer<typeof declaration>>();
  for (const item of candidates) {
    const key = JSON.stringify([item.path, item.line, item.column, item.parameter, item.action]);
    const previous = bindings.get(key);
    if (!previous || item.bindings.length > previous.bindings.length) bindings.set(key, item);
  }
  return { mode: workspace.mode, revision, version, roots, fileCount, layouts, incomplete, routes, unresolvedRoutes, candidates: [...bindings.values()].map(item => {
    const id = unique('source', [item.path, item.symbol, item.widget, item.parameter, item.key, item.action, item.conditions]);
    const locations = surfacesBySymbol.get(`${item.path}#${item.symbol}`) ?? [];
    const surfaces = locations.flatMap(location => aliases.has(location) ? [location, aliases.get(location)!] : [location]);
    return { ...item, id, surfaces, branches: item.branches.map(branch => ({ ...branch,
      destinationName: branch.destinationHint ? aliases.get(branch.destinationHint) : undefined,
      id: unique('branch', [id, branch.conditions, branch.kind, branch.destinationHint]), outcome: 'unverified' as const })) };
  }) };
}

export type SourceIndex = Awaited<ReturnType<typeof indexDiscoverySource>>;
export type SourceCandidate = SourceIndex['candidates'][number];

export interface SourceAssociation {
  candidateId: string;
  targetId?: string;
  actionId?: string;
  status: 'matched' | 'needs-review' | 'scenario-required';
  basis: 'key' | 'key-template' | 'widget' | 'source-only';
  branches: Array<SourceCandidate['branches'][number] & { instanceId?: string }>;
}

function keyMatches(key: string, scope: string[]) {
  if (!key.includes('*')) return scope.includes(key);
  const [prefix, suffix, ...rest] = key.split('*');
  return !rest.length && scope.some(value => value.startsWith(prefix) && value.endsWith(suffix) && value.length > prefix.length + suffix.length);
}

export function associateSource(observation: InteractionDiscovery, source: SourceIndex): InteractionDiscovery {
  const associations: SourceAssociation[] = [];
  const targets = observation.views.flatMap(view => view.targets);
  const byAction = new Map<string, SourceAssociation[]>();
  // A widget type alone cannot compete with the key of an observed instance.
  const keyed = source.candidates.filter(candidate => candidate.key);
  const unkeyed = source.candidates.filter(candidate => !candidate.key);
  for (const candidate of [...keyed, ...unkeyed]) {
    const start = associations.length;
    for (const target of targets) {
      const action = target.actions.find(action => action.kind === candidate.action);
      if (!action || (candidate.surfaces.length && !candidate.surfaces.includes(target.surface))) continue;
      const key = candidate.key;
      if (!key && byAction.get(action.id)?.some(item => item.basis !== 'widget')) continue;
      const widgetMatches = candidate.bindings.some(binding => binding.widget === target.widgetType);
      if (key ? !keyMatches(key, target.identity) : !widgetMatches) continue;
      const identified = key && (widgetMatches || keyMatches(key, [target.identity[target.identity.length - 1]]));
      const association: SourceAssociation = { candidateId: candidate.id, actionId: action.id, targetId: target.id,
        status: identified && target.identityStatus === 'stable' ? 'matched' : 'needs-review',
        basis: !key ? 'widget' : key.includes('*') ? 'key-template' : 'key',
        branches: candidate.branches.map(branch => ({ ...branch, instanceId: `branch-${digest([branch.id, action.id]).slice(0, 24)}` })) };
      associations.push(association);
      const group = byAction.get(action.id) ?? [];
      group.push(association);
      byAction.set(action.id, group);
    }
    if (associations.length === start) associations.push({ candidateId: candidate.id, status: 'scenario-required', basis: 'source-only', branches: candidate.branches });
  }
  for (const group of byAction.values()) if (group.length > 1) for (const item of group) item.status = 'needs-review';
  return { ...observation, mode: 'whitebox', source, associations };
}
