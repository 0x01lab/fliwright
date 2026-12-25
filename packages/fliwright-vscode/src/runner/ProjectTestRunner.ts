import type { CliRunResult } from '@fliwright/cli/run';
import { projectJob } from '../session/ProjectJob.js';
import type { RunResult, TestCaseResult } from '../types.js';
import type { RunParams, TestRunner } from './TestRunner.js';

/** Run editor test selections through the CLI's project test pipeline. */
export class ProjectTestRunner implements TestRunner {
  async run(params: RunParams): Promise<RunResult> {
    const { strategy } = params;
    const target = strategy?.start === 'fixture'
      ? { selfManagedApp: true, deviceId: strategy.deviceId }
      : strategy?.start === 'build-install'
        ? { deviceId: strategy.deviceId, target: strategy.target, flutterArgs: strategy.flutterArgs,
          keepAppAlive: strategy.finish !== 'stop-app', testAppFinish: strategy.finish === 'reset-home' ? 'reset-home' : 'keep-alive' }
        : { testAppFinish: strategy?.finish ?? 'reset-home' };
    const result = await projectJob<CliRunResult>(params.workspaceRoot.fsPath,'run', {
      editor:true, test:params.testFile?.fsPath, testName:params.testNamePattern, runsRoot:params.runsRoot, runId:params.runId, ...target,
    },{...params, sessionId: !strategy || strategy.start === 'attach' ? params.sessionId : undefined});
    const results: TestCaseResult[] = result.results.map(test => ({ ...test, filePath: test.file }));
    if (!result.passed && !results.some(test => !test.passed && test.status !== 'skipped')) {
      results.push({ name: 'Fliwright run', passed: false, duration: 0,
        error: result.runnerErrors?.map(error => error.message).join('\n') || 'Fliwright run failed before tests completed.' });
    }
    return { ...result, runId: result.artifacts?.runId, results,
      failedTests: Math.max(result.failedTests, results.filter(test => !test.passed && test.status !== 'skipped').length) };
  }
}
