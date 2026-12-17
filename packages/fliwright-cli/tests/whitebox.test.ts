import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { associateSource, discoverInteractions, serializeAppMap, type SourceIndex } from '@fliwright/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WebSocketServer } from 'ws';
import { executeCli } from '../dist/index.js';

const agentArgs = (file: string) => ['--agent', 'custom-cli', '--agent-command', process.execPath, '--agent-arg', file];
const trusted = ['--mode', 'whitebox', '--trust-project'];
const asset = `class AssetCard {
  final VoidCallback? onTap;
  AssetCard({super.key, this.onTap});
  Widget build(context) => InkWell(key: const Key('card-body'), onTap: onTap);
}`;
const home = `class Home {
  Widget build(context) => Scaffold(key: const Key('home'), body:
    AssetCard(key: const ValueKey('asset'), onTap: enabled ? openCard : null));
  void openCard() {
    if (isVerified) { Navigator.pushNamed(context, '/withdraw'); }
    else { Navigator.pushNamed(context, '/verify'); }
  }
}
void main() => throw StateError('business code must not execute');`;
let scratch: string;
let cwd: string;
let runtime: string;
beforeEach(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'discovery-access-'));
  cwd = join(scratch, 'project');
  runtime = join(scratch, 'runtime');
  vi.stubEnv('FLIWRIGHT_RUNTIME_ROOT', runtime);
  vi.stubEnv('FLIWRIGHT_SESSION', '');
  await mkdir(join(cwd, 'lib'), { recursive: true });
  await writeFile(join(cwd, 'lib/card.dart'), asset);
  await writeFile(join(cwd, 'lib/home.dart'), home);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(scratch, { recursive: true, force: true });
});
async function cli(...args: string[]) {
  const result = await executeCli([...args, '--cwd', cwd, '--json']);
  const body = JSON.parse(result.stdout);
  if (!body.ok) throw new Error(JSON.stringify(body.error));
  return body.data;
}
function view(surface: string, keys: string[], disabled = false) {
  const bounds = { x: 0, y: 0, width: 100, height: 50 };
  return { protocolVersion: 1, frameId: 'fixture', views: [{ viewId: '0', viewport: { ...bounds, width: 375, height: 800 },
    targets: keys.map(key => ({ identityKind: 'key', identity: [key, 'card-body'], surface, widgetType: 'InkWell', key: 'card-body',
      bounds, visibleRegion: bounds, hitPoint: { x: 50, y: 25 }, actions: [{ kind: 'tap', evidence: 'widget-binding',
        availability: disabled ? 'blocked' : 'available', ...(disabled && { reason: 'disabled' }) }] })) }] };
}

it('rejects missing access before launching Dart, connecting or preparing a scenario', async () => {
  const dart = join(scratch, 'dart');
  await writeFile(dart, '#!/bin/sh\ntouch "$FLIWRIGHT_RUNTIME_ROOT"\nexit 1\n', { mode: 0o755 });
  vi.stubEnv('PATH', `${scratch}:${process.env.PATH}`);
  for (const args of [['discover', 'index'], ['app', 'discover'], ['map', 'impact', '--base', 'main'],
    ['explore', 'start', '--scenario', 'guest', '--build-id', 'build']]) {
    await expect(cli(...args, '--mode', 'whitebox')).rejects.toThrow('DISCOVERY_MODE_DENIED');
  }
  await expect(cli('discover', 'index', '--mode', 'blackbox', '--trust-project')).rejects.toThrow('DISCOVERY_MODE_DENIED');
  expect(await readdir(scratch)).toEqual(['dart', 'project']);
});

it('retains guards, dynamic outcomes, forwarding, instance identity, ambiguity and disabled observations', async () => {
  const file = join(cwd, 'lib/rows.dart');
  const rows = `class RowList {
    Widget build(context) => Column(children: [
      if (visible) AssetCard(key: ValueKey('row-$id'), onTap: ready ? open : null),
      TextButton(key: Key('first'), onPressed: () => showDialog(context: context)),
      TextButton(key: Key('first'), onPressed: () => showMenu(context: context)),
      TextButton(key: Key('hidden'), onPressed: () => setState(() {})),
      TextButton(key: Key('other'), onPressed: unresolved),
      TextButton(key: Key('alternate'), onPressed: enabled ? show : edit),
      TextButton(key: Key('routes'), onPressed: () => Navigator.pushNamed(context, active ? '/a' : '/b')),
    ]);
    void show() => showDialog(context: context);
    void edit() => setState(() {});
    void open() => Navigator.pushNamed(context, remoteConfig.route);
  }`;
  await writeFile(file, rows);
  const index: SourceIndex = await cli('discover', 'index', ...trusted, '--build-id', 'unrelated');
  expect(index.version).toBe('uncertain');
  expect(index.candidates.flatMap(item => item.branches.map(branch => branch.kind))).toEqual(
    expect.arrayContaining(['dialog', 'menu', 'state-change', 'navigation', 'unknown']));
  const row = index.candidates.find(item => item.key === 'row-*')!;
  expect(row).toMatchObject({ widget: 'AssetCard', parameter: 'onTap', path: 'lib/rows.dart', conditions: ['visible', 'ready'],
    bindings: [{ widget: 'InkWell' }, { widget: 'AssetCard' }], branches: [{ kind: 'unknown', reference: 'open' }] });
  expect(index.candidates.find(item => item.key === 'alternate')?.branches).toMatchObject([
    { kind: 'dialog', conditions: ['enabled'] }, { kind: 'state-change', conditions: ['!(enabled)'] }]);
  expect(index.candidates.find(item => item.key === 'routes')?.branches).toMatchObject([
    { destinationHint: '/a', conditions: ['active'] }, { destinationHint: '/b', conditions: ['!(active)'] }]);
  expect(row.branches[0].destinationHint).toBeUndefined();
  const observation = await discoverInteractions(async () => view('/rows', ['row-A', 'row-B', 'first'], true));
  const catalog = associateSource(observation, index);
  const instances = catalog.associations!.filter(item => item.candidateId === row.id);
  expect(new Set(instances.map(item => item.branches[0].instanceId)).size).toBe(2);
  expect(catalog.associations!.filter(item => item.status === 'needs-review')).toHaveLength(2);
  expect(catalog.associations!.some(item => item.status === 'scenario-required' && !item.actionId)).toBe(true);
  expect(catalog.views[0].targets[0].actions[0]).toMatchObject({ availability: 'blocked', reason: 'disabled' });
  await writeFile(file, `\n\n${rows}`);
  const next: SourceIndex = await cli('discover', 'index', ...trusted);
  expect(next.candidates.find(item => item.key === 'row-*')).toMatchObject({ id: row.id, line: row.line + 2 });
  expect(next.revision).not.toBe(index.revision);
}, 60000);

