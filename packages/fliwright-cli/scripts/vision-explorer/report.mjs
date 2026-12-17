import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const seconds = ms => (ms / 1000).toFixed(2) + ' s';

export async function writeNavigationReport(directory, result) {
  const { pages, runs, after, budget, spent, blocked, eligible, interactions: counts } = result;
  const attempts = runs.flatMap(run => run.attempts);
  const names = new Map(pages.map(page => [page.evidenceId, page.page]));
  const reasons = { 'unverified-callback': '未证实为单一直接跳转', 'no-exact-key': '源码缺少精确 Key',
    'raw-gesture-only': '仅发现手势注册', 'semantic-action-only': '仅有语义线索',
    'no-scroll-range': '当前无滚动范围', disabled: '控件已禁用', 'ambiguous-identity': '绑定不唯一',
    'outside-viewport': '位于视口外', 'occluded-or-ambiguous': '遮挡或无法命中',
    background: '全屏手势区域', selected: '当前选中项', scroll: '滚动不在导航策略内',
    'branch-switch': 'Tab 切换', back: '返回', 'page-switch': '分页切换',
    'state-update': '状态更新', 'notifier-call': 'Notifier 调用', haptic: '触觉反馈',
    prohibited: '策略禁止', 'needs-review': '绑定待审核', 'unverified-control': '控件绑定未验证',
    'unverified-destination': '无法确认固定路由', 'unstable-target': '派发前布局变化',
    'frontier-exhausted': '当前可探索分支已走完', 'step-budget': '剩余预算不足以执行下一条路径',
    'frontier-blocked': '存在受阻分支', 'destination-diverged': '实际目的页与源码不一致' };
  const describe = key => escape(reasons[key] ?? key);
  const timeline = runs.map(run => `<tr><td>${run.from ? `<a href="#p${run.from}">#${run.number} ${escape(run.name)}</a>` : '观察起点'}</td>
    <td>${run.attempts.length}</td><td>${escape(names.get(run.evidenceId) ?? reasons[run.reason] ?? run.reason)}${run.retrying ? '，重新排队' : ''}</td><td>${seconds(run.ms)}</td></tr>`);
  const sections = [];
  for (const [index, page] of pages.entries()) {
    const png = await readFile(join(directory, `${index + 1}-controls.png`), 'base64');
    const rows = page.controls.map(control => {
      const { number, eligible, destination, interactions, destinations, callbacks, basis } = control;
      const feature = page.features.find(item => item.number === number);
      const name = feature?.name;
      const status = page.declined?.some(item => item.number === number) ? '本轮跳过' : eligible ? `可导航至 ${escape(destination)}` : describe(control.reason);
      const binding = basis === 'key' ? '精确 Key' : basis === 'key-template' ? '模板 Key' : '待绑定';
      const hints = [...new Set(interactions)].map(describe);
      if (control.overlaps) hints.push(`与 #${control.overlaps} 区域重合`);
      if (destinations.length && !eligible) hints.push(`候选 ${destinations.map(escape).join('、')}`);
      if (callbacks.length) hints.push(`<code>${callbacks.map(escape).join('、')}</code>`);
      const sites = new Set();
      for (const source of control.sources ?? []) {
        const site = source.callback ?? source;
        sites.add(`<code>${escape(source.key)} · ${escape(site.path)}:${escape(site.line)}</code>`);
      }
      hints.push(...sites);
      if (feature?.note) hints.push(escape(feature.note));
      const type = control.kind === 'scroll' ? '滚动' : '点击';
      return `<tr><td>${number}</td><td>${escape(name ?? '待核对')}<br><small>${type} · ${escape(control.widget)}</small></td>
        <td>${binding}<br><small>${hints.join(' · ')}</small></td><td>${status}</td></tr>`;
    });
    sections.push(`<section id="p${index + 1}"><img src="data:image/png;base64,${png}" alt="编号截图"><div>
      <h2>${escape(page.page)}</h2><p>${page.reviewMs === undefined ? '模型用时 ' + seconds(page.modelMs) : '会话复核 ' + seconds(page.reviewMs)} · ${page.controls.filter(item => item.eligible).length} 个可执行入口</p>
      <table><thead><tr><th>编号</th><th>入口标注</th><th>源码线索</th><th>导航判定</th></tr></thead><tbody>${rows.join('')}</tbody></table>
      ${page.unmapped.length ? `<p>待绑定线索　${escape(page.unmapped.join('、'))}</p>` : ''}</div></section>`);
  }
  const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
  <title>Fliwright · 白盒只读探索</title><style>
  body{max-width:1000px;margin:auto;padding:4vw;background:#f3f5f8;color:#182b43;font:15px/1.6 system-ui;overflow-wrap:anywhere}
  header,section{background:white;border-radius:16px;padding:24px;margin:20px 0}h1,h2{margin:0}p,small{color:#506176}a{color:#0758be}
  table{width:100%;border-collapse:collapse;text-align:left;font-size:14px}td,th{padding:6px;border-bottom:1px solid #eef1f6}
  section{display:grid;grid-template-columns:32% 1fr;gap:28px}img{width:100%;max-width:393px}summary{cursor:pointer}
  @media(max-width:680px){section{display:block;padding:12px}}</style>
  <small>FLIWRIGHT / ${escape(result.scenario)} / safe-navigation</small><h1>白盒只读探索</h1>
  <header><h2>本轮到达 ${result.observed.length} 个已映射页面</h2><p>${escape(result.observed.join(' · '))}</p>
  <p>使用 ${spent} / ${budget} 步预算，含起点观察与前置路径。实际派发 ${attempts.length} 次，耗时 ${seconds(result.elapsedMs)}。${describe(result.reason)}。</p>
  ${result.mode === 'source-session' ? `<p>当前会话复核耗时 ${seconds(result.reviewMs)}，含阅读源码、查图和等待输入。源码备注来自本次会话，仅供核对。</p>` : ''}
  <h2>从画面到执行</h2>
  <p>逐帧共 ${counts.numbered} 个编号，含 ${counts.taps} 个点击候选和 ${counts.scrolls} 个滚动区域。其中 ${counts.named} 个编号有标注。</p>
  <table><thead><tr><th>点击候选</th><th>Flutter 可用</th><th>身份稳定</th><th>匹配源码精确 Key</th><th>获准导航</th></tr></thead>
  <tbody><tr><td>${counts.taps}</td><td>${counts.availableTaps}</td><td>${counts.stableTaps}</td><td>${counts.exactTaps}</td><td>${counts.eligible}</td></tr></tbody></table>
  <p>按帧累计，同一控件可能多次出现。全屏手势也可能命中。模型名称和源码候选目的地均需核对，实际跳转见下表。</p>
  <table><thead><tr><th>入口</th><th>派发次数</th><th>实际结果</th><th>路径用时</th></tr></thead><tbody>${timeline.join('')}</tbody></table>
  <p>同一计划累计到达 ${after.visited} / ${after.pages} 页，另有 ${after.unmapped} 个未映射界面。源码分析得到 ${result.staticCandidates} 个控件候选、${after.entries} 条入口记录，其中 ${eligible.length} 条通过静态检查。</p>
  <details><summary>查看静态分析与导航目标</summary><p>${Object.entries(blocked).map(([key,n]) => `${describe(key)} ${n}`).join(' · ')}</p>
  <table>${eligible.map(item => `<tr><td>${escape(item.key)}</td><td>${escape(item.destination)}</td></tr>`).join('')}</table></details></header>
  ${sections.join('')}</html>`;
  await writeFile(join(directory, 'map.html'), html, { mode: 0o600 });
}

export async function writeReport(directory, { pages, transitions, snapshot, scenario, stopped, stats, schedule }) {
  const names = new Map();
  for (const { location, page } of pages) {
    if (location && !names.has(location.surfaceId)) names.set(location.surfaceId, page);
  }
  const name = location => escape(names.get(location?.surfaceId) ?? '未命名页面');
  const outcomes = { transition: '页面切换', 'state-change': '页面状态变化', 'no-change': 'Bridge 状态标识未变', popup: '弹层变化', unknown: '结果未知' };
  const reason = stopped ?? snapshot.reason;
  const reasons = { 'step-budget': '已达步数上限', 'confirmation-required': '剩余动作需要授权', 'no-current-choice': '当前页没有合适的动作',
    'frontier-exhausted': '本轮授权动作已全部验证', 'frontier-blocked': '当前没有可执行的授权路径',
    'model-abstained': '模型未选择当前入口', 'unverified-action': '动作缺少有效反馈', 'time-budget': '已达时间上限',
    'memory-miss': '现场与保存路径不匹配', 'memory-diverged': '执行结果偏离保存路径' };
  const priorities = { 'new-control': '尝试新控件', local: '同页操作', scroll: '滚动列表', 'new-navigation': '探索新入口',
    visit: '访问本轮未到达页面', backtrack: '回到待探索分支', return: '返回已访问页面' };
  const modelPages = pages.filter(page => !page.reused);
  const modelMs = modelPages.reduce((total, page) => total + page.modelMs, 0);
  const local = pages.filter(page => page.reused && !page.memoryEvidence);
  const modes = { auto: '增量探索', learn: '首次学习', replay: '本地回放' };
  const sourceOf = page => {
    if (page.memoryEvidence) return '跨任务记忆';
    if (page.reused) return `<a href="#frame-${page.planFrame}">沿用第 ${page.planFrame} 帧</a>`;
    return 'Codex';
  };
  const path = transitions.map(step => {
    const label = step.outcome === 'transition' ? name(step.to) : escape(step.name);
    return `<a href="#frame-${step.pageIndex}">${label}</a>`;
  });
  const pending = new Map();
  if (schedule) {
    for (const item of snapshot.pending) {
      const index = pages.findIndex(page => page.location.surfaceId === item.surfaceId && page.location.stateId === item.stateId &&
        page.controls.some(control => control.actionId === item.actionId));
      const page = pages[index];
      const number = page?.controls.find(control => control.actionId === item.actionId)?.number;
      const label = page?.features.find(feature => feature.number === number)?.name;
      if (pending.has(item.actionId) && !label) continue;
      const link = page ? `<a href="#frame-${index + 1}">${name(item)} #${number}</a>` : name(item);
      pending.set(item.actionId, `<tr><td>${link}</td><td>${escape(label ?? '待核对')}</td><td><code>${escape(item.actionId)}</code></td></tr>`);
    }
  }
  const timeline = transitions.map(step => {
    const page = pages[step.pageIndex - 1];
    const result = page.changedSamples >= 8 ? '点击区域变化' : outcomes[step.outcome];
    return `<tr><td><a href="#frame-${step.pageIndex}">${step.pageIndex}. ${escape(step.name)}</a></td>
      ${schedule ? `<td>${priorities[page.schedule?.reason] ?? '—'}</td>` : ''}
      <td>${sourceOf(page)}</td><td>${result}</td><td>${seconds(step.stepMs)}</td></tr>`;
  });
  const frames = [];
  for (const [index, page] of pages.entries()) {
    const n = index + 1;
    const step = transitions.find(item => item.pageIndex === n);
    const png = await readFile(join(directory, n + '-controls.png'), 'base64');
    const labels = new Map(page.features.map(item => [item.number, item.name]));
    const controls = page.controls.map(({ number, kind, eligible }) =>
      `<tr><td><b class="${eligible ? 'active' : ''}">${number}</b></td><td>${escape(labels.get(number) ?? '未命名')}</td>
      <td>${kind === 'scroll' ? '滚动' : '点击'}</td><td>${page.priority.indexOf(number) + 1 || '—'}</td></tr>`).join('');
    frames.push(`<section id="frame-${n}">
      <details><summary><img alt="第 ${n} 帧编号截图，点击放大" src="data:image/png;base64,${png}"></summary></details>
      <div><small>FRAME ${String(n).padStart(2, '0')}　/　${page.reused ? sourceOf(page) : '模型用时 ' + seconds(page.modelMs)}</small>
      <h2>${escape(page.page)}</h2>
      <p>${step ? `已执行 <strong>#${page.priority[0]} ${escape(step.name)}</strong> → ${name(step.to)} · ${outcomes[step.outcome] ?? '待核实'}<br>
      派发至验证完成 ${seconds(step.feedbackMs)} · ${step.firstChangeMs == null ? '期间未检测到画面变化' : '首次画面变化 ' + step.firstChangeMs + ' ms'}
      ${page.changedSamples == null ? '' : `<br>点击区域有 ${page.changedSamples} 个采样点变化`}` : '此帧没有已记录的操作'}</p>
      <table><thead><tr><th>编号</th><th>模型识别的功能</th><th>动作</th><th>优先级</th></tr></thead><tbody>${controls}</tbody></table>
      ${page.unmapped.length ? `<p>模型推测的未绑定入口　${escape(page.unmapped.join('、'))}</p>` : ''}</div></section>`);
  }
  const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
  <title>Fliwright · 视觉探索记录</title><style>
  body{max-width:960px;padding:4vw;margin:auto;background:#f3f5f8;color:#1a2a40;font:15px/1.6 system-ui;overflow-wrap:anywhere}
  h1,h2{margin:.2em 0;line-height:1.3}small,p{color:#526277}small{font-variant-numeric:tabular-nums}
  nav,section{background:white;padding:24px;margin:20px 0;border-radius:16px}nav{line-height:2.2}
  a,strong{color:#0956ca}section{display:grid;grid-template-columns:28% 1fr;gap:28px}
  img{display:block;width:100%;border-radius:10px}summary{list-style:none;cursor:zoom-in}
  section:has(details[open]){display:block}details[open] summary{max-width:520px;margin:0 auto 20px;cursor:zoom-out}
  table{width:100%;border-collapse:collapse;text-align:left;font-size:14px}td,th{padding:6px;border-bottom:1px solid #eef1f6}
  th{color:#526277;white-space:nowrap}b{display:inline-block;text-align:center;min-width:24px;color:white;background:#454545;border-radius:6px}
  b.active{background:#0956ca}@media(max-width:660px){section{display:block;padding:14px}summary{max-width:240px;margin:0 auto 20px}}
  </style><small>FLIWRIGHT　/　${escape(scenario)}</small><h1>${schedule ? '自主探索 · ' : ''}${modes[stats.mode]}</h1>
  ${schedule ? `<p>本轮验证 ${schedule.verified.length} / ${schedule.authorized} 个授权动作，使用 ${schedule.attempts} / ${schedule.budget} 步。启动时有 ${schedule.historical} 个动作具备历史证据。<br>
  另有 ${pending.size} 个不同动作等待授权。${schedule.remaining.length ? `<br>本轮尚未验证　${escape(schedule.remaining.join('、'))}` : ''}</p>` : ''}
  <p>${snapshot.visited.length} 个页面 · ${transitions.length} 次操作 · ${escape(reasons[reason] ?? reason)}<br>
  Robot 用时 ${seconds(snapshot.elapsedMs)}，含准备与存储 ${seconds(stats.elapsedMs)}。模型调用 ${stats.modelCalls} 次，共 ${seconds(modelMs)}。跨任务记忆命中 ${stats.memoryHits} 次，轮内复用 ${local.length} 次。</p>
  <nav>${[name(pages[0]?.location), ...path].join(' → ')}</nav>
  ${timeline.length ? `<nav><table><thead><tr><th>操作</th>${schedule ? '<th>调度依据</th>' : ''}<th>计划来源</th><th>观察结果</th><th>整步用时</th></tr></thead>
    <tbody>${timeline.join('')}</tbody></table><small>整步用时包含观察、决策、执行和验证。点击区域变化仅表示局部画面发生变化。</small></nav>` : ''}
  ${pending.size ? `<nav><details><summary style="cursor:pointer">查看 ${pending.size} 个待授权动作</summary><table><thead><tr><th>页面与编号</th><th>模型识别</th><th>动作 ID</th></tr></thead><tbody>${[...pending.values()].join('')}</tbody></table></details></nav>` : ''}
  <p>点击路径查看进入该状态前的操作，点击图片放大。蓝色编号可供 Agent 选择，灰色仅供识别。页面和功能名称来自模型，操作结果来自 Flutter 观测。首次画面变化也可能由动画触发。</p>
  ${frames.join('')}</html>`;
  await writeFile(join(directory, 'map.html'), html, { mode: 0o600 });
}
