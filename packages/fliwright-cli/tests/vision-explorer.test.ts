import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { numberedControls, remainingPlan, validateDecision } from '../scripts/vision-explorer/advisor.mjs';
import { checkResult, openMemory, recall, verifiedStep } from '../scripts/vision-explorer/memory.mjs';
import { FrontierScheduler } from '../scripts/vision-explorer/scheduler.mjs';
import { sourceControls, sourceDecision } from '../scripts/vision-explorer/source-session.mjs';
import { interactionCounts, policyControls, scheduleNavigation } from '../scripts/vision-explorer/policy-scheduler.mjs';

const location = { surfaceId: 'home', stateId: 'initial', environmentId: 'guest' };
const region = { x: 30, y: 90, width: 30, height: 10 };
const tab = { widget: 'NavigationDestination', region, kind: 'tap', availability: 'available', ref: 0 };
const target = { widgetType: tab.widget, bounds: region, actions: [{ id: 'products.tap', kind: 'tap', availability: 'available' }] };
const frame = { controls: [tab] };
const catalog = [{ eligible: true }];
const controls = numberedControls(frame, catalog, [target], true);
const response = { page: '首页', features: [{ number: 1, name: '产品' }], priority: [1], unmapped: [] };

it('requires the exact policy frame, unique candidate and both static and live approvals', () => {
  const item = { candidateId: 'guide', actionId: 'guide.tap', entryId: 'open', destination: '/guide' };
  const frame = { image: 'frame.png', evidenceId: 'current', controls: [{ ...tab, candidateId: 'guide', actionId: item.actionId }] };
  const navigation = { evidenceId: 'current', entries: [item] };
  const entries = new Map([['open', item]]);
  expect(policyControls(frame, navigation, entries, new Map())[0].eligible).toBe(true);
  expect(() => policyControls({ ...frame, evidenceId: 'old' }, navigation, entries, new Map())).toThrow();
  expect(policyControls(frame, navigation, entries, new Map([['open', 'excluded']]))[0].eligible).toBe(false);
  for (const changes of [{ reason: 'prohibited' }, { destination: '/other' }, { candidateId: 'other' }, { actionId: 'other.tap' }]) {
    expect(policyControls(frame, { ...navigation, entries: [{ ...item, ...changes }] }, entries, new Map())[0].eligible).toBe(false);
  }
  const duplicate = { ...frame, controls: [...frame.controls, ...frame.controls] };
  expect(policyControls(duplicate, navigation, entries, new Map()).some((item: {eligible: boolean}) => item.eligible)).toBe(false);
});

it('keeps raw gestures, disabled actions and multi-effect tabs visible without authorizing them', () => {
  const action = { ...tab, candidateId: 'guide', actionId: 'guide.tap', identityStatus: 'stable', basis: 'key' };
  const frame = { image: 'frame.png', evidenceId: 'current', controls: [action,
    { ...tab, widget: 'RawGestureDetector', availability: 'unknown', reason: 'raw-gesture-only' },
    { ...tab, availability: 'blocked', reason: 'disabled' }, { ...tab, tabSelected: true },
    { ...tab, kind: 'scroll', availability: 'blocked', reason: 'no-scroll-range' }] };
  const entries = ['first', 'second'].map(entryId => ({ entryId, candidateId: 'guide', actionId: 'guide.tap',
    destination: entryId === 'first' ? '/guide' : undefined, reason: 'unverified-callback' }));
  const controls = policyControls(frame, { evidenceId: 'current', entries }, new Map(), new Map());
  expect(controls[0]).toMatchObject({ branchCount: 2, destinations: ['/guide'], entryId: undefined, eligible: false });
  expect(controls.map((item: { reason: string }) => item.reason)).toEqual([
    'unverified-callback', 'raw-gesture-only', 'disabled', 'selected', 'no-scroll-range']);
  expect(interactionCounts([{ controls, features: [] }])).toEqual({ numbered: 5, named: 0, taps: 4, scrolls: 1,
    availableTaps: 2, stableTaps: 1, exactTaps: 1, eligible: 0 });
});

