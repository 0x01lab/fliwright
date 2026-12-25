import { serverEntry } from '@fliwright/client';
import { beforeEach, expect, it, vi } from 'vitest';
import { __setConfiguration, Uri } from 'vscode';
import { loadTestRunStrategy, platformRunStrategy } from '../src/config.js';
import { ProjectTestRunner } from '../src/runner/ProjectTestRunner.js';

const mocks = vi.hoisted(() => ({ cli: vi.fn(), managed: vi.fn(), select: vi.fn() }));
vi.mock('@fliwright/cli/run', () => ({ sharedJob: mocks.cli, sharedOperation: mocks.select }));

beforeEach(() => { vi.clearAllMocks(); __setConfiguration({}); });

it('borrows the connected VM without passing device ownership to the CLI', async () => {
  const runner = new ProjectTestRunner();
  const signal = new AbortController().signal;
  const onTestProgress = vi.fn();
  const onDiagnosticProgress = vi.fn();
  const params = { workspaceRoot: Uri.file('/project'), testFile: Uri.file('/project/.fliwright/tests/form.test.ts'),
    failureContextDir: Uri.file('/project/.fliwright/failures'), runsRoot: '/runs', sessionId: 'shared',
    testNamePattern: 'save form', runId: 'canonical-run', signal, onTestProgress, onDiagnosticProgress };
  mocks.cli.mockResolvedValue({ passed: true, totalTests: 1, passedTests: 1, failedTests: 0, duration: 2,
    results: [{ name: 'save form', file: '/project/.fliwright/tests/form.test.ts', passed: true, duration: 2 }], artifacts: { runId: 'canonical-run' } });
  expect(await runner.run(params)).toMatchObject({ passed: true, runId: 'canonical-run', passedTests: 1,
    results: [expect.objectContaining({ filePath: '/project/.fliwright/tests/form.test.ts' })] });
  expect(mocks.cli).toHaveBeenCalledWith('run', expect.objectContaining({
    test: '/project/.fliwright/tests/form.test.ts', testName: 'save form', runsRoot: '/runs', runId:'canonical-run', testAppFinish:'reset-home' }),
    expect.objectContaining({cwd:'/project',signal,session:'shared'}), expect.objectContaining({onTestProgress, onDiagnosticProgress}));
});

it.each(['stop-app', 'reset-home', 'keep-alive'] as const)('uses the managed lifecycle for build-install with %s', async finish => {
  mocks.cli.mockResolvedValue({ passed: true, results: [] });
  const onRetainedApp = vi.fn();
  await new ProjectTestRunner().run({ workspaceRoot: Uri.file('/project'), sessionId: 'shared',
    failureContextDir: Uri.file('/project/failures'), onRetainedApp, strategy: {
      start: 'build-install', deviceId: 'phone', target: 'lib/test.dart', finish,
    } });
  expect(mocks.cli).toHaveBeenCalledWith('run', expect.objectContaining({deviceId:'phone',target:'lib/test.dart', keepAppAlive:finish !== 'stop-app', testAppFinish:finish === 'reset-home' ? 'reset-home' : 'keep-alive'}), expect.anything(), expect.objectContaining({onRetainedApp}));
  expect(mocks.cli.mock.calls[0][1]).not.toHaveProperty('vmUrl');
});

it('asks the server to preserve the final screen for record after test', async () => {
  mocks.cli.mockResolvedValue({ passed: true, results: [] });
  await new ProjectTestRunner().run({ workspaceRoot: Uri.file('/project'), sessionId: 'shared',
    failureContextDir: Uri.file('/project/failures'), strategy: { start: 'attach', finish: 'keep-alive' } });
  expect(mocks.cli.mock.calls[0][1]).toMatchObject({ testAppFinish: 'keep-alive' });
  expect(mocks.cli.mock.calls[0][1]).not.toHaveProperty('selfManagedApp');
});

it('lets fixture-owned tests select a device without using the editor endpoint', async () => {
  mocks.cli.mockResolvedValue({ passed: true, results: [] });
  await new ProjectTestRunner().run({ workspaceRoot: Uri.file('/project'), sessionId: 'shared',
    failureContextDir: Uri.file('/project/failures'), strategy: { start: 'fixture', deviceId: 'phone' } });
  expect(mocks.cli.mock.calls[0][1]).toMatchObject({deviceId:'phone',selfManagedApp:true});
  expect(mocks.cli.mock.calls[0][1].vmUrl).toBeUndefined();
});

it('defaults to attaching and resetting home, and allows only owned launches to stop', () => {
  const root = Uri.file('/project');
  expect(loadTestRunStrategy(root)).toEqual({ start: 'attach', finish: 'reset-home' });
  __setConfiguration({ testAppStart: 'build-install' });
  expect(loadTestRunStrategy(root, 'debug-phone')).toMatchObject({ start: 'build-install', finish: 'stop-app', deviceId: 'debug-phone' });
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

it('uses an online simulator for a portable test only when the editor has no app', async () => {
  const root = Uri.file('/project');
  const signal = new AbortController().signal;
  await expect(platformRunStrategy(root, undefined, 'ws://attached/ws', signal)).resolves.toMatchObject({ start: 'attach' });
  expect(mocks.select).not.toHaveBeenCalled();
  mocks.select.mockResolvedValueOnce({deviceId:'ios-sim'});
  await expect(platformRunStrategy(root, undefined, undefined, signal)).resolves.toMatchObject({
    start: 'build-install', deviceId: 'ios-sim', finish: 'stop-app',
  });
  expect(mocks.select).toHaveBeenCalledWith('devices.select', expect.anything(), expect.objectContaining({cwd:'/project',signal}), serverEntry());
});

it('routes a platform-specific editor run to an available device and honors explicit attach', async () => {
  const root = Uri.file('/project');
  const signal = new AbortController().signal;
  mocks.select.mockResolvedValueOnce({deviceId:'emulator-5554'});
  await expect(platformRunStrategy(root, 'android', undefined, signal)).resolves.toMatchObject({
    start: 'build-install', deviceId: 'emulator-5554', finish: 'stop-app',
  });
  expect(mocks.select).toHaveBeenCalledWith('devices.select', expect.objectContaining({platform:'android'}), expect.objectContaining({cwd:'/project',signal}), serverEntry());
  __setConfiguration({ testAppStart: 'attach' });
  await expect(platformRunStrategy(root, 'ios', 'ws://attached/ws', signal)).resolves.toMatchObject({ start: 'attach' });
  expect(mocks.select).toHaveBeenCalledTimes(1);
});
