const personas = [
  { id: 'anna', name: 'Anna', role: '新用户', device: 'iPhone 16 Pro', os: 'iOS 18.5', progress: '18/50 步 · 8 页面', action: '理解订单列表', state: '探索中', avatar: 'A', tone: 'ok' },
  { id: 'grace', name: 'Grace', role: '大字体用户', device: 'iPhone SE', os: 'iOS 17.4 · 150% 字体', progress: '23/50 步 · 11 页面', action: '检查确认按钮', state: '发现 1 个问题', avatar: 'G', tone: 'warn' },
  { id: 'malik', name: 'Malik', role: '急躁用户', device: 'Pixel 9', os: 'Android 15', progress: '0/50 步', action: '等待设备', state: '等待设备', avatar: 'M', tone: 'ok' },
  { id: 'clara', name: 'Clara', role: '海外用户', device: 'Pixel 8', os: 'Android 14 · ar-SA · RTL', progress: '50/50 步 · 16 页面', action: '探索任务已完成', state: '已完成', avatar: 'C', tone: 'ok' },
];

const traces = {
  anna: [
    ['✓', '观察', '首页', '14:32:01'],
    ['✓', '决策', '“订单”是当前最可能的入口', '14:32:03'],
    ['✓', '操作', '点击 “订单”', '14:32:04'],
    ['✓', '结果', '订单列表 · 页面已稳定', '14:32:05'],
    ['▷', '观察', '发现 3 个订单状态 · 等待 Agent', '14:32:08'],
  ],
  grace: [
    ['✓', '观察', '确认交易页面', '14:33:11'],
    ['✓', '决策', '检查大字体下的主要操作', '14:33:14'],
    ['!', '问题', '按钮文字可能被截断', '14:33:18'],
    ['▷', '观察', '等待页面稳定后复核', '14:33:21'],
  ],
  malik: [['○', '等待', '设备资源可用', '—']],
  clara: [
    ['✓', '观察', '首页 · RTL 布局', '14:28:01'],
    ['✓', '操作', '打开个人中心', '14:28:06'],
    ['✓', '结果', '语言切换入口可见', '14:28:08'],
    ['✓', '结果', '任务完成 · 无新增问题', '14:31:42'],
  ],
};

let selectedPersona = 'anna';
let activeSurface = 'devices';
let selectedTrace = 1;
let selectedNode = 'detail';

const app = document.querySelector('#app');
const toast = document.querySelector('#toast');

function personaCard(persona) {
  const selected = persona.id === selectedPersona ? ' selected' : '';
  return `<article class="device-card${selected}" data-persona="${persona.id}">
    <div class="device-card-head">
      <div><div class="persona-name"><span class="avatar">${persona.avatar}</span>${persona.name} · ${persona.role}</div><div class="persona-sub">${persona.device} · ${persona.os}</div></div>
      <span class="state-pill ${persona.tone === 'warn' ? 'warn' : ''}">${persona.state}</span>
    </div>
    <div class="phone-stage"><div class="phone"><div class="screen">
      <div class="screen-bar"><span>9:41</span><span>⌁ 100%</span></div>
      <h3>${persona.id === 'grace' ? '确认交易' : persona.id === 'clara' ? 'الرئيسية' : persona.id === 'malik' ? '设备等待中' : '订单列表'}</h3>
      <p>${persona.id === 'grace' ? '请确认你的订单信息' : persona.id === 'malik' ? '设备将在可用时自动开始' : '最近的业务活动与状态'}</p>
      <div class="screen-chip">${persona.id === 'grace' ? '大字体预览' : persona.id === 'clara' ? 'RTL' : '测试环境'}</div>
      <div class="screen-row"><span>${persona.id === 'grace' ? '确认订单' : persona.id === 'malik' ? '等待资源' : '待支付订单'}</span><b>›</b></div>
      <div class="screen-row"><span>${persona.id === 'clara' ? 'الإعدادات' : '账户与设置'}</span><b>›</b></div>
    </div></div></div>
    <div class="device-card-foot"><div class="action-copy"><strong>${persona.action}</strong><span>${persona.progress}</span></div><div class="mini-actions"><button data-action="focus" title="聚焦设备">聚焦</button><button data-action="takeover" title="接管设备">接管</button><button data-action="popout" title="弹出窗口">↗</button></div></div>
  </article>`;
}

