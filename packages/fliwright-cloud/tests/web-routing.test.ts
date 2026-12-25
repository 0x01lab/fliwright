// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from '../src/web/app.js';
import { testColumn, type BoardRequest } from '../src/web/TestBoard.js';
import { boardColumns, boardBatch } from '../src/request-board.js';
import { projectSchema, type CatalogScan, type ExecutionWorker, type Project, type TestCatalog } from '@fliwright/cloud-protocol';
import type { CatalogScanRecord, WorkerStatusResponse } from '../src/catalog-scan-status.js';
import type { ReportView } from '../src/ReportStore.js';
import type { PlanRevision, RegressionRevision } from '../src/PlanScope.js';
import type { PlanListEntry, TestCaseListEntry } from '../src/web/api-contracts.js';

let root: Root;
let container: HTMLDivElement;
let timelineSpans: Array<Record<string, unknown>> = [];
let requestEvents: Array<{ seq: number; at: number; kind: string; data: Record<string, unknown> }> = [];
const streams: Array<{ url: string; onmessage: ((event: { data: string }) => void) | null; close: ReturnType<typeof vi.fn> }> = [];
let boardItems: BoardRequest[] = [];
const hiddenBoardItems = new Set<string>();
let role = 'member';
let projects: Project[] = [];
let catalogs: TestCatalog[] = [];
let scans: CatalogScanRecord[] = [];
let regressionSets: RegressionRevision[] = [];
let planScan: CatalogScan | undefined;
let planRevision: PlanRevision | undefined;
let activeCycle: Record<string, unknown> | undefined;
let planSaveError = '';
let projectReady = false;
let workers: WorkerStatusResponse[] = [];
let workerStatusError = false;
let clearBoardError = '';
let publishedItems: unknown[] = [];
let reportAttempts: ReportView['tests'] = [];
let reports: Array<{ id: string; projectId: string; title: string }>;
let planEntries: PlanListEntry[];
let caseEntries: TestCaseListEntry[];
const requestOverrides: Record<string, Record<string, unknown>> = {};

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.history.replaceState(null, '', '/');
  localStorage.clear();
  streams.length = 0;
  boardItems = [];
  hiddenBoardItems.clear();
  role = 'member';
  projects = [];
  catalogs = [];
  scans = [];
  regressionSets = [];
  planScan = undefined;
  activeCycle = undefined;
  planRevision = undefined;
  planSaveError = '';
  projectReady = false;
  workers = [];
  workerStatusError = false;
  clearBoardError = '';
  publishedItems = [];
  reportAttempts = [];
  reports = [];
  planEntries = [];
  caseEntries = [];
  timelineSpans = [];
  requestEvents = [];
  for (const key of Object.keys(requestOverrides)) delete requestOverrides[key];
  vi.stubGlobal(
    'EventSource',
    class {
      onmessage: ((event: { data: string }) => void) | null = null;
      close = vi.fn();
      constructor(public url: string) {
        streams.push(this);
      }
    },
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, options?: RequestInit) => {
      const url = new URL(input, window.location.origin);
      const path = url.pathname;
      let data: unknown;
      if (path === '/api/me') data = { name: 'Alice', role };
      else if (path === '/api/projects') data = projects;
      else if (path === '/api/scan-activity') data = { observedAt: Date.now(), scans };
      else if (path === '/api/test-plans') data = planEntries;
      else if (path === '/api/test-cases') data = { items: caseEntries };
      else if (path === '/api/projects/first') data = projects.find(project => project.id === 'first');
      else if (path === '/api/projects/first/test-plans' || path === '/api/projects/first/test-plans/sprint') {
        if (options?.method === 'POST' || options?.method === 'PUT') {
          if (planSaveError) return { ok: false, json: async () => ({ error: planSaveError }) };
          planRevision = { ...JSON.parse(String(options.body)), id: 'sprint', projectId: 'first', author: 'Alice',
            createdAt: 1, revision: (planRevision?.revision ?? 0) + 1, checks: [] } as PlanRevision;
          if (options.method === 'POST') planEntries.unshift({ ...planRevision, projectName: 'first app', checkCount: 0 });
          data = planRevision;
        } else if (path.endsWith('/sprint')) data = planRevision;
        else data = planRevision ? [{ ...planRevision, checkCount: planRevision.checks.length,
          latestCycle: { id: 'rc2', conclusion: 'failed', passed: 2, total: 3, createdAt: 3 },
          recentCycles: [
            { id: 'rc1', conclusion: 'passed', passed: 3, total: 3, createdAt: 2 },
            { id: 'rc2', conclusion: 'failed', passed: 2, total: 3, createdAt: 3 },
          ] }] : [];
      }
      else if (path === '/api/projects/first/test-plans/sprint/cycles') data = options?.method === 'POST' ? { id: 'new-cycle' } : activeCycle ? [activeCycle.cycle] : [];
      else if (path === '/api/projects/first/test-plans/sprint/cycles/rc3/execute' && activeCycle) {
        const ids = JSON.parse(String(options?.body)).checkIds;
        activeCycle = { ...activeCycle, items: (activeCycle.items as Array<{ check: { id: string } }>).map(item => ids.includes(item.check.id)
          ? { ...item, result: { status: 'running', requestState: 'queued' } } : item) };
        data = { requests: [] };
      }
      else if (path === '/api/projects/first/test-plans/sprint/cycles/rc3') data = activeCycle;
      else if (path === '/api/projects/first/test-plans/sprint/cycles/rc3/reports') data = [];
      else if (path === '/api/projects/first/test-plans/sprint/cycles/new-cycle') return { ok: false, json: async () => ({ error: 'Fixture cycle' }) };
      else if (planScan && (path === '/api/projects/first/scans' && options?.method === 'POST' || path === `/api/projects/first/scans/${planScan.scanId}`)) data = planScan;
      else if (path === '/api/projects/first/scans') data = scans;
      else if (path === '/api/projects/first/regression-sets') data = regressionSets;
      else if (path === '/api/projects/first/scans/queued/cancel' && options?.method === 'POST') {
        scans = scans.map(scan => scan.scanId === 'queued' ? { ...scan, status: 'cancelled' } : scan);
        data = { ok: true };
      }
      else if (path === '/api/workers') {
        if (workerStatusError) return { ok: false, json: async () => ({ error: 'Worker 状态加载失败' }) };
        data = workers;
      }
      else if (path === '/api/workers/mac/pause' && options?.method === 'POST') data = JSON.parse(String(options.body));
      else if (/^\/api\/projects\/[^/]+\/status$/.test(path)) data = { ready: projectReady, blockers: [], latestScan: null };
      else if (/^\/api\/projects\/[^/]+\/catalogs$/.test(path)) data = catalogs.filter(catalog => catalog.projectId === path.split('/')[3]);
      else if (path === '/api/projects/first/catalogs/snapshot') data = { suites: [{ id: 'smoke', cases: [
        { caseId: 'other', file: 'other.test.ts', description: '其他用例' },
        { caseId: 'setup', file: 'setup.test.ts', description: '从安全中心打开设置' },
      ] }] };
      else if (path === '/api/plan-reports') {
        const projectId = url.searchParams.get('projectId');
        const offset = Number(url.searchParams.get('offset'));
        const matching = reports.filter(report => !projectId || report.projectId === projectId);
        data = { items: matching.slice(offset, offset + 25).map(report => ({ id: report.id, projectId: report.projectId,
          projectName: projects.find(project => project.id === report.projectId)?.name ?? report.projectId,
          planName: report.title, cycleName: 'RC2', conclusion: 'passed', counts: { total: 1, passed: 1 }, createdAt: 1,
        })), hasMore: matching.length > offset + 25 };
      }
      else if (path.startsWith('/api/plan-reports/')) {
        const report = reports.find(entry => path.endsWith(`/${entry.id}`))!;
        data = { id: report.id, author: 'Alice', createdAt: 1, note: publishedItems.length ? '复核风险' : undefined, summary: {
          plan: { id: 'sprint', projectId: report.projectId, name: report.title, revision: 1, configurations: [], sources: [] },
          cycle: { id: 'rc2', name: 'RC2', candidates: publishedItems.length ? [
            { configurationId: 'ios', catalogId: 'snapshot', build: 'ios-dev', commit: 'a'.repeat(40) },
          ] : [], resolution: [{ id: 'check', selection: { suite: 'smoke', caseId: 'setup' } }] },
          conclusion: 'passed', counts: { total: 0, pending: 0, running: 0, passed: 0, failed: 0, blocked: 0, skipped: 0, interrupted: 0 },
          items: publishedItems, coverage: [],
        } };
      }
      else if (path === '/api/run-reports') {
        const projectId = url.searchParams.get('projectId');
        const offset = Number(url.searchParams.get('offset'));
        const matching = reports.filter(report => !projectId || report.projectId === projectId);
        data = {
          items: matching.slice(offset, offset + 25).map(report => ({
            ...report, projectName: report.projectId, sha: 'a'.repeat(40), createdAt: 1,
          })),
          hasMore: matching.length > offset + 25,
        };
      }
      else if (path === '/api/overview/run-activity') {
        data = Array.from({ length: 365 }, (_, index) => ({
          day: new Date(Date.UTC(2025, 11, 16 + index)).toISOString().slice(0, 10),
          totals: { pending: 0, running: 0, passed: index === 364 ? 2 : 0, failed: index === 364 ? 1 : 0, other: 0 },
        }));
      }
      else if (path === '/api/board' || path === '/api/board/totals') {
        const matching = boardItems.filter(r => (!url.searchParams.get('projectId') || r.input.projectId === url.searchParams.get('projectId'))
          && (!url.searchParams.get('search') || r.id.includes(url.searchParams.get('search')!))
          && (path.endsWith('/totals') || !hiddenBoardItems.has(r.id)));
        const lanes = boardColumns.map(lane => matching.filter(r=>testColumn(r)===lane));
        const totals = Object.fromEntries(boardColumns.map((id, i) => [id, lanes[i].length]));
        data = path.endsWith('/totals') ? totals : {items: lanes.flatMap((items,i) => items.slice(0,Number(url.searchParams.get(boardColumns[i]) ?? boardBatch))),totals,queue:boardItems.filter(r=>r.state==='queued').map(r=>r.id).reverse()};
      }
      else if (path.startsWith('/api/board/columns/') && path.endsWith('/hide') && options?.method === 'POST') {
        if (clearBoardError) return { ok: false, json: async () => ({ error: clearBoardError }) };
        const scope = JSON.parse(String(options.body));
        const before = hiddenBoardItems.size;
        for (const item of boardItems) if (testColumn(item) === path.split('/').at(-2)
          && (!scope.projectId || scope.projectId === item.input.projectId) && item.id.includes(scope.search)) hiddenBoardItems.add(item.id);
        data = { hidden: hiddenBoardItems.size - before };
      }
      else if (path === '/api/operations')
        data = { storage: { freeBytes: 0, reservedBytes: 0 } };
      else if (path === '/api/share/exchange') {
        expect(window.location.hash).toBe('');
        data = { url: '/shared/run-reports/bundle' };
      } else if (path.endsWith('/rerun') && options?.method === 'POST')
        data = { id: 'rerun' };
      else if (path === '/api/requests') {
        const matches = boardItems.filter((item) =>
          (!url.searchParams.get('state') || item.state === url.searchParams.get('state')) &&
          (!url.searchParams.get('projectId') || item.input.projectId === url.searchParams.get('projectId')) &&
          (!url.searchParams.get('search') || JSON.stringify(item).includes(url.searchParams.get('search')!)));
        const offset = Number(url.searchParams.get('offset') ?? 0);
        const limit = Number(url.searchParams.get('limit') ?? 25);
        data = {
          items: matches.slice(offset, offset + limit), total: matches.length,
          queue: boardItems.filter((item) => item.state === 'queued').map((item) => item.id).reverse(),
        };
      }
      else if (path.startsWith('/api/requests/')) {
        if (path.endsWith('/events')) {
          const after = Number(url.searchParams.get('after'));
          data = { events: requestEvents.filter(event => event.seq > after).slice(0, 200) };
        } else if (path.endsWith('/worker-timeline')) {
          data = { schemaVersion: 1, requestId: 'original', executionAttemptId: path.split('/')[5], workerId: 'mac', slotId: 'ios', deviceId: 'device', executionStatus: 'finished', testVerdict: 'passed', quality: 'complete', revision: 1, cursor: 0, observedOffsetMs: 0, spans: timelineSpans, milestones: [], issues: [] };
        } else {
        data = {
          id: path.split('/')[3],
          input: {
            projectId: 'app',
            commit: 'a'.repeat(40),
            suite: 'smoke',
            scenario: 'clean',
          },
          state: 'completed',
          verdict: 'passed',
          actor: 'alice',
          createdAt: 1,
          attempts: [],
          reports: [],
          queuePosition: 0,
          ...requestOverrides[path.split('/')[3]],
        };
        }
      } else if (/^\/api\/(shared\/)?(?:run-)?reports\/[^/]+$/.test(path)) {
        data = {
          id: path.split('/').pop(),
          requestId: 'original',
          ...(!path.startsWith('/api/shared/') ? { executionAttemptId: `attempt-${path.split('/').pop()}` } : {}),
          expiresAt: 1,
          manifest: {
            runId: 'run',
            status: 'passed',
            evidenceStatus: 'complete',
            tests: [],
          },
          tests: reportAttempts,
          report: {},
          issues: [],
          files: [],
        };
      } else data = [];
      return { ok: true, json: async () => data };
    }),
  );
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function mount(path = '/') {
  window.history.replaceState(null, '', path);
  await act(async () => root.render(React.createElement(App)));
}

const breadcrumb = 'nav[data-slot="breadcrumb"][aria-label="面包屑导航"]';

async function openConfiguration() {
  const trigger = document.body.querySelector<HTMLButtonElement>('header button[aria-label="更多"]')!;
  expect(trigger).toBeDefined();
  if (trigger.getAttribute('aria-expanded') !== 'true') {
    await act(async () => trigger.click());
  }
  return trigger;
}

async function click(selector: string, modifiers: MouseEventInit = {}) {
  const link = document.body.querySelector<HTMLAnchorElement>(selector)!;
  expect(link).not.toBeNull();
  const event = new MouseEvent('click', {
    bubbles: true,
    cancelable: true,
    button: 0,
    ...modifiers,
  });
  // Observe React's interception before preventing native navigation in the test DOM.
  let handled = false;
  document.addEventListener(
    'click',
    (e) => {
      handled = e.defaultPrevented;
      e.preventDefault();
    },
    { once: true },
  );
  await act(async () => {
    link.dispatchEvent(event);
  });
  return handled;
}

async function submitSearch(value: string) {
  const input = document.body.querySelector<HTMLInputElement>('#global-search')!;
  input.value = value;
  const event = new Event('submit', { bubbles: true, cancelable: true });
  await act(async () => {
    input.form!.dispatchEvent(event);
  });
  expect(event.defaultPrevented).toBe(true);
}

function executionFacts() {
  const stats = document.querySelector('[aria-label="执行统计"]')?.textContent;
  const match = stats?.match(/^(\d+|—) 个任务 · 任务通过率 (\d+%|—)$/);
  return match ? { '任务总数': match[1], '通过率': match[2] } : {};
}

