import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../packages/fliwright-cli/src/session/shared/notebook/map.mjs', import.meta.url));
const scope = { scenario: 'guest', revision: 'build-a' };

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'exploration-map-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const plan = join(dir, 'plan.json');
  const image = join(dir, 'screen.png');
  writeFileSync(image, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
  writeFileSync(plan, JSON.stringify({
    ok: true,
    data: { revision: scope.revision, scenarios: [{ name: scope.scenario }], pages: [{ id: 'a', location: '/home' }, { id: 'b', location: '/faq' }] },
  }));
  function run(command, input = {}) {
    const args = [script, command, dir, JSON.stringify(input)];
    return JSON.parse(execFileSync(process.execPath, args, { encoding: 'utf8', stdio: 'pipe' }));
  }
  const start = { ...scope, id: 'first', start: true, location: '/home', title: 'Home', action: 'observe', image };
  run('init', { plan, scenario: scope.scenario });
  run('visit', start);
  return { dir, run, start, plan };
}

test('new processes can resume, distinguish embedded views and read paths from each session', t => {
  const { dir, run, start } = fixture(t);
  run('block', { ...scope, locations: ['/faq'], reason: 'No entry' });
  run('visit', { ...start, id: 'menu', start: false, from: 'first', location: 'view:menu', title: 'Menu', action: 'tap avatar' });
  assert.deepEqual(run('status').blocked, [['/faq', 'No entry']]);
  run('visit', { ...start, id: 'next' });
  run('visit', { ...start, id: 'faq', start: false, from: 'next', location: '/faq', title: 'FAQ', action: 'tap FAQ', issue: 'Missing articles' });
  const status = run('status');
  assert.equal(status.reached, 2);
  assert.deepEqual(status.discovered, ['view:menu']);
  assert.deepEqual(status.blocked, []);
  assert.deepEqual(status.followUp, [['faq', 'Missing articles']]);
  assert.deepEqual(run('path', { id: 'menu' }).map(v => v.id), ['first', 'menu']);
  assert.deepEqual(run('path', { id: 'faq' }).map(v => v.id), ['next', 'faq']);
  assert.deepEqual(readFileSync(join(dir, status.last.image)), readFileSync(start.image));
});

test('a second init, stale writes and invalid evidence leave all existing progress intact', t => {
  const { dir, run, start, plan } = fixture(t);
  const previous = readFileSync(join(dir, 'map.json'));
  assert.throws(() => run('init', { plan, scenario: scope.scenario }), /EEXIST/);
  const next = { ...start, id: 'second', start: false, from: start.id };
  for (const invalid of [{ revision: 'other' }, { scenario: 'member' }, { from: 'older' }, { id: start.id }, { image: plan }]) {
    assert.throws(() => run('visit', { ...next, ...invalid }));
  }
  assert.throws(() => run('block', { ...scope, locations: ['/faq', '/home'], reason: 'skip' }));
  assert.deepEqual(readFileSync(join(dir, 'map.json')), previous);
  assert.equal(run('visit', next).count, 2);
});
