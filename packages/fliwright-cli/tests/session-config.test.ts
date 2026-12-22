import { describe, expect, it, vi } from 'vitest';
import { FliwrightDriver, Locator, SnapshotStore } from '@fliwright/core';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { mkdtemp, writeFile } from 'node:fs/promises';
const createWorkspace = () => mkdtemp('/tmp/fw-session-');
const writeText = (root:string,file:string,content:string) => writeFile(join(root,file),content);
import { connectAppSession } from '../src/capabilities/session.js';

describe('session Worker configuration',()=>{
  it('reports config initialization failures and allows reconnecting after the config is repaired', async () => {
    const root = await createWorkspace();
    const connect = vi.spyOn(FliwrightDriver.prototype, 'connect').mockResolvedValue(undefined);
    const handshake = vi.spyOn(FliwrightDriver.prototype, 'sendRequest').mockResolvedValue({ status: 'ok', compatible: true, initialized: true });
    const session = { connect: (vmUrl:string) => connectAppSession({cwd:root,vmUrl}) };
    try {
      await writeText(root, 'fliwright.config.ts', `import { readFileSync } from 'node:fs';
        readFileSync(new URL('./missing-mock.json', import.meta.url), 'utf8');
        export default {};`);

      await expect(session.connect('ws://127.0.0.1:8181/ws')).rejects.toThrow(/ENOENT.*missing-mock\.json/);
      expect(connect).not.toHaveBeenCalled();


      await writeText(root, 'fliwright.config.ts', 'export default {};');
      const app = await session.connect('ws://127.0.0.1:8181/ws');
      await app.driver.dispose();
      expect(connect).toHaveBeenCalledOnce();
    } finally {


      connect.mockRestore();
      handshake.mockRestore();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('uses the workspace cache for healing through the connected driver', async () => {
    const root = await createWorkspace();
    const connect = vi.spyOn(FliwrightDriver.prototype, 'connect').mockResolvedValue(undefined);
    const handshake = vi.spyOn(FliwrightDriver.prototype, 'sendRequest').mockResolvedValue({ status: 'ok', compatible: true, initialized: true });
    const session = { connect: (vmUrl:string) => connectAppSession({cwd:root,vmUrl}) };
    try {
      await writeText(root, 'fliwright.config.ts', "export default { cacheRoot: 'custom-cache' };");
      const app = await session.connect('ws://127.0.0.1:8181/ws');
      const snapshot = { type: 'TextButton', parentType: 'Column', adjacentText: [],
        rect: { x: 0, y: 0, width: 10, height: 10 }, callbackNames: [] };
      await app.driver.healing.recordSuccess(new Locator('key=submit', async () => ({})), 'session', async () => snapshot);
      await app.driver.dispose();
      expect(new SnapshotStore(join(root, 'custom-cache/healing')).load('session', 'key=submit')).toEqual(snapshot);
    } finally {

      connect.mockRestore();
      handshake.mockRestore();
      await rm(root, { recursive: true, force: true });
    }
  });

});