it('shows the startup alert and opens Worker pairing for administrators', async () => {
  role = 'admin';
  await mount();

  const alert = '[data-ui="worker-connection-alert"][role="alert"]';
  expect(document.querySelector(alert)?.textContent).toContain('暂无正常连接的 Worker');
  expect(document.querySelector(`${alert} a`)?.textContent).toBe('设置 Worker');
  expect(await click(`${alert} a`)).toBe(true);
  expect(window.location.pathname).toBe('/workers');
  expect(document.querySelector('main')?.textContent).toContain('添加 Worker 主机');
  expect(document.querySelector(`${alert} a`)).toBeNull();
  expect(vi.mocked(fetch).mock.calls.filter(([url]) => url === '/api/workers')).toHaveLength(1);
});

it('floats independent project and Worker alerts over the split workspace', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  seedProjects();
  catalogs = [{
    catalogId: 'catalog', projectId: 'first', commit: 'a'.repeat(40), configRevision: projects[0].configRevision,
    createdAt: 1, status: 'ready', suites: [], scenarios: [], scannerVersion: 'test', fliwrightVersion: 'test',
  }];
  await mount('/projects/first/testcases?v=catalog');

  const group = document.querySelector('[data-ui="workspace-alerts"]')!;
  const projectAlert = '[data-ui="project-readiness-alert"][role="alert"]';
  const workerAlert = '[data-ui="worker-connection-alert"][role="alert"]';
  const toaster = document.querySelector('section[aria-live="polite"][aria-label^="操作通知"]');
  expect(group.parentElement).toBe(document.body);
  expect(toaster?.parentElement).toBe(document.body);
  expect(group.classList.contains('fixed')).toBe(true);
  expect(group.querySelector(projectAlert)?.textContent).toContain('项目尚未就绪');
  expect(group.querySelector(workerAlert)?.textContent).toContain('暂无正常连接的 Worker');
  expect(document.querySelector('main')?.textContent).not.toContain('项目尚未就绪');

  projectReady = true;
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(group.querySelector(projectAlert)).toBeNull();
  expect(group.querySelector(workerAlert)).not.toBeNull();

  projectReady = false;
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(await click(`${projectAlert} a`)).toBe(true);
  expect(window.location.pathname).toBe('/projects/first/settings');
  expect(Object.fromEntries(new URLSearchParams(window.location.search))).toEqual({ v: 'catalog' });
  expect(document.querySelector('main h1')?.textContent).toBe('first app · 项目设置');
  expect(group.classList.contains('fixed')).toBe(true);
  expect(group.querySelector(projectAlert)).toBeNull();
  expect(group.querySelector(workerAlert)).not.toBeNull();
});

it.each(['member', 'operator'])('keeps host actions and diagnostics scoped to the %s role', async currentRole => {
  role = currentRole;
  workers = [{ id: 'mac', health: 'unseen', seenAt: 0, paused: false, slots: [] }];
  await mount('/workers');
  const list = document.querySelector('[aria-label="主机列表"]')!;
  expect(list.textContent).toContain('尚未连接');
  expect(document.querySelector('[aria-label="主机详情"]')).toBeNull();
  const details = list.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
  await act(async () => details.click());
  const panel = document.querySelector('[aria-label="主机详情"]')!;
  expect(list.contains(panel)).toBe(false);
  expect(list.querySelector('a')).toBeNull();
  expect(panel.querySelector('a')?.getAttribute('href')).toBe('/devices?worker=mac');
  expect(panel.textContent).toContain('设备与槽位');
  expect(panel.textContent?.includes('暂停调度')).toBe(currentRole === 'operator');
  expect(panel.textContent?.includes('服务诊断与日志')).toBe(currentRole === 'operator');
  expect(document.querySelector('main')?.textContent).not.toContain('配对记录');
});

it('filters Worker hosts from the workspace search without moving focus into a hidden selection', async () => {
  workers = [
    { id: 'mac', health: 'healthy', seenAt: 1, paused: false, slots: [] },
    { id: 'runner-02', health: 'offline', seenAt: 1, paused: false, slots: [] },
  ];
  await mount('/workers?q=MAC');
  const rows = () => document.querySelectorAll<HTMLButtonElement>('[aria-label="主机列表"] button[aria-expanded]');
  expect(rows()).toHaveLength(1);
  expect(rows()[0].textContent).toContain('mac');
  await act(async () => rows()[0].click());
  const input = document.querySelector<HTMLInputElement>('header input[aria-label="搜索 Worker 主机"]')!;
  await act(async () => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'runner');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(rows()).toHaveLength(1);
  expect(rows()[0].textContent).toContain('runner-02');
  expect(document.querySelector('[aria-label="主机详情"]')).toBeNull();
  expect(document.activeElement).toBe(input);
  expect(window.location.search).toBe('?q=runner');
});

it('switches the Worker pane by host, updates scheduling, and restores focus on close', async () => {
  role = 'operator';
  workers = [
    { id: 'mac', health: 'healthy', seenAt: 1, paused: false, slots: [] },
    { id: 'runner-02', health: 'offline', seenAt: 1, paused: false, slots: [] },
  ];
  await mount('/workers');
  const list = document.querySelector('[aria-label="主机列表"]')!;
  const [first, second] = list.querySelectorAll<HTMLButtonElement>('button[aria-expanded]');
  const panel = () => document.querySelector('[aria-label="主机详情"]');
  const schedulingButton = (label: string) => [...panel()!.querySelectorAll('button')].find(button => button.textContent === label)!;

  await act(async () => first.click());
  expect(panel()?.querySelector('h2')?.textContent).toBe('mac');
  expect(document.activeElement).toBe(panel()?.querySelector('h2'));
  expect(document.querySelector('[role="separator"][aria-label="调整左右栏宽度"]')).not.toBeNull();
  await act(async () => schedulingButton('暂停调度').click());
  expect(fetch).toHaveBeenCalledWith('/api/workers/mac/pause', expect.objectContaining({ method: 'POST', body: '{"paused":true}' }));
  expect(first.textContent).toContain('已暂停调度');
  expect(schedulingButton('恢复调度')).toBeDefined();

  await act(async () => second.click());
  expect(document.querySelectorAll('[aria-label="主机详情"]')).toHaveLength(1);
  expect(first.getAttribute('aria-expanded')).toBe('false');
  expect(second.getAttribute('aria-expanded')).toBe('true');
  expect(panel()?.querySelector('h2')?.textContent).toBe('runner-02');
  expect(panel()?.querySelector('a')?.getAttribute('href')).toBe('/devices?worker=runner-02');
  expect(schedulingButton('暂停调度')).toBeDefined();

  await act(async () => panel()?.querySelector('h2')?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
  expect(panel()).toBeNull();
  expect(second.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(second);
  expect(document.querySelector('[aria-label="主机列表"]')).toBe(list);
});

it('distinguishes a missing diagnostics heartbeat from an online host and omits server storage', async () => {
  role = 'operator';
  const receivedAt = Date.UTC(2026, 10, 23, 6, 57, 46);
  workers = [{ id: 'leo-macbook', health: 'healthy', seenAt: receivedAt + 36000, paused: false, slots: [],
    service: { status: 'unreachable', receivedAt, sessionId: 'session', activeSessions: 0,
      process: { pid: 123, nodeVersion: 'v26.3.0', startedAt: new Date(receivedAt).toISOString(), uptimeMs: 5000, rssBytes: 128 * 1024 ** 2, eventLoopLagMs: 7, components: { catalog: 'running' } } } }];
  await mount('/workers');
  const list = document.querySelector('[aria-label="主机列表"]')!;
  expect(list.textContent).toContain('在线');
  expect(list.textContent).toContain('服务诊断心跳超时');
  await act(async () => list.querySelector<HTMLButtonElement>('button[aria-expanded]')!.click());
  const panel = document.querySelector('[aria-label="主机详情"]')!;
  expect(panel.textContent).toContain('超过 35 秒未收到服务诊断心跳');
  expect(panel.textContent).toContain('PID 123 · v26.3.0');
  expect(panel.textContent).toContain('128.0 MiB');
  expect(panel.textContent).toContain('7 ms');
  expect(panel.textContent).toContain('测试用例扫描 · 运行中');
  expect(document.querySelector('main')?.textContent).not.toContain('报告存储');
  expect(vi.mocked(fetch).mock.calls.some(([url]) => url === '/api/operations')).toBe(false);
});

it('shows scan assignments, the current scan and occupied slots in the Worker pane', async () => {
  seedProjects();
  workers = [{ id: 'mac', health: 'healthy', seenAt: 1000, paused: false, catalogScannerConnected: true,
    projectIds: ['first'], slots: [{ id: 'ios', deviceId: 'phone', targets: ['first'], state: 'busy', generation: 2, attemptId: 'attempt-1' }],
    activeCatalogScan: { scanId: 'scan-1', projectId: 'first', status: 'running', commit: 'a'.repeat(40), configRevision: 1, createdAt: 100, updatedAt: 1000 } }];
  await mount('/workers');
  const list = document.querySelector('[aria-label="主机列表"]')!;
  await act(async () => list.querySelector<HTMLButtonElement>('button[aria-expanded]')!.click());
  const panel = document.querySelector('[aria-label="主机详情"]')!;
  const scanner = panel.querySelector('[aria-label="扫描服务"]')!;
  expect(scanner.textContent).toContain('绑定项目first app');
  expect(scanner.querySelector('a')?.getAttribute('href')).toBe('/projects/first/scans');
  expect(scanner.textContent).toContain('最近扫描心跳');
  expect(panel.querySelector('[aria-label="设备与槽位"]')?.textContent).toContain('当前执行 attempt-1');
});

it('keeps host details usable when the API omits scanner and process status', async () => {
  workers = [{ id: 'mac', health: 'healthy', seenAt: 1000, paused: false, slots: [],
    service: { status: 'healthy', receivedAt: 1000, sessionId: 'session', activeSessions: 1 } }];
  await mount('/workers');
  const list = document.querySelector('[aria-label="主机列表"]')!;
  await act(async () => list.querySelector<HTMLButtonElement>('button[aria-expanded]')!.click());
  const panel = document.querySelector('[aria-label="主机详情"]')!;
  expect(panel.querySelector('[aria-label="扫描服务"]')?.textContent).toContain('绑定项目暂无数据');
  expect(panel.querySelector('[aria-label="扫描服务"]')?.textContent).toContain('连接状态暂无数据');
  expect(panel.querySelector('[aria-label="扫描服务"]')?.textContent).toContain('当前扫描暂无数据');
  expect(panel.querySelector('[aria-label="服务运行状态"]')?.textContent).toContain('服务运行中');
});

it('updates the alert as Worker status changes without reloading the page', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const worker: ExecutionWorker = { id: 'mac', health: 'healthy', paused: true, seenAt: 1, slots: [] };
  workers = [worker];
  await mount('/overview');

  const alert = '[data-ui="worker-connection-alert"]';
  expect(document.querySelector(alert)).toBeNull();
  expect(vi.mocked(fetch).mock.calls.filter(([url]) => url === '/api/workers')).toHaveLength(1);

  workers = [{ ...worker, health: 'offline' }];
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(document.querySelector(`${alert} a`)?.textContent).toBe('查看 Worker 主机');

  workers = [...workers, { ...worker, id: 'mac-replacement' }];
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(document.querySelector(alert)).toBeNull();
});

it('waits for a successful worker status check before showing the alert', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  workerStatusError = true;
  await mount();

  const alert = '[data-ui="worker-connection-alert"]';
  expect(document.querySelector(alert)).toBeNull();

  workerStatusError = false;
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(document.querySelector(alert)).not.toBeNull();
});

it('handles top navigation in the current document and preserves the shell', async () => {
  await mount();
  const shell = document.body.querySelector("header[data-ui~=app-header]");
  expect(shell).not.toBeNull();
  expect(shell?.querySelector('nav[aria-label="主导航"]')).not.toBeNull();
  expect(shell?.querySelector('#global-search')).not.toBeNull();
  expect(shell?.nextElementSibling).toBe(document.body.querySelector('main'));
  const initialMeCalls = vi
    .mocked(fetch)
    .mock.calls.filter(([url]) => url === '/api/me').length;
  const trigger = await openConfiguration();
  expect(
    await click('.workspace-more-menu a[href="/workers"]'),
    'internal links must prevent a full document navigation',
  ).toBe(true);
  expect(document.body.querySelector('h1')?.textContent).toBe('Worker 主机');
  expect(window.location.pathname).toBe('/workers');
  expect(document.body.querySelector("header[data-ui~=app-header]")).toBe(shell);
  expect(trigger.getAttribute('data-ui')).toBe('configuration-active');
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(document.body.querySelector('.workspace-nav a[href="/workers"]')).toBeNull();
  expect(
    vi.mocked(fetch).mock.calls.filter(([url]) => url === '/api/me'),
  ).toHaveLength(initialMeCalls);
  expect(await click('nav a[href="/runs"]')).toBe(true);
  expect(document.body.querySelector('main h1')?.textContent).toBe('执行看板');
  expect(shell?.querySelector('button[aria-label="提交测试"]')).toBeNull();
});

