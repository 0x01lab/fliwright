import {
  afterAll,
  afterEach as vitestAfterEach,
  beforeAll,
  beforeEach as vitestBeforeEach,
  describe,
  expect as vitestExpect,
  test as vitestTest,
} from 'vitest';
import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import {
  AgentRuntime,
  AssertRuntime,
  AiRuntime,
  Assertion,
  FileLogSink,
  FliwrightDriver,
  FlowRuntime,
  JsonlLogSink,
  MockRuntime,
  PassiveAgent,
  Page as FliwrightPage,
  PrettyLogFormatter,
  readWorkspaceConfigSync,
  resolveFliwrightRunsRoot,
  resolveFliwrightCacheRoot,
  resolveFliwrightProjectRoot,
  StructuredLogger,
  TimelineArtifactStore,
  RunArtifactStore,
  EvidenceCapture,
  createExpect,
  resolveAiConfig,
  ScenarioCoordinator,
  ScenarioResolver,
  fingerprintScenario,
  DEFAULT_FLIWRIGHT_CONFIG,
  EndpointLeaseManager,
  mergeFliwrightConfig,
  readFliwrightEnvironment,
  NativeLocator,
  CameraTestController,
  BiometricTestController,
} from '@fliwright/core';
import type { NativeConfig, NativePage, DeviceController, NativeAssertion, RunSessionResult } from '@fliwright/core';
import type { AiRuntimeConfig, AgentPolicy, EvidenceRequest, EvidenceResult, FliwrightLogger, FliwrightLogLevel, FliwrightLogEvent, FliwrightPlugin, FliwrightRecordingConfig, Locator, LogSink, Page, RecordingMode, ScenarioExecutionMode, TestScenario, VirtualUser, TimelineRunMode, TimelineRecorder, TimelineNode } from '@fliwright/core';
import type { TestAPI } from 'vitest';
import { requireAttemptContext } from './AttemptContext.js';
import { getTaskEndpointLease, setTaskEndpointLease, finishTaskEndpointLeasePhase, resetTaskOwnershipPhases } from './TaskEndpointLease.js';
import { withTaskPreparation } from './TestRegistration.js';
import { prepareTaskNativeSession, taskNativeRuntime, verifyTaskNativeBinding, type NativeDeviceProvider } from './TaskNativeSession.js';
import { prepareTaskDeviceScenario, taskScenario, taskScenarioKey, validateTaskDeviceScenario } from './TaskScenarioPreparation.js';
import { prepareTaskManagedApp } from './TaskManagedApp.js';
export { createParityTest, type ParityTestBindings } from './parity/createParityTest.js';
export type { FlutterParityBindings } from './parity/FlutterTarget.js';
export { FliwrightRunner, createFliwrightRunner } from './runner.js';
export type { FliwrightRunnerOptions, FliwrightRunnerConstructor } from './runner.js';
export { fliwrightPreset } from './preset.js';
export { FliwrightRecoveryReporter } from './RecoveryReporter.js';
export { getIosSimulatorDiagnostics, type IosSimulatorDiagnostics } from './IosSimulatorDiagnostics.js';
export type { FliwrightVitestPresetOptions } from './preset.js';
export type { NativeDeviceProvider } from './TaskNativeSession.js';

export type FliwrightLogFormat = 'pretty' | 'compact' | 'jsonl' | 'silent';
export type FliwrightLogOutput = 'stderr' | 'stdout' | 'file' | 'jsonl-file';

export interface FliwrightLogConfig {
  level?: FliwrightLogLevel;
  format?: FliwrightLogFormat;
  outputs?: FliwrightLogOutput[];
  filePath?: string;
  jsonlPath?: string;
}

declare module 'vitest' {
  interface TaskMeta {
    /** Plain-text description displayed in the Fliwright Cloud case catalog. */
    fliwrightDescription?: string;
    /** Mobile OS required by this case. Omitted for portable cases. */
    fliwrightPlatform?: TestPlatform;
    /** Identity selected by test.as(), visible even if scenario preparation fails. */
    fliwrightUser?: RunSessionResult['virtualUser'];
  }
}

export interface FliwrightConfig {
  native?: NativeConfig;
  vmServiceUrl: string;
  plugins?: FliwrightPlugin[];
  timeout?: number;
  screenshot?: 'file' | 'base64' | 'off';
  ai?: AiRuntimeConfig;
  mode?: TimelineRunMode;
  requireAssertions?: boolean;
  agentPolicy?: AgentPolicy;
  timelineDir?: string;
  runsRoot?: string;
  cacheRoot?: string;
  projectRoot?: string;
  log?: FliwrightLogConfig;
  /** Named, composable environment declarations used by `test.scenario(name)`. */
  scenarios?: Record<string, TestScenario>;
  users?: Record<string, VirtualUser>;
  /** Attach to an already running app, or prepare a waiting test-only app before its first frame. */
  scenarioMode?: ScenarioExecutionMode;
  defaultScenario?: string;
  recording?: Partial<FliwrightRecordingConfig>;
}

export function defineConfig(overrides: Partial<FliwrightConfig> & { vmServiceUrl: string }): FliwrightConfig {
  return {
    timeout: 5000,
    screenshot: 'file',
    recording: { ...DEFAULT_FLIWRIGHT_CONFIG.recording, ...overrides.recording },
    ...overrides,
  };
}

/**
 * Decide where run artifacts go for a fliwright test run.
 * Precedence is implemented by @fliwright/core:
 * explicit config.runsRoot > FLIWRIGHT_RUNS_ROOT env > machine-local project partition.
 */
export function resolveRunsRoot(config: { runsRoot?: string; projectRoot?: string }): string {
  return resolveFliwrightRunsRoot({
    runsRoot: config.runsRoot,
    projectRoot: config.projectRoot ?? process.env.FLIWRIGHT_PROJECT_ROOT ?? resolveFliwrightProjectRoot(),
  });
}

const sharedDrivers = new Map<string, Promise<FliwrightDriver>>();
const endpointLeases = new EndpointLeaseManager();
let nextPluginId = 1;
const pluginIds = new WeakMap<FliwrightPlugin, number>();

