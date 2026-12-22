import assert from 'node:assert/strict';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { lstat, mkdtemp, readdir, rm } from 'node:fs/promises';
const contents = join(process.argv[2], 'Contents');
for (const path of ['Helpers/node', 'Resources/Node-LICENSE']) {
  await assert.rejects(lstat(join(contents, path)), { code: 'ENOENT' }, `Studio must not bundle ${path}`);
}
// Measure unpacked bytes, including the executable, resources and code signature.
let bytes = 0;
for (const entry of await readdir(contents, { recursive: true, withFileTypes: true })) {
  if (entry.isFile()) bytes += (await lstat(join(entry.parentPath, entry.name))).size;
}
console.log(`Studio bundle: ${(bytes / 1e6).toFixed(1)} MB`);
assert.ok(bytes < 50_000_000, 'Studio.app must stay below 50 MB unpacked');
const root = await mkdtemp('/tmp/studio-server-');
const command = async action => {
  const { stdout } = await promisify(execFile)(process.execPath,
    [join(contents,'Resources/server/dist/index.js'),'server',action,'--json'],
    {env: {...process.env, PATH: '', FLIWRIGHT_SERVER_DIR: root}});
  return JSON.parse(stdout).data;
};
try {
  const [one, two] = await Promise.all([command('start'), command('start')]);
  assert.ok(one.instanceId);
  assert.equal(one.instanceId, two.instanceId);
  assert.equal((await command('status')).instanceId, one.instanceId);
  const { connectSharedServer } = await import(pathToFileURL(join(contents, 'Resources/server/dist/session/shared/client.js')));
  const { client, hello } = await connectSharedServer(root, false);
  try {
    assert.equal(hello.instanceId, one.instanceId);
    for (const method of ['simulators.boot', 'simulators.shutdown', 'simulators.delete']) {
      assert.ok(hello.capabilities.includes(method));
      await assert.rejects(client.call(method, {}), { code: 'INVALID_INPUT' });
    }
    const inventory = await client.call('simulators.list');
    assert.ok(Array.isArray(inventory.devices) && inventory.devices.every(device => device.kind === 'simulator'));
    assert.ok(Array.isArray(inventory.diagnostics));
  } finally { client.close(); }
  assert.equal((await command('stop')).state,'stopped');
} finally { await rm(root,{recursive:true,force:true}); }
