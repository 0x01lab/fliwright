import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { appMapContextKey, DiscoveryOverlay, readDiscoveryWorkspace, runAppMap, serializeAppMap, type AppMap, type AppMapRequest } from '../src/index.js';
import { discoveryFixture } from './fixtures/discovery.js';
import { appMapCoverage } from '../src/AppMapCoverage.js';
import { parseTrace } from '../src/AppMapTrace.js';
import { baseline, mainContext, mapChanges, wallet, workingMap } from './fixtures/living-app-map.js';

let scratch: string;
let project: string;
let root: string;
let runtime: string;
const git = (...args: string[]) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim();
const run = (request: AppMapRequest) => runAppMap(project, request);
const preview = (...selection: string[]) => run({ command: 'preview', selection });
const approve = (previewId: string) => run({ command: 'approve', previewId, approved: true });
const surface = 'surfaces/assets.json';

beforeEach(async () => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), 'living-map-')));
  project = join(scratch, 'project');
  root = join(project, '.fliwright/app-map');
  runtime = join(scratch, 'runtime');
  vi.stubEnv('FLIWRIGHT_RUNTIME_ROOT', runtime);
  await mkdir(project);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(scratch, { recursive: true, force: true });
});

async function writeMap(map: AppMap) {
  for (const [path, content] of Object.entries(serializeAppMap(map))) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }
}

async function init() {
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'map@example.invalid');
  git('config', 'user.name', 'Map');
  git('config', 'commit.gpgsign', 'false');
  await writeMap(baseline);
  git('add', '.');
  git('commit', '-qm', 'baseline');
}

async function seed() {
  const workspace = await readDiscoveryWorkspace(project);
  const context = { projectId: project, worktreeId: project, mode: 'blackbox', version: workspace.version } as const;
  const overlay = new DiscoveryOverlay();
  for (const change of Object.values(mapChanges)) overlay.record(context, change);
  const partition = join(runtime, 'discovery', appMapContextKey(context));
  await mkdir(partition, { recursive: true });
  await writeFile(join(partition, 'overlay.json'), JSON.stringify(overlay.snapshot()));
  return partition;
}

it('rebuilds a branching, cyclic trace with no candidate edges, stale verification or discarded proposals', async () => {
  const { catalog, observations: { member, history }, trace } = discoveryFixture;
  const bundle = { schemaVersion: 1, catalog: { ...catalog, targets: [...catalog.targets, { id: 'back', surfaceId: 'history' }],
    actions: [...catalog.actions, { id: 'back.tap', targetId: 'back', kind: 'tap' }] }, observations: [member,
    { ...history, targets: [{ targetId: 'back', actions: [{ actionId: 'back.tap', availability: 'available' }] }] },
    { ...history, id: 'deposit', surfaceId: 'deposit' }, { ...history, id: 'other', surfaceId: 'other' }],
    trace: { ...trace, source: 'test', attempts: [...trace.attempts,
      { id: 'go', actionId: 'deposit.tap', beforeId: member.id, afterId: 'deposit', outcome: 'transition' },
      { id: 'back', actionId: 'back.tap', beforeId: history.id, afterId: member.id, outcome: 'transition' }] } };
  const path = join(scratch, 'trace.json');
  await writeFile(path, JSON.stringify(bundle));
  const rebuild = () => run({ command: 'rebuild', trace: path });
  const first = await rebuild();
  expect(first).toMatchObject({ surfaces: 4, transitions: 3, missingScreenshots: 3, unknownAttempts: 1 });
  expect(await rebuild()).toEqual(first);
  expect(await run({ command: 'rebuild' })).toEqual(first);
  expect(await run({ command: 'surfaces' })).toMatchObject({ surfaces: expect.arrayContaining([expect.objectContaining({ id: 'assets', verified: false })]) });
  const route = (to: string, buildId?: string) => run({ command: 'path', from: 'history', to, buildId });
  expect(await route('deposit')).toMatchObject({ steps: [{ actionId: 'back.tap' }, { actionId: 'deposit.tap' }] });
  expect(await route('deposit', 'build-2')).toMatchObject({ reason: 'no-observed-path' });
  expect(await route('other')).toMatchObject({ reason: 'no-observed-path' });
  expect(await route('earn')).toMatchObject({ reason: 'unknown-or-retired-surface' });
  const changes = await run({ command: 'changes' });
  if (!('pending' in changes)) throw new Error('Missing changes');
  const edge = changes.pending.find(change => change.after.kind === 'transition')!;
  const snapshot = await run({ command: 'snapshot' });
  if (!('contextKey' in snapshot && 'transitions' in snapshot)) throw new Error('Missing projection');
  expect(snapshot.surfaces).toHaveLength(4);
  expect(snapshot.transitions).toHaveLength(3);
  expect(snapshot.overlayRevision).toBe(changes.overlayRevision);
  for (const command of ['preview', 'discard'] as const) {
    expect(await run({ command, selection: [edge.id], contextKey: 'other' })).toMatchObject({ reason: 'stale-preview' });
  }
  expect(await preview(edge.id)).toMatchObject({ reason: 'missing-dependency' });
  await run({ command: 'discard', selection: [edge.id] });
  expect(await rebuild()).toMatchObject({ discardedCount: 1, transitions: 2 });
  expect(await readdir(project)).toEqual([]);
  const directory = join(runtime, 'discovery');
  await rm(join(directory, (await readdir(directory))[0], `${edge.evidenceIds[0]}.json`));
  expect(await run({ command: 'rebuild' })).toMatchObject({ missingEvidence: edge.evidenceIds, discardedCount: 1 });
  expect(await route('deposit')).toMatchObject({ status: 'unavailable' });
  expect(await run({ command: 'status' })).toMatchObject({ git: { reason: 'no-git' } });
  expect(await rebuild()).toMatchObject({ discardedCount: 1, transitions: 2 });
}, 15000);

