import { describe, expect, it } from 'vitest';
import { window } from 'vscode';
import { StatusBarService } from '../src/status/StatusBarService.js';

describe('StatusBarService', () => {
  it('shows the active run state before the previous run result', () => {
    const statusBar = new StatusBarService();
    try {
      statusBar.setRunResult({
        passed: true,
        totalTests: 2,
        passedTests: 2,
        failedTests: 0,
        duration: 10,
        results: [],
      });
      statusBar.setConnectionState({
        status: 'running',
        startedAt: Date.now(),
        label: 'tests/sample.test.ts',
      });

      const item = (window as any)._lastStatusBarItem;
      expect(item.text).toBe('$(loading~spin) Fliwright: Running tests/sample.test.ts');
    } finally {
      statusBar.dispose();
    }
  });
});

it('replaces stale results with shared progress and final counts without offering local control', () => {
  const status = new StatusBarService();
  const item = (window as any)._lastStatusBarItem;
  status.setRunResult({passed:true,totalTests:1,passedTests:1,failedTests:0,duration:1,results:[]});
  const run = {taskId:'task',runId:'run',seq:1,created:1,kind:'run',source:'Studio',state:'running',passed:0,failed:0,total:2};
  status.setSharedRun(run);
  expect(item.text).toContain('Studio · Running 0/2');
  expect(item.command).not.toBe('fliwright.runWorkspaceTests');
  status.setSharedRun({...run,state:'completed',passed:2,seq:2});
  expect(item.text).toContain('Studio · 2/2 passed');
  status.dispose();
});
