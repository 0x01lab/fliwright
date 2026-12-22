import type { z } from 'zod';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { CloudError, WorkerControlClient, idSchema, workerSlotRecoverySchema, type ManagedDevice } from '@fliwright/cloud-protocol';
import { credential, hostConfigSchema, workerConfigSchema } from './config.js';
import { createWorker } from './worker.js';
import { reportWorkerDevices } from './device-reporting.js';
import { runCatalogScanner } from './catalog-scanner.js';
import { runCommandProcess } from './processes.js';
import type { WorkerDiagnostics } from './diagnostics.js';

type HostConfig = z.infer<typeof hostConfigSchema>;

type SlotDevice = Pick<ManagedDevice, 'workerId' | 'nativeId'> & {
  settings: Pick<ManagedDevice['settings'], 'slotId'>;
  observation: Pick<ManagedDevice['observation'], 'platform' | 'kind'>;
};

export function executorSettings(config: HostConfig, device: SlotDevice, root: string): z.infer<typeof workerConfigSchema> {
  const slotId = idSchema.parse(device.settings.slotId);
  const xcrun = config.deviceTools?.xcrun ?? 'xcrun';
  const iosSimulator = device.observation.platform === 'ios' && device.observation.kind === 'simulator';
  const resetCommands = config.resetCommands ?? (iosSimulator ? [
      { program: xcrun, args: ['simctl', 'shutdown', '{deviceId}'], acceptExitCodes: [0, 149] },
      { program: xcrun, args: ['simctl', 'boot', '{deviceId}'] },
      { program: xcrun, args: ['simctl', 'bootstatus', '{deviceId}', '-b'] },
    ] : undefined);
  if (!resetCommands) throw new Error('Configure local resetCommands for this device platform');
  return workerConfigSchema.parse({ ...config, workerId: device.workerId, slotId, deviceId: device.nativeId,
    root: join(root, 'slots', slotId), resetCommands, reusePlanSimulator: iosSimulator && !config.resetCommands });
}

async function runExecutor(config: z.infer<typeof workerConfigSchema>, device: ManagedDevice, signal: AbortSignal, catalogRoot: string, diagnostics?: WorkerDiagnostics) {
  const control = new WorkerControlClient(config.serverUrl, credential(config));
  try {
    const worker = createWorker(config, control, diagnostics, catalogRoot);
    await control.ready(signal);
    // Enrollment may target a stopped simulator. Boot it without erasing user data.
    if (device.observation.platform === 'ios' && device.observation.kind === 'simulator' && device.observation.state === 'shutdown') {
      const program = config.deviceTools?.xcrun ?? 'xcrun';
      const bootSignal = AbortSignal.any([signal, AbortSignal.timeout(300000)]);
      for (const args of [['simctl', 'boot', config.deviceId], ['simctl', 'bootstatus', config.deviceId, '-b']])
        await runCommandProcess({ program, args }, config.root, join(config.root, 'prepare.log'), bootSignal);
    }
    while (!signal.aborted) {
      const revision = control.revision;
      let claimed = false;
      try { claimed = await worker.runOnce(signal); }
      catch (error) {
        if (signal.aborted) break;
        if (existsSync(join(config.root, 'slot.lock')) || error instanceof CloudError || control.connected) throw error;
      }
      if (!claimed) await control.waitForWork(revision, signal);
    }
  } finally { control.close(); }
}

