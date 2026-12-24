import { rediscoverSimulator, simulatorIdentity } from './SimulatorIdentity.js';
import { generateRecordingAutomation, fingerprintScenario, ScenarioResolver, type GenerateRecordingAutomationOptions } from '@fliwright/core';
import type { Capture } from './RecordingStore.js';
import { isProfile, isolatedKinds } from '@fliwright/protocol';
import { goHomeTimeoutMs } from './GoHome.js';
import { performProfile } from './ProfileActions.js';
import { PersistentTestExecutor, TddRuntime } from '@fliwright/tdd';
import { resolveProjectImport } from '../config.js';
import { CommandRegistry, CliError, type CommandContext } from '../CommandRegistry.js';
import { registerExplore } from '../registry/explore.js';
import { registerNative } from '../registry/native.js';
import { registerFinite } from '../registry/finite.js';
import { registerMap } from '../registry/map.js';
import { registerFlow } from '../registry/flow.js';
import { connectAppSession, withAppSession, type AppSession, type AppSessionDeps } from '../capabilities/session.js';

/** Owns persistent objects only; run evidence, artifacts and endpoint leases keep their existing owners. */
export class ConnectionHost {
  private session?: AppSession & { simulator?: Awaited<ReturnType<typeof simulatorIdentity>> };
  private runtime?: TddRuntime;
  private queue: Promise<unknown> = Promise.resolve();
  private closed = false;
  private closing = false;
  constructor(private readonly options: AppSessionDeps & { identity?: { deviceId?: string }; cwd: string; offline?: boolean; vmUrl?: string; id?: string; runtimeFactory?: () => TddRuntime }) {}
  private async connect(vmUrl?: string, signal?: AbortSignal) {
    const session = await connectAppSession({ cwd: this.options.cwd, vmUrl, signal }, this.options);
    const simulator = this.options.identity?.deviceId ? undefined : await simulatorIdentity(session, signal);
    return { ...session, simulator };
  }
  async open(signal?: AbortSignal): Promise<{ connected: true }> {
    if (this.closed) throw new CliError('SESSION_CLOSED', 'Session is closed.', 4);
    if (!this.session) this.session = await this.connect(this.options.vmUrl, signal);
    return { connected: true };
  }
  async whenIdle(): Promise<void> { await this.queue; }
  private async discardSession(signal: AbortSignal): Promise<void> {
    // Forced disposal can itself reject with AbortError. Never pass a stale
    // driver or a rejected queue to the next operation.
    const stale = this.session;
    this.session = undefined;
    await stale?.driver.dispose({ signal }).catch(() => {});
  }
  async runLeased(signal: AbortSignal, execute: (driver: AppSession['driver'], isOwned: () => Promise<boolean>) => Promise<void>) {
    const run = this.queue.then(async () => {
      signal.throwIfAborted();
      if (this.closed || this.closing) throw new CliError('SESSION_CLOSED', 'Session is closing.', 4);
      await this.open(signal);
      try {
        await withAppSession({ signal }, ({ driver }, lease) => execute(driver, lease.isOwned), { sessionProvider: async () => this.session! });
      } finally {
        if (signal.aborted) {
          await this.session?.driver.dispose().catch(() => {});
          this.session = undefined;
        }
      }
    });
    this.queue = run.catch(() => {});
    return run;
  }
  async refreshEndpoint(): Promise<void> {
    const endpoint = this.runtime?.endpoint ?? this.options.vmUrl;
    await this.session?.driver.dispose(); this.session = undefined;
    this.session = await this.connect(endpoint);
  }
  async reconnectRuntime(): Promise<unknown> {
    const result = await this.getRuntime().reconnect();
    await this.refreshEndpoint();
    return result;
  }
  async reconnect(): Promise<void> {
    await this.queue;
    await this.refreshEndpoint();
  }
  private recovering = false;
  async recoverSimulator(): Promise<void> {
    const previous = this.session;
    const app = previous?.simulator?.app;
    if (!app?.bundle || !previous || previous.driver.connected || this.recovering || this.closed || this.closing ||
        this.runtime || this.options.offline || this.retainedApp) return;
    this.recovering = true;
    const run = this.queue.then(async () => {
      const stale = () => this.session !== previous || previous.driver.connected || this.closed || this.closing || !!this.runtime;
      if (stale()) return;
      const signal = AbortSignal.timeout(12000);
      const target = await rediscoverSimulator(app, signal);
      if (!target || stale()) return;
      const next = await this.connect(target.url, signal);
      const actual = next.simulator?.app;
      if (stale() || signal.aborted || !next.driver.connected || actual?.pid !== target.pid || actual.id !== app.id || actual.bundle !== app.bundle) {
        await next.driver.dispose();
        return;
      }
      this.session = next;
      this.options.vmUrl = next.vmServiceUrl;
      await previous.driver.dispose().catch(() => {});
    });
    this.queue = run.catch(() => {});
    try { await run; } finally { this.recovering = false; }
  }
  status() {
    const { app: _app, ...simulator } = this.session?.simulator ?? {};
    return { ...simulator, connected: this.session?.driver.connected ?? false, platform: this.session?.driver.operatingSystem, endpoint: this.session?.vmServiceUrl, tdd: this.runtime?.snapshot(), closed: this.closed }; }
  getRuntime(): TddRuntime {
    if (!this.runtime) throw new CliError('TDD_NOT_STARTED', 'Start the TDD runtime before this command.', 4);
    return this.runtime;
  }
  async startRuntime(input: Parameters<TddRuntime['start']>[0]) {
    if (this.runtime) throw new CliError('TDD_ALREADY_STARTED', 'Stop the current runtime before starting another.', 4);
    const runtime = this.options.runtimeFactory?.() ?? new TddRuntime({
      executor: new PersistentTestExecutor(specifier => resolveProjectImport(specifier, this.options.cwd)),
    });
    this.runtime = runtime;
    let result;
    try { result = await runtime.start(input); }
    catch (error) { this.runtime = undefined; throw error; }
    if (runtime.endpoint && this.session?.vmServiceUrl !== runtime.endpoint) {
      await this.session?.driver.dispose();
      this.session = await this.connect(runtime.endpoint);
    }
    return result;
  }
  async stopRuntime(keepAppAlive = false) {
    const runtime = this.getRuntime();
    await runtime.stop({ keepAppAlive });
    this.runtime = undefined;
    return runtime.snapshot();
  }
  private retainedApp?: import('../RunWithManagedApp.js').RetainedRunApp;
  async execute(command: string, input: unknown, context?: Partial<CommandContext> & { onStart?: () => Promise<void> }): Promise<unknown> {
    if (this.closing || this.closed) throw new CliError('SESSION_CLOSED', 'Session is closing.', 4);
    const abort = () => { if (command.startsWith('tdd.')) void this.runtime?.cancel(); };
    const run = this.queue.then(async () => {
      context?.signal?.throwIfAborted();
      context?.signal?.addEventListener('abort', abort, { once: true });
      await context?.onStart?.();
      if (this.closed) throw new CliError('SESSION_CLOSED', 'Session is closed.', 4);
      if (isProfile(command)) {
        // A client RPC timeout alone leaves the worker holding its endpoint
        // lease and blocks every later handshake. Bound the work at its owner.
        const deadline = command === 'app.resetHome' ? AbortSignal.timeout(goHomeTimeoutMs)
          : command === 'app.handshake' ? AbortSignal.timeout(15_000) : undefined;
        const signal = deadline && context?.signal ? AbortSignal.any([context.signal, deadline]) : deadline ?? context?.signal ?? new AbortController().signal;
        try {
          await this.open(signal);
          return await withAppSession({ signal }, ({ driver }) => performProfile(driver, this.options.cwd, command, input as object, signal),
            { sessionProvider: async () => this.session! });
        } catch (error) {
          if (deadline?.aborted && !context?.signal?.aborted) {
            await this.discardSession(deadline);
            throw deadline.reason;
          }
          throw error;
        }
      }
      if (this.options.offline && (command === 'run' || command === 'script') && ((input as { editor?: boolean }).editor === true ||
          (command === 'script' && Object.keys(input as object).every(key => ['file','vmUrl','runsRoot','runId'].includes(key))))) {
        const {editor, ...params} = input as Record<string,unknown>;
        const {executeProject} = await import('./ProjectExecution.js');
        const result = await executeProject(this.options.cwd, command, params, context?.signal ?? new AbortController().signal,
          event => context?.onProgress?.(event), app => {this.retainedApp = app;});
        if (this.retainedApp) {
          this.options.vmUrl = this.retainedApp.url;
          await this.open(context?.signal);
          this.options.offline = false;
          return {...result, retainedSessionId: this.options.id};
        }
        return result;
      }
      if (this.options.offline && command === 'project.config') {
        const { loadConfig } = await import('../config.js');
        const { vmServiceUrl, ...config } = await loadConfig(this.options.cwd);
        return config;
      }
      if (this.options.offline && command === 'tests.catalog') {
        const { collectTestCases } = await import('../catalog.js');
        const { patterns,selection } = input as { patterns:string[]; selection?:{testPattern?:string;testName?:string} };
        if (selection) {
          const {collectRunSelection} = await import('../run.js');
          const plan = await collectRunSelection({cwd:this.options.cwd,...selection});
          return {files:[],runnable:plan.runnable,platform:plan.platform};
        }
        const { resolveProjectConfig } = await import('../config.js');
        const config = await resolveProjectConfig(this.options.cwd);
        const virtualUsers = Object.entries(config.users ?? {}).map(([id, { name, description, scenarios, avatar }]) =>
          ({ id, name, description, scenarios, avatar }));
        const files = await collectTestCases({ cwd: this.options.cwd, config, patterns, signal: context?.signal });
        return { files, virtualUsers };
      }
      if (this.options.offline && command === 'proposal') {
        const { generateProposal } = await import('./shared/proposal.js');
        return generateProposal(this.options.cwd,input as Record<string,unknown>,context?.signal ?? new AbortController().signal);
      }
      if (this.options.offline && command === 'recording.verify') {
        const { verifyRecordingReplay } = await import('../RecordingReplay.js');
        const { resolveProjectConfig } = await import('../config.js');
        const options = input as GenerateRecordingAutomationOptions & {
          capture: Capture; scenario: string; contentFingerprint: string; vmUrl: string;
        };
        const config = await resolveProjectConfig(this.options.cwd);
        const scenarioFingerprint = fingerprintScenario(new ScenarioResolver(config.scenarios ?? {}).resolve(options.scenario));
        if (scenarioFingerprint !== options.scenarioFingerprint) throw new CliError('REVISION_CONFLICT', 'Recording scenario changed.', 4);
        const capture = { ...options.capture, selectors: new Map(options.capture.selectors), stopReason: 'requested' as const };
        const generated = generateRecordingAutomation(capture, {
          mode: options.mode, testName: options.testName, homeRoute: options.homeRoute, checkpoints: options.checkpoints,
          resetToHomeBeforeEach: options.resetToHomeBeforeEach, scenarioName: options.scenario, scenarioFingerprint,
        });
        if (generated.readiness.readiness === 'draft' || generated.readiness.contentFingerprint !== options.contentFingerprint) {
          throw new CliError('REVISION_CONFLICT', 'Recording content changed or is not ready.', 4);
        }
        return verifyRecordingReplay({ code: generated.recording.code, capture: { ...capture, recording: generated.recording },
          scenario: options.scenario, scenarioFingerprint, mode: options.mode, vmUrl: options.vmUrl,
          cwd: this.options.cwd, signal: context?.signal });
      }
      const registry = new CommandRegistry();
      registerFinite(registry, this.options.offline ? {} : { app: { sessionProvider: async () => { await this.open(); return this.session!; } } });
      registerMap(registry, this.options.offline ? undefined : { sessionProvider: async () => { await this.open(); return this.session!; } });
      registerFlow(registry, this.options.offline ? undefined : { sessionProvider: async () => { await this.open(); return this.session!; } });
      const { registerTdd } = await import('../registry/tdd.js');
      registerTdd(registry, this.options.offline ? undefined : this);
      if (this.options.offline) {
        registerNative(registry);
        registerExplore(registry);
      }
      const definition = registry.definitions.get(command);
      if (this.options.offline) {
        if (!definition || ![...isolatedKinds,'catalog'].includes(command)) throw new CliError('INVALID_INPUT', 'Invalid isolated command.', 2);
        let output = '';
        const result = await definition.execute(definition.input.strict().parse(input), {
          cwd: this.options.cwd, session: context?.session, requestId: context?.requestId ?? 'local',
          signal: context?.signal ?? new AbortController().signal,
          onProgress: context?.onProgress,
          onOutput: text => { output = (output + text).slice(-65536); },
        });
        return command === 'init' ? { result, output } : result;
      }
      if (!definition || command === 'mock.start' || (command !== 'map.refresh' && !command.startsWith('tdd.') && !command.startsWith('app.') && !command.startsWith('scenario.') && !command.startsWith('mock.') && !command.startsWith('flow.review-'))) throw new CliError('INVALID_INPUT', `Command cannot execute in a connection session: ${command}`, 2);
      const parsed = definition.input.strict().parse(input);
      const result = await definition.execute(parsed, { cwd: this.options.cwd, requestId: context?.requestId ?? 'local', signal: context?.signal ?? new AbortController().signal });
      context?.signal?.throwIfAborted();
      return result;
    });
    // Runtime cycle timeouts can return before the executor settles; retain host ownership until idle.
    this.queue = run.catch(() => {}).then(async () => {
      await this.runtime?.whenIdle();
      context?.signal?.removeEventListener('abort', abort);
      if (context?.signal?.aborted) await this.discardSession(context.signal);
    });
    return run;
  }
  async close(keepAppAlive = false): Promise<void> {
    await this.retainedApp?.stop();
    this.retainedApp = undefined;
    this.closing = true;
    await this.queue;
    this.closed = true;
    try { if (this.runtime) await this.stopRuntime(keepAppAlive); }
    finally { await this.session?.driver.dispose(); this.session = undefined; }
  }
}