it('queues independent branches, counts baseline and replay costs, and accepts only observed navigation', async () => {
  const paths: string[][] = [];
  const exploration = {
    entries: [], blocks: new Map(), report: { map: { pages: [], unmapped: [] } },
    async run(path: string[]) {
      paths.push(path);
      const evidenceId = path.at(-1) ?? 'home';
      return { policy: 'safe-navigation', state: 'completed', reason: 'path-complete', steps: path.length,
        frames: [{ evidenceId, screenshot: 'screen', surfaceId: evidenceId }], navigation: { evidenceId, entries: [] },
        attempts: path.map(actionId => ({ actionId, evidenceId })) };
    },
  };
  const inspect = async ({ evidenceId }: { evidenceId: string }) => {
    const ids = evidenceId === 'home' ? ['a', 'b'] : evidenceId === 'a' ? ['c'] : [];
    return { controls: ids.map(entryId => ({ eligible: true, entryId, actionId: entryId })),
      priority: ids.map((_, i) => i + 1), features: [] };
  };
  const result = await scheduleNavigation(exploration, 4, inspect, async () => exploration);
  expect(paths).toEqual([[], ['a'], ['b']]);
  expect(result).toMatchObject({ spent: 3, reason: 'step-budget', remaining: [{ path: ['a', 'c'] }] });
  paths.length = 0;
  expect(await scheduleNavigation(exploration, 5, inspect, async () => exploration))
    .toMatchObject({ spent: 5, reason: 'frontier-exhausted', remaining: [] });
  expect(paths.at(-1)).toEqual(['a', 'c']);
});

it('bounds layout retries by path cost and never replays a partially dispatched branch', async () => {
  const run = async (budget: number, dispatched: boolean) => {
    const exploration = {
      entries: [], blocks: new Map(), report: { map: { pages: [], unmapped: [] } },
      async run(path: string[]) {
        return { policy: 'safe-navigation', state: 'completed', reason: path.length ? 'unstable-target' : 'path-complete',
          steps: 0, attempts: path.length && dispatched ? [{ actionId: 'go' }] : [],
          frames: [{ evidenceId: 'home', screenshot: 'screen' }], navigation: { evidenceId: 'home', entries: [] } };
      },
    };
    return scheduleNavigation(exploration, budget, async () => ({ features: [], priority: [1],
      controls: [{ eligible: true, entryId: 'guide', actionId: 'go' }] }), async () => exploration);
  };
  expect(await run(100, false)).toMatchObject({ spent: 4, reason: 'frontier-blocked' });
  expect(await run(2, false)).toMatchObject({ spent: 2, reason: 'frontier-blocked' });
  expect(await run(100, true)).toMatchObject({ spent: 2, reason: 'unstable-target' });
});

it('only accepts unique, named, eligible controls with one local binding', () => {
  expect(validateDecision(response, controls)).toEqual(response);
  for (const priority of [[2], [1, 1], [0]]) {
    expect(() => validateDecision({ ...response, priority }, controls)).toThrow();
  }
  expect(() => validateDecision({ ...response, features: [] }, controls)).toThrow();
  expect(() => validateDecision(response, numberedControls(frame, [], [target], true))).toThrow();
  const ambiguous = numberedControls(frame, catalog, [target, target], true);
  expect(() => validateDecision(response, ambiguous)).toThrow();
  expect(validateDecision({ ...response, priority: [] }, ambiguous).priority).toEqual([]);
});

const viewport = { x: 0, y: 0, width: 100, height: 100 };
const first = { ...controls[0], actionId: 'other.tap', number: 2 };
const plan = { ...response, location, viewport, priority: [2, 1], controls: [controls[0], first], outcome: 'transition' };
const current = [{ ...first, number: 1, eligible: false }, { ...controls[0], ref: 4, number: 2 }];

