import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const scratch = mkdtempSync(join(tmpdir(), 'fliwright-discovery-'));
const worktree = join(scratch, 'app');
const runtime = join(scratch, 'runtime');
const cli = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const vmUrl = process.argv[2];
const git = (...args) => execFileSync('git', args, { cwd: worktree, encoding: 'utf8', env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
const gitState = () => ({ status: git('status', '--porcelain=v1', '-uall'), unstaged: git('diff', '--binary'),
  staged: git('diff', '--cached', '--binary'), index: readFileSync(join(worktree, '.git/index')), scratch: readFileSync(join(worktree, 'untracked.txt')) });

try {
  mkdirSync(worktree);
  git('init', '-q');
  writeFileSync(join(worktree, 'tracked.txt'), 'base\n');
  git('add', 'tracked.txt');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Fixture');
  writeFileSync(join(worktree, 'tracked.txt'), 'staged\n');
  git('add', 'tracked.txt');
  writeFileSync(join(worktree, 'tracked.txt'), 'unstaged\n');
  writeFileSync(join(worktree, 'untracked.txt'), 'keep\n');
  writeFileSync(join(worktree, 'fliwright.config.ts'), 'throw new Error("Blackbox discovery must not execute project config");\n');
  const before = gitState();
  const discover = (...args) => {
    const output = execFileSync(process.execPath, [cli, 'app', 'discover', '--mode', 'blackbox', '--vm-url', vmUrl, '--json', ...args], {
      cwd: worktree, encoding: 'utf8', timeout: 20000, env: { ...process.env, FLIWRIGHT_RUNTIME_ROOT: runtime, FLIWRIGHT_SESSION: '' },
    });
    const { ok, data } = JSON.parse(output);
    assert.equal(ok, true);
    return data;
  };
  const first = discover();
  const second = discover('--include-screenshot');
  const target = (data, key) => data.views.flatMap(view => view.targets).find(item => item.key === key);
  assert.deepEqual(target(first, 'drag').actions.map(action => action.kind), ['drag']);
  assert.deepEqual(target(first, 'nested').actions.map(action => action.kind), ['tap', 'long-press']);
  assert.equal(target(first, 'disabled').actions[0].reason, 'disabled');
  assert.equal(target(first, 'readonly').actions[0].reason, 'read-only');
  for (const key of ['amount', 'switch', 'slider', 'readonly']) {
    assert.equal(first.views.flatMap(view => view.targets).filter(item => item.identity.includes(key)).length, 1, key);
  }
  assert.ok(target(first, 'covered').hitPoint);
  assert.equal(target(first, 'canvas').actions[0].availability, 'unknown');
  assert.equal(target(first, 'item-99'), undefined);
  assert.notEqual(first.frameId, second.frameId);
  assert.deepEqual(first.views, second.views);
  assert.ok(first.overlay.pendingCount > 0);
  assert.equal(first.overlay.pendingCount, second.overlay.pendingCount);
  assert.equal(second.overlay.newPendingCount, 0);
  assert.deepEqual(first.overlay.observedChangeIds, second.overlay.observedChangeIds);
  assert.equal(second.overlay.screenshot?.frameId, second.frameId);
  assert.equal(second.overlay.screenshot?.viewId, second.views[0].viewId);
  assert.equal(readFileSync(second.overlay.screenshot.path).subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.deepEqual(gitState(), before);
  assert.equal(existsSync(join(worktree, '.fliwright')), false);
  const snapshot = JSON.parse(readFileSync(join(dirname(second.overlay.observationPath), 'overlay.json'), 'utf8'));
  assert.equal(snapshot.entries.length, second.overlay.pendingCount);
  assert.equal(new Set(snapshot.entries.map(entry => entry.change.id)).size, snapshot.entries.length);
  const evidenceDir = process.env.FLIWRIGHT_DISCOVERY_EVIDENCE;
  if (evidenceDir) {
    mkdirSync(evidenceDir, { recursive: true });
    const evidence = { ...second, overlay: { ...second.overlay, observationPath: 'discovery-observation.json',
      screenshot: { ...second.overlay.screenshot, path: 'discovery-frame.png' } } };
    writeFileSync(join(evidenceDir, 'discovery-observation.json'), `${JSON.stringify(evidence, null, 2)}\n`);
    writeFileSync(join(evidenceDir, 'discovery-frame.png'), readFileSync(second.overlay.screenshot.path));
  }
  console.log(`Live Flutter discovery: ${first.views.flatMap(view => view.targets).length} targets, ${first.overlay.pendingCount} pending, ${second.overlay.newPendingCount} duplicate proposals.`);
} finally { rmSync(scratch, { recursive: true, force: true }); }
