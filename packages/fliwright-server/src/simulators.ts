import { LaunchLog } from './launch-log.js';
import { RpcError, type Input } from '@fliwright/protocol';
import { changePower, launchEmulator, powerAction, type EmulatorDisplay, type LaunchEmulator } from './simulator-power.js';
import { removalAction, runTool, type Simulator, type RunTool } from './simulator-removal.js';

export interface SimulatorScan { devices: Simulator[] }
type Deletion = Input<'simulators.delete'>;
type Result = { results: { id: string; removed: boolean; reason?: string }[] };

async function inventory(scan: SimulatorScan) {
  const devices = await Promise.all(scan.devices.map(async device => {
    const action = await removalAction(device).catch(() => undefined);
    const power = powerAction(device);
    return { ...device, removal: action?.removal, canBoot: power === 'boot', canShutdown: power === 'shutdown' };
  }));
  return { ...scan, devices };
}

/** Only project-independent simulator results may be shared between clients. */
export class SimulatorInventory {
  private readonly boots: { id: string; time: number; log: LaunchLog }[] = [];
  private pending?: ReturnType<typeof inventory>;
  private snapshot?: { value: Awaited<ReturnType<typeof inventory>>; expires: number };
  private mutation?: { deleting: boolean; result: Promise<unknown> };
  private readonly receipts = new Map<string, { key: string; result: Promise<unknown> }>();

  constructor(private readonly scan: () => Promise<SimulatorScan>, private readonly run: RunTool = runTool,
    private readonly launch: LaunchEmulator = launchEmulator) {}

  async list(refresh = false) {
    if (this.mutation) {
      // A slow boot must not block other windows or populate the cache with transitional state.
      if (!this.mutation.deleting) return inventory(await this.scan());
      await this.mutation.result.catch(() => {});
    }
    if (this.pending) return this.pending;
    if (!refresh && this.snapshot && this.snapshot.expires > Date.now()) return this.snapshot.value;
    this.snapshot = undefined;
    try {
      this.pending = this.scan().then(inventory);
      const value = await this.pending;
      this.snapshot = { value, expires: Date.now() + 5000 };
      return value;
    } finally { this.pending = undefined; }
  }

  logs({ id, after, before }: Input<'simulators.logs'>) {
    const boot = this.boots.find(row => row.id === id && (before === undefined || row.time <= before));
    return { startedAt: boot?.time, ...(boot?.log.read(after) ?? { items: [], more: false }) };
  }

  boot(input: Input<'simulators.boot'>, display: EmulatorDisplay = 'windowed') {
    const embedded = display === 'embedded' && input.id.startsWith('avd:');
    return this.mutate(input.operationId, ['boot', input.id, embedded],
      async () => {
        const log = new LaunchLog(512 * 1024);
        this.boots.unshift({ id: input.id, time: Date.now(), log });
        this.boots.length = Math.min(this.boots.length, 32);
        try {
          const launch = embedded ? (name: string) => this.launch(name, 'embedded') : this.launch;
          const result = await changePower('boot', input, this.scan, this.run, launch, log);
          log.append('Device', 'Simulator online · ' + result.id);
          return result;
        } catch (error) {
          log.append('Error', error instanceof RpcError ? error.code : 'Simulator boot failed');
          throw error;
        }
      });
  }

  shutdown(input: Input<'simulators.shutdown'>) {
    return this.mutate(input.operationId, ['shutdown', input.id, 'avdName' in input ? input.avdName : null],
      () => changePower('shutdown', input, this.scan, this.run, this.launch));
  }

  delete(input: Deletion): Promise<Result> {
    return this.mutate(input.operationId, ['delete', input.targets], () => this.remove(input.targets));
  }

  private async mutate<T>(operationId: string, args: ['delete' | 'boot' | 'shutdown', ...unknown[]], perform: () => Promise<T>): Promise<T> {
    const key = JSON.stringify(args);
    const previous = this.receipts.get(operationId);
    if (previous) {
      if (previous.key !== key) throw new RpcError('OPERATION_CONFLICT');
      return previous.result as Promise<T>;
    }
    if (this.mutation) throw new RpcError('SERVER_BUSY');
    const result = Promise.resolve(this.pending).catch(() => {}).then(perform);
    this.mutation = { deleting: args[0] === 'delete', result };
    this.receipts.set(operationId, { key, result });
    if (this.receipts.size > 128) this.receipts.delete(this.receipts.keys().next().value!);
    try { return await result; }
    finally { this.snapshot = undefined; this.mutation = undefined; }
  }

  private async remove(targets: Deletion['targets']): Promise<Result> {
    const results: Result['results'] = [];
    for (const { id, token } of targets) {
      try {
        // Never reuse a cached or in-flight scan, even for two targets in the same batch.
        const matches = (await this.scan()).devices.filter(device => device.id === id);
        const action = matches.length === 1 ? await removalAction(matches[0]) : undefined;
        if (action?.removal.token !== token) throw new RpcError('SIMULATOR_CHANGED');
        await action.execute(this.run);
        results.push({ id, removed: true });
      } catch (error) {
        const reason = error instanceof RpcError ? error.code :
          (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? 'SIMULATOR_TOOL_MISSING' : 'SIMULATOR_TOOL_FAILED';
        results.push({ id, removed: false, reason });
      }
    }
    return { results };
  }
}
