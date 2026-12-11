import { describe, expect, it } from 'vitest';
import { compileParityCase, defineParityCase, runParity } from '../../src/index.js';
import type { ParityFixture, TargetAdapter, TargetRole } from '../../src/index.js';

const fixture: ParityFixture = {
  id: 'order', version: '1', flutterScenario: 'guest',
  async readInput(session, _checkpoint, context) {
    const observed = await session.observe('input', context);
    return { source: observed.source, revision: String(observed.raw), values: { price: observed.raw } };
  },
};

function testCase() {
  return defineParityCase({
    id: 'order', version: '1',
    steps: [
      { kind: 'action', id: 'fill', action: 'fill', args: '3000' },
      { kind: 'checkpoint', id: 'calculation', fields: [{
        id: 'total', observation: 'total', dependsOn: ['price'],
        rule: { kind: 'decimal', tolerance: '0.01' }, expected: '3000',
      }] },
    ],
  });
}

function target(input: string, total: string, events: string[], fail = false): TargetAdapter {
  return {
    contractVersion: 1, kind: 'fake', actions: { fill: (args) => typeof args === 'string' },
    observations: new Set(['input', 'total']),
    async open({ role }) {
      events.push(`open:${role}`);
      return {
        build: 'test', capabilities: new Set(),
        async readReadiness() {
          events.push(`ready:${role}`);
          return { ready: true, source: 'fake' };
        },
        async perform() {
          events.push(`perform:${role}`);
          if (fail) throw new Error('action failed');
        },
        async observe(id) {
          return { raw: id === 'input' ? input : total, source: id, observedAt: 1 };
        },
        async close() { events.push(`close:${role}`); },
      };
    },
  };
}

async function run(inputs: Record<TargetRole, [string, string]>, fail = false) {
  const events: string[] = [];
  const plan = compileParityCase(testCase(), {
    reference: target(...inputs.reference, events, fail),
    candidate: target(...inputs.candidate, events),
  }, fixture);
  return { report: await runParity(plan, { attemptId: 'test' }), events };
}

describe('parity attempt', () => {
  it('runs targeted actions in declaration order and waits on the selected target', async () => {
    const events: string[] = [];
    const definition = defineParityCase({
      id: 'position-propagation', version: '1', execution: 'ordered',
      steps: [
        { kind: 'action', id: 'open-position-in-app', target: 'candidate', action: 'fill', args: 'open' },
        { kind: 'action', id: 'open-web-positions', target: 'reference', action: 'fill', args: 'navigate' },
        { kind: 'wait', id: 'web-position-updated', target: 'reference', timeoutMs: 100 },
        { kind: 'checkpoint', id: 'position-visible', fields: [{
          id: 'quantity', observation: 'total', dependsOn: ['price'], rule: { kind: 'decimal', tolerance: '0.01' },
          expected: '3000',
        }] },
      ],
    });
    const plan = compileParityCase(definition, {
      reference: target('3000', '3000', events),
      candidate: target('3000', '3000', events),
    }, fixture);

    const report = await runParity(plan, { attemptId: 'position-propagation' });

    expect(events.filter(event => event.startsWith('perform:'))).toEqual(['perform:candidate', 'perform:reference']);
    expect(report.readiness).toContainEqual(expect.objectContaining({
      role: 'reference', phase: 'before-step', stepId: 'web-position-updated', status: 'READY',
    }));
    expect(report.checkpoints[0].fields[0]).toMatchObject({
      status: 'PASS', observations: { reference: { raw: '3000' }, candidate: { raw: '3000' } },
    });
  });

  it('compares exact decimals after both targets are ready', async () => {
    const { report, events } = await run({ reference: ['3000', '3,000.00'], candidate: ['3000', '3000.01'] });
    expect(report.status).toBe('PASS');
    expect(events.slice(0, 4)).toEqual(['open:reference', 'open:candidate', 'ready:reference', 'ready:candidate']);
    expect(events.filter(event => event.startsWith('perform:') || event.startsWith('close:'))).toEqual([
      'perform:reference', 'close:reference', 'perform:candidate', 'close:candidate',
    ]);
  });

  it('reports the first field difference even when both targets produce the same wrong total', async () => {
    const { report } = await run({ reference: ['3000', '30'], candidate: ['3000', '30'] });
    expect(report.status).toBe('MISMATCH');
    expect(report.firstDifference).toEqual({ checkpointId: 'calculation', fieldId: 'total' });
    expect(report.checkpoints[0].fields[0].assertions).toEqual({ reference: 'MISMATCH', candidate: 'MISMATCH' });
  });

  it('does not treat different effective inputs as a UI mismatch', async () => {
    const { report } = await run({ reference: ['3000', '3000'], candidate: ['3100', '3100'] });
    expect(report.checkpoints[0].fields[0].comparison).toBe('INCONCLUSIVE');
    expect(report.checkpoints[0].inputs.candidate?.values.price).toBe('3100');
  });

  it('preserves candidate evidence when a reference action fails', async () => {
    const { report } = await run({ reference: ['3000', '3000'], candidate: ['3000', '3000'] }, true);
    expect(report.status).toBe('ERROR');
    expect(report.targets.reference?.issue).toMatchObject({ stepId: 'fill', phase: 'action' });
    expect(report.checkpoints[0].fields[0].observations.candidate?.raw).toBe('3000');
  });
});

