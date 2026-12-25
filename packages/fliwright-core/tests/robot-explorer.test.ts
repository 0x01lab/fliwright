import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PageSettleTimeoutError } from '../src/Page.js';
import { discoverInteractions, EndpointLeaseManager, readDiscoveryWorkspace, RobotExplorer, runAppMap,
  type AiAdapter, type DiscoveryWorkspace, type RobotDevice, type RobotOptions } from '../src/index.js';

let scratch: string;
let workspace: DiscoveryWorkspace;
beforeEach(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'fliwright-robot-'));
  vi.stubEnv('FLIWRIGHT_RUNTIME_ROOT', join(scratch, 'runtime'));
  await mkdir(join(scratch, 'project'));
  workspace = await readDiscoveryWorkspace(join(scratch, 'project'));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(scratch, { recursive: true, force: true });
});

async function observe(keys: string[], offset = 0, shift = 0, surface = 'scaffold:demo') {
  return discoverInteractions(async () => ({ protocolVersion: 1, frameId: 'frame', views: [{ viewId: 'main',
    viewport: { x: 0, y: 0, width: 320, height: 640 }, targets: keys.map(key => {
      const bounds = { x: shift, y: 10, width: 80, height: 80 };
      const scroll = key === 'feed';
      return { key, identity: [key], identityKind: 'key', surface, widgetType: 'TextButton',
        bounds, visibleRegion: bounds, hitPoint: { x: shift + 40, y: 50 }, inScrollView: key.startsWith('row'),
        actions: [{ kind: scroll ? 'scroll' : 'tap', evidence: 'widget-binding', availability: 'available',
          ...(scroll && { details: { offset, directions: offset ? ['up', 'down'] : ['down'] } }) }] };
    }) }] }));
}

async function exercise(keys: string[], overrides: Partial<RobotDevice> = {}, options: Partial<RobotOptions> = {}, adapter?: AiAdapter) {
  const initial = await observe(keys);
  const allowAction = initial.views[0].targets.map(target => target.actions[0].id);
  const explorer = new RobotExplorer('fixture', workspace, { scenario: 'guest', buildId: 'demo', scope: 'app', allowAction,
    maxSteps: 10, maxNoNew: 5, maxMs: 5000, maxScrolls: 2, maxSamples: 1, ...options }, adapter);
  const dispatched: string[] = [];
  const device: RobotDevice = { prepare: async () => {}, settle: async () => {}, isOwned: async () => true,
    observe: async () => initial, ...overrides, async dispatch(target, action) {
      dispatched.push(target.key!);
      await overrides.dispatch?.(target, action);
    } };
  await explorer.run((_signal, run) => run(device), async () => {});
  return { ...explorer.snapshot(), dispatched };
}

it('recognizes a foreground sheet only when the other stable surface has no hit points', async () => {
  const modal = await observe(['close'], 0, 0, 'sheet');
  const background = (await observe(['menu'])).views[0].targets[0];
  modal.views[0].targets.push(background);
  const run = () => exercise([], { observe: async () => modal });
  expect((await run()).reason).toBe('ambiguous-surface');
  delete background.hitPoint;
  expect(await run()).toMatchObject({ visited: [modal.views[0].targets[0].surfaceId], pending: [{ actionId: modal.views[0].targets[0].actions[0].id }] });
});

it('preserves the post-dispatch frame and trace in the originating branch after checkout', async () => {
  const project = workspace.projectRoot;
  const branch = (name: string) => execFileSync('git', ['-C', project, 'symbolic-ref', 'HEAD', `refs/heads/${name}`]);
  execFileSync('git', ['-C', project, 'init', '-q', '-b', 'main']);
  workspace = await readDiscoveryWorkspace(project);
  let clicked = false;
  const result = await exercise(['tab'], {
    async dispatch() { clicked = true; branch('other'); },
    observe: () => clicked ? observe(['back'], 0, 0, 'detail') : observe(['tab']),
  }, { maxMs: 20000 });
  expect(result).toMatchObject({ reason: 'workspace-changed', dispatched: ['tab'], attempts: [{ outcome: 'transition' }] });
  expect(await runAppMap(project, { command: 'summary' })).toMatchObject({ evidenceCount: 0, transitions: 0 });
  branch('main');
  const evidenceId = result.attempts[0].evidenceId!;
  expect(await runAppMap(project, { command: 'evidence', evidenceId })).toMatchObject({ data: { observations: [{}, {}] } });
  expect(await runAppMap(project, { command: 'rebuild' })).toMatchObject({ evidenceCount: 3, transitions: 1 });
}, 30000);