it('indexes workspace route registrations, nested paths, guarded tab callbacks and fallback handlers', async () => {
  await rm(join(cwd, 'lib'), { recursive: true });
  await writeFile(join(cwd, 'pubspec.yaml'), `name: fixture\nworkspace: ['apps/mobile', 'packages/*']\n`);
  for (const member of ['apps/mobile', 'apps/unused', 'packages/feature']) {
    await mkdir(join(cwd, member, 'lib'), { recursive: true });
    await writeFile(join(cwd, member, 'pubspec.yaml'), `name: ${member.split('/')[1]}\n`);
  }
  await writeFile(join(cwd, 'apps/unused/lib/broken.dart'), 'class Invalid {');
  await writeFile(join(cwd, 'apps/mobile/lib/main.dart'), `
    const protectedTab = 1;
    final router = GoRouter(routes: [
      StatefulShellRoute.indexedStack(builder: (_, state, shell) => Main(shell: shell), branches: [
        StatefulShellBranch(routes: [GoRoute(path: '/home', name: 'home', builder: (_, state) => Home())]),
        StatefulShellBranch(routes: [...featureRoutes]),
      ]),
      for (final route in extras) if (route is GoRoute && route.path != '/home') route,
      ...settings(),
      if (debug) GoRoute(path: '/debug', builder: (_, state) => Debug()),
      GoRoute(path: '/old', redirect: (_, state) => '/home'),
      GoRoute(path: dynamicPath(), builder: (_, state) => Dynamic()),
      ...recursive,
    ]);
    final recursive = [...recursive];
    class MainState extends State<Main> {
      Widget build(context) => NavigationBar(onDestinationSelected: (index) => select(context, index), destinations: [
        NavigationDestination(key: Key('tab_home')), NavigationDestination(key: Key('tab_feature'))]);
      void select(context, int index) {
        if (index == protectedTab && !authenticated) { unawaited(context.push('/login')); return; }
        widget.shell.goBranch(index);
      }
    }
  `);
  const feature = join(cwd, 'packages/feature/lib/routes.dart');
  await writeFile(feature, `
    class Paths { static const root = '/feature'; static const children = [
      GoRoute(path: ':id', name: 'details', builder: (_, state) => Details()),
    ]; }
    final featureRoutes = [GoRoute(path: Paths.root, name: 'feature', builder: (_, state) => Feature(), routes: Paths.children)];
    final extras = [GoRoute(path: '/home', builder: (_, state) => Other()), GoRoute(path: '/login', builder: (_, state) => Login())];
    List<RouteBase> settings() { return [GoRoute(path: '/settings', builder: (_, state) => Settings())]; }
    final unused = [GoRoute(path: '/unused', builder: (_, state) => Other())];
    class Feature { Widget build(context) => GestureDetector(key: Key('link'), onTap: handler ?? () => context.pushNamed('details')); }
  `);
  const index: SourceIndex = await cli('discover', 'index', ...trusted);
  expect(index).toMatchObject({ roots: ['apps/mobile/lib', 'packages/feature/lib'], fileCount: 2, incomplete: [] });
  expect(index.unresolvedRoutes).toHaveLength(2);
  expect(index.routes.map(item => item.location)).toEqual(['/home', '/feature', '/feature/:id', '/login', '/settings', '/debug', '/old']);
  expect(index.routes.at(-2)).toMatchObject({ conditions: ['debug'] });
  expect(index.routes.at(-1)).toMatchObject({ kind: 'redirect' });
  const binding = (key: string) => index.candidates.find(item => item.key === key)!;
  expect(binding('tab_home').branches).toMatchObject([{ destinationHint: '/home', destinationName: 'home', interaction: 'branch-switch' }]);
  expect(binding('tab_home').branches[0].directNavigation).toBeUndefined();
  expect(binding('tab_feature').branches).toMatchObject([
    { destinationHint: '/login', conditions: ['index == protectedTab && !authenticated'] },
    { destinationHint: '/feature', conditions: ['!(index == protectedTab && !authenticated)'] },
  ]);
  expect(binding('link').branches).toMatchObject([{ kind: 'unknown', conditions: ['handler != null'] },
    { destinationHint: '/feature/:id', conditions: ['handler == null'] }]);
  expect(binding('link').surfaces).toContain('feature');
  await writeFile(feature, 'class Feature {}');
  expect((await cli('discover', 'index', ...trusted)).revision).not.toBe(index.revision);
}, 60000);

it('only resolves a direct fallback when every construction omits the immutable forwarded callback', async () => {
  const file = join(cwd, 'lib/home.dart');
  const source = `
    class BannerBar extends StatelessWidget {
      const BannerBar({this.onHelp});
      final VoidCallback? onHelp;
      Widget build(context) => GestureDetector(key: Key('help'), onTap: onHelp ?? () => context.push('/help'));
    }
    class Landing extends StatefulWidget {
      const Landing({this.onHelp});
      final VoidCallback? onHelp;
    }
    class LandingState extends State<Landing> {
      Widget build(context) => BannerBar(onHelp: widget.onHelp);
    }
    final page = const Landing();`;
  const branches = async (code: string) => {
    await writeFile(file, code);
    const index: SourceIndex = await cli('discover', 'index', ...trusted);
    return index.candidates.find(item => item.key === 'help')!.branches;
  };
  expect(await branches(source)).toMatchObject([{ destinationHint: '/help', directNavigation: true, conditions: [] }]);
  for (const invalid of [source + 'final other = Landing(onHelp: mutate);', source + 'final make = BannerBar.new;',
    source + 'class Other extends BannerBar {}', source.replace('this.onHelp', 'this.onHelp = mutate'),
    source.replace('build(context)', 'build(context, onHelp)'), source.replace('widget.onHelp', 'other.onHelp')]) {
    expect(await branches(invalid)).toMatchObject([{ conditions: ['onHelp != null'] }, { conditions: ['onHelp == null'] }]);
  }
}, 60000);

it('rejects escaping and symlinked Dart workspace members', async () => {
  await writeFile(join(cwd, 'pubspec.yaml'), 'workspace: [../outside]');
  await expect(cli('discover', 'index', ...trusted)).rejects.toThrow();
  await symlink(scratch, join(cwd, 'outside'), 'dir');
  await writeFile(join(cwd, 'pubspec.yaml'), 'workspace: [outside]');
  await expect(cli('discover', 'index', ...trusted)).rejects.toThrow();
}, 60000);