function mapNode(id, cls, title, meta) {
  const selected = selectedNode === id ? ' selected' : '';
  return `<button class="map-node ${cls}${selected}" data-node="${id}"><strong>${title}</strong><span>${meta}</span></button>`;
}

function render() {
  app.innerHTML = `<div class="app">
    <header class="topbar"><div class="traffic"><i></i><i></i><i></i></div><div class="brand">Fliwright Studio</div><div class="crumb">⌄ <strong>Exio App</strong> / <span>main</span></div><div class="top-spacer"></div><div class="top-status"><i class="live-dot"></i> 本地环境就绪</div><button class="top-agent" data-action="agent">✦ Agent</button><button class="icon-btn" data-action="settings" title="设置">⚙</button></header>
    <main class="main">
      <aside class="sidebar"><div class="side-title">Explore task</div><div class="task-card"><h2>订单模块探索</h2><p>目标驱动 · Hybrid</p><div class="task-meta"><span>2/4 active</span><span>18/50 avg</span></div></div>
        <nav class="nav"><button class="active">⌁ 探索控制室</button><button>◌ 探索模板</button><button>♧ 用户画像</button><button>▦ 历史任务</button></nav>
        <div class="queue"><div class="side-title">Queue</div><div class="queue-row"><span>待运行 Persona</span><strong>2</strong></div><div class="queue-row"><span>待审核问题</span><strong>2</strong></div><div class="queue-row"><span>候选资产</span><strong>4</strong></div></div>
      </aside>
      <section class="workspace"><div class="workspace-head"><div class="head-copy"><h1>订单模块探索</h1><p>运行中 · 08:32 · 4 个 Persona · 本地设备组「双端验证」</p></div><div class="tabs"><button class="tab ${activeSurface === 'devices' ? 'active' : ''}" data-surface="devices">实时设备</button><button class="tab ${activeSurface === 'map' ? 'active' : ''}" data-surface="map">App Map</button><button class="tab ${activeSurface === 'findings' ? 'active' : ''}" data-surface="findings">问题发现 <b>3</b></button></div><div class="head-actions"><span class="budget">$1.26 / $5.00</span><button class="ghost-btn" data-action="pause">Ⅱ 暂停</button><button class="primary-btn" data-action="stop">停止</button></div></div><div class="surface">${surfaceMarkup()}</div>${traceMarkup()}</section>
      <aside class="inspector">${inspectorMarkup()}</aside>
    </main>
    <footer class="statusbar"><span><strong>2</strong> 台设备活跃</span><span><strong>1</strong> 个 Agent 任务</span><span><strong>2</strong> 个问题待审核</span><span class="status-spacer"></span><span>追踪保存至 <strong>.fliwright/explorations/</strong></span></footer>
  </div><div class="toast" id="toast" role="status" aria-live="polite"></div>`;
  wireEvents();
}

