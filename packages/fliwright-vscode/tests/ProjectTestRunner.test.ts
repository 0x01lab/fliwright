import { beforeEach, expect, it, vi } from 'vitest';
import { __setConfiguration, Uri } from 'vscode';
import { loadTestRunStrategy } from '../src/config.js';
import { ProjectTestRunner } from '../src/runner/ProjectTestRunner.js';

const mocks = vi.hoisted(() => ({ cli: vi.fn(), managed: vi.fn() }));
vi.mock('@fliwright/cli/run', () => ({ runCommand: mocks.cli, runWithManagedApp: mocks.managed }));

beforeEach(() => { vi.clearAllMocks(); __setConfiguration({}); });

it('borrows the connected VM without passing device ownership to the CLI', async () => {
  const runner = new ProjectTestRunner();
  const signal = new AbortController().signal;
  const onTestProgress = vi.fn();
  const onDiagnosticProgress = vi.fn();
  const params = { workspaceRoot: Uri.file('/project'), testFile: Uri.file('/project/.fliwright/tests/form.test.ts'),
    failureContextDir: Uri.file('/project/.fliwright/failures'), runsRoot: '/runs', vmServiceUrl: 'ws://unused',
    testNamePattern: 'save form', runId: 'canonical-run', signal, onTestProgress, onDiagnosticProgress };
  mocks.cli.mockResolvedValue({ passed: true, totalTests: 1, passedTests: 1, failedTests: 0, duration: 2,
    results: [{ name: 'save form', file: '/project/.fliwright/tests/form.test.ts', passed: true, duration: 2 }], artifacts: { runId: 'canonical-run' } });
  expect(await runner.run(params)).toMatchObject({ passed: true, runId: 'canonical-run', passedTests: 1,
    results: [expect.objectContaining({ filePath: '/project/.fliwright/tests/form.test.ts' })] });
  expect(mocks.cli).toHaveBeenCalledWith(expect.objectContaining({ cwd: '/project',
    vmUrl: 'ws://unused', deviceId: undefined, selfManagedApp: true, scenarioMode: 'attach',
    testPattern: '/project/.fliwright/tests/form.test.ts', testName: 'save form', signal, runsRoot: '/runs', print: false }),
  { runId: 'canonical-run', onTestProgress, onDiagnosticProgress, resolveVmUrl: expect.any(Function) });
  await expect(mocks.cli.mock.calls[0][1].resolveVmUrl()).resolves.toBe('ws://unused');
  expect(mocks.managed).not.toHaveBeenCalled();
});

it.each(['stop-app', 'reset-home', 'keep-alive'] as const)('uses the managed lifecycle for build-install with %s', async finish => {
  mocks.managed.mockResolvedValue({ passed: true, results: [] });
  const onRetainedApp = vi.fn();
  await new ProjectTestRunner().run({ workspaceRoot: Uri.file('/project'), vmServiceUrl: 'ws://previous',
    failureContextDir: Uri.file('/project/failures'), onRetainedApp, strategy: {
      start: 'build-install', deviceId: 'phone', target: 'lib/test.dart', homeRoute: '/home', finish,
    } });
  expect(mocks.managed).toHaveBeenCalledWith(expect.objectContaining({ deviceId: 'phone', target: 'lib/test.dart',
    keepAppAlive: finish !== 'stop-app' }), expect.objectContaining({ onRetainedApp }));
  expect(mocks.managed.mock.calls[0][0]).not.toHaveProperty('vmUrl');
  expect(mocks.cli).not.toHaveBeenCalled();
});

it('lets fixture-owned tests select a device without using the editor endpoint', async () => {
  mocks.cli.mockResolvedValue({ passed: true, results: [] });
  await new ProjectTestRunner().run({ workspaceRoot: Uri.file('/project'), vmServiceUrl: 'ws://previous',
    failureContextDir: Uri.file('/project/failures'), strategy: { start: 'fixture', deviceId: 'phone' } });
  expect(mocks.cli).toHaveBeenCalledWith(expect.objectContaining({ vmUrl: undefined, deviceId: 'phone', selfManagedApp: true }),
    expect.objectContaining({ resolveVmUrl: expect.any(Function) }));
  await expect(mocks.cli.mock.calls[0][1].resolveVmUrl()).resolves.toBeNull();
});

it('defaults to attaching and resetting home, and allows only owned launches to stop', () => {
  const root = Uri.file('/project');
  expect(loadTestRunStrategy(root)).toEqual({ start: 'attach', finish: 'reset-home', homeRoute: '/' });
  __setConfiguration({ testAppHomeRoute: '/home', testAppStart: 'build-install' });
  expect(loadTestRunStrategy(root, 'debug-phone')).toMatchObject({ start: 'build-install', finish: 'stop-app', homeRoute: '/home', deviceId: 'debug-phone' });
  expect(() => loadTestRunStrategy(root)).toThrow(/test app device id/i);
  __setConfiguration({ testAppFinish: 'stop-app' });
  expect(() => loadTestRunStrategy(root)).toThrow(/requires the build-install/i);
});

it('makes a CLI collection error visible when zero test bodies ran', async () => {
  mocks.cli.mockResolvedValue({ passed: false, totalTests: 0, passedTests: 0, failedTests: 0, duration: 1,
    results: [], runnerErrors: [{ phase: 'collection', message: 'scenario missing' }] });
  const result = await new ProjectTestRunner().run({ workspaceRoot: Uri.file('/project'),
    failureContextDir: Uri.file('/project/failures') });
  expect(result).toMatchObject({ passed: false, failedTests: 1 });
  expect(result.results[0]).toMatchObject({ passed: false, error: expect.stringContaining('scenario missing') });
});

it('does not count unselected CLI cases as failures and preserves their skipped status', async () => {
  mocks.cli.mockResolvedValue({ passed: true, totalTests: 2, passedTests: 1, failedTests: 0, duration: 1,
    results: [
      { name: 'selected', status: 'passed', passed: true, duration: 1 },
      { name: 'unselected', status: 'skipped', passed: false, duration: 0 },
    ] });
  const result = await new ProjectTestRunner().run({ workspaceRoot: Uri.file('/project'),
    failureContextDir: Uri.file('/project/failures'), testNamePattern: '^selected$' });
  expect(result).toMatchObject({ passed: true, failedTests: 0 });
  expect(result.results[1]).toMatchObject({ name: 'unselected', status: 'skipped' });
});

it('keeps CLI runner errors visible even when the only reported cases were skipped', async () => {
  mocks.cli.mockResolvedValue({ passed: false, totalTests: 1, passedTests: 0, failedTests: 0, duration: 1,
    results: [{ name: 'unselected', status: 'skipped', passed: false, duration: 0 }],
    runnerErrors: [{ phase: 'collection', message: 'scenario missing' }] });
  const result = await new ProjectTestRunner().run({ workspaceRoot: Uri.file('/project'),
    failureContextDir: Uri.file('/project/failures') });
  expect(result.results).toContainEqual(expect.objectContaining({ name: 'Fliwright run', error: 'scenario missing' }));
});