it('rejects an unbound action during registration', () => {
  const reference = target('3000', '3000', []);
  expect(() => compileParityCase(testCase(), { reference, candidate: { ...reference, actions: {} } }, fixture))
    .toThrow('candidate/fill');
});

it('requires a targeted action only on its declared target', () => {
  const candidate = target('3000', '3000', []);
  const reference = { ...candidate, actions: {} };
  const definition = defineParityCase({
    id: 'position-propagation', version: '1', execution: 'ordered',
    steps: [
      { kind: 'action', id: 'open-in-app', target: 'candidate', action: 'fill', args: 'open' },
      { kind: 'checkpoint', id: 'position', fields: [{
        id: 'quantity', observation: 'total', dependsOn: ['price'], rule: { kind: 'decimal' },
      }] },
    ],
  });

  expect(() => compileParityCase(definition, { reference, candidate }, fixture)).not.toThrow();
});

it('requires ordered execution for target-specific steps', () => {
  expect(() => defineParityCase({
    id: 'position-propagation', version: '1',
    steps: [
      { kind: 'action', id: 'open-in-app', target: 'candidate', action: 'fill', args: 'open' },
      { kind: 'checkpoint', id: 'position', fields: [{
        id: 'quantity', observation: 'total', dependsOn: ['price'], rule: { kind: 'decimal' },
      }] },
    ],
  })).toThrow(/require ordered parity execution/);
});

it('rejects invalid target roles during registration', () => {
  expect(() => defineParityCase({
    id: 'position-propagation', version: '1', execution: 'ordered',
    steps: [
      { kind: 'wait', id: 'wait-for-position', target: 'browser' as 'reference' },
      { kind: 'checkpoint', id: 'position', fields: [{
        id: 'quantity', observation: 'total', dependsOn: ['price'], rule: { kind: 'decimal' },
      }] },
    ],
  })).toThrow(/Invalid target role/);
});

it('preserves observations collected before cancellation and cleans up the open target', async () => {
  const controller = new AbortController();
  const events: string[] = [];
  const reference = target('3000', '3000', events);
  const definition = testCase();
  const plan = compileParityCase({ ...definition, steps: [...definition.steps, {
    kind: 'action', id: 'cancel', action: 'fill', args: 'cancel',
  }] }, {
    candidate: reference,
    reference: {
      ...reference,
      async open(context) {
        const session = await reference.open(context);
        return {
          ...session,
          async perform(_id, args) { if (args === 'cancel') controller.abort(); },
        };
      },
    },
  }, fixture);
  const report = await runParity(plan, { attemptId: 'cancel', signal: controller.signal });
  expect(report.status).toBe('CANCELLED');
  expect(report.checkpoints[0].fields[0].observations.reference?.raw).toBe('3000');
  expect(report.cleanup.reference?.status).toBe('PASS');
  expect(events.filter(event => event.startsWith('close:'))).toEqual(['close:reference', 'close:candidate']);
});

