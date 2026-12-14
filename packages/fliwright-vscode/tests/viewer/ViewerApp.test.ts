// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { SerializableRun } from '../../src/webview/viewer/types.js';
vi.mock('../../src/webview/viewer/host.js', () => ({ vscode: { getState: () => null, setState: vi.fn(), postMessage: vi.fn() } }));
vi.mock('../../src/webview/components/ui/resizable.js', () => ({
  ResizablePanelGroup: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
  ResizablePanel: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
  ResizableHandle: () => null,
}));
import { ViewerApp } from '../../src/webview/viewer/app.js';
import { vscode } from '../../src/webview/viewer/host.js';

const stamp = (ms: number) => new Date(Date.UTC(2026, 10, 19) + ms).toISOString();
const run: SerializableRun = {
  runId: 'one', screenshotBaseUrl: 'https://evidence.local', traceBaseUrl: 'https://evidence.local/trace', logs: [],
  timeline: { version: 2, runId: 'one', testName: 'Checkout', mode: 'test', status: 'failed', startedAt: stamp(0), endedAt: stamp(4000), nodes: [
    { id: 'group', kind: 'step', title: 'Checkout group', status: 'passed', startedAt: stamp(0), endedAt: stamp(4000) },
    { id: 'tap', parentId: 'group', kind: 'action', title: 'Tap submit', status: 'passed', startedAt: stamp(0), endedAt: stamp(1000),
      metadata: { operationId: 'op-tap' }, artifacts: [{ kind: 'screenshot', path: 'tap.png' }] },
    { id: 'fail', parentId: 'group', kind: 'assertion', title: 'Success visible', status: 'failed', startedAt: stamp(1000), endedAt: stamp(4000),
      artifacts: [{ kind: 'screenshot', path: 'fail.png' }, { kind: 'screenshot', path: 'fail-2.png' }] },
  ] },
  trace: { meta: { runId: 'one', testName: 'Checkout', startedAt: stamp(0), status: 'failed', totalSteps: 2, traceVersion: 1 }, steps: [
    { index: 0, action: 'tap', selector: 'submit', operationId: 'op-tap', timestamp: stamp(3999), durationMs: 999, status: 'pass' },
    { index: 1, action: 'legacy', selector: '', timestamp: stamp(2000), durationMs: 200, status: 'pass' },
  ] },
};
let dispose = () => {};
afterEach(() => { dispose(); vi.restoreAllMocks(); });
const postRun = async (next: SerializableRun) => act(async () => window.dispatchEvent(new MessageEvent('message', { data: { type: 'run', run: next } })));
async function mount(initial = run) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Element.prototype.scrollIntoView = vi.fn();
  const container = document.createElement('div'); document.body.append(container);
  const root = createRoot(container);
  dispose = () => { act(() => root.unmount()); container.remove(); };
  await act(async () => root.render(React.createElement(ViewerApp)));
  await postRun(initial);
  return container;
}

it('follows live evidence and preserves a pinned step, focus, logs and zoom when replay becomes available', async () => {
  const initial: SerializableRun = { ...run, viewId: 'focused', screenshotBaseUrl: 'https://evidence.local/new-run',
    live: { phase: 'starting', recordingOff: false }, trace: undefined,
    timeline: { ...run.timeline, status: 'running', endedAt: undefined, nodes: [] } };
  const container = await mount(initial);
  const timeline = container.querySelector('[data-ui=trace-timeline]');
  const viewport = container.querySelector('[data-ui=run-progress]');
  const logs = [...viewport!.querySelectorAll('button')].find(button => button.textContent === 'Logs')!;
  expect(viewport?.textContent).toContain('Preparing test');
  await act(async () => logs.click());
  const event = { id: 'l1', runId: 'one', version: 1, mode: 'test', kind: 'action', level: 'info',
    message: 'Waiting for success', timestamp: stamp(1200) } as const;
  const running: SerializableRun = { ...initial, screenshotBaseUrl: run.screenshotBaseUrl,
    live: { phase: 'running', recordingOff: false, lastProgressAt: Date.now() - 6_000 },
    timeline: { ...initial.timeline, nodes: [run.timeline.nodes[1], { ...run.timeline.nodes[2], status: 'running', endedAt: undefined, artifacts: [] }] }, logs: [event] };
  await postRun(running);
  expect(container.textContent).toContain('Possibly stalled');
  expect(viewport?.textContent).toContain('Success visible');
  expect(container.textContent).toContain('Waiting for success');
  expect(container.querySelector('[data-ui~=trace-action][data-step-id=fail]')?.getAttribute('aria-pressed')).toBe('true');
  expect(container.querySelector('img[alt="screenshot"]')?.getAttribute('src')).toBe('https://evidence.local/tap.png');
  expect(container.querySelector('[aria-label="播放"]')).toHaveProperty('disabled', true);
  expect(container.querySelector('[role=slider]')).toBeNull();
  await act(async () => (container.querySelector('[data-ui~=trace-action][data-step-id=tap]') as HTMLButtonElement).click());
  const zoom = container.querySelector('[aria-label="放大时间轴"]') as HTMLButtonElement;
  await act(async () => { zoom.click(); zoom.focus(); });
  const activeLog = { ...event, id: 'l2', message: 'Success reached' };
  await postRun({ ...running, live: { ...running.live!, lastProgressAt: Date.now() }, logs: [event, activeLog] });
  expect(container.textContent).toContain('Success reached');
  expect(container.textContent).not.toContain('Possibly stalled');
  await postRun({ ...run, viewId: 'focused', logs: [event, activeLog] });
  expect(container.querySelector('[data-ui=trace-timeline]')).toBe(timeline);
  expect(document.activeElement).toBe(zoom);
  expect(container.querySelector('[data-ui=trace-zoom]')?.textContent).toBe('2×');
  expect(container.querySelector('[data-ui~=trace-action][data-step-id=tap]')?.getAttribute('aria-pressed')).toBe('true');
  expect(container.querySelector('[aria-label="播放"]')).toHaveProperty('disabled', false);
  expect(container.querySelector('[role=slider]')).not.toBeNull();
  expect(container.textContent).toContain('Success reached');
});

