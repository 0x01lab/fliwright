import { rm } from 'node:fs/promises';
import { expect, it, vi } from 'vitest';
import * as vscode from 'vscode';
import { activate, deactivate } from '../src/extension.js';
import { FliwrightSession } from '../src/session/FliwrightSession.js';
import { createWorkspace } from './helpers/workspace.js';

vi.mock('../src/session/SharedActivity.js', () => ({ followActivity: () => ({ dispose() {} }) }));

it('rediscovers the running debugger after the shared session expires, until that debugger terminates', async () => {
  const root = await createWorkspace();
  const subscriptions: vscode.Disposable[] = [];
  const factory = vi.spyOn(vscode.debug, 'registerDebugAdapterTrackerFactory');
  const terminate = vi.spyOn(vscode.debug, 'onDidTerminateDebugSession');
  const commands = new Map<string, () => Promise<void>>();
  vi.spyOn(vscode.commands, 'registerCommand').mockImplementation((name, command) => {
    commands.set(name, command);
    return { dispose() {} };
  });
  const connect = vi.spyOn(FliwrightSession.prototype, 'connect').mockResolvedValue({ status: 'error', message: 'SESSION_UNAVAILABLE' });
  try {
    await activate({ subscriptions, extensionUri: vscode.Uri.file(root) } as vscode.ExtensionContext);
    const debug = { id: 'one', name: 'App', type: 'dart', configuration: { deviceId: 'phone' }, workspaceFolder: vscode.workspace.workspaceFolders![0] };
    const tracker = factory.mock.calls[0][1].createDebugAdapterTracker(debug);
    tracker.onDidSendMessage({ type: 'event', event: 'dart.debuggerUris', body: { clientVmServiceUri: 'http://127.0.0.1:52347/test=/' } });
    const scan = commands.get('fliwright.discoverVmService')!;
    await scan();
    await scan();
    expect(connect).toHaveBeenLastCalledWith('ws://127.0.0.1:52347/test=/ws', 'phone', undefined, false);
    terminate.mock.calls[0][0](debug);
    await scan();
    expect(connect).toHaveBeenLastCalledWith(undefined, undefined, undefined, false);
  } finally {
    await deactivate();
    for (const item of subscriptions.reverse()) item.dispose();
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  }
});
