import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { withRuntimeRoot } from '@fliwright/core';
import { FlutterDaemonController, SubprocessDaemonTransport } from '@fliwright/tdd/daemon';
import { RpcError, type Input } from '@fliwright/protocol';
import { LaunchLog } from './launch-log.js';
import type { Project } from './projects.js';
import type { DeviceActivity } from './simulators.js';
import { flutterTool, launchCommand } from './launch-configurations.js';

type Launch = Input<'app.launch'>;
type Summary = Awaited<ReturnType<typeof launchCommand>>['summary'];
interface Snapshot {
  runId: string; deviceId: string; configuration: Summary; startedAt: number; seq: number;
  state: 'starting' | 'running' | 'stopping' | 'stopped' | 'failed';
  stage: string; supportsRestart: boolean; error?: string;
}
interface Run {
  log: LaunchLog; project: Project; input: Launch; directory: string; snapshot: Snapshot;
  controller?: FlutterDaemonController; appId?: string; endpoint?: string;
  syncing?: boolean; stopping?: Promise<Snapshot>;
}
const sameProject = (a: Project, b: Project) => a.projectId === b.projectId && a.runtimeRoot === b.runtimeRoot;
const active = (run: Run) => !['failed', 'stopped'].includes(run.snapshot.state);

// Flutter messages can contain launch arguments, URLs and paths. Publish only known labels.
function progress(params: Record<string, unknown>) {
  if (params.progressId === 'devFS.update') return 'Syncing files';
  const message = String(params.message ?? '');
  if (message.startsWith('Running Xcode build')) return 'Building with Xcode';
  if (message.startsWith('Running Gradle task')) return 'Building with Gradle';
  if (message.startsWith('Running pod install')) return 'Installing CocoaPods dependencies';
  if (message.startsWith('Installing')) return 'Installing app';
}

/** Owned by the shared server. Run identity survives client disconnects and grant renewal. */
export class AppLifecycle {
  constructor(private readonly hasDeviceSession: (project: Project, deviceId: string) => Promise<boolean>) {}

  private readonly runs = new Map<string, Run>();
  private readonly watchers = new Map<Project, (snapshot: Snapshot) => void>();
  private readonly builds = new Map<string, Run>();