it('keeps board and cases in the single top navigation and opens configuration with keyboard dismissal', async () => {
  await mount('/runs');
  const header = document.body.querySelector("header[data-ui~=app-header]")!;
  const nav = header.querySelector('nav')!;
  expect(header.querySelector("[data-ui~=topbar]")?.contains(nav)).toBe(true);
  expect(Array.from(nav.querySelectorAll('a')).map((link) => link.getAttribute('href')))
    .toEqual(['/overview', '/test-cases', '/test-plans', '/runs', '/plan-reports']);
  expect(nav.querySelector('a[href="/runs"]')?.getAttribute('aria-label')).toBe('测试执行');
  expect(nav.querySelector('a[href="/test-cases"]')?.getAttribute('aria-label')).toBe('测试资产');
  expect(nav.querySelector('a[href="/runs"]')?.getAttribute('aria-current')).toBe('page');
  expect(nav.textContent).not.toMatch(/运行记录|测试队列/);
  expect(nav.textContent).toContain('概览');
  expect(header.querySelector("[data-ui~=brand]")?.getAttribute('href')).toBe('/runs');
  const trigger = await openConfiguration();
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  for (const url of ['/overview', '/devices', '/workers', '/projects']) {
    expect(document.querySelector(`.workspace-more-menu a[href="${url}"]`)).not.toBeNull();
  }
  await act(async () => {
    document.querySelector('.workspace-more-menu')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(await click("header [data-ui~=brand]")).toBe(true);
  expect(window.location.pathname).toBe('/runs');
});

it('opens the workspace More menu on click and dismisses it on repeat click, outside press, or theme selection', async () => {
  await mount('/runs');
  const trigger = document.querySelector<HTMLButtonElement>('header button[aria-label="更多"]')!;
  const menu = () => document.querySelector('.workspace-more-menu');
  vi.useFakeTimers();
  await act(async () => {
    for (const type of ['pointerover', 'pointermove']) {
      trigger.dispatchEvent(new PointerEvent(type, { pointerType: 'mouse', bubbles: true }));
    }
    await vi.advanceTimersByTimeAsync(500);
  });
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(menu()).toBeNull();

  await act(async () => trigger.click());
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  await act(async () => {
    trigger.dispatchEvent(new PointerEvent('pointerout', { pointerType: 'mouse', bubbles: true }));
    await vi.advanceTimersByTimeAsync(500);
  });
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  await act(async () => trigger.click());
  expect(trigger.getAttribute('aria-expanded')).toBe('false');

  await openConfiguration();
  await act(async () => {
    const outside = document.querySelector('main h1')!;
    outside.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse', bubbles: true }));
    outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    outside.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  expect(trigger.getAttribute('aria-expanded')).toBe('false');

  const theme = document.documentElement.dataset.theme;
  await openConfiguration();
  const themeItem = menu()!.querySelector<HTMLElement>('[role="separator"] + [role="menuitem"]')!;
  await act(async () => themeItem.click());
  expect(document.documentElement.dataset.theme).toBe(theme === 'dark' ? 'light' : 'dark');
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
});

it('keeps case cards across the main navigation, a nested case link and the project switcher', async () => {
  seedProjects();
  const item = { caseId: 'case-1', titlePath: ['login', 'works'], duplicateIndex: 0, file: 'login/works.test.ts' };
  const version = { catalogId: 'scan', projectId: 'first', commit: 'a'.repeat(40), createdAt: 1 };
  caseEntries = projects.map(project => ({ ...version, ...item, projectId: project.id, projectName: project.name, suite: 'smoke' }));
  catalogs = [{ ...version, configRevision: projects[0].configRevision, status: 'ready', scenarios: [],
    scannerVersion: 'test', fliwrightVersion: 'test', suites: [
      { id: 'smoke', pattern: '*.test.ts', files: [item.file], cases: [item] },
      { id: 'other', pattern: '*.test.ts', files: [item.file], cases: [{ ...item, titlePath: ['logout'] }] },
    ] }];
  await mount('/runs');
  const casesNav = '.workspace-nav a[aria-label="测试资产"]';
  const cards = () => [...document.querySelectorAll('main .case-deck .case-list .case-ticket strong')].map(title => title.textContent);
  await click(casesNav);
  expect(cards()).toEqual(['login › works', 'login › works']);
  expect([...document.querySelectorAll('.case-lane h2')].map(title => title.textContent)).toEqual(['first app · smoke', 'second app · smoke']);
  await click('main a.case-ticket');
  expect(window.location.pathname).toBe('/projects/first/testcases');
  expect(cards()).toEqual(['login › works']);
  await click(casesNav);
  expect(cards()).toEqual(['login › works', 'logout']);
  await openProjectMenu();
  expect(document.querySelector('[data-ui~=project-list] a[href="/test-cases"]')?.textContent).toContain('全部项目');
  await click('[data-ui~=project-list] a[href="/test-cases"]');
  expect(window.location.pathname).toBe('/test-cases');
  expect(cards()).toEqual(['login › works', 'login › works']);
});

it('lists all cases and plans without a project', async () => {
  seedProjects();
  caseEntries = [{ projectId: 'first', projectName: 'first app', catalogId: 'catalog-1', branch: 'main',
    commit: 'a'.repeat(40), createdAt: 1, suite: 'smoke', caseId: 'case-1', titlePath: ['login', 'works'],
    duplicateIndex: 0, file: 'login/works.test.ts', status: 'passed', lastRunAt: 2 }];
  planEntries = [{ id: 'sprint', projectId: 'first', projectName: 'first app', name: 'Sprint 24',
    kind: 'sprint', branch: 'main', revision: 1, createdAt: 1, checkCount: 3 }];

  await mount('/test-cases');
  expect(window.location.pathname).toBe('/test-cases');
  expect(document.querySelector('.workspace-nav a[aria-current=page]')?.textContent).toBe('测试资产');
  const card = document.querySelector('main .case-ticket')!;
  expect(card.querySelector('strong')?.textContent).toBe('login › works');
  expect(card.querySelector('code')?.textContent).toBe('login/works.test.ts');
  expect(card.querySelector('.case-ticket-status')?.textContent).toBe('通过');
  expect(card.getAttribute('href')).toBe('/projects/first/testcases?v=catalog-1&q=login+%E2%80%BA+works');
  await submitSearch('missing');
  expect(new URLSearchParams(window.location.search).get('q')).toBe('missing');
  expect(document.querySelector('main .case-ticket')).toBeNull();
  expect(document.querySelector('main [data-slot=empty]')?.textContent).toContain('没有匹配的测试用例');

  await click('.workspace-nav a[aria-label="测试计划"]');
  expect(window.location.pathname).toBe('/test-plans');
  expect(document.querySelector('.workspace-nav a[aria-current=page]')?.textContent).toBe('测试计划');
  const planRow = document.querySelector('main table tbody tr')!;
  expect(planRow.textContent).toContain('Sprint 24');
  expect(planRow.textContent).toContain('first app');
  expect(planRow.querySelector('a')?.getAttribute('href')).toBe('/projects/first/plans/sprint');
});

it('shows plan health and filters the plan directory by status', async () => {
  seedProjects();
  planRevision = { id: 'sprint', projectId: 'first', name: 'Sprint', kind: 'sprint', revision: 1, createdAt: 1, author: 'Alice',
    configurations: [], sources: [], cases: [], regressionSets: [], checks: [] };

  await mount('/projects/first/plans');
  const list = document.querySelector('[aria-label="测试计划列表"]')!;
  const row = list.querySelector('.plan-row')!;
  expect(Array.from(list.querySelectorAll('th'), cell => cell.textContent))
    .toEqual(['计划', '最近轮次', '最近 8 次', '类型', '验证项', '更新时间', '查看计划']);
  expect(row.textContent).toContain('Sprint');
  expect(row.textContent).toContain('有必测项失败');
  expect(row.textContent).toContain('2/3');
  expect(row.querySelector('[data-ui~="result-icon-failed"]')).not.toBeNull();
  expect(row.querySelector('[role="img"][aria-label^="最近"]')?.getAttribute('aria-label')).toBe('最近 2 次：1 次通过，1 次失败');

  const filter = document.querySelector<HTMLSelectElement>('select[aria-label="筛选计划状态"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(filter, 'passed');
    filter.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(window.location.search).toContain('planStatus=passed');
  expect(list.textContent).toContain('没有匹配的计划');
  expect(list.querySelector('.plan-row')).toBeNull();
  await act(async () => list.querySelector<HTMLButtonElement>('button')!.click());
  expect(window.location.search).toBe('');
  expect(list.querySelector('.plan-row')?.textContent).toContain('Sprint');
});

it('lists plan reports across projects without a project scope', async () => {
  seedProjects();
  reports = [
    { id: 'first-report', projectId: 'first', title: 'First report' },
    { id: 'second-report', projectId: 'second', title: 'Second report' },
  ];
  await mount('/plan-reports');
  expect(window.location.pathname).toBe('/plan-reports');
  expect(document.querySelector('.workspace-nav a[aria-current=page]')?.textContent).toBe('测试报告');
  expect(Array.from(document.querySelectorAll('main table th'), cell => cell.textContent).slice(0, 2))
    .toEqual(['项目', '计划']);
  const rows = Array.from(document.querySelectorAll('main table tbody tr'), row => row.textContent);
  expect(rows.join(' ')).toContain('first app');
  expect(rows.join(' ')).toContain('second app');
});

it('preserves native modified-click behavior', async () => {
  await mount();
  await openConfiguration();
  expect(await click('.workspace-more-menu a[href="/workers"]', { ctrlKey: true })).toBe(false);
  await openConfiguration();
  expect(await click('.workspace-more-menu a[href="/workers"]', { metaKey: true })).toBe(false);
  expect(window.location.pathname).toBe('/runs');
});

it('updates searches on the current route and restores them through browser history', async () => {
  await mount('/runs?search=first');
  const shell = document.body.querySelector("header[data-ui~=app-header]");
  expect(
    document.body.querySelector<HTMLInputElement>('[aria-label="搜索任务"]')?.value,
  ).toBe('first');
  await submitSearch('second search');
  expect(window.location.pathname).toBe('/runs');
  expect(new URLSearchParams(window.location.search).get('search')).toBe(
    'second search',
  );
  expect(
    document.body.querySelector<HTMLInputElement>('[aria-label="搜索任务"]')?.value,
  ).toBe('second search');
  expect(
    vi
      .mocked(fetch)
      .mock.calls.some(([url]) => String(url).includes('search=second+search')),
  ).toBe(true);
  await act(async () => {
    window.history.back();
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(
    document.body.querySelector<HTMLInputElement>('[aria-label="搜索任务"]')?.value,
  ).toBe('first');
  await act(async () => {
    window.history.forward();
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(
    document.body.querySelector<HTMLInputElement>('[aria-label="搜索任务"]')?.value,
  ).toBe('second search');
  expect(document.body.querySelector("header[data-ui~=app-header]")).toBe(shell);
});

it.each([
  ['/', '执行看板', '/api/board?'],
  ['/overview', '运行概览', '/api/requests?'],
  ['/queue', '执行看板', '/api/board?'],
  ['/reports', '计划报告', '/api/plan-reports?'],
  ['/execution-reports', '任务执行证据', '/api/run-reports?'],
  ['/runs', '执行看板', '/api/board?'],
])('opens %s directly with its own collection', async (path, title, endpoint) => {
  await mount(path);
  expect(document.body.querySelector('h1')?.textContent).toBe(title);
  expect(vi.mocked(fetch).mock.calls.some(([url])=>String(url).startsWith(endpoint))).toBe(true);
});

it('keeps lifecycle columns on the board and published reports in their own directory', async () => {
  await mount('/runs');
  const boardHeadings = () => Array.from(document.body.querySelectorAll('[data-ui~=test-column] h3'), heading => heading.textContent);
  await click('nav a[href="/plan-reports"]');
  expect(boardHeadings()).toEqual([]);
  expect(document.querySelector('main [data-ui="report-list-body"] [role="status"]')?.textContent).toBe('暂无已发布的计划报告');
  await click('nav a[href="/runs"]');
  expect(boardHeadings()).toEqual(['待测试', '测试中', '已成功', '已失败']);
  expect(document.querySelector('main [data-slot="dropdown-menu-trigger"]')).toBeNull();
});

function boardRequest(id: string, state: BoardRequest['state'], verdict: BoardRequest['verdict'] = 'unknown'): BoardRequest {
  return {
    id, state, verdict, actor: 'alice', createdAt: 1, queuedAt: 1, attempts: 0,
    input: { projectId: 'app', commit: 'a'.repeat(40), suite: 'smoke', scenario: `scenario-${id}` },
  };
}

it('opens result menus on the scoped Kanban and refreshes the board and header after hiding matching completed tasks', async () => {
  role = 'operator';
  clearBoardError = '暂时无法清空';
  boardItems = [boardRequest('matching-passed', 'completed', 'passed'), boardRequest('hidden-passed', 'completed', 'passed'),
    boardRequest('matching-failed', 'completed', 'failed'), boardRequest('matching-cancelled', 'cancelled')];
  await mount('/projects/app/kanban?search=matching');
  expect(Array.from(document.querySelectorAll('main [data-slot="dropdown-menu-trigger"]'),
    trigger => trigger.getAttribute('aria-label'))).toEqual(['已成功列表菜单', '已失败列表菜单', '其他结果列表菜单']);
  const trigger = document.querySelector<HTMLButtonElement>('button[aria-label="已成功列表菜单"]')!;
  const open = async () => {
    await act(async () => trigger.click());
    const item = document.querySelector<HTMLElement>('[role="menuitem"]')!;
    expect(item.textContent).toBe('隐藏已完成任务');
    await act(async () => item.click());
    expect(document.querySelector('[role="dialog"] h2')?.textContent).toBe('隐藏「已成功」中的任务');
    expect(document.querySelector('[role="dialog"] p')?.textContent).toContain('当前项目中该列符合当前筛选');
  };
  const press = async (label: string) => {
    const button = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find(item => item.textContent === label)!;
    await act(async () => button.click());
  };
  const clearCalls = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith('/hide'));
  await open();
  await press('取消');
  expect(clearCalls()).toHaveLength(0);
  await open();
  await press('确认隐藏');
  expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toBe('暂时无法清空');
  expect(document.querySelector('[data-lane=passed] a')).not.toBeNull();
  clearBoardError = '';
  await press('确认隐藏');
  expect(clearCalls()[1][0]).toBe('/api/board/columns/passed/hide');
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.querySelector('[data-lane=passed] a')).toBeNull();
  expect(document.querySelector('[data-lane=failed] a')).not.toBeNull();
  expect(executionFacts()).toEqual({ '任务总数': '4', '通过率': '67%' });
});

it.each([
  ['case with scenario', { mode: 'case', suite: 'smoke', titlePath: ['账户', '显示余额'] }, 'clean', '账户 › 显示余额'],
  ['case without scenario', { mode: 'case', suite: 'smoke', titlePath: ['账户', '显示余额'] }, undefined, '账户 › 显示余额'],
  ['suite', { mode: 'suite', suite: 'smoke' }, 'clean', 'smoke'],
  ['legacy request', undefined, undefined, 'smoke'],
] as const)('uses the test name for %s on task cards and details', async (_label, selection, scenario, title) => {
  const request: BoardRequest = {
    ...boardRequest('named-test', 'queued'),
    selection: selection ? { ...selection, ...('titlePath' in selection ? { titlePath: [...selection.titlePath] } : {}) } : undefined,
  };
  request.input.scenario = scenario;
  boardItems = [request];
  requestOverrides[request.id] = { input: request.input, selection: request.selection };

  await mount('/queue');
  const card = document.body.querySelector<HTMLAnchorElement>('[data-ui~=test-card]')!;
  expect(card.querySelector('h4')?.textContent).toBe(title);
  expect(card.getAttribute('aria-label')).toBe(`查看测试 ${title}，named-test，等待设备`);

  await click('[data-ui~=test-card]');
  const heading = document.body.querySelector('h1')!;
  expect(heading.firstChild?.textContent).toBe(title);
});

it('groups lifecycle cards, follows scheduling order and loads details only after opening a card', async () => {
  boardItems = [
    boardRequest('queued-new', 'queued'), boardRequest('queued-old', 'queued'),
    boardRequest('preparing', 'preparing'), boardRequest('finalizing', 'finalizing', 'passed'),
    boardRequest('passed', 'completed', 'passed'), boardRequest('failed', 'completed', 'failed'),
    boardRequest('broken', 'infrastructure_failed'), boardRequest('cancelled', 'cancelled'),
  ];
  await mount('/queue');
  const pending = document.body.querySelector("[data-ui~=test-column-pending]")!;
  expect(Array.from(pending.querySelectorAll('a')).map((link) => link.getAttribute('href')))
    .toEqual(['/requests/queued-old', '/requests/queued-new']);
  expect(pending.textContent).toContain('排队第 1 位');
  expect(document.body.querySelectorAll("[data-ui~=test-column-running] a")).toHaveLength(2);
  expect(document.body.querySelectorAll("[data-ui~=test-column-passed] a")).toHaveLength(1);
  expect(document.body.querySelectorAll("[data-ui~=test-column-failed] a")).toHaveLength(2);
  expect(document.body.querySelector("[data-ui~=test-column-other]")?.textContent).toContain('已取消');
  expect(streams).toHaveLength(0);
  expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).startsWith('/api/requests/'))).toBe(false);
  expect(await click("[data-ui~=test-card][href=\"/requests/failed\"]")).toBe(true);
  expect(window.location.pathname).toBe('/requests/failed');
  expect(fetch).toHaveBeenCalledWith('/api/requests/failed/events?after=0', expect.anything());
});

it('moves cards to their new column when the queue refreshes', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  boardItems = [boardRequest('moving', 'queued')];
  await mount('/queue');
  expect(executionFacts()['通过率']).toBe('—');
  expect(document.body.querySelector("[data-ui~=test-column-pending] a")).not.toBeNull();
  boardItems = [boardRequest('moving', 'preparing')];
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(document.body.querySelector("[data-ui~=test-column-pending] a")).toBeNull();
  expect(document.body.querySelector("[data-ui~=test-column-running] a")).not.toBeNull();
  boardItems = [boardRequest('moving', 'completed', 'passed')];
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(document.body.querySelector("[data-ui~=test-column-running] a")).toBeNull();
  expect(document.body.querySelector("[data-ui~=test-column-passed] a")).not.toBeNull();
  expect(executionFacts()['通过率']).toBe('100%');
  expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).startsWith('/api/board?'))).toHaveLength(3);
});

