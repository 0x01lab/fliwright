import assert from 'node:assert/strict';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
const server = process.argv[2];
const root = await mkdtemp('/tmp/studio-server-');
const command = async action => {
  const { stdout } = await promisify(execFile)(process.execPath,
    [join(server,'dist/index.js'),'server',action,'--json'],
    {env: {...process.env, PATH: '', FLIWRIGHT_SERVER_DIR: root}});
  return JSON.parse(stdout).data;
};
try {
  const [one, two] = await Promise.all([command('start'), command('start')]);
  assert.ok(one.instanceId);
  assert.equal(one.instanceId, two.instanceId);
  assert.equal((await command('status')).instanceId, one.instanceId);
  const { connectSharedServer } = await import(pathToFileURL(join(server, 'dist/session/shared/client.js')));
  const { client, hello } = await connectSharedServer(root, false);
  try {
    assert.equal(hello.instanceId, one.instanceId);
    const build = JSON.parse(await readFile(join(server, 'dist/server-version.json'), 'utf8'));
    assert.deepEqual(build, { version: hello.serverVersion, revision: hello.serverRevision, protocol: hello.protocolVersion });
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
