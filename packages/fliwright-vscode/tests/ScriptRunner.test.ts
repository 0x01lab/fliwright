import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { afterEach } from 'vitest';
import { connectServer, openProject } from '@fliwright/client';

import { realpath } from 'node:fs/promises';
import { mkdir, symlink } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Uri } from 'vscode';
import { ScriptRunner } from '../src/scripts/ScriptRunner.js';
import { createWorkspace, readText, writeText } from './helpers/workspace.js';

async function openFixture(cwd: string) {
  const vm = spawn(process.execPath, [resolve('../fliwright-cli/tests/studio-robot-vm.mjs')], { cwd });
  const { url } = JSON.parse(String((await once(vm.stdout, 'data'))[0]));
  const { client } = (await connectServer(resolve('../fliwright-cli/dist/session/shared/server.js')))!;
  const projectHandle = await openProject(client, cwd, 'blackbox', ['observe','execute','control'], 'script test');
  const { sessionId } = await client.call<{sessionId:string}>('session.open', {projectHandle, target:{vmUrl:url}, operationId:'open'});
  afterEachFixture = async () => {
    try { await client.call('session.close', {projectHandle, sessionId, operationId:'close'}); }
    finally { client.close(); vm.kill(); }
  };
  return sessionId;
}
let afterEachFixture: (() => Promise<void>) | undefined;
afterEach(async () => { const cleanup = afterEachFixture; afterEachFixture = undefined; await cleanup?.(); });

describe('ScriptRunner', () => {
  it('runs a node script with VM Service environment variables and streamed output', async () => {
    const root = await createWorkspace();
    await writeText(root, '.fliwright/scripts/env.mjs', [
      'console.log(process.env.FLIWRIGHT_VM_SERVICE_URL);',
      'console.error(process.env.FLIWRIGHT_VM_URL);',
    ].join('\n'));

    const output: string[] = [];
    const result = await new ScriptRunner().run({
      workspaceRoot: Uri.file(root),
      script: {
        kind: 'scriptFile',
        uri: Uri.file(`${root}/.fliwright/scripts/env.mjs`),
        label: 'env.mjs',
      },
      sessionId: await openFixture(root),
      onOutput: (chunk, stream) => output.push(`${stream}:${chunk.trim()}`),
    });

    expect(result.passed).toBe(true);
    expect(result.totalTests).toBe(1);
    expect(result.stdout).toContain('[redacted]');
    expect(result.stderr).toContain('[redacted]');
    expect(output).toContain('stdout:[redacted]');
    expect(output).toContain('stderr:[redacted]');
  });

  it('waits for script completion before resolving so follow-up state sync can read final app state', async () => {
    const root = await createWorkspace();
    await writeText(root, '.fliwright/scripts/sync.mjs', [
      "import { writeFile } from 'node:fs/promises';",
      "await new Promise((resolve) => setTimeout(resolve, 50));",
      "await writeFile('.fliwright/script-state.txt', 'mock-state-ready');",
    ].join('\n'));

    const result = await new ScriptRunner().run({
      workspaceRoot: Uri.file(root),
      script: {
        kind: 'scriptFile',
        uri: Uri.file(`${root}/.fliwright/scripts/sync.mjs`),
        label: 'sync.mjs',
      },
    });

    expect(result.passed).toBe(true);
    await expect(readText(root, '.fliwright/script-state.txt')).resolves.toBe('mock-state-ready');
  });

  it('runs @fliwright/vitest scripts through the Vitest runner', async () => {
    const root = await createWorkspace();
    await writeText(root, 'package.json', JSON.stringify({ type: 'module' }));
    await mkdir(join(root, 'node_modules/@fliwright'), { recursive: true });
    await symlink(resolve('../fliwright-vitest'), join(root, 'node_modules/@fliwright/vitest'), 'dir');
    await writeText(root, '.fliwright/scripts/auto.mjs', [
      "import { script } from '@fliwright/vitest';",
      "script('auto', async () => {});",
    ].join('\n'));
    await writeText(root, 'node_modules/vitest/package.json', JSON.stringify({
      name: 'vitest',
      type: 'module',
      main: './vitest.mjs',
    }));
    await writeText(root, 'node_modules/vitest/vitest.mjs', [
      "import fs from 'node:fs';",
      "const configPath = process.argv[process.argv.indexOf('--config') + 1];",
      'const payload = {',
      '  cli: process.argv[1],',
      '  argv: process.argv.slice(2),',
      '  config: fs.readFileSync(configPath, "utf8"),',
      '  vmServiceUrl: process.env.FLIWRIGHT_VM_SERVICE_URL,',
      '  vmUrl: process.env.FLIWRIGHT_VM_URL,',
      '};',
      "const output = process.argv[process.argv.indexOf('--outputFile') + 1];",
      "fs.mkdirSync(new URL('.', 'file://' + output), { recursive: true });",
      'fs.writeFileSync(output, JSON.stringify({ success: true, numTotalTests: 1, numPassedTests: 1, numFailedTests: 0, testResults: [], probe: payload }));',
    ].join('\n'));

    const result = await new ScriptRunner().run({
      workspaceRoot: Uri.file(root),
      script: {
        kind: 'scriptFile',
        uri: Uri.file(`${root}/.fliwright/scripts/auto.mjs`),
        label: 'auto.mjs',
      },
      sessionId: await openFixture(root),
    });

    expect(result.passed).toBe(true);
    const payload = JSON.parse(result.stdout).probe;
    expect(payload.cli).toMatch(/node_modules[\\/]vitest[\\/]vitest\.mjs$/);
    expect(payload.argv).toEqual([
      'run',
      '.fliwright/scripts/auto.mjs',
      '--config',
      expect.stringMatching(/vitest\.config\.mjs$/),
      '--reporter=json',
      '--outputFile',
      expect.stringMatching(/vitest\.json$/),
      '--reporter',
      expect.stringMatching(/fliwright-vitest[\\/]dist[\\/]RecoveryReporter\.js$/),
      '--reporter',
      expect.stringMatching(/fliwright-test-progress-[^\\/]+[\\/]reporter\.mjs$/),
    ]);
    expect(payload.config).not.toContain("from 'vitest/config'");
    expect(payload.config).toMatch(/from "file:.*preset\.js"/);
    expect(payload.config).toContain(`root: ${JSON.stringify(await realpath(root))}`);
    expect(payload.config).toContain('include: [".fliwright/scripts/auto.mjs"]');
    expect(payload.config).toContain('maxWorkers: 1');
    expect(payload.config).toContain('isolate: false');
    expect(payload.config).toContain('fileParallelism: false');
    expect(payload.vmServiceUrl).toBe('[redacted]');
    expect(payload.vmUrl).toBe('[redacted]');
  });

  it('rejects scripts outside the selected project', async () => {
    const root = await createWorkspace();
    const other = await createWorkspace();
    await writeText(other, 'outside.mjs', 'process.exit(0)');
    await expect(new ScriptRunner().run({ workspaceRoot: Uri.file(root),
      script: { kind:'scriptFile',uri:Uri.file(join(other,'outside.mjs')),label:'outside' } })).rejects.toThrow(/project script/);
  });
});