it('loads more in a single column and searches the full collection', async () => {
  let intersect: ((node:Element)=>void) | undefined;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersect = node => callback([{target:node,isIntersecting:true} as IntersectionObserverEntry],this as unknown as IntersectionObserver); }
    observe() {} unobserve() {} disconnect() {}
  });
  boardItems = Array.from({ length: 40 }, (_, index) => boardRequest(`run-${index}`, 'completed', index % 2 ? 'failed' : 'passed'));
  await mount('/queue');
  expect(document.body.querySelectorAll('[data-lane=passed] a')).toHaveLength(boardBatch);
  expect(document.body.querySelector('[data-ui~=test-column-passed] [data-ui=test-column-count]')?.textContent).toBe('20');
  expect(executionFacts()).toMatchObject({ '任务总数': '40', '通过率': '50%' });
  await act(async()=>intersect!(document.querySelector('[data-lane=passed] li:last-child')!));
  expect(document.body.querySelectorAll('[data-lane=passed] a')).toHaveLength(20);
  expect(document.body.querySelectorAll('[data-lane=failed] a')).toHaveLength(boardBatch);
  const search = document.body.querySelector<HTMLInputElement>('[aria-label="搜索任务"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'run-39');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(document.body.querySelectorAll("[data-ui~=test-card]")).toHaveLength(1);
  expect(document.body.querySelector("[data-ui~=test-card]")?.getAttribute('href')).toBe('/requests/run-39');
  expect(document.body.querySelector("[data-ui~=pagination]")).toBeNull();
  expect(executionFacts()).toMatchObject({ '任务总数': '40', '通过率': '50%' });
  await submitSearch('missing-task');
  expect(document.body.querySelectorAll('[data-ui~=test-card]')).toHaveLength(0);
  expect(executionFacts()).toMatchObject({ '任务总数': '40', '通过率': '50%' });
});

it('opens run details, reruns in place, and closes the stream when leaving the active run', async () => {
  seedAppProject();
  requestOverrides.rerun = { state: 'queued', verdict: 'unknown' };
  await mount('/requests/original');
  const shell = document.body.querySelector("header[data-ui~=app-header]");
  expect(document.querySelector(`${breadcrumb} a`)?.textContent).toBe('运行记录');
  expect(document.querySelector(`${breadcrumb} [aria-current="page"]`)?.textContent).toBe('original');
  expect(document.body.querySelector('.workspace-nav a[href="/projects/app/kanban"]')?.getAttribute('aria-current')).toBe('page');
  const button = Array.from(document.body.querySelectorAll('button')).find((b) =>
    b.textContent?.includes('重新运行'),
  )!;
  await act(async () => button.click());
  expect(window.location.pathname).toBe('/requests/rerun');
  expect(document.querySelector(`${breadcrumb} [aria-current="page"]`)?.textContent).toBe('rerun');
  expect(streams[0].url).toBe('/api/requests/rerun/events');
  expect(document.body.querySelector("header[data-ui~=app-header]")).toBe(shell);
  await click(`${breadcrumb} a`);
  expect(streams[0].close).toHaveBeenCalledOnce();
  expect(window.location.pathname).toBe('/projects/app/runs');
});

it('opens report links in the same document', async () => {
  await mount('/run-reports/bundle');
  expect(document.querySelector("header[data-ui~=app-header]")).not.toBeNull();
  expect(document.body.querySelector('h1')?.textContent).toBe('run');
  expect(document.body.querySelector('a[href="/requests/original"]')).toBeNull();
  expect(document.querySelector(`${breadcrumb} [aria-current="page"]`)?.textContent).toBe('运行报告');
  expect(await click(`${breadcrumb} a`)).toBe(true);
  expect(window.location.pathname).toBe('/projects/app/run-reports');
  expect(document.querySelector("header[data-ui~=app-header]")).not.toBeNull();
});

it('shows the published case description after run cleanup and keeps available replay links scoped', async () => {
  seedReportAttempts();
  reports = [{ id: 'release', projectId: 'first', title: 'Release' }];
  const check = { method: 'automated', configurationId: 'ios', sources: [] };
  const cleared = { kind: 'automated', status: 'passed', author: 'Alice', at: 1 };
  const retained = { ...cleared, status: 'failed', requestId: 'original', replay: { id: 'bundle', testId: '-123', attemptId: 'attempt-0' } };
  publishedItems = [
    { check: { ...check, id: 'check', title: '设置' }, result: cleared, history: [cleared] },
    { check: { ...check, id: 'pay', title: '付款' }, result: retained, history: [retained] },
  ];
  await mount('/plan-reports/release');
  const [setup, payment] = document.querySelectorAll('.report-case');
  const toggle = setup.querySelector('button')!;
  expect(toggle.textContent).toContain('测试详情');
  await act(async () => toggle.click());
  expect(setup.textContent).toContain('从安全中心打开设置');
  expect(setup.textContent).toContain('setup.test.ts');
  expect(setup.textContent).toContain('执行任务已清理');
  expect(setup.querySelector('a')).toBeNull();
  expect(payment.textContent).toContain('首次付款');
  expect(payment.textContent).not.toContain('执行任务已清理');
  expect(payment.querySelector<HTMLAnchorElement>('a[href^="/run-reports/"]')?.search).toContain('planReportId=release');
  expect(document.querySelector('.report-notes')?.textContent).toMatch(/发布备注\s*复核风险/);
});

it('links from a replay to its plan report and scoped report directory', async () => {
  seedReportAttempts();
  reports = [{ id: 'release', projectId: 'first', title: 'Release' }];
  await mount('/run-reports/bundle?planReportId=release&testId=%22-123%22&attemptId=attempt-0');
  const trail = document.querySelector(breadcrumb)!;
  expect([...trail.querySelectorAll('ol a')].map(link => [link.textContent, link.getAttribute('href')])).toEqual([
    ['测试报告', '/projects/app/plan-reports'],
    ['计划报告', '/plan-reports/release'],
  ]);
  expect(trail.querySelectorAll('li[data-slot="breadcrumb-separator"][aria-hidden="true"]')).toHaveLength(2);
  expect(trail.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
  expect(trail.querySelector('[data-slot="breadcrumb-page"][aria-current="page"]')?.textContent).toBe('run');
  await toggleReportAttempts();
  expect(await click(`${reportAttemptLinks}[href*="attemptId=attempt-1"]`)).toBe(true);
  expect(new URLSearchParams(window.location.search).get('planReportId')).toBe('release');
  expect(replaySteps()).toContain('重试付款');
  expect(await click(`${breadcrumb} a[href^="/plan-reports/"]`, { ctrlKey: true })).toBe(false);
  expect(await click(`${breadcrumb} a[href^="/plan-reports/"]`)).toBe(true);
  expect(document.querySelector(`${breadcrumb} [aria-current="page"]`)?.textContent).toBe('Release · RC2');
  expect(await click(`${breadcrumb} a`)).toBe(true);
  expect(window.location.pathname).toBe('/projects/first/plan-reports');
});

function seedReportAttempts() {
  reportAttempts = [
    { testId: '-123', attemptId: 'attempt-0', name: '付款', step: '首次付款', status: 'failed' },
    { testId: '-123', attemptId: 'attempt-1', name: '付款', step: '重试付款', status: 'passed' },
    { testId: '退款 / 查询?', attemptId: 'attempt-0', name: '退款', step: '查看退款', status: 'passed' },
  ].map(({ testId, attemptId, name, step, status }) => ({
    testId,
    attemptId,
    result: { testName: name, status },
    timeline: { nodes: [{ id: 'step', title: step, kind: 'step', status }] },
    trace: null,
    issues: [],
  }));
}

const reportAttemptLinks = '[data-ui~=report-header] [data-ui~=report-attempts] a';
const reportAttemptTrigger = () => document.querySelector<HTMLButtonElement>('[data-ui~=report-identity] h1 button')!;
const toggleReportAttempts = () => act(async () => reportAttemptTrigger().click());
const currentReportAttempt = () => document.querySelector(`${reportAttemptLinks}[aria-current=page]`);
const replaySteps = () => document.querySelector('[aria-label="步骤列表"]')?.textContent;

async function switchReportView(label: string) {
  const tab = Array.from(document.querySelectorAll<HTMLButtonElement>('[aria-label="报告视图"] button'))
    .find(button => button.textContent === label)!;
  await act(async () => tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })));
}

it('shows authored steps with expandable assertions and separate setup records', async () => {
  seedReportAttempts();
  reportAttempts[2].result.testOutcome = 'failed';
  reportAttempts[2].timeline.nodes = [
    { id: 'setup', kind: 'step', title: 'Scenario: fixture', status: 'passed', metadata: { lifecycle: 'scenario' } },
    { id: 'step', kind: 'step', title: '完成订单后不能再次取消', status: 'failed' },
    { id: 'check', parentId: 'step', kind: 'assertion', title: 'toBeVisible text=Cancel', status: 'failed', metadata: { negated: true } },
  ];
  await mount('/run-reports/bundle');
  expect(document.querySelector('.report-step summary')?.textContent).toBe('完成订单后不能再次取消');
  expect(document.querySelector('.report-step')?.textContent).toContain('not.toBeVisible text=Cancel');
  expect(document.querySelector('.report-other')?.textContent).toContain('Scenario: fixture');
});

it('summarizes final outcomes once and retains filters when returning from an exact replay', async () => {
  seedReportAttempts();
  reportAttempts[2].result.testOutcome = 'failed';
  await mount('/run-reports/bundle');
  expect(document.querySelector('.report-stats')?.textContent).toContain('50%');
  expect(document.querySelectorAll('.report-case')).toHaveLength(2);
  expect(document.querySelector('.report-detail')?.textContent).toContain('查看退款');
  expect(replaySteps()).toBeUndefined();
  const passed = [...document.querySelectorAll<HTMLButtonElement>('.report-controls button')].find(button => button.textContent === '通过 1')!;
  await act(async () => passed.click());
  await act(async () => document.querySelector<HTMLButtonElement>('.report-case-line button')!.click());
  expect(document.querySelector('.report-detail')?.textContent).toContain('首次付款');
  expect(document.querySelector('.report-detail')?.textContent).toContain('重试付款');
  await click('.report-case-line a');
  expect(replaySteps()).toContain('重试付款');
  await switchReportView('测试报告');
  expect(window.location.search).toBe('');
  expect(document.querySelectorAll('.report-case')).toHaveLength(1);
  expect(document.querySelector('.report-detail')?.textContent).toContain('首次付款');
});

it('links to each report attempt and restores the replay through browser history', async () => {
  seedReportAttempts();
  await mount('/reports/bundle');
  await switchReportView('测试回放');
  const trigger = reportAttemptTrigger();
  expect(trigger.textContent).toBe('付款');
  expect(document.querySelector('[data-ui~=rp-inspector]')?.textContent).not.toMatch(/报告分享|运行动态|执行尝试|运行信息/);
  expect(document.querySelector('[data-ui=report-header] [aria-label=报告分享]')).not.toBeNull();
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(document.querySelector(reportAttemptLinks)).toBeNull();
  const workerTab = [...document.querySelectorAll<HTMLButtonElement>('[data-ui~=report-view-tabs] [role=tab]')]
    .find(tab => tab.textContent === 'Worker 执行')!;
  expect(replaySteps()).toContain('首次付款');
  expect(document.querySelector('#replay-attempt')).toBeNull();
  await act(async () => workerTab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })));
  expect(document.querySelector('[data-ui~=report-view-pane]')?.hasAttribute('hidden')).toBe(true);
  await toggleReportAttempts();
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  const links = [...document.querySelectorAll<HTMLAnchorElement>(reportAttemptLinks)];
  expect(links).toHaveLength(3);
  expect(new Set(links.map(link => link.href)).size).toBe(3);
  expect(currentReportAttempt()).toBe(links[0]);

  expect(await click(`${reportAttemptLinks}[aria-current=page]`, { ctrlKey: true })).toBe(false);
  expect(window.location.href).toBe(links[0].href);
  const retry = `${reportAttemptLinks}[href="${links[1].getAttribute('href')}"]`;
  const refund = `${reportAttemptLinks}[href="${links[2].getAttribute('href')}"]`;
  expect(await click(retry)).toBe(true);
  expect(window.location.href).toBe(links[1].href);
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(trigger);
  expect(replaySteps()).toContain('重试付款');
  expect(document.querySelector('[data-ui~=report-view-pane]')?.hasAttribute('hidden')).toBe(false);

  await toggleReportAttempts();
  expect(currentReportAttempt()?.getAttribute('href')).toBe(links[1].getAttribute('href'));
  await act(async () => {
    const selected = document.querySelector<HTMLAnchorElement>(retry)!;
    selected.focus();
    selected.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(trigger);
  await toggleReportAttempts();
  expect(await click(refund)).toBe(true);
  expect(window.location.href).toBe(links[2].href);
  expect(replaySteps()).toContain('查看退款');
  await act(async () => { window.history.back(); await new Promise(resolve => setTimeout(resolve, 20)); });
  expect(window.location.href).toBe(links[1].href);
  expect(replaySteps()).toContain('重试付款');
  await act(async () => { window.history.forward(); await new Promise(resolve => setTimeout(resolve, 20)); });
  expect(window.location.href).toBe(links[2].href);
  expect(replaySteps()).toContain('查看退款');
});

it('opens the exact attempt in a shared report URL and allows recovery from an unknown attempt', async () => {
  seedReportAttempts();
  await mount('/shared/run-reports/bundle?testId=%22-123%22&attemptId=attempt-1');
  expect(replaySteps()).toContain('重试付款');
  await toggleReportAttempts();
  expect(currentReportAttempt()?.textContent).toContain('付款');
  const refund = [...document.querySelectorAll<HTMLAnchorElement>(reportAttemptLinks)].at(-1)!;
  expect(new URL(refund.href).pathname).toBe('/shared/run-reports/bundle');
  expect(await click(`${reportAttemptLinks}[href="${refund.getAttribute('href')}"]`)).toBe(true);
  expect(replaySteps()).toContain('查看退款');
  expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).startsWith('/api/run-reports/'))).toBe(false);

  await act(async () => root.unmount());
  root = createRoot(container);
  await mount('/shared/run-reports/bundle?testId=missing&attemptId=attempt-0');
  expect(document.querySelector('[data-ui="workspace-status"]')).toBeNull();
  expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).startsWith('/api/scan-activity'))).toBe(false);
  expect(document.querySelector('[role=alert]')?.textContent).toContain('找不到链接指定的用例执行记录');
  expect(replaySteps()).toBeUndefined();
  await toggleReportAttempts();
  expect(currentReportAttempt()).toBeNull();
  expect(await click(`${reportAttemptLinks}[href="${refund.getAttribute('href')}"]`)).toBe(true);
  expect(replaySteps()).toContain('查看退款');
});

const publishedReport = (id: string, state = 'published') => ({
  id,
  attemptId: `attempt-${id}`,
  state,
  expiresAt: 1,
});