  get activeCount() { return [...this.runs.values()].filter(active).length; }
  deviceActivities(): DeviceActivity[] {
    return [...this.runs.values()].flatMap(({ snapshot: { deviceId, state } }): DeviceActivity[] => {
      switch (state) {
        case 'starting': return [{ deviceId, activity: 'appStarting' }];
        case 'running': return [{ deviceId, activity: 'appRunning' }];
        case 'stopping': return [{ deviceId, activity: 'appStopping' }];
        default: return [];
      }
    });
  }
  watch(project: Project, send: (snapshot: Snapshot) => void) { this.watchers.set(project, send); }
  release(project: Project) { this.watchers.delete(project); }
  logs(project: Project, { runId, after }: Input<'app.logs'>) {
    const run = this.runs.get(runId);
    if (!run || !sameProject(project, run.project)) throw new RpcError('APP_UNAVAILABLE');
    return run.log.read(after);
  }
  list(project: Project) {
    return { items: [...this.runs.values()].filter(run => sameProject(project, run.project)).map(run => run.snapshot) };
  }
  private publish(run: Run, update: Partial<Snapshot>) {
    if (update.stage) run.log.append('Launch', update.stage);
    if (update.error) run.log.append('Error', update.error);
    if (update.state === 'running') run.log.pinStartup();
    run.snapshot = { ...run.snapshot, ...update, seq: run.snapshot.seq + 1 };
    for (const [project, send] of this.watchers) if (sameProject(project, run.project)) send(run.snapshot);
    return run.snapshot;
  }
  private device(deviceId: string) {
    return [...this.runs.values()].find(run => active(run) && run.input.deviceId === deviceId);
  }
  // Explicit device sessions attach to an already launched debug app, never build over it.
  target(project: Project, deviceId: string) {
    const run = this.device(deviceId);
    if (!run) return { deviceId };
    if (!sameProject(project, run.project) || run.snapshot.state !== 'running' || !run.endpoint) throw new RpcError('DEVICE_BUSY');
    return { deviceId, vmUrl: run.endpoint, appName: run.snapshot.configuration.name };
  }
  async launch(project: Project, input: Launch) {
    const { summary, directory } = await launchCommand(project.cwd, input);
    const existing = await this.hasDeviceSession(project, input.deviceId);
    if (existing || this.device(input.deviceId)) throw new RpcError('DEVICE_BUSY');
    const snapshot: Snapshot = { runId: randomUUID(), deviceId: input.deviceId, configuration: summary,
      state: 'starting', stage: 'Starting Flutter', seq: 0, startedAt: Date.now(), supportsRestart: false };
    const run: Run = { log: new LaunchLog(), project, directory, input: { ...input, configuration: summary.revision }, snapshot };
    this.runs.set(snapshot.runId, run);
    if (this.builds.has(directory)) this.publish(run, { stage: 'Waiting for the previous build' });
    else this.start(run);
    return run.snapshot;
  }
  private releaseBuild(run: Run) {
    if (this.builds.get(run.directory) !== run) return;
    this.builds.delete(run.directory);
    const next = [...this.runs.values()].find(other => other.directory === run.directory && other.snapshot.state === 'starting');
    if (next) this.start(next);
  }
  private start(run: Run) {
    this.builds.set(run.directory, run);
    this.publish(run, { stage: 'Starting Flutter' });
    void withRuntimeRoot(run.project.runtimeRoot, () => this.build(run)).catch(error => {
      if (run.snapshot.state === 'starting') void this.finish(run, error instanceof RpcError ? error.code : 'FLUTTER_LAUNCH_FAILED');
    });
  }
  private async build(run: Run) {
    const { project, input } = run;
    const command = await launchCommand(project.cwd, input);
    if (command.directory !== run.directory) throw new RpcError('CONFIGURATION_CHANGED');
    if (await this.hasDeviceSession(project, input.deviceId)) throw new RpcError('DEVICE_BUSY');
    const tool = await flutterTool(project.cwd, command.env);
    if (run.snapshot.state !== 'starting') return;
    run.log.protect([...Object.values(command.env), ...command.flutterArgs.flatMap((arg, index, args) => {
      if (arg.startsWith('--dart-define=') || arg.startsWith('--dart-entrypoint-args=')) return [arg.split('=').slice(2).join('=') || arg.slice(arg.indexOf('=') + 1)];
      if (args[index - 1] === '--dart-define') return [arg.slice(arg.indexOf('=') + 1)];
      return [];
    })]);
    const transport = new SubprocessDaemonTransport({ ...tool,
      onOutput: (source, text) => run.log.append(source, text),
      onExit: code => {
        if (!run.stopping) void this.finish(run, code === 0 && run.snapshot.state === 'running' ? undefined : 'FLUTTER_EXITED');
      },
    });
    let progressId: unknown;
    transport.onEvent(({ event, params = {} }) => {
      if (event === 'app.log') run.log.append(params.error ? 'Error' : 'App', params.log);
      if (event === 'daemon.logMessage' || event === 'daemon.log') {
        const source = params.level === 'error' || params.error ? 'Error' : params.level === 'warning' ? 'Warning' : 'Flutter';
        run.log.append(source, params.message ?? params.log);
      }
      if (event === 'app.progress') run.log.append('Flutter', params.message);
      if (event === 'app.stop') run.log.append('Error', params.error);
      if (event === 'app.debugPort' && typeof params.wsUri === 'string') run.endpoint = params.wsUri;
      if (event === 'app.stop' && params.error && !run.stopping) void this.finish(run, 'FLUTTER_LAUNCH_FAILED');
      if (run.snapshot.state !== 'starting') return;
      let stage: string | undefined;
      if (event === 'app.start') stage = 'Preparing build';
      if (event === 'app.debugPort') stage = 'Connecting to Flutter';
      if (event === 'app.progress' && params.id != null) {
        if (params.finished === true) {
          if (progressId === params.id) { progressId = undefined; stage = 'Launching app'; }
        } else {
          stage = progress(params);
          if (stage) progressId = params.id;
        }
      }
      if (stage) this.publish(run, { stage });
    });
    run.controller = new FlutterDaemonController(transport);
    const app = await run.controller.startProcess({ deviceId: input.deviceId, projectId: command.directory,
      target: command.target, flutterArgs: command.flutterArgs });
    if (run.snapshot.state !== 'starting') return;
    run.appId = app.appId;
    this.publish(run, { state: 'running', stage: 'Running', supportsRestart: app.supportsRestart && command.summary.flutterMode === 'debug' });
    this.releaseBuild(run);
  }
  private finish(run: Run, error?: string) {
    return run.stopping ??= this.cleanup(run, error);
  }
  private async cleanup(run: Run, error?: string) {
    this.publish(run, { state: 'stopping', stage: 'Stopping', supportsRestart: false });
    const controller = run.controller;
    if (controller) {
      if (run.appId && !error) {
        await Promise.race([controller.stop(run.appId), delay(5000, undefined, { ref: false })]).catch(() => {});
      }
      try { await controller.dispose(); } catch { error = 'FLUTTER_STOP_FAILED'; }
    }
    run.controller = undefined;
    run.endpoint = undefined;
    run.log.protect([]);
    const snapshot = this.publish(run, { state: error ? 'failed' : 'stopped', stage: error ? 'Failed' : 'Stopped', error });
    this.releaseBuild(run);
    // Keep recent terminal results for reconnects and for clients that launch then list.
    const history = [...this.runs.values()].filter(other => !active(other));
    for (const old of history.slice(0, -64)) this.runs.delete(old.snapshot.runId);
    return snapshot;
  }
  async control(project: Project, method: 'app.stop' | 'app.hotReload' | 'app.hotRestart', runId: string) {
    const run = this.runs.get(runId);
    if (!run || !sameProject(project, run.project)) throw new RpcError('APP_UNAVAILABLE');
    if (method === 'app.stop') return this.finish(run);
    if (run.syncing || !run.appId || !run.controller || !run.snapshot.supportsRestart || run.snapshot.state !== 'running') {
      throw new RpcError('ACTION_UNAVAILABLE');
    }
    run.syncing = true;
    const action = method === 'app.hotRestart' ? 'Hot restart' : 'Hot reload';
    run.log.append('Launch', action);
    try {
      const operation = method === 'app.hotRestart' ? run.controller.restart(run.appId) : run.controller.reload(run.appId);
      await Promise.race([operation, delay(60000, undefined, { ref: false }).then(() => { throw new RpcError('APP_SYNC_TIMEOUT'); })]);
      run.log.append('Launch', action + ' completed');
      return run.snapshot;
    } catch (error) {
      run.log.append('Error', action + ' failed');
      throw error instanceof RpcError ? error : new RpcError('APP_SYNC_FAILED');
    }
    finally { run.syncing = false; }
  }
}
