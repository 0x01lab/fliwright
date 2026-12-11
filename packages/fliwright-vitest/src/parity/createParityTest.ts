import { compileParityCase, runParity, validateParityBindings } from '@fliwright/core';
import type { ParityCase, ParityFixture, TargetAdapter } from '@fliwright/core';
import type { TestOptions } from 'vitest';
import type { FliwrightFixtures, ScenarioEnabledFliwrightTest } from '../index.js';
import { requireAttemptContext } from '../AttemptContext.js';
import { getTaskEndpointLease } from '../TaskEndpointLease.js';
import { blockTaskManagedApp } from '../TaskManagedApp.js';
import { createFlutterTarget, type FlutterParityBindings } from './FlutterTarget.js';

export interface ParityTestBindings {
  reference: TargetAdapter;
  candidate: FlutterParityBindings<Pick<FliwrightFixtures, 'page' | 'driver'>>;
  fixture: ParityFixture;
}

export type ParityTaskMetadata = {
  definition: Pick<ParityCase, 'id' | 'version' | 'execution'>;
  fixture: Pick<ParityFixture, 'id' | 'version' | 'flutterScenario'>;
};

declare module 'vitest' {
  interface TaskMeta {
    fliwrightParity?: ParityTaskMetadata;
  }
}

export function createParityTest<T extends FliwrightFixtures>(
  base: ScenarioEnabledFliwrightTest<T>, { reference, candidate, fixture }: ParityTestBindings,
) {
  return (title: string, definition: ParityCase, options: Pick<TestOptions, 'timeout' | 'retry' | 'repeats'> = {}) => {
    if (typeof candidate.readiness !== 'function') throw new Error('Flutter target requires a readiness predicate');
    const contract = {
      actions: Object.fromEntries(Object.entries(candidate.actions).map(([id, action]) => [id, action.validate])),
      observations: new Set(Object.keys(candidate.observations)),
    };
    validateParityBindings(definition, { reference, candidate: contract }, fixture);
    if (reference.contractVersion !== 1) throw new Error('Unsupported parity target contract');
    const metadata: ParityTaskMetadata = {
      definition: { id: definition.id, version: definition.version, execution: definition.execution },
      fixture: { id: fixture.id, version: fixture.version, flutterScenario: fixture.flutterScenario },
    };

    base.scenario(fixture.flutterScenario)(title, { ...options, meta: { fliwrightParity: metadata } }, async ({ task, page, driver, signal }) => {
      const attempt = requireAttemptContext(task);
      const target = createFlutterTarget(candidate, { page, driver }, {
        runtime: driver.sdkVersion ?? undefined,
        bridgeProtocolVersion: driver.bridgeProtocolVersion ?? undefined,
      }, async () => {
        if (attempt.managedApp) blockTaskManagedApp(task);
        const lease = getTaskEndpointLease(task);
        if (!lease) throw new Error('Pending Flutter operation has no endpoint lease');
        await lease.markRecoveryRequired();
      });
      const plan = compileParityCase(definition, { reference, candidate: target }, fixture);
      const screenshots = new Map<string, Awaited<ReturnType<typeof attempt.artifactStore.writeScreenshot>>>();
      const report = await runParity(plan, {
        runId: attempt.runId, testId: attempt.testId, attemptId: attempt.attemptId, signal,
        capture: attempt.recordingMode === 'off' ? undefined : async (data, context) => {
          const artifact = await attempt.artifactStore.writeScreenshot(`parity-${context.role}-${context.stepId}`, data);
          screenshots.set(artifact.path, artifact);
          return artifact.path;
        },
      });
      await attempt.writeParityReport(report);

      for (const checkpoint of report.checkpoints) {
        const node = attempt.recorder.startNode('assertion', `Parity: ${checkpoint.checkpointId}`, {
          metadata: { fields: checkpoint.fields.map(({ fieldId, status }) => ({ fieldId, status })) },
        });
        attempt.recorder.addArtifacts(node.id, report.artifacts.filter(
          artifact => artifact.checkpointId === checkpoint.checkpointId,
        ).map(artifact => screenshots.get(artifact.path)!));
        const failed = checkpoint.fields.filter(field => field.status !== 'PASS');
        if (failed.length) attempt.recorder.failNode(node.id, {
          code: 'assertion_failed', title: node.title,
          message: failed.map(field => `${field.fieldId}: ${field.status}`).join(', '),
          recoveryHints: [],
        });
        else attempt.recorder.passNode(node.id);
      }

      if (report.status !== 'PASS') {
        const field = report.firstDifference;
        throw new Error(`Parity ${report.status}${field ? ` at ${field.checkpointId}/${field.fieldId}` : ''}. See parity-report.json.`);
      }
    });
  };
}
