import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as vscode from 'vscode';
import { sharedJob, sharedOperation } from '@fliwright/cli/run';
import type { RunParams } from '../runner/TestRunner.js';

function serverEntry() {
  if (vscode.workspace.isTrusted === false) throw new Error('Trust the workspace before running a project task.');
  return import.meta.url.endsWith('.ts') ? undefined : fileURLToPath(new URL('./local/dist/session/server.js',import.meta.url));
}

export function projectOperation<T>(cwd: string, method: Parameters<typeof sharedOperation>[0], input: Record<string, unknown>, signal = AbortSignal.timeout(90000)) {
  return sharedOperation(method,input,{cwd,requestId:randomUUID(),signal},serverEntry()) as Promise<T>;
}

export function projectJob<T>(cwd: string, kind: string, input: Record<string, unknown>, params: Partial<RunParams> = {}) {
  const entry = serverEntry();
  const {onHomeReset,onTestProgress,onDiagnosticProgress,onRetainedApp,onOutput} = params;
  return sharedJob(kind,input,{cwd,session:params.sessionId,requestId:randomUUID(),signal:params.signal ?? new AbortController().signal},
    {entry,onHomeReset,onTestProgress,onDiagnosticProgress,onRetainedApp,onOutput}) as Promise<T>;
}