it('rebinds a remaining tab to its new number and rejects stale, missing or extra choices', () => {
  expect(remainingPlan([plan], location, current, viewport)?.priority).toEqual([2]);
  expect(remainingPlan([plan], { ...location, stateId: 'scrolled' }, current, viewport)).toBeUndefined();
  expect(remainingPlan([plan], { ...location, environmentId: 'other' }, current, viewport)).toBeUndefined();
  expect(remainingPlan([plan], location, current, { ...viewport, width: 50 })).toBeUndefined();
  for (const changes of [{ region: { ...region, x: 10 } }, { actionId: 'different.tap' }, { eligible: false }]) {
    expect(remainingPlan([plan], location, [{ ...controls[0], ...changes }], viewport)).toBeUndefined();
  }
  expect(remainingPlan([plan], location, [...current, first], viewport)).toBeUndefined();
});

it('consumes remaining independent controls after local visual feedback and invalidates a failed plan', () => {
  const sort = { ...first, widget: 'GestureDetector', actionId: 'volume.tap' };
  const header = { ...sort, actionId: 'symbol.tap', number: 3 };
  const page = { ...plan, controls: [controls[0], sort, header], priority: [3, 2, 1],
    features: [...plan.features, { number: 2, name: '成交量' }], outcome: 'no-change', changedSamples: 30 };
  const choices = [controls[0], sort];
  const next = remainingPlan([page], location, choices, viewport);
  expect(next?.priority).toEqual([2, 1]);
  expect(next?.features[0].name).toBe('成交量');
  for (const invalid of [{ changedSamples: 0 }, { outcome: 'unknown' }, { outcome: 'popup' }, { outcome: 'transition' }]) {
    expect(remainingPlan([page, { ...page, ...invalid }], location, choices, viewport)).toBeUndefined();
  }
});

it('only carries fixed navigation across a confirmed scroll on the same surface', () => {
  const page = { ...plan, outcome: 'state-change', scrolled: true };
  const after = { ...location, stateId: 'scrolled' };
  expect(remainingPlan([page], after, current, viewport)?.priority).toEqual([2]);
  expect(remainingPlan([page], { ...after, surfaceId: 'detail' }, current, viewport)).toBeUndefined();
  const row = { ...controls[0], widget: 'GestureDetector' };
  expect(remainingPlan([{ ...page, controls: [row, first] }], after, [row], viewport)).toBeUndefined();
});

const actionId = `target-${'a'.repeat(24)}.tap`;
const savedTab = { ...controls[0], actionId };
const learned = { ...response, viewport, controls: [savedTab] };
const transition = { actionId, from: location, to: { ...location, surfaceId: 'products' },
  outcome: 'transition', evidenceId: `trace-${'1'.repeat(64)}` };

const secondId = `target-${'b'.repeat(24)}.tap`;
const thirdId = `target-${'c'.repeat(24)}.tap`;
const fourthId = `target-${'d'.repeat(24)}.tap`;
const detail = { ...location, surfaceId: 'detail' };

function edge(id: string, from = location, to = transition.to) {
  return verifiedStep({ ...learned, controls: [{ ...savedTab, actionId: id }] },
    { ...transition, actionId: id, from, to });
}

function scene(place: typeof location, ...ids: string[]) {
  return { location: place, viewport, controls: ids.map((id, index) => ({ ...savedTab, actionId: id, number: index + 1 })) };
}

it('prioritizes a new binding, honors abstention and masks revoked or already verified actions', () => {
  const scheduler = new FrontierScheduler([actionId, secondId], [[edge(actionId), edge(thirdId)]], 4);
  const current = scene(location, actionId, secondId, thirdId);
  const plan = scheduler.plan(current);
  expect(plan.cached).toBeUndefined();
  expect(current.controls[2].eligible).toBe(false);
  expect(plan.select({ priority: [] }).stop).toBe('model-abstained');
  expect(plan.select({ priority: [1, 2] }).priority).toEqual([2, 1]);
  scheduler.record(secondId, edge(secondId, detail, location));
  const next = scheduler.plan(scene(location, secondId, actionId));
  expect(next.cached.priority).toEqual([2]);
  expect(next.select(next.cached).expected.actionId).toBe(actionId);
  expect(scheduler.plan({ ...scene(location, actionId), viewport: { ...viewport, width: 82 } }).cached).toBeUndefined();
});