it('requires exact byte, worktree and branch approval and preserves unrelated edits, refs and index', async () => {
  await init();
  await seed();
  await writeMap(workingMap);
  const annotation = join(root, 'annotations/assets.json');
  git('add', annotation);
  const index = git('write-tree');
  const head = git('rev-parse', 'HEAD');
  const plan = await preview('rename');
  if (!('previewId' in plan)) throw new Error(JSON.stringify(plan));
  const other = join(scratch, 'other');
  git('worktree', 'add', '--detach', other, head);
  expect(await runAppMap(other, { command: 'summary' })).toMatchObject({ pendingCount: 0 });
  git('switch', '-c', 'next');
  expect(await approve(plan.previewId)).toMatchObject({ reason: 'stale-preview' });
  git('switch', 'main');
  const edited = `${await readFile(annotation, 'utf8')}\n`;
  await writeFile(annotation, edited);
  expect(await approve(plan.previewId)).toMatchObject({ reason: 'stale-preview' });
  const fresh = await preview('rename');
  if (!('previewId' in fresh)) throw new Error('Missing preview');
  const [result, retry] = await Promise.all([approve(fresh.previewId), approve(fresh.previewId)]);
  expect(result).toMatchObject({ status: 'applied', files: [{ path: surface }] });
  expect(JSON.stringify(retry)).toEqual(JSON.stringify(result));
  expect(await readFile(annotation, 'utf8')).toBe(edited);
  expect(git('write-tree')).toBe(index);
  expect(git('rev-parse', 'HEAD')).toBe(head);
  expect(await run({ command: 'summary' })).toMatchObject({ pendingCount: 4 });
  expect(await preview('edge')).toMatchObject({ reason: 'missing-dependency' });
  expect(await preview('edge', 'entry', 'earn')).toMatchObject({ status: 'ready' });
  expect(await preview('retire')).toMatchObject({ reason: 'retirement-review' });
}, 20000);

it('recovers a partial transaction, preserving conflicting user edits until resolved', async () => {
  await writeMap(baseline);
  await seed();
  const plan = await preview('entry', 'earn', 'edge');
  if (!('previewId' in plan) || !('contextKey' in plan)) throw new Error('Missing preview');
  const { digest } = await import('../src/LivingAppMap.js');
  const journal = join(runtime, 'discovery', `review-${digest([project, project])}.json`);
  const token = 'e49ac0ce-4786-4209-9528-1074175b0b55';
  await writeFile(journal, JSON.stringify({ ...plan, attempted: 2, token }));
  const staging = join(root, `${plan.files[2].path}.${token}.tmp`);
  await mkdir(dirname(staging), { recursive: true });
  await writeFile(staging, plan.files[2].after!);
  const [first, second] = plan.files;
  await writeFile(join(root, first.path), first.after!);
  const changed = join(root, second.path);
  await writeFile(changed, 'manual edit');
  await expect(approve(plan.previewId)).rejects.toThrow(/external edits preserved/);
  await expect(readFile(staging)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await readFile(join(root, first.path), 'utf8')).toBe(first.before);
  expect(await readFile(changed, 'utf8')).toBe('manual edit');
  await expect(preview('rename')).rejects.toThrow(/recovery required/);
  await rm(changed);
  expect(await approve(plan.previewId)).toMatchObject({ status: 'applied' });
  expect(await run({ command: 'summary' })).toMatchObject({ transitions: 1, pendingCount: 2 });
  expect(await run({ command: 'path', from: 'assets', to: 'earn' })).toMatchObject({ reason: 'missing-local-evidence' });
});

