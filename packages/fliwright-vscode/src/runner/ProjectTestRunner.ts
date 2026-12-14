import { runCommand, runWithManagedApp, type RunDeps, type RunOptions } from '@fliwright/cli/run';
import type { RunResult, TestCaseResult } from '../types.js';
import type { RunParams, TestRunner } from './TestRunner.js';

/** Run editor test selections through the CLI's project test pipeline. */
export class ProjectTestRunner implements TestRunner {
  async run(params: RunParams): Promise<RunResult> {
    const { strategy } = params;
    const options = {
      cwd: params.workspaceRoot.fsPath,
      testPattern: params.testFile?.fsPath,
      testName: params.testNamePattern,
      runsRoot: params.runsRoot,
      signal: params.signal,
      print: false,
    } satisfies RunOptions;
    const deps: RunDeps = { runId: params.runId,
      onTestProgress: params.onTestProgress, onDiagnosticProgress: params.onDiagnosticProgress };
    const vmUrl = strategy?.start === 'fixture' ? undefined : params.vmServiceUrl;
    const result = strategy?.start === 'build-install'
      ? await runWithManagedApp({ ...options, deviceId: strategy.deviceId, target: strategy.target,
        flutterArgs: strategy.flutterArgs, keepAppAlive: strategy.finish !== 'stop-app' }, { ...deps, onRetainedApp: params.onRetainedApp })
      : await runCommand({ ...options, vmUrl, deviceId: strategy?.start === 'fixture' ? strategy.deviceId : undefined,
        selfManagedApp: true, scenarioMode: 'attach' }, { ...deps, resolveVmUrl: async () => vmUrl ?? null });
    const results: TestCaseResult[] = result.results.map(test => ({ ...test, filePath: test.file }));
    if (!result.passed && !results.some(test => !test.passed && test.status !== 'skipped')) {
      results.push({ name: 'Fliwright run', passed: false, duration: 0,
        error: result.runnerErrors?.map(error => error.message).join('\n') || 'Fliwright run failed before tests completed.' });
    }
    return { ...result, runId: result.artifacts?.runId, results,
      failedTests: Math.max(result.failedTests, results.filter(test => !test.passed && test.status !== 'skipped').length) };
  }
}
