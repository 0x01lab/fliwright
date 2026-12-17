import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { discoverInteractions, DiscoveryOverlay, readDiscoveryWorkspace, runAppMap, saveDiscovery, serializeAppMap } from '../src/index.js';
import { observationId } from '../src/DiscoveryStore.js';
import { reviewVision } from '../src/ExplorationVision.js';
import type { AppMap, DiscoveryWorkspace } from '../src/index.js';

let scratch: string;
let workspace: DiscoveryWorkspace;
const context = { buildId: 'build', scenarioId: 'member', stateId: 'ready' };
const empty: AppMap = { schemaVersion: 1, entities: [] };

beforeEach(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'discovery-store-'));
  vi.stubEnv('FLIWRIGHT_RUNTIME_ROOT', join(scratch, 'runtime'));
  const root = join(scratch, 'project');
  await mkdir(root);
  workspace = await readDiscoveryWorkspace(root);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(scratch, { recursive: true, force: true });
});

function observe(frameId: string, x = 1, width = 320, labels = context) {
  return discoverInteractions(async () => ({ protocolVersion: 1, frameId, views: [{
    viewId: '0', viewport: { x: 0, y: 0, width, height: 640 },
    targets: [{ surface: '/assets', identity: ['amount'], identityKind: 'key', widgetType: 'TextButton',
      bounds: { x, y: 10, width: 44, height: 44 },
      actions: [{ kind: 'tap', evidence: 'widget-binding', availability: 'available' }] }],
  }] }), labels);
}

async function readOverlay(path: string) {
  return new DiscoveryOverlay(JSON.parse(await readFile(path, 'utf8')));
}

it('resolves local map thumbnails only from matching frames and keeps them out of project data', async () => {
  const observation = await observe('first');
  const capture = { viewId: '0', png: Buffer.from('89504e470d0a1a0a', 'hex') };
  const first = await saveDiscovery(workspace, observation, { capture });
  await saveDiscovery(workspace, await observe('missing'));
  const snapshot = () => runAppMap(workspace.projectRoot, { command: 'snapshot' });
  const result = await snapshot();
  expect(result).toMatchObject({ surfaces: [{ thumbnailRef: first.screenshot!.path }] });
  expect(JSON.stringify(await runAppMap(workspace.projectRoot, { command: 'surfaces' }))).not.toContain('thumbnailRef');
  const stored = JSON.parse(await readFile(first.observationPath, 'utf8'));
  for (const mismatch of [{ frameId: 'other' }, { viewId: 'other' }, { path: '../other.png' }]) {
    await writeFile(first.observationPath, JSON.stringify({ ...stored, screenshot: { ...stored.screenshot, ...mismatch } }));
    expect(JSON.stringify(await snapshot())).not.toContain('thumbnailRef');
  }
  await writeFile(first.observationPath, JSON.stringify(stored));
  await rm(first.screenshot!.path);
  expect(JSON.stringify(await snapshot())).not.toContain('thumbnailRef');
});

it('retains pending interaction identity and projection across partial approval, restart and rediscovery', async () => {
  const first = await saveDiscovery(workspace, await observe('first'));
  const path = join(dirname(first.observationPath), 'overlay.json');
  const overlay = await readOverlay(path);
  const scope = { projectId: workspace.projectRoot, worktreeId: workspace.worktreeRoot, version: workspace.version, mode: 'blackbox' } as const;
  const pending = overlay.view(scope, empty).pending;
  const page = pending.find(change => change.after.kind === 'surface')!;
  const action = pending.find(change => change.after.kind === 'interaction')!;
  expect(action.dependsOn).toEqual([page.id]);
  const plan = overlay.preview(scope, empty, [page.id]);
  if (plan.status !== 'ready') throw new Error(plan.reason);
  const result = overlay.apply(scope, empty, plan.previewId, true);
  if (result.status !== 'applied') throw new Error(result.reason);
  for (const [file, content] of Object.entries(serializeAppMap(result.map))) {
    const destination = join(workspace.projectRoot, '.fliwright', 'app-map', file);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, content);
  }
  await writeFile(path, JSON.stringify(overlay.snapshot()));
  expect(await saveDiscovery(workspace, await observe('repeat'))).toMatchObject({ pendingCount: 1, newPendingCount: 0 });
  const projection = (await readOverlay(path)).view(scope, result.map);
  expect(projection.pending).toMatchObject([{ id: action.id, dependsOn: [] }]);
  expect(projection.pending[0].evidenceIds).toHaveLength(2);
  expect(projection.map.entities).toContainEqual(action.after);
  expect(await saveDiscovery(workspace, await observe('wide', 10, 640))).toMatchObject({ newPendingCount: 0 });
  for (const field of ['scenarioId', 'stateId', 'buildId']) {
    const changed = await observe(field, 10, 320, { ...context, [field]: 'other' });
    expect(await saveDiscovery(workspace, changed)).toMatchObject({ newPendingCount: 0 });
  }
  expect(await saveDiscovery(workspace, await observe('moved', 10))).toMatchObject({ newPendingCount: 1 });
});

