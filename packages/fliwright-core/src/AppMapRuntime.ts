import { localAppMap, routeInventory, versionedGraph, type RouteInventory } from './LocalAppMap.js';
import { mkdir, open, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileRevision, optionalStat, safePath } from './AppMapFiles.js';
import { loadCoverageRuns, appMapCoverage, type CoverageEvidence, type CoverageQuery } from './AppMapCoverage.js';
import { AppMapGit, type AppMapComparison } from './AppMapGit.js';
import { reviewAppMap, type MapReviewRequest } from './AppMapReview.js';
import { observedPath, parseTrace, recordTrace, type TraceEdge } from './AppMapTrace.js';
import type { InteractionDiscovery } from './DiscoverInteractions.js';
import { visibleProject, type DiscoveryAccess, loadDiscoveryStore, observationId, readDiscoveryWorkspace, readJson, recordProposals, withDiscoveryStore, writeJson,
  type DiscoveryStore } from './DiscoveryStore.js';
import { appMapContextKey, appMapEntityKey, appMapEntityRevision, digest } from './LivingAppMap.js';

export type AppMapRequest = MapReviewRequest
  | { command: 'rebuild'; trace?: string }
  | { command: 'summary' | 'surfaces' | 'changes' }
  | { command: 'snapshot'; inventory?: RouteInventory }
  | ({ command: 'coverage' | 'status' } & CoverageQuery)
  | { command: 'evidence'; evidenceId: string }
  | { command: 'path'; from: string; to: string; buildId?: string; scenarioId?: string }
  | { command: 'diff'; comparison?: AppMapComparison }
  | { command: 'history'; surface: string };

async function mapCapture(path: string, viewport?: { width: number; height: number }) {
  const file = await open(path, 'r');
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(24), 0, 24, 0);
    if (bytesRead !== 24 || buffer.toString('hex', 0, 8) !== '89504e470d0a1a0a' || buffer.toString('ascii', 12, 16) !== 'IHDR') return;
    const pixelWidth = buffer.readUInt32BE(16), pixelHeight = buffer.readUInt32BE(20);
    if (pixelWidth && pixelHeight && pixelWidth * pixelHeight <= 100_000_000) {
      return { pixelWidth, pixelHeight, viewportWidth: viewport?.width, viewportHeight: viewport?.height };
    }
  } finally { await file.close(); }
}