it('releases a paused task on checkout without waiting for the step or time budget', async () => {
  const project = workspace.projectRoot;
  execFileSync('git', ['-C', project, 'init', '-q', '-b', 'main']);
  workspace = await readDiscoveryWorkspace(project);
  const explorer = new RobotExplorer('paused', workspace, { scenario: 'guest', buildId: 'demo', scope: 'app', allowAction: [],
    maxSteps: 1, maxNoNew: 1, maxMs: 5000, maxScrolls: 0, maxSamples: 1 });
  const prepare = vi.fn();
  await explorer.run(async (_signal, run) => {
    explorer.control('pause');
    execFileSync('git', ['-C', project, 'symbolic-ref', 'HEAD', 'refs/heads/other']);
    await run({ prepare, settle: vi.fn(), dispatch: vi.fn(), observe: vi.fn(), isOwned: async () => true });
  }, async () => {});
  expect(explorer.snapshot()).toMatchObject({ reason: 'workspace-changed', steps: 0 });
  expect(prepare).not.toHaveBeenCalled();
}, 10000);

it('rejects stale layout, prohibited actions, missing authorization and a lost lease at dispatch', async () => {
  const keys = ['tab'];
  let reads = 0;
  const changed = await exercise(keys, { observe: () => observe(keys, 0, ++reads === 3 ? 8 : 0) });
  expect(changed).toMatchObject({ reason: 'unstable-target', dispatched: [] });
  const rootDir = join(scratch, 'locks');
  const lease = await new EndpointLeaseManager({ rootDir }).acquire('ws://fixture.local/ws');
  try {
    reads = 0;
    const lost = await exercise(keys, { isOwned: lease.isOwned, async observe() {
      if (++reads === 3) await rm(join(rootDir, (await readdir(rootDir))[0]), { recursive: true });
      return observe(keys);
    } });
    expect(lost).toMatchObject({ reason: 'lease-lost', dispatched: [] });
  } finally { await lease.release(); }
  expect(await exercise(['pay-now', 'sendMoney'])).toMatchObject({ dispatched: [], blocked: [{ reason: 'prohibited' }, { reason: 'prohibited' }] });
  expect(await exercise(keys, {}, { allowAction: [] })).toMatchObject({ reason: 'confirmation-required', dispatched: [] });
  expect(await readdir(workspace.projectRoot)).toEqual([]);
});

it('does not dispatch again after an uncertain outcome and records a trace without a transition', async () => {
  const result = await exercise(['tab'], { dispatch: async () => { throw new Error('lost response'); } });
  expect(result).toMatchObject({ reason: 'unknown-outcome', dispatched: ['tab'], attempts: [{ outcome: 'unknown' }] });
  expect(await runAppMap(workspace.projectRoot, { command: 'rebuild' })).toMatchObject({ unknownAttempts: 1, transitions: 0 });
});

it.each([false, true])('requires two consistent new page observations after a settle timeout (moving: %s)', async moving => {
  let opened = false;
  let reads = 0;
  const result = await exercise(['tab'], {
    async dispatch() { opened = true; },
    async settle() { if (opened) throw new PageSettleTimeoutError(); },
    observe: () => opened ? observe(['details'], 0, moving ? ++reads : 0, '/details') : observe(['tab']),
  }, { maxSteps: 1 });
  expect(result).toMatchObject({ dispatched: ['tab'], attempts: [{ outcome: moving ? 'unknown' : 'transition' }] });
});

