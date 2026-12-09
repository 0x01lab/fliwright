// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkerCatalogWorkspaceNotice, WorkerDiagnosticsPanel } from '../src/web/WorkerDiagnostics.js';
import { WorkerHostDetails } from '../src/web/WorkerHostDetails.js';
import { CloudProviders } from '../src/web/query.js';
import type { WorkerStatusResponse } from '../src/catalog-scan-status.js';
const cleanup: Array<() => unknown> = [];
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn(); vi.unstubAllGlobals(); });
it('confirms a recovery for the isolated slot and shows the host result', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node = document.createElement('div'); document.body.append(node); const root = createRoot(node);
  cleanup.push(() => node.remove()); cleanup.push(() => act(async () => root.unmount()));
  const slot = { workerId: 'mac', id: 'ios', deviceId: 'phone', targets: [], state: 'quarantined', generation: 7, attemptId: null } as const;
  const worker: WorkerStatusResponse = { id: 'mac', health: 'quarantined', slots: [{ ...slot, targets: [] }], paused: false, seenAt: 1, slotRecoveryConnected: true };
  const result = { id: 'recovery', slotId: 'ios', state: 'running' } as const;
  const fetch = vi.fn(async () => ({ ok: true, json: async () => result }));
  vi.stubGlobal('fetch', fetch);
  const onRecoveryRequested = vi.fn();
  const render = (data: WorkerStatusResponse, canOperate = true) => act(async () => root.render(React.createElement(CloudProviders, null, React.createElement(WorkerHostDetails, { worker: data, canOperate, onRecoveryRequested }))));
  const button = (label: string) => [...document.querySelectorAll('button')].find(item => item.textContent?.trim() === label);
  await render(worker, false);
  expect(button('恢复槽位')).toBeUndefined();
  await render({ ...worker, slotRecoveryConnected: false });
  expect(button('恢复槽位')?.disabled).toBe(true);
  await render(worker);
  await act(async () => button('恢复槽位')!.click());
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('重置设备');
  expect(fetch).not.toHaveBeenCalled();
  await act(async () => button('确认恢复')!.click());
  expect(fetch).toHaveBeenCalledWith('/api/workers/mac/slots/ios/recover', expect.objectContaining({ method: 'POST', body: '{"generation":7}' }));
  expect(onRecoveryRequested).toHaveBeenCalledWith(result);
  await render({ ...worker, slotRecoveries: { ios: result } });
  expect(node.textContent).toContain('正在恢复');
  await render({ ...worker, slotRecoveries: { ios: { ...result, state: 'failed', reason: 'local_recovery_failed' } } });
  expect(node.textContent).toContain('恢复失败');
  expect(button('恢复槽位')?.disabled).toBe(false);
  await render({ ...worker, slots: [{ ...worker.slots[0], state: 'idle', generation: 8 }], slotRecoveries: { ios: { ...result, state: 'succeeded' } } });
  expect(node.textContent).toContain('已恢复');
  expect(node.textContent).toContain('空闲');
});
it('shows cleanup instructions for suspected leftovers and clears the alert after a clean check', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node = document.createElement('div'); document.body.append(node); const root = createRoot(node);
  cleanup.push(() => node.remove()); cleanup.push(() => act(async () => root.unmount()));
  const checkedAt = '2026-11-23T01:00:00.000Z';
  await act(async () => root.render(React.createElement(WorkerCatalogWorkspaceNotice, {})));
  expect(node.textContent).toContain('尚未收到扫描目录检查结果');
  await act(async () => root.render(React.createElement(WorkerCatalogWorkspaceNotice, { workspace: { checkedAt, directoryCount: 2 } })));
  const alert = node.querySelector('[role="alert"]');
  expect(alert?.textContent).toContain('发现 2 个疑似残留的扫描目录');
  expect(alert?.textContent).toContain('确认相关扫描进程已退出后再清理');
  await act(async () => root.render(React.createElement(WorkerCatalogWorkspaceNotice, { workspace: { checkedAt, directoryCount: 0 } })));
  expect(node.querySelector('[role="alert"]')).toBeNull();
  expect(node.textContent).toContain('未发现疑似残留的扫描目录');
  await act(async () => root.render(React.createElement(WorkerCatalogWorkspaceNotice, { workspace: { checkedAt, directoryCount: null } })));
  expect(node.textContent).toContain('无法检查扫描目录');
});

