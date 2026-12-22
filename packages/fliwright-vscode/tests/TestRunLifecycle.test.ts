import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { expect, it, vi } from 'vitest';
import * as vscode from 'vscode';
import { activate, deactivate } from '../src/extension.js';
import { ProjectTestRunner } from '../src/runner/ProjectTestRunner.js';
import { FliwrightSession } from '../src/session/FliwrightSession.js';
import { RunArtifactStore } from '../src/testing/RunArtifactStore.js';
import { TestCatalogCollector } from '../src/testing/TestCatalogCollector.js';
import { createWorkspace } from './helpers/workspace.js';

vi.mock('../src/session/SharedActivity.js', () => ({
  followActivity: (_entry: string, _root: unknown, changed: (view: unknown) => void) => {
    // A server with history can deliver its first snapshot before activation finishes.
    changed({ runs: [{ taskId: 'previous', state: 'completed', seq: 1 }], sessions: [] });
    return { dispose() {} };
  },
}));

it.each(['launch failure', 'home reset'] as const)('tracks test availability during %s', async scenario => {
  const root = await createWorkspace();
  vscode.__setConfiguration({ autoDiscoverVmService: false, testAppStart: 'build-install', testAppDeviceId: 'sim' });
  const subscriptions: vscode.Disposable[] = [];
  const commands = new Map<string, (...args: unknown[]) => Promise<void>>();
  vi.spyOn(vscode.commands, 'registerCommand').mockImplementation((name, command) => {
    commands.set(name, command);
    return { dispose() {} };
  });
  const warning = vi.spyOn(vscode.window, 'showWarningMessage');
  const error = vi.spyOn(vscode.window, 'showErrorMessage');
  vi.spyOn(RunArtifactStore.prototype, 'ensureRunsDir').mockResolvedValue(join(root, 'runs'));
  vi.spyOn(TestCatalogCollector.prototype, 'runSelection').mockResolvedValue({ runnable: true });
  let finishDiscovery!: () => void;
  const discovery = new Promise<void>(resolve => { finishDiscovery = resolve; });
  const connect = vi.spyOn(FliwrightSession.prototype, 'connect').mockImplementation(async () => {
    await discovery;
    return { status: 'error', message: 'SERVER_TIMEOUT' };
  });
  const launchError = new Error('Target file "lib/main.dart" not found.');
  let failLaunch!: () => void;
  const launch = new Promise<never>((_, reject) => { failLaunch = () => reject(launchError); });
  const runner = vi.spyOn(ProjectTestRunner.prototype, 'run').mockRejectedValue(launchError).mockReturnValueOnce(launch);
  if (scenario === 'home reset') {
    vscode.__setConfiguration({ autoDiscoverVmService: false, testAppStart: 'attach' });
    vi.spyOn(FliwrightSession.prototype, 'sessionId', 'get').mockReturnValue('attached');
  }
  try {
    await activate({ subscriptions, extensionUri: vscode.Uri.file(root) } as vscode.ExtensionContext);
    const scan = scenario === 'launch failure' ? commands.get('fliwright.discoverVmService')!() : undefined;
    if (scan) await vi.waitFor(() => expect(connect).toHaveBeenCalledOnce());
    const run = commands.get('fliwright.runCurrentTest')!;
    const first = run();
    await vi.waitFor(() => expect(runner).toHaveBeenCalledOnce());
    await run();
    expect(warning).toHaveBeenCalledWith('A Fliwright run is already in progress.');
    expect(runner).toHaveBeenCalledOnce();
    warning.mockClear();
    if (scenario === 'home reset') {
      runner.mock.calls[0][0].onHomeReset!();
      await run();
      expect(warning).toHaveBeenCalledWith(expect.stringContaining('resetting'));
      warning.mockClear();
    }
    failLaunch();
    await setImmediate();
    if (scenario === 'home reset') {
      expect(runner.mock.calls[0][0].sessionId).toBe('attached');
      expect(warning).not.toHaveBeenCalled();
    }
    const retry = run();
    try {
      expect(warning).not.toHaveBeenCalledWith('A Fliwright run is already in progress.');
      expect(error).toHaveBeenCalledWith('Target file "lib/main.dart" not found.', 'Open Output');
      await vi.waitFor(() => expect(runner).toHaveBeenCalledTimes(2));
    } finally {
      finishDiscovery();
      await Promise.all([scan, first, retry]);
    }
  } finally {
    failLaunch();
    finishDiscovery();
    await deactivate();
    for (const item of subscriptions.reverse()) item.dispose();
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  }
});
