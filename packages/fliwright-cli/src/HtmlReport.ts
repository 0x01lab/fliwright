import { createHash } from 'node:crypto';
import type { EvidenceStatus, RunStatus } from '@fliwright/core';
import { reportScript, reportStyles } from './HtmlReportAssets.js';
import { groupReportSteps, reportImageTitle, reportLabels, summarizeReport } from './ReportSheet.js';
import type { DeviceMetadata } from './DeviceMetadata.js';
import type { ReleaseAssessment, ReviewedCase, ReviewedIssue } from './ReleaseReview.js';

interface ReportImage { data: string; title: string; }
export interface HtmlReportStep {
  title: string; metadata?: unknown; kind: string; status: RunStatus; startedAt: string; endedAt?: string;
  route?: string; source?: { file: string; line: number }; error?: unknown; depth: number; imageIndices: number[];
}
export interface HtmlReportAttempt {
  id: string; name?: string; title?: string; context?: string; file?: string; status: RunStatus; outcome: RunStatus; evidenceStatus: EvidenceStatus;
  flaky?: boolean; expectedFailure?: boolean; startedAt?: string; endedAt?: string;
  steps: HtmlReportStep[]; failures: unknown[]; images: ReportImage[];
}
export interface HtmlReportTest {
  id: string; name: string; file?: string; status: RunStatus; duration?: number; error?: string;
  flaky?: boolean; attempts: HtmlReportAttempt[];
}
interface HtmlReport {
  runId: string; status: RunStatus; evidenceStatus: EvidenceStatus; duration?: number;
  tests: HtmlReportTest[]; runnerErrors: Array<{ phase: string; message: string; stack?: string }>; missing: string[];
  assessment: ReleaseAssessment; device?: DeviceMetadata; projectIcon?: string;
}

