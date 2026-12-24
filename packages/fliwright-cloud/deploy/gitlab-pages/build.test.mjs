import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./build.mjs', import.meta.url));
const sample = JSON.parse(readFileSync(new URL('./site.example.json', import.meta.url), 'utf8'));
function build(t, project, site) {
  const cwd = mkdtempSync(join(tmpdir(), 'report-pages-'));
  t.after(() => rmSync(cwd, { recursive: true }));
  writeFileSync(join(cwd, 'site.json'), JSON.stringify(site));
  const { status, stderr } = spawnSync(process.execPath, [script, 'site.json'], {
    cwd, encoding: 'utf8', env: { CLOUD_PROJECT_ID: project },
  });
  return { status, stderr, output: join(cwd, 'public') };
}

test('each project has its own root and can use the same report ID', t => {
  for (const project of ['exio', 'wali']) {
    const { status, stderr, output } = build(t, project, {
      ...sample, project, reports: [{ ...sample.reports[0], project }],
    });
    assert.equal(status, 0, stderr);
    assert.deepEqual(JSON.parse(readFileSync(join(output, 'version.json'), 'utf8')),
      { project, version: sample.version, paths: ['releases/v2.8.0/'] });
    assert(readFileSync(join(output, 'releases/v2.8.0/index.html'), 'utf8').includes('href="../../"'));
  }
});

test('reject missing binding, foreign snapshots and mixed reports before writing pages', t => {
  for (const [project, site] of [
    ['', sample],
    ['wali', sample],
    ['wali', { ...sample, reports: [] }],
    ['demo', { ...sample, reports: [...sample.reports, { ...sample.reports[0], project: 'wali', id: 'rc2' }] }],
  ]) {
    const { status, output } = build(t, project, site);
    assert.equal(status, 1);
    assert.equal(existsSync(output), false);
  }
});

test('uses the site name and translates results without exposing internal IDs in the page', t => {
  const { output } = build(t, 'demo', { ...sample, name: 'Exio App' });
  const html = readFileSync(join(output, 'releases/v2.8.0/index.html'), 'utf8');
  assert(html.includes('Exio App'));
  assert(html.includes('通过'));
  assert(html.includes('v2.8.0'));
  assert(!html.includes('demo'));
});

test('only confirmed final reports with passing results are rendered', t => {
  const final = sample.reports[0];
  for (const patch of [{ confirmed: false }, { items: [] }, { items: [{ status: 'skipped', title: 'A' }] },
    { conclusion: 'failed' }, { version: '../x' }]) {
    const { status, output } = build(t, 'demo', { ...sample, reports: [{ ...final, ...patch }] });
    assert.equal(status, 1);
    assert.equal(existsSync(output), false);
  }
});

test('prints final build metadata, escapes titles and keeps earlier versions accessible', t => {
  const final = { ...sample.reports[0], title: '<Billing>', builds: [{ configuration: 'iOS', build: '1234', commit: 'b'.repeat(40) }] };
  const { status, output } = build(t, 'demo', { ...sample, reports: [final, { ...final, id: 'old', version: 'v2.7.0' }] });
  assert.equal(status, 0);
  const html = readFileSync(join(output, 'releases/v2.8.0/index.html'), 'utf8');
  assert(html.includes('1234') && html.includes('bbbbbbbbbbbb') && html.includes('&lt;Billing&gt;'));
  assert(existsSync(join(output, 'releases/v2.7.0/index.html')));
  assert(readFileSync(join(output, 'index.html'), 'utf8').includes('./releases/v2.7.0/'));
});
