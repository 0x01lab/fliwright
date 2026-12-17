// Run in a trusted app workspace with a booted iOS Simulator and a connected test build.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { z } from 'zod';
import { normalizeVmServiceUrl, readDiscoveryWorkspace, robotDirectory, RobotExplorer } from '@fliwright/core';
import { DeviceLeaseManager, verifyNativeAppProcess } from '@fliwright/native';
import { withAppSession } from '../../dist/capabilities/session.js';
import { robotDevice } from '../../dist/session/RobotHost.js';
import { matchesControl, runImageTool, visualAdvisor } from './advisor.mjs';
import { writeReport } from './report.mjs';
import { withFrameStream } from './stream.mjs';
import { checkResult, openMemory, verifiedStep } from './memory.mjs';
import { FrontierScheduler } from './scheduler.mjs';

const { values } = parseArgs({ options: {
  device: { type: 'string' }, app: { type: 'string' }, scenario: { type: 'string' },
  'allow-action': { type: 'string', multiple: true, default: [] },
  memory: { type: 'string', default: 'auto' },
  schedule: { type: 'boolean', default: false },
  'share-screenshots': { type: 'boolean' }, steps: { type: 'string', default: '4' },
} });
const input = z.object({
  device: z.string().uuid(), app: z.string().min(1), scenario: z.string().min(1),
  memory: z.enum(['auto', 'learn', 'replay']),
  schedule: z.boolean(),
  'share-screenshots': z.boolean().optional(), steps: z.coerce.number().int().min(1).max(100),
  'allow-action': z.array(z.string().regex(/^target-[a-f0-9]{24}\.(tap|scroll)$/)),
}).refine(options => options.memory === 'replay' || options['share-screenshots'], 'Model planning requires --share-screenshots.')
  .refine(options => options.schedule || options.steps <= 10, 'More than 10 steps requires --schedule.')
  .refine(options => !options.schedule || (options.memory !== 'replay' && options['allow-action'].length),
    'Scheduling requires authorized actions and auto or learn mode.').parse(values);
const started = performance.now();
const cwd = process.cwd();
const vmUrl = normalizeVmServiceUrl(process.env.FLIWRIGHT_VM_SERVICE_URL);
if (!vmUrl) throw new Error('Set FLIWRIGHT_VM_SERVICE_URL to the selected debug app.');
const deviceId = input.device.toUpperCase();
const directory = await mkdtemp(join(tmpdir(), 'vision-explorer-'));
const scratch = await mkdtemp(join(directory, 'scratch-'));
const annotate = join(scratch, 'annotate');
const pages = [];
const transitions = [];
const controller = new AbortController();
const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(280000)]);
for (const event of ['SIGINT', 'SIGTERM']) process.once(event, () => controller.abort());
console.log(JSON.stringify({ directory }));