const labels = { ...reportLabels, missing: '待执行', ambiguous: '匹配不唯一', pending: '待编写', partial: '部分覆盖' };
const evidenceLabels: Record<EvidenceStatus, string> = { complete: '证据完整', partial: '证据不完整', disabled: '自动记录已关闭' };
function escape(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);
}
function duration(value?: number): string {
  if (value === undefined || !Number.isFinite(value)) return '—';
  if (value < 1000) return `${Math.max(0, Math.round(value))} ms`;
  if (value < 60000) return `${(value / 1000).toFixed(2)} s`;
  return `${Math.floor(value / 60000)} min ${Math.round(value % 60000 / 1000)} s`;
}
function elapsed(start?: string, end?: string): number | undefined {
  if (!start || !end) return undefined;
  const value = Date.parse(end) - Date.parse(start);
  return Number.isFinite(value) ? Math.max(0, value) : undefined;
}
const icons = {
  camera: 'M3 6h4l2-3h6l2 3h4v14H3z M16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M12 6v6h5',
  timer: 'M20 14a8 8 0 1 1-16 0 8 8 0 1 1 16 0 M12 14l3-3M10 2h4',
  device: 'M6 2h12v20H6z M11 18h2',
  commit: 'M2 12h6m8 0h6 M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  down: 'M6 9l6 6 6-6', expand: 'M7 8l5-5 5 5M7 16l5 5 5-5',
  print: 'M6 9V3h12v6 M6 17H3V9h18v8h-3 M6 14h12v7H6z',
  theme: 'M21 12a9 9 0 1 1-9-9 7 7 0 0 0 9 9Z',
  file: 'M5 2h9l5 5v15H5z M14 2v6h5M10 12l-2 2 2 2m4-4 2 2-2 2',
};
function icon(name: keyof typeof icons): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[name]}"/></svg>`;
}
function badge(status: ReviewedCase['status']): string {
  const mark = status === 'passed' ? '✓' : status === 'failed' ? '×' : '◌';
  return `<span class="report-badge" data-result="${status}"><span aria-hidden="true">${mark}</span>${labels[status]}</span>`;
}
function code(value: unknown): string {
  return `<pre>${escape(typeof value === 'string' ? value : JSON.stringify(value, null, 2))}</pre>`;
}
function failureHtml(error: unknown): string {
  if (!error) return '';
  if (typeof error !== 'object' || !('message' in error)) return `<div class="report-failure"><strong>失败原因</strong>${code(error)}</div>`;
  return `<div class="report-failure"><strong>${escape('title' in error && error.title || '失败原因')}</strong>${code(error.message)}${'expected' in error ? `<div>预期值　${escape(JSON.stringify(error.expected))}</div>` : ''}${'actual' in error ? `<div>实际值　${escape(JSON.stringify(error.actual))}</div>` : ''}</div>`;
}
function imageButton(indices: number[], label: string): string {
  return indices.length ? `<button type="button" aria-label="${escape(label)}" data-image="${indices[0]}">${icon('camera')}${indices.length}</button>` : '—';
}
function stepLabel(step: HtmlReportStep, children: HtmlReportStep[] = [], number = ''): string {
  const title = escape(step.title);
  const details = [step.route, step.source && `${step.source.file}:${step.source.line}`].filter(Boolean);
  const error = step.error ? `<details><summary>错误详情</summary>${code(step.error)}</details>` : '';
  if (!details.length && !children.length) return title + error;
  return `<details class="report-step"><summary>${title}</summary>
    ${details.map(value => `<code>${escape(value)}</code>`).join('')}
    ${children.map((child, index) => `<div class="report-operation" style="padding-inline-start:${Math.min(6, child.depth - step.depth) * 10}px">
      <div>${stepLabel(child)}</div><span>${duration(elapsed(child.startedAt, child.endedAt))}</span>${badge(child.status)}
      ${imageButton(child.imageIndices, `查看第 ${number}.${index + 1} 步截图`)}</div>`).join('')}
  </details>${error}`;
}
function attemptHtml(attempt: HtmlReportAttempt, index: number, multiple: boolean, runnerError?: string): string {
  const { images } = attempt;
  const { groups, other } = groupReportSteps(attempt.steps);
  const captions = new Map<number, string>();
  function table(rows: typeof groups, label: string, additionalRecords = false) {
    if (!rows.length) return '';
    return `<table aria-label="${label}"><thead><tr><th>#</th><th>${label}</th><th>耗时</th><th>结果</th><th>截图</th></tr></thead>
      <tbody>${rows.map(({ step, children }, i) => {
        const number = i + 1;
        const indices = [...new Set([step, ...children].flatMap(item => item.imageIndices))];
        indices.forEach((image, i) => {
          if (!captions.has(image)) captions.set(image, reportImageTitle(additionalRecords ? undefined : step.title, number, i, indices.length));
        });
        return `<tr><td>${number}</td><td style="padding-inline-start:${10 + Math.min(groups.length ? 0 : step.depth, 6) * 12}px">
          ${stepLabel(step, children, String(number))}</td>
          <td>${duration(elapsed(step.startedAt, step.endedAt))}</td><td>${badge(step.status)}</td>
          <td>${imageButton(indices, `查看第 ${number} 步截图`)}</td></tr>`;
      }).join('')}</tbody></table>`;
  }
  const records = other.map(step => ({ step, children: [] }));
  const rows = table(groups.length ? groups : records, '执行步骤');
  const additional = groups.length && other.length ? `<details class="report-other"${other.some(step => step.status === 'failed' || step.status === 'interrupted') ? ' open' : ''}>
    <summary>其他执行记录 · ${other.length}</summary>${table(records, '其他执行记录', true)}</details>` : '';
  images.forEach((image, i) => { if (!captions.has(i)) captions.set(i, image.title); });
  const failure = [...attempt.steps].reverse().find(step => step.error)?.error;
  const meta = [multiple || attempt.status !== attempt.outcome ? `第 ${index + 1} 次执行 ${badge(attempt.status)} ${duration(elapsed(attempt.startedAt, attempt.endedAt))}` : '',
    attempt.evidenceStatus !== 'complete' ? evidenceLabels[attempt.evidenceStatus] : ''].filter(Boolean);
  return `<section data-attempt="${escape(attempt.id)}">
    ${meta.length ? `<div class="attempt-meta">${meta.join(' · ')}</div>` : ''}
    <div class="report-evidence"><div class="report-log">
      ${failureHtml(failure ?? runnerError)}${failure && runnerError && runnerError !== failure ? `<details><summary>运行器错误</summary>${code(runnerError)}</details>` : ''}
      <div class="report-steps">${rows || '<p>本次执行没有记录步骤。</p>'}${additional}</div>
      ${attempt.file ? `<div class="report-source">${icon('file')}<code>${escape(attempt.file)}</code></div>` : ''}
      ${attempt.failures.length ? `<details><summary>失败上下文 · ${attempt.failures.length}</summary>${attempt.failures.map(code).join('')}</details>` : ''}
    </div>${images.length ? `<section class="report-images" aria-label="操作截图">${[...captions].map(([i, caption]) =>
      `<button type="button" data-image="${i}" title="${escape(caption)}"><img loading="lazy" src="${escape(images[i].data)}" alt="放大截图 ${escape(caption)}"><span>${escape(caption)}</span></button>`).join('')}</section>` : ''}</div>
  </section>`;
}
function evidenceHtml(test: HtmlReportTest): string {
  if (!test.attempts.length) return `${failureHtml(test.error)}<p>未记录执行尝试。</p>${test.file ? `<code class="report-source">${escape(test.file)}</code>` : ''}`;
  return test.attempts.map((attempt, index) => attemptHtml(attempt, index, test.attempts.length > 1,
    index === test.attempts.length - 1 ? test.error : undefined)).join('');
}
function planHtml(entry: ReviewedCase): string {
  const definition = entry.definition;
  const automation = definition.automation;
  return `<dl class="case-description">
    <div><dt>用例描述</dt><dd>${escape(definition.description)}</dd></div>
    <div><dt>验收标准</dt><dd>${definition.acceptanceCriteria.map(escape).join('、')}</dd></div>
    <div><dt>前置条件</dt><dd>${definition.preconditions.map(escape).join('<br>') || '无'}</dd></div>
    <div><dt>测试步骤</dt><dd><ol>${definition.steps.map(step => `<li>${escape(step.action)}<br>预期：${escape(step.expectedResult)}</li>`).join('')}</ol></dd></div>
    <div><dt>预期结果</dt><dd>${escape(definition.expectedResult)}</dd></div>
    ${'reason' in automation && automation.reason ? `<div><dt>覆盖缺口</dt><dd>${escape(automation.reason)}</dd></div>` : ''}</dl>
    ${entry.supportingTests.length ? `<p>部分覆盖的执行证据仅覆盖部分预期，不能认定整条用例通过。</p>${entry.supportingTests.map(test =>
      `<h3>${escape(test.name)} ${badge(test.status)}</h3>${evidenceHtml(test)}`).join('')}` : ''}`;
}
function caseHtml(test: HtmlReportTest | undefined, open: boolean, reviewed?: ReviewedCase, issue?: ReviewedIssue): string {
  const definition = reviewed?.definition;
  const last = test?.attempts.at(-1);
  const name = definition?.title ?? last?.title ?? test?.name ?? '';
  const context = definition?.id ?? last?.context;
  const status = reviewed?.status ?? test!.status;
  const time = test && test.attempts.length <= 1 && test.duration !== undefined
    ? test.duration : elapsed(last?.startedAt, last?.endedAt);
  const attempts = test?.attempts ?? reviewed?.supportingTests.flatMap(item => item.attempts) ?? [];
  const count = attempts.reduce((sum, attempt) => sum + attempt.images.length, 0);
  const search = [test?.id, test?.name, test?.file, name, context, issue?.title, issue?.url, issue && `#${issue.source.iid}`,
    ...issue?.acceptanceCriteria.map(item => item.text) ?? [], ...reviewed?.supportingTests.map(item => item.name) ?? [],
    definition && JSON.stringify(definition)].filter(Boolean).join(' ').toLowerCase();
  return `<section class="report-case" data-status="${status}" data-name="${escape(search)}">
    <div class="report-case-line"><button type="button" aria-expanded="${open}">${icon('down')}${badge(status)}
      <span class="report-case-title">${escape(name)}</span>${context ? `<span class="report-context">${escape(context)}</span>` : ''}
      <span class="report-facts">${attempts.some(item => item.expectedFailure) ? '<span>预期失败</span>' : ''}${test?.flaky ? '<span class="flaky">重试后通过</span>' : ''}
        ${attempts.length > 1 ? `<span>${attempts.length} 次执行</span>` : ''}<span title="截图数">${icon('camera')}${count}</span><span title="最后一次执行耗时">${duration(time)}</span></span>
      <span class="toggle-label">${open ? '收起详情' : '测试详情'}</span></button></div>
    <div class="report-detail"${open ? '' : ' hidden'}>${reviewed ? planHtml(reviewed) : ''}${test ? evidenceHtml(test) : `<p>${escape(reviewed?.result)} · 未记录完整用例执行结果。</p>`}</div></section>`;
}

