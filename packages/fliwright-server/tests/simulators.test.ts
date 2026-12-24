import { expect, it, vi } from 'vitest';
import { emulatorArguments } from '../src/simulator-power.js';
import { SimulatorInventory } from '../src/simulators.js';

it('shares pending scans, expires completed results and retries failures', async () => {
  vi.useFakeTimers();
  try {
    const scan = vi.fn(async () => ({ devices: [] }));
    const inventory = new SimulatorInventory(scan);
    const first = inventory.list();
    await Promise.all([first, inventory.list(true), inventory.list()]);
    await inventory.list();
    expect(scan).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5001);
    await inventory.list();
    expect(scan).toHaveBeenCalledTimes(2);
    scan.mockRejectedValueOnce(new Error('interrupted'));
    await expect(inventory.list(true)).rejects.toThrow('interrupted');
    await inventory.list();
    expect(scan).toHaveBeenCalledTimes(4);
  } finally { vi.useRealTimers(); }
});

const phone = { id: '00000000-0000-0000-0000-000000000001', name: 'Startup', kind: 'simulator', platform: 'ios', state: 'shutdown' };
const other = { ...phone, id: '00000000-0000-0000-0000-000000000002' };

it('issues removal tokens only for individual stopped targets and rechecks before each deletion', async () => {
  const devices = [phone, other, { ...phone, id: 'all' }, { ...phone, id: 'unavailable' },
    { ...phone, id: '00000000-0000-0000-0000-000000000003', state: 'online' },
    { ...phone, id: '00000000-0000-0000-0000-000000000004', kind: 'physical' }];
  const run = vi.fn(async () => {
    devices.shift();
    devices[0] = { ...other, state: 'online' };
  });
  const inventory = new SimulatorInventory(async () => ({ devices }), run);
  const listed = await inventory.list();
  expect(listed.devices.filter(d => d.removal).map(d => d.id)).toEqual([phone.id, other.id]);
  const targets = listed.devices.slice(0, 2).map(d => ({ id: d.id, token: d.removal!.token }));
  const request = { operationId: 'one', confirmed: true as const, targets };
  const result = await inventory.delete(request);
  expect(result.results).toEqual([{ id: phone.id, removed: true }, { id: other.id, removed: false, reason: 'SIMULATOR_CHANGED' }]);
  expect(run).toHaveBeenCalledExactlyOnceWith('xcrun', ['simctl', 'delete', phone.id]);
  expect((await inventory.list()).devices[0].state).toBe('online');
  expect(await inventory.delete(request)).toEqual(result);
  await expect(inventory.delete({ ...request, targets: targets.slice(1) })).rejects.toThrow('OPERATION_CONFLICT');
  expect(run).toHaveBeenCalledTimes(1);
});

it('rejects forged or stale tokens and reports failures independently', async () => {
  const run = vi.fn(async () => { throw new Error('tool failed'); });
  const inventory = new SimulatorInventory(async () => ({ devices: [phone, other] }), run);
  const listed = await inventory.list();
  const token = listed.devices[1].removal!.token;
  const result = await inventory.delete({ operationId: 'test', confirmed: true, targets: [{id:phone.id,token}, {id:other.id,token}] });
  expect(result.results.map(r => r.reason)).toEqual(['SIMULATOR_CHANGED', 'SIMULATOR_TOOL_FAILED']);
  expect(run).toHaveBeenCalledExactlyOnceWith('xcrun', ['simctl', 'delete', other.id]);
});

it('serializes deletion against readers and rejects competing batches', async () => {
  const devices = [phone];
  let finish!: () => void;
  const block = new Promise<void>(resolve => { finish = resolve; });
  const run = vi.fn(async () => { await block; devices.pop(); });
  const inventory = new SimulatorInventory(async () => ({ devices }), run);
  const token = (await inventory.list()).devices[0].removal!.token;
  const input = { operationId: 'first', confirmed: true as const, targets: [{ id: phone.id, token }] };
  const first = inventory.delete(input);
  const retry = inventory.delete(input);
  const read = inventory.list();
  await expect(inventory.delete({ ...input, operationId: 'second' })).rejects.toThrow('SERVER_BUSY');
  finish();
  expect(await first).toEqual(await retry);
  expect((await read).devices).toEqual([]);
  expect(run).toHaveBeenCalledTimes(1);
});