interface FliwrightTestContext {
  driver: FliwrightDriver;
  testName: string;
  timeline?: FliwrightTimelineContext;
}

const testContext = new AsyncLocalStorage<FliwrightTestContext>();
let currentTestContext: FliwrightTestContext | null = null;

type FliwrightHookContext = {
  page: Page;
};

type FliwrightHook = (context: FliwrightHookContext, suite: unknown) => unknown | Promise<unknown>;

interface FliwrightTimelineContext {
  recorder: TimelineRecorder;
  driver?: FliwrightDriver;
  artifactStore: TimelineArtifactStore;
  runId: string;
  logger: FliwrightLogger;
  timelinePath?: string;
  runSession?: import('@fliwright/core').RunSession;
}

export interface FliwrightFixtures {
  cameraTest: CameraTestController;
  biometricTest: BiometricTestController;
  native: NativePage;
  device: DeviceController;
  driver: FliwrightDriver;
  page: Page;
  aiRuntime: AiRuntime;
  flow: FlowRuntime;
  mock: MockRuntime;
  agent: AgentRuntime;
  assert: AssertRuntime;
  timeline: FliwrightTimelineContext;
  logger: FliwrightLogger;
}

export type TestPlatform = 'ios' | 'android';
export type FliwrightTest = ScenarioEnabledFliwrightTest;

/** Vitest registration API with a named environment selected, including for/each and modifiers. */
export interface ScenarioTest<TFixtures extends FliwrightFixtures = FliwrightFixtures> extends TestAPI<TFixtures> {
  platform(platform: TestPlatform): TestAPI<TFixtures>;
}

export interface UserTest<TFixtures extends FliwrightFixtures = FliwrightFixtures> extends ScenarioTest<TFixtures> {
  scenario(name: string): ScenarioTest<TFixtures>;
}

export interface ScenarioEnabledFliwrightTest<TFixtures extends FliwrightFixtures = FliwrightFixtures> extends UserTest<TFixtures> {
  /** Start each attempt from the named user's fixed scenario baseline. */
  as(userId: string): UserTest<TFixtures>;
}

const scenarioConfigs = new WeakMap<object, () => FliwrightConfig>();
const nativeProviders = new WeakMap<object, NativeDeviceProvider | undefined>();

export type FliwrightProjectFixtures = Record<
  string,
  (fixtures: FliwrightFixtures, use: (value: unknown) => Promise<void>) => Promise<void>
>;

export interface CreateFliwrightTestOptions {
  /** Custom platform integration; the provider must verify VM/device process binding. */
  nativeDeviceProvider?: NativeDeviceProvider;
  /** When set, fixtures use this driver instead of the worker's endpoint-specific cache. */
  driverProvider?: (context: { vmServiceUrl: string }) => Promise<FliwrightDriver>;
}

