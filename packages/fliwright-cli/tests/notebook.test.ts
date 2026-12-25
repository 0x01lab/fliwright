import { mkdir, mkdtemp, realpath, symlink, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { executeCli } from '../dist/index.js';

it('records observations relative to --cwd and generates a verified offline report across sessions', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'notebook-cli-'));
  const run = async (name: string, ...args: string[]) => {
    const result = await executeCli(['explore', 'notebook', name, '--cwd', cwd, '--directory', 'book', '--json', ...args]);
    return JSON.parse(result.stdout);
  };
  try {
    const pages = ['/home', '/a', '/b'].map(location => ({ id: location, location, registrations: [{ path: 'lib/router.dart', line: 42 }] }));
    await writeFile(join(cwd, 'plan.json'), JSON.stringify({ ok: true, data: { revision: 'rev', scenarios: [{ name: 'demo' }], pages } }));
    await writeFile(join(cwd, 'shot.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
    expect(await run('init', '--plan', 'plan.json', '--scenario', 'demo')).toMatchObject({ ok: true, data: { candidates: 3 } });
    const scope = ['--revision', 'rev', '--scenario', 'demo'];
    expect(await run('focus', ...scope, '--location', '/home')).toMatchObject({ ok: true });
    expect((await run('graph')).data.active?.location).toBe('/home');
    expect((await run('status')).data.visits).toBe(0);
    const screen = [...scope, '--title', '<script>Title</script>', '--image', 'shot.png', '--action', 'observe'];
    expect((await run('visit', ...screen, '--id', 'first', '--location', '/home', '--start')).ok).toBe(true);
    expect((await run('graph')).data.active).toBeUndefined();
    expect((await run('visit', ...screen, '--id', 'other', '--location', 'view:menu', '--from', 'first', '--issue', 'No content')).ok).toBe(true);
    expect((await run('block', ...scope, '--locations', '/a', '--reason', 'Requires login')).ok).toBe(true);
    expect((await run('visit', ...screen, '--id', 'second', '--location', '/home', '--start')).ok).toBe(true);
    expect((await run('path', '--id', 'second')).data).toHaveLength(1);
    const result = await run('report');
    expect(result).toMatchObject({ ok: true, data: { candidates: 3, reached: 1, visits: 3, issues: 1, discovered: 1, pending: 1, blocked: 1 } });
    const html = await readFile(result.data.path, 'utf8');
    for (const value of ['&lt;script&gt;', 'lib/router.dart:42', 'Requires login', 'No content', 'view:menu', '/b']) expect(html).toContain(value);
    expect(html).not.toContain('<script>');
    const status = await run('status');
    await writeFile(join(cwd, 'book', status.data.last.image), 'corrupt');
    expect((await run('report')).ok).toBe(false);
    expect(await readFile(result.data.path, 'utf8')).toBe(html);
  } finally { await rm(cwd, { recursive: true, force: true }); }
});

