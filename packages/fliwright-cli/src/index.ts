#!/usr/bin/env node
import { commands, sharedJob } from './session/shared/job-client.js';
import { isDomain } from '@fliwright/protocol';
import { sharedOperation } from './session/shared/operations.js';
import { fileURLToPath } from 'node:url';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { missingSupportSettingMessage } from '@fliwright/core';
import { formatJunit, formatPretty, type CliRunResult } from './reporter.js';
import { CommandRegistry, CliError, classifyError, requestId } from './CommandRegistry.js';
import { registerServices } from './registry/services.js';
import { registerApps } from './registry/apps.js';
import { registerSessions } from './registry/session.js';
import { registerTdd } from './registry/tdd.js';
import { registerFlow } from './registry/flow.js';
import { registerFinite } from './registry/finite.js';
import { registerMap } from './registry/map.js';
import { registerExplore } from './registry/explore.js';
export { controlRobot, startRobot, type RobotSnapshot } from './capabilities/robot.js';
export { resolveLoadedProjectConfig, type GoHomeContext } from './config.js';
export { createVitestProgressReporter, type TestProgress } from './VitestProgress.js';
import { registerDevices } from './registry/devices.js';
import { registerNative } from './registry/native.js';
export { prepareNativeRun, type ManagedNativeRun, type ManagedNativeGrant, type ManagedNativeLaunch } from './ManagedNativeRun.js';
export { withFlutterAndroidApk, type FlutterAndroidBuildOptions, type FlutterAndroidApk } from './FlutterAndroidBuild.js';

export function createRegistry(): CommandRegistry {
  const registry = new CommandRegistry();
  registerFinite(registry);
  registerMap(registry);
  registerExplore(registry);
  registerDevices(registry);
  registerNative(registry);
  registerFlow(registry);
  registerTdd(registry);
  registerServices(registry);
  registerSessions(registry);
  registerApps(registry);
  return registry;
}
export function createProgram() { return createRegistry().program(async (definition, input, common) => {
  await definition.execute(input, { cwd: resolve(String(common.cwd ?? process.cwd())), requestId: requestId(), signal: new AbortController().signal });
}); }