it('does not propose reverting an approved layout when replaying older evidence', async () => {
  const { projectRoot } = workspace;
  const first = await observe('old');
  const original = await saveDiscovery(workspace, first);
  for (const selection of [original.observedChangeIds, undefined]) {
    const changes = selection ?? (await saveDiscovery(workspace, await observe('moved', 10))).observedChangeIds;
    const plan = await runAppMap(projectRoot, { command: 'preview', selection: changes });
    if (!('previewId' in plan)) throw new Error(JSON.stringify(plan));
    expect(await runAppMap(projectRoot, { command: 'approve', previewId: plan.previewId, approved: true })).toMatchObject({ status: 'applied' });
  }
  expect(await runAppMap(projectRoot, { command: 'rebuild' })).toMatchObject({ pendingCount: 0, evidenceCount: 2 });
  expect(await saveDiscovery(workspace, first)).toMatchObject({ newPendingCount: 0 });
}, 15000);

it('preserves same-frame evidence on retry and rejects different bytes for the same capture', async () => {
  const observation = await observe('same');
  const capture = { viewId: '0', png: Buffer.from('89504e470d0a1a0a', 'hex') };
  const first = await saveDiscovery(workspace, observation, { capture });
  expect(await saveDiscovery(workspace, observation, { capture })).toEqual({ ...first, newPendingCount: 0 });
  expect((await saveDiscovery(workspace, observation)).screenshot).toEqual(first.screenshot);
  expect(JSON.parse(await readFile(first.observationPath, 'utf8')).screenshot.frameId).toEqual('same');
  await expect(saveDiscovery(workspace, observation, { capture: { ...capture, png: Buffer.from('different') } })).rejects.toThrow();
  expect(await readFile(first.screenshot!.path)).toEqual(capture.png);
});

it('keeps dynamic route arguments, device labels and input keys out of reviewed map shards', async () => {
  const observation = await discoverInteractions(async () => ({ protocolVersion: 1, frameId: 'temporary-frame', views: [{
    viewId: 'private-device', viewport: { x: 0, y: 0, width: 320, height: 600 }, targets: [{
      surface: '/account?token=private-value', identityKind: 'key', identity: ['private-input'], widgetType: 'Button',
      actions: [{ kind: 'tap', availability: 'available', evidence: 'widget-binding' }],
    }],
  }] }), context);
  const saved = await saveDiscovery(workspace, observation);
  const run = (command: Parameters<typeof runAppMap>[1]) => runAppMap(workspace.projectRoot, command);
  const plan = await run({ command: 'preview', selection: saved.observedChangeIds });
  if (!('previewId' in plan)) throw new Error('Missing preview');
  expect(await run({ command: 'approve', approved: true, previewId: plan.previewId })).toMatchObject({ status: 'applied' });
  const { surfaceId } = observation.views[0].targets[0];
  for (const dir of ['surfaces', 'interactions']) {
    const file = join(workspace.projectRoot, '.fliwright/app-map', dir, `${surfaceId}.json`);
    expect(await readFile(file, 'utf8')).not.toMatch(/private-|token|temporary-frame|observation-|trace-|artifact|runtime/);
  }
});


it('includes a matching control beyond the first four frames and favors different screens', async () => {
  const trusted = await readDiscoveryWorkspace(workspace.projectRoot, undefined, { mode: 'whitebox', trustProject: true });
  const observations = [];
  for (const [index, surfaceId] of ['home', 'home', 'home', 'home', 'details', 'other'].entries()) {
    const observation = await observe(`frame-${index}`);
    observation.mode = 'whitebox';
    const [target] = observation.views[0].targets;
    target.surfaceId = surfaceId;
    if (surfaceId === 'details') observation.associations = [{ status: 'matched', basis: 'key',
      candidateId: 'open', targetId: target.id, actionId: target.actions[0].id, branches: [] }];
    await saveDiscovery(trusted, observation, { capture: { viewId: '0', png: Buffer.from('89504e470d0a1a0a', 'hex') } });
    observations.push({ surfaceId, evidenceId: observationId(observation), hasScreenshot: true,
      scenario: context.scenarioId, stateId: context.stateId, taskId: 'task' });
  }
  const result = await reviewVision(trusted, { summary: { revision: context.buildId },
    entries: [{ candidateId: 'open' }], unmapped: [], pages: [{ observations }] });
  expect(result.frames[0].controls[0].candidateId).toBe('open');
  expect(result.frames.map(frame => frame.evidenceId)).toEqual([4, 0, 5, 1].map(index => observations[index].evidenceId));
  expect(result.images.map(image => image.name)).toEqual(result.frames.map(frame => frame.image));
});