it('keeps cycles, parallel actions and declared dependencies distinct from the chronological path', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'notebook-graph-'));
  async function run(name: string, ...args: string[]) {
    const result = await executeCli(['explore', 'notebook', name, '--cwd', cwd, '--directory', 'map', '--json', ...args]);
    const response = JSON.parse(result.stdout);
    if (!response.ok) throw Error(response.error.message);
    return response.data;
  }
  try {
    const pages = ['/a', '/b', '/c', '/d'].map(location => ({ id: location, location }));
    await writeFile(join(cwd, 'plan.json'), JSON.stringify({ ok: true, data: { revision: 'r', scenarios: [{ name: 's' }], pages } }));
    await writeFile(join(cwd, 'shot.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
    await run('init', '--plan', 'plan.json', '--scenario', 's');
    const scope = ['--revision', 'r', '--scenario', 's'];
    const link = (kind: string, from: string, to: string, action: string) =>
      run('link', ...scope, '--kind', kind, '--from', from, '--to', to, '--action', action);
    const visit = (id: string, from: string, location: string, action: string, transition?: string) =>
      run('visit', ...scope, '--id', id, '--location', location, '--action', action, '--image', 'shot.png', '--title', id,
        ...(from ? ['--from', from] : ['--start']), ...(transition ? ['--transition', transition] : []));
    await link('navigation', '/a', '/b', 'open');
    await link('requires', '/c', '/b', 'needs <B>');
    await link('requires', '/b', '/c', 'needs C');
    expect(await link('requires', '/b', '/c', 'needs C')).toEqual({ links: 3 });
    await expect(link('requires', '/b', '/missing', 'invalid')).rejects.toThrow(/Unknown location/);
    expect((await run('status')).reached).toBe(0);
    await visit('1', '', '/a', 'start');
    await visit('2', '1', '/b', 'open');
    await visit('3', '2', '/a', 'back');
    await visit('4', '3', '/b', 'open');
    await visit('5', '4', '/b', 'scroll');
    await visit('6', '5', '/b', 'next', 'navigate');
    await visit('7', '6', '/a', 'restore', 'reset');
    await visit('8', '7', '/b', 'alternate');
    await visit('9', '', '/d', 'start');
    const graph = await run('graph');
    expect(graph.nodes).toHaveLength(4);
    expect(graph.edges).toHaveLength(6);
    expect(graph.edges).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'navigation', from: '/a', to: '/b', action: 'open', declared: true, evidence: [{ from: '1', to: '2' }, { from: '3', to: '4' }] }),
      expect.objectContaining({ from: '/b', to: '/a', action: 'back' }),
      expect.objectContaining({ from: '/a', to: '/b', action: 'alternate' }),
      expect.objectContaining({ from: '/b', to: '/b', action: 'next' }),
      expect.objectContaining({ from: '/c', to: '/b', kind: 'requires', evidence: [] }),
      expect.objectContaining({ from: '/b', to: '/c', kind: 'requires', evidence: [] }),
    ]));
    const edge = graph.edges.find((e: { action: string }) => e.action === 'open');
    const attach = (id: string, kind: string, ref: string, relation: string, ...targets: string[]) =>
      run('resource', ...scope, '--id', id, '--kind', kind, '--ref', ref, '--relation', relation,
        ...targets.flatMap(target => ['--target', target]));
    await attach('item', 'model', 'lib/item.dart#Item', 'supplies', 'page:/a');
    const coverage = () => attach('case', 'test', 'tests/items.test.ts#open', 'covers', 'page:/a', 'resource:item', edge.id);
    await coverage();
    expect(await coverage()).toEqual({ id: 'resource:case', relations: 3 });
    await attach('run', 'run', 'result-1', 'records', 'visit:2', 'resource:case');
    await attach('item', 'model', 'lib/item.dart#Item', 'usedBy', 'resource:case');
    await expect(attach('case', 'test', 'other', 'covers', 'page:/a')).rejects.toThrow(/different resource/);
    await expect(attach('bad', 'test', 'unknown', 'covers', 'page:/a', 'visit:missing')).rejects.toThrow(/Unknown resource target/);
    const subset = async (id: string, depth: number) => (await run('graph', '--resource', id, '--depth', String(depth))).resources;
    const one = await subset('resource:case', 1);
    expect(one.nodes.map((n: {id: string}) => n.id).sort()).toEqual([edge.id, 'page:/a', 'resource:item', 'resource:run', 'resource:case'].sort());
    const full = await subset('resource:case', 20);
    expect(full.nodes.filter((n: {kind: string}) => n.kind === 'screenshot')).toHaveLength(1);
    expect(full.links.filter((l: {relation: string}) => l.relation === 'captured')).toHaveLength(9);
    expect(full.nodes).not.toContainEqual(expect.objectContaining({ id: 'resource:bad' }));
    expect((await subset('resource:run', 2)).nodes).toContainEqual(expect.objectContaining({ kind: 'screenshot' }));
    expect((await subset('resource:case', 0)).nodes).toHaveLength(1);
    const local = await run('graph', '--location', '/a');
    expect(local.resources.nodes).toContainEqual(expect.objectContaining({ id: 'resource:case' }));
    expect(local.nodes).toHaveLength(2);
    expect(local.edges).toHaveLength(3);
    expect((await run('graph', '--location', '/d')).edges).toEqual([]);
    expect((await run('path', '--id', '8'))).toHaveLength(8);
    expect((await run('status')).pending).toEqual(['/c']);
    const html = await readFile((await run('report')).path, 'utf8');
    expect(html).toContain('needs &lt;B&gt;');
    expect(html).toContain('tests/items.test.ts#open');
    expect(html).toContain('lib/item.dart#Item');
    for (const [, anchor] of html.matchAll(/href="#(asset-\d+)"/g)) expect(html).toContain('id="' + anchor + '"');
    expect(html).toContain('仅声明，待验证');
  } finally { await rm(cwd, { recursive: true, force: true }); }
});

