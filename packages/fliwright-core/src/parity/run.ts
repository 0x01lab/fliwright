import { setTimeout as delay } from 'node:timers/promises';
import type { CompiledParityCase } from './compile.js';
import { aggregateParityStatus, compareParityField, parityRoles } from './compare.js';
import type {
  InputEvidence, ParityCallContext, ParityIssue, ParityObservation, ParityOpenDiagnostics, ParityReadinessResult, ParityReport, ParityStep,
  TargetRole, TargetSession,
} from './contracts.js';

type Identity = Pick<ParityReport, 'runId' | 'testId' | 'attemptId'>;
type Checkpoint = Extract<ParityStep, { kind: 'checkpoint' }>;
type TargetCheckpoint = {
  input?: InputEvidence;
  observations: Record<string, ParityObservation>;
  errors: Record<string, string>;
};

export interface RunParityOptions extends Identity {
  signal?: AbortSignal;
  capture?: (data: Uint8Array, context: ParityCallContext) => Promise<string>;
}

export function createParityReport(
  identity: Identity,
  definition: Pick<CompiledParityCase['definition'], 'id' | 'version' | 'execution'>,
  fixture: Pick<CompiledParityCase['fixture'], 'id' | 'version' | 'flutterScenario'>,
): ParityReport {
  return {
    ...identity, schemaVersion: 1, caseId: definition.id, caseVersion: definition.version,
    ...(definition.execution === 'ordered' && { execution: 'ordered' as const }),
    status: 'PASS', fixture: { id: fixture.id, version: fixture.version, flutterScenario: fixture.flutterScenario },
    targets: {}, readiness: [], checkpoints: [], artifacts: [], cleanup: {},
  };
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function within<T>(
  attemptId: string, role: TargetRole, timeoutMs: number, outer: AbortSignal | undefined, stepId: string | undefined,
  call: (context: ParityCallContext) => Promise<T>,
): Promise<T> {
  const timeout = new AbortController();
  const signal = outer ? AbortSignal.any([outer, timeout.signal]) : timeout.signal;
  signal.throwIfAborted();
  const deadlineMs = Date.now() + timeoutMs;
  const timer = setTimeout(() => timeout.abort(new Error(`Parity deadline expired after ${timeoutMs}ms`)), timeoutMs);
  let abort!: () => void;
  const stopped = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    return await Promise.race([stopped, Promise.resolve().then(() => {
      signal.throwIfAborted();
      return call({ attemptId, role, deadlineMs, signal, stepId });
    })]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

function stableInput(first: InputEvidence, second: InputEvidence): boolean {
  return first.revision === second.revision
    && Object.keys(first.values).length === Object.keys(second.values).length
    && Object.entries(first.values).every(([key, value]) => Object.hasOwn(second.values, key) && second.values[key] === value);
}

async function readCheckpoint(
  plan: CompiledParityCase, session: TargetSession, step: Checkpoint, context: ParityCallContext,
): Promise<TargetCheckpoint> {
  while (true) {
    context.signal.throwIfAborted();
    const input = await plan.fixture.readInput(session, step.id, context);
    const observations: TargetCheckpoint['observations'] = Object.create(null);
    const errors: TargetCheckpoint['errors'] = Object.create(null);
    for (const field of step.fields) {
      context.signal.throwIfAborted();
      if (Object.hasOwn(observations, field.observation) || Object.hasOwn(errors, field.observation)) continue;
      try { observations[field.observation] = await session.observe(field.observation, context); }
      catch (error) {
        context.signal.throwIfAborted();
        errors[field.observation] = message(error);
      }
    }
    const after = await plan.fixture.readInput(session, step.id, context);
    if (stableInput(input, after)) return { input: after, observations, errors };
    if (context.deadlineMs - Date.now() <= 50) {
      return { input: { ...after, stable: false }, observations, errors };
    }
    await delay(Math.min(50, Math.max(1, context.deadlineMs - Date.now() - 50)), undefined, { signal: context.signal });
  }
}

async function checkReadiness(
  session: TargetSession, report: ParityReport, role: TargetRole, phase: ParityReadinessResult['phase'],
  timeoutMs: number, signal?: AbortSignal, stepId?: string,
): Promise<void> {
  const startedAt = Date.now();
  const result: ParityReadinessResult = {
    role, phase, stepId, status: 'ERROR', attempts: 0, startedAt, finishedAt: startedAt,
  };
  try {
    await within(report.attemptId, role, timeoutMs, signal, stepId, async context => {
      if (typeof session.readReadiness !== 'function') throw new Error('Target must implement readReadiness');
      do {
        context.signal.throwIfAborted();
        result.attempts++;
        const observation = await session.readReadiness(context);
        context.signal.throwIfAborted();
        if (typeof observation?.ready !== 'boolean' || typeof observation.source !== 'string' || !observation.source.trim()) {
          throw new Error('Target returned invalid readiness evidence');
        }
        result.observation = observation;
        result.status = observation.ready ? 'READY' : 'NOT_READY';
        if (observation.ready) return;
        if (phase === 'after-checkpoint') throw new Error('Target became unready during checkpoint capture');
        await delay(100, undefined, { signal: context.signal });
      } while (!context.signal.aborted);
      context.signal.throwIfAborted();
    });
  } catch (error) {
    if (signal?.aborted) result.status = 'CANCELLED';
    else if (result.status === 'NOT_READY' && phase !== 'after-checkpoint') {
      throw new Error(`Target did not become ready: ${message(error)}`, { cause: error });
    }
    throw error;
  } finally {
    result.finishedAt = Date.now();
    report.readiness.push(result);
  }
}

export async function runParity(plan: CompiledParityCase, options: RunParityOptions): Promise<ParityReport> {
  const { definition, fixture, targets } = plan;
  const { runId, testId, attemptId, signal } = options;
  const report = createParityReport({ runId, testId, attemptId }, definition, fixture);
  const results: Record<TargetRole, Map<string, TargetCheckpoint>> = { reference: new Map(), candidate: new Map() };
  const sessions: Partial<Record<TargetRole, TargetSession>> = {};
  const readinessTimeout = definition.readinessTimeoutMs ?? 15_000;
  const cleanupTimeout = definition.cleanupTimeoutMs ?? 15_000;

  function recordIssue(role: TargetRole, phase: ParityIssue['phase'], error: unknown, stepId?: string): void {
    report.targets[role]!.issue = { phase, stepId, message: message(error), status: signal?.aborted ? 'CANCELLED' : 'ERROR' };
  }

  async function closeTarget(role: TargetRole): Promise<void> {
    const session = sessions[role];
    if (!session) return;
    delete sessions[role];
    try {
      await within(attemptId, role, cleanupTimeout, undefined, undefined, context => session.close(context));
      report.cleanup[role] = { status: 'PASS' };
    } catch (error) {
      report.cleanup[role] = { status: 'ERROR', message: message(error) };
    }
  }

  try {
    for (const role of parityRoles) {
      const adapter = targets[role];
      const target: NonNullable<ParityReport['targets'][TargetRole]> = { kind: adapter.kind };
      report.targets[role] = target;
      let phase: ParityIssue['phase'] = 'open';
      let readOpenDiagnostics: (() => ParityOpenDiagnostics) | undefined;
      try {
        const session = await within(attemptId, role, definition.openTimeoutMs ?? 30_000, signal, undefined, async context => {
          const opened = await adapter.open({
            ...context,
            setDiagnosticsReader: read => { readOpenDiagnostics = read; },
          });
          if (context.signal.aborted) {
            await within(attemptId, role, cleanupTimeout, undefined, undefined, cleanup => opened.close(cleanup));
            context.signal.throwIfAborted();
          }
          return opened;
        });
        sessions[role] = session;
        target.build = session.build;
        target.runtime = session.runtime;
        target.bridgeProtocolVersion = session.bridgeProtocolVersion;
        phase = 'prepare';
        if (session.prepare) {
          await within(attemptId, role, definition.openTimeoutMs ?? 30_000, signal, undefined, context => session.prepare!(context));
        }
      } catch (error) {
        recordIssue(role, phase, error);
        if (phase === 'open' && target.issue && readOpenDiagnostics) {
          try { target.issue.openDiagnostics = readOpenDiagnostics(); }
          catch { /* Keep the original opening failure if the diagnostic reader throws. */ }
        }
      }
    }

    for (const role of parityRoles) {
      const session = sessions[role];
      if (!session || report.targets[role]?.issue) continue;
      try {
        await checkReadiness(session, report, role, 'initial', readinessTimeout, signal);
      } catch (error) { recordIssue(role, 'readiness', error); }
    }

    // Both targets must be ready before any business step can run.
    if (definition.execution === 'ordered' && !parityRoles.some(role => report.targets[role]?.issue)) {
      for (const step of definition.steps) {
        const roles = step.kind === 'wait' ? [step.target]
          : step.kind === 'action' && step.target ? [step.target] : parityRoles;
        for (const role of roles) {
          const session = sessions[role]!;
          let phase: ParityIssue['phase'] = 'readiness';
          try {
            if (step.kind === 'wait') {
              await checkReadiness(session, report, role, 'before-step', step.timeoutMs ?? readinessTimeout, signal, step.id);
              continue;
            }
            await checkReadiness(session, report, role, 'before-step', readinessTimeout, signal, step.id);
            if (step.kind === 'action') {
              phase = 'action';
              await within(attemptId, role, step.timeoutMs ?? 10_000, signal, step.id, context =>
                session.perform(step.action, step.args, context));
              continue;
            }

            const capture = step.screenshot ? options.capture : undefined;
            phase = 'checkpoint';
            const { observed, screenshot } = await within(attemptId, role, step.timeoutMs ?? 10_000, signal, step.id, async context => {
              const observed = await readCheckpoint(plan, session, step, context);
              context.signal.throwIfAborted();
              const screenshot = capture && session.screenshot ? await session.screenshot(context) : undefined;
              return { observed, screenshot };
            });
            await checkReadiness(session, report, role, 'after-checkpoint', readinessTimeout, signal, step.id);
            results[role].set(step.id, observed);

            if (screenshot && capture) {
              const path = await within(attemptId, role, step.timeoutMs ?? 10_000, signal, step.id, context =>
                capture(screenshot, context));
              report.artifacts.push({ role, checkpointId: step.id, path });
            }
          } catch (error) {
            recordIssue(role, phase, error, step.id);
            break;
          }
        }
        if (report.targets.reference?.issue || report.targets.candidate?.issue) break;
      }
      for (const role of [...parityRoles].reverse()) await closeTarget(role);
    } else if (definition.execution !== 'ordered' && !parityRoles.some(role => report.targets[role]?.issue)) for (const role of parityRoles) {
      const session = sessions[role]!;
      for (const step of definition.steps) {
        let phase: ParityIssue['phase'] = 'readiness';
        try {
          await checkReadiness(session, report, role, 'before-step', readinessTimeout, signal, step.id);
          if (step.kind === 'wait') throw new Error('Wait step requires ordered parity execution');
          phase = step.kind;
          if (step.kind === 'action') {
            await within(attemptId, role, step.timeoutMs ?? 10_000, signal, step.id, context =>
              session.perform(step.action, step.args, context));
            continue;
          }

          const capture = step.screenshot ? options.capture : undefined;
          const { observed, screenshot } = await within(attemptId, role, step.timeoutMs ?? 10_000, signal, step.id, async context => {
            const observed = await readCheckpoint(plan, session, step, context);
            context.signal.throwIfAborted();
            const screenshot = capture && session.screenshot ? await session.screenshot(context) : undefined;
            return { observed, screenshot };
          });
          phase = 'readiness';
          await checkReadiness(session, report, role, 'after-checkpoint', readinessTimeout, signal, step.id);
          results[role].set(step.id, observed);

          phase = 'checkpoint';
          if (screenshot && capture) {
            const path = await within(attemptId, role, step.timeoutMs ?? 10_000, signal, step.id, context =>
              capture(screenshot, context));
            report.artifacts.push({ role, checkpointId: step.id, path });
          }
        } catch (error) {
          recordIssue(role, phase, error, step.id);
          break;
        }
      }
      await closeTarget(role);
    }
  } finally {
    // Includes targets that could not progress past initial readiness.
    for (const role of [...parityRoles].reverse()) await closeTarget(role);
  }

  const statuses = Object.values(report.targets).flatMap(target => target.issue ? [target.issue.status] : []);
  for (const step of definition.steps) {
    if (step.kind !== 'checkpoint') continue;
    const inputs: ParityReport['checkpoints'][number]['inputs'] = {};
    for (const role of parityRoles) {
      const input = results[role].get(step.id)?.input;
      if (input) inputs[role] = input;
    }
    const fields = step.fields.map(field => {
      const observations: Partial<Record<TargetRole, ParityObservation>> = {};
      const errors: Partial<Record<TargetRole, string>> = {};
      for (const role of parityRoles) {
        const observed = results[role].get(step.id);
        if (!observed) continue;
        if (observed.observations[field.observation]) observations[role] = observed.observations[field.observation];
        if (observed.errors[field.observation]) errors[role] = observed.errors[field.observation];
      }
      const result = compareParityField(field, observations, inputs, errors);
      if (result.status === 'MISMATCH') report.firstDifference ??= { checkpointId: step.id, fieldId: field.id };
      return result;
    });
    report.checkpoints.push({ checkpointId: step.id, inputs, fields });
  }
  report.status = aggregateParityStatus([
    ...statuses, ...report.checkpoints.flatMap(checkpoint => checkpoint.fields.map(field => field.status)),
    ...Object.values(report.cleanup).map(cleanup => cleanup.status),
  ]);
  return report;
}
