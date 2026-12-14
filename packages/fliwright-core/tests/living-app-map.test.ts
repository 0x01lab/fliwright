import { describe, expect, it } from 'vitest';
import { appMapEntityRevision, appMapRevision, DiscoveryOverlay, projectObservedTransitions, serializeAppMap, updateAppMapEvidence } from '../src/index.js';
import { discoveryFixture } from './fixtures/discovery.js';
import { assets, baseline, featureContext, localContext, mainContext, mapChanges, wallet, workingMap } from './fixtures/living-app-map.js';

describe('Living App Map P0', () => {
  it('serializes stable JSON shards, preserves step order and leaves runtime fields out', () => {
    const transition = { ...mapChanges.addEdge.after, runtimeHandle: 'private', screenshot: '/local/private.png' };
    const snapshot = { ...baseline, entities: [...baseline.entities, mapChanges.addEarn.after, mapChanges.addEntry.after, transition] };
    const shards = serializeAppMap(snapshot);
    expect(Object.keys(shards)).toEqual(['manifest.json', 'annotations/assets.json', 'interactions/assets.json', 'states/assets.json', 'surfaces/assets.json', 'surfaces/earn.json', 'surfaces/history.json', 'transitions/assets.json']);
    expect(shards['surfaces/assets.json']).toBe('[\n  {\n    "id": "assets",\n    "layout": "columns",\n    "name": "Assets",\n    "semanticKey": "assets-page"\n  }\n]\n');
    expect(JSON.parse(shards['transitions/assets.json'])[0].steps).toEqual(['prepare', 'activate']);
    expect(shards['transitions/assets.json']).not.toMatch(/private|runtimeHandle|screenshot/);
    expect(serializeAppMap({ ...snapshot, entities: [...snapshot.entities].reverse() })).toEqual(shards);
    expect(appMapEntityRevision(wallet)).not.toBe(appMapEntityRevision(assets));
    expect(() => serializeAppMap({ ...snapshot, entities: [...snapshot.entities, { ...assets, id: '../unsafe' }] })).toThrow();
  });

  it('keeps Git baseline, worktree edits and scoped local changes distinct after restoring an overlay', () => {
    const overlay = new DiscoveryOverlay();
    overlay.record(mainContext, mapChanges.rename);
    overlay.record(featureContext, mapChanges.addEarn);
    overlay.record(localContext, mapChanges.addEntry);
    const restored = new DiscoveryOverlay(JSON.parse(JSON.stringify(overlay.snapshot())));
    expect(restored.view(mainContext, workingMap, baseline)).toMatchObject({
      baselineRevision: appMapRevision(baseline), projectRevision: appMapRevision(workingMap), pending: [{ id: 'rename' }],
      map: { entities: expect.arrayContaining([wallet, expect.objectContaining({ id: 'review', note: 'Local edit' })]) },
    });
    expect(restored.view(featureContext, baseline, baseline).pending.map(change => change.id)).toEqual(['earn']);
    expect(restored.view({ ...mainContext, worktreeId: 'checkout-second' }, baseline).pending).toEqual([]);
    expect(restored.view(localContext, baseline)).not.toHaveProperty('baselineRevision');
    expect(restored.view({ ...mainContext, mode: 'whitebox' }, baseline).pending).toEqual([]);
    const switched = { ...mainContext, version: { kind: 'git', ref: 'refs/heads/other', commit: '1'.repeat(40) } } as const;
    restored.record(mainContext, mapChanges.addEntry);
    expect(restored.view(switched, baseline).pending).toEqual([]);
    expect(restored.view(mainContext, baseline).pending.map(change => change.id)).toEqual(['entry', 'rename']);
  });

  it('keeps historical evidence through misses, retirement, reopening and build changes', () => {
    const member = { buildId: 'one', scenarioId: 'member', stateId: 'ready', mode: 'blackbox', environmentId: 'en-light' } as const;
    const observe = { entityId: 'assets', context: member, evidenceId: 'seen', outcome: 'seen' } as const;
    const history = updateAppMapEvidence([], { ...observe, outcome: 'verified' });
    const guest = updateAppMapEvidence(history, { ...observe, context: { ...member, scenarioId: 'guest' }, evidenceId: 'guest-miss', outcome: 'absent', complete: true });
    expect(guest.find(entry => entry.context.scenarioId === 'guest')).toMatchObject({ lifecycle: 'stale', verified: false });
    const nextBuild = { ...member, buildId: 'two' };
    const stale = updateAppMapEvidence(guest, { ...observe, context: nextBuild, evidenceId: 'budget', outcome: 'absent', complete: false });
    const missing = updateAppMapEvidence(stale, { ...observe, context: nextBuild, evidenceId: 'miss', outcome: 'absent', complete: true });
    const indicated = updateAppMapEvidence(missing, { ...observe, context: nextBuild, evidenceId: 'independent', outcome: 'removal-indicated' });
    const retired = updateAppMapEvidence(indicated, { ...observe, context: nextBuild, evidenceId: 'decision', outcome: 'retired' });
    const returned = updateAppMapEvidence(retired, { ...observe, context: nextBuild, evidenceId: 'again', outcome: 'seen' });
    expect(stale.find(entry => entry.context.buildId === 'two')).toMatchObject({ lifecycle: 'stale', verified: false });
    expect(missing.find(entry => entry.context.buildId === 'two')).toMatchObject({ lifecycle: 'missing', verified: false });
    expect(indicated.find(entry => entry.context.buildId === 'two')?.lifecycle).toBe('removal-candidate');
    expect(retired.find(entry => entry.context.buildId === 'two')).toMatchObject({ lifecycle: 'retired' });
    expect(returned.find(entry => entry.context.buildId === 'two')).toMatchObject({ lifecycle: 'needs-review', verified: false });
    expect(returned[0]).toMatchObject({ lifecycle: 'active', verified: true, evidenceIds: ['seen'] });
    expect(updateAppMapEvidence(returned, { ...observe, context: nextBuild, evidenceId: 'again' })).toEqual(returned);
    expect(updateAppMapEvidence(returned, { ...observe, evidenceId: 'split', outcome: 'ambiguous' })[0].lifecycle).toBe('needs-review');
  });

  it('applies the exact approved plan once and keeps other changes local', () => {
    const overlay = new DiscoveryOverlay();
    for (const change of Object.values(mapChanges)) overlay.record(mainContext, change);
    expect(overlay.preview(mainContext, workingMap, ['edge'])).toMatchObject({ status: 'blocked', reason: 'missing-dependency' });
    expect(overlay.preview(mainContext, workingMap, ['rename', 'retire'])).toMatchObject({ status: 'blocked', reason: 'retirement-review' });
    expect(overlay.preview(mainContext, workingMap, ['retire'])).toMatchObject({ status: 'blocked', reason: 'retirement-review' });
    const preview = overlay.preview(mainContext, workingMap, ['entry', 'earn', 'edge']);
    expect(preview).toMatchObject({ status: 'ready', changes: [{ id: 'earn' }, { id: 'edge' }, { id: 'entry' }] });
    if (preview.status !== 'ready') throw new Error('Expected a complete plan');
    expect(preview.files.map(file => file.path)).toEqual(['interactions/assets.json', 'surfaces/earn.json', 'transitions/assets.json']);
    expect(overlay.apply(mainContext, workingMap, preview.previewId, false)).toEqual({ status: 'blocked', reason: 'approval-required' });
    expect(overlay.apply(mainContext, baseline, preview.previewId, true)).toEqual({ status: 'blocked', reason: 'stale-preview' });
    expect(overlay.apply(featureContext, workingMap, preview.previewId, true)).toEqual({ status: 'blocked', reason: 'stale-preview' });
    const result = overlay.apply(mainContext, workingMap, preview.previewId, true);
    expect(result).toMatchObject({ status: 'applied', map: { entities: expect.arrayContaining([expect.objectContaining({ id: 'review', note: 'Local edit' }), mapChanges.addEdge.after]) } });
    if (result.status !== 'applied') throw new Error('Expected an applied plan');
    expect(overlay.apply(mainContext, result.map, preview.previewId, true)).toEqual(result);
    expect(overlay.view(mainContext, result.map).pending.map(change => change.id)).toEqual(['rename', 'retire']);
    overlay.discard(mainContext, ['rename']);
    overlay.record(mainContext, mapChanges.rename);
    expect(overlay.view(mainContext, result.map).pending.map(change => change.id)).toEqual(['retire']);
    expect(overlay.snapshot().entries).toEqual(expect.arrayContaining([expect.objectContaining({ status: 'discarded', change: mapChanges.rename })]));
    expect(overlay.preview(mainContext, result.map, ['retire'], { confirmRetirement: true }).status).toBe('ready');
  });

  it('keeps whitebox records out of blackbox views and review payloads', () => {
    const overlay = new DiscoveryOverlay();
    const project = { ...workingMap, entities: [...workingMap.entities, {
      kind: 'interaction', id: 'hidden.tap', surfaceId: 'assets', targetId: 'source-only', action: 'tap', origin: 'whitebox',
    }] } as const;
    overlay.record(mainContext, mapChanges.addEntry);
    overlay.record(mainContext, mapChanges.rename);
    expect(overlay.view(mainContext, project).map.entities.some(entity => entity.id === 'hidden.tap')).toBe(false);
    expect(overlay.preview(mainContext, project, ['entry'])).toEqual({ status: 'blocked', reason: 'mode-restricted-shard' });
    const preview = overlay.preview(mainContext, project, ['rename']);
    if (preview.status !== 'ready') throw new Error('Expected a ready preview');
    expect(JSON.stringify(overlay.apply(mainContext, project, preview.previewId, true))).not.toContain('source-only');
  });

  it('requires resolving competing proposals before batch review', () => {
    const overlay = new DiscoveryOverlay();
    overlay.record(mainContext, mapChanges.rename);
    overlay.record(mainContext, { ...mapChanges.rename, id: 'alternative', after: { ...wallet, name: 'Accounts' } });
    overlay.record(mainContext, mapChanges.addEarn);
    expect(overlay.preview(mainContext, baseline, ['rename', 'earn'])).toEqual({ status: 'blocked', reason: 'project-conflict' });
    expect(overlay.preview(mainContext, baseline, ['earn']).status).toBe('ready');
    overlay.discard(mainContext, ['alternative']);
    expect(overlay.preview(mainContext, baseline, ['rename', 'earn']).status).toBe('ready');
  });

  it('projects only observed navigation into a pending map and invalidates a changed review', () => {
    const project = { ...baseline, entities: [...baseline.entities, {
      kind: 'interaction', id: 'history.tap', surfaceId: 'assets', targetId: 'history', action: 'tap',
    }] } as const;
    const overlay = new DiscoveryOverlay();
    const { observations, trace } = discoveryFixture;
    const transitions = projectObservedTransitions(Object.values(observations), trace.attempts);
    for (const transition of transitions) {
      overlay.record(mainContext, {
        id: transition.attemptId, evidenceIds: [transition.attemptId], dependsOn: [],
        after: { kind: 'transition', id: 'assets-history', surfaceId: transition.fromSurfaceId,
          toSurfaceId: transition.toSurfaceId, actionId: transition.actionId, steps: [transition.actionId] },
      });
    }
    expect(overlay.view(mainContext, project).map.entities.filter(entity => entity.kind === 'transition').map(entity => entity.id))
      .toEqual(['assets-history']);
    expect(project.entities.some(entity => entity.id === 'assets-history')).toBe(false);
    const preview = overlay.preview(mainContext, project, ['attempt-history']);
    if (preview.status !== 'ready') throw new Error('Expected a ready preview');
    overlay.record(mainContext, mapChanges.addEarn);
    expect(overlay.apply(mainContext, project, preview.previewId, true)).toEqual({ status: 'blocked', reason: 'stale-preview' });
    const edited = { ...workingMap, entities: workingMap.entities.map(entity => entity.id === 'assets' ? { ...assets, name: 'User title' } : entity) };
    overlay.record(mainContext, mapChanges.rename);
    expect(overlay.preview(mainContext, edited, ['rename'])).toEqual({ status: 'blocked', reason: 'project-conflict' });
    expect(overlay.view(mainContext, edited).map.entities).toContainEqual({ ...assets, name: 'User title' });
  });
});