export function createFliwrightTest(
  config: FliwrightConfig,
  options?: CreateFliwrightTestOptions,
): ScenarioEnabledFliwrightTest {
  // Persistent Vitest workers reuse fixture modules across reruns. Resolve
  // process settings at fixture use so a new run does not retain the old root.
  const resolveConfig = (): FliwrightConfig => ({ ...config,
    ...mergeFliwrightConfig({ environment: readFliwrightEnvironment(process.env), explicit: config }),
  });
  const taskConfig = (task: import('vitest').RunnerTestCase): FliwrightConfig => {
    const config = resolveConfig();
    const endpoint = requireAttemptContext(task).managedApp;
    return endpoint ? { ...config, vmServiceUrl: endpoint.url } : config;
  };
  const resolveDriver = (task: import('vitest').RunnerTestCase): Promise<FliwrightDriver> => {
    const attempt = requireAttemptContext(task);
    const connect = () => options?.driverProvider
      ? options.driverProvider({ vmServiceUrl: taskConfig(task).vmServiceUrl })
      : getSharedDriver(taskConfig(task), !!attempt.managedApp);
    if (!attempt.managedApp) return connect();
    if (!attempt.managedAppDriver) {
      const pending = attempt.managedAppDriver = connect();
      attempt.cleanupManagedAppDriver = async signal => {
        const driver = await pending.catch(() => undefined);
        if (driver) await driver.dispose({ signal });
      };
    }
    return attempt.managedAppDriver;
  };
  let fliwrightTest = vitestTest.extend<FliwrightFixtures & { _fliwrightEndpointLease: undefined; _fliwrightNativeReadback: undefined }>({
    _fliwrightNativeReadback: [async ({ task, timeline }, use) => {
      const attempt = requireAttemptContext(task);
      if (attempt.managedApp?.nativeApp) {
        const scenario = taskScenario(task, resolveConfig());
        await verifyTaskNativeBinding(task, await resolveDriver(task), attempt.attemptId, scenario);
      }
      void timeline;
      await use(undefined);
    }, { auto: true }],
    _fliwrightEndpointLease: [async ({ task }, use) => {
      await requireAttemptContext(task).beforeFixtures?.();
      resetTaskOwnershipPhases(task);
      await prepareTaskManagedApp(task, taskScenario(task, resolveConfig()), resolveConfig().scenarioMode, task.context.signal, resolveConfig().native?.enabled);
      await prepareTaskDeviceScenario(task, taskScenario(task, resolveConfig()), resolveConfig(), task.context.signal);
      if (resolveConfig().native?.enabled) {
        const attempt = requireAttemptContext(task);
        await taskNativeRuntime(task, attempt.session, attempt.attemptId);
      }
      const endpoint = taskConfig(task).vmServiceUrl.trim();
      if (endpoint && !getTaskEndpointLease(task)) setTaskEndpointLease(task, await endpointLeases.acquire(endpoint, { signal: task.context.signal }));
      if (endpoint && getTaskEndpointLease(task)) {
        // A retry retains ownership but starts a fresh fixture lifecycle.
        setTaskEndpointLease(task, getTaskEndpointLease(task)!);
      }
      try { await use(undefined); }
      finally {
        // Dynamic skip bypasses onAfterRunTask. Normal tasks retain ownership
        // through runner evidence/finalization and all retries.
        try {
          // Vitest 4.1 sets pending before unwinding an aroundEach skip;
          // that field is present at runtime but omitted from TaskResult.
          const pendingSkip = (task.result as { pending?: boolean } | undefined)?.pending === true;
          if ((task.result?.state === 'skip' || pendingSkip) && !requireAttemptContext(task).runnerEntered) {
            await requireAttemptContext(task).onSetupSkipped?.();
          }
        } finally { await finishTaskEndpointLeasePhase(task, 'cleanupComplete'); }
      }
    }, { auto: true }],
    timeline: async ({ task, _fliwrightEndpointLease }, use) => {
      void _fliwrightEndpointLease;
      const config = taskConfig(task);
      const testName = getTestName(task);
      const attempt = requireAttemptContext(task);
      const cwd = config.projectRoot ?? process.env.FLIWRIGHT_PROJECT_ROOT ?? config.timelineDir ?? resolveFliwrightProjectRoot();
      const runsRoot = resolveRunsRoot({ runsRoot: config.runsRoot, projectRoot: cwd });
      const store = new RunArtifactStore({ runsRoot, runId: attempt.runId });
      const logger = createRunLogger(config, {
        runId: attempt.runId, testName, mode: config.mode ?? 'test',
        runDir: store.attemptDir(task.id, attempt.attemptId),
      });
      await attempt.configure({ runsRoot, mode: config.mode ?? 'test', logger, recordingMode: config.recording?.mode,
        testFinalizationBudgetMs: config.recording?.testFinalizationBudgetMs });
      if (config.vmServiceUrl.trim()) {
        const lease = getTaskEndpointLease(task);
        attempt.session.configureEndpointLease(lease ? {
          run: (endpoint, execute) => lease.run(() => endpointLeases.run(endpoint, execute)),
        } : endpointLeases, config.vmServiceUrl);
      }
      const timeline: FliwrightTimelineContext = { recorder: attempt.recorder,
        artifactStore: attempt.artifactStore, runId: attempt.runId, logger, runSession: attempt.session };
      if (config.native?.enabled) {
        const runtime = await taskNativeRuntime(task, attempt.session, attempt.attemptId);
        runtime.configureEvidence({ artifactStore: attempt.artifactStore,
          timeoutMs: config.recording?.failureCaptureBudgetMs ?? DEFAULT_FLIWRIGHT_CONFIG.recording.failureCaptureBudgetMs,
          getSignal: () => attempt.finalizationSignal });
      }
      attempt.onFailure = async (error, node, signal) => {
        await writeFailureProjection(timeline, error, node, config, signal);
        if (!signal.aborted) attempt.failureContextPath = 'failures.json';
      };
      if (config.agentPolicy?.passive === true && (config.agentPolicy.onFailure ?? 'diagnose') === 'diagnose') {
        attempt.beforeFinish = (signal) => diagnoseTimelineFailures(timeline, config, () => resolveDriver(task), signal,
          () => Math.max(1, attempt.finalization.remainingMs - attempt.persistenceReserveMs));
      }
      const ctx = testContext.getStore();
      if (ctx) ctx.timeline = timeline;

      attempt.validate = () => {
        const required = config.requireAssertions ?? config.recording?.requireAssertions
          ?? (config.mode !== 'script' && DEFAULT_FLIWRIGHT_CONFIG.recording.requireAssertions);
        if (required && !timeline.recorder.toJSON().nodes.some((node) => node.kind === 'assertion')
          // The runner resets Vitest counts before every attempt, after aroundEach fixtures resolve.
          && (vitestExpect.getState().assertionCalls ?? 0) === 0
          && task.context.expect.getState().assertionCalls === 0) {
          return new Error('Test mode requires at least one executed assertion, but none were recorded. Add an assertion or use script mode.');
        }
        return undefined;
      };
      logger.info(`${config.mode === 'script' ? 'Script' : 'Test'} started`);
      await use(timeline);
    },
    driver: async ({ task, timeline }, use) => {
      const driver = await resolveDriver(task);
      timeline.driver = driver;
      const testName = getTestName(task);
      const previous = currentTestContext;
      const ctx: FliwrightTestContext = { driver, testName, timeline };
      currentTestContext = ctx;
      let useFailed = false;
      try {
        const scenario = taskScenario(task, resolveConfig());
        const required = task.meta.fliwrightPlatform;
        if (required) {
          const vm = await driver.sendRequest('getVM') as { operatingSystem?: string };
          const actual = vm?.operatingSystem?.toLowerCase();
          if (actual !== required) throw new Error(`Test requires ${required}, connected VM reports ${actual || 'unknown platform'}.`);
        }
        driver.clearDiagnostics?.();
        await verifyTaskNativeBinding(task, driver, requireAttemptContext(task).attemptId, scenario);
        await testContext.run(ctx, async () => {
          await use(driver);
        });
      } catch (error) {
        useFailed = true;
        throw error;
      } finally {
        currentTestContext = previous;
        if (options?.driverProvider && !requireAttemptContext(task).managedApp) {
          const attempt = requireAttemptContext(task);
          try {
            // Calling dispose even after an earlier stage exhausts its budget
            // still initiates transport cleanup; only the wait is bounded.
            if (attempt.finalization.remainingMs <= attempt.persistenceReserveMs) {
              const controller = new AbortController();
              controller.abort(new Error('Driver cleanup exceeded the test finalization budget.'));
              void driver.dispose({ signal: controller.signal }).catch((error: unknown) => attempt.recordEvidenceIssue(error));
            }
            await attempt.finalization.run('Driver cleanup', (signal) => driver.dispose({ signal }), attempt.persistenceReserveMs);
          } catch (error) {
            attempt.recordEvidenceIssue(error);
            if (!useFailed && task.result?.state !== 'fail') throw error;
          }
        }
      }
    },
    native: async ({ task, timeline, driver }, use) => {
      void driver;
      const attempt = requireAttemptContext(task);
      await use((await taskNativeRuntime(task, attempt.session, attempt.attemptId)).native);
    },
    device: async ({ task, timeline, driver }, use) => {
      void driver;
      const attempt = requireAttemptContext(task);
      await use((await taskNativeRuntime(task, attempt.session, attempt.attemptId)).device);
    },
    cameraTest: async ({ task, driver, timeline }, use) => {
      const camera = await CameraTestController.create(driver.app, { runSession: timeline.runSession });
      const errors: unknown[] = [];
      try { await use(camera); }
      catch (error) { errors.push(error); }
      try {
        const attempt = requireAttemptContext(task);
        await attempt.finalization.run('Camera test cleanup', signal => camera.dispose({ signal }), attempt.persistenceReserveMs);
      }
      catch (error) {
        errors.push(error);
        if (task.result) {
          task.result.state = 'fail';
          delete (task.result as { pending?: boolean }).pending;
        }
      }
      if (errors.length === 1) throw errors[0];
      if (errors.length) throw new AggregateError(errors, 'Camera test body and cleanup failed.');
    },
    biometricTest: async ({ task, driver, timeline }, use) => {
      const biometric = await BiometricTestController.create(driver.app, { runSession: timeline.runSession, signal: task.context.signal });
      const errors: unknown[] = [];
      try { await use(biometric); }
      catch (error) { errors.push(error); }
      try {
        const attempt = requireAttemptContext(task);
        await attempt.finalization.run('Biometric test cleanup', signal => biometric.dispose({ signal }), attempt.persistenceReserveMs);
      } catch (error) {
        errors.push(error);
        if (task.result) {
          task.result.state = 'fail';
          delete (task.result as { pending?: boolean }).pending;
        }
      }
      if (errors.length === 1) throw errors[0];
      if (errors.length) throw new AggregateError(errors, 'Biometric test body and cleanup failed.');
    },
    page: async ({ task, timeline, driver }, use) => {
      const config = resolveConfig();
      timeline.driver = driver;
      const testName = getTestName(task);

      const ctx: FliwrightTestContext = { driver, testName, timeline };
      const previous = currentTestContext;
      currentTestContext = ctx;
      try {
        await testContext.run(ctx, async () => {
          const page = new FliwrightPage((method, params) => driver.sendRequest(method, params), {
            recorder: timeline.recorder, artifactStore: timeline.artifactStore, runSession: timeline.runSession,
          });
          configureRunSessionEvidence(timeline, page, config, () => requireAttemptContext(task).finalizationSignal);
          const recordingMode = config.recording?.mode ?? parseRecordingMode(process.env.FLIWRIGHT_RECORDING_MODE) ?? 'standard';
          if (recordingMode !== 'off') await captureTestLifecycleScreenshot(timeline, page, 'start');
          try {
            await use(page);
          } finally {
            if (recordingMode !== 'off' && (config.recording?.testFinalScreenshots ?? DEFAULT_FLIWRIGHT_CONFIG.recording.testFinalScreenshots)) {
              await requireAttemptContext(task).finalizeStep('Final screenshot', async (signal) => {
                if (!signal.aborted) await captureTestLifecycleScreenshot(timeline, page, 'finish', signal);
              });
            }
          }
        });
      } finally {
        currentTestContext = previous;
      }
    },
    aiRuntime: async ({ task, timeline, driver }, use) => {
      const config = resolveConfig();
      timeline.driver = driver;
      const testName = getTestName(task);
      const runtime = new AiRuntime(resolveAiConfig(config.ai), {
        attemptDir: timeline.artifactStore.runDir,
        page: driver.page,
        driver,
        testName,
        runId: timeline.runId,
        cwd: process.cwd(),
      });
      await use(runtime);
    },
    flow: async ({ page, timeline }, use) => {
      await use(new FlowRuntime({ recorder: timeline.recorder, artifactStore: timeline.artifactStore, page,
        runSession: timeline.runSession }));
    },
    mock: async ({ driver, timeline }, use) => {
      await use(new MockRuntime(driver.mock, timeline.recorder));
    },
    agent: async ({ aiRuntime, timeline }, use) => {
      await use(new AgentRuntime({ aiRuntime, recorder: timeline.recorder }));
    },
    assert: async ({ page, mock, timeline }, use) => {
      await use(new AssertRuntime({
        page,
        mock,
        recorder: timeline.recorder,
        artifactStore: timeline.artifactStore,
      }));
    },
    logger: async ({ timeline }, use) => {
      await use(timeline.logger);
    },
  });

  const selected = resolveConfig().defaultScenario;
  if (selected) {
    fliwrightTest = fliwrightTest.extend({
      _fliwrightDefaultScenario: [async ({ task, driver, timeline }, use) => {
        // A user selection already includes the default in its single composed scenario.
        if (taskScenarioKey in task.meta) return use(undefined);
        const selectedScenario = new ScenarioResolver(resolveConfig().scenarios ?? {}).resolve(selected);
        const node = timeline.recorder.startNode('step', `Scenario: ${selected}`, { metadata: { scenarioName: selected } });
        const attempt = requireAttemptContext(task);
        const report = await new ScenarioCoordinator(driver).apply(selectedScenario, { mode: resolveConfig().scenarioMode ?? 'attach',
          attemptId: attempt.attemptId, devicePreparation: attempt.devicePreparation });
        timeline.recorder.passNode(node.id, { scenarioFingerprint: fingerprintScenario(selectedScenario),
          ...(report.mocks ? { mockRuleSet: report.mocks } : {}),
          ...(report.device ? { devicePreparation: report.device } : {}) });
        await use(undefined);
      }, { auto: true }],
    });
  }
  return withScenarioSupport(fliwrightTest as unknown as TestAPI<FliwrightFixtures>, resolveConfig, options?.nativeDeviceProvider);
}

