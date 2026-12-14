import type { DiscoveryCatalog, DiscoveryObservation, DiscoveryTaskRequest, DiscoveryTrace, TargetObservation } from '../../src/index.js';

export const taskRequest = {
  schemaVersion: 1, projectId: 'demo', taskId: 'discover-assets', runId: 'run-1', requestKey: 'request-1',
  worktreeContext: 'assets-main', scenarioId: 'member', mode: 'blackbox', capability: 'observe',
} as const satisfies DiscoveryTaskRequest;

const targets = [
  ['deposit', 'tap', 'long-press'], ['disabled', 'tap'], ['drag', 'drag'], ['nested', 'tap'],
  ['input', 'write'], ['covered', 'tap'], ['list', 'scroll'], ['canvas', 'tap'], ['history', 'tap'],
] as const;
const catalog: DiscoveryCatalog = {
  targets: targets.map(([name]) => ({ id: `assets.${name}`, surfaceId: 'assets', semanticKey: name })),
  actions: targets.flatMap(([name, ...kinds]) => kinds.map(kind => ({
    id: `${name}.${kind === 'long-press' ? 'hold' : kind}`, targetId: `assets.${name}`, kind,
  }))),
  candidates: [{ id: 'earn-candidate', actionId: 'deposit.tap', destinationHint: 'earn', outcome: 'unverified', source: 'whitebox' }],
};

const frame = { frameId: 'frame-1', viewId: 'primary', viewport: { width: 320, height: 640 } };
const screenshot = { viewId: 'primary', frameId: 'frame-1', artifact: { kind: 'artifact', path: 'snapshots/assets.svg' } } as const;
const context = { buildId: 'build-1', runId: 'run-1', scenarioId: 'member', mode: 'blackbox' } as const;
const member: DiscoveryObservation = {
  ...frame, id: 'member-observation', surfaceId: 'assets', stateId: 'member', context, screenshot,
  targets: catalog.targets.map((target, index): TargetObservation => ({
    targetId: target.id, handle: `element-${index}`, geometry: {
      viewId: 'primary', frameId: 'frame-1', rect: target.id === 'assets.drag' ? { x: 16, y: 140, width: 288, height: 106 }
        : target.id === 'assets.nested' ? { x: 32, y: 198, width: 256, height: 48 }
          : { x: 16, y: 24 + index * 58, width: 288, height: 48 },
    },
    actions: catalog.actions.filter(action => action.targetId === target.id).map(action => {
      switch (action.id) {
        case 'disabled.tap': return { actionId: action.id, availability: 'blocked', reason: 'disabled' };
        case 'input.write': return { actionId: action.id, availability: 'blocked', reason: 'read-only' };
        case 'covered.tap': return { actionId: action.id, availability: 'blocked', reason: 'occluded' };
        case 'canvas.tap': return { actionId: action.id, availability: 'unknown', reason: 'no-action-evidence' };
        default: return { actionId: action.id, availability: 'available' };
      }
    }),
  })),
};
const observations = {
  member,
  guest: { ...frame, id: 'guest-observation', surfaceId: 'assets', stateId: 'guest',
    context: { ...context, runId: 'run-guest', scenarioId: 'guest' }, targets: [
      { targetId: 'assets.deposit', actions: [{ actionId: 'deposit.tap', availability: 'blocked', reason: 'disabled' }] },
    ] },
  history: { ...frame, frameId: 'frame-2', id: 'history-observation', surfaceId: 'history', stateId: 'ready', context, targets: [] },
} satisfies Record<string, DiscoveryObservation>;
const trace: DiscoveryTrace = {
  id: 'trace-1', source: 'robot', runId: 'run-1', attempts: [
    { id: 'attempt-unknown', actionId: 'deposit.tap', beforeId: member.id, outcome: 'unknown' },
    { id: 'attempt-history', actionId: 'history.tap', beforeId: member.id, afterId: observations.history.id, outcome: 'transition' },
  ],
};

export const discoveryFixture = {
  targets: catalog.targets, catalog, observations, candidate: catalog.candidates[0], attempts: trace.attempts, trace,
  expectedAvailability: {
    'deposit.tap': 'available', 'deposit.hold': 'available', 'disabled.tap': 'blocked',
    'drag.drag': 'available', 'nested.tap': 'available', 'input.write': 'blocked',
    'covered.tap': 'blocked', 'list.scroll': 'available', 'canvas.tap': 'unknown', 'history.tap': 'available',
  },
  scene: { nestedIn: 'drag', listItems: { built: ['first'], unbuilt: ['later'] }, occlusion: { x: 220, y: 314, width: 84, height: 48 } },
  beforeCounters: { callbacks: 0, scroll: 0, focus: null, route: '/assets' },
  screenshotCases: [
    { observation: member, expected: 'aligned' },
    { observation: { ...member, screenshot: undefined }, expected: 'missing' },
    { observation: { ...member, screenshot: { ...screenshot, frameId: 'old' } }, expected: 'wrong-frame' },
    { observation: { ...member, screenshot: { ...screenshot, viewId: 'secondary' } }, expected: 'wrong-view' },
  ],
} as const;
