import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { LaunchLog } from './launch-log.js';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { RpcError } from '@fliwright/protocol';
import type { RunTool, Simulator } from './simulator-removal.js';
import type { SimulatorScan } from './simulators.js';

export type EmulatorDisplay = 'windowed' | 'embedded';
export type LaunchEmulator = (name: string, display?: EmulatorDisplay) => Promise<ChildProcess | void>;
type Scan = () => Promise<SimulatorScan>;

function androidTool(name: 'adb' | 'emulator') {
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT ||
    (process.platform === 'darwin' ? join(homedir(), 'Library', 'Android', 'sdk') : join(homedir(), 'Android', 'Sdk'));
  const path = join(sdk, name === 'adb' ? 'platform-tools' : 'emulator', name);
  return existsSync(path) ? path : name;
}

export function emulatorArguments(name: string, platform = process.platform, arch = process.arch, display: EmulatorDisplay = 'windowed') {
  const args = ['-avd', name];
  // On Apple Silicon automatic selection can use Lavapipe even with a Metal GPU.
  const appleSilicon = platform === 'darwin' && arch === 'arm64';
  if (appleSilicon) args.push('-gpu', 'host');
  if (appleSilicon || display === 'embedded') args.push('-grpc-use-token');
  if (display === 'embedded') args.push('-no-window');
  return args;
}

export const launchEmulator: LaunchEmulator = async (name, display) => {
  const child = spawn(androidTool('emulator'), emulatorArguments(name, process.platform, process.arch, display),
    { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  await once(child, 'spawn');
  child.unref();
  // The emulator outlives the boot operation and must not keep the server alive.
  for (const stream of [child.stdout, child.stderr]) {
    if ('unref' in stream && typeof stream.unref === 'function') stream.unref();
  }
  return child;
};

export function powerAction(device: Simulator) {
  if (device.kind !== 'simulator') return;
  if (device.platform === 'ios' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(device.id)) {
    if (device.state === 'shutdown') return 'boot';
    if (device.state === 'online') return 'shutdown';
  }
  if (device.platform === 'android' && device.avdName && /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(device.avdName)) {
    if (device.state === 'shutdown' && device.id === 'avd:' + device.avdName) return 'boot';
    if (device.state === 'online' && /^emulator-[0-9]+$/.test(device.id)) return 'shutdown';
  }
}

export async function changePower(
  action: 'boot' | 'shutdown', target: { id: string; avdName?: string }, scan: Scan, run: RunTool, launch: LaunchEmulator, log?: LaunchLog,
) {
  const matches = (await scan()).devices.filter(device => device.id === target.id);
  const device = matches[0];
  if (matches.length !== 1 || powerAction(device) !== action ||
      (action === 'shutdown' && device.avdName !== target.avdName)) throw new RpcError('SIMULATOR_CHANGED');

  let child: ChildProcess | void = undefined;
  try {
    if (device.platform === 'ios') {
      log?.append('Device', 'Starting iOS simulator');
      const output = await run('xcrun', ['simctl', action, device.id]);
      log?.append('simctl', output?.stdout);
      log?.append('simctl', output?.stderr);
    } else if (action === 'boot') {
      log?.append('Device', 'Starting Android emulator');
      child = await launch(device.avdName!);
    }
    else await run(androidTool('adb'), ['-s', device.id, 'emu', 'kill']);
  } catch (error) {
    log?.append('Error', (error as { stderr?: string }).stderr);
    throw new RpcError((error as NodeJS.ErrnoException).code === 'ENOENT' ? 'SIMULATOR_TOOL_MISSING' : 'SIMULATOR_TOOL_FAILED');
  }

  const readers = [child?.stdout, child?.stderr].flatMap(input => {
    if (!input) return [];
    const reader = createInterface({ input, crlfDelay: Infinity });
    reader.on('line', line => log?.append('Emulator', line));
    return [reader];
  });
  log?.append('Device', 'Waiting for simulator startup');
  try {
    // Android switches between avd:<name> and emulator-<port> across a power transition.
    const state = action === 'boot' ? 'online' : 'shutdown';
    const deadline = Date.now() + 90000;
    do {
      const current = (await scan()).devices.find(row => row.kind === 'simulator' && row.platform === device.platform &&
        row.state === state && (device.platform === 'ios' ? row.id === device.id : row.avdName === device.avdName));
      if (current) return { id: current.id, state };
      if (child && (child.signalCode || child.exitCode)) throw new RpcError('SIMULATOR_TOOL_FAILED');
      await delay(1000);
    } while (Date.now() < deadline);
    throw new RpcError('SIMULATOR_POWER_TIMEOUT');
  } finally {
    for (const reader of readers) reader.close();
    child?.stdout?.resume();
    child?.stderr?.resume();
  }
}