it('builds an offline inventory and validates isolated source review before granting a plan ID', async () => {
  await writeFile(join(cwd, 'fliwright.config.ts'), `export default {scenarios:{guest:{name:'guest',layers:[{kind:'auth',state:'guest'}]}}}`);
  const command = ['explore', 'plan', ...trusted, '--diagnostics', 'false'];
  const draft = await cli(...command);
  expect(draft).toMatchObject({ status: 'awaiting-review', scenarios: [{ name: 'guest', auth: 'guest' }] });
  expect(draft.pages).toHaveLength(2);
  const handoff = ['explore', 'handoff', ...trusted, '--limit', '1'];
  await expect(cli('explore', 'handoff', '--mode', 'blackbox')).rejects.toThrow('DISCOVERY_MODE_DENIED');
  const first = await cli(...handoff);
  expect(first.summary).toMatchObject({ planId: null, candidates: 2, visited: 0, unassigned: 2, nextOffset: 1 });
  const second = await cli(...handoff, '--offset', '1');
  expect(second.summary).toMatchObject({ snapshotId: first.summary.snapshotId, nextOffset: null });
  const batches = [first, second].map(item => JSON.parse(item.prompt.split('Fliwright JSON\n')[1]));
  expect(batches.flatMap(batch => batch.entries.map((entry: { id: string }) => entry.id))).toEqual(draft.entries.map((entry: { id: string }) => entry.id));
  const entryId = draft.entries[0].id;
  const review = { revision: draft.revision, steps: [{ entryId, scenario: 'guest', name: 'Review' }] };
  const subset = await cli(...command, '--review', JSON.stringify(review));
  const partial = await cli('map', 'plan', ...trusted, '--plan-id', subset.planId);
  expect(partial.map.coverage).toEqual({ candidates: 2, pages: 2, plannedPages: 1, entries: 2, scheduled: 1, excluded: 0, unassigned: 1 });
  expect(partial.map.pages).toEqual(expect.arrayContaining([
    expect.objectContaining({ status: 'unassigned', planned: 0 }),
    expect.objectContaining({ status: 'unobserved', planned: 1 }),
  ]));
  const groups = draft.pages.map(({ id }: { id: string }) => ({ name: id, pageIds: [id], reason: 'shared', surface: 'widget:AccountPage' }));
  await expect(cli(...command, '--review', JSON.stringify({ ...review, groups }))).rejects.toThrow('Ambiguous page surface');
  const embedded = await cli(...command, '--review', JSON.stringify({ ...review, groups: [groups[0]] }));
  expect(embedded.pages[0].aliases).toContain('widget:AccountPage');
  await expect(cli(...command, '--review', JSON.stringify({ ...review, revision: 'stale' }))).rejects.toThrow('revision changed');
  await expect(cli(...command, '--review', JSON.stringify({ ...review, steps: [...review.steps, ...review.steps] }))).rejects.toThrow('Invalid plan entry');
  await expect(cli('explore', 'plan', '--mode', 'blackbox')).rejects.toThrow('DISCOVERY_MODE_DENIED');
  const adapter = join(scratch, 'planner.mjs');
  await writeFile(adapter, `import {readFileSync} from 'node:fs';
    const request = JSON.parse(readFileSync(0, 'utf8'));
    const {pages, entries} = JSON.parse(request.prompt);
    if (!entries[0].code.includes('AssetCard') || process.env.FLIWRIGHT_RUNTIME_ROOT) process.exit(1);
    console.log(JSON.stringify({groups:[{name:'Account',pageIds:pages.map(p=>p.id),reason:'test aliases'}],
      steps:[{entryId:entries[0].id,scenario:'guest',name:'Open card'}]}));`);
  vi.stubEnv('FLIWRIGHT_AI_PROVIDER', 'custom-cli');
  vi.stubEnv('FLIWRIGHT_AI_COMMAND', join(scratch, 'must-not-run'));
  await expect(cli(...command, '--share-source')).rejects.toThrow('--agent');
  const plan = await cli(...command, '--share-source', ...agentArgs(adapter));
  expect(plan).toMatchObject({ status: 'ready', unassigned: [draft.entries[1].id] });
  const report = await cli('map', 'plan', ...trusted, '--plan-id', plan.planId);
  expect(report.map).toMatchObject({ visited: 0, coverage: { candidates: 2, pages: 1, plannedPages: 1 },
    pages: [{ name: 'Account', status: 'unobserved' }], steps: [{ status: 'unobserved' }] });
  expect((await cli('map', 'summary', ...trusted)).transitions).toBe(0);
  await expect(cli('map', 'plan', '--mode', 'blackbox', '--plan-id', plan.planId)).rejects.toThrow('DISCOVERY_MODE_DENIED');
  await expect(cli('explore', 'start', ...trusted, '--plan-id', plan.planId, '--build-id', 'old', '--scenario', 'guest')).rejects.toThrow('PLAN_STALE');
}, 60000);

it('validates Agent responses against the exact snapshot, batch, scenario and caller permissions', async () => {
  await writeFile(join(cwd, 'fliwright.config.ts'), `export default {scenarios:{guest:{name:'guest',layers:[]}}}`);
  const adapter = join(scratch, 'review.mjs');
  vi.stubEnv('FLIWRIGHT_AI_PROVIDER', 'custom-cli');
  vi.stubEnv('FLIWRIGHT_AI_COMMAND', join(scratch, 'must-not-run'));
  const command = ['explore', 'review', ...trusted, ...agentArgs(adapter), '--limit', '1'];
  await expect(cli(...command)).rejects.toThrow('share-results');
  await expect(cli('explore', 'review', '--mode', 'blackbox', '--share-results')).rejects.toThrow('DISCOVERY_MODE_DENIED');
  await writeFile(adapter, `import { readFileSync } from 'node:fs';
    const {summary,entries} = JSON.parse(JSON.parse(readFileSync(0, 'utf8')).prompt);
    if (!entries[0].code.includes('AssetCard')) process.exit(1);
    console.log(JSON.stringify({snapshotId:summary.snapshotId,planId:null,findings:[],unresolved:[],
      review:{revision:summary.revision,steps:[{entryId:entries[0].id,scenario:'guest',name:'Open'}]}}));`);
  const first = await cli(...command, '--share-results', '--share-source');
  expect(first).toMatchObject({ status: 'ready', summary: { visited: 0, batchSize: 1, planId: null } });
  const next = [...command, '--share-results', '--plan-id', first.planId];
  const { summary, prompt } = await cli('explore', 'handoff', ...trusted, '--plan-id', first.planId);
  const [entry] = JSON.parse(prompt.split('Fliwright JSON\n')[1]).entries;
  const step = { scenario: 'guest', name: 'Next', entryId: entry.id };
  const response = { snapshotId: summary.snapshotId, planId: first.planId, findings: [], unresolved: [],
    review: { revision: first.revision, steps: [step] } };
  async function respond(value: unknown) {
    await writeFile(adapter, `process.stdin.resume(); console.log(JSON.stringify(${JSON.stringify(value)}));`);
    return cli(...next);
  }
  await expect(respond({ ...response, snapshotId: 'stale' })).rejects.toThrow('different snapshot');
  await expect(respond({ ...response, allowCandidate: [entry.candidateId] })).rejects.toThrow('Invalid exploration review');
  await expect(respond({ ...response, review: first.analysis.review })).rejects.toThrow('outside the review batch');
  await expect(respond({ ...response, review: { revision: first.revision, steps: [{ ...step, scenario: 'invented' }] } })).rejects.toThrow('Unknown scenario');
  expect(await respond({ ...response, review: { revision: first.revision, steps: [] } })).toMatchObject({ status: 'unchanged' });
  await writeFile(join(cwd, 'lib/changed.dart'), 'class Changed {}');
  await expect(respond(response)).rejects.toThrow('revision changed');
}, 60000);