it('records a popup separately and never schedules covered page controls', async () => {
  let opened = false;
  const keys = ['menu', 'covered'];
  const result = await exercise(keys, {
    async observe() {
      const observation = await observe(opened ? [...keys, 'close'] : keys);
      if (opened) observation.views[0].targets[2].popup = true;
      return observation;
    },
    async dispatch() { opened = true; },
  }, { maxSteps: 1 });
  expect(result).toMatchObject({ dispatched: ['menu'], attempts: [{ outcome: 'popup' }] });
  expect(result.pending).toHaveLength(1);
  expect(await runAppMap(workspace.projectRoot, { command: 'summary' })).toMatchObject({ transitions: 0 });
});

it('bounds lazy list samples and scrolling, retaining unsampled targets', async () => {
  const keys = ['feed', 'row-a', 'row-b'];
  let offset = 0;
  const result = await exercise(keys, { observe: () => observe(offset ? ['feed', 'row-c'] : keys, offset),
    async dispatch(target) { if (target.key === 'feed') offset += 80; } });
  expect(result.dispatched.filter(key => key.startsWith('row'))).toHaveLength(1);
  expect(result.dispatched.filter(key => key === 'feed')).toHaveLength(2);
  expect(result.blocked.map(item => item.reason)).toEqual(expect.arrayContaining(['sample-limit', 'scroll-limit']));
  expect(result.pending).toEqual(expect.arrayContaining([expect.objectContaining({ reason: 'confirmation-required' })]));
});

it('prioritizes navigation deterministically and distinguishes convergence from the step limit', async () => {
  const keys = ['info', 'tabHome', 'menuMain', 'faq'];
  const first = await exercise(keys, {}, { maxNoNew: 2 });
  const second = await exercise([...keys].reverse(), {}, { maxSteps: 2 });
  expect(first.reason).toBe('no-new-items');
  expect(first.dispatched).toEqual(second.dispatched);
  expect([...first.dispatched].sort()).toEqual(['menuMain', 'tabHome']);
  expect(second).toMatchObject({ reason: 'step-budget', steps: 2 });
  expect(second.unattempted).toHaveLength(2);
});

it('keeps model advice isolated, bounded and subordinate to revalidation', async () => {
  const invoke = vi.fn<AiAdapter['invoke']>(async () => ({ text: '', json: { suggestions: [{ ref: 1, kind: 'prioritize' }] } }));
  const adapter = { name: 'fixture', invoke };
  const keys = ['private-key-a', 'private-key-b'];
  const base = { maxSteps: 1, modelBudget: 1 };
  const robot = await exercise(keys, {}, base, adapter);
  await exercise(['only'], {}, { ...base, strategy: 'hybrid' }, adapter);
  expect(invoke).not.toHaveBeenCalled();
  const hybrid = await exercise(keys, {}, { ...base, strategy: 'hybrid' }, adapter);
  expect(hybrid.dispatched).not.toEqual(robot.dispatched);
  expect(hybrid.decisions[0].suggestions[0].evidenceId).toMatch(/^observation-/);
  expect(JSON.stringify(invoke.mock.calls[0])).not.toMatch(/private-key|scaffold|frame|guest|lastOutcome|driver|hitPoint|images/);
  const options = { ...base, strategy: 'agent' as const, modelTimeoutMs: 15 };
  const prohibited = await exercise(['only', 'pay'], {}, options, adapter);
  expect(prohibited.dispatched).toEqual(['only']);
  invoke.mockResolvedValueOnce({ text: '', json: { suggestions: [{ ref: 0, kind: 'visual-review', value: 'canvas' }] } });
  expect(await exercise(keys, {}, { ...options, allowAction: [] }, adapter)).toMatchObject({ dispatched: [], reason: 'confirmation-required' });
  invoke.mockResolvedValueOnce({ text: '', json: { suggestions: [{ ref: 0, kind: 'prioritize', verified: true, x: 10 }] } });
  expect(await exercise(keys, {}, options, adapter)).toMatchObject({ decisions: [{ status: 'invalid' }], dispatched: robot.dispatched });
  invoke.mockRejectedValueOnce(new Error('offline'));
  expect(await exercise(keys, {}, options, adapter)).toMatchObject({ decisions: [{ status: 'unavailable' }], dispatched: robot.dispatched });
  invoke.mockImplementationOnce(() => new Promise(() => {}));
  expect(await exercise(keys, {}, options, adapter)).toMatchObject({ decisions: [{ status: 'timeout' }], dispatched: robot.dispatched });
  let reads = 0;
  expect(await exercise(keys, { observe: () => observe(keys, 0, ++reads === 3 ? 10 : 0) }, options, adapter))
    .toMatchObject({ reason: 'unstable-target', dispatched: [] });
});