it.each(['passed', 'failed'])(
  'keeps a completed %s run on its monitor and opens a report on request',
  async (verdict) => {
    seedAppProject();
    requestOverrides.original = {
      verdict,
      reports: [publishedReport('older'), publishedReport('bundle')],
    };
    await mount('/requests/original');
    expect(window.location.pathname).toBe('/requests/original');
    expect(document.querySelector('[aria-label="运行动态"]')).not.toBeNull();
    expect(await click('[data-ui=sum-acts] a[href="/run-reports/bundle"]')).toBe(true);
    expect(window.location.pathname).toBe('/run-reports/bundle');
    expect(document.body.querySelector('h1')?.textContent).toBe('run');
    expect(document.body.querySelectorAll('h1')).toHaveLength(1);
    expect(document.body.textContent).not.toContain('独立打开报告');
    expect(document.body.textContent).not.toContain('运行详情');
    expect(document.body.querySelector('a[href="/run-reports/older"]')).not.toBeNull();
    expect(document.querySelector("header[data-ui~=app-header]")).not.toBeNull();
    const rerun = Array.from(document.body.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('重新运行'),
    )!;
    await act(async () => rerun.click());
    expect(window.location.pathname).toBe('/requests/rerun');
    expect(document.querySelector("header[data-ui~=app-header]")).not.toBeNull();
    expect(
      streams
        .filter(s => s.url === '/api/requests/original/events')
        .every(s => s.close.mock.calls.length > 0),
    ).toBe(true);
    expect(fetch).toHaveBeenCalledWith(
      '/api/requests/original/rerun',
      expect.objectContaining({ method: 'POST' }),
    );
  },
);

it('retains the event feed and catches up from its cursor when a running task publishes a report', async () => {
  requestOverrides.original = { state: 'running', verdict: 'unknown' };
  await mount('/requests/original');
  const stream = streams[0];
  const feed = document.querySelector<HTMLElement>('[data-ui=event-list]')!;
  Object.defineProperties(feed, { scrollHeight: { value: 500 }, clientHeight: { value: 200 } });
  const publish = async (events: typeof requestEvents) => {
    for (const event of events) stream.onmessage?.({ data: JSON.stringify(event) });
    await new Promise(resolve => setTimeout(resolve, 50));
  };
  const log = { seq: 2, kind: 'log', at: 2, data: { text: '[commands.log]\nRunning Xcode build...' } };
  await act(async () => publish([log]));
  expect(feed.textContent).toContain('开始 Xcode 构建');
  expect(feed.scrollTop).toBe(500);
  await act(async () => {
    feed.scrollTop = 40;
    feed.dispatchEvent(new Event('scroll'));
  });
  const next = { seq: 3, kind: 'log', at: 3, data: { text: 'Xcode build done' } };
  await act(async () => publish([log, next]));
  expect(feed.scrollTop).toBe(40);
  expect(document.querySelector('[aria-label="1 条新事件，回到最新"]')).not.toBeNull();
  expect(feed.querySelectorAll('[data-ui=event]')).toHaveLength(2);
  const published = { seq: 4, kind: 'report-published', at: 4, data: {} };
  const finished = { seq: 5, kind: 'finished', at: 5, data: { state: 'completed', verdict: 'passed' } };
  requestEvents = [log, next, published, finished];
  requestOverrides.original = { state: 'completed', reports: [publishedReport('bundle')] };
  await act(async () => publish([published]));
  await act(async () => { await vi.waitFor(() => expect(feed.textContent).toContain('任务已结束')); });
  expect(window.location.pathname).toBe('/requests/original');
  expect(document.querySelector('[data-ui=event-list]')).toBe(feed);
  expect(feed.scrollTop).toBe(40);
  expect(fetch).toHaveBeenCalledWith('/api/requests/original/events?after=4', expect.anything());
  expect(stream.close).toHaveBeenCalledOnce();
  const latest = document.querySelector<HTMLButtonElement>('[aria-label="3 条新事件，回到最新"]')!;
  expect(latest).not.toBeNull();
  await act(async () => latest.click());
  expect(feed.scrollTop).toBe(500);
  expect(await click('[data-ui=sum-acts] a[href="/run-reports/bundle"]')).toBe(true);
  expect(window.location.pathname).toBe('/run-reports/bundle');
});

it('keeps historical reports open instead of redirecting them to the latest report', async () => {
  requestOverrides.original = {
    reports: [publishedReport('older'), publishedReport('newer')],
  };
  await mount('/run-reports/older');
  expect(window.location.pathname).toBe('/run-reports/older');
  expect(
    document.body.querySelector('a[href="/run-reports/older"]')?.getAttribute('aria-current'),
  ).toBe('page');
  expect(await click('a[href="/run-reports/newer"]')).toBe(true);
  expect(window.location.pathname).toBe('/run-reports/newer');
});

it('keeps Replay mounted across Worker view switches and binds a historical report to its own execution', async () => {
  seedReportAttempts();
  requestOverrides.original = { attempts: [{ attemptId: 'latest', number: 2 }], reports: [publishedReport('older'), publishedReport('newer')] };
  requestEvents = [
    { seq: 1, at: 10, kind: 'log', data: { attemptId: 'attempt-older', text: 'first attempt' } },
    { seq: 2, at: 20, kind: 'log', data: { attemptId: 'latest', text: 'latest attempt' } },
  ];
  await mount('/run-reports/older?testId=%22-123%22&attemptId=attempt-0');
  const replay = document.body.querySelector("[data-ui~=replay-panel]");
  const tabs = document.body.querySelector('[aria-label="报告视图"]')!;
  const workerTab = Array.from(tabs.querySelectorAll('button')).find(button => button.textContent?.includes('Worker'))!;
  await act(async () => workerTab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })));
  expect(document.body.querySelector("[data-ui~=report-view-pane]")?.hasAttribute('hidden')).toBe(true);
  expect(document.body.querySelector("[data-ui~=report-worker-pane]")?.hasAttribute('hidden')).toBe(false);
  expect(document.body.querySelector("[data-ui~=replay-panel]")).toBe(replay);
  const feed = document.querySelector('[data-ui=report-worker-pane] [data-ui=event-list]')!;
  expect(feed.textContent).toContain('first attempt');
  expect(feed.textContent).not.toContain('latest attempt');
  const testTab = Array.from(tabs.querySelectorAll('button')).find(button => button.textContent?.includes('测试回放'))!;
  await act(async () => testTab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })));
  expect(document.body.querySelector("[data-ui~=report-view-pane]")?.hasAttribute('hidden')).toBe(false);
  expect(document.body.querySelector("[data-ui~=replay-panel]")).toBe(replay);
  const calls = vi.mocked(fetch).mock.calls.map(([url]) => String(url)).filter(url => url.endsWith('/worker-timeline'));
  expect(calls).toContain('/api/requests/original/attempts/attempt-older/worker-timeline');
  expect(calls.some(url => url.includes('/latest/'))).toBe(false);
});

it('uses a single waterfall and shows only the chosen phase’s events in the inspector', async () => {
  requestOverrides.original = { attempts: [{ attemptId: 'first', number: 1, stage: 'finished' }] };
  timelineSpans = [{
    id: 'launch', phase: 'app.launch', status: 'succeeded', startMs: 10, endMs: 90, durationMs: 80,
    startedAt: new Date(10).toISOString(), endedAt: new Date(90).toISOString(), startSeq: 1, endSeq: 2,
  }];
  requestEvents = [
    { seq: 1, at: 10, kind: 'stage', data: { stage: 'launch' } },
    { seq: 2, at: 15, kind: 'log', data: { text: 'during launch' } },
    { seq: 3, at: 110, kind: 'log', data: { text: 'after launch' } },
  ];
  await mount('/requests/original');
  const monitor = document.querySelector('[data-ui=request-monitor]')!;
  expect(monitor.querySelectorAll('[data-ui=event]')).toHaveLength(2);
  expect(monitor.querySelectorAll('[aria-label="执行时间轴"]')).toHaveLength(1);
  const phase = monitor.querySelector<HTMLButtonElement>('[aria-label="启动 Flutter App，成功"]')!;
  await act(async () => phase.click());
  expect(phase.getAttribute('aria-pressed')).toBe('true');
  const details = monitor.querySelector('[role=tabpanel][data-state=active]')!;
  expect(details.textContent).toContain('during launch');
  expect(details.textContent).not.toContain('after launch');
  expect(details.textContent).toContain('80 ms');
});

it('keeps diagnostics available when a run has no published report', async () => {
  requestOverrides.original = {
    state: 'infrastructure_failed',
    reports: [publishedReport('expired', 'expired')],
  };
  await mount('/requests/original');
  expect(window.location.pathname).toBe('/requests/original');
  const info = Array.from(document.querySelectorAll('[role="tab"]')).find(tab => tab.textContent === '运行信息')!;
  await act(async () => info.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })));
  expect(document.body.textContent).toContain('此运行没有已发布的报告');
  expect(document.querySelector('[data-ui~=run-info]')).not.toBeNull();
  expect(document.querySelector('details[data-ui~=execution-attempts]')).toBeNull();
});

it('exchanges share fragments in place and only requests shared report APIs', async () => {
  await mount('/share#one-time-token');
  expect(window.location.pathname).toBe('/shared/run-reports/bundle');
  expect(window.location.hash).toBe('');
  expect(document.body.textContent).toContain('只读报告分享');
  expect(document.body.querySelector('nav a')).toBeNull();
  expect(document.querySelector(breadcrumb)).toBeNull();
  const calls = vi.mocked(fetch).mock.calls;
  expect(
    calls.some(
      ([url, options]) =>
        url === '/api/share/exchange' &&
        options?.body === JSON.stringify({ token: 'one-time-token' }),
    ),
  ).toBe(true);
  expect(calls.some(([url]) => url === '/api/shared/run-reports/bundle')).toBe(
    true,
  );
  expect(
    calls.some(
      ([url]) =>
        url === '/api/me' ||
        url === '/api/workers' ||
        String(url).startsWith('/api/requests/') ||
        String(url).startsWith('/api/run-reports/'),
    ),
  ).toBe(false);
});

it('shows missing share credentials without a document reload', async () => {
  await mount('/share');
  expect(document.body.querySelector('[role="alert"]')?.textContent).toContain(
    '缺少授权信息',
  );
  expect(fetch).not.toHaveBeenCalled();
});

it('returns from a not-found page through the router', async () => {
  await mount('/not-a-page');
  expect(document.body.textContent).toContain('页面不存在');
  expect(await click('main a[href="/"]')).toBe(true);
  expect(document.body.querySelector('h1')?.textContent).toBe('执行看板');
});


async function openProjectMenu() {
  const trigger = document.body.querySelector<HTMLButtonElement>('[data-ui="project-switcher"] button')!;
  await act(async () => trigger.click());
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  return trigger;
}

it('opens project creation from the project switcher and directory', async () => {
  role = 'admin';
  await mount('/queue');
  const shell = document.body.querySelector("header[data-ui~=app-header]");
  await openProjectMenu();
  const create = document.body.querySelector<HTMLAnchorElement>('[data-ui="project-switcher-menu"] a[href*="createProject"]')!;
  expect(create.textContent).toContain('创建项目');
  await act(async () => create.click());
  expect(window.location.pathname).toBe('/projects');
  expect(window.location.search).not.toContain('createProject');
  expect(document.body.querySelector("header[data-ui~=app-header]")).toBe(shell);
  expect(document.body.querySelector('[data-ui~=project-page-heading]')).not.toBeNull();
  expect(document.body.querySelector('[data-ui~=project-sidebar]')).toBeNull();
  expect(shell?.querySelector('[data-ui~=project-switcher]')).not.toBeNull();
  expect(document.body.querySelector('[data-ui~=project-page-heading] [data-ui~=project-switcher]')).toBeNull();
  expect(document.body.querySelector('[role=dialog][data-state=open] h2')?.textContent).toBe('创建项目');
  const form = document.body.querySelector('[role=dialog] form')!;
  expect(form.querySelector('[aria-label="GitLab 仓库 URL"]')).not.toBeNull();
  await act(async () => document.body.querySelector<HTMLButtonElement>('[role=dialog] [aria-label="关闭对话框"]')!.click());
  expect(document.body.querySelector('[role=dialog]')).toBeNull();
  const plus = document.body.querySelector<HTMLButtonElement>('[data-ui~=project-page-heading] [aria-label="创建项目"]')!;
  expect(plus.querySelector('svg')).not.toBeNull();
  expect(plus.textContent).toBe('创建项目');
  await act(async () => plus.click());
  expect(document.body.querySelector('[role=dialog][data-state=open] h2')?.textContent).toBe('创建项目');
});

