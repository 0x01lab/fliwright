// Throwaway Studio design study. All projects, devices, writes and runs are simulated in memory.
const paths = {
  project: 'M2 6q0-2 2-2h5l2 2h9q2 0 2 2v10q0 2-2 2H4q-2 0-2-2ZM2 9h20',
  data: 'M3 6a9 3.5 0 1 0 18 0 9 3.5 0 1 0-18 0 M3 6v12a9 3.5 0 0 0 18 0V6 M3 12a9 3.5 0 0 0 18 0',
  logo: 'M2 7 12 2 22 7 12 12Z M2 12 12 17 22 12 M2 17 12 22 22 17',
  panel: 'M3 4h18v16H3z M9 4v16',
  branch: 'M6 3v12m0 0a3 3 0 1 0 .01 0 M18 9a3 3 0 1 0-.01 0 M18 9c0 8-12 3-12 7',
  down: 'M6 9l6 6 6-6',
  right: 'M9 6l6 6-6 6',
  left: 'M15 6l-6 6 6 6',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6',
  map: 'M3 5l6-3 6 3 6-3v17l-6 3-6-3-6 3z M9 2v17 M15 5v17',
  explore: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M16 8l-2 6-6 2 2-6z',
  changes: 'M5 3h10l4 4v14H5z M14 3v5h5 M9 14h6 M12 11v6',
  history: 'M3 12a9 9 0 1 0 2-6L3 8m0-5v5h5 M12 7v6l3 2',
  device: 'M8 2h8q3 0 3 3v14q0 3-3 3H8q-3 0-3-3V5q0-3 3-3 M10 18h4',
  http: 'M8 6H5q-2 0-2 2v10q0 2 2 2h14q2 0 2-2V8q0-2-2-2h-3 M3 11h18 M12 3v5 M9 5l3 3 3-3 M7 15h2',
  ws: 'M2 12h4l3-8 5 16 3-8h5',
  form: 'M5 3h14v18H5z M9 8h6 M9 12h6 M9 16h2',
  flow: 'M8 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M8 6h8q5 0 5 3t-5 3H8q-5 0-5 3t5 3h13 M17 14l4 4-4 4',
  script: 'M9 6l-6 6 6 6 M15 6l6 6-6 6',
  support:
    'M3 7h5m5 0h8M3 17h9m5 0h4 M13 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0 M17 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
  test: 'M12 2 22 12 12 22 2 12Z M8 12l3 3 5-6',
  check: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M8 12l3 3 5-6',
  clear: 'M6 6l12 12 M6 18 18 6',
  refresh: 'M20 11a8 8 0 1 0-1 6 M20 4v7h-7',
  plus: 'M4 12h16 M12 4v16',
  play: 'M6 4l14 8-14 8z',
  stop: 'M5 5h14v14H5z',
  lock: 'M5 10h14v11H5z M8 10V7a4 4 0 1 1 8 0v3',
  agent: 'M10 3Q10 12 2 13Q10 13 10 22Q11 13 19 13Q11 12 10 3 M19 2v6 M16 5h6',
  file: 'M5 3h10l4 4v14H5z M14 3v5h5',
  copy: 'M8 8h13v13H8Z M15 5V3H3v12h2',
  more: 'M5 12h.1 M12 12h.1 M19 12h.1',
};
const icon = (key) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[key]}" ${key === 'more' ? 'stroke-width="3.7"' : ''}/></svg>`;
const esc = (text) =>
  String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const btn = (action, label, kind = '', symbol = '', tip = label, disabled = false) =>
  `<button class="${kind}" data-do="${action}" title="${esc(tip)}" aria-label="${esc(tip)}" ${disabled ? 'disabled' : ''}>${symbol ? icon(symbol) : ''}${esc(label)}</button>`;
