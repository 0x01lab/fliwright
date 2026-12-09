// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { projectSchema } from '@fliwright/cloud-protocol';
import { createCloudRouter } from '../src/web/app.js';
import { CloudProviders } from '../src/web/query.js';

let root: Root;
let container: HTMLDivElement;
const reply = (data: unknown) => new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });

type Tool = { name: string; inputSchema: object; execute: (input: object, context?: { signal: AbortSignal }) => Promise<unknown> };
const registerTool = vi.fn<(tool: Tool, options: { signal: AbortSignal }) => void>();

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.defineProperty(document, 'modelContext', { configurable: true, value: { registerTool } });
  registerTool.mockClear();
  vi.stubGlobal('EventSource', class extends EventTarget { close() {} });
  vi.stubGlobal('fetch', vi.fn(async (path: string) => reply(path === '/api/me' ? { kind: 'browser', name: 'qa', role: 'member' } : [])));
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  Reflect.deleteProperty(document, 'modelContext');
  vi.unstubAllGlobals();
});

async function show(path: string) {
  const history = createMemoryHistory({ initialEntries: [path] });
  const router = createCloudRouter(history);
  await act(async () => root.render(React.createElement(CloudProviders, null, React.createElement(RouterProvider, { router }))));
  return router;
}

it('exposes eleven input schemas only in the team workspace and unregisters them on navigation to a share', async () => {
  const router = await show('/projects');
  await vi.waitFor(() => expect(registerTool).toHaveBeenCalledTimes(11));
  const [currentPage] = registerTool.mock.calls.find(([tool]) => tool.name === 'cloud_get_page_context')!;
  expect(JSON.parse(String(await currentPage.execute({})))).toMatchObject({ pageType: 'project_directory', contextStatus: 'no_case_selected', path: '/projects' });
  const [find, { signal: registration }] = registerTool.mock.calls.find(([tool]) => tool.name === 'cloud_find_projects')!;
  expect(find.inputSchema).toMatchObject({ type: 'object', additionalProperties: false });
  const { signal } = new AbortController();
  expect(await find.execute({ query: 'app' }, { signal })).toBe('[]');
  expect(fetch).toHaveBeenCalledWith('/api/webmcp/tools/cloud_find_projects', expect.objectContaining({ signal }));
  vi.mocked(fetch).mockResolvedValueOnce({ type: 'opaqueredirect' } as Response);
  expect(JSON.parse(String(await find.execute({})))).toMatchObject({ code: 'AUTH_REQUIRED' });
  await act(async () => { void router.navigate({ to: '/share' }); });
  expect(registration.aborted).toBe(true);
  expect(registerTool).toHaveBeenCalledTimes(11);
});

it('waits for a click on the Cloud confirmation page before submitting the draft', async () => {
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    if (input === '/api/me') return reply({ kind: 'browser', name: 'qa', role: 'member' });
    if (input !== '/api/webmcp/drafts/draft') return reply([]);
    if (init?.method === 'POST') return reply({ requestId: 'run', url: '/requests/run' });
    return reply({ kind: 'test-run', expiresAt: Date.now() + 60_000, projectId: 'app', projectName: 'App',
      suite: 'smoke', commit: 'a'.repeat(40), caseTitle: 'Discount test' });
  });
  await show('/webmcp/confirm/draft');
  expect(container.textContent).toContain('Discount test');
  const post = () => vi.mocked(fetch).mock.calls.filter(([path, init]) => path === '/api/webmcp/drafts/draft' && init?.method === 'POST');
  expect(post()).toHaveLength(0);
  const button = Array.from(container.querySelectorAll('button')).find(item => item.textContent === '确认提交')!;
  await act(async () => button.click());
  expect(post()).toHaveLength(1);
  expect(container.querySelector('a[href="/requests/run"]')?.textContent).toContain('查看');
});