it('hides project creation for members in the directory and project switcher', async () => {
  await mount('/projects');
  expect(document.body.querySelector('[data-ui~=project-page-heading] [aria-label="创建项目"]')).toBeNull();
  const trigger = await openProjectMenu();
  expect(document.body.querySelector('[data-ui="project-switcher-menu"] a[href*="createProject"]')).toBeNull();
  await act(async () => trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
});

it('reopens creation from the dropdown while already browsing projects', async () => {
  role = 'admin';
  await mount('/projects');
  for (let index = 0; index < 2; index++) {
    await openProjectMenu();
    await act(async () => document.body.querySelector<HTMLAnchorElement>('[data-ui="project-switcher-menu"] a[href*="createProject"]')!.click());
    expect(document.body.querySelector('[role=dialog][data-state=open] h2')?.textContent).toBe('创建项目');
    expect(window.location.search).not.toContain('createProject');
    await act(async () => document.body.querySelector<HTMLButtonElement>('[role=dialog] [aria-label="关闭对话框"]')!.click());
  }
});

function seedAppProject() {
  projects = [projectSchema.parse({ id: 'app', name: 'App', repository: 'https://git.example.com/app.git', suites: { smoke: '*.test.ts' }, scenarios: ['clean'] })];
}

function seedProjects() {
  projects = ['first', 'second'].map(id => projectSchema.parse({ id, name: `${id} app`, repository: `https://git.example.com/${id}.git`, suites: { smoke: '*.test.ts' }, scenarios: ['clean'] }));
}

it('scopes the board, totals and management to the project picked in the header', async () => {
  seedProjects();
  boardItems = [boardRequest('run-1', 'queued'), boardRequest('run-2', 'completed', 'passed')];
  boardItems.forEach((request, index) => { request.input.projectId = projects[index].id; });
  await mount('/queue?search=run');
  expect(executionFacts()).toEqual({ '任务总数': '2', '通过率': '100%' });
  await openProjectMenu();
  await click('[data-ui="project-list-item"][href="/projects/second/kanban?search=run"]');
  expect(window.location.pathname + window.location.search).toBe('/projects/second/kanban?search=run');
  expect(Array.from(document.querySelectorAll('.execution-card'), card => card.getAttribute('href'))).toEqual(['/requests/run-2']);
  expect(executionFacts()).toEqual({ '任务总数': '1', '通过率': '100%' });
  expect(document.querySelector('footer[aria-label="看板状态"] [aria-label="执行统计"]')).not.toBeNull();
  await openConfiguration();
  expect(document.querySelector('.workspace-more-menu a[href="/projects/second/settings"]')?.textContent).toBe('项目设置');
});

it('keeps project scope across the main destinations and preserves a report list return', async () => {
  seedProjects();
  projects[1].defaultBranch = 'dev';
  boardItems = [
    boardRequest('first-success', 'completed', 'passed'),
    boardRequest('second-failure', 'completed', 'failed'),
    boardRequest('second-queued', 'queued'),
  ];
  for (const request of boardItems) request.input.projectId = request.id.split('-')[0];
  reports = [
    { id: 'first-report', projectId: 'first', title: 'First project report' },
    ...Array.from({ length: 26 }, (_, index) => ({
      id: `second-report-${index}`, projectId: 'second', title: `Second project report ${index}`,
    })),
  ];
  const nav = (label: string) => `.workspace-nav a[aria-label="${label}"]`;
  const reportList = 'main [data-ui="report-list"]';
  const reportRows = `${reportList} table tbody tr`;
  const pagination = `${reportList} nav[aria-label="测试报告分页"]`;
  const nextReportPage = `${pagination} button:last-child`;
  const firstFacts = { '任务总数': '1', '通过率': '100%' };
  const secondFacts = { '任务总数': '2', '通过率': '0%' };
  await mount('/projects/second/kanban?search=queued');
  expect(executionFacts()).toEqual(secondFacts);

  await click(nav('测试资产'));
  expect(window.location.pathname + window.location.search).toBe('/projects/second/testcases');
  expect(document.querySelector('main h1')?.textContent).toBe('second app · 测试用例');
  expect(document.querySelector(nav('测试资产'))?.getAttribute('aria-current')).toBe('page');
  expect(executionFacts()).toEqual({});

  await openConfiguration();
  await click('.workspace-more-menu a[href="/projects/second/settings"]');
  expect(document.querySelector(nav('测试资产'))?.hasAttribute('aria-current')).toBe(false);
  expect(executionFacts()).toEqual({});

  await click(nav('测试报告'));
  expect(window.location.pathname + window.location.search).toBe('/projects/second/plan-reports');
  expect(Array.from(document.querySelectorAll(`${reportList} table th`), cell => cell.textContent))
    .toEqual(['计划', '轮次', '结论', '评审状态', '已通过 / 预定', '发布时间', '查看报告']);
  expect(document.querySelectorAll(reportRows)).toHaveLength(25);
  expect(Array.from(document.querySelectorAll(`${reportRows}:first-child td`), cell => cell.textContent).slice(0, 3))
    .toEqual(['Second project report 0', 'RC2', '验证通过']);
  expect(document.querySelector(`${reportRows}:first-child time`)?.getAttribute('datetime')).toBe('1970-01-01T00:00:00.001Z');
  expect(document.querySelector<HTMLButtonElement>(`${pagination} button:first-child`)?.disabled).toBe(true);
  expect(executionFacts()).toEqual({});
  await click(nextReportPage);
  expect(document.querySelectorAll(reportRows)).toHaveLength(1);
  expect(document.querySelector(`${reportRows} td:first-child`)?.textContent).toBe('Second project report 25');
  expect(document.querySelector<HTMLButtonElement>(nextReportPage)?.disabled).toBe(true);
  await click(`${reportRows} a`);
  expect(window.location.pathname + window.location.search).toBe('/plan-reports/second-report-25');
  expect(document.querySelector('main h1')?.textContent).toBe('Second project report 25 · RC2');
  expect(document.querySelector('.report-cover')?.textContent).toContain('验证通过');
  expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).startsWith('/api/run-reports/second-report-25'))).toBe(false);
  expect(document.querySelector('.project-picker strong')?.textContent).toBe('second app');
  const backToList = [...document.querySelectorAll('main button')].find(button => button.textContent === '返回列表')!;
  await act(async () => backToList.click());
  expect(window.location.pathname + window.location.search).toBe('/projects/second/plan-reports?offset=25');

  await openProjectMenu();
  await click('[data-ui="project-list-item"][href="/projects/first/plan-reports"]');
  expect(window.location.pathname + window.location.search).toBe('/projects/first/plan-reports');
  expect(document.querySelector(`${reportRows} td:first-child`)?.textContent).toBe('First project report');
  expect(document.querySelector(pagination)).toBeNull();
  expect(executionFacts()).toEqual({});

  await click(nav('测试执行'));
  expect(window.location.pathname + window.location.search).toBe('/projects/first/kanban');
  expect(document.querySelector('.execution-card')?.getAttribute('href')).toBe('/requests/first-success');
  expect(executionFacts()).toEqual(firstFacts);
  await openProjectMenu();
  await click('[role="option"][href="/runs"]');
  expect(window.location.pathname + window.location.search).toBe('/runs');
  expect(executionFacts()['任务总数']).toBe('3');
  await act(async () => { window.history.back(); await new Promise(resolve => setTimeout(resolve, 20)); });
  expect(window.location.pathname + window.location.search).toBe('/projects/first/kanban');
  expect(executionFacts()).toEqual(firstFacts);
});

it.each([
  ['/queue?targetId=second&search=queued', '/projects/second/kanban?search=queued'],
  ['/reports?targetId=second', '/projects/second/plan-reports'],
  ['/projects/second?v=scan-2&q=case', '/projects/second/testcases?v=scan-2&q=case'],
])('normalizes the project URL %s to %s', async (input, canonical) => {
  seedProjects();
  await mount(input);
  expect(window.location.pathname + window.location.search).toBe(canonical);
  expect(document.querySelector('.project-picker strong')?.textContent).toBe('second app');
});

it.each([
  ['/', '/runs'],
  ['/queue?search=queued', '/runs?search=queued'],
  ['/targets', '/projects'],
  ['/execution-reports', '/run-reports'],
  ['/reports?planId=release', '/plan-reports?planId=release'],
  ['/reports/bundle', '/run-reports/bundle'],
  ['/shared/reports/bundle', '/shared/run-reports/bundle'],
  ['/projects/first/reports', '/projects/first/plan-reports'],
  ['/projects/first?view=scenarios', '/projects/first/scenarios'],
  ['/projects/first?view=runs', '/projects/first/runs'],
  ['/projects/first?view=scans', '/projects/first/scans'],
  ['/projects/first?view=settings', '/projects/first/settings'],
])('redirects the legacy URL %s to %s', async (input, canonical) => {
  seedProjects();
  await mount(input);
  expect(window.location.pathname + window.location.search).toBe(canonical);
});

it('opens a project reports URL with that project as its scope', async () => {
  seedProjects();
  await mount('/projects/second/reports');
  expect(document.querySelector('.workspace-nav a[aria-current=page]')?.textContent).toBe('测试报告');
  expect(fetch).toHaveBeenCalledWith('/api/plan-reports?offset=0&projectId=second', expect.anything());
  expect(fetch).not.toHaveBeenCalledWith('/api/board/totals?projectId=second', expect.anything());
  expect(document.querySelector('.cloud-workspace main [data-ui="report-list"]')).not.toBeNull();
});

it('preserves the section when switching projects by keyboard and clears project-specific filters', async () => {
  seedProjects();
  await mount('/projects/first?view=scans&v=first-version&q=old');
  const trigger = await openProjectMenu();
  const input = document.querySelector<HTMLInputElement>('[role="combobox"][aria-label="搜索项目"]')!;
  await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })));
  await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(window.location.pathname).toBe('/projects/second/scans');
  expect(window.location.search).toBe('');
  expect(document.activeElement).toBe(trigger);
  expect(document.querySelector('[aria-label="项目分区"] [data-selected="true"]')?.getAttribute('aria-label')).toBe('扫描记录');
  await act(async () => { window.history.back(); await new Promise(resolve => setTimeout(resolve, 20)); });
  expect(window.location.pathname).toBe('/projects/first/scans');
  expect(new URLSearchParams(window.location.search).get('v')).toBe('first-version');
});

it('shows the regression list and editor under the visible test asset sections', async () => {
  seedProjects();
  regressionSets = [{ id: 'smoke', name: '登录回归', revision: 2, cases: [] }];
  await mount('/projects/first/regression-sets');
  const navigation = document.querySelector('[aria-label="项目分区"]')!;
  expect([...navigation.querySelectorAll('a')].map(link => link.getAttribute('aria-label'))).toEqual(['测试用例', '回归集', '扫描记录']);
  const selected = navigation.querySelector('[aria-current="page"]')!;
  expect(selected.textContent).toBe('回归集1');
  expect(selected.getAttribute('aria-description')).toBe('共 1 条');
  const toolbar = navigation.closest('header')!;
  expect(toolbar.querySelector('button[title="新建回归集"]')).not.toBeNull();
  const table = document.querySelector('table[aria-label="回归集列表"]')!;
  expect([...table.querySelectorAll('tbody td')].map(cell => cell.textContent)).toEqual(['登录回归', '0', '2', '编辑']);
  const edit = table.querySelector<HTMLButtonElement>('button[aria-label="编辑 登录回归"]')!;
  await act(async () => edit.click());
  const editor = document.querySelector('[aria-label="回归集编辑器"]')!;
  expect(editor.querySelector('input')?.value).toBe('登录回归');
  expect(editor.querySelector('h2')?.textContent).toBe('编辑回归集');
  await act(async () => editor.querySelector<HTMLButtonElement>('button[aria-label="关闭副视图"]')!.click());
  expect(document.querySelector('[aria-label="回归集编辑器"]')).toBeNull();
});