function surfaceMarkup() {
  if (activeSurface === 'map') return `<div class="surface-toolbar"><div><h2>应用页面地图</h2><span>默认页面层 · 点击页面展开业务状态</span></div><button class="ghost-btn" data-action="arrange">自动排列</button></div><div class="map-surface"><div class="map-inner"><div class="map-edge edge-a"></div><div class="map-edge edge-b"></div><div class="map-edge edge-c"></div><div class="map-edge edge-d"></div>${mapNode('home','node-home','首页','4 Persona · 观察过')}${mapNode('orders','node-orders','订单列表','3 Persona · 12 次访问')}${mapNode('detail','node-detail','订单详情','点击展开状态')}${mapNode('profile','node-profile','个人中心','2 Persona · 1 发现')}${mapNode('error','node-error','接口异常','待审核 · 2 次') }<div class="map-legend"><span><b>●</b> 已观察</span><span><b>✦</b> AI 探索</span><span><b>✓</b> 本地验证</span><span><b>!</b> 有问题</span></div></div></div>`;
  if (activeSurface === 'findings') return `<div class="surface-toolbar"><div><h2>问题发现</h2><span>按证据状态审核，不把疑似问题直接视为失败</span></div><button class="ghost-btn" data-action="filter">待审核 2 ▾</button></div><div class="finding-list"><div class="finding-row selected"><div class="finding-mark">!</div><div><strong>大字体下按钮文字截断</strong><span>Grace · iPhone SE · 重现 3/3</span></div><b>待确认</b></div><div class="finding-row"><div class="finding-mark">!</div><div><strong>订单列表返回后未刷新</strong><span>Anna · iPhone 16 Pro · 重现 2/2</span></div><b>待确认</b></div><div class="finding-row confirmed"><div class="finding-mark">✓</div><div><strong>取消接口错误提示不清晰</strong><span>Clara · Pixel 8 · 已有证据</span></div><b>已确认</b></div><div class="finding-evidence"><h3>大字体下确认交易按钮无法完整显示</h3><p>在 150% 字体环境下，按钮标签被截断，但仍然可以点击。需要人工确认是否构成可用性问题。</p><div class="evidence-strip"><div>失败截图</div><div>Widget 快照</div><div>重放路径</div></div><div class="inspector-actions"><button data-action="confirm">确认问题</button><button data-action="ignore">标记误报</button><button data-action="candidate">生成候选测试</button></div></div></div>`;
  return `<div class="surface-toolbar"><div><h2>实时设备</h2><span>选中 Persona 查看轨迹、设备动作和证据</span></div><div><button class="ghost-btn" data-action="arrange">自动排列</button><button class="ghost-btn" data-action="performance">自动性能</button></div></div><div class="device-grid">${personas.map(personaCard).join('')}</div>`;
}

function traceMarkup() {
  const persona = personas.find((item) => item.id === selectedPersona);
  const rows = traces[selectedPersona] || [];
  return `<div class="trace"><div class="trace-title"><h2>探索轨迹</h2><p>${persona.name} · ${persona.device}</p><button class="ghost-btn" data-action="replay">↻ 重放路径</button></div><div class="trace-list">${rows.map((row, index) => `<div class="trace-row ${row[0] === '!' ? 'warn' : ''} ${selectedTrace === index ? 'selected' : ''}" data-trace="${index}"><span class="mark">${row[0]}</span><b>${row[1]}</b><span>${row[2]}</span><time>${row[3]}</time></div>`).join('')}</div></div>`;
}