function withScenarioSupport<TFixtures extends FliwrightFixtures>(
  test: TestAPI<TFixtures>, resolveConfig: () => FliwrightConfig, nativeDeviceProvider?: NativeDeviceProvider,
): ScenarioEnabledFliwrightTest<TFixtures> {
  const prepare = async (task: import('vitest').RunnerTestCase, signal: AbortSignal): Promise<void> => {
    const config = resolveConfig();
    const scenario = taskScenario(task, config);
    validateTaskDeviceScenario(scenario, config.native);
    requireAttemptContext(task).configureRecordingPolicy({ recordingMode: config.recording?.mode,
      testFinalizationBudgetMs: config.recording?.testFinalizationBudgetMs });
    await prepareTaskNativeSession(task, config.native, signal, nativeDeviceProvider);
    await prepareTaskManagedApp(task, scenario, config.scenarioMode, signal, config.native?.enabled);
    if (config.native?.enabled) {
      const attempt = requireAttemptContext(task);
      await taskNativeRuntime(task, attempt.session, attempt.attemptId);
    }
    await prepareTaskDeviceScenario(task, scenario, config, signal);
    const endpoint = (requireAttemptContext(task).managedApp?.url ?? config.vmServiceUrl).trim();
    if (endpoint && !getTaskEndpointLease(task)) {
      const lease = await endpointLeases.acquire(endpoint, { signal: AbortSignal.any([signal, task.context.signal]) });
      if (signal.aborted) {
        await lease.release();
        signal.throwIfAborted();
      }
      setTaskEndpointLease(task, lease);
    }
  };
  function registration(base: TestAPI<TFixtures>, meta: Partial<import('vitest').TaskMeta> = {}): ScenarioTest<TFixtures> {
    const registered = withTaskPreparation(base, prepare, meta) as ScenarioTest<TFixtures>;
    registered.platform = (platform) => {
      if (platform !== 'ios' && platform !== 'android') throw new Error('Test platform must be ios or android.');
      // Require the checked driver even when the test body uses only project fixtures.
      const checked = base.extend({
        _fliwrightPlatform: [async ({ driver }, use) => {
          void driver;
          await use(undefined);
        }, { auto: true }],
      }) as unknown as TestAPI<TFixtures>;
      return withTaskPreparation(checked, prepare, { ...meta, fliwrightPlatform: platform });
    };
    return registered;
  }
  const scenarioTest = registration(test) as ScenarioEnabledFliwrightTest<TFixtures>;
  scenarioConfigs.set(scenarioTest, resolveConfig);
  nativeProviders.set(scenarioTest, nativeDeviceProvider);
  function registerScenario(config: FliwrightConfig, scenario: TestScenario, scenarioName: string,
    virtualUser?: RunSessionResult['virtualUser']): ScenarioTest<TFixtures> {
    const metadata = { scenarioName, ...(virtualUser ? { virtualUser } : {}) };
    // The automatic fixture adds preparation without wrapping the handler, so
    // Vitest still discovers and lazily injects its project fixture dependencies.
    const prepared = test.extend({
      _fliwrightScenario: [async ({ task, driver, timeline }, use) => {
        const scenarioNode = timeline.recorder.startNode('step', `Scenario: ${scenarioName}`, { metadata });
        await timeline.recorder.flushProgress();
        const attempt = requireAttemptContext(task);
        const report = await new ScenarioCoordinator(driver).apply(scenario, {
          mode: config.scenarioMode ?? 'attach',
          attemptId: attempt.attemptId, devicePreparation: attempt.devicePreparation,
        });
        timeline.recorder.passNode(scenarioNode.id, {
          scenarioFingerprint: fingerprintScenario(scenario),
          ...(report.mocks ? { mockRuleSet: report.mocks } : {}),
          ...(report.device ? { devicePreparation: report.device } : {}),
        });
        await timeline.recorder.flushProgress();
        await use(undefined);
      }, { auto: true }],
    }) as unknown as TestAPI<TFixtures>;
    const meta: Partial<import('vitest').TaskMeta> = virtualUser ? { fliwrightUser: virtualUser } : {};
    Object.assign(meta, { [taskScenarioKey]: scenario });
    return registration(prepared, meta);
  }
  function checkSelection(config: FliwrightConfig, name: string): void {
    if (config.defaultScenario && config.defaultScenario !== name) {
      throw new Error(`Explicit scenario '${name}' conflicts with selected scenario '${config.defaultScenario}'.`);
    }
  }
  scenarioTest.scenario = (name) => {
    const config = resolveConfig();
    checkSelection(config, name);
    if (config.defaultScenario === name) return scenarioTest;
    if (!config.scenarios) throw new Error(`Test scenario '${name}' was requested, but defineConfig({ scenarios }) is missing.`);
    return registerScenario(config, new ScenarioResolver(config.scenarios).resolve(name), name);
  };
  scenarioTest.as = (id) => {
    const config = resolveConfig();
    const users = config.users ?? {};
    const resolver = new ScenarioResolver(config.scenarios ?? {}, users);
    const select = (extra?: string) => {
      const scenario = resolver.resolveUser(id, extra);
      return registerScenario(config, scenario, scenario.name, { id, name: users[id].name });
    };
    const userTest = select(config.defaultScenario) as UserTest<TFixtures>;
    userTest.scenario = (name) => {
      checkSelection(config, name);
      return select(name);
    };
    return userTest;
  };
  return scenarioTest;
}

