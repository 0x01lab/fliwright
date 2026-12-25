import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { projectOperation } from './session/ProjectJob.js';
import { defineConfig, resolveLoadedProjectConfig, type FliwrightCliConfig } from '@fliwright/cli';
import type { FliwrightProjectConfig } from '@fliwright/core';
import * as vscode from 'vscode';

const projects = new Map<string, Promise<FliwrightCliConfig>>();

/** Share project imports between editor views; apply environment overrides at every boundary. */
export async function loadWorkspaceProjectConfig(
  root: vscode.Uri,
  explicit: Partial<FliwrightProjectConfig> = {},
): Promise<ReturnType<typeof resolveLoadedProjectConfig>> {
  return resolveLoadedProjectConfig(root.fsPath, await loadWorkspaceAuthoredConfig(root), explicit);
}

/** Read declarations owned by this folder, independently of a runner's environment snapshot. */
export async function loadWorkspaceAuthoredConfig(root: vscode.Uri): Promise<FliwrightCliConfig> {
  if (!vscode.workspace.isTrusted || !existsSync(join(root.fsPath, 'fliwright.config.ts'))) return defineConfig();
  const key = root.fsPath;
  for (;;) {
    let pending = projects.get(key);
    if (!pending) {
      pending = projectOperation<FliwrightCliConfig>(key, 'project.config', {});
      projects.set(key, pending);
    }
    let project: FliwrightCliConfig;
    try {
      project = await pending;
    } catch (error) {
      if (projects.get(key) !== pending) continue;
      projects.delete(key);
      if ((error as {code?: string}).code === 'EXECUTION_UNAVAILABLE') {
        throw new Error('Found invalid project config. Check fliwright.config.ts and its imports.', { cause: error });
      }
      throw error;
    }
    // A file change may have overtaken this import. Join the replacement.
    if (projects.get(key) !== pending) continue;
    return project;
  }
}

/** Invalidate immediately on source changes, before debounced view refreshes can reuse stale settings. */
export function invalidateWorkspaceProjectConfig(root: vscode.Uri): void {
  projects.delete(root.fsPath);
}
