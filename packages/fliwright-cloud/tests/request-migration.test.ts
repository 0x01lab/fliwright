import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CloudStore } from '../src/CloudStore.js';

const cleanup: Array<() => unknown> = [];
afterEach(() => { for (const fn of cleanup.splice(0).reverse()) fn(); });

it('moves stored request identity from input.targetId to projectId', () => {
  const root = mkdtempSync(join(tmpdir(), 'cloud-request-migration-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'db');
  const legacy = new DatabaseSync(path);
  legacy.exec(`
    CREATE TABLE requests(id TEXT PRIMARY KEY, actor TEXT NOT NULL, idem TEXT NOT NULL,
      fingerprint TEXT NOT NULL, created_at INTEGER NOT NULL, queued_at INTEGER NOT NULL,
      state TEXT NOT NULL, data TEXT NOT NULL, UNIQUE(actor,idem));
    PRAGMA user_version=12;
  `);
  const data = {
    id: 'legacy',
    input: { targetId: 'app', commit: 'a'.repeat(40), suite: 'smoke' },
    target: { id: 'app', name: 'App' },
    actor: 'alice',
    createdAt: 1,
    queuedAt: 1,
    state: 'queued',
    verdict: 'unknown',
    attempts: 0,
  };
  legacy.prepare('INSERT INTO requests VALUES(?,?,?,?,?,?,?,?)')
    .run('legacy', 'alice', 'key', 'fingerprint', 1, 1, 'queued', JSON.stringify(data));
  legacy.close();

  const store = new CloudStore(path);
  cleanup.push(() => store.close());
  const request = store.getRequest('legacy');
  expect(request.input).toMatchObject({ projectId: 'app' });
  expect(request.input).not.toHaveProperty('targetId');
  expect(request).toMatchObject({ projectId: 'app' });
  expect(store.listRequests({ projectId: 'app' }).items.map(item => item.id)).toContain('legacy');
  expect(store.requestBoardTotals('app')).toMatchObject({ pending: 1 });
});