export function extendFliwrightTest<
  TProjectFixtures extends Record<string, unknown>,
  TBaseFixtures extends FliwrightFixtures = FliwrightFixtures,
>(
  base: TestAPI<TBaseFixtures>,
  fixtures: {
    [K in keyof TProjectFixtures]: (
      fixtures: Omit<TProjectFixtures, K> & TBaseFixtures,
      use: (value: TProjectFixtures[K]) => Promise<void>,
    ) => Promise<void>;
  },
): ScenarioEnabledFliwrightTest<TBaseFixtures & TProjectFixtures> {
  const resolveConfig = scenarioConfigs.get(base);
  if (!resolveConfig) throw new Error('extendFliwrightTest requires a base from createFliwrightTest or extendFliwrightTest.');
  const extended = base.extend<TProjectFixtures>(fixtures as never) as unknown as TestAPI<TBaseFixtures & TProjectFixtures>;
  return withScenarioSupport(extended, resolveConfig, nativeProviders.get(base));
}

function configureRunSessionEvidence(timeline: FliwrightTimelineContext, page: Page, config: FliwrightConfig,
  getFinalizationSignal: () => AbortSignal | undefined): void {
  const session = timeline.runSession;
  if (!session) return;
  const mode: RecordingMode = config.recording?.mode ?? parseRecordingMode(process.env.FLIWRIGHT_RECORDING_MODE) ?? 'standard';
  const budget = config.recording?.failureCaptureBudgetMs ?? DEFAULT_FLIWRIGHT_CONFIG.recording.failureCaptureBudgetMs;
  const capture = new EvidenceCapture({ totalBudgetMs: budget, channelTimeoutMs: budget / 3 });
  // A standalone screenshot may span a route transition and a cold Flutter frame.
  const timeout = config.recording?.screenshotTimeoutMs ?? DEFAULT_FLIWRIGHT_CONFIG.recording.screenshotTimeoutMs;
  const screenshots = new EvidenceCapture({ totalBudgetMs: timeout, channelTimeoutMs: timeout });
  session.registerEvidenceProvider('flutter', async (request: EvidenceRequest): Promise<EvidenceResult> => {
      if (mode === 'off' && request.reason !== 'explicit') return { status: 'disabled' };
      const signal = getFinalizationSignal();
      const suffix = `${request.operationId ?? 'checkpoint'}-${request.reason}`;
      const sources = {
        screenshot: async (channel: AbortSignal) => {
          const screenshot = await page.screenshot({ pixelRatio: 1, waitForAnimations: true });
          channel.throwIfAborted();
          return timeline.artifactStore.writeScreenshot(suffix, screenshot);
        },
        snapshot: async (channel: AbortSignal) => {
          const snapshot = await page.snapshot();
          channel.throwIfAborted();
          return timeline.artifactStore.writeSnapshot(suffix, snapshot);
        },
        diagnostics: async (channel: AbortSignal) => {
          const frame = await page.captureFrame({ screenshot: false, snapshot: false, diagnostics: true });
          channel.throwIfAborted();
          return timeline.artifactStore.writeDiagnostics(suffix, frame.diagnostics ?? frame);
        },
      };
      const standalone = request.kind === 'screenshot' ? screenshots : capture;
      const result = request.reason === 'failure'
        ? await capture.capture(suffix, sources, { signal })
        : await standalone.capture(`${suffix}-${request.kind}`, { [request.kind]: sources[request.kind] }, { signal });
      const channel = result.channels[request.kind];
      const artifact = channel.value as { path: string } | undefined;
      return { status: channel.status, ...(artifact ? { artifactPaths: [artifact.path] } : {}),
        ...(artifact && request.kind === 'screenshot' ? { artifactMetadata: { pixelRatio: 1 } } : {}),
        ...(channel.error ? { error: channel.error } : {}) };
  });
}