it('boots the selected UDID once, refreshes the inventory and protects against concurrent deletion', async () => {
  const target = { ...other };
  const run = vi.fn(async () => { target.state = 'online'; });
  const inventory = new SimulatorInventory(async () => ({ devices: [phone, target] }), run);
  const before = await inventory.list();
  expect(before.devices[1].canBoot).toBe(true);
  const request = { operationId: 'start', id: target.id };
  const first = inventory.boot(request);
  const repeat = inventory.boot(request);
  await expect(inventory.delete({ operationId: 'delete', confirmed: true,
    targets: [{ id: target.id, token: before.devices[1].removal!.token }] })).rejects.toThrow('SERVER_BUSY');
  expect(await first).toEqual({ id: target.id, state: 'online' });
  expect(await repeat).toEqual(await first);
  expect(run).toHaveBeenCalledExactlyOnceWith('xcrun', ['simctl', 'boot', target.id]);
  expect((await inventory.list()).devices[1]).toMatchObject({ canBoot: false, state: 'online' });
});

it('refuses to boot changed, ambiguous, missing, unavailable or physical targets', async () => {
  const run = vi.fn();
  for (const devices of [[], [phone, phone], [{ ...phone, kind: 'physical' }],
    [{ ...phone, state: 'online' }], [{ ...phone, state: 'unavailable' }]]) {
    const inventory = new SimulatorInventory(async () => ({ devices }), run);
    await expect(inventory.boot({ operationId: 'start', id: phone.id })).rejects.toThrow('SIMULATOR_CHANGED');
  }
  expect(run).not.toHaveBeenCalled();
});

it('shuts down only the selected online simulator and refreshes its power action', async () => {
  const target = { ...phone, state: 'online' };
  const run = vi.fn(async () => { target.state = 'shutdown'; });
  const inventory = new SimulatorInventory(async () => ({ devices: [target] }), run);
  expect((await inventory.list()).devices[0].canShutdown).toBe(true);
  expect(await inventory.shutdown({ operationId: 'stop', id: target.id })).toEqual({ id: target.id, state: 'shutdown' });
  expect(run).toHaveBeenCalledExactlyOnceWith('xcrun', ['simctl', 'shutdown', target.id]);
  await expect(inventory.shutdown({ operationId: 'again', id: target.id })).rejects.toThrow('SIMULATOR_CHANGED');
  expect((await inventory.list()).devices[0].canBoot).toBe(true);
});

it('checks current occupancy before shutdown and preserves completed operation receipts', async () => {
  const target = { ...phone, state: 'online' };
  const run = vi.fn(async () => { target.state = 'shutdown'; });
  const inventory = new SimulatorInventory(async () => ({ devices: [target] }), run);
  const input = { operationId: 'stop', id: target.id };
  let occupied = true;
  const check = async () => occupied ? [{ deviceId: target.id, activity: 'automation' as const }] : [];
  await expect(inventory.shutdown(input, check)).rejects.toThrow('DEVICE_BUSY');
  expect(run).not.toHaveBeenCalled();
  occupied = false;
  const retry = { ...input, operationId: 'retry' };
  await expect(inventory.shutdown(retry, check)).resolves.toMatchObject({ state: 'shutdown' });
  occupied = true;
  await expect(inventory.shutdown(retry, check)).resolves.toMatchObject({ state: 'shutdown' });
  expect(run).toHaveBeenCalledTimes(1);
});

it('tracks Android by AVD name across serial changes', async () => {
  const base = { platform: 'android', name: 'QA', avdName: 'QA', kind: 'simulator' };
  const stopped = { ...base, id: 'avd:QA', state: 'shutdown' };
  const online = { ...base, id: 'emulator-5554', state: 'online' };
  let device = stopped;
  const run = vi.fn(async () => { device = stopped; });
  const launch = vi.fn(async () => { device = online; });
  const inventory = new SimulatorInventory(async () => ({ devices: [device] }), run, launch);
  expect(await inventory.boot({ operationId: 'start', id: stopped.id })).toEqual({ id: online.id, state: 'online' });
  expect(launch).toHaveBeenCalledExactlyOnceWith('QA');
  await expect(inventory.boot({ operationId: 'start', id: stopped.id }, 'embedded')).rejects.toThrow('OPERATION_CONFLICT');
  await expect(inventory.shutdown({ operationId: 'reused', id: online.id, avdName: 'Other' })).rejects.toThrow('SIMULATOR_CHANGED');
  expect(run).not.toHaveBeenCalled();
  expect(await inventory.shutdown({ operationId: 'stop', id: online.id, avdName: 'QA' })).toEqual({ id: stopped.id, state: 'shutdown' });
  expect(run).toHaveBeenCalledWith(expect.stringMatching(/adb$/), ['-s', online.id, 'emu', 'kill']);
});