async function explore({ driver }, endpoint, lease, imageTool) {
  const { pid } = await driver.sendRequest('getVM');
  await verifyNativeAppProcess({ platform: 'ios', deviceId, targetAppId: input.app }, pid, { signal });
  const workspace = await readDiscoveryWorkspace(cwd, signal);
  const device = await robotDevice(driver, cwd, input.scenario, async () => {
    signal.throwIfAborted();
    await lease.assertOwned();
    return endpoint.isOwned();
  });
  if (!await device.isOwned()) throw new Error('Endpoint lease lost.');
  await device.prepare();
  const { runtimeBuildId: buildId, views } = await device.observe(false);
  if (!buildId) throw new Error('Launch the test build with FLIWRIGHT_BUILD_ID.');
  if (views.length !== 1 || !views[0].environmentId) throw new Error('A single identified Flutter view is required.');
  const memory = await openMemory(await robotDirectory(workspace), { app: input.app, scenario: input.scenario,
    buildId, environmentId: views[0].environmentId, mode: input.memory, allowAction: input['allow-action'], steps: input.steps, schedule: input.schedule });
  const scheduler = input.schedule ? new FrontierScheduler(input['allow-action'], memory.routes, input.steps) : undefined;
  const runs = [];
  const verified = [];
  const options = {
    scenario: input.scenario, buildId, scope: 'app', strategy: 'agent', shareScreenshots: true,
    allowAction: input['allow-action'], maxSteps: input.steps, modelBudget: input.steps + 1,
    modelTimeoutMs: 60000, maxMs: 260000, maxNoNew: input.steps, maxScrolls: 1, maxSamples: input.steps,
  };
  let stopped;
  const stop = reason => {
    stopped ??= reason;
    robot.control('stop');
  };
  const advisor = visualAdvisor({ directory, annotate, pages, stop, memory, scheduler });
  let robot;
  await withFrameStream(deviceId, scratch, signal, async stream => {
    const buildError = await imageTool;
    if (buildError) throw buildError;
    signal.throwIfAborted();
    signal.addEventListener('abort', () => stop('cancelled'), { once: true });
    advisor.waitForQuiet = stream.waitForQuiet;
    let firstPrepare = true;
    let dispatched;
    let screenshot;
    let stepStart = performance.now();
    const executeRun = (taskSignal, execute) => execute({
      ...device,
      async prepare() {
        if (!scheduler && !firstPrepare) await device.prepare();
        firstPrepare = false;
      },
      async capture(observation) {
        screenshot = undefined;
        const result = await device.capture(observation);
        if (result?.viewId === observation.views[0].viewId) screenshot = result.png;
        advisor.observation = observation;
        return result;
      },
      async settle() {
        if (dispatched?.kind === 'scroll') return driver.page.settle({ timeout: 5000, stableFrames: 2, throwOnTimeout: true });
        await device.settle();
        const expected = advisor.expected;
        if (!dispatched || expected?.outcome !== 'transition' || !expected.targets) return;
        // The first settled frame can still contain only part of an async list.
        const deadline = performance.now() + 3000;
        while (performance.now() < deadline) {
          taskSignal.throwIfAborted();
          const [view] = (await device.observe(false)).views;
          const ids = new Set(view.targets.map(target => target.id));
          if (expected.targets.every(id => ids.has(id)) || view.targets.some(target => target.popup)) break;
          await delay(100, undefined, { signal: taskSignal });
        }
      },
      async dispatch(target, action) {
        const decision = robot.snapshot().decisions.at(-1);
        const page = pages.at(-1);
        const chosen = page?.controls[page.priority[0] - 1];
        if (decision?.status !== 'accepted' || decision.suggestions[0]?.actionId !== action.id ||
            chosen?.actionId !== action.id || !matchesControl(chosen, target) || !options.allowAction.includes(action.id)) {
          throw new Error('No current Agent approval.');
        }
        taskSignal.throwIfAborted();
        stream.begin();
        await device.dispatch(target, action);
        dispatched = { actionId: action.id, kind: action.kind, name: page.selected, pageIndex: pages.length,
          from: page.location, before: screenshot, region: chosen.region };
        screenshot = undefined;
      },
    });
    const progress = async () => {
      const snapshot = robot.snapshot();
      const attempt = snapshot.attempts.at(-1);
      if (dispatched && attempt?.evidenceId) {
        const page = pages.at(-1);
        const { before, region, ...step } = dispatched;
        const feedback = stream.finish();
        page.outcome = attempt.outcome;
        if (attempt.outcome === 'no-change' && step.kind === 'tap' && before && screenshot) {
          const pixels = await runImageTool(annotate, ['--compare'], { viewport: page.viewport, region,
            before: Buffer.from(before).toString('base64'), after: Buffer.from(screenshot).toString('base64') }, signal);
          page.changedSamples = Number(pixels);
        }
        const now = performance.now();
        const transition = { ...step, ...feedback, outcome: attempt.outcome, stepMs: Math.round(now - stepStart),
          evidenceId: attempt.evidenceId, to: attempt.afterId && snapshot.current };
        transitions.push(transition);
        const observed = verifiedStep(page, transition);
        verified.push(observed);
        const blocked = scheduler?.record(step.actionId, observed);
        if (blocked) stop(blocked);
        stepStart = now;
        dispatched = undefined;
        if (advisor.expected) {
          transition.memoryResult = checkResult(advisor.expected, observed, memory.mode);
          if (transition.memoryResult === 'diverged') stop('memory-diverged');
          advisor.replan = transition.memoryResult === 'replan';
        }
      }
      advisor.location = snapshot.current;
    };
    // A Robot queue consumes an action once. A fresh one-step queue makes a
    // verified return edge usable again without replaying the scenario.
    const deadline = performance.now() + options.maxMs;
    do {
      const limits = scheduler ? { ...options, maxSteps: 1, maxNoNew: 2, modelBudget: 2,
        maxMs: Math.max(1, Math.floor(deadline - performance.now())) } : options;
      robot = new RobotExplorer(randomBytes(32).toString('hex'), workspace, limits, advisor);
      await robot.run(executeRun, progress);
      const run = robot.snapshot();
      runs.push(run);
      if (!scheduler || stopped || run.state !== 'completed' || run.reason !== 'step-budget' || run.steps !== 1) break;
      if (scheduler.done.size === scheduler.allowed.size) stopped = 'frontier-exhausted';
      else if (runs.length >= input.steps) stopped = 'step-budget';
      else if (performance.now() >= deadline) stopped = 'time-budget';
    } while (!stopped);
  });
  const annotationError = (await Promise.all(advisor.annotations)).find(Boolean);
  if (annotationError) throw annotationError;
  const snapshot = scheduler ? summarizeRuns(runs, stopped) : robot.snapshot();
  if (input.memory === 'replay' && snapshot.steps !== input.steps) stopped ??= snapshot.reason ?? 'incomplete-replay';
  if (stopped === 'frontier-exhausted' || (!scheduler && !stopped && snapshot.state === 'completed' && verified.length === input.steps)) await memory.save(verified);
  const stats = { mode: memory.mode, modelCalls: advisor.modelCalls, memoryHits: pages.filter(page => page.memoryEvidence).length,
    elapsedMs: Math.round(performance.now() - started) };
  const result = { scenario: input.scenario, buildId, pages, transitions, stopped, snapshot, stats, schedule: scheduler?.summary() };
  await writeFile(join(directory, 'map.json'), JSON.stringify(result, null, 2), { mode: 0o600 });
  await writeReport(directory, result);
  console.log(JSON.stringify({ ...stats, state: snapshot.state, reason: stopped ?? snapshot.reason, steps: snapshot.steps,
    visited: snapshot.visited.length, map: join(directory, 'map.json'), report: join(directory, 'map.html') }));
  if (snapshot.state === 'failed' || (scheduler && !['frontier-exhausted', 'step-budget'].includes(stopped)) ||
      (!scheduler && stopped && stopped !== 'no-current-choice') ||
      ['unknown-outcome', 'unstable-target', 'lease-lost'].includes(snapshot.reason)) process.exitCode = 1;
}

