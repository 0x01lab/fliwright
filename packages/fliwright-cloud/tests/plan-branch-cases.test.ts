// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TestPlanEditor } from '../src/web/TestPlanEditor.js';
import { CloudProviders } from '../src/web/query.js';
import type { PlanRevision } from '../src/PlanScope.js';
import type { TestPlanDefinition } from '../src/test-plan-contracts.js';

function catalog(branch: string, time: number, titles: string[]) {
  return { branch, createdAt: time, catalogId: `scan-${time}`, commit: 'a'.repeat(40), configRevision: 1, status: 'ready',
    suites: [{ id: 'smoke', cases: titles.map(title => ({ caseId: title[0].repeat(64), titlePath: [title], file: 'example.test.ts', duplicateIndex: 0 })) }] };
}
let catalogs: ReturnType<typeof catalog>[], role: string, scanStatus: string;
let saved: TestPlanDefinition | undefined, root: Root, container: HTMLElement;
const existing = { caseKey: 'custom', title: 'Existing check', version: '2', required: false, method: 'either' as const, criteria: [], binding: { caseId: 'a'.repeat(64) } };
const plan: PlanRevision = { id: 'plan', projectId: 'app', revision: 1, createdAt: 0, author: 'ops', name: 'Sprint', kind: 'sprint', branch: 'feature/test',
  cases: [existing], configurations: [{ id: 'ios', name: 'iOS', platform: 'ios', environment: 'staging' }], sources: [], regressionSets: [], checks: [] };

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  saved = undefined; role = 'operator'; scanStatus = 'running'; catalogs = [];
  vi.stubGlobal('fetch', vi.fn(async (path: string, options: RequestInit) => {
    let value: unknown = [];
    if (path === '/api/me') value = { role };
    if (path === '/api/projects/app') value = { configRevision: 1 };
    if (path.endsWith('/catalogs')) value = catalogs;
    if (path.endsWith('/scans') && options.method === 'POST') value = { scanId: `job-${scanStatus}`, status: 'queued' };
    if (path.includes('/scans/job-')) value = { scanId: path.split('/').at(-1), status: scanStatus, errorSummary: 'checkout failed' };
    if (options.method === 'PUT') { saved = JSON.parse(String(options.body)); value = plan; }
    return { ok: true, json: async () => value };
  }));
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const mount = () => act(async () => root.render(React.createElement(CloudProviders, null, React.createElement(TestPlanEditor, { projectId: 'app', plan, done: vi.fn(), cancel: vi.fn() }))));
const button = (text: string) => [...container.querySelectorAll('button')].find(el => el.textContent?.includes(text));
const checkbox = (text: string) => [...container.querySelectorAll('label')].find(el => el.textContent?.includes(text))?.querySelector<HTMLInputElement>('input[type=checkbox]');
const click = (el: HTMLElement | null | undefined) => act(async () => { expect(el).toBeTruthy(); el!.click(); });
const setBranch = (branch: string) => fill(container.querySelector<HTMLInputElement>('input[placeholder="例如 feature/sprint-24"]')!, branch);
async function fill(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

it('selects cases from the latest successful scan on the bound branch and preserves existing bindings on save', async () => {
  catalogs = [catalog('main', 5, ['elsewhere']), { ...catalog(plan.branch!, 4, ['failure']), status: 'failed' },
    catalog(plan.branch!, 3, ['alpha', 'bravo', 'charlie']), catalog(plan.branch!, 1, ['deprecated'])];
  await mount();
  expect(checkbox('bravo')).toBeTruthy();
  expect(container.textContent).not.toMatch(/elsewhere|failure|deprecated/);
  await click(checkbox('全选')); await click(checkbox('charlie')); await click(button('加入所选用例'));
  await click(button('保存计划'));
  expect(saved?.cases).toEqual([existing, expect.objectContaining({ title: 'bravo', method: 'automated', binding: { caseId: 'b'.repeat(64) } })]);
  await click(checkbox('charlie')); await setBranch('main');
  expect(checkbox('elsewhere')?.checked).toBe(false);
  expect(checkbox('charlie')).toBeUndefined();
  expect(button('加入所选用例')?.disabled).toBe(true);
});

it('scans the specified branch inline and loads its completed catalog without leaving the draft', async () => {
  vi.useFakeTimers(); await mount();
  await click(button('扫描此分支'));
  expect(fetch).toHaveBeenCalledWith('/api/projects/app/scans', expect.objectContaining({ method: 'POST', body: JSON.stringify({ branch: plan.branch }) }));
  expect(container.textContent).toContain('扫描中');
  catalogs = [catalog(plan.branch!, 1, ['bravo'])]; scanStatus = 'ready';
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(checkbox('bravo')).toBeTruthy();
  expect(container.textContent).toContain(existing.title);
});

it('allows retry after a failed scan and respects scan permissions', async () => {
  scanStatus = 'failed'; await mount(); await click(button('扫描此分支'));
  expect(container.textContent).toContain('checkout failed');
  expect(button('扫描此分支')?.disabled).toBe(false);
  scanStatus = 'running'; await click(button('扫描此分支'));
  expect(container.textContent).toContain('扫描中');
  role = 'member'; await setBranch(''); await setBranch('other');
  expect(button('扫描此分支')).toBeUndefined();
  expect(container.textContent).toContain('扫描权限');
});

const selectTab = (name: string) => act(async () => {
  button(name)!.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
});

it('reveals an incomplete case on save and preserves the other draft fields across tabs', async () => {
  await mount();
  await setBranch('feature/draft');
  await selectTab('用例范围');
  await click(button('新增人工用例'));
  const name = container.querySelector<HTMLInputElement>('.plan-entry-fields input[required]')!;
  await selectTab('计划设置');
  expect(container.querySelector('[aria-selected="true"]')?.textContent).toContain('计划设置');
  await click(button('保存计划'));
  expect(saved).toBeUndefined();
  expect(container.querySelector('[aria-selected="true"]')?.textContent).toContain('用例范围');
  expect(document.activeElement).toBe(name);
  await fill(name, 'Check manual result');
  await selectTab('需求与缺陷');
  await click(button('保存计划'));
  expect(saved).toMatchObject({ branch: 'feature/draft', cases: [existing, { title: 'Check manual result', method: 'manual' }] });
});
