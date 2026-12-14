import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const [project, vmUrl] = process.argv.slice(2);
assert.ok(project && vmUrl, 'Pass the fixture project directory and its VM Service WebSocket URL.');
const cli = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const run = () => JSON.parse(execFileSync(process.execPath, [
  cli, 'app', 'discover', '--mode', 'blackbox', '--include-screenshot',
  '--cwd', project, '--vm-url', vmUrl, '--json',
], { encoding: 'utf8', timeout: 20_000, env: { ...process.env, FLIWRIGHT_SESSION: '' } }));

const first = run();
const second = run();
assert.equal(first.ok, true);
assert.equal(second.ok, true);
assert.equal(first.data.views.length, 2);
assert.equal(new Set(first.data.views.map(view => view.viewId)).size, 2);
assert.deepEqual(second.data.views, first.data.views);
assert.notEqual(second.data.frameId, first.data.frameId);
assert.equal(second.data.overlay.pendingCount, first.data.overlay.pendingCount);
assert.deepEqual(second.data.overlay.observedChangeIds, first.data.overlay.observedChangeIds);
assert.equal(second.data.overlay.newPendingCount, 0);
assert.equal(second.data.screenshotStatus, 'frame-unavailable');
assert.equal(second.data.overlay.screenshot, undefined);

for (const [key, width, height, x, y] of [
  ['left-control', 420, 330, 20, 30],
  ['right-control', 620, 450, 90, 110],
]) {
  const view = second.data.views.find(entry => entry.targets.some(target => target.key === key));
  assert.ok(view, `Missing view for ${key}`);
  assert.deepEqual(view.viewport, { x: 0, y: 0, width, height });
  assert.deepEqual(view.targets.map(target => target.key), [key]);
  const [target] = view.targets;
  assert.deepEqual(target.bounds, { x, y, width: 120, height: 52 });
  assert.deepEqual(target.visibleRegion, target.bounds);
  assert.deepEqual(target.hitPoint, { x: x + 60, y: y + 26 });
  assert.equal(target.actions.find(action => action.kind === 'tap')?.availability, 'available');
}

console.log(`Validated ${second.data.views.length} native Flutter views with distinct viewports, hit points, and stable proposal IDs.`);
