import { expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RunSession, FLIWRIGHT_TEST_PROGRESS_FILE } from '@fliwright/core';
import { AttemptContext } from '../src/AttemptContext.js';

it('publishes only operation changes, without raw input, error or evidence, while a test runs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fw-live-'));
  const path = join(root, 'events');
  vi.stubEnv(FLIWRIGHT_TEST_PROGRESS_FILE, path);
  vi.stubEnv('FLIWRIGHT_RUNS_ROOT', root);
  try {
    const session = new RunSession({ runId: 'live', testId: 'test', testName: 'checkout' });
    new AttemptContext(session, 'live', 'test', 'checkout', 'attempt-1');
    await session.perform({ kind: 'action', title: 'private', metadata: { action: 'tap', selector: 'key=pay', text: 'private' } }, async () => {
      expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({ kind: 'operation', taskId: 'test', attemptId: 'attempt-1', operationId: 'action-1', action: 'tap', target: 'key=pay', status: 'running' });
    });
    await expect(session.perform({ kind: 'assertion', title: 'private' }, async () => { throw Error('private'); })).rejects.toThrow('private');
    const lines = await readFile(path, 'utf8');
    expect(lines).not.toContain('private');
    expect(lines.trim().split('\n').map(line => JSON.parse(line).status)).toEqual(['running', 'passed', 'running', 'failed']);
  } finally { vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }); }
});
