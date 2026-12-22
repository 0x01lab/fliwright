import { setTimeout as delay } from 'node:timers/promises';
import type { LocalClient } from './transport.js';

export interface SharedSession {
  sessionId: string;
  connected: boolean;
  leaseScope?: string;
  deviceId?: string;
  deviceName?: string;
  platform?: string;
  appName?: string;
}

export interface SharedRun {
  taskId: string;
  runId: string;
  kind: string;
  state: string;
  seq: number;
  created: number;
  source?: string;
  title?: string;
  deviceId?: string;
  total?: number;
  passed?: number;
  failed?: number;
  skipped?: number;
}

export interface ProjectActivity {
  sessions: SharedSession[];
  runs: SharedRun[];
}

export function uniqueSession(sessions: SharedSession[]) {
  return sessions.length === 1 ? sessions[0] : undefined;
}

export function activeRun(run: SharedRun) {
  return ['queued', 'starting', 'running', 'preparing', 'waiting', 'paused', 'stopping', 'cancelling'].includes(run.state);
}

type Page<T> = {items: T[]; nextCursor?: string};

/** A task worker is not an app connection. Never use its session ID to attach. */
export async function appSessions(client: LocalClient, projectHandle: string): Promise<SharedSession[]> {
  const sessions: SharedSession[] = [];
  let cursor: string | undefined;
  do {
    const page: Page<SharedSession> = await client.call('session.list', {projectHandle, cursor, limit:100});
    sessions.push(...page.items.filter(item => item.connected && item.leaseScope !== 'none'));
    cursor = page.nextCursor;
  } while (cursor);
  return sessions;
}

async function recentRuns(client: LocalClient, handles: string[]) {
  const pages = await Promise.all(handles.map(projectHandle => client.call<Page<SharedRun>>('task.list', {
    projectHandle, view: 'observation', kind: 'run', limit: 50,
  })));
  return pages.flatMap(page => page.items).sort((a, b) =>
    Number(activeRun(b)) - Number(activeRun(a)) || b.created - a.created || a.taskId.localeCompare(b.taskId));
}

/** Handles refer to the same project in the caller's authorized modes. */
export async function readActivity(client: LocalClient, handles: string[]): Promise<ProjectActivity> {
  const [sessions, runs] = await Promise.all([appSessions(client, handles[0]), recentRuns(client, handles)]);
  return { sessions, runs };
}

/** A slow device inventory must neither delay task updates nor start overlapping scans. */
export async function* watchActivity(client: LocalClient, handles: string[], signal: AbortSignal) {
  let sessions: SharedSession[] | undefined;
  let nextProbe = 0;
  let failure: unknown;
  while (!signal.aborted) {
    if (Date.now() >= nextProbe) {
      nextProbe = Infinity;
      void appSessions(client, handles[0]).then(items => {
        sessions = items;
        nextProbe = Date.now() + 2000;
      }, error => { failure = error; });
    }
    const runs = await recentRuns(client, handles);
    if (signal.aborted) return;
    if (failure) throw failure;
    yield { sessions: sessions ?? [], runs, sessionsPending: !sessions };
    await delay(1000, undefined, { signal }).catch(error => { if (!signal.aborted) throw error; });
  }
}