it('requires an explicit exploration provider before connecting or sharing even with an ambient provider', async () => {
  vi.stubEnv('FLIWRIGHT_AI_PROVIDER', 'codex');
  const start = ['explore', 'start', ...trusted, '--build-id', 'demo', '--scenario', 'guest', '--strategy', 'agent'];
  await expect(cli(...start)).rejects.toThrow('--agent');
  await expect(cli(...start, '--agent', 'custom-cli')).rejects.toThrow('--agent-command');
  await expect(cli('explore', 'review', ...trusted, '--share-results')).rejects.toThrow('--agent');
  expect(await readdir(scratch)).toEqual(['project']);
});

it('discovers an unscheduled second hop from fresh evidence under safe-navigation in CLI and one delegated session', async () => {
  await rm(join(cwd, 'lib/card.dart'));
  await writeFile(join(cwd, 'fliwright.config.ts'), `export default {scenarios:{guest:{name:'guest',layers:[]}}}`);
  await writeFile(join(cwd, 'lib/home.dart'), `class Home {
    Widget build(context) => Column(children: [
      InkWell(key: Key('guide'), onTap: () => context.push('/guide')),
      InkWell(key: Key('details'), onTap: openDetails),
      InkWell(key: Key('mixed'), onTap: () { save(); context.push('/guide'); }),
      InkWell(key: Key('nested'), onTap: () => context.push('/guide', extra: save())),
      InkWell(key: Key('counter'), onTap: () { count++; context.push('/guide'); }),
      InkWell(key: Key('other'), onTap: () => queue.push('/guide')),
      InkWell(key: Key('link'), onTap: () => context.push('//example')),
      InkWell(key: Key('danger'), onTap: () => context.push('/checkout')),
      InkWell(key: Key('skip'), onTap: () => context.push('/skip')),
    ]);
    void openDetails() { Navigator.pushNamed(context, '/details'); }
  }`);
  const command = ['explore', 'plan', ...trusted, '--diagnostics', 'false'];
  const { revision, entries } = await cli(...command);
  const entry = (key: string) => entries.find((item: {key: string; kind: string}) => item.key === key && item.kind === 'navigation');
  const { planId } = await cli(...command, '--review', JSON.stringify({ revision,
    steps: [{ entryId: entry('guide').id, name: 'Guide', scenario: 'guest' }], excluded: [{entryId: entry('skip').id, reason: 'Excluded'}] }));
  const vm = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise<void>(resolve => vm.once('listening', resolve));
  const vmUrl = `ws://127.0.0.1:${(vm.address() as { port: number }).port}/ws`;
  let page = '/home';
  let frame = 0;
  let missing = false;
  let duplicate = false;
  let buildId: string | undefined = revision;
  let diverge = false;
  let changeAt = 0;
  let missingAfterClick = false;
  const clicks: string[] = [];
  vm.on('connection', socket => socket.on('message', raw => {
    const { method, id, params } = JSON.parse(String(raw));
    let result: unknown = { success: true };
    if (method === 'getVM') result = { isolates: [{ id: 'isolates/1' }] };
    if (method === 'ext.fliwright.handshake') result = { protocolVersion: 2, dartSdkVersion: '3.test' };
    if (method === 'ext.fliwright.discover') {
      const keys = page === '/home' ? ['guide', 'danger', 'mixed'] : page === '/guide' ? ['details'] : ['back'];
      const observation = view(page, keys);
      for (const target of observation.views[0].targets) {
        target.key = target.identity[0];
        target.identity = [target.key];
      }
      if (frame + 1 === changeAt) observation.views[0].targets[0].actions[0].evidence = 'semantics';
      if (duplicate) observation.views[0].targets.push({ ...observation.views[0].targets[0], identity: ['row', 'guide'] });
      result = { ...observation, frameId: String(++frame), buildId };
    }
    if (method === 'ext.fliwright.discoveryScreenshot') result = { viewId: '0', frameId: missing ? 'old' : params.frameId, png: 'iVBORw0KGgo=' };
    if (method === 'ext.fliwright.click') {
      clicks.push(page);
      page = diverge ? '/unexpected' : page === '/home' ? '/guide' : '/details';
      if (missingAfterClick) missing = true;
    }
    socket.send(JSON.stringify({ jsonrpc: '2.0', id, result }));
  }));
  const { sessionId } = await cli('session', 'open', '--vm-url', vmUrl);
  const scope = [...trusted, '--session', sessionId, '--plan-id', planId, '--scenario', 'guest', '--build-id', revision];
  const policy = ['--policy', 'safe-navigation'];
  const path = (key: string, ...flags: string[]) => cli('explore', 'path', ...scope, '--entry-id', entry(key).id, ...flags);
  try {
    await expect(path('guide')).rejects.toThrow('allow-candidate');
    await expect(path('guide', ...policy, '--allow-candidate', entry('guide').candidateId)).rejects.toThrow('allow-candidate');
    await expect(path('details', '--allow-candidate', entry('guide').candidateId)).rejects.toThrow('approved');
    for (const [key, reason] of Object.entries({ mixed: 'unverified-callback', nested: 'unverified-callback', counter: 'unverified-callback',
      other: 'unverified-callback', link: 'unverified-destination', danger: 'prohibited', skip: 'excluded' })) {
      expect(await path(key, ...policy)).toMatchObject({ planId, state: 'blocked', reason, steps: 0, blockedEntryId: entry(key).id });
    }
    expect(frame).toBe(0);
    missing = true;
    expect(await path('guide', ...policy)).toMatchObject({ reason: 'frame-unavailable', steps: 0 });
    missing = false;
    duplicate = true;
    expect(await path('guide', ...policy)).toMatchObject({ reason: 'ambiguous-identity', steps: 0 });
    duplicate = false;
    for (buildId of [undefined, 'different']) expect(await path('guide', ...policy)).toMatchObject({ reason: 'build-mismatch', steps: 0 });
    buildId = revision;
    changeAt = frame + 3;
    expect(await path('guide', ...policy)).toMatchObject({ reason: 'unverified-control', steps: 0 });
    expect(clicks).toEqual([]);
    const first = await path('guide', ...policy);
    expect(first).toMatchObject({ reason: 'path-complete', steps: 1, navigation: { evidenceId: first.frames.at(-1).evidenceId,
      entries: [{ entryId: entry('details').id, destination: '/details' }] } });
    const second = await cli('explore', 'path', ...scope, ...policy, '--entry-id', first.navigation.entries[0].entryId);
    expect(second).toMatchObject({ reason: 'path-complete', steps: 1, reached: 2, visited: 2 });
    expect(second.planId).not.toBe(planId);
    page = '/home';
    const executable = join(scratch, 'codex-navigation.mjs');
    await writeFile(executable, `#!/usr/bin/env node
      import assert from 'node:assert/strict';
      import {readFileSync, writeFileSync} from 'node:fs';
      assert(readFileSync(0, 'utf8').includes('safe-navigation'));
      const url = process.argv.find(arg => arg.startsWith('mcp_servers=')).split('"')[1];
      async function call(name, args) {
        const reply = await fetch(url, {method:'POST', headers:{authorization:'Bearer '+process.env.FLIWRIGHT_TOOL_TOKEN},
          body:JSON.stringify({jsonrpc:'2.0', id:1, method:'tools/call', params:{name, arguments:args}})});
        return (await reply.json()).result;
      }
      const data = result => JSON.parse(result.content[0].text);
      const map = data(await call('inspect_map', {}));
      assert(!map.entries.some(entry => entry.code || entry.callbackCode));
      const run = entryIds => call('explore_path', {entryIds, reason:'Inspect visible navigation'});
      const home = data(await run([])).run.navigation;
      assert(home.entries.some(item => item.reason === 'prohibited'));
      const first = data(await run([home.entries.find(item => !item.reason).entryId]));
      assert.equal(first.frames[0].evidenceId, first.run.navigation.evidenceId);
      const next = first.run.navigation.entries.find(item => !item.reason);
      assert(first.frames[0].controls.some(item => item.candidateId === next.candidateId));
      assert.equal(data(await run([next.entryId])).run.steps, 1);
      assert((await run([])).isError);
      writeFileSync('report.txt','done');`, {mode: 0o700});
    const delegated = await cli('explore', 'delegate', ...scope, ...policy, '--agent', 'codex', '--agent-command', executable,
      '--goal', 'Follow visible links', '--share-results', '--share-screenshots', '--max-steps', '3');
    expect(delegated).toMatchObject({ remaining: 0, runs: [{steps: 0}, {steps: 1}, {steps: 1}], after: {reached: 2} });
    expect(clicks).toEqual(['/home', '/guide', '/home', '/guide']);
    const both = () => cli('explore', 'path', ...scope, ...policy, '--entry-id', JSON.stringify([entry('guide').id, entry('details').id]));
    page = '/home';
    diverge = true;
    expect(await both()).toMatchObject({ reason: 'destination-diverged', steps: 1, blockedEntryId: entry('guide').id });
    page = '/home';
    diverge = false;
    missingAfterClick = true;
    expect(await both()).toMatchObject({ reason: 'frame-unavailable', steps: 1, attempts: [{ evidenceId: expect.stringMatching(/^trace-/) }] });
    expect(clicks.slice(4)).toEqual(['/home', '/home']);
  } finally {
    await cli('session', 'close', '--session', sessionId).catch(() => {});
    for (const client of vm.clients) client.terminate();
    await new Promise<void>(resolve => vm.close(() => resolve()));
  }
}, 90000);