export async function readProjection(store: DiscoveryStore, request: AppMapRequest) {
  const { partition, context, signal } = store;
  const { project, overlay, stored, overlayPath, files } = await loadDiscoveryStore(store);
  const visible = visibleProject(project, context.mode);
  const importing = request.command === 'rebuild' && request.trace ? parseTrace(JSON.parse(await readFile(request.trace, 'utf8')), context.mode) : undefined;
  const names = await readdir(partition).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return [];
  });
  const evidence = new Set(names.filter(name => /^(trace|observation)-[a-f0-9]{64}\.json$/.test(name)).map(name => name.slice(0, -5)));
  if (importing) evidence.add(importing.evidenceId);
  const coverage: CoverageEvidence = { observations: new Map(), traces: [], tests: [] };
  const reporting = request.command === 'coverage' || request.command === 'status' || request.command === 'evidence';
  const edges: TraceEdge[] = [];
  const branchEvidence = [];
  const thumbnails = new Map<string, { path: string; modified: number; capture?: Awaited<ReturnType<typeof mapCapture>> }>();
  const observed = new Map<string, Set<string>>();
  function seen(surface: string, buildId?: string) {
    const builds = observed.get(surface) ?? new Set<string>();
    if (buildId) builds.add(buildId);
    observed.set(surface, builds);
  }
  let missingScreenshots = 0;
  let unknownAttempts = 0;
  for (const evidenceId of [...evidence].sort()) {
    signal?.throwIfAborted();
    const path = await safePath(partition, `${evidenceId}.json`);
    if (evidenceId.startsWith('trace-')) {
      const trace = importing?.evidenceId === evidenceId ? importing : parseTrace(await readJson(path), context.mode);
      if (trace.evidenceId !== evidenceId) throw new Error(`Trace changed: ${evidenceId}`);
      if (reporting) coverage.traces.push(trace);
      for (const frame of trace.data.observations) seen(frame.surfaceId, frame.context.buildId);
      if (request.command === 'rebuild' && overlay.beginObservation(evidenceId)) recordTrace(overlay, context, visible, trace);
      edges.push(...trace.edges);
      if (context.mode === 'whitebox' && trace.data.catalog.candidates?.length) {
        for (const edge of trace.edges) {
          const attempt = trace.data.trace.attempts.find(item => item.id === edge.attemptId);
          branchEvidence.push({ sourceRevision: trace.data.catalog.sourceRevision, ...edge,
            candidates: trace.data.catalog.candidates.filter(candidate => candidate.actionId === edge.actionId),
            matchedBranchId: attempt?.matchedBranchId });
        }
      }
      missingScreenshots += trace.missingScreenshots;
      unknownAttempts += trace.unknownAttempts;
    } else {
      const observation = await readJson(path) as InteractionDiscovery & {
        screenshot?: { path: string; viewId: string; frameId: string };
      };
      if (observation.mode !== context.mode || (context.mode === 'blackbox' && (observation.source || observation.associations)) || evidenceId !== observationId(observation)) {
        throw new Error(`Invalid observation: ${evidenceId}`);
      }
      if (reporting) coverage.observations.set(evidenceId, observation);
      for (const view of observation.views) {
        for (const target of view.targets) if (target.identityStatus === 'stable') seen(target.surfaceId, observation.context?.buildId);
      }
      if (request.command === 'rebuild' && overlay.beginObservation(evidenceId)) {
        recordProposals(overlay, context, visible, observation, evidenceId, overlay.snapshot().entries);
      }
      const png = await safePath(partition, `${evidenceId}.png`);
      const file = await optionalStat(png);
      if (!file?.isFile()) missingScreenshots++;
      else if (request.command === 'snapshot') {
        const { views, screenshot } = observation;
        if (views.length !== 1 || screenshot?.path !== evidenceId + '.png' ||
          screenshot.frameId !== observation.frameId || screenshot.viewId !== views[0].viewId) continue;
        // Prefer the newest capture with an unambiguous page. Sorted evidence IDs break mtime ties.
        const ids = new Set(views[0].targets.filter(target => target.identityStatus === 'stable').map(target => target.surfaceId));
        const [id] = ids;
        if (ids.size === 1 && file.mtimeMs > (thumbnails.get(id)?.modified ?? -Infinity)) {
          thumbnails.set(id, { path: png, modified: file.mtimeMs, capture: await mapCapture(png, views[0].viewport).catch(() => undefined) });
        }
      }
    }
  }
  const view = overlay.view(context, visible);
  const snapshot = overlay.snapshot();
  if (request.command === 'rebuild') {
    signal?.throwIfAborted();
    if (importing || snapshot.entries.length) {
      await mkdir(partition, { recursive: true, mode: 0o700 });
      if (importing) await writeJson(join(partition, `${importing.evidenceId}.json`), importing.data);
      if (digest(snapshot) !== digest(stored ?? null)) await writeJson(overlayPath, snapshot);
    }
  }
  const evidenceIds = [...(snapshot.observationIds ?? []), ...snapshot.entries.flatMap(entry => entry.change.evidenceIds)];
  const missingEvidence = [...new Set(evidenceIds.filter(id => !evidence.has(id)))].sort();
  const { map, pending, overlayRevision, projectRevision } = view;
  const revisions = { version: context.version, projectRevision, workingRevision: fileRevision(files), overlayRevision };
  return { map, pending, edges, revisions, project, snapshot, evidence, observed, missingEvidence, missingScreenshots, unknownAttempts, branchEvidence, coverage, thumbnails };
}

