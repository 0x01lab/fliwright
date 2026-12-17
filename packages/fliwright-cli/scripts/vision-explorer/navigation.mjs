import { execFile } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { sourceControls, sourceDecision } from './source-session.mjs';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { z } from 'zod';
import { CliJsonAdapter, normalizeVmServiceUrl, reviewVision } from '@fliwright/core';
import { DeviceLeaseManager, verifyNativeAppProcess } from '@fliwright/native';
import { withAppSession } from '../../dist/capabilities/session.js';
import { openExploration } from '../../dist/commands/exploration-path.js';
import { sessionOpenCommand, sessionRequest } from '../../dist/session/client.js';
import { askVision, runImageTool, validateDecision } from './advisor.mjs';
import { policyControls, scheduleNavigation } from './policy-scheduler.mjs';
import { writeNavigationReport } from './report.mjs';

const { values } = parseArgs({ options: {
  'source-session': { type: 'boolean' }, device: { type: 'string' }, app: { type: 'string' }, scenario: { type: 'string' },
  'plan-id': { type: 'string' }, 'build-id': { type: 'string' }, 'home-route': { type: 'string' },
  'trust-project': { type: 'boolean' }, 'share-screenshots': { type: 'boolean' },
  steps: { type: 'string', default: '100' }, policy: { type: 'string' },
} });
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const input = z.object({ 'source-session': z.boolean().optional(), device: z.string().uuid(), app: z.string().min(1), scenario: z.string().min(1),
  'plan-id': digest, 'build-id': digest, 'home-route': z.string().startsWith('/'),
  'trust-project': z.literal(true), 'share-screenshots': z.literal(true), policy: z.literal('safe-navigation'),
  steps: z.coerce.number().int().min(1).max(100) }).parse(values);
const cwd = process.cwd();
const vmUrl = normalizeVmServiceUrl(process.env.FLIWRIGHT_VM_SERVICE_URL);
if (!vmUrl) throw new Error('Set FLIWRIGHT_VM_SERVICE_URL to the selected test build.');
const deviceId = input.device.toUpperCase();
const directory = await mkdtemp(join(tmpdir(), 'navigation-'));
console.log(JSON.stringify({ directory }));
const annotate = join(directory, 'annotate');
const started = performance.now();
const controller = new AbortController();
for (const event of ['SIGINT', 'SIGTERM']) process.once(event, () => controller.abort());
const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(1800000)]);
const local = input['source-session'];
const codex = local ? undefined : new CliJsonAdapter({ provider: 'codex', command: 'codex', args: ['exec', '--json', '--ephemeral'] });

