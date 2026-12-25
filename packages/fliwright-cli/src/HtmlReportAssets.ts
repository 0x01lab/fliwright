import { reportSheetStyles } from './ReportSheetStyles.js';

// Supply the theme, reset and controls normally provided by Cloud's app shell.
export const reportStyles = String.raw`
:root {
  color-scheme: light;
  --card: #fff; --foreground: #142d4e; --muted: #f0f5f4; --muted-foreground: #586d7d;
  --secondary: #edf2f1; --border: #d8e3e4; --primary: #007f73;
  --pass: #138346; --pass-ink: #12633a; --pass-bg: #e5f6ee;
  --fail: #bf3c2e; --fail-ink: #aa3024; --fail-bg: #fff0ec;
  --warn: #996400; --warn-ink: #805500; --warn-bg: #fff6d6;
  --idle: var(--muted-foreground); --idle-ink: var(--muted-foreground); --idle-bg: var(--muted);
}
@media screen {
  :root.dark {
    color-scheme: dark;
    --card: #191a19; --foreground: #efefef; --muted: #1d1e1d; --muted-foreground: #a6a8a6;
    --secondary: #262726; --border: #2d2f2d; --primary: #00bfa6;
    --pass: #36d98a; --pass-ink: #8ae6b9; --pass-bg: #20392e;
    --fail: #ff7b66; --fail-ink: #ffa99b; --fail-bg: #402723;
    --warn: #ffd84d; --warn-ink: #ffedac; --warn-bg: #403820;
  }
}
* { box-sizing: border-box; margin: 0; }
[hidden] { display: none !important; }
body { background: var(--card); color: var(--foreground); font-family: Inter, 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif; }
code, pre { font-family: 'JetBrains Mono', ui-monospace, Menlo, monospace; }
pre { white-space: pre-wrap; font-size: 12px; }
button, input { color: inherit; font: inherit; background: transparent; padding: 0; border: 0; }
button, summary { cursor: pointer; }
button:disabled { opacity: .5; cursor: default; }
:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
a { color: var(--primary); text-underline-offset: 3px; }
table { border-collapse: collapse; }
img, svg { display: block; }
ul, ol { padding-inline-start: 20px; }
${reportSheetStyles}
.kind, .attempt-meta, .issue-heading { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; color: var(--muted-foreground); }
.project-icon { float: left; margin: 12px 12px 0 0; text-decoration: none; }
.project-icon > * { display: grid; place-items: center; width: 40px; height: 40px; border-radius: 9px; background: var(--muted); font-size: 20px; }
.report-meta { clear: both; }
.report-controls [role=group] { display: flex; flex-wrap: wrap; gap: 4px; }
.report-controls button, #search, dialog button { display: inline-flex; align-items: center; gap: 4px; min-height: 24px; padding: 2px 8px; font-size: 12px; font-weight: 500; border-radius: 6px; white-space: nowrap; justify-content: center; }
.report-controls button:hover, dialog button:hover { background: var(--secondary); }
.report-controls svg { width: 14px; height: 14px; }
#expand { margin-left: auto; }
#print, #search { border: 1px solid var(--border); }
#search { width: 155px; }
#visible-count { position: absolute; clip-path: inset(50%); }
#no-results { padding: 32px; text-align: center; color: var(--muted-foreground); }
.report-case-line button[aria-expanded=false] > svg { transform: rotate(-90deg); }
.toggle-label { white-space: nowrap; color: var(--primary); font-size: 12px; font-weight: 500; }
.report-badge > span { font-size: 16px; line-height: 1; }
.report-badge:is([data-result=passed], [data-result=failed]) > span { background: var(--result); color: white; border-radius: 50%; width: 16px; font: bold 12px/16px system-ui; text-align: center; }
.attempt-meta { margin-bottom: 8px; }
.release-review, .issue-heading, [data-issue-group] > details { margin-bottom: 12px; }
.report-sheet > .release-review { color: var(--muted-foreground); }
.release-meta { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; padding: 14px 0; }
.release-meta dt, .case-description dt { color: var(--muted-foreground); }
.case-description > div { display: grid; grid-template-columns: 84px 1fr; padding: 4px 0; }
.issue-heading { justify-content: space-between; }
[data-issue-group] + [data-issue-group] { margin-top: 20px; }
dialog { margin: auto; padding: 12px; border: 0; border-radius: 10px; background: var(--card); color: inherit; max-width: 94vw; }
dialog::backdrop { background: #0009; }
dialog > div { display: flex; align-items: center; justify-content: space-between; gap: 12px; font-size: 13px; margin-bottom: 10px; overflow-wrap: anywhere; }
dialog img { max-width: 100%; max-height: 78dvh; margin: auto; }
@media (max-width: 640px) { #search { width: 110px; } }
@media print {
  #visible-count { position: static; clip-path: none; }
  .toggle-label, dialog { display: none; }
}
`;