it('rebinds an already used two-hop return path and stops when the same loop makes no progress', () => {
  const sibling = { ...location, surfaceId: 'sibling' };
  const route = [edge(actionId, detail, transition.to), edge(secondId, transition.to, location),
    edge(thirdId, location, sibling), edge(fourthId, transition.to, detail)];
  const scheduler = new FrontierScheduler([actionId, secondId, thirdId, fourthId], [route], 10);
  for (const step of [route[0], route[1], route[3]]) scheduler.record(step.actionId, step);
  const plan = scheduler.plan(scene(detail, actionId));
  expect(plan.select(plan.cached)).toMatchObject({ reason: 'backtrack', route: [actionId, secondId] });
  scheduler.record(actionId, edge(actionId, detail, transition.to));
  const next = scheduler.plan(scene(transition.to, fourthId, secondId));
  expect(next.select(next.cached).priority).toEqual([2]);
  expect(scheduler.plan(scene(detail, actionId)).stop).toBe('location-changed');
  scheduler.record(fourthId, route[3]);
  expect(scheduler.plan(scene(detail, actionId)).stop).toBe('frontier-blocked');
  scheduler.record(thirdId, route[2]);
  expect(scheduler.plan(scene(sibling)).stop).toBe('frontier-exhausted');
});

it('defers fixed navigation until after a known scroll and rechecks the action in the new state', () => {
  const scrollId = `target-${'e'.repeat(24)}.scroll`;
  const after = { ...location, stateId: 'scrolled' };
  const scroll = { ...savedTab, actionId: scrollId, kind: 'scroll', widget: 'Scrollable', directions: ['down'] };
  const tab = { ...savedTab, number: 2 };
  const record = verifiedStep({ ...learned, controls: [scroll, tab], features: [...learned.features, { number: 2, name: '首页' }] },
    { ...transition, actionId: scrollId, to: after, outcome: 'state-change' });
  const scheduler = new FrontierScheduler([scrollId, actionId], [[record, edge(actionId, after)]], 4);
  const plan = scheduler.plan({ location, controls: [scroll, tab], viewport });
  expect(plan.cached.priority).toEqual([1]);
  expect(tab.eligible).toBe(false);
  scheduler.record(scrollId, record);
  expect(scheduler.plan(scene(after, actionId)).cached.priority).toEqual([1]);
  expect(scheduler.plan(scene({ ...after, environmentId: 'other' }, actionId)).stop).toBe('environment-changed');
});

it('stops at the schedule budget and keeps unverified actions out of coverage', () => {
  const scheduler = new FrontierScheduler([actionId, secondId], [], 1);
  expect(scheduler.record(actionId, undefined)).toBe('unverified-action');
  expect(scheduler.summary()).toMatchObject({ attempts: 1, verified: [], remaining: [actionId, secondId] });
  expect(scheduler.plan(scene(location, secondId)).stop).toBe('step-budget');
});

it('rebinds persistent memory by action, never by an old ref, and detects new eligible branches', () => {
  const record = verifiedStep(learned, transition);
  const rebound = [{ ...first, number: 1, eligible: false }, { ...savedTab, number: 2, ref: 8 }];
  expect(recall(record, location, rebound, viewport)?.priority).toEqual([2]);
  expect(recall(record, location, [savedTab, first], viewport)).toBeUndefined();
  expect(recall(record, location, [{ ...savedTab, eligible: false }], viewport)).toBeUndefined();
  expect(recall(record, location, [{ ...savedTab, region: { ...region, y: 12 } }], viewport)).toBeUndefined();
  expect(recall(record, { ...location, environmentId: 'other' }, rebound, viewport)).toBeUndefined();
  expect(recall(record, { ...location, stateId: 'new' }, rebound, viewport)).toBeUndefined();
  expect(recall(record, { ...location, stateId: 'new' }, rebound, viewport, true)?.priority).toEqual([2]);
});

it('requires evidence and only replans same-page content drift in auto mode', () => {
  for (const outcome of ['no-change', 'unknown', 'popup']) {
    expect(verifiedStep(learned, { ...transition, outcome })).toBeUndefined();
  }
  const next = { ...transition, to: { ...transition.to, stateId: 'other' } };
  expect(checkResult(transition, next, 'auto')).toBe('replan');
  expect(checkResult(transition, next, 'replay')).toBe('diverged');
  expect(checkResult(transition, { ...transition, to: location }, 'auto')).toBe('diverged');
  expect(checkResult(transition, undefined, 'replay')).toBe('diverged');
  expect(checkResult(transition, transition, 'replay')).toBe('matched');
});