async function run(session) {
  const context = { cwd, session, signal };
  const scope = { mode: 'whitebox', trustProject: true, scenario: input.scenario, policy: input.policy,
    planId: input['plan-id'], buildId: input['build-id'] };
  const exploration = await openExploration(scope, context);
  const { report, workspace } = exploration;
  const scenario = report.scenarios.find(item => item.name === input.scenario);
  if (scenario?.auth !== 'guest' || !scenario.mocks) throw new Error('Choose a guest scenario with mocks.');
  if (report.diagnostics.status !== 'complete') throw new Error('Refresh the plan with Dart diagnostics.');
  const restore = async (current, last) => {
    const homeRoute = input['home-route'];
    const home = current.report.pages.find(page => page.location === homeRoute);
    if (!home || !current.report.map.pages.some(group => group.pageIds.includes(home.id) &&
        group.observations.some(frame => frame.evidenceId === last.evidenceId && frame.scenario === scope.scenario))) {
      throw new Error('The specified home route does not match the observed baseline.');
    }
    return openExploration({ ...scope, planId: current.planId, homeRoute }, context);
  };
  async function inspect(last, navigation, entries, blocks, pages, currentPlanId) {
    const observation = { ...last, scenario: input.scenario, hasScreenshot: true };
    const { images, frames } = await reviewVision(workspace, { summary: { revision: report.revision },
      entries: report.entries, unmapped: [observation], pages: [] }, signal);
    const [frame] = frames;
    const controls = policyControls(frame, navigation, entries, blocks);
    const publicControls = controls.map(({ number, kind, widget, region, directions, eligible, availability, tabSelected }) =>
      ({ number, kind, widget, region, directions, eligible, availability, tabSelected }));
    const index = pages.length + 1;
    const image = `${index}-controls.png`;
    const original = `${index}.png`;
    const marked = join(directory, image);
    await writeFile(join(directory, original), images[0].data, { mode: 0o600 });
    await runImageTool(annotate, [join(directory, original), marked], { viewport: frame.viewport, controls: publicControls }, signal);
    console.log(JSON.stringify({ index, eligible: controls.filter(c => c.eligible).map(c => c.destination) }));
    const modelStart = performance.now();
    if (local) {
      const context = { evidenceId: last.evidenceId, surfaceId: last.surfaceId, stateId: last.stateId,
        planId: currentPlanId, revision: report.revision, scenario: scope.scenario, image, original,
        controls: sourceControls(controls, navigation, entries) };
      const file = join(directory, `${index}.json`);
      await writeFile(file, JSON.stringify(context, null, 2), { mode: 0o600 });
      console.log(JSON.stringify({ file, marked, evidenceId: last.evidenceId, choices: controls.filter(c => c.eligible)
        .map(({ number, actionId, destination }) => ({ number, actionId, destination })) }));
      const reader = createInterface({ input: process.stdin, terminal: false, signal });
      try {
        for await (const line of reader) {
          signal.throwIfAborted();
          try {
            // Keep long decisions below the terminal line limit by accepting a fixed, local reply file.
            const json = line === '@reply' ? await readFile(join(directory, `${index}.reply.json`), 'utf8') : line;
            const decision = sourceDecision(JSON.parse(json), context);
            return { ...decision, controls: context.controls, image, original, reviewMs: Math.round(performance.now() - modelStart) };
          } catch (error) {
            console.log(JSON.stringify({ rejected: error instanceof z.ZodError ? 'Invalid decision format.' : error instanceof SyntaxError ? 'Invalid JSON.' : error.message }));
          }
        }
        throw new Error('Source session closed before a decision.');
      } finally { reader.close(); }
    }
    const timeoutMs = 60000;
    const decision = validateDecision(await askVision(codex, images[0], marked, frame.viewport, publicControls,
      pages.map(item => ({ page: item.page })), { callId: randomUUID(), isolated: true, runtime: {}, timeoutMs,
        signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) }), controls);
    console.log(JSON.stringify({ page: decision.page, priority: decision.priority }));
    return { ...decision, controls, image, original, modelMs: Math.round(performance.now() - modelStart) };
  }
  const result = await scheduleNavigation(exploration, input.steps, inspect, restore);
  result.elapsedMs = Math.round(performance.now() - started);
  result.scenario = input.scenario;
  if (local) {
    result.mode = 'source-session';
    result.reviewMs = result.pages.reduce((sum, page) => sum + page.reviewMs, 0);
  }
  await writeFile(join(directory, 'map.json'), JSON.stringify(result, null, 2), { mode: 0o600 });
  await writeNavigationReport(directory, result);
  console.log(JSON.stringify({ spent: result.spent, reason: result.reason, observed: result.observed,
    coverage: result.after, blocked: result.blocked, elapsedMs: result.elapsedMs }));
  if (!['frontier-exhausted', 'step-budget'].includes(result.reason)) process.exitCode = 1;
}

const lease = await DeviceLeaseManager.fromEnvironment().acquire('ios', deviceId, { signal });
try {
  await lease.runExclusive(async () => {
    await withAppSession({ cwd, vmUrl, signal }, async ({ driver }) => {
      const { pid } = await driver.sendRequest('getVM');
      await verifyNativeAppProcess({ platform: 'ios', deviceId, targetAppId: input.app }, pid, { signal });
    });
    const source = fileURLToPath(new URL('Annotate.swift', import.meta.url));
    await promisify(execFile)('xcrun', ['swiftc', source, '-o', annotate], { signal });
    const { sessionId } = await sessionOpenCommand({ cwd, vmUrl }, signal);
    try { await run(sessionId); }
    finally { await sessionRequest(cwd, sessionId, { type: 'close' }, AbortSignal.timeout(5000)); }
  }, signal);
} finally {
  await lease.release();
  await rm(annotate, { force: true });
}
