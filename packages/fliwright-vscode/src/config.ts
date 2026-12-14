import * as path from 'node:path';
import * as vscode from 'vscode';
import { loadWorkspaceProjectConfig } from './WorkspaceProjectConfig.js';
import { mergeFliwrightConfig, resolveFliwrightPath, resolveFliwrightRuntimeRoot, type ResolvedFliwrightConfig } from '@fliwright/core';
import type { ExtensionConfig } from './types.js';
import type { TestAppFinish, TestRunStrategy } from './runner/TestRunner.js';

export function getWorkspaceRoot(): vscode.Uri | undefined {
  return vscode.workspace.workspaceFolders?.[0]?.uri;
}

export function loadConfig(): ExtensionConfig {
  const config = vscode.workspace.getConfiguration('fliwright');
  return {
    mockDir: config.get<string>('mockDir', '.fliwright/mocks'),
    mockIndex: config.get<string>('mockIndex', '.fliwright/mocks/mock-index.json'),
    autoStartMockController: config.get<boolean>('autoStartMockController', true),
    vmServiceUrl: config.get<string | null>('vmServiceUrl', null),
    autoDiscoverVmService: config.get<boolean>('autoDiscoverVmService', true),
    testGlob: config.get<string>('testGlob', '.fliwright/tests/**/*.test.ts'),
    screenshotMode: config.get<'file' | 'base64' | 'off'>('screenshotMode', 'file'),
    failureContextDir: config.get<string | null>('failureContextDir', null) ?? path.join(resolveFliwrightRuntimeRoot({ projectRoot: getWorkspaceRoot()?.fsPath }), 'failures'),
    formRulesDir: config.get<string>('formRulesDir', '.fliwright/forms'),
    formRulesFile: config.get<string | null>('formRulesFile', null),
    formLocale: config.get<string>('formLocale', 'zh_CN'),
    formPreviewBeforeFill: config.get<boolean>('formPreviewBeforeFill', true),
    formDebug: config.get<boolean>('formDebug', false),
    formOperationTimeoutMs: config.get<number>('formOperationTimeoutMs', 60_000),
    codeLensEnabled: config.get<boolean>('codeLensEnabled', true),
    scriptGlob: config.get<string>('scriptGlob', '.fliwright/scripts/**/*.{script.ts,js,mjs,cjs}'),
  };
}

export function loadTestRunStrategy(root: vscode.Uri, connectedDeviceId?: string): TestRunStrategy {
  const config = vscode.workspace.getConfiguration('fliwright', root);
  const start = config.get<TestRunStrategy['start']>('testAppStart', 'attach');
  const deviceId = config.get<string>('testAppDeviceId', '').trim() || connectedDeviceId;
  if (start === 'fixture') return { start, deviceId };

  const finish = config.get<TestAppFinish | 'default'>('testAppFinish', 'default');
  const homeRoute = config.get<string>('testAppHomeRoute', '/').trim() || '/';
  if (start === 'build-install') {
    if (!deviceId) throw new Error('Set Fliwright: Test App Device ID or connect to a tracked Flutter debug session before building the test app.');
    return {
      start, finish: finish === 'default' ? 'stop-app' : finish, homeRoute, deviceId,
      target: config.get<string>('testAppTarget', '').trim() || undefined,
      flutterArgs: config.get<string[]>('testAppFlutterArgs', []),
    };
  }
  if (finish === 'stop-app') throw new Error('Stopping the test app requires the build-install start mode.');
  return { start: 'attach', finish: finish === 'default' ? 'reset-home' : finish, homeRoute };
}

/** Resolve shared project settings at each discovery/save boundary, preserving explicit editor globs. */
export async function loadWorkspaceConfig(root: vscode.Uri): Promise<ExtensionConfig & ResolvedFliwrightConfig> {
  const project = await loadWorkspaceProjectConfig(root);
  const shared = mergeFliwrightConfig({ project });
  const editor = loadConfig();
  const settings = vscode.workspace.getConfiguration('fliwright', root);
  const explicitGlob = (key: 'testGlob' | 'scriptGlob'): string | undefined => {
    const inspected = settings.inspect<string>(key);
    return inspected?.workspaceFolderValue ?? inspected?.workspaceValue ?? inspected?.globalValue;
  };
  return {
    ...editor,
    ...shared,
    testGlob: explicitGlob('testGlob') ?? `${shared.paths.tests.replace(/\\/g, '/').replace(/\/$/, '')}/**/*.test.ts`,
    scriptGlob: explicitGlob('scriptGlob') ?? `${shared.paths.scripts.replace(/\\/g, '/').replace(/\/$/, '')}/**/*.{script.ts,js,mjs,cjs}`,
  };
}

export function resolveWorkspacePath(root: vscode.Uri, value: string): vscode.Uri {
  return vscode.Uri.file(resolveFliwrightPath(value, root.fsPath));
}
