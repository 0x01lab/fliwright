import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const program = fileURLToPath(new URL('../../packages/fliwright-cli/dist/index.js', import.meta.url));
test('macOS distribution explains start and rejects invalid flags before installation', t => {
  const home = mkdtempSync(join(tmpdir(), 'mac-cloud-test-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const cli = (...args) => spawnSync(process.execPath, [program, 'cloud', ...args], { encoding: 'utf8', env: { HOME: home } });
  assert.match(cli('--help').stdout, /start/);
  for (const args of [['--port', '65536'], ['--port', '0'], ['--port', '1.5'], ['--gitlab','https://example.org'], ['--host','0.0.0.0']]) {
    assert.notEqual(cli('start', ...args).status, 0);
  }
  assert.equal(existsSync(join(home, '.fliwright')), false);
});

test('an occupied port fails before a new Cloud service is installed', { skip: process.platform !== 'darwin' || process.arch !== 'arm64' }, async t => {
  const { createServer } = await import('node:net');
  const listener = createServer();
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
  t.after(() => listener.close());
  const home = mkdtempSync(join(tmpdir(), 'mac-cloud-test-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, [program, 'cloud', 'start', '--port', String(listener.address().port)], { encoding: 'utf8', env: { HOME: home } });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /端口已被占用/);
  assert.equal(existsSync(join(home, 'Library/LaunchAgents')), false);
});
