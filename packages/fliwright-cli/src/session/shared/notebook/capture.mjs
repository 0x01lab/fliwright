import { lstat, mkdir, open, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

const profileFile = root => join(root, 'capture-profile.json');
async function optionalJSON(path) {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
export const profile = root => root && optionalJSON(profileFile(root));
const fields = ['deviceId', 'deviceName', 'platform', 'osVersion', 'viewportWidth', 'viewportHeight', 'captureScale', 'environment'];
const settings = source => Object.fromEntries(fields.filter(key => source[key] !== undefined).map(key => [key, source[key]]));
const matches = (expected, actual) => fields.every(key => expected[key] === undefined || isDeepStrictEqual(expected[key], actual?.[key]));

export async function configure(root, device, expected) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const file = profileFile(root), tmp = file + '.' + randomUUID();
  await writeFile(file + '.lock', '', { flag: 'wx', mode: 0o600 });
  try {
    const old = await profile(root);
    if (expected && old?.version !== expected.version) throw Error('CAPTURE_PROFILE_CHANGED');
    if (!expected && old?.deviceId === device.deviceId && old.deviceName === device.deviceName && old.osVersion === device.osVersion) return old;
    if (expected && old && !matches(old, device)) throw Error('CAPTURE_DEVICE_MISMATCH');
    const next = { ...settings(device), version: expected?.version ?? randomUUID() };
    await writeFile(tmp, JSON.stringify(next), { mode: 0o600 });
    await rename(tmp, file);
    return next;
  } finally { await unlink(file + '.lock'); }
}

export function dimensions(bytes) {
  if (bytes.length < 24 || bytes.toString('hex', 0, 8) !== '89504e470d0a1a0a' || bytes.toString('ascii', 12, 16) !== 'IHDR') return;
  const pixelWidth = bytes.readUInt32BE(16), pixelHeight = bytes.readUInt32BE(20);
  if (pixelWidth && pixelHeight && pixelWidth * pixelHeight <= 100_000_000) return { pixelWidth, pixelHeight };
}

export async function imageSize(path) {
  if (!(await lstat(path).catch(() => undefined))?.isFile()) return;
  const handle = await open(path, 'r');
  try { return dimensions((await handle.read(Buffer.alloc(24), 0, 24, 0)).buffer); }
  finally { await handle.close(); }
}

export async function importCapture(root, map, path, png, image) {
  const size = dimensions(png);
  const actual = await optionalJSON(path + '.capture.json');
  const current = await profile(root);
  const expected = map.captureProfile ?? current;
  if (!actual && !expected) return size;
  if (!actual || !size || actual.kind !== 'viewport' || actual.sha256 + '.png' !== image ||
      actual.pixelWidth !== size.pixelWidth || actual.pixelHeight !== size.pixelHeight ||
      ![actual.viewportWidth, actual.viewportHeight, actual.captureScale, actual.capturedAt].every(n => Number.isFinite(n) && n > 0) ||
      Math.abs(actual.viewportWidth * actual.captureScale - size.pixelWidth) > 1 ||
      Math.abs(actual.viewportHeight * actual.captureScale - size.pixelHeight) > 1) throw Error('CAPTURE_INVALID: use an original app screenshot with matching metadata');
  if (!actual.deviceId || !actual.platform || !actual.deviceName) {
    if (expected) throw Error('CAPTURE_DEVICE_UNKNOWN: open a session with the project capture device');
    return size;
  }
  if (expected && !matches(expected, actual)) throw Error(`CAPTURE_DEVICE_MISMATCH: expected ${expected.deviceName} ${expected.viewportWidth ?? '?'}×${expected.viewportHeight ?? '?'}, received ${actual.deviceName} ${actual.viewportWidth}×${actual.viewportHeight}`);
  if (root) {
    if (current?.version === expected?.version && current && !matches(current, actual)) throw Error('CAPTURE_DEVICE_MISMATCH');
    const pinned = current?.version === expected?.version ? current : expected;
    const enrich = !pinned?.viewportWidth || (!pinned.environment && actual.environment);
    map.captureProfile = enrich ? await configure(root, actual, pinned ?? {}) : pinned;
  }
  return { ...size, ...settings(actual), capturedAt: actual.capturedAt, kind: 'viewport' };
}

// Only project the image. Navigation, transitions and visit history remain scoped to one notebook.
export async function previews(root, map, selected) {
  const candidates = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const directory = join(root, entry.name);
    const file = join(directory, 'map.json');
    if (!(await lstat(file).catch(() => undefined))?.isFile()) continue;
    const batch = await optionalJSON(file).catch(() => undefined);
    if (batch?.scenario !== map.scenario || batch.captureProfile?.version !== selected.version || !Array.isArray(batch.visits)) continue;
    if (map.origin === 'source' && batch.revision !== map.revision) continue;
    for (const visit of batch.visits) {
      if (!matches(selected, visit.capture) || !/^[a-f0-9]{64}\.png$/.test(visit.image)) continue;
      candidates.push({ location: visit.location, title: visit.title, directory, image: visit.image, capture: visit.capture, visit: visit.id });
    }
  }
  const latest = new Map();
  candidates.sort((a,b) => b.capture.capturedAt - a.capture.capturedAt || b.visit.localeCompare(a.visit) || b.directory.localeCompare(a.directory));
  for (const item of candidates) {
    if (latest.has(item.location)) continue;
    const size = await imageSize(join(item.directory, item.image));
    if (size && size.pixelWidth === item.capture.pixelWidth && size.pixelHeight === item.capture.pixelHeight) latest.set(item.location, item);
  }
  return [...latest.values()];
}
