import { resourceGraph } from './resources.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile, rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pageGraph } from './graph.mjs';

function escape(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

const style = `*{box-sizing:border-box}body{background:#f4f6f8;color:#172737;font:15px/1.55 system-ui;margin:auto;max-width:1150px;padding:3vw}
h1,h2,h3,p{margin:0 0 .6rem}h2{margin-top:2rem}a{color:#046960}code,small{color:#475769}strong{color:#95470c}
header,article,details,nav{background:white;border-radius:14px;padding:18px;overflow-wrap:anywhere;margin-bottom:12px}
nav{display:flex;flex-wrap:wrap;gap:10px 24px}summary{cursor:pointer}article{display:flex;align-items:flex-start;gap:18px;scroll-margin:16px}
article:target{background:#e1f4f0}article>a{width:clamp(88px,18vw,155px);flex:none}img{display:block;width:100%;max-height:260px;object-fit:contain;object-position:top left}
article div{min-width:0}li{padding:4px 0}header b{font-size:1.4rem}ol{padding-left:1.6rem}`;

function html(map, stats) {
  const { scenario, revision, pages, visits } = map;
  const steps = new Map(visits.map((v, i) => [v.id, i]));
  const pagesGraph = pageGraph(map);
  const assets = resourceGraph(map, pagesGraph);
  const indexById = new Map(assets.nodes.map((n, i) => [n.id, i]));
  const refs = assets.nodes.map(() => []);
  const linkTo = id => {
    const i = indexById.get(id);
    return '<a href="#asset-' + i + '">' + escape(assets.nodes[i].title) + '</a>';
  };
  for (const { from, relation, to } of assets.links) {
    refs[indexById.get(from)].push(escape(relation) + ' → ' + linkTo(to));
    refs[indexById.get(to)].push(linkTo(from) + ' → ' + escape(relation));
  }
  const rows = assets.nodes.map((n, i) => {
    let ref = escape(n.ref);
    if (n.id.startsWith('image:')) ref = '<a href="' + ref + '">查看截图</a>';
    if (n.id.startsWith('visit:')) ref = '<a href="#step-' + steps.get(n.ref) + '">查看访问记录</a>';
    return '<div id="asset-' + i + '"><b>' + escape(n.title) + '</b>　' + escape(n.kind) + '　<code>' + ref +
      '</code><br><small>' + refs[i].join('　') + '</small></div>';
  });
  const relations = pagesGraph.edges.map(edge => {
    const label = edge.kind === 'requires' ? '依赖' : '前往';
    const evidence = edge.evidence.map(pair => {
      const i = steps.get(pair.to);
      return '<a href="#step-' + i + '">第 ' + (i + 1) + ' 步</a>';
    });
    return '<code>' + escape(edge.from) + '</code> ' + label + ' <code>' + escape(edge.to) +
      '</code>　' + linkTo(edge.id) + '　' + (evidence.join('、') || '仅声明，待验证');
  });
  const groups = new Map();
  const labels = new Map(pages.map(p => [p.location, (p.registrations ?? [])
    .map(r => escape(r.path) + (r.line ? ':' + escape(r.line) : '')).join(' · ')]));
  let segment = 0;
  const timeline = visits.map((v, i) => {
    if (!groups.has(v.location)) groups.set(v.location, []);
    groups.get(v.location).push(`<a href="#step-${i}">${i + 1} · ${escape(v.title)}</a>`);
    const heading = v.start ? `<h2>第 ${++segment} 段访问</h2>` : '';
    const origin = v.start ? '起点' : `来自 <a href="#step-${i - 1}">${escape(visits[i - 1].title)}</a>`;
    return `${heading}<article id="step-${i}"><a href="${v.image}"><img loading="lazy" src="${v.image}" alt="${escape(v.title)}"></a>
      <div><small>${i + 1}　${origin}</small><h3>${escape(v.title)}</h3><p><code>${escape(v.location)}</code></p>
      <p>${escape(v.action)}</p>${v.issue ? '<p><strong>' + escape(v.issue) + '</strong></p>' : ''}
      <small>${escape(v.id)}　${labels.get(v.location) || ''}</small><p>关联资源　${linkTo('visit:' + v.id)}　<a href="#overview">返回索引</a></p></div></article>`;
  }).join('');
  const section = (name, rows, open = false) => rows.length
    ? `<details${open ? ' open' : ''}><summary>${name} · ${rows.length}</summary><ul>${rows.map(row => '<li>' + row + '</li>').join('')}</ul></details>` : '';
  const index = [...groups].map(([location, links]) => `<code>${escape(location)}</code>　${links.join('　')}`);
  const issues = visits.flatMap((v, i) => v.issue ? [`<a href="#step-${i}">${escape(v.title)}</a>　${escape(v.issue)}`] : []);
  const row = location => `<code>${escape(location)}</code>　<small>${labels.get(location) || ''}</small>`;
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'">
    <title>Fliwright · ${escape(scenario)}</title><style>${style}</style></head><body>
    <header id="overview"><small>FLIWRIGHT　/　${escape(scenario)}</small><h1>页面探索地图</h1>
    <p>已到达 <b>${stats.reached} / ${stats.candidates}</b> 条静态路由　清单外界面 ${stats.discovered.length}　截图记录 ${visits.length}</p>
    <small>版本　${escape(revision)}</small></header>
    ${section('关联资源', rows)}${section('页面关系', relations, true)}${section('页面索引', index, true)}${section('有问题的访问记录', issues, true)}
    ${section('待探索', stats.pending.map(row), true)}${section('已记录阻塞', stats.blocked.map(([location, reason]) => row(location) + '　' + escape(reason)))}
    ${timeline}</body></html>`;
}

export async function report(directory, map, stats) {
  for (const image of new Set(map.visits.map(v => v.image))) {
    if (typeof image !== 'string' || !/^[a-f0-9]{64}\.png$/.test(image)) throw Error('Invalid screenshot name');
    const bytes = await readFile(join(directory, image));
    if (createHash('sha256').update(bytes).digest('hex') + '.png' !== image) throw Error('Screenshot mismatch: ' + image);
  }
  const path = resolve(directory, 'exploration.html');
  const tmp = path + '.' + randomUUID();
  try {
    await writeFile(tmp, html(map, stats), { mode: 0o600, flag: 'wx' });
    await rename(tmp, path);
  } finally { await rm(tmp, { force: true }); }
  return { path, reached: stats.reached, candidates: stats.candidates, visits: stats.visits,
    discovered: stats.discovered.length, pending: stats.pending.length, blocked: stats.blocked.length, issues: stats.followUp.length };
}