it('exposes service health and searchable errors independently of test reports', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    calls.push(path);
    return { ok: true, json: async () => ({ sessions: [{ sessionId: 'session', status: 'degraded', pid: 123, nodeVersion: 'v26', startedAt: new Date().toISOString(), receivedAt: Date.now(), uptimeMs: 1000, rssBytes: 1048576, eventLoopLagMs: 20, components: { catalog: 'failed' } }], logs: [{ id: 1, at: new Date().toISOString(), sessionId: 'session', level: 'error', event: 'executor.failed', message: 'Bridge protocol incompatible', stack: 'safe stack', slotId: 'ios' }], nextCursor: 1 }) };
  }));
  const node = document.createElement('div'); document.body.append(node); const root = createRoot(node);
  cleanup.push(() => node.remove()); cleanup.push(() => act(async () => root.unmount()));
  await act(async () => root.render(React.createElement(CloudProviders, null, React.createElement(WorkerDiagnosticsPanel, { workerId: "mac" }))));
  const button = [...node.querySelectorAll('button')].find(button => button.textContent?.includes('服务诊断'))!;
  await act(async () => button.click());
  expect(node.textContent).toContain('部分组件异常');
  expect(node.textContent).toContain('executor.failed'); expect(node.textContent).toContain('Bridge protocol incompatible');
  expect(node.textContent).toContain('catalog'); expect(node.textContent).toContain('safe stack');
  expect(calls).toContain('/api/workers/mac/diagnostics');
  const search = node.querySelector<HTMLInputElement>('input[aria-label="搜索服务日志"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'Bridge');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => node.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(calls).toContain('/api/workers/mac/diagnostics?search=Bridge');
});

it('charts distinct reports for the selected service session and labels stale device counts', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node = document.createElement('div'); document.body.append(node); const root = createRoot(node);
  cleanup.push(() => node.remove()); cleanup.push(() => act(async () => root.unmount()));
  const worker: WorkerStatusResponse = { id: 'mac', health: 'healthy', slots: [], paused: false, seenAt: 1,
    inventory: { receivedAt: 1, scannedAt: '2026-12-03T01:00:00Z', stale: true, diagnostics: [], devices: [
      { id: 'phone', name: 'Phone', platform: 'ios', kind: 'physical', state: 'online' },
      { id: 'sim', name: 'Simulator', platform: 'ios', kind: 'simulator', state: 'shutdown' },
    ] },
  };
  const render = (sessionId: string, receivedAt: number, mib: number) => act(async () => root.render(React.createElement(WorkerHostDetails, {
    worker: { ...worker, service: { sessionId, receivedAt, status: 'healthy', activeSessions: 1, process: {
      pid: 123, nodeVersion: 'v26', startedAt: '2026-12-03T01:00:00Z', uptimeMs: 120_000,
      rssBytes: mib * 1024 ** 2, eventLoopLagMs: 0, components: { catalog: 'running', executor: 'failed' },
    } } },
    canOperate: false,
    onRecoveryRequested: vi.fn(),
  })));
  await render('first', 10, 26);
  const trend = () => node.querySelector('[aria-label^="进程内存最近"]');
  expect(trend()).toBeNull();
  const deviceChart = [...node.querySelectorAll('figure')].find(figure => figure.textContent?.includes('设备在线分布'));
  expect(deviceChart?.querySelector('strong')?.textContent).toBe('2');
  expect([...deviceChart!.querySelectorAll('li')].map(item => item.textContent)).toEqual(['在线1 50%', '未在线1 50%']);
  expect(node.textContent).toContain('检测已过期');
  expect(node.textContent).toContain('尚无执行槽位');

  await render('first', 20, 27);
  await render('first', 20, 27);
  await render('first', 15, 99);
  expect(trend()?.getAttribute('aria-label')).toBe('进程内存最近 2 次上报趋势');
  expect(node.textContent).toContain('27.0 MiB');
  expect(node.textContent).toContain('0 ms');

  await render('second', 30, 12);
  expect(trend()).toBeNull();
  expect(node.textContent).toContain('12.0 MiB');
});