it('blocks escaped paths, mixed shards, conflict markers and dangling references after textual merges', async () => {
  await seed();
  await writeMap({ ...baseline, entities: [...baseline.entities, { ...mapChanges.addEntry.after, id: 'private', origin: 'whitebox' }] });
  expect(await preview('entry')).toMatchObject({ reason: 'mode-restricted-shard' });
  expect(JSON.stringify(await run({ command: 'changes' }))).not.toContain('private');
  await writeFile(join(root, surface), '<<<<<<< HEAD\n[]');
  await expect(preview('rename')).rejects.toThrow(/conflict.*assets.json/);
  await rm(join(root, surface));
  await expect(preview('rename')).rejects.toThrow(/Unresolved App Map reference/);
  await symlink(scratch, join(root, 'transitions'));
  await expect(preview('rename')).rejects.toThrow(/link/);
});

it('separates Git working status, merge base, exact endpoints, history and shallow or unrelated branches', async () => {
  git('init', '-q', '-b', 'main');
  expect(await run({ command: 'diff' })).toMatchObject({ reason: 'unborn-head' });
  await init();
  const base = git('rev-parse', 'HEAD');
  git('tag', 'v1');
  git('branch', 'feature');
  await writeMap(workingMap);
  git('commit', '-qam', 'main edit');
  git('switch', 'feature');
  await writeMap({ ...baseline, entities: [wallet, ...baseline.entities.slice(1)] });
  git('commit', '-qam', 'rename');
  const head = git('rev-parse', 'HEAD');
  git('mv', '.fliwright/app-map/states/assets.json', '.fliwright/app-map/states/history.json');
  await rm(join(root, 'interactions/assets.json'));
  await writeFile(join(root, surface), serializeAppMap(baseline)[surface]);
  await writeFile(join(root, 'surfaces/earn.json'), '[{"id":"earn","name":"Earn"}]');
  const dirty = git('status', '--porcelain');
  const diff = await run({ command: 'diff' });
  expect(diff).toMatchObject({ to: 'worktree', files: expect.arrayContaining(['R ', ' D', ' M', '??'].map(status => expect.objectContaining({ status }))) });
  for (const comparison of [{ base: 'main', head: 'HEAD' }, { from: 'v1', to: head }]) {
    expect(await run({ command: 'diff', comparison })).toMatchObject({ from: base, to: head,
      changes: [{ key: 'surface/assets', changes: ['renamed', 'layout-incomparable'] }] });
  }
  expect(await run({ command: 'history', surface: 'assets' })).toMatchObject({ history: [{ commit: head }, { commit: base }] });
  expect(git('status', '--porcelain')).toBe(dirty);
  const shallow = join(scratch, 'shallow');
  git('clone', '-q', '--depth', '1', pathToFileURL(project).href, shallow);
  expect(await runAppMap(shallow, { command: 'diff', comparison: { base, head } })).toMatchObject({ reason: 'shallow-history' });
  const unrelated = git('commit-tree', git('rev-parse', 'HEAD^{tree}'), '-m', 'unrelated');
  expect(await run({ command: 'diff', comparison: { base: unrelated, head } })).toMatchObject({ reason: 'no-common-ancestor' });
}, 20000);

it('attributes a verified path only to its attempts within an imported multi-action trace', () => {
  const { catalog, observations: { member, history }, trace } = discoveryFixture;
  const parsed = parseTrace({ schemaVersion: 1, catalog, observations: [member, history,
    { ...history, id: 'deposit', surfaceId: 'deposit' }], trace: { ...trace, attempts: [...trace.attempts,
      { id: 'other', actionId: 'deposit.tap', beforeId: member.id, afterId: 'deposit', outcome: 'transition' }] } });
  const verification = { buildId: 'build-1', scenarioId: 'member', runId: 'test-run', surfaceId: 'assets',
    status: 'locally-verified' as const, evidenceIds: [parsed.evidenceId],
    steps: [{ evidenceId: parsed.evidenceId, attemptId: 'attempt-history' }] };
  const report = (target: string) => appMapCoverage(mainContext, baseline, [], {
    traces: [parsed], observations: new Map(), tests: [verification],
  }, { target })[0];
  expect(report('assets.history').locallyVerified).toBe(1);
  expect(report('assets.deposit')).toMatchObject({ locallyVerified: 0, tests: [] });
});

