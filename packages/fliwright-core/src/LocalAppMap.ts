import { mkdir, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { fileRevision, optionalStat, safePath } from './AppMapFiles.js';
import { readJson, writeJson, type DiscoveryStore, type DiscoveryWorkspace } from './DiscoveryStore.js';
import { createSourcePlan } from './SourcePlan.js';
import { digest } from './LivingAppMap.js';

const text = z.string().min(1);
const capture = z.object({ pixelWidth: z.number().positive().int(), pixelHeight: z.number().positive().int(),
  viewportWidth: z.number().positive().optional(), viewportHeight: z.number().positive().optional(),
  deviceName: z.string().optional(), platform: z.string().optional() });
const visit = z.object({ id: text, location: text, title: text, action: text, from: text.optional(), start: z.boolean().optional(),
  transition: z.enum(['navigate', 'reset', 'observe']).optional(), image: z.string().regex(/^[0-9a-f]{64}\.png$/).optional(),
  capture: capture.optional(), navigation: z.object({ index: z.number().int().nonnegative(), count: z.number().int().positive() }).optional() });
const notebook = z.object({ commit: text.optional(), ref: text.optional(), version: z.literal(1), revision: text, scenario: text, visits: z.array(visit),
  events: z.array(z.object({ type: text, at: z.number(), visit: text.optional() })).default([]) });
const sample = visit.pick({ id: true, title: true, image: true, capture: true, navigation: true }).extend({
  at: z.number(), scenario: text, directory: text.regex(/^[^/\\]+$/).refine(s => s !== '.' && s !== '..'), revision: text, commit: text.optional(), ref: text.optional() });
const page = z.object({ id: text, variants: z.array(sample.extend({ visits: z.number() })) });
const edge = z.object({ surfaceId: text, toSurfaceId: text, action: text, visits: z.number() });
const batch = z.object({ stamp: text, directory: sample.shape.directory, pages: z.array(page), edges: z.array(edge) });
const index = z.object({ version: z.literal(1), batches: z.array(batch) });
type Batch = z.infer<typeof batch>;
type Variant = z.infer<typeof page>['variants'][number];

// A notebook owns one contribution. Replace it on change so a replay, edit or
// retry cannot count a visit twice. Older notebooks predate capture events.
function contribution(directory: string, stamp: string, modified: number, input: unknown): Batch {
  const book = notebook.parse(input);
  const times = new Map(book.events.filter(e => e.type === 'node.captured').map(e => [e.visit, e.at]));
  const seen = new Map<string, string>();
  const pages = new Map<string, Variant>();
  const edges = new Map<string, z.infer<typeof edge>>();
  for (const v of book.visits) {
    if (seen.has(v.id)) throw Error('Duplicate visit');
    if (!v.start) {
      const from = v.from && seen.get(v.from);
      if (!from) throw Error('Missing visit');
      if (v.transition === 'navigate' || (!v.transition && from !== v.location)) {
        const key = JSON.stringify([from, v.location, v.action]);
        const item = edges.get(key) ?? { surfaceId: from, toSurfaceId: v.location, action: v.action, visits: 0 };
        item.visits++;
        edges.set(key, item);
      }
    }
    seen.set(v.id, v.location);
    const previous = pages.get(v.location);
    pages.set(v.location, { id: v.id, title: v.title, image: v.image, capture: v.capture, navigation: v.navigation,
      at: times.get(v.id) ?? modified, directory, commit: book.commit, ref: book.ref, scenario: book.scenario, revision: book.revision, visits: (previous?.visits ?? 0) + 1 });
  }
  return { directory, stamp, pages: [...pages].map(([id, value]) => ({ id, variants: [value] })), edges: [...edges.values()] };
}

function merge(batches: Batch[], ref?: string, commit?: string) {
  const routes = new Map<string, Map<string, Variant>>();
  const edges = new Map<string, z.infer<typeof edge>>();
  const priority = (v: Variant) => commit && v.commit === commit ? 2 : ref && v.ref === ref ? 1 : 0;
  for (const source of batches) {
    for (const { id, variants } of source.pages) {
      const scenes = routes.get(id) ?? new Map<string, Variant>();
      for (const value of variants) {
        const prior = scenes.get(value.scenario);
        const latest = prior && (priority(prior) > priority(value) || (priority(prior) === priority(value) && prior.at > value.at)) ? prior : value;
        scenes.set(value.scenario, { ...latest, visits: value.visits + (prior?.visits ?? 0) });
      }
      routes.set(id, scenes);
    }
    for (const item of source.edges) {
      const id = 'navigation-' + digest([item.surfaceId, item.toSurfaceId, item.action]);
      edges.set(id, { ...item, visits: (edges.get(id)?.visits ?? 0) + item.visits });
    }
  }
  const tabs = new Map<number, string>();
  const observations = [...routes].flatMap(([id, scenes]) => [...scenes.values()].map(value => ({ id, value })));
  for (const { id, value } of observations.sort((a, b) => a.value.at - b.value.at)) {
    if (value.navigation && !tabs.has(value.navigation.index)) tabs.set(value.navigation.index, id);
  }
  const surfaces = [...routes.keys()].sort().map(id => {
    const variants = [...routes.get(id)!.values()].sort((a, b) => priority(b) - priority(a) || b.at - a.at);
    const latest = variants[0];
    return { kind: 'surface' as const, id, name: latest.title, lifecycle: 'observed', verified: false,
      navigation: latest.navigation && (tabs.get(latest.navigation.index) === id ? { role: 'tab', index: latest.navigation.index }
        : { role: 'child', index: latest.navigation.index, parent: tabs.get(latest.navigation.index) }), visits: variants.reduce((total, v) => total + v.visits, 0), variants };
  });
  const transitions = [...edges].map(([id, item]) => ({ kind: 'transition' as const, id, ...item }));
  return { surfaces, transitions };
}

// Call under the same cross-process lease as review and discovery writes.
export async function localAppMap(store: DiscoveryStore) {
  const root = await safePath(store.runtimeRoot, 'exploration', true);
  const file = await safePath(store.runtimeRoot, 'app-map/index.json');
  const stored = await readJson(file);
  const batches = new Map((stored ? index.parse(stored).batches : []).map(item => [item.directory, item]));
  const entries = await readdir(root, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return [];
  });
  const skipped: string[] = [];
  let changed = false;
  for (const entry of entries) {
    store.signal?.throwIfAborted();
    if (!entry.isDirectory()) continue;
    const directory = entry.name;
    try {
      const path = await safePath(root, `${directory}/map.json`);
      const stat = await optionalStat(path);
      if (!stat) continue;
      const stamp = `${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
      if (batches.get(directory)?.stamp === stamp) continue;
      const next = contribution(directory, stamp, stat.mtimeMs, JSON.parse(await readFile(path, 'utf8')));
      batches.set(directory, batch.parse(next));
      changed = true;
    } catch {
      // Keep the last complete contribution if a writer or restore was interrupted.
      skipped.push(directory);
    }
  }
  const sources = [...batches.values()].sort((a, b) => a.directory.localeCompare(b.directory));
  const version = store.context.version;
  const graph = version.kind === 'git' ? merge(sources, version.ref ?? undefined, version.commit ?? undefined) : merge(sources);
  const revision = digest(JSON.parse(JSON.stringify(graph)));
  if (changed) {
    await mkdir(join(store.runtimeRoot, 'app-map'), { recursive: true, mode: 0o700 });
    await writeJson(file, { version: 1, batches: sources, ...merge(sources) });
  }
  return { ...graph, revision, skipped, root };
}

export type RouteInventory = { revision: string; pages: { location: string; title: string; visual: string; navigation: string }[] };

export async function routeInventory(workspace: DiscoveryWorkspace, signal?: AbortSignal, cached?: RouteInventory) {
  if (workspace.mode !== 'whitebox') return;
  if (cached) return cached;
  try {
    return await createSourcePlan(workspace, [], { diagnostics: false }, signal);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('No Dart sources found')) return;
    throw error;
  }
}

// Hash bytes as well as paths. A checkout can change the body of an existing test.
export async function testFingerprint(root: string) {
  const files: Record<string, string> = {};
  async function scan(folder: string) {
    const path = await safePath(root, folder, true);
    if (!(await optionalStat(path))) return;
    for (const entry of await readdir(path, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.isSymbolicLink()) continue;
      const key = `${folder}/${entry.name}`;
      if (entry.isDirectory()) await scan(key);
      else if (entry.isFile() && /\.(?:[cm]?[tj]sx?|json)$/.test(key)) files[key] = await readFile(join(path, entry.name), 'utf8');
    }
  }
  for (const name of ['tests', 'flows', 'scenarios', 'mocks', 'support']) await scan(`.fliwright/${name}`);
  return fileRevision(files);
}

export async function versionedGraph(store: DiscoveryStore, local: Awaited<ReturnType<typeof localAppMap>>, source?: RouteInventory) {
  const testRevision = await testFingerprint(store.workspace.projectRoot);
  const routes = new Map(source?.pages.map(p => [p.location, p]));
  const known = new Set(local.surfaces.map(p => p.id));
  const version = store.context.version;
  const surfaces = local.surfaces.map(page => {
    const variant = page.variants[0];
    const route = routes.get(page.id);
    const absent = source?.revision && !route && page.id.startsWith('/');
    const other = variant.commit && version.kind === 'git' && variant.commit !== version.commit;
    return { ...page, lifecycle: absent ? 'missing' : other || (route && variant.revision !== source?.revision) ? 'stale' : 'observed' };
  });
  const candidates = [...routes.values()].filter(route => !known.has(route.location)).map(route => ({
    kind: 'surface' as const, id: route.location, name: route.title, lifecycle: 'discovered', verified: false,
  }));
  return { surfaces, candidates, testRevision, sourceRevision: source?.revision,
    localRevision: digest([local.revision, source?.revision ?? null, version]), skippedNotebooks: local.skipped };
}
