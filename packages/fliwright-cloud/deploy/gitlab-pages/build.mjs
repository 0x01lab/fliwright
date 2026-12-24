import { validateRelease } from './release.mjs';
// Only selected fields are included in the Pages artifact.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { strict as assert } from 'node:assert';

const versionPattern = /^[0-9]{12}$/;
const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/;

async function latestSite() {
  const { CI_API_V4_URL, CI_PROJECT_ID, CI_JOB_TOKEN } = process.env;
  assert(CI_API_V4_URL && CI_PROJECT_ID && CI_JOB_TOKEN);

  const base = `${CI_API_V4_URL}/projects/${CI_PROJECT_ID}/packages`;
  async function get(path) {
    const response = await fetch(base + path, {
      headers: { 'JOB-TOKEN': CI_JOB_TOKEN }, redirect: 'manual', signal: AbortSignal.timeout(30000),
    });
    if (response.status === 302 || response.status === 307) {
      // Object storage redirects must never receive the GitLab job token.
      const url = new URL(response.headers.get('location'));
      assert.equal(url.protocol, 'https:');
      const download = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30000) });
      assert(download.ok, `Storage returned ${download.status}`);
      return download.json();
    }
    assert(response.ok, `Registry returned ${response.status}`);
    return response.json();
  }
  // Resolve after acquiring the CI resource group, even for a retried pipeline.
  const [pkg] = await get('?package_type=generic&package_name=release-site&status=default&order_by=version&sort=desc&per_page=1');
  assert.equal(pkg?.name, 'release-site');
  assert.match(pkg.version, versionPattern);
  const site = await get(`/generic/release-site/${pkg.version}/site.json`);
  assert.equal(site.version, pkg.version);
  return site;
}

function escapeText(value) {
  assert.equal(typeof value, 'string');
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}
function page(title, body) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><style>
:root{color-scheme:light dark;--muted:light-dark(#606975,#aab4bd);--line:light-dark(#dde2e7,#363c43);--pass:light-dark(#067356,#70ddb9)}
body{max-width:60rem;margin:auto;padding:clamp(1rem,5vw,4rem) 1.25rem;font:1rem/1.6 system-ui;overflow-wrap:anywhere}
header,li{display:flex;align-items:center;justify-content:space-between;gap:1rem}header{color:var(--muted);font-size:.875rem}
h1{margin:1.75rem 0 .25rem;font-size:clamp(1.5rem,4vw,2rem);line-height:1.3}h2{margin:2rem 0 .75rem;font-size:1rem}
ul{padding:0;margin:0}li{border-top:1px solid var(--line);padding:.8rem 0}a{color:inherit;text-underline-offset:.2rem}
strong{color:var(--pass);white-space:nowrap;font-size:.875rem}code{font-size:.8rem;color:var(--muted)}p{margin:.4rem 0;color:var(--muted)}
@media(max-width:32rem){li{flex-wrap:wrap;gap:.25rem}}@media print{header a{display:none}li{break-inside:avoid}}
</style></head><body><main>${body}</main></body></html>`;
}

const project = process.env.CLOUD_PROJECT_ID;
assert.match(project, idPattern, 'Configure CLOUD_PROJECT_ID in this report repository');
const site = process.argv[2] ? JSON.parse(await readFile(process.argv[2], 'utf8')) : await latestSite();
assert.match(site.version, versionPattern);
assert.equal(site.project, project, 'Snapshot belongs to a different Cloud project');
assert(Array.isArray(site.reports));
const name = escapeText(site.name ?? project);
const paths = new Set();
for (const report of site.reports) {
  validateRelease(report, project);
  const path = `releases/${report.version}/`;
  assert(!paths.has(path), 'Duplicate release version');
  paths.add(path);
}
const links = [];
// Require a clean output directory so a withdrawn report cannot survive a build.
await mkdir('public');
for (const report of site.reports) {
  const path = `releases/${report.version}/`;
  const title = `${report.version} · ${escapeText(report.title)}`;
  const result = `${report.items.length} 项全部通过`;
  const rows = report.items.map(item => `<li>${escapeText(item.title)}<strong>通过</strong></li>`);
  await mkdir(`public/${path}`, { recursive: true });
  const builds = report.builds.map(b => `<li><span>${escapeText(b.configuration)} · 构建 ${escapeText(b.build)}</span><code>${b.commit}</code></li>`);
  await writeFile(`public/${path}index.html`, page(title, `<header>${name}<a href="../../">全部版本</a></header>
    <h1>${title}</h1><strong>${result}</strong><h2>发版构建</h2><ul>${builds.join('')}</ul>
    <h2>验证项</h2><ul>${rows.join('')}</ul>`));
  links.push(`<li><a href="./${path}">${title}</a><strong>${result}</strong></li>`);
}
await writeFile('public/index.html', page(name + ' · 发版测试报告', `<header>${name}</header><h1>发版测试报告</h1><p>共 ${links.length} 个版本</p><ul>${links.join('')}</ul>`));
await writeFile('public/version.json', JSON.stringify({ project, version: site.version, paths: [...paths] }));
