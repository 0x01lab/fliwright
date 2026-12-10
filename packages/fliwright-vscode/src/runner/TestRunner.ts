import type * as vscode from 'vscode';
import type { RunResult } from '../types.js';
import type { TestDiagnosticProgress } from '@fliwright/core';
import type { TestProgress } from '@fliwright/cli/run';

export interface RunParams {
  workspaceRoot: vscode.Uri;
  testFile?: vscode.Uri;
  vmServiceUrl?: string;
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
