import { AppMapGit } from './AppMapGit.js';
import { analyzeSources } from './SourceAnalysis.js';
import type { DiscoveryWorkspace } from './DiscoveryStore.js';

export async function sourceImpact(workspace: DiscoveryWorkspace, base: string, signal?: AbortSignal) {
  const comparison = await new AppMapGit(workspace, signal).sourceDiff(base);
  if (comparison.status === 'unavailable') return comparison;
  const { from, to, paths, snapshots, project } = comparison;
  const analyses = await analyzeSources(workspace, snapshots, signal);
  const versions = analyses.map(result => new Map(result.symbols.map(symbol => [`${symbol.path}#${symbol.name}`, symbol])));
  const [before, after] = versions;
  const changed = [...new Set([...before.keys(), ...after.keys()])].filter(key => before.get(key)?.body !== after.get(key)?.body ||
    JSON.stringify(before.get(key)?.surfaces) !== JSON.stringify(after.get(key)?.surfaces)).sort();
  const unknown = new Set(analyses.flatMap(result => result.incomplete));
  for (const path of paths) if (!changed.some(key => key.startsWith(`${path}#`))) unknown.add(path);
  const surfaces = project.entities.filter(entity => entity.kind === 'surface').filter(surface => !surface.retired);
  const impacts = new Map<string, { surfaceId: string; level: 'direct' | 'indirect'; via: string[] }>();
  const explained = new Set<string>();
  // Traverse both graphs so deleting a declaration or removing its last use
  // cannot erase its former dependents from the review suggestions.
  for (const graph of versions) {
    const names = new Map<string, number>();
    const users = new Map<string, string[]>();
    for (const [key, symbol] of graph) {
      names.set(symbol.name, (names.get(symbol.name) ?? 0) + 1);
      for (const name of symbol.references) {
        const list = users.get(name) ?? [];
        list.push(key);
        users.set(name, list);
      }
    }
    const queue = changed.filter(key => graph.has(key)).map(key => [key]);
    const seen = new Set<string>();
    for (const via of queue) {
      const key = via[via.length - 1];
      if (seen.has(key)) continue;
      seen.add(key);
      const symbol = graph.get(key)!;
      const anchors = new Set([...symbol.surfaces, ...symbol.routes]);
      const matches = surfaces.filter(surface => surface.id === symbol.name || surface.semanticKey === symbol.name ||
        anchors.has(surface.semanticKey ?? surface.id));
      if ((names.get(symbol.name) ?? 0) > 1) {
        unknown.add(key);
        continue;
      }
      if (matches.length) explained.add(via[0]);
      for (const surface of matches) {
        const current = impacts.get(surface.id);
        if (!current || current.via.length > via.length) {
          impacts.set(surface.id, { surfaceId: surface.id, level: via.length === 1 ? 'direct' : 'indirect', via });
        }
      }
      const dependents = users.get(symbol.name) ?? [];
      for (const user of dependents) if (!seen.has(user)) queue.push([...via, user]);
    }
  }
  for (const key of changed) if (!explained.has(key)) unknown.add(key);
  const affectedPaths = project.entities.flatMap(entity => entity.kind === 'transition' && !entity.retired &&
    (impacts.has(entity.surfaceId) || impacts.has(entity.toSurfaceId)) ? [{ id: entity.id, from: entity.surfaceId,
      to: entity.toSurfaceId, actionId: entity.actionId, level: 'indirect' }] : []);
  const affectedTests = project.entities.flatMap(entity => entity.kind === 'annotation' && !entity.retired && impacts.has(entity.surfaceId)
    ? entity.testIds.map(testId => ({ testId, surfaceId: entity.surfaceId, level: 'indirect' })) : []);
  return { status: 'available', mode: 'whitebox', from, to, base: comparison.base, files: paths, changed,
    surfaces: [...impacts.values()], paths: affectedPaths, tests: affectedTests, unknown: [...unknown].sort(),
    review: { surfaceIds: [...impacts.keys()].sort(), expand: unknown.size > 0, requiredTests: 'run-all', executed: false } } as const;
}
