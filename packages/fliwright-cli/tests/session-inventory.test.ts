import { expect, it, vi } from 'vitest';
import { DeviceDiscovery } from '@fliwright/devices';
import { discoverDevice } from '../src/session/shared/sessions.js';

it('shares a device scan across concurrent observers and refreshes a stale display name', async () => {
  vi.useFakeTimers();
  const inventory = { devices: [{ id: 'phone', name: 'Test iPhone' }] } as Awaited<ReturnType<DeviceDiscovery['scan']>>;
  const scan = vi.spyOn(DeviceDiscovery.prototype, 'scan').mockResolvedValue(inventory);
  try {
    const [phone, unknown] = await Promise.all([discoverDevice('phone'), discoverDevice('unknown')]);
    expect(phone?.name).toBe('Test iPhone');
    expect(unknown).toBeUndefined();
    expect((await discoverDevice('phone'))?.name).toBe('Test iPhone');
    expect(scan).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(61_000);
    await discoverDevice('phone');
    expect(scan).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
    scan.mockRestore();
  }
});
