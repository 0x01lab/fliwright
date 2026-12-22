import { expect, it } from 'vitest';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppLifecycle } from '../src/app-lifecycle.js';
import type { Project } from '../src/projects.js';

it.skipIf(process.platform === 'win32')('owns a launch and its private history without loading a CLI runtime', async () => {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'fw-server-app-')));
  const project: Project = { cwd, projectId: 'p', projectHandle: 'handle', permissions: ['execute', 'observe'], mode: 'blackbox', revision: 'r', expiresAt: new Date(Date.now() + 60000).toISOString() };
  const apps = new AppLifecycle(async () => false);
  const bin = join(cwd, '.fvm/flutter_sdk/bin');
  try {
    await mkdir(bin, { recursive: true });
    await mkdir(join(cwd, '.vscode'));
    await writeFile(join(cwd, '.vscode/launch.json'), '{"configurations":[{"type":"dart","request":"launch","name":"Demo"}]}');
    await writeFile(join(bin, 'flutter'), '#!/bin/sh\necho "[build] Resolving dependencies"\necho "failed to compile" >&2\nexit 1\n', { mode: 0o700 });
    const { runId } = await apps.launch(project, { projectHandle: 'handle', operationId: 'start', deviceId: 'phone', configuration: 'Demo' });
    await expect.poll(() => apps.activeCount).toBe(0);
    expect(apps.list(project).items[0].state).toBe('failed');
    const query = { projectHandle: 'handle', runId };
    expect(apps.logs(project, query).items.map(line => line.text)).toEqual(expect.arrayContaining(['[build] Resolving dependencies', 'failed to compile', 'Failed']));
    expect(() => apps.logs({ ...project, projectId: 'other' }, query)).toThrow('APP_UNAVAILABLE');
    expect(() => apps.logs({ ...project, runtimeRoot: 'different' }, query)).toThrow('APP_UNAVAILABLE');
  } finally { await rm(cwd, { recursive: true, force: true }); }
});