/** Execute the same registry used by --help/schema without exiting the embedding process. */
export async function executeCli(argv: string[], registry?: CommandRegistry, stream?: (line: string) => void): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  let stdout = '';
  let stderr = '';
  let exitCode = 0;
  let command = argv.filter((entry) => !entry.startsWith('-')).slice(0, 2).join('.');
  let data: unknown;
  let sessionOperation = false;
  let streamed = false;
  const id = requestId();
  const json = argv.includes('--json');
  const controller = new AbortController();
  let gracefulInterrupt: (() => void) | undefined;
  const interrupt = () => {
    if (gracefulInterrupt) { const stop = gracefulInterrupt; gracefulInterrupt = undefined; stop(); }
    else controller.abort(new DOMException('Command cancelled.', 'AbortError'));
  };
  const waitForInterrupt = (signal: AbortSignal) => new Promise<void>((resolveStop) => {
    const cleanup = () => { if (gracefulInterrupt === stop) gracefulInterrupt = undefined; signal.removeEventListener('abort', stop); };
    const stop = () => { cleanup(); resolveStop(); };
    if (signal.aborted) { resolveStop(); return; }
    gracefulInterrupt = stop;
    signal.addEventListener('abort', stop, { once: true });
  });
  const terminate = () => controller.abort(new DOMException('Command terminated.', 'AbortError'));
  let deadlineTimer: NodeJS.Timeout | undefined;
  let failure: CliError | undefined;
  let selectedReporter: string | undefined;
  const program = (registry ?? createRegistry()).program(async (definition, input, common) => {
    command = definition.path;
    const cwd = resolve(String(common.cwd ?? process.cwd()));
    if (common.deadline !== undefined) {
      const deadline = Number(common.deadline);
      if (!Number.isSafeInteger(deadline) || deadline <= 0) throw new CliError('INVALID_INPUT', 'deadline must be a positive integer in milliseconds.', 2);
      deadlineTimer = setTimeout(() => controller.abort(new DOMException('Command deadline exceeded.', 'TimeoutError')), deadline);
    }
    if (json && input.reporter && input.reporter !== 'json') throw new CliError('INVALID_INPUT', '--json conflicts with an explicit non-JSON reporter.', 2);
    selectedReporter = input.reporter;
    const session = common.session as string | undefined ?? (process.env.FLIWRIGHT_SESSION || undefined);
    const routedToSession = Boolean(session && (definition.needsSession || definition.needsApp || ['tdd.cycle', 'tdd.sync', 'tdd.status'].includes(definition.path)));
    if (routedToSession && (input.vmUrl || input.deviceId)) throw new CliError('INVALID_INPUT', '--session cannot change its endpoint or device.', 2);
    if (command === 'tdd.cycle' && !session && !input.file) throw new CliError('INVALID_INPUT', 'Finite cycle requires --file; use --session for persistent focus.', 2);
    const onOutput = ['server.activity', 'app.list'].includes(command) && stream ? (line: string) => { streamed = true; stream(line); } : undefined;
    if (registry && !routedToSession) {
      data = await definition.execute(input, { cwd, signal: controller.signal, requestId: id, session, waitForInterrupt, onOutput });
    } else if (commands.has(definition.path)) {
      sessionOperation = routedToSession;
      data = await sharedJob(definition.path, input, { cwd, onOutput: text => { stderr += text; }, session: routedToSession || definition.path.startsWith('explore.') ? session : undefined, signal: controller.signal, requestId: id });
    } else if (isDomain(definition.path)) {
      sessionOperation = routedToSession;
      data = await sharedOperation(definition.path === 'map.apply' && input.dryRun ? 'map.preview' : definition.path, input, { cwd, signal: controller.signal, requestId: id, session: routedToSession ? session : undefined });
    } else data = await definition.execute(input, { cwd, signal: controller.signal, requestId: id, session, waitForInterrupt, onOutput });
    controller.signal.throwIfAborted();
  });
  program.configureOutput({ writeOut: (message) => { stdout += message; }, writeErr: (message) => { stderr += message; } });
  process.on('SIGINT', interrupt);
  process.once('SIGTERM', terminate);
  try { await program.parseAsync(argv, { from: 'user' }); }
  catch (error) {
    if (error && typeof error === 'object' && 'code' in error && ['commander.helpDisplayed', 'commander.version'].includes(String(error.code))) {
      return { stdout, stderr, exitCode: 0 };
    }
    failure = classifyError(controller.signal.aborted ? controller.signal.reason : error);
    if (failure.data !== undefined) data = failure.data;
    exitCode = failure.exitCode;
  } finally {
    if (deadlineTimer) clearTimeout(deadlineTimer);
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', terminate);
  }
  let failureMessage = failure?.message;
  if (failure && ['run', 'script'].includes(command)) {
    const run = failure.code === 'TEST_FAILED' || failure.code === 'RUNNER_FAILED' ? data as CliRunResult | undefined : undefined;
    const missing = missingSupportSettingMessage(failure.message)
      ?? run?.results?.map(test => missingSupportSettingMessage(test.error)).find(Boolean)
      ?? run?.runnerErrors?.map(error => missingSupportSettingMessage(error.message)).find(Boolean);
    if (missing) {
      failureMessage = `${missing} Provide the setting through readSupportSettings() overrides or its declared environment variable, if configured.`;
    }
  }
  if (json) {
    stdout = JSON.stringify({ schemaVersion: 1, command, requestId: id, ...(sessionOperation ? { operationId: id } : {}), ok: !failure,
      ...(data !== undefined ? { data } : {}),
      ...(failure ? { error: { code: failure.code, message: failureMessage, retryable: false } } : {}),
    }) + '\n';
    // Commander usage errors belong to the envelope; progress stays on stderr.
    if (failure?.code === 'INVALID_INPUT') stderr = '';
  } else if (!streamed && data !== undefined) {
    stdout += (['run', 'script'].includes(command) && selectedReporter === 'junit' ? formatJunit(data as CliRunResult)
      : ['run', 'script'].includes(command) && !selectedReporter ? formatPretty(data as CliRunResult)
      : JSON.stringify(data, null, 2)) + '\n';
  }
  const reset = command === 'run' && (data as CliRunResult | undefined)?.homeReset;
  if (!json && reset && reset.status === 'failed') stderr += 'Warning: Could not return home. ' + reset.message + '\n';
  if (failure && !json) stderr += `${failure.code}: ${failureMessage}\n`;
  return { stdout, stderr, exitCode };
}
if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(resolve(process.argv[1]))) {
  const activityOutput = process.argv.includes('--json') ? process.stderr : process.stdout;
  executeCli(process.argv.slice(2), undefined, line => activityOutput.write(line)).then((result) => {
    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr);
    process.exitCode = result.exitCode;
  }).catch((error) => { console.error(error); process.exitCode = 3; });
}
