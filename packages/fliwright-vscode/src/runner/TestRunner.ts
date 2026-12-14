import type * as vscode from 'vscode';
import type { RunResult } from '../types.js';
import type { TestDiagnosticProgress } from '@fliwright/core';
import type { RetainedRunApp, TestProgress } from '@fliwright/cli/run';

export type TestAppFinish = 'reset-home' | 'keep-alive' | 'stop-app';

/** Only a managed launch owns app termination. Fixture runs own their entire lifecycle. */
export type TestRunStrategy =
  | { start: 'attach'; finish: 'reset-home' | 'keep-alive'; homeRoute: string }
  | { start: 'build-install'; finish: TestAppFinish; homeRoute: string; deviceId: string; target?: string; flutterArgs?: string[] }
  | { start: 'fixture'; deviceId?: string };

export interface RunParams {
  workspaceRoot: vscode.Uri;
  testFile?: vscode.Uri;
  vmServiceUrl?: string;
  strategy?: TestRunStrategy;
  onRetainedApp?: (app: RetainedRunApp) => void;
  failureContextDir: vscode.Uri;
  testNamePattern?: string;
  runsRoot?: string;
  runId?: string;
  signal?: AbortSignal;
  configPath?: string;
  onOutput?: (chunk: string, stream: 'stdout' | 'stderr') => void;
  onDiagnosticProgress?: (progress: TestDiagnosticProgress) => void;
  onTestProgress?: (progress: TestProgress) => void;
}

export interface TestRunner {
  run(params: RunParams): Promise<RunResult>;
}