it('reports the selected replay attempt and updates context as the user navigates', async () => {
  vi.mocked(fetch).mockImplementation(async input => {
    if (input === '/api/me') return reply({ kind: 'browser', name: 'qa', role: 'member' });
    if (input === '/api/run-reports/report') return reply({
      id: 'report', requestId: 'request', executionAttemptId: 'execution', expiresAt: 1893456000000,
      manifest: { runId: 'run-from-header', status: 'failed', evidenceStatus: 'partial', tests: [] }, files: [], issues: [],
      tests: ['first', 'second'].map((testId, index) => ({ testId, attemptId: 'attempt-0',
        result: { testName: testId, status: index ? 'failed' : 'passed' }, timeline: {},
      })),
    });
    if (input === '/api/requests/request') return reply({ input: { projectId: 'actual-project' }, state: 'completed', verdict: 'failed', attempts: [], reports: [] });
    if (input === '/api/requests/request/attempts/execution/worker-timeline') return new Response(null, { status: 404 });
    return reply([]);
  });
  const router = await show('/reports/report?testId=second&attemptId=attempt-0&projectId=wrong-project');
  const current = async () => {
    const [tool] = registerTool.mock.calls.find(([entry]) => entry.name === 'cloud_get_page_context')!;
    return JSON.parse(String(await tool.execute({})));
  };
  await vi.waitFor(async () => expect(await current()).toMatchObject({ pageType: 'test_replay', contextStatus: 'ready', runId: 'run-from-header',
    nextTool: { name: 'cloud_get_failure_evidence', arguments: { projectId: 'actual-project', requestId: 'request', executionAttemptId: 'execution', testId: 'second', testAttemptId: 'attempt-0' } },
  }));
  await act(async () => { void router.navigate({ to: '/reports/$id', params: { id: 'report' }, search: { testId: 'first', attemptId: 'attempt-0' } }); });
  expect(await current()).toMatchObject({ test: { testId: 'first', attemptOutcome: 'passed' } });
  await act(async () => { void router.navigate({ to: '/reports/$id', params: { id: 'report' }, search: { testId: 'missing', attemptId: 'attempt-0' } }); });
  expect(await current()).toMatchObject({ pageType: 'test_replay', contextStatus: 'unavailable' });
  expect(await current()).not.toHaveProperty('nextTool');
  await act(async () => { void router.navigate({ to: '/projects' }); });
  expect(await current()).toMatchObject({ pageType: 'project_directory', contextStatus: 'no_case_selected' });
  expect(await current()).not.toHaveProperty('requestId');
});

it('distinguishes the case list from a selected case with or without a run', async () => {
  const commit = 'a'.repeat(40);
  const project = projectSchema.parse({ id: 'app', name: 'App', repository: 'https://git.example.com/app.git', suites: { smoke: '*.test.ts' } });
  const catalog = { catalogId: 'scan', commit, configRevision: 1, status: 'ready', createdAt: 1, scenarios: [],
    suites: [{ id: 'smoke', cases: ['First case', 'Second case'].map((title, index) => ({ caseId: `case-${index}`, file: 'app.test.ts', titlePath: [title], duplicateIndex: 0 })) }],
  };
  vi.mocked(fetch).mockImplementation(async input => {
    if (String(input).startsWith('/api/requests?')) return reply({ items: [] });
    switch (input) {
      case '/api/me': return reply({ kind: 'browser', name: 'qa', role: 'member' });
      case '/api/projects': return reply([project]);
      case '/api/projects/app/status': return reply({ ready: true });
      case '/api/projects/app/catalogs': return reply([catalog]);
      case '/api/projects/app/catalogs/scan/case-runs': return reply({ catalogId: 'scan', items: [
        { id: 'failed-request', caseId: 'case-0', suite: 'smoke', status: 'failed', createdAt: 2 },
      ] });
      default: return reply([]);
    }
  });
  await show('/projects/app/testcases');
  await vi.waitFor(() => expect(registerTool).toHaveBeenCalledTimes(11));
  const [tool] = registerTool.mock.calls.find(([entry]) => entry.name === 'cloud_get_page_context')!;
  const current = async () => JSON.parse(String(await tool.execute({})));
  expect(await current()).toMatchObject({ pageType: 'test_case_list', contextStatus: 'no_case_selected', projectId: 'app' });
  await act(async () => container.querySelectorAll<HTMLButtonElement>('.case-ticket')[0].click());
  expect(await current()).toMatchObject({ pageType: 'test_case_detail', contextStatus: 'ready', caseId: 'case-0', runStatus: 'failed',
    nextTool: { name: 'cloud_get_failure_evidence', arguments: { projectId: 'app', requestId: 'failed-request' } },
  });
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="关闭用例详情"]')!.click());
  expect(await current()).toMatchObject({ pageType: 'test_case_list', contextStatus: 'no_case_selected' });
  await act(async () => container.querySelectorAll<HTMLButtonElement>('.case-ticket')[1].click());
  expect(await current()).toMatchObject({ pageType: 'test_case_detail', contextStatus: 'no_run', caseId: 'case-1' });
  expect(await current()).not.toHaveProperty('nextTool');
});
