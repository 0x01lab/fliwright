import { appendFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { FLIWRIGHT_TEST_PROGRESS_FILE, IOS_SIMULATOR_LOG_PATH, type TestDiagnosticProgress } from '@fliwright/core';
import { collectIosSimulatorLogs } from '@fliwright/native';
import type { RunnerTestCase } from 'vitest';
import { requireAttemptContext, type AttemptContext } from './AttemptContext.js';

const outputLimit = 32 * 1024;
type StepOutput = { stdout?: string; stderr?: string };

/** Record a project-owned iOS Simulator lifecycle on the current test attempt. */
export class IosSimulatorDiagnostics {
  private readonly startedAt = new Date();
  private deviceId?: string;
  private appProcess?: string;
  private collection?: Promise<void>;
  private currentStep?: string;

  constructor(private readonly attempt: AttemptContext) {}

  get activeStep(): string | undefined { return this.currentStep; }

  async registerDevice(deviceId: string): Promise<void> {
    this.deviceId = deviceId;
    await this.write(`DEVICE ${deviceId}`);
  }

  setAppProcess(name: string): void { this.appProcess = name; }

  /** Write the start before dispatch so even a stopped worker leaves a breadcrumb. */
  async step<T>(name: string, run: () => Promise<T>, output?: (result: T) => StepOutput): Promise<T> {
    const startedAt = performance.now();
    this.currentStep = name;
    await this.write(`START ${name}`);
    try {
      const result = await run();
      const details = output?.(result);
      await this.write(`OK ${name} (${Math.round(performance.now() - startedAt)} ms${details ? ', exit 0' : ''})`, details);
      return result;
    } catch (error) {
      const command = error !== null && typeof error === 'object' ? error as StepOutput & { code?: unknown; signal?: unknown; killed?: boolean } : {};
      const exit = command.code != null ? `, exit ${String(command.code)}` : command.signal ? `, signal ${String(command.signal)}` : '';
      const reason = command.killed ? 'Command timed out or was terminated. ' : '';
      await this.write(`FAIL ${name} (${Math.round(performance.now() - startedAt)} ms${exit})`, command,
        reason + (error instanceof Error ? error.message : String(error)));
      throw error;
    } finally {
      if (this.currentStep === name) this.currentStep = undefined;
    }
  }

  /** Call before shutting down the simulator. Repeated callers share one capture. */
  async collectFailureLogs(): Promise<void> {
    if (!this.deviceId) return;
    this.collection ??= this.collect(this.deviceId);
    await this.collection;
  }

  private async collect(deviceId: string): Promise<void> {
    const endedAt = new Date();
    await this.write(`CAPTURE ${deviceId} (${this.startedAt.toISOString()} to ${endedAt.toISOString()})`);
    try {
      for await (const log of collectIosSimulatorLogs({ deviceId, startedAt: this.startedAt, endedAt, appProcess: this.appProcess })) {
        await this.write(`LOG ${log.source}`, log, log.error ?? (log.stdout ? undefined : 'No matching entries.'), 256 * 1024);
      }
    } catch (error) {
      await this.write('LOG iOS Simulator', undefined, error instanceof Error ? error.message : String(error));
    }
  }

  private async write(message: string, output?: StepOutput, error?: string, limit = outputLimit): Promise<void> {
    const redact = (value: string) => this.attempt.session.redactReport(value);
    const bounded = (value: string) => value.length > limit ? `[truncated]\n${value.slice(-limit)}` : value;
    const details = [error && `error: ${bounded(error)}`, output?.stdout && `stdout:\n${bounded(output.stdout)}`,
      output?.stderr && `stderr:\n${bounded(output.stderr)}`].filter(Boolean);
    const path = join(this.attempt.artifactStore.runDir, IOS_SIMULATOR_LOG_PATH);
    const file = async () => {
      await mkdir(dirname(path), { recursive: true });
      await appendFile(path, redact([`${new Date().toISOString()} ${message}`, ...details].join('\n')) + '\n', { mode: 0o600 });
    };
    const progressPath = process.env[FLIWRIGHT_TEST_PROGRESS_FILE];
    const progress: TestDiagnosticProgress = { kind: 'ios-simulator', message: redact(message),
      testName: this.attempt.testName, attemptId: this.attempt.attemptId };
    await Promise.all([file().catch(error => this.attempt.recordEvidenceIssue(error)),
      progressPath ? appendFile(progressPath, JSON.stringify(progress) + '\n').catch(() => {}) : undefined]);
  }
}

/** Get diagnostics before creating a simulator inside aroundEach. Register its UDID and capture failure logs before cleanup. */
export async function getIosSimulatorDiagnostics(task: RunnerTestCase): Promise<IosSimulatorDiagnostics> {
  await requireAttemptContext(task).beforeFixtures?.();
  const attempt = requireAttemptContext(task);
  return attempt.iosSimulatorDiagnostics ??= new IosSimulatorDiagnostics(attempt);
}