it('discovers notebooks through the shared server within the current runtime root only', async () => {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'notebook-list-')));
  const runtime = join(cwd, 'runtime');
  const root = join(runtime, 'exploration');
  const directory = join(root, 'sample');
  const list = async () => JSON.parse((await executeCli(['explore', 'notebook', 'list', '--cwd', cwd, '--json'])).stdout);
  vi.stubEnv('FLIWRIGHT_RUNTIME_ROOT', runtime);
  try {
    expect(await list()).toMatchObject({ ok: true, data: { root, items: [] } });
    await mkdir(directory, { recursive: true });
    await writeFile(join(cwd, 'plan.json'), JSON.stringify({ ok: true, data: { revision: 'r', scenarios: [{ name: 's' }], pages: [] } }));
    await executeCli(['explore', 'notebook', 'init', '--cwd', cwd, '--directory', directory, '--plan', 'plan.json', '--scenario', 's', '--json']);
    await symlink(directory, join(root, 'alias'), 'junction');
    await mkdir(join(root, 'empty'));
    expect(await list()).toMatchObject({ ok: true, data: { root, items: [{ directory, updatedAt: expect.any(Number) }] } });
    vi.stubEnv('FLIWRIGHT_RUNTIME_ROOT', join(cwd, 'other'));
    expect((await list()).data.items).toEqual([]);
  } finally {
    vi.unstubAllEnvs();
    await rm(cwd, { recursive: true, force: true });
  }
});

it('runs an agent map without source and only confirms observed navigation', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'agent-map-'));
  async function run(command: string, ...args: string[]) {
    const result = await executeCli(['explore', 'notebook', command, '--cwd', cwd, '--directory', 'book', '--json', ...args]);
    const body = JSON.parse(result.stdout);
    if (!body.ok) throw Error(body.error.code);
    return body.data;
  }
  try {
    const start = await run('init', '--scenario', 'guest');
    expect(start).toMatchObject({ state: 'running', candidates: 0, visits: 0 });
    expect((await run('graph')).nodes).toEqual([]);
    const scope = ['--revision', start.revision, '--scenario', 'guest'];
    const control = (action: string) => run('control', ...scope, '--action', action);
    const focus = () => run('focus', ...scope, '--location', '/home');
    await focus();
    expect((await run('graph')).active.location).toBe('/home');
    await control('pause');
    expect((await run('graph')).active).toBeUndefined();
    await expect(focus()).rejects.toThrow();
    await control('resume');
    await run('discover', ...scope, '--location', '/restricted');
    await run('block', ...scope, '--locations', '/restricted', '--reason', 'guest');
    await writeFile(join(cwd, 'shot.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
    const visit = (id: string, location: string, ...flags: string[]) => run('visit', ...scope, '--title', id,
      '--id', id, '--location', location, '--action', 'tap', '--image', 'shot.png', ...flags);
    await visit('a', '/home', '--start');
    await visit('b', '/settings', '--from', 'a');
    await visit('c', '/home', '--from', 'b', '--transition', 'reset');
    await control('complete');
    await expect(control('resume')).rejects.toThrow();
    const graph = await run('graph');
    expect(graph.edges).toHaveLength(1);
    expect(graph.edges[0].evidence).toEqual([{ from: 'a', to: 'b' }]);
    expect(await run('status')).toMatchObject({ state: 'completed', reached: 2, blocked: [['/restricted', 'guest']] });
    const { events } = await run('events');
    expect(events.map((e: { type: string }) => e.type)).toEqual(['exploration.started', 'node.discovered', 'node.exploring',
      'exploration.paused', 'exploration.resumed', 'node.discovered', 'node.blocked', 'node.captured', 'node.discovered',
      'node.captured', 'edge.confirmed', 'node.captured', 'exploration.completed']);
    expect((await run('events', '--after', '12')).events).toHaveLength(1);
  } finally { await rm(cwd, { recursive: true, force: true }); }
});