function inspectorMarkup() {
  const persona = personas.find((item) => item.id === selectedPersona);
  if (activeSurface === 'findings') return `<h2>发现详情</h2><p class="inspector-sub">问题审核 · ${persona.name} 的证据</p><div class="inspector-section"><h3>摘要</h3><div class="kv"><span>问题</span><strong>按钮文字可能被截断</strong><span>状态</span><strong style="color:var(--amber)">待确认</strong><span>重现</span><strong>3 / 3</strong></div></div><div class="inspector-section"><h3>上下文</h3><div class="kv"><span>Persona</span><strong>Grace · 大字体用户</strong><span>设备</span><strong>iPhone SE</strong><span>环境</span><strong>iOS 17.4 · 150%</strong></div></div><div class="inspector-section"><h3>证据</h3><div class="evidence"><div><b>截图</b>确认页面的主操作区域</div><div><b>Widget 快照</b>按钮语义仍可定位</div><div><b>探索轨迹</b>订单列表 → 订单详情 → 确认</div></div></div><div class="inspector-actions"><button data-action="confirm">确认问题</button><button data-action="candidate">生成候选测试</button><button data-action="agent">交给 Agent 分析</button></div>`;
  if (activeSurface === 'map') { const title = selectedNode === 'detail' ? '订单详情' : selectedNode === 'orders' ? '订单列表' : selectedNode === 'error' ? '接口异常' : '首页'; return `<h2>${title}</h2><p class="inspector-sub">页面节点 · 点击展开业务状态</p><div class="inspector-section"><h3>访问概览</h3><div class="kv"><span>访问 Persona</span><strong>Anna · Grace · Clara</strong><span>最近访问</span><strong>14:33:18</strong><span>本地测试</span><strong>未关联</strong></div></div><div class="inspector-section"><h3>业务状态</h3><div class="evidence"><div><b>待支付</b>Mock: order.pending · 2 条轨迹</div><div><b>已取消</b>操作后观察到 · 1 条轨迹</div><div><b>接口异常</b>待审核 · 1 个问题发现</div></div><div class="confidence"><i></i></div><p class="inspector-sub">状态识别置信度 87% · 来源：Widget + Mock + 轨迹</p></div><div class="inspector-actions"><button data-action="open-device">在设备中打开</button><button data-action="explore">从此处探索</button><button data-action="candidate">生成候选 Flow</button></div>`; }
  return `<h2>${persona.name} · ${persona.role}</h2><p class="inspector-sub">${persona.device} · ${persona.os}</p><div class="inspector-section"><h3>探索状态</h3><div class="kv"><span>当前页面</span><strong>${persona.id === 'grace' ? '确认交易' : '订单列表'}</strong><span>当前动作</span><strong>${persona.action}</strong><span>进度</span><strong>${persona.progress}</strong><span>问题</span><strong style="color:${persona.tone === 'warn' ? 'var(--amber)' : 'var(--teal)'}">${persona.tone === 'warn' ? '1 待确认' : '0'}</strong></div></div><div class="inspector-section"><h3>环境</h3><div class="kv"><span>场景</span><strong>已登录新用户</strong><span>语言</span><strong>${persona.id === 'clara' ? 'ar-SA · RTL' : 'zh-CN'}</strong><span>字体</span><strong>${persona.id === 'grace' ? '150%' : '100%'}</strong></div></div><div class="inspector-section"><h3>当前证据</h3><div class="evidence"><div><b>页面截图</b>已保存 · 点击轨迹节点查看</div><div><b>Widget 快照</b>已采集 · 42 个可见节点</div><div><b>决策摘要</b>只展示行动依据，不保存完整思维过程</div></div></div><div class="inspector-actions"><button data-action="takeover">接管设备</button><button data-action="pause">暂停 Persona</button><button data-action="popout">弹出设备</button></div>`;
}

function notify(message) { const node = document.querySelector('#toast'); node.textContent = message; node.classList.add('show'); window.clearTimeout(window.__toast); window.__toast = window.setTimeout(() => node.classList.remove('show'), 2200); }

function wireEvents() {
  document.querySelectorAll('[data-surface]').forEach((button) => button.addEventListener('click', () => { activeSurface = button.dataset.surface; render(); }));
  document.querySelectorAll('[data-persona]').forEach((card) => card.addEventListener('click', (event) => { if (event.target.closest('button')) return; selectedPersona = card.dataset.persona; selectedTrace = 0; render(); }));
  document.querySelectorAll('[data-trace]').forEach((row) => row.addEventListener('click', () => { selectedTrace = Number(row.dataset.trace); notify('已定位到该步骤的截图、Widget 快照和决策摘要'); render(); }));
  document.querySelectorAll('[data-node]').forEach((node) => node.addEventListener('click', () => { selectedNode = node.dataset.node; notify('已展开页面节点，可查看业务状态'); render(); }));
  document.querySelectorAll('[data-action]').forEach((button) => button.addEventListener('click', () => {
    const action = button.dataset.action;
    const labels = { pause: '探索任务已暂停，可随时继续', stop: '已请求停止探索任务', takeover: '设备已暂停 Agent 决策，进入人工接管', popout: '已打开设备独立窗口', focus: '已聚焦设备画布', replay: '正在准备从当前步骤重放路径', arrange: '设备和页面节点已自动排列', performance: '性能模式：按焦点动态调整帧率', confirm: '问题已标记为待修复候选', ignore: '已标记为需要人工复核的误报', candidate: '已生成候选资产草稿，等待审查', explore: '已创建从该页面继续探索的任务', 'open-device': '正在设备中重放到该页面', agent: '已打开 Agent 侧栏', settings: '设置面板将在原型下一版接入', filter: '筛选：待审核问题' };
    notify(labels[action] || '操作已记录');
  }));
}

render();