async function projection(store: DiscoveryStore, request: AppMapRequest) {
  const { map, pending, edges, revisions, project, snapshot, evidence, observed, missingEvidence, missingScreenshots, unknownAttempts, branchEvidence, coverage, thumbnails } =
    await readProjection(store, request);
  const current = new Map(map.entities.map(entity => [appMapEntityKey(entity), entity]));
  const surfaces = map.entities.filter(entity => entity.kind === 'surface').map(surface => ({ ...surface,
    lifecycle: surface.retired ? 'retired' : observed.has(surface.id) ? 'observed' : 'stale',
    observedBuilds: [...(observed.get(surface.id) ?? [])].sort(), verified: false,
  })).sort((left, right) => left.id < right.id ? -1 : 1);
  const local = ['summary', 'surfaces', 'snapshot', 'status', 'rebuild'].includes(request.command) ? await localAppMap(store) : undefined;
  const ids = new Set(surfaces.map(page => page.id));
  const observedPages = local?.surfaces.filter(page => !ids.has(page.id)) ?? [];
  const summary = { ...revisions, ...(store.context.mode === 'whitebox' && { branchEvidence }), surfaces: surfaces.length + observedPages.length, states: map.entities.filter(entity => entity.kind === 'state').length,
    interactions: map.entities.filter(entity => entity.kind === 'interaction').length,
    transitions: map.entities.filter(entity => entity.kind === 'transition').length + (local?.transitions.length ?? 0),
    pendingCount: pending.length, discardedCount: snapshot.entries.filter(entry => entry.status === 'discarded').length,
    evidenceCount: evidence.size, missingEvidence, missingScreenshots, unknownAttempts };
  switch (request.command) {
    case 'evidence': {
      const { evidenceId } = request;
      const data = coverage.observations.get(evidenceId) ?? coverage.traces.find(trace => trace.evidenceId === evidenceId)?.data;
      if (!data) throw new Error('Evidence unavailable in this context.');
      return { evidenceId, data };
    }
    case 'coverage': case 'status': {
      await loadCoverageRuns(store.partition, coverage);
      const groups = appMapCoverage(store.context, visibleProject(project, store.context.mode), pending, coverage, request);
      if (request.command === 'coverage') return { ...revisions, groups, missingEvidence };
      return { ...summary, groups: groups.map(({ buildId, scenarios, basis, review, locallyVerified }) =>
        ({ buildId, scenarios, basis, review, locallyVerified })), git: await new AppMapGit(store.workspace, store.signal).diff(undefined, project) };
    }
    case 'snapshot': {
      const source = request.inventory;
      const { surfaces: pages, candidates, ...metadata } = await versionedGraph(store, local!, source);
      const recorded = await Promise.all(pages.filter(page => !ids.has(page.id)).map(async page => {
        for (const variant of page.variants) {
          if (!variant.image) continue;
          const path = await safePath(local!.root, `${variant.directory}/${variant.image}`).catch(() => undefined);
          if (!path || !(await optionalStat(path))) continue;
          const capture = variant.capture ?? await mapCapture(path).catch(() => undefined);
          return { ...page, thumbnailRef: path, capture };
        }
        return page;
      }));
      return { ...revisions, ...metadata, reviewDirectory: join(store.reviewRoot, 'app-map/reviewed'), contextKey: appMapContextKey(store.context), mode: store.context.mode, pending, missingEvidence,
        surfaces: [...surfaces.map(surface => ({ ...surface, thumbnailRef: thumbnails.get(surface.id)?.path, capture: thumbnails.get(surface.id)?.capture })),
          ...recorded, ...candidates.filter(page => !ids.has(page.id))],
        transitions: [...map.entities.filter(entity => entity.kind === 'transition').map(edge => ({ ...edge })), ...local!.transitions] };
    }
    case 'changes': return { ...revisions, missingEvidence, pending: pending.map(change => {
      const projected = current.get(appMapEntityKey(change.after));
      return { ...change, projected: Boolean(projected && appMapEntityRevision(projected) === appMapEntityRevision(change.after)) };
    }) };
    case 'surfaces': return { ...revisions, surfaces: [...surfaces, ...observedPages] };
    case 'path': return observedPath(map, edges, request.from, request.to, request.buildId, request.scenarioId);
    default: return summary;
  }
}

export async function runAppMap(projectRoot: string, request: AppMapRequest, signal?: AbortSignal, access?: DiscoveryAccess) {
  const workspace = await readDiscoveryWorkspace(projectRoot, signal, access);
  const git = new AppMapGit(workspace, signal);
  if (request.command === 'history') return git.history(request.surface);
  if (request.command === 'diff' && request.comparison) return git.diff(request.comparison);
  // The Dart indexer acquires its own discovery lease. Finish analysis before locking the map.
  if (request.command === 'snapshot') request = { command: 'snapshot', inventory: await routeInventory(workspace, signal, request.inventory) };
  return withDiscoveryStore(workspace, signal, async store => {
    switch (request.command) {
      case 'diff': return git.diff();
      case 'preview': case 'approve': case 'discard':
        return reviewAppMap(store, request, async () => (await readProjection(store, { command: 'coverage' })).coverage);
      default: return projection(store, request);
    }
  });
}