it('pins capture settings across batches and rejects a rotated viewport without replacing a good visit', async () => {
  const root = await mkdtemp(join(tmpdir(), 'capture-map-'));
  const { notebook } = await import(new URL('../src/session/shared/notebook/map.mjs', import.meta.url).href);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const { createHash } = await import('node:crypto');
  const image = join(root, 'shot.png');
  const device = { deviceId: 'sim1', deviceName: 'Phone', platform: 'ios' };
  const capture = { ...device, kind: 'viewport', pixelWidth: 1, pixelHeight: 1, captureScale: 1,
    viewportWidth: 1, viewportHeight: 1, capturedAt: 1, sha256: createHash('sha256').update(png).digest('hex') };
  const input = { image, location: '/home', title: 'Home', start: true, action: 'open', id: 'v1', scenario: 'guest' };
  try {
    await writeFile(image, png);
    await writeFile(image + '.capture.json', JSON.stringify(capture));
    const first = join(root, 'first'), second = join(root, 'second');
    const a = await notebook(first, 'init', { scenario: 'guest' }, root);
    await notebook(first, 'visit', { ...input, revision: a.revision }, root);
    const b = await notebook(second, 'init', { scenario: 'guest' }, root);
    expect(b.captureProfile).toMatchObject(device);
    await writeFile(image + '.capture.json', JSON.stringify({ ...capture, deviceId: 'other', deviceName: 'Other' }));
    await expect(notebook(second, 'visit', { ...input, revision: b.revision }, root)).rejects.toThrow(/CAPTURE/);
    await writeFile(image + '.capture.json', JSON.stringify({ ...capture, viewportWidth: 3 }));
    await expect(notebook(second, 'visit', { ...input, revision: b.revision }, root)).rejects.toThrow(/CAPTURE/);
    const graph = await notebook(second, 'graph', { latest: true }, root);
    expect(graph.previews).toMatchObject([{ location: '/home', directory: first, capture: device }]);
    expect((await notebook(second, 'graph', {}, root)).nodes).toEqual([]);

    const environment = { locale: 'en-US', brightness: 'light', textScale: 1 };
    await writeFile(image + '.capture.json', JSON.stringify({ ...capture, environment }));
    await notebook(second, 'visit', { ...input, revision: b.revision }, root);
    const third = join(root, 'third');
    const c = await notebook(third, 'init', { scenario: 'guest' }, root);
    expect(c.captureProfile).toMatchObject({ ...b.captureProfile, environment });
    for (const change of [{ locale: 'fr' }, { brightness: 'dark' }, { textScale: 1.2 }]) {
      await writeFile(image + '.capture.json', JSON.stringify({ ...capture, environment: { ...environment, ...change } }));
      await expect(notebook(third, 'visit', { ...input, revision: c.revision }, root)).rejects.toThrow(/CAPTURE_DEVICE_MISMATCH/);
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

it('ignores a delayed branch pause after Resume but pauses again on the next switch', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'notebook-switch-'));
  async function run(command: string, ...args: string[]) {
    const result = await executeCli(['explore', 'notebook', command, '--cwd', cwd, '--directory', 'book', '--json', ...args]);
    const response = JSON.parse(result.stdout);
    if (!response.ok) throw Error(response.error.message);
    return response.data;
  }
  try {
    const initial = await run('init', '--scenario', 'guest');
    const scope = ['--scenario', 'guest', '--revision', initial.revision];
    const pause = (sequence: number) => run('control', ...scope, '--action', 'pause', '--branch-sequence', String(sequence));
    const start = (await run('graph')).sequence;
    await run('focus', ...scope, '--location', '/markets');
    expect((await pause(start)).state).toBe('paused');
    const resumed = await run('control', ...scope, '--action', 'resume');
    expect(await pause(start)).toMatchObject({state:'running', sequence:resumed.sequence});
    expect((await pause(resumed.sequence)).state).toBe('paused');
    expect((await pause(resumed.sequence)).sequence).toBe(resumed.sequence + 1);
  } finally { await rm(cwd, { recursive: true, force: true }); }
});
