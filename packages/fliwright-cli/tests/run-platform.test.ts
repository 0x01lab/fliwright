import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { DeviceDiscovery, type DiscoveredDevice } from '@fliwright/devices';
import { collectRunSelection, resolveRunTarget, selectRunDevice } from '../src/RunPlatform.js';
import { collectTestCases } from '../src/catalog.js';
import { executeCli } from '../src/index.js';
import * as discovery from '../src/vm-discovery.js';

const launch = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', async original => ({ ...await original<object>(), execFile: launch }));
const ios: DiscoveredDevice = { id: 'ios-sim', state: 'online', platform: 'ios', kind: 'simulator', name: 'iPhone' };
const android: DiscoveredDevice = { id: 'emulator-5554', state: 'online', platform: 'android', kind: 'simulator', name: 'Pixel', avdName: 'Pixel' };
const avd: DiscoveredDevice = { ...android, id: 'avd:Pixel', state: 'shutdown' };
const inventory = (...devices: DiscoveredDevice[]) => ({ devices, scannedAt: '', diagnostics: [] });
afterEach(() => { vi.restoreAllMocks(); launch.mockReset(); });

it('reuses online devices and never starts a simulator for portable tests or a conflicting ID', async () => {
  const phone = { ...ios, id: 'physical-phone', kind: 'physical' as const };
  vi.spyOn(DeviceDiscovery.prototype, 'scan').mockResolvedValue(inventory(phone, avd, ios));
  expect(await selectRunDevice('ios', phone.id)).toBe(phone.id);
  expect(await selectRunDevice()).toBe(ios.id);
  expect(await selectRunDevice('ios')).toBe(ios.id);
  await expect(selectRunDevice('android', ios.id)).rejects.toThrow(/requires android/);
  vi.mocked(DeviceDiscovery.prototype.scan).mockResolvedValue(inventory(phone, avd));
  expect(await selectRunDevice()).toBeUndefined();
  vi.mocked(DeviceDiscovery.prototype.scan).mockResolvedValue(inventory(ios, android));
  expect(await selectRunDevice('android')).toBe(android.id);
  expect(launch).not.toHaveBeenCalled();
});

it('boots only the requested platform and waits for the selected AVD serial', async () => {
  vi.spyOn(DeviceDiscovery.prototype, 'scan').mockResolvedValueOnce(inventory(ios, avd))
    .mockResolvedValueOnce(inventory({ ...android, id: 'other', avdName: 'other' }, android))
    .mockResolvedValueOnce(inventory(android, { ...ios, state: 'shutdown' }));
  launch.mockImplementation((_bin, _args, _options, done) => done(null, { stdout: '1\n' }));
  expect(await selectRunDevice('android')).toBe(android.id);
  expect(launch).toHaveBeenCalledWith('flutter', ['emulators', '--launch', 'Pixel'], expect.anything(), expect.any(Function));
  expect(launch).toHaveBeenCalledWith(expect.any(String), ['-s', android.id, 'shell', 'getprop', 'sys.boot_completed'], expect.anything(), expect.any(Function));
  expect(await selectRunDevice('ios')).toBe(ios.id);
  expect(launch).toHaveBeenCalledWith('xcrun', ['simctl', 'bootstatus', ios.id, '-b'], expect.anything(), expect.any(Function));
});

it('reserves global setup and teardown for the actual run', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'platform-global-setup-'));
  const log = join(cwd, 'calls');
  try {
    await symlink(resolve('node_modules'), join(cwd, 'node_modules'));
    await writeFile(join(cwd, 'vitest.config.mjs'), `export default { test: { globalSetup: './setup.mjs' } };`);
    await writeFile(join(cwd, 'setup.mjs'), `
      import { appendFileSync } from 'node:fs';
      export default function setup() {
        appendFileSync(${JSON.stringify(log)}, 'init ');
        return () => appendFileSync(${JSON.stringify(log)}, 'done');
      }`);
    await writeFile(join(cwd, 'portable.test.ts'), `
      import { test } from 'vitest';
      import { appendFileSync } from 'node:fs';
      test('one', () => appendFileSync(${JSON.stringify(log)}, 'body '));`);
    const result = await executeCli(['run', '--cwd', cwd, '--test', 'portable.test.ts', '--self-managed-app', '--json']);
    expect(result.exitCode, result.stdout).toBe(0);
    expect(await readFile(log, 'utf8')).toBe('init body done');
  } finally { await rm(cwd, { recursive: true, force: true }); }
}, 30000);

