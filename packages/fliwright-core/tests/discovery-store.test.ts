import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { discoverInteractions, DiscoveryOverlay, readDiscoveryWorkspace, saveDiscovery, serializeAppMap } from '../src/index.js';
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