it('bounds a stalled operation and records an independent cleanup failure', async () => {
  const reference = target('3000', '3000', []);
  const original = testCase();
  const plan = compileParityCase({
    ...original, steps: [{ ...original.steps[0], timeoutMs: 10 }, original.steps[1]],
  }, {
    candidate: reference,
    reference: { ...reference, async open(context) {
      return { ...await reference.open(context), perform: () => new Promise(() => {}),
        async close() { throw new Error('cleanup failed'); } };
    } },
  }, fixture);
  const report = await runParity(plan, { attemptId: 'timeout' });
  expect(report.status).toBe('ERROR');
  expect(report.targets.reference?.issue?.message).toMatch(/deadline/);
  expect(report.cleanup.reference).toEqual({ status: 'ERROR', message: 'cleanup failed' });
});

it('marks changing inputs inconclusive and leaves the executed observations available', async () => {
  const reference = target('3000', '3000', []);
  const original = testCase();
  let revision = 0;
  const plan = compileParityCase({
    ...original, steps: [original.steps[0], { ...original.steps[1], timeoutMs: 75 }],
  }, { reference, candidate: reference }, {
    ...fixture,
    async readInput(session, checkpoint, context) {
      const evidence = await fixture.readInput(session, checkpoint, context);
      return context.role === 'reference' ? { ...evidence, revision: String(++revision) } : evidence;
    },
  });
  const report = await runParity(plan, { attemptId: 'live-revision' });
  expect(report.status).toBe('INCONCLUSIVE');
  expect(report.checkpoints[0].fields[0]).toMatchObject({
    code: 'INPUT_UNSTABLE', observations: { reference: { raw: '3000' } },
  });
});

it('blocks both targets when one never becomes ready and records the last signals', async () => {
  const events: string[] = [];
  const reference = target('3000', '3000', events);
  const candidate = target('3000', '3000', events);
  const plan = compileParityCase({ ...testCase(), readinessTimeoutMs: 40 }, {
    reference,
    candidate: {
      ...candidate,
      async open(context) {
        return { ...await candidate.open(context), async readReadiness() {
          return { ready: false, source: 'fake Flutter', evidence: { markPrice: '--' } };
        } };
      },
    },
  }, fixture);
  const report = await runParity(plan, { attemptId: 'loading' });
  expect(report.status).toBe('ERROR');
  expect(report.targets.candidate?.issue).toMatchObject({ phase: 'readiness' });
  expect(report.readiness).toContainEqual(expect.objectContaining({
    role: 'candidate', phase: 'initial', status: 'NOT_READY',
    observation: { ready: false, source: 'fake Flutter', evidence: { markPrice: '--' } },
  }));
  expect(events.filter(event => event.startsWith('perform:'))).toEqual([]);
  expect(report.checkpoints[0].fields[0].observations).toEqual({});
});

it('waits for delayed data and refuses a checkpoint that returns to loading during capture', async () => {
  const events: string[] = [];
  let probes = 0;
  let loading = false;
  const reference = target('3000', '3000', events);
  const plan = compileParityCase(testCase(), {
    candidate: reference,
    reference: {
      ...reference,
      async open(context) {
        const session = await reference.open(context);
        return {
          ...session,
          async readReadiness() {
            return { ready: ++probes > 1 && !loading, source: 'fake Web' };
          },
          async observe(id, call) {
            if (id === 'total') loading = true;
            return session.observe(id, call);
          },
        };
      },
    },
  }, fixture);
  const report = await runParity(plan, { attemptId: 'regressed' });
  expect(report.readiness).toContainEqual(expect.objectContaining({ role: 'reference', phase: 'initial', status: 'READY', attempts: 2 }));
  expect(report.readiness).toContainEqual(expect.objectContaining({
    role: 'reference', stepId: 'calculation', phase: 'after-checkpoint', status: 'NOT_READY',
  }));
  expect(report.checkpoints[0].fields[0].observations.reference).toBeUndefined();
  expect(report.checkpoints[0].fields[0].observations.candidate?.raw).toBe('3000');
});
