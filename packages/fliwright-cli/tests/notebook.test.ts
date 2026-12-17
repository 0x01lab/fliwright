import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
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
    const screen = [...scope, '--title', '<script>Title</script>', '--image', 'shot.png', '--action', 'observe'];
    expect((await run('visit', ...screen, '--id', 'first', '--location', '/home', '--start')).ok).toBe(true);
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