it('shares only the authorized outcome category and counts each attempted call toward the model budget', async () => {
  const requests: string[] = [];
  const adapter: AiAdapter = { name: 'fixture', async invoke(request) {
    requests.push(request.prompt);
    expect(request.images).toBeUndefined();
    return { text: '', json: { suggestions: [] } };
  } };
  const options = { strategy: 'agent' as const, modelBudget: 2 };
  const keys = ['first', 'second', 'third'];
  await exercise(keys, {}, options, adapter);
  expect(requests).toHaveLength(2);
  expect(requests.join('')).not.toContain('lastOutcome');
  await exercise(keys, {}, { ...options, shareResults: true }, adapter);
  expect(requests).toHaveLength(4);
  expect(JSON.parse(requests[3]).lastOutcome).toBe('no-change');
  expect(requests.join('')).not.toMatch(/first|second|third|frame|driver|hitPoint|scenario/);
});

it('keeps the current control reference when a previous scroll state queued the same action', async () => {
  const before = await observe(['feed', 'back']);
  const after = await observe(['feed', 'back'], 120);
  let current = before;
  const invoke = vi.fn<AiAdapter['invoke']>(async request => {
    const controls = JSON.parse(request.prompt).frames.at(-1).controls;
    const index = current === before ? 0 : 1;
    return { text: '', json: { suggestions: [{ ref: controls[index].ref, kind: 'prioritize' }] } };
  });
  const result = await exercise(['feed', 'back'], {
    observe: async () => current,
    dispatch: async () => { current = after; },
  }, { strategy: 'agent', shareScreenshots: true, maxSteps: 2, maxSamples: 2 }, { name: 'fixture', invoke });
  expect(result.dispatched).toEqual(['feed', 'back']);
  expect(result.decisions.map(decision => decision.status)).toEqual(['accepted', 'accepted']);
});

it('pairs each visual choice with its current targets and the preceding dispatch, without exposing private keys', async () => {
  const home = await observe(['private-open']);
  const menu = await observe(['private-left', 'private-right'], 0, 40, 'scaffold:menu');
  menu.frameId = 'menu';
  menu.views[0].targets[1].visibleRegion!.x = 80;
  menu.views[0].targets[1].bounds!.x = 80;
  menu.views[0].targets[1].hitPoint!.x = 100;
  const allowAction = [home, menu].flatMap(frame => frame.views[0].targets.map(target => target.actions[0].id));
  let current = home;
  const invoke = vi.fn<AiAdapter['invoke']>(async request => {
    const { frames } = JSON.parse(request.prompt);
    const control = frames.at(-1).controls.find((item: { region: { x: number } }) => item.region.x === 80);
    return { text: '', json: { suggestions: [{ ref: control?.ref ?? 0, kind: 'prioritize' }] } };
  });
  const result = await exercise(['private-open'], {
    observe: async () => current,
    capture: async observation => ({ viewId: 'main', png: Buffer.from(observation.frameId === 'menu' ? '89504e470d0a1a0a02' : '89504e470d0a1a0a01', 'hex') }),
    dispatch: async () => { current = menu; },
  }, { strategy: 'agent', allowAction, maxSteps: 2, shareScreenshots: true }, { name: 'fixture', invoke });
  expect(result.dispatched).toEqual(['private-open', 'private-right']);
  expect(result.decisions).toMatchObject([{ images: 1, status: 'accepted' }, { images: 2, status: 'accepted' }]);
  const [request] = invoke.mock.calls[1];
  expect(request.images?.map(image => image.data.at(-1))).toEqual([1, 2]);
  expect(JSON.parse(request.prompt).frames[0].controls[0].selected).toBe(true);
  expect(request.prompt).not.toMatch(/private-|scaffold|hitPoint/);
  expect(JSON.stringify(result)).not.toContain('before.png');
});