it('keeps an observed build’s coverage baseline when a later retirement is approved in the same worktree', async () => {
  await init();
  const partition = await seed();
  const { catalog, observations: { member, history }, trace } = discoveryFixture;
  const input = join(scratch, 'evidence.json');
  await writeFile(input, JSON.stringify({ schemaVersion: 1, catalog, observations: [member, history], trace }));
  await run({ command: 'rebuild', trace: input });
  const coverage = async (buildId: string) => {
    const result = await run({ command: 'coverage', buildId });
    if (!('groups' in result && 'pages' in result.groups[0])) throw new Error('Missing coverage');
    return result.groups[0];
  };
  const before = await coverage('build-1');
  const plan = await run({ command: 'preview', selection: ['retire'], confirmRetirement: true });
  if (!('previewId' in plan)) throw new Error('Missing retirement preview');
  expect(await approve(plan.previewId)).toMatchObject({ status: 'applied' });
  expect(await coverage('build-1')).toMatchObject({ pages: before.pages, basis: before.basis, review: { retired: [] } });
  expect(await coverage('build-2')).toMatchObject({ pages: { denominator: 1 }, review: { retired: ['surface/history'] } });
  await rm(join(partition, 'overlay.json'));
  await run({ command: 'rebuild' });
  expect((await coverage('build-1')).pages).toEqual(before.pages);
}, 30000);

it('keeps versioned coverage and review evidence separate across retirement, branch changes and rebuilds', async () => {
  await init();
  const { catalog, observations: { member, history }, trace } = discoveryFixture;
  const input = join(scratch, 'evidence.json');
  const bundle = { schemaVersion: 1, catalog, observations: [member, history], trace: { ...trace, source: 'test' } };
  await writeFile(input, JSON.stringify(bundle));
  const rebuild = () => run({ command: 'rebuild', trace: input });
  const coverage = () => run({ command: 'coverage', buildId: 'build-1', scenarios: ['member'] });
  await rebuild();
  const original = await coverage();
  expect(original).toMatchObject({ groups: [{ pages: { numerator: 2, denominator: 2 }, targets: { numerator: 1, denominator: 9 },
    actions: { numerator: 1, denominator: 10 }, unknown: [{ actionId: 'canvas.tap' }], locallyVerified: 0,
    branches: { denominator: 0, message: '暂无基准' }, review: { impactedTests: ['deposit', 'withdraw'] } }] });
  expect(await run({ command: 'coverage', scenarios: ['guest'] })).toMatchObject({ groups: [{
    actions: { numerator: 0, denominator: 10 }, pages: { numerator: 0, denominator: 2 } }] });
  const workspace = await readDiscoveryWorkspace(project);
  const key = appMapContextKey({ projectId: project, worktreeId: project, mode: 'blackbox', version: workspace.version });
  await rm(join(runtime, 'discovery', key, 'overlay.json'));
  await rebuild();
  await rebuild();
  expect(await coverage()).toEqual(original);
  git('switch', '-c', 'second');
  await seed();
  const query = { buildId: 'build-2', scenarios: ['guest'] };
  for (const command of ['status', 'coverage'] as const) {
    expect(await run({ command, ...query })).toMatchObject({ groups: [{ locallyVerified: 0, review: {
      stale: expect.arrayContaining(['surface/assets']), removalCandidates: ['surface/history'], retired: [],
      pending: expect.arrayContaining(['retire']), impactedTests: ['deposit', 'withdraw'] } }] });
  }
  expect(await run({ command: 'coverage', ...query })).toMatchObject({ groups: [{ pages: { numerator: 0, denominator: 2 } }] });
  const plan = await run({ command: 'preview', selection: ['retire'], confirmRetirement: true });
  if (!('previewId' in plan)) throw new Error('No retirement preview');
  await approve(plan.previewId);
  expect(await run({ command: 'coverage', ...query })).toMatchObject({ groups: [{ pages: { denominator: 1 },
    review: { removalCandidates: [], retired: ['surface/history'] }, locallyVerified: 0 }] });
  const shard = await readFile(join(root, 'surfaces/history.json'), 'utf8');
  expect(shard).not.toMatch(/evidence|trace-|device|credential|secret|element-|frame-|artifact|input/i);
  git('commit', '-qam', 'retire history');
  git('switch', 'main');
  expect(await coverage()).toEqual(original);
}, 60000);