function releaseHtml(report: HtmlReport, qualified: number, planned: number, unlinked: number): string {
  const { assessment, device, runId } = report;
  const { release, blockers, review, releaseReady } = assessment;
  const decision = releaseReady ? '测试合格，待人工审核' : '测试未合格，禁止发版';
  const fields = [['应用', release.app], ['版本', release.version], ['构建号', release.build], ['代码提交', release.commit],
    ['平台', release.platform], ['环境', release.environment], ['测试运行', runId], ['设备型号', device?.model ?? '未记录']];
  return `<details class="release-review"><summary>发版测试审核报告${review ? ` · ${decision}` : ''}</summary>
    ${review ? `<p>计划用例 ${planned} · 已合格 ${qualified} · 未合格 ${planned - qualified} · 未关联测试 ${unlinked}</p>` : `<strong>${decision}</strong>`}
    <dl class="release-meta">${fields.map(([label, value]) => `<div><dt>${label}</dt><dd>${escape(value ?? '未提供')}</dd></div>`).join('')}</dl>
    ${blockers.length ? `<h3>发版阻塞项</h3><ul>${blockers.map(item => `<li>${escape(item)}</li>`).join('')}</ul>` : ''}</details>`;
}
function issueHeading(issue: ReviewedIssue): string {
  return `<header class="issue-heading"><a href="${escape(issue.url)}" target="_blank" rel="noopener noreferrer">#${escape(issue.source.iid)} ${escape(issue.title)} ↗</a>
    <span>${issue.cases.filter(entry => entry.qualified).length} / ${issue.cases.length} 合格</span></header>
    <details><summary>${issue.basis === 'acceptance-checklist' ? '验收 checklist' : '根据需求推导的验收标准'}</summary>
    ${issue.acceptanceCriteria.length ? `<ol>${issue.acceptanceCriteria.map(item => `<li><code>${escape(item.id)}</code> ${escape(item.text)}</li>`).join('')}</ol>` : '无可验证的验收标准。'}</details>`;
}