it('plans actual Vitest cases with scenario, skip, generated and exact selections before launch', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'platform-selection-'));
  const testPattern = 'platform.test.mjs';
  try {
    await symlink(resolve('node_modules'), join(cwd, 'node_modules'));
    await writeFile(join(cwd, testPattern), `
      import { createFliwrightTest } from '@fliwright/vitest';
      const test = createFliwrightTest({vmServiceUrl: '', scenarios: { ready: { name: 'ready', layers: [] } }});
      test.platform('ios')('apple', () => {});
      test.scenario('ready').platform('android').for([1])('phone %i', {meta:{fliwrightDescription:'Phone'}}, () => {});
      test.platform('ios').skip('phone disabled', () => {});
      test('portable', () => {});
    `);
    const files = await collectTestCases({ cwd, patterns: [testPattern] });
    expect(files[0]?.errors).toEqual([]);
    const cases = files[0]!.cases;
    expect(cases.map(item => item.platform)).toEqual(['ios', 'android', 'ios', undefined]);
    expect(cases[1]?.description).toBe('Phone');
    await expect(collectRunSelection({ cwd, testPattern })).rejects.toThrow(/both iOS and Android/);
    expect((await collectRunSelection({ cwd, testPattern, testName: 'phone' })).platform).toBe('android');
    expect((await collectRunSelection({ cwd, testPattern, caseSelection: cases[0] })).platform).toBe('ios');
    expect((await collectRunSelection({ cwd, testPattern, testName: 'portable' })).platform).toBeUndefined();
    vi.spyOn(DeviceDiscovery.prototype, 'scan').mockResolvedValue(inventory(ios));
    const skipped = await resolveRunTarget({ cwd, testPattern, testName: 'phone disabled', deviceId: ios.id });
    expect(skipped).toMatchObject({ selfManagedApp: true });
    const pinned = await executeCli(['run', '--cwd', cwd, '--test', testPattern, '--test-name', 'phone', '--vm-url', 'invalid', '--json']);
    expect(pinned.exitCode).not.toBe(0);
    expect(pinned.stdout).toContain('--vm-url has no ready android app');
    const vmUrl = 'ws://fixture.invalid/ws';
    const resolver = vi.spyOn(discovery, 'resolveVmUrl').mockResolvedValueOnce(vmUrl).mockResolvedValueOnce(null);
    const fixture = { cwd, testPattern, testName: 'phone', selfManagedApp: true, vmUrl, deviceId: 'remote' };
    expect(await resolveRunTarget(fixture)).toMatchObject({ vmUrl, deviceId: 'remote' });
    expect(resolver).toHaveBeenCalledWith(expect.objectContaining({ platform: 'android', pinCliFlag: true, verify: true }));
    await expect(resolveRunTarget({ ...fixture, deviceId: undefined })).rejects.toThrow(/no ready android/);
    expect(DeviceDiscovery.prototype.scan).not.toHaveBeenCalled();
    const run = await executeCli(['run', '--cwd', cwd, '--test', testPattern, '--test-name', 'phone', '--device-id', ios.id, '--json']);
    expect(run.exitCode).not.toBe(0);
    expect(run.stdout).toContain('requires android');
    expect(launch).not.toHaveBeenCalled();
  } finally { await rm(cwd, { recursive: true, force: true }); }
}, 60_000);
