import { copyFile, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as vscode from 'vscode';
import { expect, it } from 'vitest';
import { RunViewerService } from '../src/runviewer/RunViewerService.js';

it('loads parity for the selected attempt with recording off and keeps ordinary traces separate', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fliwright-view-parity-'));
  try {
    const runDir = join(root, 'run-one');
    const attempts = ['attempt-0', 'attempt-1', 'attempt-2'].map(attemptId => ({
      attemptId, resultPath: `tests/order/attempts/${attemptId}/result.json`,
    }));
    for (const attempt of attempts) {
      const dir = join(runDir, attempt.resultPath, '..');
      await mkdir(dir, { recursive: true });
      await writeFile(join(runDir, attempt.resultPath), JSON.stringify({
        runId: 'run-one', testId: 'order', attemptId: attempt.attemptId, testName: 'ETH order',
        status: 'failed', testFile: '.fliwright/tests/perps-parity.test.ts', testPath: ['ETH order'],
      }));
    }
    await writeFile(join(runDir, 'run.json'), JSON.stringify({
      schemaVersion: 1, runId: 'run-one', status: 'failed', tests: [{ testId: 'order', attempts }],
    }));
    const ordinary = join(runDir, attempts[0].resultPath, '..');
    const parity = join(runDir, attempts[1].resultPath, '..');
    const malformed = join(runDir, attempts[2].resultPath, '..');
    await writeFile(join(ordinary, 'timeline.json'), JSON.stringify({
      version: 2, runId: 'run-one', testName: 'ETH order', mode: 'test', status: 'passed',
      startedAt: '2026-12-10T04:00:00Z', nodes: [],
    }));
    await writeFile(join(root, 'outside.png'), 'outside');
    await symlink(join(root, 'outside.png'), join(parity, 'linked.png'));
    await writeFile(join(parity, 'frame.png'), 'frame');
    await writeFile(join(parity, 'parity-report.json'), JSON.stringify({
      schemaVersion: 1, runId: 'run-one', testId: 'order', attemptId: 'attempt-1',
      caseId: 'eth-order', caseVersion: '1', status: 'INCONCLUSIVE',
      fixture: { id: 'guest', version: '1', flutterScenario: 'guest' },
      targets: {}, readiness: [], cleanup: {},
      checkpoints: [{ checkpointId: 'price', inputs: {}, fields: [] }],
      artifacts: [
        { role: 'reference', checkpointId: 'price', path: 'frame.png' },
        { role: 'candidate', checkpointId: 'price', path: 'linked.png' },
        { role: 'candidate', checkpointId: 'price', path: '../attempt-0/screenshot.png' },
      ],
    }));
    await writeFile(join(malformed, 'parity-report.json'), '{"schemaVersion":1,"status":"PASS"}');

    const viewer = new RunViewerService();
    const uri = vscode.Uri.file(runDir);
    expect(await viewer.listRuns(vscode.Uri.file(root))).toContainEqual(expect.objectContaining({
      testId: 'order', attemptId: 'attempt-1', testName: 'ETH order',
    }));
    const loaded = await viewer.loadRun(uri, { testId: 'order', attemptId: 'attempt-1' });
    expect(loaded).toMatchObject({ timeline: { testName: 'ETH order', nodes: [] }, parity: {
      status: 'INCONCLUSIVE', attemptId: 'attempt-1', artifacts: [{ path: 'frame.png' }],
    } });
    expect(await viewer.loadRun(vscode.Uri.file(parity))).toMatchObject({ parity: { attemptId: 'attempt-1' } });
    expect(await viewer.loadRun(uri, { testId: 'order', attemptId: 'attempt-0' }))
      .toMatchObject({ timeline: { status: 'passed' }, parity: undefined });
    expect(await viewer.loadRun(uri, { testId: 'order', attemptId: 'attempt-2' })).toBeUndefined();

    await copyFile(join(ordinary, 'timeline.json'), join(runDir, 'timeline.json'));
    await copyFile(join(parity, 'parity-report.json'), join(ordinary, 'parity-report.json'));
    expect(await viewer.loadRun(uri, { testId: 'order', attemptId: 'attempt-0' }))
      .toMatchObject({ runDir: vscode.Uri.file(ordinary), parity: undefined });
    expect(await viewer.loadRun(uri, { testId: 'order', attemptId: 'attempt-1' }))
      .toMatchObject({ parity: { attemptId: 'attempt-1' } });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