export const reportScript = String.raw`
(() => {
  const cards = Array.from(document.querySelectorAll('.report-case'));
  const search = document.getElementById('search');
  const filters = document.querySelectorAll('[data-filter]');
  const expand = document.getElementById('expand');
  let status = 'all';
  let visible = cards;
  function updateControls() {
    expand.disabled = !visible.length;
    const allOpen = visible.every(card => !card.querySelector('.report-detail').hidden);
    expand.querySelector('span').textContent = allOpen ? '收起全部' : '展开全部';
    expand.querySelector('path').setAttribute('d', allOpen ? 'M7 3l5 5 5-5M7 21l5-5 5 5' : 'M7 8l5-5 5 5M7 16l5 5 5-5');
  }
  function toggle(card, open) {
    card.querySelector('[aria-expanded]').setAttribute('aria-expanded', String(open));
    card.querySelector('.toggle-label').textContent = open ? '收起详情' : '测试详情';
    card.querySelector('.report-detail').hidden = !open;
  }
  function filter() {
    const query = search.value.trim().toLowerCase();
    visible = cards.filter(card => {
      card.hidden = (status !== 'all' && card.dataset.status !== status) || !card.dataset.name.includes(query);
      return !card.hidden;
    });
    document.getElementById('visible-count').textContent = '用例明细 · 当前显示 ' + visible.length + ' / ' + cards.length;
    document.getElementById('no-results').hidden = visible.length !== 0;
    document.querySelectorAll('[data-issue-group]').forEach(group => {
      group.hidden = !group.querySelector('.report-case:not([hidden])');
    });
    updateControls();
  }
  filters.forEach(button => button.addEventListener('click', () => {
    status = button.dataset.filter;
    filters.forEach(other => other.setAttribute('aria-pressed', String(other === button)));
    filter();
  }));
  search.addEventListener('input', filter);
  cards.forEach(card => card.querySelector('[aria-expanded]').addEventListener('click', () => {
    toggle(card, card.querySelector('.report-detail').hidden);
    updateControls();
  }));
  expand.addEventListener('click', () => {
    const open = visible.some(card => card.querySelector('.report-detail').hidden);
    visible.forEach(card => toggle(card, open));
    updateControls();
  });
  updateControls();
  document.getElementById('theme').addEventListener('click', event => {
    const dark = document.documentElement.classList.toggle('dark');
    const label = dark ? '切换浅色主题' : '切换深色主题';
    event.currentTarget.setAttribute('aria-pressed', String(dark));
    event.currentTarget.setAttribute('aria-label', label);
    event.currentTarget.title = label;
  });
  const dialog = document.getElementById('image-dialog');
  document.querySelectorAll('[data-image]').forEach(button => button.addEventListener('click', () => {
    const image = button.closest('.report-evidence').querySelector('.report-images [data-image="' + button.dataset.image + '"] img');
    const preview = document.getElementById('preview-image');
    preview.src = image.src;
    preview.alt = image.alt;
    document.getElementById('image-caption').textContent = image.parentElement.title;
    dialog.showModal();
  }));
  document.getElementById('close-image').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  document.getElementById('print').addEventListener('click', () => window.print());
})();
`;