it('filters scans, expands a failure and cancels a queued scan from the history', async () => {
  seedProjects();
  role = 'operator';
  const scan = { projectId: 'first', configRevision: 1, commit: 'a'.repeat(40), createdAt: 1, updatedAt: 2 };
  scans = [
    { ...scan, scanId: 'failed', status: 'failed', branch: 'release', errorSummary: '读取目录失败' },
    { ...scan, scanId: 'queued', status: 'queued', branch: 'main', queue: { reason: 'waiting', workerIds: [] } },
  ];
  await mount('/projects/first/scans');
  const listing = document.querySelector('section[aria-label="扫描记录"]')!;
  expect(listing.querySelectorAll('tbody tr')).toHaveLength(2);
  const failure = listing.querySelector('details')!;
  await act(async () => failure.querySelector('summary')!.click());
  expect(failure.open).toBe(true);
  expect(failure.textContent).toContain('读取目录失败');
  const filter = listing.querySelector<HTMLSelectElement>('select[aria-label="筛选扫描状态"]')!;
  const toolbar = filter.closest('header')!;
  const selected = toolbar.querySelector('nav [aria-current="page"]')!;
  expect(selected.textContent).toBe('扫描记录2');
  expect(toolbar.querySelector('button[title="新建扫描"]')).not.toBeNull();
  await act(async () => {
    filter.value = 'active';
    filter.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(listing.querySelectorAll('tbody tr')).toHaveLength(1);
  expect(selected.textContent).toBe('扫描记录1');
  const cancel = listing.querySelector<HTMLButtonElement>('tbody button')!;
  expect(cancel.textContent).toBe('取消扫描');
  await act(async () => cancel.click());
  expect(fetch).toHaveBeenCalledWith('/api/projects/first/scans/queued/cancel', expect.objectContaining({ method: 'POST' }));
  expect(listing.querySelector('[role="status"]')?.textContent).toBe('暂无匹配的扫描记录');
});

it('filters the header project switcher and closes it with Escape', async () => {
  seedProjects();
  await mount('/projects/first/testcases');
  const trigger = document.body.querySelector<HTMLButtonElement>('[data-ui~=project-switcher] button')!;
  await act(async () => trigger.click());
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  const search = document.body.querySelector<HTMLInputElement>('[aria-label="搜索项目"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'second');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(document.body.querySelectorAll('[data-ui~=project-list-item]')).toHaveLength(1);
  expect(document.body.querySelector('[data-ui~=project-list-item]')?.textContent).toContain('second app');
  await act(async () => search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(document.body.querySelector('[data-ui~=project-switcher-menu]')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  await act(async () => trigger.click());
  expect(document.body.querySelectorAll('[data-ui~=project-list-item]')).toHaveLength(2);
});

it('opens the project specified in a direct URL and keeps project navigation active', async () => {
  seedProjects();
  await mount('/projects/second/testcases');
  expect(window.location.pathname).toBe('/projects/second/testcases');
  expect(document.body.querySelector('[data-ui~=project-switcher] button strong')?.textContent).toBe('second app');
  expect(document.body.querySelector('header[data-ui~=app-header] [data-ui~=project-switcher]')).not.toBeNull();
  await act(async () => document.body.querySelector<HTMLButtonElement>('[data-ui~=project-switcher] button')!.click());
  expect(document.body.querySelector('[data-ui~=project-list-item][aria-current="page"]')?.getAttribute('href')).toBe('/projects/second/testcases');
  expect(document.body.querySelector('nav[aria-label="主导航"] a[href="/projects/second/testcases"]')?.getAttribute('aria-current')).toBe('page');
  expect(document.body.querySelector('[data-ui~=project-page-heading] h1')?.textContent).toBe('second app · 测试用例');
  expect(document.body.querySelector('[role=tablist]')).toBeNull();
  expect(fetch).toHaveBeenCalledWith('/api/projects/second/status', expect.anything());
  expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).startsWith('/api/projects/first/'))).toBe(false);
  expect(await click('[data-ui~=project-list] a[href="/projects/first/testcases"]', { ctrlKey: true })).toBe(false);
  expect(window.location.pathname).toBe('/projects/second/testcases');
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(React.createElement(App)));
  expect(window.location.pathname).toBe('/projects/second/testcases');
  expect(document.body.querySelector('[data-ui~=project-switcher] button strong')?.textContent).toBe('second app');
});

it('counts matching projects by status and keeps the directory search when changing views', async () => {
  seedProjects();
  projects[1] = { ...projects[1], archivedAt: 1, defaultBranch: 'release' };
  await mount('/projects');
  const filters = 'nav[aria-label="项目状态"]';
  const counts = () => Array.from(document.querySelectorAll(`${filters} a`), link => link.textContent);
  expect(counts()).toEqual(['活跃 1', '已归档 1']);
  expect(document.querySelectorAll('.project-row')).toHaveLength(1);
  expect(document.querySelector('.project-row')?.textContent).toContain('first app');
  await submitSearch('release');
  expect(counts()).toEqual(['活跃 0', '已归档 1']);
  expect(document.querySelector('main')?.textContent).toContain('没有匹配的项目');
  await click(`${filters} a[href*="archived=true"]`);
  expect(new URLSearchParams(window.location.search).get('q')).toBe('release');
  expect(document.querySelector(`${filters} [aria-current="page"]`)?.textContent).toBe('已归档 1');
  expect(document.querySelector('.project-row')?.textContent).toContain('second app');
  await submitSearch('nothing');
  await click('main [data-slot="empty"] a');
  expect(window.location.search).toBe('?archived=true');
  expect(document.querySelector('.project-row')?.textContent).toContain('second app');
});

it('links directly to project settings alongside the test case link for members', async () => {
  seedProjects();
  await mount('/projects');
  expect(document.querySelector('.project-row a[href="/projects/first/testcases"]')).not.toBeNull();
  await click('.project-row a[aria-label="first app 的项目设置"]');
  expect(window.location.pathname).toBe('/projects/first/settings');
  expect(document.querySelector('main')?.textContent).toContain('仓库与运行配置');
  expect(document.querySelector('main')?.textContent).not.toContain('编辑配置');
});

it('opens the directory and restores project selections through browser history', async () => {
  seedProjects();
  await mount('/queue');
  await openConfiguration();
  await click('.workspace-more-menu a[href="/projects"]');
  expect(window.location.pathname).toBe('/projects');
  await click('.project-listing a[href="/projects/first/testcases"]');
  expect(window.location.pathname).toBe('/projects/first/testcases');
  await act(async () => document.body.querySelector<HTMLButtonElement>('[data-ui~=project-switcher] button')!.click());
  await click('[data-ui~=project-list] a[href="/projects/second/testcases"]');
  expect(window.location.pathname).toBe('/projects/second/testcases');
  expect(document.body.querySelector('[data-ui~=project-switcher] button strong')?.textContent).toBe('second app');
  await act(async () => { window.history.back(); await new Promise(resolve => setTimeout(resolve, 20)); });
  expect(window.location.pathname).toBe('/projects/first/testcases');
  expect(document.body.querySelector('[data-ui~=project-switcher] button strong')?.textContent).toBe('first app');
  await act(async () => { window.history.forward(); await new Promise(resolve => setTimeout(resolve, 20)); });
  expect(window.location.pathname).toBe('/projects/second/testcases');
  expect(document.body.querySelector('[data-ui~=project-switcher] button strong')?.textContent).toBe('second app');
  await act(async () => { window.history.back(); await new Promise(resolve => setTimeout(resolve, 20)); });
  await act(async () => { window.history.back(); await new Promise(resolve => setTimeout(resolve, 20)); });
  expect(window.location.pathname).toBe('/projects');
});

it('shows a missing project without silently selecting another and allows recovery', async () => {
  seedProjects();
  await mount('/projects/missing/testcases');
  expect(window.location.pathname).toBe('/projects/missing/testcases');
  expect(document.body.textContent).toContain('项目不存在');
  expect(document.body.querySelector('[data-ui~=project-detail]')).toBeNull();
  await click('main a[href="/projects"]');
  await click('.project-listing a[href="/projects/second/testcases"]');
  expect(window.location.pathname).toBe('/projects/second/testcases');
  expect(document.body.querySelector('[data-ui~=project-switcher] button strong')?.textContent).toBe('second app');
});

it('consumes the creation flag on a selected project without losing its URL or draft', async () => {
  seedProjects();
  role = 'admin';
  await mount('/projects/second/testcases?createProject=true');
  expect(window.location.pathname).toBe('/projects/second/testcases');
  expect(window.location.search).toBe('');
  expect(document.body.querySelector('[role=dialog][data-state=open] h2')?.textContent).toBe('创建项目');
  expect(document.body.querySelector('[data-ui~=project-switcher] button strong')?.textContent).toBe('second app');
});

it('keeps the creation dialog on the project directory', async () => {
  seedProjects();
  role = 'admin';
  await mount('/projects?createProject=true');
  expect(window.location.pathname).toBe('/projects');
  expect(window.location.search).toBe('');
  expect(document.body.querySelector('[role=dialog][data-state=open] h2')?.textContent).toBe('创建项目');
  expect(document.body.querySelectorAll('.project-row')).toHaveLength(2);
});

const planSide = 'section[aria-label="副视图"]';

it('opens the editor directly for the only active project, even with an empty plan list', async () => {
  seedProjects();
  projects[1].archivedAt = 1;
  await mount('/test-plans');
  const create = document.querySelector<HTMLButtonElement>('main header button')!;
  expect(create?.textContent).toBe('新建测试计划');
  await act(async () => create.click());
  expect(document.querySelector(`${planSide} form`)?.textContent).toContain('first app');
});

it('links to the project directory when there is no project for a new plan', async () => {
  await mount('/test-plans');
  const create = document.querySelector<HTMLButtonElement>('main header button')!;
  expect(create?.textContent).toBe('新建测试计划');
  await act(async () => create.click());
  expect(document.querySelector(`${planSide} a[href="/projects"]`)).not.toBeNull();
  expect(document.querySelector(`${planSide} form`)).toBeNull();
});

it.each([
  { label: 'create from all projects', path: '/test-plans', title: '新建测试计划', triggerLabel: '新建测试计划', method: 'POST' },
  { label: 'create', path: '/projects/first/plans', title: '新建测试计划', triggerLabel: '新建测试计划', method: 'POST' },
  { label: 'edit from the list', path: '/projects/first/plans', title: '编辑测试计划', triggerLabel: '添加用例', method: 'PUT' },
  { label: 'edit from full details', path: '/projects/first/plans/sprint', title: '编辑测试计划', triggerLabel: '添加用例', method: 'PUT' },
])('opens the right panel to $label and saves on the current page', async ({ path, title, triggerLabel, method }) => {
  seedProjects();
  if (method === 'PUT') {
    planRevision = { id: 'sprint', projectId: 'first', name: 'Sprint', kind: 'sprint', revision: 1, createdAt: 1, author: 'Alice',
      configurations: [{ id: 'ios', name: 'iOS', platform: 'ios', environment: 'staging' }], sources: [], cases: [], regressionSets: [], checks: [] };
  }
  await mount(path);
  expect(document.querySelector('[data-ui="topbar"] button[aria-label="提交测试"]')).toBeNull();
  const planList = document.querySelector('[aria-label="测试计划列表"]');
  const preview = method === 'PUT' && path.endsWith('/plans');
  if (preview) {
    await click('main button[aria-label="预览 Sprint"]');
    expect(document.querySelector(`${planSide} h1`)?.textContent).toBe('Sprint');
    expect(planList?.querySelector('a')?.getAttribute('aria-current')).toBe('true');
    expect(document.querySelector(`${planSide} [aria-label="打开完整详情"]`)?.getAttribute('href')).toBe('/projects/first/plans/sprint');
  }
  const openEditor = async () => {
    const trigger = [...document.querySelectorAll<HTMLButtonElement>('main button')].find(button => button.textContent === triggerLabel)!;
    expect(trigger).toBeDefined();
    await act(async () => trigger.click());
    if (path === '/test-plans') {
      const picker = document.querySelector<HTMLSelectElement>(`${planSide} select[aria-label="所属项目"]`)!;
      expect(picker.value).toBe('');
      expect([...picker.options].map(option => option.value)).toEqual(['', 'first', 'second']);
      await act(async () => {
        picker.value = 'first';
        picker.dispatchEvent(new Event('change', { bubbles: true }));
      });
      expect(document.querySelector(`${planSide} form`)?.textContent).toContain('first app');
    }
  };
  await openEditor();
  expect(document.querySelector(`${planSide} header h2`)?.textContent).toBe(title);
  expect(document.querySelector('main [role="separator"][aria-label="调整左右栏宽度"]')).not.toBeNull();
  expect(window.location.pathname).toBe(path);
  if (preview) expect(document.querySelector('[aria-label="测试计划列表"]')).toBe(planList);

  await act(async () => document.querySelector<HTMLButtonElement>(`${planSide} button[aria-label="关闭副视图"]`)!.click());
  expect(document.querySelector(`${planSide} form`)).toBeNull();
  await openEditor();

  const form = document.querySelector<HTMLFormElement>(`${planSide} form`)!;
  const inputs = [...form.querySelectorAll<HTMLInputElement>('input')];
  const name = inputs.find(input => input.labels?.[0]?.textContent === '计划名称')!;
  const environment = inputs.find(input => input.labels?.[0]?.textContent === '环境')!;
  expect(name.value).toBe(method === 'PUT' ? 'Sprint' : '');
  await act(async () => {
    for (const [input, value] of [[name, 'Release'], [environment, 'staging']] as const) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  planSaveError = '保存失败，请重试';
  await act(async () => submit.click());
  expect(form.querySelector('[role="alert"]')?.textContent).toBe(planSaveError);
  expect(name.value).toBe('Release');

  planSaveError = '';
  await act(async () => submit.click());
  expect(document.querySelector(`${planSide} form`)).toBeNull();
  expect(window.location.pathname).toBe(path);
  expect(document.querySelector('main')?.textContent).toContain('Release');
  if (preview) {
    expect(document.querySelector(`${planSide} h1`)?.textContent).toBe('Release');
    await act(async () => document.querySelector<HTMLButtonElement>(`${planSide} button[aria-label="关闭副视图"]`)!.click());
    expect(document.querySelector(planSide)).toBeNull();
    expect(document.querySelector('[aria-label="调整左右栏宽度"]')).toBeNull();
  }
  const saved = vi.mocked(fetch).mock.calls.filter(([url, options]) => String(url).startsWith('/api/projects/first/test-plans') && options?.method === method);
  expect(saved).toHaveLength(2);
  expect(JSON.parse(String(saved[1][1]?.body))).toMatchObject({ name: 'Release', configurations: [{ environment: 'staging' }] });
});

const planCaseId = 'a'.repeat(64);
const planBranch = 'feature/checkout';
const planCyclesPath = '/api/projects/first/test-plans/sprint/cycles';

function seedPlanRun() {
  seedProjects();
  const configurations: PlanRevision['configurations'] = [
    { id: 'ios', name: 'iOS', platform: 'ios', environment: 'staging' },
    { id: 'android', name: 'Android', platform: 'android', environment: 'staging' },
    { id: 'dev', name: 'iOS Dev', platform: 'ios', environment: 'dev' },
  ];
  planRevision = { id: 'sprint', projectId: 'first', author: 'Alice', name: 'Sprint', kind: 'sprint', revision: 1, createdAt: 1,
    branch: planBranch, configurations, sources: [], cases: [], regressionSets: [], checks: configurations.slice(0, 2).map(config => ({
      id: config.id, configurationId: config.id, title: 'Checkout', caseKey: 'checkout', version: '1', required: true,
      method: 'automated', binding: { caseId: planCaseId }, sources: [{ kind: 'additional', id: 'checkout', title: 'Checkout' }], criteria: [],
    })),
  };
  const base: TestCatalog = { catalogId: 'shared', projectId: 'first', branch: planBranch, commit: 'a'.repeat(40), configRevision: projects[0].configRevision,
    createdAt: 3, status: 'ready', suites: [{ id: 'checkout', pattern: '*.test.ts', files: ['checkout.test.ts'],
      cases: [{ caseId: planCaseId, file: 'checkout.test.ts', titlePath: ['Checkout'], duplicateIndex: 0 }],
    }], scenarios: [], scannerVersion: 'test', fliwrightVersion: 'test' };
  catalogs = [
    { ...base, catalogId: 'other-branch', branch: 'main', createdAt: 5 },
    { ...base, catalogId: 'stale', configRevision: 0, createdAt: 4 },
    base,
    { ...base, catalogId: 'previous', commit: 'b'.repeat(40), createdAt: 2 },
  ];
  return planRevision;
}

function cycleSubmission() {
  const request = vi.mocked(fetch).mock.calls.find(([path, options]) => path === planCyclesPath && options?.method === 'POST');
  return request ? JSON.parse(String(request[1]?.body)) : undefined;
}

async function clickPlanAction(text: string) {
  const button = [...document.querySelectorAll<HTMLButtonElement>('main button')].find(item => item.textContent === text)!;
  await act(async () => button.click());
}

it('starts automation with the latest scanned version of the plan branch and no typed values', async () => {
  seedPlanRun();
  await mount('/projects/first/plans/sprint');
  await clickPlanAction('运行测试');
  expect(document.querySelector('main form details[open]')).toBeNull();
  expect(document.querySelector('main form')?.textContent).toContain('将提交 3 项自动化测试');
  expect([...document.querySelectorAll('main form [aria-label="候选版本"] code')].map(code => code.textContent)).toEqual(['aaaaaaaaaaaa', 'aaaaaaaaaaaa', 'aaaaaaaaaaaa']);
  expect(document.querySelectorAll('main form input[required]')).toHaveLength(0);
  await clickPlanAction('启动测试');
  expect(cycleSubmission()).toEqual({ name: expect.stringMatching(/^测试轮次 · /), revision: 1, execute: true, candidates: [
    { configurationId: 'ios', catalogId: 'shared', build: 'ios-aaaaaaaaaaaa' },
    { configurationId: 'android', catalogId: 'shared', build: 'android-aaaaaaaaaaaa' },
    { configurationId: 'dev', catalogId: 'shared', build: 'ios-aaaaaaaaaaaa' },
  ] });
  expect([...document.querySelectorAll(`${breadcrumb} a`)].map(link => link.getAttribute('href'))).toEqual([
    '/projects/first/plans', '/projects/first/plans/sprint',
  ]);
  expect(document.querySelector(`${breadcrumb} [aria-current="page"]`)?.textContent).toBe('new-cycle');
});

it('lets the operator scan the plan branch when no scanned candidate is available', async () => {
  seedPlanRun();
  role = 'operator';
  const scanned = catalogs.find(catalog => catalog.catalogId === 'shared')!;
  catalogs = [];
  await mount('/projects/first/plans/sprint');
  await clickPlanAction('运行测试');
  expect(document.querySelector<HTMLButtonElement>('main form button[type="submit"]')?.disabled).toBe(true);
  planScan = { scanId: scanned.catalogId, projectId: 'first', branch: planBranch, commit: scanned.commit,
    configRevision: scanned.configRevision, status: 'ready', createdAt: 1, updatedAt: 2 };
  catalogs = [scanned];
  await clickPlanAction('扫描此分支');
  const request = vi.mocked(fetch).mock.calls.find(([path, options]) => path === '/api/projects/first/scans' && options?.method === 'POST');
  expect(JSON.parse(String(request?.[1]?.body))).toEqual({ branch: planBranch });
  expect(cycleSubmission()).toBeUndefined();
  expect(document.querySelector<HTMLButtonElement>('main form button[type="submit"]')?.disabled).toBe(false);
  expect(document.querySelector('main form')?.textContent).toContain('将提交 3 项自动化测试');
});

it.each(['用例范围', '运行测试'])('refreshes an existing branch catalog from %s', async view => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const plan = seedPlanRun();
  plan.cases = [{ caseKey: 'checkout', title: 'Checkout', version: '1', required: true,
    method: 'automated', binding: { caseId: planCaseId }, criteria: [] }];
  role = 'operator';
  const previous = catalogs.find(catalog => catalog.catalogId === 'shared')!;
  const scanned: TestCatalog = { ...previous, catalogId: 'refreshed', commit: 'c'.repeat(40), createdAt: 6,
    suites: [{ ...previous.suites[0], cases: [{ ...previous.suites[0].cases[0],
      caseId: 'd'.repeat(64), titlePath: ['New checkout'] }] }] };
  await mount('/projects/first/plans/sprint');
  await clickPlanAction(view === '用例范围' ? '编辑计划' : '运行测试');
  planScan = { scanId: scanned.catalogId, projectId: 'first', branch: planBranch, commit: scanned.commit,
    configRevision: scanned.configRevision, status: 'queued', createdAt: 5, updatedAt: 5 };
  await clickPlanAction('同步此分支');
  const request = vi.mocked(fetch).mock.calls.find(([path, options]) => path === '/api/projects/first/scans' && options?.method === 'POST');
  expect(JSON.parse(String(request?.[1]?.body))).toEqual({ branch: planBranch });
  const form = document.querySelector('main form')!;
  expect(form.textContent).toContain('扫描已排队');
  if (view === '运行测试') {
    expect(form.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
  }
  planScan = { ...planScan, status: 'ready', updatedAt: 6 };
  catalogs = [scanned, ...catalogs];
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(cycleSubmission()).toBeUndefined();
  expect(form.textContent).toContain('cccccccccc');
  if (view === '用例范围') {
    expect(form.textContent).toContain('New checkout');
    expect(form.textContent).toContain('Checkout');
    expect(form.textContent).toContain('当前目录中找不到绑定');
  } else {
    expect(form.textContent).toContain('将提交 3 项自动化测试');
    expect(form.textContent).toContain('另有 2 项缺少可执行的绑定');
    expect(form.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(false);
  }
});

it('uses the same selected commit for all configurations of a full cycle', async () => {
  seedPlanRun();
  catalogs = catalogs.map(catalog => catalog.catalogId === 'shared' ? { ...catalog, suites: [] } : catalog);
  await mount('/projects/first/plans/sprint');
  await clickPlanAction('运行测试');
  const submit = document.querySelector<HTMLButtonElement>('main form button[type="submit"]')!;
  expect(submit.disabled).toBe(true);
  const commit = [...document.querySelectorAll<HTMLSelectElement>('main form select')].find(select => select.labels?.[0]?.textContent?.startsWith('选择提交'))!;
  expect([...commit.options].map(option => option.value)).toEqual(['shared', 'previous']);
  await act(async () => {
    commit.value = 'previous';
    commit.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(submit.disabled).toBe(false);
  await clickPlanAction('启动测试');
  expect(cycleSubmission().candidates).toEqual([
    { configurationId: 'ios', catalogId: 'previous', build: 'ios-bbbbbbbbbbbb' },
    { configurationId: 'android', catalogId: 'previous', build: 'android-bbbbbbbbbbbb' },
    { configurationId: 'dev', catalogId: 'previous', build: 'ios-bbbbbbbbbbbb' },
  ]);
});

it('asks only for the actual manual build and commit for a manual verification', async () => {
  const plan = seedPlanRun();
  plan.checks = [{ ...plan.checks[0], method: 'manual', binding: undefined }];
  plan.branch = undefined;
  await mount('/projects/first/plans/sprint');
  await clickPlanAction('开启人工验证');
  const [sha, build] = document.querySelectorAll<HTMLInputElement>('main form input[required]');
  await act(async () => {
    for (const [input, value] of [[sha, 'B'.repeat(40)], [build, 'TestFlight 42']] as const) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  await clickPlanAction('创建轮次');
  expect(cycleSubmission()).toMatchObject({ execute: false, candidates: [{ configurationId: 'ios', commit: 'b'.repeat(40), build: 'TestFlight 42' }] });
});

it('guides an empty plan to add cases without opening a cycle form', async () => {
  const plan = seedPlanRun();
  plan.checks = [];
  plan.branch = undefined;
  await mount('/projects/first/plans/sprint');
  expect(document.querySelector('main')?.textContent).toContain('计划还没有验证项');
  expect(document.querySelector('main')?.textContent).not.toContain('运行测试');
  await clickPlanAction('添加用例');
  expect(document.querySelector(`${planSide} form`)?.textContent).toContain('用例范围');
  expect(cycleSubmission()).toBeUndefined();
});

it('opens the bound branch cases from plan details and starts a full cycle without authored checks', async () => {
  seedPlanRun().checks = [];
  role = 'operator';
  await mount('/projects/first/plans/sprint');
  expect([...document.querySelectorAll('main button')].some(button => button.textContent === '保存为回归集')).toBe(false);
  await clickPlanAction('测试用例');
  const directory = document.querySelector('[aria-label="分支测试用例"]')!.parentElement!;
  expect(directory.textContent).toContain(planBranch);
  expect(directory.textContent).toContain('aaaaaaaaaaaa');
  expect(directory.textContent).toContain('Checkout');
  const refreshed = { ...catalogs.find(catalog => catalog.catalogId === 'shared')!, catalogId: 'refreshed', commit: 'c'.repeat(40), createdAt: 6 };
  planScan = { scanId: refreshed.catalogId, projectId: 'first', branch: planBranch, commit: refreshed.commit,
    configRevision: refreshed.configRevision, status: 'ready', createdAt: 5, updatedAt: 6 };
  catalogs = [refreshed, ...catalogs];
  await clickPlanAction('同步此分支');
  expect(directory.textContent).toContain('cccccccccccc');
  await clickPlanAction('运行测试');
  expect(document.querySelector('main form')?.textContent).toContain('将提交 3 项自动化测试');
  await clickPlanAction('启动测试');
  expect(cycleSubmission()?.candidates.map((candidate: { catalogId: string }) => candidate.catalogId)).toEqual(['refreshed', 'refreshed', 'refreshed']);
});

it('offers the authored cases and regression sets as an optional cycle scope', async () => {
  seedPlanRun();
  await mount('/projects/first/plans/sprint');
  await clickPlanAction('运行测试');
  const scope = [...document.querySelectorAll<HTMLSelectElement>('main form select')]
    .find(select => select.labels?.[0]?.textContent?.startsWith('运行范围'))!;
  expect(scope.value).toBe('catalog');
  await act(async () => {
    scope.value = 'plan';
    scope.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(document.querySelector('main form')?.textContent).toContain('将提交 2 项自动化测试');
  await clickPlanAction('启动测试');
  expect(cycleSubmission()).toMatchObject({ scope: 'plan', candidates: [{ configurationId: 'ios' }, { configurationId: 'android' }] });
});


it('continues browsing execution evidence when switching projects', async () => {
  seedProjects();
  reports = [{ id: 'one', projectId: 'first', title: 'First evidence' }, { id: 'two', projectId: 'second', title: 'Second evidence' }];
  await mount('/projects/second/plan-reports');
  await click('nav[aria-label="报告类型"] a[href="/projects/second/run-reports"]');
  expect(document.querySelector('nav[aria-label="报告类型"] [aria-current="page"]')?.textContent).toBe('任务执行证据');
  expect([...document.querySelectorAll('main th')].map(cell => cell.textContent)).toEqual(['报告名称', '提交', '发布时间', '查看报告']);
  expect([...document.querySelectorAll('tbody a')].map(link => link.textContent)).toEqual(['Second evidence']);
  await openProjectMenu();
  await click('[data-ui="project-list-item"][href="/projects/first/run-reports"]');
  expect([...document.querySelectorAll('tbody a')].map(link => link.textContent)).toEqual(['First evidence']);
});

it('opens the report filters, applies them to the current project and resets pagination', async () => {
  seedProjects();
  await mount('/projects/second/plan-reports?offset=25&planId=release');
  const formSelector = 'main form[aria-label="筛选计划报告"]';
  const filter = document.querySelector<HTMLButtonElement>('main button[aria-expanded="false"]')!;
  expect(document.querySelector(formSelector)).toBeNull();
  expect(filter.textContent).toBe('筛选（1）');

  await act(async () => filter.click());
  const form = document.querySelector<HTMLFormElement>(formSelector)!;
  expect(form.id).toBe(filter.getAttribute('aria-controls'));
  expect(form.querySelector<HTMLSelectElement>('[name="planId"]')?.value).toBe('release');
  form.querySelector<HTMLSelectElement>('[name="conclusion"]')!.value = 'failed';
  form.querySelector<HTMLInputElement>('[name="since"]')!.value = '2026-12-01';
  await act(async () => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(window.location.pathname + window.location.search).toBe('/projects/second/plan-reports?planId=release&conclusion=failed&since=2026-12-01');
  expect(fetch).toHaveBeenCalledWith(`/api/plan-reports?offset=0&projectId=second&planId=release&conclusion=failed&since=${new Date('2026-12-01T00:00:00').getTime()}`, expect.anything());
  expect(filter.textContent).toBe('筛选（3）');
  expect(document.querySelector(formSelector)).toBeNull();
  expect(document.querySelector('main [role="status"]')?.textContent).toBe('没有匹配的计划报告');

  await act(async () => filter.click());
  await click(`${formSelector} a`);
  expect(window.location.pathname + window.location.search).toBe('/projects/second/plan-reports');
  expect(filter.textContent).toBe('筛选');
});

it('links a plan execution to the exact cycle and preserves the task in its search state', async () => {
  seedProjects();
  requestOverrides['plan-run'] = {
    input: { projectId: 'second', commit: 'a'.repeat(40), suite: 'smoke' },
    planExecution: { cycleId: 'rc2', platform: 'ios' }, trigger: 'ci',
    planOrigin: { planId: 'release', planName: 'Release', cycleId: 'rc2', cycleName: 'Candidate 2', checks: [{ id: 'case-1', title: 'Checkout', configuration: 'QA iOS' }] },
  };
  await mount('/requests/plan-run');
  expect(document.querySelector('.project-picker strong')?.textContent).toBe('second app');
  expect(document.querySelector('[data-ui="sum"]')?.textContent).toContain('测试计划 · GitLab CI · Release / Candidate 2 · QA iOS');
  expect(document.querySelector('[data-ui="sum-acts"] a')?.getAttribute('href')).toBe('/projects/second/plans/release/cycles/rc2?requestId=plan-run');
});


it('keeps the board controls below the lanes and opens detailed filters in run history', async () => {
  seedProjects();
  await mount('/projects/second/kanban?branch=main');
  expect(document.querySelector('main form')).toBeNull();
  expect(document.querySelector('.queue-scene')?.firstElementChild?.nextElementSibling?.className).toBe('queue-lanes');
  const footer = 'footer[aria-label="看板状态"]';
  expect(document.querySelector(`${footer} a[href="/projects/second/kanban"]`)?.textContent).toBe('清除详细筛选');
  await click(`${footer} a[href^="/projects/second/runs"]`);
  expect(window.location.search).toBe('?branch=main');
  expect(document.querySelector('main form')).toBeNull();
  const filter = document.querySelector<HTMLButtonElement>('main button[aria-expanded="false"]')!;
  expect(filter.textContent).toContain('筛选（1）');
  await act(async () => filter.click());
  expect(document.querySelector<HTMLInputElement>('main input[name="branch"]')?.value).toBe('main');
});

it('shows a year of daily activity and lets users inspect a day and drill into project status', async () => {
  seedProjects();
  const failed = boardRequest('failed', 'completed', 'failed');
  failed.input.projectId = 'second';
  boardItems = [failed];
  await mount('/projects/second/overview');
  expect(fetch).toHaveBeenCalledWith('/api/overview/run-activity?projectId=second', expect.anything());
  const activity = document.querySelector('section[aria-label="近一年任务提交"]')!;
  const days = activity.querySelectorAll<HTMLButtonElement>('button[data-date]');
  expect(days).toHaveLength(365);
  expect(days[0].dataset.date).toBe('2025-12-16');
  expect(days[0].style.gridRow).toBe('4');
  expect(days[364].dataset.level).toBe('2');
  expect(activity.textContent).toContain('2026-12-15 · 3 项 · 通过 2 · 失败 1');
  await act(async () => days[363].click());
  expect(days[363].dataset.level).toBe('0');
  expect(days[363].getAttribute('aria-pressed')).toBe('true');
  expect(activity.textContent).toContain('2026-12-14 · 0 项');
  await act(async () => days[363].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
  expect(document.activeElement).toBe(days[356]);
  expect(activity.textContent).toContain('2026-12-07 · 0 项');
  await click('a[aria-label="查看失败任务，1 项"]');
  expect(window.location.pathname + window.location.search).toBe('/projects/second/runs?lane=failed');
});

it('tracks completed checks separately from passes and keeps the failure filter while managing cases', async () => {
  const plan = seedPlanRun();
  activeCycle = { plan, cycle: { id: 'rc3', name: 'RC3', revision: 1, candidates: [] }, coverage: [], conclusion: 'failed',
    counts: { total: 2, running: 1, failed: 1, passed: 0, pending: 0, blocked: 0, skipped: 0, interrupted: 0 },
    items: plan.checks.map((check, index) => ({ check, history: [], result: index ? { status: 'running', requestState: 'queued' } : { status: 'failed', note: 'Timeout' } })) };
  await mount('/projects/first/plans/sprint');
  const progress = document.querySelector('progress[aria-label="轮次进度"]') as HTMLProgressElement;
  expect(progress?.value).toBe(1);
  expect(progress.max).toBe(2);
  expect(document.querySelector('main')?.textContent).toContain('排队中');
  await click('button[aria-label="失败 1"]');
  await clickPlanAction('测试用例');
  expect(document.querySelector('[aria-label="计划用例列表"]')?.textContent).toContain('Checkout');
  await clickPlanAction('测试执行');
  expect(document.querySelectorAll('[aria-label="轮次验证项"] tbody tr')).toHaveLength(1);
  await click('[aria-label="轮次验证项"] .plan-title');
  expect(document.querySelector(`${planSide}`)?.textContent).toContain('Timeout');
  await clickPlanAction('重跑失败项 1');
  const rows = document.querySelectorAll('[aria-label="轮次验证项"] tbody tr');
  expect(rows).toHaveLength(1);
  expect(rows[0].textContent).toContain('排队中');
  expect(rows[0].textContent).toContain('iOS');
});

it('saves the chosen scope and bulk changes without overwriting plan configuration', async () => {
  const plan = seedPlanRun();
  plan.cases = [{ caseKey: 'checkout', title: 'Checkout', version: '1', required: true, method: 'automated', binding: { caseId: planCaseId }, criteria: [] }];
  await mount('/projects/first/plans/sprint');
  const scope = document.querySelector<HTMLSelectElement>('select[aria-label="默认运行范围"]');
  expect(scope?.value).toBe('catalog');
  await act(async () => { scope!.value = 'plan'; scope!.dispatchEvent(new Event('change', { bubbles: true })); });
  await click('input[aria-label="选择 Checkout"]');
  await clickPlanAction('设为选测');
  await clickPlanAction('保存更改');
  expect(planRevision).toMatchObject({ revision: 2, scope: 'plan', configurations: plan.configurations, cases: [{ required: false }] });
});

it('integrates cross-project scan activity into one workspace status bar and follows a scan', async () => {
  seedProjects();
  const scan = { projectId: 'first', configRevision: 1, commit: 'a'.repeat(40), createdAt: 1, updatedAt: 2 };
  scans = [
    { ...scan, scanId: 'working', status: 'running', branch: 'release', workerId: 'mac' },
    { ...scan, scanId: 'queued', status: 'queued', branch: 'main', queue: { reason: 'project_busy', workerIds: ['mac'] } },
    { ...scan, scanId: 'old', status: 'failed', branch: 'old' },
  ];
  await mount('/projects/second/kanban');
  const bar = '[data-ui="cloud-shell"] > footer[data-ui="workspace-status"]';
  expect(document.querySelectorAll('footer')).toHaveLength(1);
  expect(document.querySelector(bar)?.textContent).toContain('自动刷新');
  expect(document.querySelector(bar)?.textContent).toContain('运行记录');
  expect(document.querySelector(bar)?.textContent).toContain('仓库扫描 2');
  await click(bar + ' [data-ui="scan-activity"]');
  const panel = '[data-ui="scan-activity-panel"]';
  expect(document.querySelector(panel)?.textContent).toContain('first app');
  expect(document.querySelector(panel)?.textContent).toContain('此项目已有扫描在运行');
  expect(document.querySelector(panel)?.textContent).not.toContain('old');
  await click(panel + ' a[href="/projects/first/scans"]');
  expect(window.location.pathname).toBe('/projects/first/scans');
  expect(document.querySelector(bar)?.textContent).not.toContain('自动刷新');
  expect(document.querySelector(bar)?.textContent).toContain('仓库扫描 2');
});

it('asks for the version and explicit release sign-off on a Pages-bound project', async () => {
  const plan = seedPlanRun();
  activeCycle = { plan, cycle: { id: 'rc3', name: 'RC3', revision: 1, candidates: [] }, coverage: [], conclusion: 'passed',
    release: { fingerprint: 'abc', canPublish: true, pages: 'https://reports.gitlab.io' },
    counts: { total: 2, running: 0, failed: 0, passed: 2, pending: 0, blocked: 0, skipped: 0, interrupted: 0 },
    items: plan.checks.map(check => ({ check, history: [], result: { status: 'passed' } })) };
  await mount('/projects/first/plans/sprint');
  await clickPlanAction('发版报告');
  expect(document.querySelector('input[aria-label="发版版本"]')).toBeTruthy();
  expect(document.querySelector('input[aria-label="确认满足发版要求"]')).toBeTruthy();
  expect(document.querySelector<HTMLButtonElement>('button[aria-label="创建并发布发版报告"]')?.disabled).toBe(true);
});
