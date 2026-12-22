import type * as vscode from 'vscode';
import { projectJob } from '../session/ProjectJob.js';
import type { RunResult, ScriptFileEntry } from '../types.js';

export interface ScriptRunParams {
  workspaceRoot: vscode.Uri;
  script: ScriptFileEntry;
  sessionId?: string;
  runsRoot?: string;
  runId?: string;
  signal?: AbortSignal;
  onOutput?: (chunk: string, stream: 'stdout' | 'stderr') => void;
}

export class ScriptRunner {
  run(params: ScriptRunParams) {
    return projectJob<RunResult>(params.workspaceRoot.fsPath, 'script', {
      editor:true, file: params.script.uri.fsPath,  runsRoot:params.runsRoot, runId:params.runId,
    },params);
  }
}
