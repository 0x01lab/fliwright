// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RequestMonitor } from '../src/web/RequestMonitor.js';
import { CloudProviders } from '../src/web/query.js';
import type { ExecutionAttempt, WorkerTimelineView } from '@fliwright/cloud-protocol';

let root: Root, container: HTMLDivElement;
const streams: Array<{ onmessage?: (event: { data: string }) => void; onopen?: () => void; close: ReturnType<typeof vi.fn> }> = [];
const attempts = [1, 2].map(number => ({ attemptId: `attempt-${number}`, number })) as ExecutionAttempt[];
let view: WorkerTimelineView;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  view = { schemaVersion: 1, requestId: 'request', executionAttemptId: 'attempt-2', workerId: 'mac', slotId: 'ios', deviceId: 'phone',
    executionStatus: 'running', testVerdict: 'failed', quality: 'recording', issues: [], revision: 1, cursor: 2,
    originAt: '2026-10-21T00:00:00.000Z', observedOffsetMs: 500,
    spans: [{ id: 'run', phase: 'tests.run', status: 'succeeded', testVerdict: 'failed', runId: 'run', startMs: 0, endMs: 100, durationMs: 100, startSeq: 1, endSeq: 2, startedAt: '2026-10-21T00:00:00.000Z' }], milestones: [] };
  streams.length = 0;
  vi.stubGlobal('EventSource', class { close = vi.fn(); constructor() { streams.push(this); } });
  vi.stubGlobal('fetch', vi.fn(async (path: string) => ({ ok: true, json: async () => path.includes('/events?') ? { events: [] } : { ...view, executionAttemptId: path.split('/')[5] } })));
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.useRealTimers(); });
async function render(attemptId = 'attempt-2', revision = 1) {
  const monitor = React.createElement(RequestMonitor, {
    requestId: 'request', attemptId, finished: view.executionStatus !== 'running', info: null,
    attempts: attempts.map(item => ({ ...item, workerTimeline: { ...item.workerTimeline, revision } })) as ExecutionAttempt[],
  });
  await act(async () => root.render(React.createElement(CloudProviders, { children: monitor })));
}
async function showInfo() {
  const tab = [...container.querySelectorAll('button')].find(button => button.textContent === '运行信息')!;
  await act(async () => tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })));
}
it('shows execution, verdict and recording status in the monitor with a single waterfall', async () => {
  await render();
  expect(container.querySelectorAll('[aria-label="执行时间轴"]')).toHaveLength(1);
  expect(container.querySelector('[aria-label="运行测试，成功"]')?.textContent).toContain('100 ms');
  await showInfo();
  const summary = container.querySelector('[data-ui=worker-timeline-summary]')!;
  expect(summary.textContent).toContain('测试失败');
  expect(summary.textContent).toContain('Worker 执行中');
  expect(summary.textContent).toContain('记录中');
});
it('binds reports to their original execution and shows unknown ends without invented durations', async () => {
  view = { ...view, executionStatus: 'lost', quality: 'partial', issues: ['open_spans'],
    spans: [{ id: 'launch', phase: 'app.launch', status: 'unknown', startMs: 20, startSeq: 1, startedAt: view.originAt! }] };
  await render('attempt-1');
  expect(container.querySelector('[aria-label="启动 Flutter App，结束时间未知"]')).not.toBeNull();
  await showInfo();
  expect(container.textContent).toContain('记录不完整');
  expect(container.textContent).toContain('部分阶段没有结束记录');
  expect(container.textContent).not.toContain('100 ms');
  expect(fetch).toHaveBeenCalledWith('/api/requests/request/attempts/attempt-1/worker-timeline', expect.anything());
  expect(streams).toHaveLength(0);
});
it('refreshes cleanup when the execution revision advances and closes the stream on completion', async () => {
  await render();
  view = { ...view, spans: [...view.spans,
    { id: 'reset', phase: 'device.reset.after', status: 'succeeded', startMs: 100, endMs: 500, durationMs: 400, startSeq: 3, endSeq: 4, startedAt: view.originAt! }] };
  await render('attempt-2', 2);
  expect(container.textContent).toContain('清理测试设备');
  view = { ...view, executionStatus: 'finished', quality: 'complete' };
  await render('attempt-2', 3);
  expect(streams[0].close).toHaveBeenCalledOnce();
});
it('explains expired and unrecorded histories without reconstructing test events', async () => {
  view = { ...view, expiredAt: 42, executionStatus: 'finished', spans: [] };
  await render();
  expect(container.textContent).toContain('明细已过期');
  view = { ...view, expiredAt: undefined, quality: 'not_recorded' };
  await render('attempt-1');
  expect(container.textContent).toContain('此执行没有 Worker 时间轴记录');
});