function summarizeRuns(runs, stopped) {
  const last = runs.at(-1);
  const latest = new Map();
  for (const run of runs) {
    for (const group of ['pending', 'blocked', 'unattempted']) {
      for (const item of run[group]) latest.set(item.key, { group, item });
    }
  }
  const items = group => [...latest.values()].filter(entry => entry.group === group).map(entry => entry.item);
  return { state: last.state, reason: stopped ?? last.reason, current: last.current,
    runIds: runs.map(run => run.runId), steps: runs.reduce((sum, run) => sum + run.steps, 0),
    elapsedMs: runs.reduce((sum, run) => sum + run.elapsedMs, 0), visited: [...new Set(runs.flatMap(run => run.visited))],
    decisions: runs.flatMap(run => run.decisions), attempts: runs.flatMap(run => run.attempts),
    pending: items('pending'), blocked: items('blocked'), unattempted: items('unattempted').filter(item =>
      !runs.some(run => run.attempts.some(attempt => attempt.actionId === item.actionId))) };
}

const source = fileURLToPath(new URL('Annotate.swift', import.meta.url));
const imageTool = promisify(execFile)('xcrun', ['swiftc', source, '-o', annotate], { signal })
  .then(() => undefined, error => error);
try {
  const lease = await DeviceLeaseManager.fromEnvironment().acquire('ios', deviceId, { signal });
  try {
    await lease.runExclusive(() => withAppSession({ cwd, vmUrl, signal },
      (session, endpoint) => explore(session, endpoint, lease, imageTool)), signal);
  } finally { await lease.release(); }
} finally {
  await imageTool;
  await rm(scratch, { recursive: true, force: true });
}
