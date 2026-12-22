import { afterEach, expect, it, vi } from 'vitest';
import { DeviceDiscovery } from '@fliwright/devices';
import { ConnectionHost } from '../src/session/ConnectionHost.js';

const pathForPid = vi.hoisted(() => vi.fn<(pid: string) => string>());
vi.mock('node:child_process', async importOriginal => {
  const original = await importOriginal<typeof import('node:child_process')>();
  return { ...original, execFile: (file: string, args: string[], _options: unknown, callback: (error: null, stdout: string, stderr: string) => void) => {
    if (file === '/usr/bin/plutil') return callback(null, 'dev.example.app\n', '');
    if (file === '/usr/bin/dns-sd') return callback(null, String.raw`
dev\.example\.app._dartVmService._tcp SRV 0 0 4321 Mac.local.
dev\.example\.app._dartVmService._tcp TXT "authCode=abc="
dev\.example\.app\032(2)._dartVmService._tcp SRV 0 0 4322 Mac.local.
dev\.example\.app\032(2)._dartVmService._tcp TXT "authCode=xyz="`, '');
    if (file === '/usr/sbin/lsof') return callback(null, 'p11\nn127.0.0.1:4321\np33\nn127.0.0.1:4322\n', '');
    if (file !== '/bin/ps') throw Error('Unexpected subprocess');
    callback(null, pathForPid(args[args.indexOf('-p') + 1]), '');
  } };
});
const first = '11111111-1111-4111-A111-111111111111';
const second = '22222222-2222-4222-A222-222222222222';
function fixture(url = 'ws://127.0.0.1:1234/ws') {
  vi.stubGlobal('process', Object.create(process, { platform: {value:'darwin'} }));
  const scan = vi.spyOn(DeviceDiscovery.prototype, 'scan').mockResolvedValue({
    devices: [first, second].map((id, index) => ({ id, name: `Phone ${index}`, kind: 'simulator', state: 'online', platform: 'ios', osVersion: '26.5' })),
    scannedAt: '2026-01-01T00:00:00Z', diagnostics: [],
  });
  pathForPid.mockImplementation(pid => `/Users/test/Library/Developer/CoreSimulator/Devices/${pid === '22' ? second : first}/data/Containers/Bundle/Application/ABC/Runner.app/Runner\n`);
  const driver = { connected: true, operatingSystem: 'ios', connect: vi.fn(), dispose: vi.fn(async () => {}), sendRequest: vi.fn(async () => ({pid:22})) };
  const host = new ConnectionHost({ cwd:'/tmp', vmUrl:url, resolveVmUrl: async options => options.cliFlag ?? url, driverFactory: () => (driver.connect.mock.calls.length ? { ...driver, connected: true } : driver) as never });
  return { host, driver, scan };
}
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); pathForPid.mockReset(); });

it('binds a URL-only session to the actual simulator process and resolves again on reconnect', async () => {
  const { host, driver } = fixture();
  try {
    await host.open();
    expect(host.status()).toMatchObject({deviceId:second, deviceName:'Phone 1', osVersion:'26.5', platform:'ios'});
    driver.sendRequest.mockResolvedValue({pid:11});
    await host.reconnect();
    expect(host.status()).toMatchObject({deviceId:first, deviceName:'Phone 0'});
    pathForPid.mockReturnValue('/Applications/Example.app/Example');
    await host.reconnect();
    expect(host.status()).not.toHaveProperty('deviceId');
  } finally { await host.close(); }
});

it('keeps remote VM connections independent of local simulator PIDs', async () => {
  const { host, scan } = fixture('ws://remote.invalid:1234/ws');
  try {
    await host.open();
    expect(host.status()).toMatchObject({connected:true});
    expect(host.status()).not.toHaveProperty('deviceId');
    expect(scan).not.toHaveBeenCalled();
    expect(pathForPid).not.toHaveBeenCalled();
  } finally { await host.close(); }
});

it('recovers an idle simulator session only on the matching device after the VM moves', async () => {
  const { host, driver } = fixture();
  try {
    await host.open();
    driver.connected = false;
    await host.recoverSimulator();
    expect(host.status().connected).toBe(false);
    pathForPid.mockReturnValue(`/Users/test/Library/Developer/CoreSimulator/Devices/${second}/data/Containers/Bundle/Application/NEW/Runner.app/Runner`);
    driver.sendRequest.mockResolvedValue({pid:33});
    await host.recoverSimulator();
    expect(host.status().connected).toBe(false); // Multiple matching listeners are ambiguous.
    pathForPid.mockImplementation(pid => `/Users/test/Library/Developer/CoreSimulator/Devices/${pid === '33' ? second : first}/data/Containers/Bundle/Application/NEW/Runner.app/Runner`);
    await Promise.all([host.recoverSimulator(), host.recoverSimulator()]);
    expect(host.status()).toMatchObject({deviceId:second, connected:true, endpoint:'ws://127.0.0.1:4322/xyz=/ws'});
    expect(driver.connect).toHaveBeenCalledTimes(2);
  } finally { await host.close(); }
});