it('ID25 records one observed branch, a missing scenario, then both entries, with isolated blackbox replay inputs', async () => {
  await writeFile(join(cwd, 'fliwright.config.ts'), `export default {scenarios:{
    base:{name:'base',layers:[{kind:'navigation',route:'/'}]},
    member:{name:'member',extends:['base'],layers:[{kind:'auth',state:'authenticated'}]},
    stale:{name:'stale',extends:['member'],layers:[]},
    guest:{name:'guest',extends:['base'],layers:[{kind:'auth',state:'guest'}]}}}`);
  const vm = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise<void>(resolve => vm.once('listening', resolve));
  const vmUrl = `ws://127.0.0.1:${(vm.address() as { port: number }).port}/ws`;
  let page = 'scaffold:home';
  let verified = false;
  const clicks: string[] = [];
  const outbound: string[] = [];
  vm.on('connection', socket => socket.on('message', raw => {
    outbound.push(String(raw));
    const { method, id, params } = JSON.parse(String(raw));
    let result: unknown = { success: true };
    if (method === 'getVM') result = { isolates: [{ id: 'isolates/1' }] };
    if (method === 'ext.fliwright.handshake') result = { protocolVersion: 2, dartSdkVersion: '3.test' };
    if (method === 'ext.fliwright.resetRouteStack') page = 'scaffold:home';
    if (method === 'ext.fliwright.app.invoke') {
      if (params.method === 'seedLoggedIn') verified = true;
      if (params.method === 'clearSession') verified = false;
      result = { success: true, result: { isAuthenticated: verified } };
    }
    if (method === 'ext.fliwright.discover') result = view(page, [page === 'scaffold:home' ? 'asset' : 'back']);
    if (method === 'ext.fliwright.discoveryScreenshot') result = {
      viewId: '0', frameId: page === '/verify' ? 'wrong-frame' : params.frameId, png: 'iVBORw0KGgo=',
    };
    if (method === 'ext.fliwright.click') {
      clicks.push(page);
      page = verified ? '/withdraw' : '/verify';
    }
    socket.send(JSON.stringify({ jsonrpc: '2.0', id, result }));
  }));
  const adapter = join(scratch, 'advisor.mjs');
  const prompts = join(scratch, 'calls');
  await writeFile(adapter, `import {appendFileSync,readFileSync} from 'node:fs';
    if (process.cwd() === ${JSON.stringify(cwd)} || process.env.FLIWRIGHT_RUNTIME_ROOT || process.env.FLIWRIGHT_SESSION || process.env.FLIWRIGHT_VM_SERVICE_URL) process.exit(1);
    appendFileSync(${JSON.stringify(prompts)}, JSON.stringify(JSON.parse(readFileSync(0, 'utf8'))) + '\\n');
    console.log(JSON.stringify({suggestions:[{kind:'group',ref:0,value:'Account'}]}));`);
  vi.stubEnv('FLIWRIGHT_AI_PROVIDER', 'custom-cli');
  vi.stubEnv('FLIWRIGHT_AI_COMMAND', join(scratch, 'must-not-run'));
  const connected: string[] = [];
  try {
    const baseline = await cli('map', 'summary');
    const { revision } = await cli('discover', 'index', ...trusted);
    const { sessionId } = await cli('session', 'open', '--vm-url', vmUrl);
    connected.push('--session', sessionId);
    const discovery = await cli('app', 'discover', ...trusted, ...connected, '--build-id', revision);
    expect(discovery.source.candidates).toHaveLength(1);
    const [association] = discovery.associations;
    const [withdraw, verify] = association.branches;
    expect(association).toMatchObject({ status: 'matched', branches: [{ destinationHint: '/withdraw' }, { destinationHint: '/verify' }] });
    const action = association.actionId;
    const queue = await cli('explore', 'start', ...connected, ...trusted, '--build-id', revision, '--scenario', 'member');
    await vi.waitFor(async () => {
      const task = await cli('explore', 'status', ...trusted, '--task-id', queue.taskId);
      expect(task).toMatchObject({ steps: 0, reason: 'confirmation-required', pending: [
        { actionId: action, branchIds: [withdraw.instanceId, verify.instanceId] }] });
    }, { timeout: 10000 });
    async function run(scenario: string, branch: string, access = trusted) {
      const start = await cli('explore', 'start', ...connected, ...access, '--build-id', revision, '--scenario', scenario,
        '--strategy', 'agent', ...agentArgs(adapter), '--request-key', scenario, '--scope', 'branch', '--branch', branch, '--allow-action', action, '--max-steps', '1');
      for (let i = 0; i < 200; i++) {
        const task = await cli('explore', 'status', ...access, '--task-id', start.taskId);
        if (['failed', 'completed', 'lost'].includes(task.state)) return task;
        await delay(50);
      }
      throw new Error('Worker timed out');
    }
    const member = await run('member', withdraw.instanceId);
    expect(member).toMatchObject({ state: 'completed', steps: 1, attempts: [{ outcome: 'transition', matchedBranchId: withdraw.instanceId }] });
    expect(member.decisions).toMatchObject([{ status: 'accepted', suggestions: [{ kind: 'group', actionId: action }] }]);
    const report = async (...args: string[]) => (await cli('map', 'coverage', ...trusted, '--build-id', revision,
      '--target', association.targetId, ...args)).groups[0];
    const one = { numerator: 1, denominator: 1 };
    expect(await report()).toMatchObject({ targets: one, actions: one, branches: { numerator: 1, denominator: 2 }, locallyVerified: 0 });
    const trace = JSON.parse(await readFile(join(dirname(discovery.overlay.observationPath), `${member.attempts[0].evidenceId}.json`), 'utf8'));
    expect(trace.catalog.candidates).toHaveLength(2);
    expect(trace.trace.attempts[0].matchedBranchId).toBe(withdraw.instanceId);
    const importPath = join(scratch, 'conflicting-trace.json');
    trace.trace.attempts[0].matchedBranchId = verify.instanceId;
    await writeFile(importPath, JSON.stringify(trace));
    await expect(cli('map', 'rebuild', ...trusted, '--trace', importPath)).rejects.toThrow('does not match the observed transition');
    trace.trace.attempts[0].matchedBranchId = withdraw.instanceId;
    trace.catalog.sourceRevision = 'different-build';
    await writeFile(importPath, JSON.stringify(trace));
    await expect(cli('map', 'rebuild', ...trusted, '--trace', importPath)).rejects.toThrow('does not match the observed transition');
    expect(await cli('map', 'summary', ...trusted)).toMatchObject({ transitions: 1, branchEvidence: [{ matchedBranchId: withdraw.instanceId }] });
    expect(await run('missing', verify.instanceId)).toMatchObject({ reason: 'scenario-unavailable', steps: 0 });
    expect(await report()).toMatchObject({ branches: { numerator: 1, denominator: 2 }, blockers: [{ reason: 'scenario-unavailable', scenario: 'missing', branch: verify.instanceId }] });
    expect((await cli('map', 'summary', ...trusted)).branchEvidence[0].candidates).toHaveLength(2);
    expect(await run('guest', verify.instanceId)).toMatchObject({ steps: 1, attempts: [{ outcome: 'transition', matchedBranchId: verify.instanceId }] });
    const complete = await report();
    expect(complete).toMatchObject({ targets: one, actions: one, branches: { numerator: 2, denominator: 2 }, locallyVerified: 0 });
    expect((await report('--scenarios', 'guest')).branches).toMatchObject({ numerator: 1, denominator: 2 });
    await expect(report('--scenarios', 'guest', '--basis', complete.basis)).rejects.toThrow('Incomparable');
    const summary = await cli('map', 'rebuild', ...trusted);
    expect(summary.transitions).toBe(2);
    expect(new Set(summary.branchEvidence.map((edge: { matchedBranchId: string }) => edge.matchedBranchId))).toEqual(new Set([withdraw.instanceId, verify.instanceId]));
    expect((await cli('map', 'surfaces', ...trusted)).surfaces.every((s: { verified: boolean }) => !s.verified)).toBe(true);
    const changes = await cli('map', 'changes', ...trusted);
    expect(changes.pending.every((item: { after: { origin: string } }) => item.after.origin === 'whitebox')).toBe(true);
    const review = { revision, steps: [
      { entryId: withdraw.id, scenario: 'member', name: 'Member path' },
      { entryId: verify.id, scenario: 'guest', name: 'Guest path' },
    ] };
    const initial = await cli('explore', 'plan', ...trusted, '--review', JSON.stringify({ ...review, steps: review.steps.slice(0, 1) }), '--diagnostics', 'false');
    let plan = initial;
    async function planned(scenario: string, reason: string) {
      const started = await cli('explore', 'start', ...connected, ...trusted, '--build-id', revision, '--scenario', scenario,
        '--plan-id', plan.planId, '--allow-candidate', association.candidateId);
      await vi.waitFor(async () => {
        const task = await cli('explore', 'status', ...trusted, '--task-id', started.taskId);
        expect(task).toMatchObject({ state: 'completed', reason });
      }, { timeout: 10000 });
    }
    await planned('member', 'no-executable-items');
    const reviewer = join(scratch, 'reviewer.mjs');
    await writeFile(reviewer, `import { readFileSync } from 'node:fs';
      const request = JSON.parse(readFileSync(0, 'utf8'));
      const {summary, entries, steps, transitions, pages, frames, catalog} = JSON.parse(request.prompt);
      if (catalog) {
        console.log(JSON.stringify({suggestions:[{ref:0,kind:'prioritize'}]}));
        process.exit(0);
      }
      if (frames && (!frames[0].controls.some(control => control.candidateId === entries[0].candidateId) ||
          request.images.length !== 2 || !request.images.every(image => image.data === 'iVBORw0KGgo='))) process.exit(1);
      if (entries.length !== 1 || steps[0].status !== 'reached' || !transitions[0].evidenceId ||
          !pages.some(p => p.observations.some(o => o.hasScreenshot)) || request.prompt.includes('/observation-') ||
          entries[0].code || (!frames && request.images) || process.env.FLIWRIGHT_SESSION) process.exit(1);
      console.log(JSON.stringify({snapshotId:summary.snapshotId,planId:summary.planId,
        findings:[{pageIds:entries[0].to,reason:'Missing guest path'}], unresolved:[],
        review:{revision:summary.revision,steps:[{entryId:entries[0].id,scenario:'guest',name:'Guest path'}]}}));`);
    const next = ['explore', 'review', ...trusted, ...agentArgs(reviewer), '--plan-id', initial.planId, '--share-results'];
    await expect(cli(...next, '--run')).rejects.toThrow('allow-candidate');
    const preview = await cli(...next, '--share-screenshots');
    expect(preview).toMatchObject({ status: 'ready', summary: { visited: 1, unassigned: 1 },
      candidates: [{ candidateId: association.candidateId, entryId: verify.id, scenario: 'guest' }] });
    expect(preview.robot).toBeUndefined();
    const beforeRun = await cli('map', 'plan', ...trusted, '--plan-id', preview.planId);
    expect(beforeRun).toMatchObject({ origin: { planId: initial.planId, findings: [{reason: 'Missing guest path'}] },
      map: { visited: 1, reached: 1, steps: [{ status: 'reached' }, { status: 'unobserved' }] } });
    const continued = await cli(...next, ...connected, '--run', '--share-screenshots', '--scenario', 'guest', '--build-id', revision,
      '--allow-candidate', association.candidateId, '--max-steps', '1');
    expect(continued.planId).toBe(preview.planId);
    await vi.waitFor(async () => {
      const task = await cli('explore', 'status', ...trusted, '--task-id', continued.robot.taskId);
      expect(task).toMatchObject({ state: 'completed', steps: 1, decisions: [{status:'accepted', suggestions:[{kind:'prioritize'}]}] });
    }, { timeout: 10000 });
    plan = continued;
    expect(await cli('explore', 'review', ...trusted, ...agentArgs(reviewer), '--plan-id', plan.planId, '--share-results')).toMatchObject({ reason: 'empty-batch' });
    expect((await cli('map', 'plan', ...trusted, '--plan-id', initial.planId)).map.visited).toBe(1);
    const { map } = await cli('map', 'plan', ...trusted, '--plan-id', plan.planId);
    expect(map).toMatchObject({ visited: 2, reached: 2, steps: [{ status: 'reached' }, { status: 'reached' }] });
    const handoff = await cli('explore', 'handoff', ...trusted, '--plan-id', plan.planId);
    expect(handoff.summary).toMatchObject({ candidates: 2, visited: 2, withScreenshots: 1, reached: 2, unassigned: 0, nextOffset: null });
    expect(handoff.prompt).toContain(map.transitions[0].evidenceId);
    expect(handoff.prompt).not.toContain(map.pages[0].observations[0].screenshot);
    expect(map.transitions).toHaveLength(2);
    expect(map.transitions.map((edge: {context: {scenarioId: string}}) => edge.context.scenarioId).sort()).toEqual(['guest', 'member']);
    expect(await readFile(map.pages[0].observations[0].screenshot)).toEqual(Buffer.from('iVBORw0KGgo=', 'base64'));
    expect(map.pages[1].observations[0].screenshot).toBeUndefined();
    const scope = [...connected, ...trusted, '--plan-id', initial.planId, '--build-id', revision,
      '--scenario', 'guest', '--allow-candidate', association.candidateId];
    await expect(cli('explore', 'path', ...scope, '--entry-id', 'unknown')).rejects.toThrow('approved');
    const delegate = ['explore', 'delegate', ...scope, '--goal', 'Find the next page', '--max-steps', '2'];
    await expect(cli(...delegate, '--share-results')).rejects.toThrow('agent');
    await expect(cli(...delegate, '--agent', 'codex', '--share-results', 'false')).rejects.toThrow('share-results');
    const executable = join(scratch, 'codex-fixture.mjs');
    await writeFile(executable, `#!/usr/bin/env node
      import assert from 'node:assert/strict';
      import {readFileSync, writeFileSync} from 'node:fs';
      const prompt = readFileSync(0, 'utf8');
      assert(prompt.includes('Find the next page') && prompt.includes('fliwright-exploration'));
      assert(!process.env.FLIWRIGHT_SESSION && !process.env.FLIWRIGHT_RUNTIME_ROOT);
      const url = process.argv.find(arg => arg.startsWith('mcp_servers=')).split('"')[1];
      assert.equal((await fetch(url)).status, 403);
      async function call(name, args) {
        const reply = await fetch(url, {method:'POST', headers:{authorization:'Bearer '+process.env.FLIWRIGHT_TOOL_TOKEN},
          body:JSON.stringify({jsonrpc:'2.0', id:1, method:'tools/call', params:{name, arguments:args}})});
        return (await reply.json()).result;
      }
      const map = await call('inspect_map', {});
      assert.equal(map.content.length, 1);
      const data = JSON.parse(map.content[0].text);
      assert.equal(data.visited, 1);
      assert(!data.entries[0].code);
      const invoke = entryIds => call('explore_path', {entryIds, reason:'Follow the guest branch'});
      assert((await invoke(['unknown'])).isError);
      const baseline = JSON.parse((await invoke([])).content[0].text);
      assert.equal(baseline.run.steps, 0);
      const run = JSON.parse((await invoke([data.entries.find(e=>e.destination==='/verify').id])).content[0].text);
      assert.equal(run.run.steps, 1);
      assert.equal(run.visited, 2);
      assert((await invoke([])).isError);
      writeFileSync(process.argv[process.argv.indexOf('--output-last-message')+1], '99 visited');`, { mode: 0o700 });
    const delegated = await cli(...delegate, '--agent', 'codex', '--agent-command', executable, '--share-results');
    expect(delegated).toMatchObject({ before: {visited: 1}, after: {visited: 2}, remaining: 0, imagesSent: [],
      runs: [{steps: 0}, {steps: 1, reason: 'path-complete'}], report: '99 visited' });
    expect(delegated.planId).not.toBe(initial.planId);
    expect(delegated.added).toHaveLength(1);
    const replayScope = [...connected, ...trusted, '--plan-id', delegated.planId, '--build-id', revision,
      '--scenario', 'guest', '--allow-candidate', association.candidateId, '--entry-id', verify.id];
    await expect(cli('explore', 'path', ...replayScope, '--home-route', '/withdraw')).rejects.toThrow('already observed');
    expect(await cli('explore', 'path', ...replayScope, '--home-route', '/verify')).toMatchObject({ steps: 0, reason: 'scenario-diverged' });
    await writeFile(join(cwd, 'lib/extra.dart'), 'Widget extra() => InkWell(onTap: () => setState(() {}));');
    await planned('guest', 'plan-stale');
    expect(await run('stale', withdraw.instanceId)).toMatchObject({ steps: 0, sourceVersion: 'uncertain',
      blocked: [{ actionId: action, reason: 'version-uncertain' }], scenarioRequests: [{ reason: 'scenario-required' }] });
    expect(clicks).toEqual(Array(5).fill('scaffold:home'));
    expect(await cli('map', 'summary')).toEqual(baseline);
    await expect(cli('map', 'rebuild', '--trace', join(dirname(discovery.overlay.observationPath), `${member.attempts[0].evidenceId}.json`))).rejects.toThrow('Trace access mismatch');
    await expect(cli('explore', 'status', '--task-id', member.taskId)).rejects.toThrow('TASK_UNAVAILABLE');
    const black = await run('member', action, ['--mode', 'blackbox']);
    expect(black.taskId).not.toBe(member.taskId);
    expect(black).toMatchObject({ mode: 'blackbox', steps: 1 });
    const blackCatalog = await cli('app', 'discover', '--mode', 'blackbox', ...connected);
    const isolated = [black, blackCatalog, await cli('map', 'changes'),
      await cli('map', 'rebuild'), await cli('map', 'history', '--surface', 'home'), ...outbound];
    expect(JSON.stringify(isolated)).not.toMatch(/AssetCard|isVerified|home\.dart|matchedBranchId|branchEvidence|sourceRevision|whitebox|analyzer|prompt|modelContext/);
    const blackSummary = await cli('map', 'summary');
    await cli('session', 'close', ...connected);
    connected.length = 0;
    vi.stubEnv('FLIWRIGHT_RUNTIME_ROOT', join(scratch, 'baseline'));
    const fresh = await cli('session', 'open', '--vm-url', vmUrl);
    connected.push('--session', fresh.sessionId);
    const freshTask = await run('member', action, ['--mode', 'blackbox']);
    const calls = (await readFile(prompts, 'utf8')).trim().split('\n');
    expect(calls).toHaveLength(5);
    expect(calls.at(-1)).toEqual(calls.at(-2));
    expect(calls.join('')).not.toMatch(/AssetCard|isVerified|card-body|home\.dart|branch-|source-|whitebox|scenarioId|hitPoint|images/);
    expect((await cli('map', 'coverage')).groups[0].branches.denominator).toBe(0);
    const freshCatalog = await cli('app', 'discover', '--mode', 'blackbox', ...connected);
    expect(freshCatalog.views).toEqual(blackCatalog.views);
    expect(black).toMatchObject({ steps: freshTask.steps, pending: freshTask.pending, blocked: freshTask.blocked,
      unattempted: freshTask.unattempted, visited: freshTask.visited, reason: freshTask.reason });
    const freshSummary = await cli('map', 'summary');
    expect(blackSummary).toMatchObject({ surfaces: freshSummary.surfaces, transitions: freshSummary.transitions,
      pendingCount: freshSummary.pendingCount, interactions: freshSummary.interactions, evidenceCount: freshSummary.evidenceCount });
  } finally {
    if (connected.length) await cli('session', 'close', ...connected).catch(() => {});
    for (const client of vm.clients) client.terminate();
    await new Promise<void>(resolve => vm.close(() => resolve()));
  }
}, 60000);

