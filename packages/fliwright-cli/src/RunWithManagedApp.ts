import { waitForVmServiceEndpoint } from '@fliwright/core';
import { resolve } from 'node:path';
import type { editorTestLaunch } from '@fliwright/server';
import { FlutterDaemonController, SubprocessDaemonTransport } from '@fliwright/tdd/daemon';
import { runCommand, type RunDeps, type RunOptions } from './commands/run.js';
import { startManagedAppControl } from './ManagedAppRun.js';
import { prepareNativeRun, type ManagedNativeRun } from './ManagedNativeRun.js';
import type { CliRunResult } from './reporter.js';

export interface ManagedRunOptions extends Omit<RunOptions, 'deviceId' | 'vmUrl' | 'selfManagedApp' | 'scenarioMode' | 'nativeDelegation' | 'managedAppControl'> {
  cwd: string;
  deviceId: string;
  target?: string;
  flutterArgs?: string[];
  keepAppAlive?: boolean;
}

export interface ManagedRunDeps extends RunDeps {
  editorLaunch?: Awaited<ReturnType<typeof editorTestLaunch>>;
  /** Transfer the launcher to an embedding host that will keep the endpoint alive. */
  onRetainedApp?: (app: RetainedRunApp) => void;
}

export interface RetainedRunApp {
  url: string;
  stop(): Promise<void>;
}

/** Build, install and run on an explicit device under the existing CLI supervision. */
export async function runWithManagedApp(options: ManagedRunOptions, deps: ManagedRunDeps = {}): Promise<CliRunResult> {
  const { cwd, deviceId } = options;
  const { editorLaunch, ...runDeps } = deps;
  const projectId = editorLaunch?.directory ?? cwd;
  const target = editorLaunch?.target ?? options.target;
  const flutterArgs = editorLaunch ? [...editorLaunch.flutterArgs, ...options.flutterArgs ?? []] : options.flutterArgs;
  const launch = { deviceId, target, projectId, flutterArgs };
  const signal = options.signal ?? new AbortController().signal;
  const createDaemon = () => new FlutterDaemonController(new SubprocessDaemonTransport({
    env: editorLaunch ? { ...process.env, ...editorLaunch.env } : undefined,
  }));
  let daemon: FlutterDaemonController | undefined;
  let appId: string | undefined;
  let vmUrl: string | undefined;
  let nativeRun: ManagedNativeRun | undefined;
  let managedApp: Awaited<ReturnType<typeof startManagedAppControl>> | undefined;
  let completed = false;
  const abortLaunch = () => { void daemon?.dispose().catch(() => undefined); };
  signal.addEventListener('abort', abortLaunch, { once: true });
  try {
    signal.throwIfAborted();
    nativeRun = await prepareNativeRun(cwd, { deviceId, signal, scenario: options.scenario,
      launch: { target: editorLaunch ? resolve(projectId, editorLaunch.target) : target, flutterArgs, keepAppAlive: options.keepAppAlive } });
    signal.throwIfAborted();
    const owner = nativeRun;
    if (owner && !owner.managedAppControl) {
      managedApp = await startManagedAppControl(cwd, { signal,
        prepareDevice: (request, signal) => owner.prepareAttempt(request, signal),
        cancel: async () => { await daemon?.dispose(); },
        async stop(signal) {
          signal.throwIfAborted();
          if (daemon) await stopFlutterApp(daemon, appId);
          appId = undefined;
          vmUrl = undefined;
        },
        async launch(signal, _request, reportPhase) {
          signal.throwIfAborted();
          daemon = createDaemon();
          await daemon.start();
          signal.throwIfAborted();
          const next = await daemon.startApp(launch,
            { debugPortTimeoutMs: 120000 });
          appId = next.appId;
          reportPhase('verify-endpoint');
          await waitForVmServiceEndpoint({ url: next.wsUri, kind: 'direct-vm', source: 'managed-relaunch', scope: 'execution-worker', acquiredAt: new Date().toISOString() }, { signal });
          vmUrl = next.wsUri;
          return { url: next.wsUri };
        },
      });
    } else if (!owner) {
      daemon = createDaemon();
      await daemon.start();
      signal.throwIfAborted();
      const app = await daemon.startApp(launch);
      appId = app.appId;
      await waitForVmServiceEndpoint({ url: app.wsUri, kind: 'direct-vm', source: 'managed-launch', scope: 'execution-worker', acquiredAt: new Date().toISOString() }, { signal });
      vmUrl = app.wsUri;
    }
    const result = await runCommand({ ...options, vmUrl, nativeDelegation: nativeRun?.delegation,
      managedAppControl: nativeRun?.managedAppControl ?? managedApp?.control, scenarioMode: 'managed-start', cwd, signal,
    }, { ...runDeps, resolveVmUrl: async () => vmUrl ?? null });
    // Deferred launches only obtain the final endpoint inside the attempt.
    if (managedApp && vmUrl) deps.onVmResolved?.(vmUrl);
    completed = true;
    return result;
  } finally {
    signal.removeEventListener('abort', abortLaunch);
    const keepAppAlive = completed && !signal.aborted && options.keepAppAlive === true;
    const launcher = daemon;
    const handoff = keepAppAlive && vmUrl && launcher ? deps.onRetainedApp : undefined;
    let cleanupConfirmed = false;
    try {
      try { await managedApp?.dispose(); }
      finally {
        if (launcher && !handoff) {
          if (keepAppAlive) {
            try { await launcher.dispose({ keepAppAlive: true }); }
            catch (error) { await launcher.dispose(); throw error; }
          } else {
            await stopFlutterApp(launcher, signal.aborted ? undefined : appId);
          }
        }
      }
      cleanupConfirmed = true;
    } finally {
      try { await nativeRun?.dispose({ cleanupConfirmed }); }
      catch (error) { cleanupConfirmed = false; throw error; }
      finally { if (launcher && handoff && !cleanupConfirmed) await stopFlutterApp(launcher, appId); }
    }
    if (handoff && launcher && vmUrl) {
      const launchedAppId = appId;
      let stopping: Promise<void> | undefined;
      try { handoff({ url: vmUrl, stop: () => stopping ??= stopFlutterApp(launcher, launchedAppId) }); }
      catch (error) { await stopFlutterApp(launcher, launchedAppId); throw error; }
    }
  }
}

async function stopFlutterApp(launcher: FlutterDaemonController, appId?: string): Promise<void> {
  const timer = appId ? setTimeout(() => { void launcher.dispose().catch(() => undefined); }, 5000) : undefined;
  try { if (appId) await launcher.stop(appId); }
  finally { clearTimeout(timer); await launcher.dispose(); }
}