async function captureTestLifecycleScreenshot(
  timeline: FliwrightTimelineContext,
  page: Page,
  reason: 'start' | 'finish',
  signal?: AbortSignal,
): Promise<void> {
  const node = timeline.recorder.startNode('step', `Test ${reason} screenshot`, {
    metadata: { lifecycle: reason },
  });
  await timeline.recorder.flushProgress();
  if (signal?.aborted) return;
  const result = await timeline.runSession?.checkpoint({ kind: 'screenshot', reason })
    ?? { status: 'disabled' as const };
  if (signal?.aborted) return;
  const artifacts = result.artifactPaths?.map((path) => ({ kind: 'screenshot', path, mimeType: 'image/png' })) ?? [];
  if (artifacts.length) timeline.recorder.addArtifacts(node.id, artifacts);
  timeline.recorder.passNode(node.id, { evidenceStatus: result.status });
  await timeline.recorder.flushProgress();
}

export function createFliwrightScript(config: FliwrightConfig) {
  return createFliwrightTest({ ...config, mode: 'script', requireAssertions: false });
}

export const test = createFliwrightTest(testConfigFromEnv());

export const script = createFliwrightScript(testConfigFromEnv());

export function beforeEach(hook: FliwrightHook, timeout?: number): void {
  vitestBeforeEach<FliwrightHookContext>(hook, timeout);
}

export function afterEach(hook: FliwrightHook, timeout?: number): void {
  vitestAfterEach<FliwrightHookContext>(hook, timeout);
}

export { afterAll, beforeAll, describe };

export function expect(locator: NativeLocator, title?: string): NativeAssertion;
export function expect(locator: Locator, title?: string): Assertion;
export function expect(locator: Locator | NativeLocator, title?: string): Assertion | NativeAssertion {
  if (locator instanceof NativeLocator) return locator.expect(title);
  const context = testContext.getStore() ?? currentTestContext;
  const locatorTimeline = locator.assertionTimeline;
  if (!context) return createExpect(locator, undefined, { ...locatorTimeline, title: title ?? locatorTimeline?.title });
  return new Assertion(
    locator,
    false,
    undefined,
    process.env.FLIWRIGHT_RECORDING_REPLAY === '1' ? undefined : context.driver.healing,
    context.testName,
    (method, params) => context.driver.sendRequest(method, params),
    locatorTimeline?.recorder
      ? { ...locatorTimeline, title: title ?? locatorTimeline.title }
      : context.timeline
      ? {
        title,
        recorder: context.timeline.recorder,
        artifactStore: context.timeline.artifactStore,
        page: context.driver.page,
        runSession: context.timeline.runSession,
      }
      : { title },
  );
}