it('keeps inventory reads responsive while a simulator boots', async () => {
  let finish!: () => void;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  const target = { ...phone };
  const inventory = new SimulatorInventory(async () => ({ devices: [target, other] }), async () => {
    await gate;
    target.state = 'online';
  });
  const boot = inventory.boot({ operationId: 'start', id: target.id });
  try {
    expect((await inventory.list(true)).devices).toMatchObject([
      { id: phone.id, powerTransition: 'starting' }, { id: other.id },
    ]);
  } finally { finish(); }
  await boot;
  expect((await inventory.list()).devices[0].state).toBe('online');
}, 1000);

it('reads current per-device activity independently of cached discovery', async () => {
  const android = { id: 'emulator-5554', avdName: 'Pixel', name: 'Pixel', platform: 'android', kind: 'simulator', state: 'online' };
  const scan = vi.fn(async () => ({ devices: [{ ...phone, state: 'online' }, android] }));
  const inventory = new SimulatorInventory(scan);
  const app = { deviceId: phone.id, activity: 'appRunning' as const };
  expect((await inventory.states([app, { deviceId: phone.id, activity: 'automation' }])).devices).toMatchObject([
    { id: phone.id, destinationKey: phone.id, activity: 'automation' },
    { id: android.id, destinationKey: 'avd:Pixel', activity: 'idle' },
  ]);
  expect((await inventory.states([app, { deviceId: 'avd:Pixel', activity: 'automation' }])).devices).toMatchObject([
    { id: phone.id, activity: 'appRunning' }, { id: android.id, activity: 'automation' },
  ]);
  expect((await inventory.states([])).devices.map(device => device.activity)).toEqual(['idle', 'idle']);
  expect(scan).toHaveBeenCalledTimes(1);
});

it('requests host rendering and authenticated control on Apple Silicon without changing other hosts', () => {
  expect(emulatorArguments('Pixel', 'darwin', 'arm64')).toEqual(['-avd', 'Pixel', '-gpu', 'host', '-grpc-use-token']);
  expect(emulatorArguments('Pixel', 'darwin', 'arm64', 'embedded')).toEqual(['-avd', 'Pixel', '-gpu', 'host', '-grpc-use-token', '-no-window']);
  expect(emulatorArguments('Pixel', 'linux', 'x64')).toEqual(['-avd', 'Pixel']);
});

it('keeps boot output scoped to the simulator and available after an AVD gets a serial', async () => {
  const device = { id: 'avd:Pixel', name: 'Pixel', avdName: 'Pixel', platform: 'android', kind: 'simulator', state: 'shutdown' };
  const inventory = new SimulatorInventory(async () => ({ devices: [device] }), async () => {}, async () => {
    device.state = 'online'; device.id = 'emulator-5554';
  });
  await inventory.boot({ operationId: 'boot', id: 'avd:Pixel' });
  const page = inventory.logs({ id: 'avd:Pixel' });
  expect(page.items.map(item => item.text)).toEqual(['Starting Android emulator', 'Waiting for simulator startup', 'Simulator online · emulator-5554']);
  expect(inventory.logs({ id: 'avd:Pixel', after: page.items.at(-1)!.seq }).items).toEqual([]);
  expect(inventory.logs({ id: 'avd:Other' }).items).toEqual([]);
});

it('retains simctl diagnostics even when boot fails', async () => {
  const inventory = new SimulatorInventory(async () => ({ devices: [phone] }), async () => {
    throw Object.assign(new Error('exit'), { stderr: 'Device boot failed\nservice: http://localhost:8181/private' });
  });
  await expect(inventory.boot({ operationId: 'broken', id: phone.id })).rejects.toThrow('SIMULATOR_TOOL_FAILED');
  const lines = inventory.logs({ id: phone.id }).items;
  expect(lines.map(line => line.text)).toEqual(['Starting iOS simulator', 'Device boot failed', 'service: [url]', 'SIMULATOR_TOOL_FAILED']);
});
