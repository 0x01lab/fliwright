import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { resolveFliwrightProjectRoot } from '@fliwright/core';
import { DeviceDiscovery, type DevicePlatform, type DiscoveredDevice } from '@fliwright/devices';
import { defaultAdbPath, inspectDeviceLease } from '@fliwright/native';
import { collectTestCases } from './catalog.js';
import type { RunOptions } from './commands/run.js';
import { resolveProjectConfig } from './config.js';
import { resolveVmUrl } from './vm-discovery.js';

const execute = promisify(execFile);

/** Use Vitest's own filters and duplicate ordinals, including for generated cases. */
export async function collectRunSelection(options: RunOptions) {
  const cwd = resolveFliwrightProjectRoot(options.cwd);
  const config = await resolveProjectConfig(cwd, { defaultScenario: options.scenario ?? undefined });
  const pattern = options.testPattern ?? `${config.testDir}/**/*.test.ts`;
  const path = (isAbsolute(pattern) ? relative(cwd, pattern) : pattern).replaceAll('\\', '/');
  const glob = ['*', '?', '{', '['].some(token => path.includes(token));
  const file = !glob && await stat(resolve(cwd, path)).then(entry => entry.isFile(), () => false);
  const files = await collectTestCases({ cwd, config, deviceId: options.deviceId, patterns: glob || file ? [path] : [],
    filters: glob ? [] : [path], testName: options.testName, signal: options.signal });
  const selection = options.caseSelection;
  const cases = files.flatMap(file => file.cases).filter(item => !item.disabled && (!selection || (
    selection.caseId === item.caseId && selection.file === item.file && selection.duplicateIndex === item.duplicateIndex
    && JSON.stringify(selection.titlePath) === JSON.stringify(item.titlePath)
  )));
  const platforms = new Set(cases.flatMap(item => item.platform ? [item.platform] : []));
  if (platforms.size > 1) throw new Error('Selected tests require both iOS and Android. Run each platform separately with --test or --test-name.');
  const [platform] = platforms;
  const runnable = cases.length > 0 && files.every(file => !file.errors.length);
  return { cwd, config, platform, runnable, hasFiles: files.length > 0 };
}

async function bootSimulator(device: DiscoveredDevice, discovery: DeviceDiscovery, signal?: AbortSignal): Promise<string> {
  const deadline = AbortSignal.timeout(120_000);
  const bootSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  if (device.platform === 'ios') {
    await execute('xcrun', ['simctl', 'bootstatus', device.id, '-b'], { signal: bootSignal });
    return device.id;
  }
  if (!device.avdName) throw new Error('Cannot launch Android emulator without an AVD name.');
  await execute('flutter', ['emulators', '--launch', device.avdName], { signal: bootSignal });
  // A stopped avd:<name> is not a Flutter device ID. Wait for its own ADB serial.
  while (true) {
    const { devices } = await discovery.scan({ platforms: ['android'], signal: bootSignal });
    const ready = devices.find(entry => entry.state === 'online' && entry.avdName === device.avdName);
    if (ready) {
      const { stdout } = await execute(defaultAdbPath(), ['-s', ready.id, 'shell', 'getprop', 'sys.boot_completed'], { signal: bootSignal });
      if (stdout.trim() === '1') return ready.id;
    }
    await delay(1000, undefined, { signal: bootSignal });
  }
}

/** Only a platform declaration can trigger a simulator boot. Explicit IDs never fall back. */
export async function selectRunDevice(platform?: DevicePlatform, deviceId?: string, signal?: AbortSignal): Promise<string | undefined> {
  if (deviceId && !platform) return deviceId;
  const discovery = new DeviceDiscovery();
  const { devices } = await discovery.scan({ platforms: platform ? [platform] : undefined, signal });
  const candidates = devices.filter(device => {
    if (platform && device.platform !== platform) return false;
    if (!deviceId) return device.kind === 'simulator';
    return device.id === deviceId || (device.avdName && `avd:${device.avdName}` === deviceId);
  });
  const online = candidates.filter(device => device.state === 'online');
  const stopped = candidates.filter(device => device.kind === 'simulator' && device.state === 'shutdown');
  for (const device of [...online, ...(platform ? stopped : [])]) {
    const identity = device.avdName ? `avd:${device.avdName}` : device.id;
    const lease = await inspectDeviceLease({ platform: device.platform, deviceId: identity });
    signal?.throwIfAborted();
    if (lease.state !== 'available') continue;
    if (device.state === 'online') return device.id;
    return bootSimulator(device, discovery, signal);
  }
  if (platform) throw new Error(`Test requires ${platform}. ${deviceId ? `Device ${deviceId} is unavailable or incompatible.` : 'No available simulator found. Use --device-id for a physical device.'}`);
  return undefined;
}

/** Resolve the local target before starting Flutter. A supplied endpoint stays pinned. */
export async function resolveRunTarget(options: RunOptions): Promise<Pick<RunOptions, 'vmUrl' | 'deviceId' | 'selfManagedApp'>> {
  const { cwd, config, platform, runnable, hasFiles } = await collectRunSelection(options);
  // Let Vitest report filtered/skipped cases and collection errors without starting an app.
  if (!runnable) return hasFiles ? { selfManagedApp: true } : {};
  const native = config.native?.enabled ? config.native : undefined;
  if (platform && native && native.platform !== platform) throw new Error(`Test requires ${platform}, native configuration specifies ${native.platform}.`);
  const deviceId = options.deviceId ?? (platform ? native?.deviceId : undefined);
  if (options.vmUrl && (!options.selfManagedApp || platform)) {
    const vmUrl = await resolveVmUrl({ cwd, cliFlag: options.vmUrl, pinCliFlag: true, platform, verify: true, signal: options.signal });
    if (!vmUrl) throw new Error(`The specified --vm-url has no ready ${platform ?? 'Flutter'} app with a compatible bridge.`);
    return { vmUrl, ...(options.selfManagedApp && { deviceId }) };
  }
  if (deviceId || options.selfManagedApp) {
    if (!platform) return { deviceId };
    return { deviceId: await selectRunDevice(platform, deviceId, options.signal) };
  }
  const vmUrl = await resolveVmUrl({ cwd, configUrl: config.vmServiceUrl, platform, verify: true, signal: options.signal });
  if (vmUrl) return { vmUrl };
  return { deviceId: await selectRunDevice(platform, undefined, options.signal) };
}