/** Project the same saved evidence to the CLI/MCP report; never recapture it. */
async function writeFailureProjection(
  timeline: FliwrightTimelineContext, error: unknown, node: TimelineNode, config: FliwrightConfig, signal: AbortSignal,
): Promise<void> {
  const outputPath = join(timeline.artifactStore.runDir, 'failures.json');
  const readArtifact = async (kind: string): Promise<Buffer | undefined> => {
    const artifact = node.artifacts?.find((item) => item.kind === kind);
    return artifact ? readFile(join(timeline.artifactStore.runDir, artifact.path)).catch(() => undefined) : undefined;
  };
  const [snapshot, diagnostics] = await Promise.all([readArtifact('snapshot'), readArtifact('diagnostics')]);
  if (signal.aborted) return;
  const dartDiagnostics = timeline.driver?.getDiagnostics({ limit: 50, streams: ['Logging', 'Stderr', 'Isolate'] }) ?? [];
  const screenshot = node.artifacts?.find((artifact) => artifact.kind === 'screenshot');
  const original = error as { message?: string; stack?: string; stacks?: Array<{ file: string; line: number }> };
  const lines = original.stack?.split('\n') ?? [];
  const frame = lines.find((line) => line.includes('.test.') || line.includes('.script.')) ?? lines[1] ?? '';
  const parsed = frame.match(/\(?((?:file:\/\/\/|\/|[A-Za-z]:\\)[^\n()]+):(\d+):(\d+)\)?$/);
  const source = original.stacks?.[0] ?? (parsed ? { file: parsed[1], line: Number(parsed[2]) } : undefined);
  let healingSuggestion: Record<string, unknown> | undefined;
  try {
    const report = timeline.driver?.healing.getReports(timeline.recorder.testName).at(-1);
    if (report) healingSuggestion = { originalSelector: report.originalSelector, suggestedSelector: report.suggestedSelector,
      confidence: report.confidence, scores: report.scores };
  } catch { /* Keep the original failure when no healing report is available. */ }
  const entry = {
    testName: timeline.recorder.testName,
    ...(healingSuggestion ? { healingSuggestion } : {}),
    assertion: { matcher: 'unknown', expected: 'pass', actual: original.message ?? String(error), timeout: config.timeout ?? 5000 },
    widgetTree: snapshot ? JSON.parse(snapshot.toString()) : { error: 'Evidence unavailable' },
    ...(diagnostics ? { diagnostics: JSON.parse(diagnostics.toString()) } : {}),
    ...(dartDiagnostics.length ? { dartDiagnostics } : {}),
    source: { file: source?.file ?? '<unknown>', line: source?.line ?? 0, snippet: original.message ?? String(error) },
    ...(screenshot && config.screenshot !== 'off' ? { screenshot: { mimeType: 'image/png', path: screenshot.path } } : {}),
    timestamp: node.startedAt,
  };
  await mkdir(dirname(outputPath), { recursive: true });
  const entries = await readFile(outputPath, 'utf8').then((text) => JSON.parse(text) as unknown[]).catch((): unknown[] => []);
  if (signal.aborted) return;
  entries.push(timeline.runSession?.redactReport(entry) ?? entry);
  await writeFile(outputPath, JSON.stringify(entries, null, 2), { signal });
}

async function getSharedDriver(config: FliwrightConfig, fresh = false): Promise<FliwrightDriver> {
  const vmServiceUrl = toWebSocketUrl(config.vmServiceUrl);
  if (!vmServiceUrl) {
    throw new Error(
      'No VM Service URL provided. Set FLIWRIGHT_VM_URL or FLIWRIGHT_VM_SERVICE_URL, or use createFliwrightTest({ vmServiceUrl }).',
    );
  }
  const cacheRoot = resolveFliwrightCacheRoot({ cacheRoot: config.cacheRoot,
    projectRoot: config.projectRoot ?? process.env.FLIWRIGHT_PROJECT_ROOT });
  const key = `${sharedDriverCacheKey(vmServiceUrl, config.plugins)}:${cacheRoot}`;
  let pending = fresh ? undefined : sharedDrivers.get(key);
  if (!pending) {
    pending = (async () => {
      const driver = new FliwrightDriver({ plugins: config.plugins, cacheRoot });
      try {
        await driver.connect(vmServiceUrl);
        await listenToDiagnostics(driver);
        return driver;
      } catch (error) {
        await driver.dispose().catch(() => undefined);
        throw error;
      }
    })();
    if (!fresh) sharedDrivers.set(key, pending);
  }
  try { return await pending; }
  catch (error) {
    if (sharedDrivers.get(key) === pending) sharedDrivers.delete(key);
    throw error;
  }
}

function sharedDriverCacheKey(vmServiceUrl: string, plugins: FliwrightPlugin[] | undefined): string {
  return JSON.stringify({
    vmServiceUrl,
    plugins: (plugins ?? []).map((plugin) => `${plugin.name}:${pluginIdentity(plugin)}`),
  });
}

function pluginIdentity(plugin: FliwrightPlugin): number {
  const existing = pluginIds.get(plugin);
  if (existing !== undefined) return existing;
  const id = nextPluginId++;
  pluginIds.set(plugin, id);
  return id;
}

async function listenToDiagnostics(driver: FliwrightDriver): Promise<void> {
  try {
    await driver.listenToDiagnostics();
  } catch {
    // Diagnostics are helpful for AI reports but should not prevent tests from running.
  }
}

function testConfigFromEnv(): FliwrightConfig {
  return {
    vmServiceUrl: toWebSocketUrl(
      process.env.FLIWRIGHT_VM_URL
      ?? process.env.FLIWRIGHT_VM_SERVICE_URL
      ?? readWorkspaceConfigSync().vmServiceUrl
      ?? '',
    ),
    timeout: parsePositiveInt(process.env.FLIWRIGHT_FAILURE_TIMEOUT_MS) ?? 5000,
    screenshot: parseScreenshotMode(process.env.FLIWRIGHT_SCREENSHOT_MODE),
    log: logConfigFromEnv(),
  };
}

function parseScreenshotMode(value: string | undefined): 'file' | 'base64' | 'off' {
  if (value === 'base64' || value === 'off') return value;
  return 'file';
}

function parseRecordingMode(value: string | undefined): RecordingMode | undefined {
  if (value === 'standard' || value === 'full' || value === 'off') return value;
  return undefined;
}