const tool = (action, symbol, tip) => btn(action, '', 'plain', symbol, tip);
const $ = (selector) => document.querySelector(selector);
const sheet = $('#sheet');
const names = {
  map: 'App Map',
  explore: 'Explore',
  changes: 'Changes',
  history: 'History',
  device: 'Devices',
  http: 'Mock APIs',
  ws: 'WebSocket Mocks',
  form: 'Form Data',
  flow: 'Flows',
  script: 'Scripts',
  support: 'Support Settings',
  test: 'Tests',
};
const keys = Object.keys(names);
const devices = ['iPhone 16 Pro', 'Pixel 9'];
const endpoints = [
  ['GET /v1/cart', ['Cart with items', 'Empty cart', 'Service unavailable']],
  ['POST /v1/checkout', ['Order confirmed', 'Payment declined']],
  ['GET /v1/products', ['Product list', 'No results']],
  ['GET /v1/orders', ['Recent orders', 'No orders']],
  ['GET /v1/profile', ['Guest profile']],
];
const groups = {
  http: endpoints,
  device: [['Local devices', devices]],
  ws: [['Profiles', ['Order updates', 'Stock changes']]],
  form: [['Rule files', ['Delivery address', 'Contact details']]],
  flow: [['Checkout', ['Add to cart', 'Choose delivery', 'Review order']]],
  script: [['Project scripts', ['prepare-cart.script.ts', 'open-orders.script.ts']]],
  support: [['Project definitions', ['Navigation', 'Storefront']]],
  test: [
    ['cart.test.ts', ['Shows cart subtotal', 'Shows empty cart']],
    ['orders.test.ts', ['Lists recent orders']],
  ],
  history: [['Local runs', ['Shows cart subtotal · #42']]],
  map: [['Storefront', ['Home', 'Product', 'Cart']]],
  explore: [['Recent tasks', ['Explore checkout']]],
  changes: [['Map review', ['Cart → Delivery']]],
};
const scenarios = ['cartWithItems', 'emptyCart', 'recentOrders'];
const assertions = ['$399.00', 'Your cart is empty', 'Recent orders'];
const tests = groups.test.flatMap(([, rows]) => rows);
const bodies = [
  { currency: 'USD', items: [{ sku: 'H100', title: 'Exio H100', quantity: 1, price: 399 }], subtotal: 399 },
  { currency: 'USD', items: [], subtotal: 0 },
  { error: 'Unavailable' },
  { orderId: 'DEMO-42' },
  { error: 'Declined' },
  { products: ['H100', 'H90'] },
  { products: [] },
  { orders: ['DEMO-42'] },
  { orders: [] },
  { name: 'Guest' },
];
const applied = [[1, 5], []],
  wsActive = [-1, -1];
const runs = [{ item: tests[0], device: devices[0], state: 'Failed', kind: 'test', index: 0 }];
const all = (key) => groups[key].flatMap(([, items]) => items);
const chosen = Object.fromEntries(keys.map((key) => [key, 0]));
const query = {},
  collapsed = new Set();
let key = 'http',
  device = 0,
  online = [true, false],
  trusted = true,
  onlyActive = false,
  showList = innerWidth > 760;
let busy,
  toastTimer,
  recording = false;

