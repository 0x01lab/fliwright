import { expect, it } from 'vitest';
import { captureDiscoveryScreenshot, discoverInteractions } from '../src/index.js';

const target = {
  surface: 'scaffold:assets', identity: ['assets', 'amount'], identityKind: 'key', widgetType: 'GestureDetector',
  bounds: { x: 4, y: 2, width: 30, height: 10 },
  actions: [{ kind: 'tap', evidence: 'widget-binding', availability: 'available' }],
};
const view = { viewId: '0', viewport: { x: 0, y: 0, width: 320, height: 640 }, targets: [target] };

async function discover(targets: object[], frameId: string) {
  const result = await discoverInteractions(async () => ({ protocolVersion: 1, frameId, views: [{ ...view, targets }] }));
  return result.views[0];
}

it('separates stable identity, layout and interaction fingerprints', async () => {
  const baseline = await discover([{ ...target, text: '$20' }], 'frame-a');
  const dynamic = await discover([{ ...target, text: '$45' }], 'frame-b');
  expect(dynamic.fingerprints).toEqual(baseline.fingerprints);
  const moved = await discover([{ ...target, bounds: { ...target.bounds, x: 30 } }], 'frame-c');
  expect(moved.targets[0].id).toBe(baseline.targets[0].id);
  expect(moved.fingerprints).toEqual({ ...baseline.fingerprints, layout: expect.not.stringMatching(baseline.fingerprints.layout) });
  const actionChanged = await discover([{ ...target, actions: [{ ...target.actions[0], kind: 'long-press' }] }], 'frame-d');
  expect(actionChanged.fingerprints.layout).toBe(baseline.fingerprints.layout);
  expect(actionChanged.fingerprints.interactions).not.toBe(baseline.fingerprints.interactions);
});

it('keeps scoped list identities distinct and flags duplicate or structural identities for review', async () => {
  const scoped = await discover([
    { ...target, identity: ['assets', 'row-one', 'amount'] },
    { ...target, identity: ['assets', 'row-two', 'amount'] },
    { ...target, identity: ['assets', 'unkeyed:0'], identityKind: 'structure' },
    target, target,
  ], 'frame-a');
  expect(new Set(scoped.targets.map(item => item.id)).size).toBe(5);
  expect(scoped.targets.map(item => item.identityStatus)).toEqual(['stable', 'stable', 'needs-review', 'needs-review', 'needs-review']);
});

it('exposes a capture only when the view and frame match', async () => {
  const observation = await discoverInteractions(async () => ({ protocolVersion: 1, frameId: 'current', views: [view] }));
  const png = 'iVBORw0KGgo=';
  expect(await captureDiscoveryScreenshot(async () => ({ png, frameId: 'old', viewId: '0' }), observation)).toBeUndefined();
  expect(await captureDiscoveryScreenshot(async () => ({ png, frameId: 'current', viewId: '1' }), observation)).toBeUndefined();
  expect(await captureDiscoveryScreenshot(async () => ({ png, frameId: 'current', viewId: '0' }), observation)).toMatchObject({ viewId: '0' });
});
