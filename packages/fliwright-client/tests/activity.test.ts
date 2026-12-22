import { expect, it, vi } from 'vitest';
import { readActivity, uniqueSession, type LocalClient } from '../src/index.js';

it('pages app sessions, excludes job workers and keeps the active run ahead of newer history', async () => {
  const call = vi.fn(async (method, params) => {
    if (method === 'session.list') return params.cursor ? {items:[{sessionId:'app', connected:true, deviceId:'sim'}]}
      : {items:[{sessionId:'job', connected:true, leaseScope:'none'}], nextCursor:'next'};
    expect(params.view).toBe('observation');
    return {items:[{taskId:'done', state:'completed', created:2}, {taskId:'live', state:'running', created:1}]};
  });
  const view = await readActivity({call} as unknown as LocalClient, ['handle']);
  expect(view.sessions.map(s => s.sessionId)).toEqual(['app']);
  expect(uniqueSession(view.sessions)?.deviceId).toBe('sim');
  expect(uniqueSession([...view.sessions, {...view.sessions[0],sessionId:'other'}])).toBeUndefined();
  expect(view.runs.map(r => r.taskId)).toEqual(['live','done']);
});

it('streams task changes while one slow device lookup is pending and cancels polling', async () => {
  const { watchActivity } = await import('../src/index.js');
  const stop = new AbortController();
  let probes = 0;
  let seq = 0;
  const call = async (method: string) => {
    if (method === 'session.list') {
      probes++;
      return new Promise(() => {});
    }
    return {items:[{taskId:'t', state: ++seq === 1 ? 'running' : 'completed', seq}]};
  };
  const updates: string[] = [];
  for await (const view of watchActivity({call} as unknown as LocalClient, ['handle'], stop.signal)) {
    updates.push(view.runs[0].state);
    if (updates.length === 2) stop.abort();
  }
  expect(probes).toBe(1);
  expect(updates).toEqual(['running', 'completed']);
});