/** Render preloaded evidence with escaped text and no network or runtime dependencies. */
export function renderHtmlReport(report: HtmlReport): string {
  const { assessment, device, projectIcon, runId } = report;
  const { issues, release, review } = assessment;
  const reviewed = issues.flatMap(issue => issue.cases);
  const linked = new Set(reviewed.flatMap(entry => [...(entry.test ? [entry.test] : []), ...entry.supportingTests]));
  const unlinked = report.tests.filter(test => !linked.has(test));
  const { firstIndex, total, measured, filters, arcs, rate } = summarizeReport([...reviewed, ...unlinked], labels);
  const firstStart = report.tests.flatMap(test => test.attempts.map(attempt => attempt.startedAt ?? '')).filter(Boolean).sort()[0];
  const start = Date.parse(firstStart);
  const heading = issues.length === 1 ? issues[0].title : release.app || runId;
  const kind = review ? '计划测试报告' : '自动化测试报告';
  const hash = createHash('sha256').update(reportScript).digest('base64');
  const reviewSection = releaseHtml(report, reviewed.filter(entry => entry.qualified).length, reviewed.length, unlinked.length);
  let index = 0;
  const groups = issues.map(issue => `<section data-issue-group>${issueHeading(issue)}
    ${issue.cases.map(entry => caseHtml(entry.test, index++ === firstIndex, entry, issue)).join('')}</section>`).join('');
  const otherCases = unlinked.map(test => caseHtml(test, index++ === firstIndex)).join('');
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'sha256-${hash}'; base-uri 'none'; form-action 'none'">
<title>${escape(heading)} · ${kind}</title><style>${reportStyles}</style></head>
<body><main><article class="report-sheet" aria-label="${kind}">
<header class="report-cover" id="overview">
  <div class="report-heading"><div class="kind"><span>${kind}</span>${badge(report.status)}</div>
    ${projectIcon || release.app ? `<a class="project-icon" href="#overview" aria-label="${escape(release.app ?? '项目')}">${projectIcon ? `<img src="${escape(projectIcon)}" width="40" height="40" alt="${escape(release.app ?? '项目')} 图标">` : `<span aria-hidden="true">${escape(Array.from(release.app!)[0])}</span>`}</a>` : ''}
    <h1>${escape(heading)}</h1>
    <div class="report-meta">
      ${release.commit ? `<code title="${escape(release.commit)}">${icon('commit')}${escape(release.commit.slice(0, 10))}</code>` : ''}
      ${device?.model ? `<span>${icon('device')}${escape(device.model)}</span>` : ''}
      ${Number.isFinite(start) ? `<time datetime="${escape(firstStart)}">${icon('clock')}${new Date(start).toLocaleString('zh-CN')}</time>` : ''}
      ${report.duration !== undefined ? `<span>${icon('timer')}${duration(report.duration)}</span>` : ''}
    </div>
  </div>
  <div class="report-stats"><div class="report-chart">
    <svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="45" stroke="var(--muted)"/>
    ${arcs.map(({ status, dash, offset }) => `<circle cx="50" cy="50" r="45" pathLength="100" data-result="${status}" stroke="var(--result)" stroke-dasharray="${dash}" stroke-dashoffset="${offset}"/>`).join('')}</svg>
    <strong>${rate}</strong><span>通过率</span></div>
    <dl class="report-counts"><div><dt>用例总数</dt><dd>${total}</dd></div>
    ${measured.map(({ status, count }) => `<div data-result="${status}"><dt>${labels[status]}</dt><dd>${count}</dd></div>`).join('')}</dl>
  </div>
  ${review || report.missing.length || report.runnerErrors.length ? `<div class="report-notes">
    ${review ? reviewSection : ''}
    ${report.missing.length ? `<details><summary>证据不完整 · ${report.missing.length} 项缺失记录</summary><ul>${report.missing.map(issue => `<li>${escape(issue)}</li>`).join('')}</ul></details>` : ''}
    ${report.runnerErrors.map(error => `<div class="report-failure"><strong>运行环境错误 · ${escape(error.phase)}</strong>${code(error.message)}${error.stack ? `<details><summary>堆栈信息</summary>${code(error.stack)}</details>` : ''}</div>`).join('')}</div>` : ''}
</header>
<section class="report-results" aria-label="用例明细">
  <div class="report-controls"><h2>用例明细</h2>
    <div role="group" aria-label="按结果筛选"><button type="button" data-filter="all" aria-pressed="true">全部 ${total}</button>
      ${filters.map(({ status, count }) => `<button type="button" data-filter="${status}" aria-pressed="false">${labels[status]} ${count}</button>`).join('')}</div>
    <input id="search" type="search" aria-label="搜索用例" placeholder="搜索用例" autocomplete="off">
    <button id="expand" type="button">${icon('expand')}<span>${total === 1 ? '收起全部' : '展开全部'}</span></button>
    <button id="print" type="button" title="打印当前筛选和展开的内容，或保存为 PDF">${icon('print')}打印 / PDF</button>
    <button id="theme" type="button" title="切换深色主题" aria-label="切换深色主题" aria-pressed="false">${icon('theme')}</button>
  </div>
  <p id="visible-count" aria-live="polite">用例明细 · 当前显示 ${total} / ${total}</p>
  ${groups}${review && otherCases ? `<section data-issue-group><h3>未关联 GitLab Item 的测试</h3>${otherCases}</section>` : otherCases}
  <p id="no-results" role="status"${total ? ' hidden' : ''}>暂无用例记录</p>
</section>
${review ? '' : reviewSection}
</article></main>
<dialog id="image-dialog" aria-label="截图预览"><div><p id="image-caption"></p><button id="close-image" type="button" autofocus>关闭 ×</button></div><img id="preview-image" alt=""></dialog>
<script>${reportScript}</script></body></html>`;
}