/** One paired host follows device policy changes and owns isolated per-slot executors. */
export async function runHostWorker(config: HostConfig, configPath: string, signal: AbortSignal, diagnostics?: WorkerDiagnostics) {
  const root = resolve(config.root ?? join(dirname(configPath), 'runtime'));
  const catalogRoot = join(root, 'catalogs');
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const stop = new AbortController();
  const runningSignal = AbortSignal.any([signal, stop.signal]);
  const control = new WorkerControlClient(config.serverUrl, credential(config));
  const executors = new Map<string, { signature: string; stop: AbortController; done: Promise<void> }>();
  const blocked = new Set<string>();
  let inventory: Promise<void> | undefined, scans: Promise<void> | undefined;
  let backgroundError: unknown;
  const supervise = (name: string, task: Promise<void>) => {
    diagnostics?.component(name, 'running');
    return task.then(() => {
      if (!runningSignal.aborted) throw new Error(`Worker background component ${name} exited unexpectedly`);
      diagnostics?.component(name, 'stopped');
    }).catch(error => {
      if (runningSignal.aborted) return;
      backgroundError = error;
      diagnostics?.component(name, 'failed');
      diagnostics?.record('error', 'component.failed', error);
      stop.abort();
    });
  };
  const connected = control.onConnected(() => {
    diagnostics?.component('control', 'running');
    diagnostics?.record('info', 'control.connected', 'Host control connection established');
  });
  const disconnected = control.onDisconnected(() => {
    diagnostics?.component('control', 'stopped');
    diagnostics?.record('warn', 'control.disconnected', 'Host control connection lost');
  });
  try {
    await control.ready(runningSignal);
    inventory = supervise('inventory', reportWorkerDevices(control, { signal: runningSignal, tools: config.deviceTools,
      onError: error => { diagnostics?.component('inventory', 'failed'); diagnostics?.record('warn', 'inventory.report_failed', error); },
      onHealthy: () => diagnostics?.component('inventory', 'running') }));
    scans = supervise('catalog', runCatalogScanner(control, { root: catalogRoot, signal: runningSignal, credentialHomes: config.repositoryCredentialHomes, checkout: config.catalogCheckout, diagnostics }));
    while (!runningSignal.aborted) {
      const revision = control.revision;
      let assignments: { workerId: string; devices: ManagedDevice[]; recovery?: unknown };
      try { assignments = await control.request('/api/worker/assignments', { body: { supportsSlotRecovery: true }, signal: runningSignal }); }
      catch (error) {
        if (runningSignal.aborted || control.connected) throw error;
        diagnostics?.record('warn', 'control.disconnected', error);
        await control.ready(runningSignal);
        continue;
      }
      if (assignments.recovery && !runningSignal.aborted) {
        const recovery = workerSlotRecoverySchema.parse(assignments.recovery);
        const { id, workerId, slotId, deviceId, platform, kind } = recovery;
        const context = { slotId };
        let success = false;
        try {
          if (workerId !== assignments.workerId) throw new Error('Recovery does not match the assigned Worker');
          const executor = executors.get(slotId);
          if (executor) {
            executor.stop.abort();
            await executor.done;
            executors.delete(slotId);
          }
          runningSignal.throwIfAborted();
          const settings = executorSettings(config, { workerId, nativeId: deviceId, settings: { slotId }, observation: { platform, kind } }, root);
          diagnostics?.record('info', 'recovery.started', 'Recovering isolated execution slot', context);
          // Clear the local lock before Cloud can make the slot eligible for scheduling.
          await createWorker(settings, control, diagnostics, catalogRoot).recover({ reportToCloud: false });
          success = true;
        } catch (error) {
          diagnostics?.record('error', 'recovery.failed', error, context);
        }
        try {
          await control.request('/api/worker/recovery/result', { body: { id, success }, signal: runningSignal });
          if (success) diagnostics?.record('info', 'recovery.succeeded', 'Execution slot recovered', context);
        } catch (error) {
          diagnostics?.record('warn', 'recovery.report_failed', error, context);
        }
        continue;
      }
      const desired = new Map(assignments.devices.map(device => [idSchema.parse(device.settings.slotId), device]));
      for (const [slot, executor] of executors) {
        const device = desired.get(slot);
        if (!device || executor.signature !== device.nativeId) {
          executor.stop.abort();
          await executor.done;
          executors.delete(slot);
        }
      }
      for (const [slot, device] of desired) {
        if (executors.has(slot)) continue;
        try {
          const settings = executorSettings(config, device, root);
          mkdirSync(settings.root, { recursive: true, mode: 0o700 });
          writeFileSync(join(settings.root, 'worker.json'), JSON.stringify(settings, null, 2) + '\n', { mode: 0o600 });
          const executorStop = new AbortController();
          const executorSignal = AbortSignal.any([runningSignal, executorStop.signal]);
          diagnostics?.component(`executor.${slot}`, 'running');
          const done = runExecutor(settings, device, executorSignal, catalogRoot, diagnostics).then(() => {
            if (!executorSignal.aborted) throw new Error('Executor exited unexpectedly');
            diagnostics?.component(`executor.${slot}`, 'stopped');
          }).catch(error => {
            if (!executorSignal.aborted) {
              diagnostics?.component(`executor.${slot}`, 'failed');
              diagnostics?.record('error', 'executor.failed', error, { slotId: slot });
              console.warn(`Executor ${slot} stopped; check its local logs and recover quarantined slots explicitly.`);
            }
          });
          executors.set(slot, { signature: device.nativeId, stop: executorStop, done });
          console.log(`Device ${device.observation.name} bound to slot ${slot}.`);
          diagnostics?.record('info', 'executor.started', 'Device executor started', { slotId: slot });
        } catch (error) {
          if (!blocked.has(slot)) diagnostics?.record('error', 'executor.configuration_failed', error, { slotId: slot });
          if (!blocked.has(slot)) console.warn(`Device ${device.observation.name}: configure local resetCommands for this platform before execution.`);
          blocked.add(slot);
        }
      }
      await control.waitForWork(revision, runningSignal);
    }
  } catch (error) {
    if (!runningSignal.aborted) throw error;
  } finally {
    stop.abort();
    await Promise.allSettled([inventory, scans, ...[...executors.values()].map(executor => executor.done)]);
    connected();
    disconnected();
    control.close();
  }
  if (backgroundError) throw backgroundError;
}
