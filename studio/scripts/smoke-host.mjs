import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';

const contents = join(process.argv[2], 'Contents');
const node = join(contents, 'Helpers/node');
assert.equal(process.execPath, realpathSync(node));
assert.equal(spawnSync('node', ['--version']).error?.code, 'ENOENT');
const [hello, welcome] = readFileSync(new URL('../contracts/ipc-v1.jsonl', import.meta.url), 'utf8').split('\n');
const directory = mkdtempSync('/tmp/studio-smoke-');
const path = join(directory, 'host.sock');
const child = spawn(node, [join(contents, 'Resources/host/dist/main.js'), '--socket', path], {
  cwd: directory, stdio: ['ignore', 'pipe', 'inherit'], env: { PATH: '' },
});
const closed = once(child, 'close');
const timeout = setTimeout(() => child.kill('SIGKILL'), 10000);
try {
  const ready = await Promise.race([once(child.stdout, 'data'), closed]);
  assert.match(String(ready[0]), /Studio Host ready/);
  const socket = connect(path);
  socket.end(`${hello}\n`);
  let output = '';
  for await (const chunk of socket.setEncoding('utf8')) output += chunk;
  const response = JSON.parse(output);
  assert.ok(response.result.instanceId);
  const expected = JSON.parse(welcome);
  expected.result.instanceId = response.result.instanceId;
  assert.deepEqual(response, expected);
  console.log(`Bundled Node ${process.version} ${process.arch}, empty PATH, host.hello v${response.result.protocolVersion} passed`);
} finally {
  child.kill();
  await closed;
  clearTimeout(timeout);
  rmSync(directory, { recursive: true, force: true });
}