it('links exact screenshots, reveals filtered children and isolates a replacement run', async () => {
  const container = await mount();
  expect(container.querySelectorAll('[data-ui~=trace-frame]')).toHaveLength(2);
  await act(async () => (container.querySelectorAll('[data-ui~=trace-frame]')[1] as HTMLElement).click());
  expect(container.querySelector('img[alt="screenshot"]')?.getAttribute('src')).toBe('https://evidence.local/fail-2.png');
  const filter = container.querySelector('input[type=search]') as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => { setter.call(filter, 'no match'); filter.dispatchEvent(new Event('input', { bubbles: true })); });
  await act(async () => (container.querySelector('[data-ui~=trace-action][data-step-id=tap]') as HTMLElement).click());
  expect(filter.value).toBe('');
  expect(container.querySelector('img[alt="screenshot"]')?.getAttribute('src')).toBe('https://evidence.local/tap.png');
  const replacement = { ...run, runId: 'two', timeline: { ...run.timeline, runId: 'two' } };
  await act(async () => window.dispatchEvent(new MessageEvent('message', { data: { type: 'run', run: replacement } })));
  expect(container.querySelector('img[alt="screenshot"]')?.getAttribute('src')).toBe('https://evidence.local/fail.png');
});

it('keeps Stop run available during an earlier attempt replay and can return to the live case', async () => {
  const cases: NonNullable<SerializableRun['cases']> = { name: 'Workspace tests', status: 'running', stopping: false,
    showList: true, following: true, selectedTestId: 'a', selectedAttemptId: 'attempt-1', tests: [
      { id: 'a', name: 'Checkout', file: 'checkout.test.ts', titlePath: ['Checkout'], status: 'running',
        attempts: [{ id: 'attempt-0', status: 'failed' }, { id: 'attempt-1', status: 'running' }] },
      { id: 'b', name: 'Search', file: 'search.test.ts', titlePath: ['Search'], status: 'queued', attempts: [] },
    ] };
  const container = await mount({ ...run, viewId: 'workspace', cases, live: { phase: 'running', recordingOff: false } });
  const button = (text: string) => [...container.querySelectorAll('button')].find(node => node.textContent === text)!;
  expect(container.querySelector('[role=group][aria-label=Queued]')?.textContent).toContain('Search');
  const earlier = container.querySelector('button[aria-label="Checkout, attempt-0, failed"]') as HTMLButtonElement;
  await act(async () => earlier.click());
  expect(vscode.postMessage).toHaveBeenLastCalledWith({ type: 'selectTest', viewId: 'workspace', testId: 'a', attemptId: 'attempt-0' });
  await postRun({ ...run, viewId: 'workspace', cases: { ...cases, following: false, selectedAttemptId: 'attempt-0' } });
  expect(button('Stop run').disabled).toBe(false);
  expect(button('Generate Report')).toBeUndefined();
  expect(container.querySelector('[aria-label="播放"]')).toHaveProperty('disabled', false);
  await act(async () => button('Back to live').click());
  expect(vscode.postMessage).toHaveBeenLastCalledWith({ type: 'followRun', viewId: 'workspace' });
});

it('maps Actions by operation identity and leaves unmapped legacy timestamps unpositioned', async () => {
  const container = await mount();
  const actions = [...container.querySelectorAll('button')].find(el => el.textContent === 'Actions')!;
  await act(async () => actions.click());
  const row = [...container.querySelectorAll('[data-action-key]')].find(el => el.getAttribute('data-action-key') === 'trace:0') as HTMLElement;
  await act(async () => row.click());
  expect(container.querySelector('[data-ui~=trace-action][data-step-id=tap]')?.getAttribute('aria-pressed')).toBe('true');
  await act(async () => (container.querySelector('[data-action-key="trace:1"]') as HTMLElement).click());
  expect(container.textContent).toContain('此动作缺少可关联的时间记录');
  expect(container.querySelectorAll('[data-ui~=trace-action][aria-pressed=true]')).toHaveLength(0);
  await act(async () => (container.querySelector('[data-ui~=trace-action][data-step-id=tap]') as HTMLElement).click());
  expect(container.querySelector('[data-action-key="trace:0"]')).not.toBeNull();
  expect(container.querySelector('[data-ui~=trace-action][data-step-id=tap]')?.getAttribute('aria-pressed')).toBe('true');
  await act(async () => (container.querySelector('[data-ui~=trace-action][data-step-id=fail]') as HTMLElement).click());
  expect(container.querySelector('img[alt="screenshot"]')?.getAttribute('src')).toBe('https://evidence.local/fail.png');
  expect(container.textContent).not.toContain('此动作缺少可关联的时间记录');
});