it('persists only complete routes with intact Robot evidence in the selected scope', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vision-memory-'));
  const directory = join(root, 'robot');
  const options = { app: 'test', buildId: 'rev', scenario: 'guest', environmentId: 'guest',
    mode: 'replay', allowAction: [actionId], steps: 1 };
  const trace = JSON.stringify({ trace: { attempts: [{ actionId, outcome: 'transition' }] },
    observations: [location, transition.to].map(place => ({ ...place, targets: [],
      context: { buildId: 'rev', scenarioId: 'guest', environmentId: place.environmentId } })) });
  const evidenceId = `trace-${createHash('sha256').update(trace).digest('hex')}`;
  const evidence = join(root, `${evidenceId}.json`);
  try {
    await mkdir(directory);
    const writer = await openMemory(directory, { ...options, mode: 'learn' });
    const entry = verifiedStep(learned, { ...transition, evidenceId });
    await writer.save([entry]);
    expect((await openMemory(directory, options)).routes).toHaveLength(0);
    await writeFile(evidence, trace);
    const scheduled = await openMemory(directory, { ...options, mode: 'auto', schedule: true, steps: 100 });
    await scheduled.save([entry]);
    expect((await openMemory(directory, { ...options, mode: 'auto' })).routes).toHaveLength(2);
    await writer.save([undefined]);
    expect((await openMemory(directory, options)).routes).toHaveLength(1);
    for (const changed of [{ buildId: 'new' }, { app: 'other' }, { scenario: 'other' },
      { environmentId: 'other' }, { steps: 2 }, { allowAction: [] }, { mode: 'learn' }]) {
      expect((await openMemory(directory, { ...options, ...changed })).routes).toHaveLength(0);
    }
    await writeFile(evidence, '{}');
    expect((await openMemory(directory, options)).routes).toHaveLength(0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


it('binds local source decisions to one observed candidate, action, and frame', () => {
  const match = { candidateId: 'guide', actionId: 'guide.tap', entryId: 'open', destination: '/guide' };
  const observed = { image: 'frame.png', evidenceId: 'latest', controls: [{ ...tab, ...match }] };
  const navigation = { evidenceId: observed.evidenceId, entries: [match] };
  const entry = { ...match, id: 'open', key: 'guide', path: 'lib/main.dart', line: 22 };
  const entries = new Map([['open', entry]]);
  const bind = (blocks: Map<string, string>) => ({ ...observed,
    controls: sourceControls(policyControls(observed, navigation, entries, blocks), navigation, entries) });
  const current = bind(new Map());
  const reply = { ...response, evidenceId: 'latest', priority: [{ number: 1, actionId: 'guide.tap' }] };
  expect(current.controls[0].sources).toMatchObject([{ path: 'lib/main.dart', line: 22 }]);
  expect(sourceDecision(reply, current).priority).toEqual([1]);
  expect(() => sourceDecision({ ...reply, evidenceId: 'before' }, current)).toThrow();
  expect(() => sourceDecision({ ...reply, priority: [{ number: 1, actionId: 'other.tap' }] }, current)).toThrow();
  expect(() => sourceDecision(reply, bind(new Map([['open', 'prohibited']])))).toThrow();
  expect(() => sourceDecision({ ...reply, entryId: 'invented' }, current)).toThrow();
  expect(() => sourceDecision({ ...reply, priority: [] }, current)).toThrow();
  expect(sourceDecision({ ...reply, priority: [], features: [{ ...response.features[0], note: 'Ambiguous callback' }] }, current))
    .toMatchObject({ priority: [], declined: [{ actionId: 'guide.tap', reason: 'Ambiguous callback' }] });
  entries.set('open', { ...entry, candidateId: 'other' });
  expect(bind(new Map()).controls[0].sources).toEqual([]);
});