function parsePositiveInt(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function createRunLogger(
  config: FliwrightConfig,
  options: {
    runId: string;
    testName: string;
    mode: TimelineRunMode;
    runDir: string;
  },
): FliwrightLogger {
  const logConfig = mergeLogConfig(config.log, logConfigFromEnv());
  return new StructuredLogger({
    runId: options.runId,
    testName: options.testName,
    mode: options.mode,
    kind: options.mode === 'script' ? 'script' : 'test',
    level: logConfig.level ?? 'info',
    sinks: createLogSinks(logConfig, options.runDir),
  });
}

function createLogSinks(config: FliwrightLogConfig, runDir: string): LogSink[] {
  const format = config.format ?? 'pretty';
  if (format === 'silent') return [];

  const outputs = config.outputs ?? ['jsonl-file'];
  const sinks: LogSink[] = [];
  for (const output of outputs) {
    switch (output) {
      case 'stderr':
        sinks.push(new FileDescriptorLogSink(2, format));
        break;
      case 'stdout':
        sinks.push(new FileDescriptorLogSink(1, format));
        break;
      case 'file':
        sinks.push(new FileLogSink(resolveLogPath(config.filePath, runDir, 'logs/run.log'), new PrettyLogFormatter({ color: false })));
        break;
      case 'jsonl-file':
        sinks.push(new JsonlLogSink(resolveLogPath(config.jsonlPath, runDir, 'logs/events.jsonl')));
        break;
      default:
        break;
    }
  }
  return sinks;
}

class FileDescriptorLogSink implements LogSink {
  private readonly sink: LogSink;

  constructor(fd: 1 | 2, format: FliwrightLogFormat) {
    const stream = fd === 1 ? process.stdout : process.stderr;
    this.sink = new (class implements LogSink {
      write(event: FliwrightLogEvent): void {
        stream.write(`${formatEventForStream(event, format)}\n`);
      }
    })();
  }

  write(event: FliwrightLogEvent): void {
    void this.sink.write(event);
  }
}

function formatEventForStream(event: FliwrightLogEvent, format: FliwrightLogFormat): string {
  switch (format) {
    case 'jsonl':
      return JSON.stringify(event);
    case 'compact':
      return `${event.level.toUpperCase()} ${event.kind}: ${event.message}`;
    case 'pretty':
    default:
      return new PrettyLogFormatter({ color: true }).format(event);
  }
}

function resolveLogPath(path: string | undefined, runDir: string, fallback: string): string {
  const template = path ?? join(runDir, fallback);
  const expanded = template.replace('{runDir}', runDir);
  return resolve(process.cwd(), expanded);
}

function mergeLogConfig(primary?: FliwrightLogConfig, fallback?: FliwrightLogConfig): FliwrightLogConfig {
  return {
    ...fallback,
    ...primary,
    outputs: primary?.outputs ?? fallback?.outputs,
  };
}

function logConfigFromEnv(): FliwrightLogConfig | undefined {
  const level = parseLogLevel(process.env.FLIWRIGHT_LOG_LEVEL);
  const format = parseLogFormat(process.env.FLIWRIGHT_LOG_FORMAT);
  const outputs = parseLogOutputs(process.env.FLIWRIGHT_LOG_OUTPUT);
  const config: FliwrightLogConfig = {
    ...(level ? { level } : {}),
    ...(format ? { format } : {}),
    ...(outputs ? { outputs } : {}),
    ...(process.env.FLIWRIGHT_LOG_FILE ? { filePath: process.env.FLIWRIGHT_LOG_FILE } : {}),
    ...(process.env.FLIWRIGHT_LOG_JSONL ? { jsonlPath: process.env.FLIWRIGHT_LOG_JSONL } : {}),
  };
  return Object.keys(config).length ? config : undefined;
}

function parseLogLevel(value: string | undefined): FliwrightLogLevel | undefined {
  if (value === 'trace' || value === 'debug' || value === 'info' || value === 'warn' || value === 'error' || value === 'success') {
    return value;
  }
  return undefined;
}

function parseLogFormat(value: string | undefined): FliwrightLogFormat | undefined {
  if (value === 'pretty' || value === 'compact' || value === 'jsonl' || value === 'silent') return value;
  return undefined;
}

function parseLogOutputs(value: string | undefined): FliwrightLogOutput[] | undefined {
  if (!value) return undefined;
  const outputs = value.split(',').map((part) => part.trim()).filter(Boolean);
  const parsed = outputs.filter((output): output is FliwrightLogOutput =>
    output === 'stderr' || output === 'stdout' || output === 'file' || output === 'jsonl-file',
  );
  return parsed.length ? parsed : undefined;
}

function toWebSocketUrl(url: string): string {
  if (!url) return '';
  const converted = url
    .replace('http://', 'ws://')
    .replace('https://', 'wss://');
  return converted.endsWith('/ws') ? converted : converted.replace(/\/?$/, '/ws');
}

function getTestName(task: unknown): string {
  const candidate = task as { name?: unknown };
  if (typeof candidate.name === 'string') return candidate.name;
  return '<unknown>';
}

async function diagnoseTimelineFailures(
  timeline: FliwrightTimelineContext,
  config: FliwrightConfig,
  resolveDriver: () => Promise<FliwrightDriver>,
  signal: AbortSignal,
  remainingMs: () => number,
): Promise<void> {
  if (config.agentPolicy?.passive !== true || (config.agentPolicy.onFailure ?? 'diagnose') !== 'diagnose') return;

  const failures = timeline.recorder.toJSON().agentVisibleFailures ?? [];
  if (failures.length === 0) return;

  try {
    const driver = await resolveDriver();
    if (signal.aborted) return;
    const data = timeline.recorder.toJSON();

    for (const failure of failures) {
      if (signal.aborted) return;
      const aiRuntime = new AiRuntime({ ...resolveAiConfig(config.ai),
        timeoutMs: Math.min(config.ai?.timeoutMs ?? Infinity, remainingMs()),
      }, {
        attemptDir: timeline.artifactStore.runDir, page: driver.page, driver, testName: timeline.recorder.testName, runId: timeline.runId, cwd: process.cwd(),
      });
      const agent = new PassiveAgent({ aiRuntime, recorder: timeline.recorder, passive: true, signal });
      const currentNode = data.nodes.find((node) => node.id === failure.timelineNodeId);
      await agent.diagnose(failure, {
        currentNode,
        recentNodes: data.nodes.slice(-8),
        artifacts: currentNode?.artifacts,
      });
    }
  } catch (error) {
    timeline.logger.warn('Passive AI diagnosis failed; preserving the original failure.', {
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}
