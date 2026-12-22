import { it, expect } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Uri } from 'vscode';
import { loadWorkspaceAuthoredConfig } from '../src/WorkspaceProjectConfig.js';

it('evaluates trusted configuration outside of the editor and shared server', async () => {
  const root = await mkdtemp(join(tmpdir(),'fw-editor-config-'));
  try {
    await writeFile(join(root,'fliwright.config.ts'), `import {writeFileSync} from 'node:fs';
      writeFileSync(${JSON.stringify(join(root,'pid'))}, String(process.pid));
      export default {testDir:'integration'};`);
    expect((await loadWorkspaceAuthoredConfig(Uri.file(root))).testDir).toBe('integration');
    const pid = Number(await readFile(join(root,'pid'),'utf8'));
    expect(pid).not.toBe(process.pid);
    await expect.poll(() => { try { process.kill(pid,0); return true; } catch { return false; } }).toBe(false);
  } finally { await rm(root,{recursive:true,force:true}); }
}, 15000);