const current = () => all(key)[chosen[key]];
const connected = () => trusted && online[device];
const live = () => connected() && !busy && !recording;
const active = (i) => connected() && applied[device].includes(i);
const route = (i) => endpoints.find(([, rows]) => rows.includes(all('http')[i]))[0];
const status = (i) => ({ 2: 503, 3: 201, 4: 402 })[i] || 200;
const toast = (text) => {
  clearTimeout(toastTimer);
  $('#notice').textContent = text;
  toastTimer = setTimeout(() => ($('#notice').textContent = ''), 2750);
};
const lookup = (text, q) =>
  (q || '')
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .every((term) => text.toLowerCase().includes(term));
const slug = () => current().toLowerCase().replaceAll(' ', '-');
function source() {
  const i = chosen[key];
  const json = (value) => JSON.stringify(value, null, 2);
  if (key === 'http') {
    const [method, endpoint] = route(i).split(' ');
    const rows = endpoints.find(([r]) => r === route(i))[1];
    const rules = rows.map((name) => {
      const n = all(key).indexOf(name);
      const body = JSON.stringify(bodies[n], null, 2).replaceAll('\n', '\n      ');
      return `    {\n      "name": "${name}",\n      "status": ${status(n)},\n      "body": ${body}\n    }`;
    });
    return `{\n  "version": 1,\n  "name": "${endpoint.split('/').pop()}",\n  "method": "${method}",\n  "endpoint": "${endpoint}",\n  "rules": [\n${rules.join(',\n')}\n  ]\n}`;
  }
  if (key === 'ws') {
    const topic = { connection: 'public', channel: i ? 'stock.changed' : 'orders.updated' };
    return json({
      version: 1,
      name: current(),
      rules: [{ id: slug(), ...topic, suppressRemote: true }],
      pushes: [
        {
          name: i ? 'Restock' : 'Order ready',
          ...topic,
          payload: i ? { sku: 'H100', stock: 3 } : { id: 'DEMO-42', state: 'ready' },
        },
      ],
    });
  }
  if (key === 'form') {
    const fields = i
      ? [
          ['Name', 'Test User'],
          ['Email', 'test@example.org'],
        ]
      : [
          ['Street', '123 Test St'],
          ['City', 'Test City'],
          ['ZIP code', '[0-9]{5}'],
        ];
    return json({
      version: 1,
      locale: 'en-US',
      rules: fields.map(([hintText, pattern]) => ({ match: { hintText }, type: 'REGEXP_MOCK', pattern })),
    });
  }
  if (key === 'flow') {
    const steps = [
      ['Product', 'Add to cart', 'Cart'],
      ['Cart', 'Checkout', 'Delivery'],
      ['Cart', 'Checkout', 'Review order'],
    ][i];
    const nodes = steps.map((title, j) => ({
      id: `screen-${j + 1}`,
      type: 'screen',
      title,
      selector: `text=${title}`,
      operationIndex: j,
    }));
    const edges = nodes
      .slice(1)
      .map((node, j) => ({ id: `e${j + 1}`, source: nodes[j].id, target: node.id, label: node.title }));
    return json({
      version: 1,
      id: slug(),
      title: current(),
      createdAt: '2026-12-16T00:00:00.000Z',
      updatedAt: '2026-12-16T00:00:00.000Z',
      source: { kind: 'recording', testName: current() },
      nodes,
      edges,
    });
  }
  if (key === 'support')
    return `import { defineSupportSettings } from '@fliwright/core';\n\nexport const ${slug()}Settings = defineSupportSettings({\n  id: '${slug()}',\n  title: '${current()}',\n  fields: {\n    ${i ? 'currency' : 'homeRoute'}: {\n      type: 'string',\n      label: '${i ? 'Currency' : 'Home route'}',\n      default: '${i ? 'USD' : '/home'}',\n      env: '${i ? 'STORE_CURRENCY' : 'APP_HOME_ROUTE'}',\n    },\n  },\n});`;
  if (key === 'test') {
    const rows = groups.test.find(([, entries]) => entries.includes(current()))[1];
    return (
      `import { expect, test } from '@fliwright/vitest';\n\n` +
      rows
        .map((name) => {
          const n = tests.indexOf(name);
          return `test.scenario('${scenarios[n]}')(\n  '${name}',\n  async ({ page }) => {\n    await expect(\n      page.getByText('${assertions[n]}')\n    ).toBeVisible();\n  }\n);`;
        })
        .join('\n\n')
    );
  }
  return `// ${current()}\nawait page.getByText('${i ? 'Orders' : 'Add to cart'}').click();`;
}
function filepath() {
  const suffix = {
    http: () => `mocks/api/${route(chosen.http).split('/').pop()}.json`,
    ws: () => `mocks/websocket/${slug()}.json`,
    form: () => `forms/${slug()}.json`,
    flow: () => `flows/${slug()}.flow.json`,
    script: () => `scripts/${current()}`,
    support: () => `support/${slug()}-settings.ts`,
    test: () => `tests/${groups.test.find(([, entries]) => entries.includes(current()))[0]}`,
  };
  return `.fliwright/${suffix[key]()}`;
}
function lineNumber(text) {
  const needle = key === 'http' ? `"name": "${current()}"` : key === 'test' ? `'${current()}'` : null;
  return needle ? text.split('\n').findIndex((line) => line.includes(needle)) + 1 : 1;
}
function formatted(text) {
  const selected = lineNumber(text);
  return `<pre tabindex="0" aria-label="Read-only source">${text
    .split('\n')
    .map(
      (line, n) =>
        `<span class="source-row ${n + 1 === selected ? 'target' : ''}"><span class="line">${n + 1}</span>` +
        line
          .split(/("[^"]*"(?=:)|"[^"]*"|'[^']*'|\b\d+\b|\b(?:await|async|import|from)\b)/g)
          .map((tok, i, parts) =>
            i % 2
              ? `<span class="${parts[i + 1]?.startsWith(':') ? 'key' : /^['"]/.test(tok) ? 'string' : /^\d/.test(tok) ? 'num' : 'kw'}">${esc(tok)}</span>`
              : esc(tok),
          )
          .join('') +
        '</span>',
    )
    .join('')}</pre>`;
}
// A navigator selection only changes the sidebar. Opening a leaf changes the document.
const navigators = [
  ['project', 'Project Files', ['script', 'support']],
  ['map', 'App Map', ['map']],
  ['explore', 'Explore', ['explore']],
  ['device', 'Devices', ['device']],
  ['data', 'Test Data', ['http', 'ws', 'form']],
  ['flow', 'Flows', ['flow']],
  ['test', 'Tests', ['test']],
  ['changes', 'Changes', ['changes']],
  ['history', 'History', ['history']],
];
let navigatorIndex = 4;
const folded = new Set(['ws', 'form']);
function navigatorBar() {
  return `<nav class="switcher" role="tablist" aria-label="Navigators">${navigators
    .map(([symbol, title], n) => {
      const label = `${title} ⌘${n + 1}`;
      return `${[1, 3, 7].includes(n) ? '<i aria-hidden="true"></i>' : ''}<button role="tab" id="tab-${n}" data-do="nav:${n}" aria-controls="navigator" aria-label="${title}" title="${label}" tabindex="${navigatorIndex === n ? 0 : -1}" aria-selected="${navigatorIndex === n}">${icon(symbol)}</button>`;
    })
    .join('')}</nav>`;
}
function entry(k, i, label) {
  const isActive =
    (k === 'http' && active(i)) ||
    (k === 'ws' && connected() && wsActive[device] === i) ||
    (k === 'device' && online[i] && trusted);
  const glyph = isActive
    ? `<span class="good">${icon('check')}</span>`
    : k === 'http'
      ? '<span class="dot muted"></span>'
      : `<span class="muted">${icon(k)}</span>`;
  return `<button class="entry child ${key === k && chosen[k] === i ? 'selected' : ''}" data-do="pick:${k}:${i}" title="${esc(label)}">${glyph}<span class="grow truncate">${esc(label)}</span>${k === 'http' ? `<span class="code">${status(i)}</span>` : ''}${isActive ? '<small class="good">' + (k === 'device' ? 'Online' : 'Active') + '</small>' : ''}</button>`;
}
function entries() {
  const [symbol, , types] = navigators[navigatorIndex];
  const filter = query[symbol]?.trim();
  const tree = types
    .map((k) => {
      const nested = types.length > 1;
      const items = groups[k]
        .map(([group, rows], g) => {
          const matches = rows
            .map((label) => {
              const i = all(k).indexOf(label);
              if (!lookup(`${names[k]} ${group} ${label}`, filter) || (k === 'http' && onlyActive && !active(i)))
                return '';
              return entry(k, i, label);
            })
            .join('');
          if (!matches) return '';
          if (nested && k !== 'http') return matches;
          const [method, path] = group.split(' ');
          const title =
            k === 'http'
              ? `<span class="method ${method === 'GET' ? 'blue' : 'amber'}">${method}</span><span class="endpoint">${path}</span>`
              : esc(group);
          const closed = !filter && collapsed.has(k + g);
          return (
            `<button class="group entry" data-do="group:${k}:${g}" aria-expanded="${!closed}">${icon(closed ? 'right' : 'down')}${title}</button>` +
            (closed ? '' : matches)
          );
        })
        .join('');
      if (!items && filter && !(k === 'http' && onlyActive)) return '';
      const closed = nested && !filter && folded.has(k);
      const section = nested
        ? `<button class="entry category" data-do="section:${k}" aria-expanded="${!closed}">${icon(closed ? 'right' : 'down')}${icon(k)}${names[k]}<small>${all(k).length}</small></button>`
        : '';
      if (closed) return section;
      if (!trusted && ['test', 'support'].includes(k))
        return section + '<p class="empty">Project trust required</p>';
      const controls =
        k === 'http'
          ? `<div class="segment">${btn('all', `All rules  ${all(k).length}`, onlyActive ? '' : 'selected')}${btn('active', `Active  ${connected() ? applied[device].length : '–'}`, onlyActive ? 'selected' : '')}</div>`
          : '';
      const empty = `<div class="empty">${!connected() ? 'Connect to see active rules.' : 'No matching rules'}<br>${btn('all', 'Show all rules', 'link')}</div>`;
      return section + controls + (items || empty);
    })
    .join('');
  return tree || `<div class="empty">No matching items<br>${btn('reset', 'Clear filter', 'link')}</div>`;
}
function catalog() {
  const [symbol, title] = navigators[navigatorIndex];
  return `<aside class="catalog">${navigatorBar()}<section id="navigator" role="tabpanel" aria-labelledby="tab-${navigatorIndex}" class="column grow">
    <div class="toolbar"><h2>${title}</h2>${tool('reload', 'refresh', 'Refresh ' + title)}${tool('menu', 'more', 'Navigator actions')}</div>
    <div class="list grow scroll" data-kind="${symbol}">${entries()}</div>
    <div class="listend"><div class="search">${icon('search')}<input type="search" id="filter" aria-label="Filter ${title}" placeholder="Filter" value="${esc(query[symbol] || '')}"></div></div>
  </section></aside>`;
}
function showNavigator(n) {
  navigatorIndex = n;
  showList = true;
  refreshNavigator();
  $('#tab-' + n).focus({ preventScroll: true });
}
function refreshNavigator() {
  const old = $('.list');
  if (old) positions[old.dataset.kind] = old.scrollTop;
  $('.catalog')?.remove();
  if (showList) {
    $('main').insertAdjacentHTML('afterbegin', catalog());
    $('.list').scrollTop = positions[navigators[navigatorIndex][0]] || 0;
  }
}
function title(text, subtitle, action = '') {
  return `<div class="title"><div><h1>${esc(text)}</h1><div class="muted">${esc(subtitle)}</div></div>${action}</div>`;
}
function related(k, i, label = all(k)[i], note = names[k]) {
  return `<button class="entry related" data-do="go:${k}:${i}">${icon(k)}<span class="truncate">${esc(label)}</span><small>${esc(note)}</small>${icon('right')}</button>`;
}
const actions = (buttons) => `<div class="row wrap">${buttons}</div>`;
const heading = (text) => `<h3 class="subhead row">${text}</h3>`;
function codeBox() {
  const text = source();
  const commands =
    tool('copy', 'copy', 'Copy source') + btn('agent', 'Ask Agent', 'plain', 'agent', 'Ask Agent', !trusted);
  return `<section class="source"><div class="between"><span class="file truncate" title="${filepath()}">${filepath()}</span><div class="row"><span class="muted readonly">Read-only</span>${commands}</div></div>${formatted(text)}</section>`;
}
function mockDetail(i) {
  const other = applied[device].find((n) => route(n) === route(i));
  const state = !connected() ? 'Unknown' : other === undefined ? 'Inactive' : `${all(key)[other]} active`;
  const relation = { 0: 0, 1: 1, 7: 2 }[i];
  const action = active(i)
    ? btn('stopRule', 'Stop rule', '', 'stop', 'Stop rule', !live())
    : btn('apply', 'Apply rule', 'primary', 'play', 'Apply rule', !live());
  return (
    title(current(), `${route(i)} · ${devices[device]} · ${state}`, action) +
    codeBox() +
    (relation === undefined
      ? ''
      : heading('Related resources') +
        related('test', relation, tests[relation], `Scenario · ${scenarios[relation]}`) +
        (i === 0 ? related('flow', 0) : ''))
  );
}
function field(label, value) {
  return `<div class="field"><span class="muted">${label}</span>${value}</div>`;
}
function runButton(k, i) {
  return busy
    ? btn('stopRun', 'Stop run', '', 'stop')
    : btn(
        `run:${k}:${i}`,
        k === 'test' ? 'Run test' : 'Run script',
        'primary',
        'play',
        k === 'test' ? 'Run test' : 'Run script',
        !live(),
      );
}
function detailFor(i) {
  switch (key) {
    case 'http':
      return mockDetail(i);
    case 'device': {
      const ready = online[i] && trusted;
      return (
        title(
          current(),
          i ? 'Android · emulator' : 'iOS · simulator',
          btn(
            'connect',
            ready ? 'Disconnect' : 'Connect',
            ready ? '' : 'primary',
            'device',
            ready ? 'Disconnect' : 'Connect',
            !trusted || !!busy || recording,
          ),
        ) +
        field('System', 'Online') +
        field('Flutter app', ready ? 'Running' : 'Not attached') +
        field('VM Service', ready ? 'Connected' : 'Disconnected') +
        field('Bridge', ready ? '<span class="good">Ready</span>' : 'Unknown') +
        field('Lease', device === i && (busy || recording) ? 'In use by Studio' : 'Available') +
        heading('Current device') +
        actions(
          btn(
            'choose',
            device === i ? 'Selected' : 'Use this device',
            '',
            'check',
            'Use this device',
            device === i || !!busy || recording,
          ) +
            btn('snapshot', 'Screenshot', '', '', 'Screenshot', !ready) +
            btn('snapshot', 'Long screenshot', '', '', 'Long screenshot', !ready),
        ) +
        (ready
          ? heading('Capabilities') +
            ['http', 'ws', 'form', 'flow'].map((k) => related(k, 0, names[k], 'Available')).join('')
          : '')
      );
    }
    case 'ws': {
      const on = connected() && wsActive[device] === i;
      return (
        title(
          current(),
          'WebSocket profile',
          btn('ws', on ? 'Clear rules' : 'Apply profile', on ? '' : 'primary', 'ws', 'Toggle profile', !live()),
        ) +
        codeBox() +
        field('Send once', btn('push', 'Send push', '', 'play', 'Send push', !on || !live())) +
        heading('Calls') +
        (calls[device][i].length
          ? calls[device][i].map((c, n) => field(`Push ${n + 1}`, c)).join('') + btn('clearCalls', 'Clear calls')
          : '<p class="muted">No calls in this session.</p>')
      );
    }
    case 'form':
      return (
        title(current(), 'Form rules · en-US', btn('fill', 'Fill form', 'primary', 'form', 'Fill form', !live())) +
        codeBox() +
        heading('Current screen') +
        btn('analyze', 'Analyze form', '', 'search', 'Analyze form', !live()) +
        (analysis === device
          ? field('Detected field', '<code>key=contactEmail</code>') +
            btn('agent:field', 'Ask Agent to add field', '', 'agent', 'Ask Agent to add field', !trusted)
          : '')
      );
    case 'flow':
      return (
        title(
          current(),
          'Recorded flow',
          btn('generate', 'Generate test', 'primary', 'test', 'Generate test', !trusted || recording),
        ) +
        codeBox() +
        heading('Recording') +
        actions(
          btn(
            'record',
            recording ? 'Stop recording' : 'Start recording',
            '',
            recording ? 'stop' : 'play',
            'Toggle recording',
            !recording && !live(),
          ) + btn('review', 'Review steps', '', '', 'Review steps', recording || !trusted),
        ) +
        heading('Related resources') +
        related('form', 0) +
        related('test', 0)
      );
    case 'script':
    case 'test': {
      const previous = runs.find((r) => r.item === current());
      return (
        title(
          current(),
          key === 'test' ? `Vitest · Scenario · ${scenarios[i]}` : 'TypeScript · Script',
          runButton(key, i),
        ) +
        codeBox() +
        (previous
          ? related('history', runs.indexOf(previous), `${previous.state} · ${previous.device}`, 'Latest run')
          : '') +
        (key === 'test' && i < 3 ? heading('Scenario resources') + related('http', [0, 1, 7][i]) : '')
      );
    }
    case 'support':
      return title(current(), 'Support declaration · Local values hidden') + codeBox();
    case 'history': {
      const run = runs[i];
      return (
        title(current(), run.device, runButton(run.kind, run.index)) +
        field('Result', `<b class="${run.state === 'Passed' ? 'good' : 'amber'}">${run.state}</b>`) +
        field('Duration', '2.8 s') +
        (run.state === 'Failed'
          ? `<div class="subtle"><h3 class="bad">Cart subtotal didn’t match</h3><p>Expected $399.00 · Received $0.00</p></div>` +
            related('http', 0, 'GET /v1/cart', 'Expected rule')
          : '') +
        related(run.kind, run.index, run.item, 'Open source') +
        btn('report', 'Preview report')
      );
    }
    case 'map':
      return (
        title(current(), 'Storefront · App Map') +
        `<div class="subtle">Home → Product → Cart</div>` +
        heading('From this page') +
        related('flow', 0) +
        related('test', 0) +
        related('explore', 0)
      );
    case 'explore':
      return (
        title(current(), 'Paused · Explore') +
        heading('Prepare next run') +
        related('device', device) +
        related('form', 0) +
        related('support', 0) +
        related('flow', 0)
      );
    case 'changes':
      return (
        title(current(), 'Pending map change') +
        `<p class="muted">Review observed transitions separately from project file edits.</p>` +
        related('map', 2)
      );
  }
}
function detail() {
  let banner = '';
  if (!trusted)
    banner = 'Read-only. Trust this window to use Agent or run tasks. ' + btn('trust', 'Trust project…', 'link');
  else if (!online[device] && key !== 'device')
    banner = 'Disconnected. Local files are available. ' + btn(`go:device:${device}`, 'Open Devices', 'link');
  else if (busy || recording)
    banner =
      `${devices[device]} · ${busy ? 'Running ' + esc(busy.item) : 'Recording'} ` +
      btn(busy ? 'stopRun' : 'go:flow', busy ? 'Stop run' : 'Show recording', 'link');
  return `<article class="detail"><div class="path"><span>${names[key]}</span><span class="sep">/</span><span class="grow">${esc(current())}</span>${tool('reveal', 'left', 'Reveal in navigator')}</div><div class="body scroll">${banner ? `<div class="devicebar">${banner}</div>` : ''}${!trusted && ['test', 'support'].includes(key) ? '<p>Trust the project to load its declarations.</p>' : detailFor(chosen[key])}</div></article>`;
}
function render() {
  const old = $('.list');
  if (old) positions[old.dataset.kind] = old.scrollTop;
  $('#app').innerHTML =
    `<header><div class="lights"><i></i><i></i><i></i></div>${tool('side', 'panel', 'Toggle navigation')}<div class="brand row">${icon('logo')}<b>Fliwright Studio</b></div><div class="div"></div><strong class="project">Exio App</strong><div class="row branch muted">${icon('branch')}main</div>
  <button class="device" data-do="devices">${icon('device')}${devices[device]}<i class="dot ${connected() ? 'good' : 'muted'}"></i>${icon('down')}</button><div class="grow"></div>${busy ? btn('stopRun', 'Stop run', 'plain', 'stop') : recording ? btn('go:flow', 'Recording', 'plain', 'flow') : ''}${btn('trust', trusted ? 'Trusted' : 'Read-only', 'plain small muted', 'lock', 'Toggle project trust in prototype')}${btn('search', '⌘ K', 'plain muted', 'search', 'Find resource')}</header>
  <main>${detail()}</main>`;
  refreshNavigator();
  const code = $('.source pre');
  const selected = $('.target');
  if (selected && code && selected.offsetTop > code.clientHeight - 48) code.scrollTop = selected.offsetTop - 64;
}
const positions = {},
  calls = [
    [[], []],
    [[], []],
  ];
let analysis = -1;
function dialog(title, body, action, label) {
  sheet.innerHTML = `<h2>${esc(title)}</h2>${body}<div class="row actions">${btn('close', action ? 'Cancel' : 'Close')}${action ? btn(action, label, 'primary') : ''}</div>`;
  if (!sheet.open) sheet.showModal();
}
function go(k, i) {
  key = k;
  navigatorIndex = navigators.findIndex(([, , types]) => types.includes(k));
  if (i !== undefined) {
    chosen[k] = Number(i);
    query[navigators[navigatorIndex][0]] = '';
    if (k === 'http') onlyActive = false;
    folded.delete(k);
    collapsed.delete(k + groups[k].findIndex(([, rows]) => rows.includes(current())));
  }
  showList = innerWidth > 760;
  render();
  if (i !== undefined) $('.list .selected')?.scrollIntoView({ block: 'nearest' });
}
function results(q = '') {
  return (
    keys
      .filter((k) => trusted || !['test', 'support'].includes(k))
      .flatMap((k) =>
        all(k).map((label, i) =>
          lookup(`${names[k]} ${label} ${k === 'http' ? route(i) : ''}`, q)
            ? related(k, i, label, k === 'http' ? route(i) : names[k])
            : '',
        ),
      )
      .join('') || '<p class="empty">No matching resources</p>'
  );
}
function finishRun(state) {
  clearTimeout(busy.timer);
  runs.unshift({ ...busy, state });
  groups.history[0][1].unshift(`${busy.item} · #${runs.length + 41}`);
  busy = null;
  chosen.history = 0;
  render();
  toast(`${state} · ${runs[0].item} · History`);
}
function selectDevice(i) {
  if (recording || busy) return toast('Stop the current task before switching devices.');
  chosen.device = device = i;
  onlyActive = false;
  analysis = -1;
  render();
}
function act(action) {
  const [cmd, a, b] = action.split(':');
  const i = chosen[key];
  if (sheet.open) sheet.close();
  if (
    !trusted &&
    ['agent', 'copyTask', 'push', 'fill', 'defaults', 'ws', 'apply', 'record', 'run', 'generate'].includes(cmd)
  )
    return toast('Read-only project');
  switch (cmd) {
    case 'close':
      return;
    case 'nav':
      return showNavigator(Number(a));
    case 'side':
      showList = !showList;
      return refreshNavigator();
    case 'go':
      return go(a, b);
    case 'reveal': {
      folded.delete(key);
      collapsed.delete(key + groups[key].findIndex(([, rows]) => rows.includes(current())));
      const n = navigators.findIndex(([, , types]) => types.includes(key));
      query[navigators[n][0]] = '';
      if (key === 'http' && !active(i)) onlyActive = false;
      showNavigator(n);
      return $('.list .selected')?.scrollIntoView({ block: 'nearest' });
    }
    case 'pick':
      key = a;
      chosen[a] = Number(b);
      if (innerWidth <= 760) showList = false;
      break;
    case 'section':
      if (folded.has(a)) folded.delete(a);
      else folded.add(a);
      return refreshNavigator();
    case 'group': {
      const token = a + b;
      if (collapsed.has(token)) collapsed.delete(token);
      else collapsed.add(token);
      return refreshNavigator();
    }
    case 'reset':
      query[navigators[navigatorIndex][0]] = '';
      return refreshNavigator();
    case 'all':
      onlyActive = false;
      return refreshNavigator();
    case 'active':
      onlyActive = true;
      return refreshNavigator();
    case 'reload':
      toast('Refreshed · ' + navigators[navigatorIndex][1]);
      return refreshNavigator();
    case 'search':
      dialog(
        'Find resource',
        `<div class="search">${icon('search')}<input id="find" type="search" placeholder="Test, rule, device or path" autofocus></div><div class="choices">${results()}</div>`,
      );
      return $('#find').focus();
    case 'menu':
      return dialog(
        navigators[navigatorIndex][1],
        `${navigators[navigatorIndex][0] === 'data' ? btn('defaults', 'Apply all defaults', 'entry', 'check', 'Apply all defaults', !live()) + btn('clear', 'Stop all HTTP mocks', 'entry', 'stop', 'Stop all HTTP mocks', !live()) : ''}${btn('reload', 'Refresh list', 'entry', 'refresh')}${btn('search', 'Find resource', 'entry', 'search')}${btn('devices', 'Select device', 'entry', 'device')}`,
      );
    case 'devices':
      return dialog(
        'Select device',
        devices
          .map((d, n) =>
            btn(
              'switch:' + n,
              `${d} · ${online[n] && trusted ? 'Connected' : 'Disconnected'}`,
              'entry',
              device === n ? 'check' : 'device',
            ),
          )
          .join('') + related('device', device, 'Manage devices', ''),
      );
    case 'switch':
      return selectDevice(Number(a));
    case 'choose':
      return selectDevice(i);
    case 'connect':
      online[i] = !online[i];
      if (!online[i]) {
        calls[i] = [[], []];
        applied[i] = [];
        wsActive[i] = -1;
        analysis = -1;
        onlyActive = false;
      }
      break;
    case 'trust':
      if (busy || recording) return toast('Stop the current task first.');
      trusted = !trusted;
      onlyActive = false;
      analysis = -1;
      break;
    case 'apply':
    case 'stopRule': {
      applied[device] = applied[device].filter((n) => route(n) !== route(i));
      if (cmd === 'apply') applied[device].push(i);
      toast(`${cmd === 'apply' ? 'Applied' : 'Stopped'} · ${current()} · ${devices[device]}`);
      break;
    }
    case 'defaults':
    case 'clear':
      return dialog(
        'HTTP mocks · ' + devices[device],
        `<p>${cmd === 'defaults' ? 'Apply all 5 project defaults, including hidden endpoints?' : 'Stop all HTTP mock rules in this device session?'}</p>`,
        cmd === 'defaults' ? 'applyAll' : 'clearAll',
        'Confirm',
      );
    case 'applyAll':
      applied[device] = [0, 3, 5, 7, 9];
      break;
    case 'clearAll':
      applied[device] = [];
      break;
    case 'ws':
      wsActive[device] = wsActive[device] === i ? -1 : i;
      break;
    case 'push':
      calls[device][i].push('Sent · ' + devices[device]);
      break;
    case 'clearCalls':
      calls[device][i] = [];
      break;
    case 'analyze':
      analysis = device;
      break;
    case 'fill':
      return toast('Filled visible fields · ' + devices[device]);
    case 'snapshot':
      return toast('Capture simulated · ' + devices[i]);
    case 'record':
      recording = !recording;
      if (!recording) {
        render();
        return act('review');
      }
      break;
    case 'review':
      return dialog(
        'Review flow',
        `<p>${esc(current())} · 3 steps · ${devices[device]}</p>`,
        'generate',
        'Generate test',
      );
    case 'generate':
    case 'agent': {
      const context = `${filepath()}:${lineNumber(source())} · ${names[key]} · ${current()}`;
      const request =
        cmd === 'generate'
          ? 'Generate a Vitest test from this flow using a named scenario and explicit assertions.'
          : a === 'field'
            ? 'Add a rule for key=contactEmail to this file.'
            : '';
      dialog(
        'Ask Agent',
        `<p class="file" id="context">${esc(context)}</p><textarea autofocus id="instruction" placeholder="Describe the change…" aria-label="Change request">${request}</textarea><p class="quiet">Prototype · Copy the request and source location. No files will be changed.</p>`,
        'copyTask',
        'Copy request',
      );
      return $('#instruction').focus();
    }
    case 'copyTask': {
      const task = $('#instruction').value.trim();
      if (!task) {
        sheet.showModal();
        return $('#instruction').focus();
      }
      const text = $('#context').textContent + '\n' + task;
      return navigator.clipboard
        .writeText(text)
        .then(() => toast('Request copied'))
        .catch(() => dialog('Copy request', `<p>${esc(text)}</p>`));
    }
    case 'run': {
      if (!live()) return;
      busy = {
        item: all(a)[Number(b)],
        device: devices[device],
        kind: a,
        index: Number(b),
        timer: setTimeout(() => finishRun('Passed'), 2400),
      };
      break;
    }
    case 'stopRun':
      if (busy) finishRun('Cancelled');
      return;
    case 'report':
      return dialog(
        'Run report',
        `<p>${esc(current())} · ${runs[i].state} · ${runs[i].device}</p><p class="quiet">Saved evidence · No new run</p>`,
      );
    case 'copy':
      return navigator.clipboard
        .writeText(source())
        .then(() => toast('Copied'))
        .catch(() => toast('Select text to copy'));
  }
  render();
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-do]');
  if (b) act(b.dataset.do);
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'filter') {
    query[navigators[navigatorIndex][0]] = e.target.value;
    $('.list').innerHTML = entries();
  }
  if (e.target.id === 'find') $('.choices').innerHTML = results(e.target.value);
});
document.addEventListener('keydown', (e) => {
  if (sheet.open) {
    if (e.key === 'Enter' && e.target.id === 'find') $('.choices button')?.click();
    return;
  }
  if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
    e.preventDefault();
    return act('search');
  }
  if ((e.metaKey || e.ctrlKey) && /^[1-9]$/.test(e.key)) {
    e.preventDefault();
    return showNavigator(Number(e.key) - 1);
  }
  if (e.target.matches('input,textarea,select,[contenteditable]')) return;
  if (e.target.matches('[role=tab]') && ['ArrowLeft', 'ArrowRight'].includes(e.key)) {
    e.preventDefault();
    return showNavigator(
      (navigatorIndex + (e.key === 'ArrowLeft' ? -1 : 1) + navigators.length) % navigators.length,
    );
  }
  if (e.key === 'Escape' && innerWidth <= 760) {
    showList = false;
    refreshNavigator();
  }
});
matchMedia('(max-width:760px)').addEventListener('change', () => {
  showList = innerWidth > 760;
  refreshNavigator();
});
render();