it('LM11 propagates committed changes through shared components to routes and linked tests, leaving the working tree alone', async () => {
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', ...args], { cwd, encoding: 'utf8' }).trim();
  git('init', '-b', 'main');
  const map = serializeAppMap({ schemaVersion: 1, entities: [
    { kind: 'surface', id: 'home', name: 'Home', semanticKey: 'scaffold:home' },
    { kind: 'surface', id: 'details', name: 'Details', semanticKey: '/details' },
    { kind: 'interaction', id: 'tap', surfaceId: 'home', targetId: 'card', action: 'tap' },
    { kind: 'transition', id: 'open', surfaceId: 'home', actionId: 'tap', toSurfaceId: 'details', steps: ['tap'] },
    { kind: 'annotation', id: 'check', surfaceId: 'home', testIds: ['asset.test'], note: 'Review' },
    { kind: 'annotation', id: 'private', surfaceId: 'home', origin: 'whitebox', testIds: ['private.test'], note: 'AssetCard' },
  ] });
  for (const [file, content] of Object.entries(map)) {
    const path = join(cwd, '.fliwright/app-map', file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  }
  git('add', '.');
  git('commit', '-m', 'base');
  git('switch', '-c', 'change');
  await writeFile(join(cwd, 'pubspec.yaml'), 'workspace: ["modules/*"]');
  await mkdir(join(cwd, 'modules/account/lib'), { recursive: true });
  await writeFile(join(cwd, 'modules/account/lib/account.dart'), 'class Account {}');
  await writeFile(join(cwd, 'lib/card.dart'), asset.replace('onTap: onTap', 'onTap: ready ? onTap : null'));
  await writeFile(join(cwd, 'lib/routes.dart'), `final routes = {'/details': (context) => Details()}; class Details {}`);
  await writeFile(join(cwd, 'lib/unknown.dart'), 'void dynamicOnly() => remote();');
  git('add', '.');
  git('commit', '-m', 'change');
  await writeFile(join(cwd, 'lib/card.dart'), asset);
  await writeFile(join(cwd, 'pubspec.yaml'), 'workspace: []');
  const before = git('status', '--porcelain');
  const impact = await cli('map', 'impact', '--base', 'main', ...trusted);
  expect(impact).toMatchObject({ from: git('rev-parse', 'main'), to: git('rev-parse', 'HEAD'),
    paths: [{ id: 'open' }], review: { executed: false, requiredTests: 'run-all', expand: true } });
  expect(impact.tests.map((item: { testId: string }) => item.testId).sort()).toEqual(['asset.test', 'private.test']);
  expect(impact.surfaces).toEqual(expect.arrayContaining([expect.objectContaining({ surfaceId: 'home', level: 'indirect' }),
    expect.objectContaining({ surfaceId: 'details', level: 'direct' })]));
  expect(impact.unknown).toContain('lib/unknown.dart#dynamicOnly');
  expect(impact.changed).toContain('modules/account/lib/account.dart#Account');
  expect(git('status', '--porcelain')).toBe(before);
  const history = await cli('map', 'history', '--surface', 'home');
  expect(JSON.stringify(history)).toContain('asset.test');
  expect(JSON.stringify([history, await cli('map', 'status')])).not.toMatch(/AssetCard|private.test|unknown.dart|dynamicOnly|run-all/);
}, 60000);
