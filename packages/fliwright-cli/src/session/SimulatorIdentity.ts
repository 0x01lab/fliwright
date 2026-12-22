import { execFile } from 'node:child_process';
import { dirname, join } from 'node:path';
import { DeviceDiscovery } from '@fliwright/devices';
import type { AppSession } from '../capabilities/session.js';

function output(file: string, args: string[], signal?: AbortSignal) {
  return new Promise<string>((resolve, reject) => {
    execFile(file, args, { timeout: 1800, signal }, (error, stdout) => {
      // dns-sd streams updates until stopped. Only use complete records from this sample.
      if (error && !(file === '/usr/bin/dns-sd' && error.killed && !signal?.aborted)) reject(error);
      else resolve(stdout.trim());
    });
  });
}

async function processIdentity(pid: number, signal?: AbortSignal) {
  const executable = await output('/bin/ps', ['-p', String(pid), '-o', 'comm='], signal);
  const id = /\/CoreSimulator\/Devices\/([\da-f-]{36})\/data\/Containers\/Bundle\/Application\/[^/]+\/[^/]+\.app\/[^/]+$/i.exec(executable)?.[1];
  if (!id) return;
  const plist = join(dirname(executable), 'Info.plist');
  const bundle = await output('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', plist], signal).catch(() => undefined);
  return { id, bundle, pid };
}

// A forwarded URL can also point to a physical device. Never guess by model or screen size.
export async function simulatorIdentity({ driver, vmServiceUrl }: AppSession, signal?: AbortSignal) {
  if (process.platform !== 'darwin' || driver.operatingSystem !== 'ios') return;
  try {
    if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(vmServiceUrl).hostname)) return;
    const vm = await driver.sendRequest('getVM') as { pid?: number };
    if (!vm?.pid || !Number.isSafeInteger(vm.pid) || vm.pid < 1) return;
    const app = await processIdentity(vm.pid, signal);
    if (!app) return;
    const inventory = await new DeviceDiscovery().scan({ platforms: ['ios'], simulatorsOnly: true, timeoutMs: 2500, signal });
    const device = inventory.devices.find(item => item.id.toLowerCase() === app.id.toLowerCase() &&
      item.platform === 'ios' && item.kind === 'simulator' && item.state === 'online');
    if (device) return { app, deviceId: device.id, deviceName: device.name, osVersion: device.osVersion };
  } catch {
    // A VM-only session remains usable when host process or simulator information is unavailable.
    return;
  }
}

// Flutter publishes its VM via Bonjour. Several simulators can advertise the same bundle.
// Only connect after the local listener's process independently confirms the app and UDID.
export async function rediscoverSimulator(app: NonNullable<Awaited<ReturnType<typeof simulatorIdentity>>>['app'], signal: AbortSignal) {
  if (!app.bundle) return;
  const zone = await output('/usr/bin/dns-sd', ['-Z', '_dartVmService._tcp', 'local.'], signal);
  const ports = new Map<string, string>();
  const codes = new Map<string, string>();
  for (const line of zone.split('\n')) {
    const record = /^(\S+)\._dartVmService\._tcp\s+(SRV|TXT)\s+(.+)$/.exec(line);
    if (!record) continue;
    const [, instance, kind, value] = record;
    if (instance.replace(/\\032\(\d+\)$/, '').replaceAll('\\.', '.') !== app.bundle) continue;
    const port = /^\d+\s+\d+\s+(\d{1,5})\s/.exec(value)?.[1];
    const code = /"authCode=([\w=-]+)"/.exec(value)?.[1];
    if (kind === 'SRV' && port) ports.set(instance, port);
    if (kind === 'TXT' && code) codes.set(instance, code);
  }
  if (!ports.size || ports.size > 32) return;
  const listeners = await output('/usr/sbin/lsof', ['-nP', '-iTCP:' + [...ports.values()].join(','), '-sTCP:LISTEN', '-Fn'], signal);
  const matches = [];
  let pid = 0;
  for (const line of listeners.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1));
    const port = /^n127\.0\.0\.1:(\d+)$/.exec(line)?.[1];
    if (!port || !Number.isSafeInteger(pid) || pid <= 0) continue;
    const candidate = await processIdentity(pid, signal).catch(() => undefined);
    if (candidate?.id !== app.id || candidate.bundle !== app.bundle) continue;
    for (const [instance, advertised] of ports) {
      const code = codes.get(instance);
      if (port === advertised && code) matches.push({ pid, url: `ws://127.0.0.1:${port}/${code}/ws` });
    }
  }
  return matches.length === 1 ? matches[0] : undefined;
}
