import { createHash, randomUUID } from 'node:crypto';
import { readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const label = z.string().min(1).max(90);
const id = z.string().regex(/^target-[a-f0-9]{24}\.(tap|scroll)$/);
const location = z.object({ surfaceId: z.string(), stateId: z.string(), environmentId: z.string() });
const step = z.object({
  page: label, from: location, to: location, signature: z.string(), actionId: id,
  evidenceId: z.string().regex(/^trace-[a-f0-9]{64}$/),
  outcome: z.enum(['transition', 'state-change', 'no-change']),
  features: z.array(z.object({ binding: z.string(), name: label })).max(128),
});
const route = z.object({ scope: z.string(), steps: z.array(step).min(1).max(100) });

function binding(control) {
  const { actionId, widget, kind, region, directions } = control;
  return hash([actionId, widget, kind, region, directions?.at(-1)]);
}

function signature(controls, viewport) {
  return hash([viewport, controls.filter(control => control.eligible).map(binding).sort()]);
}

export function verifiedStep(page, transition) {
  if (!transition.to || page.popup || transition.outcome === 'unknown' || transition.outcome === 'popup') return;
  if (transition.outcome === 'no-change' && !(page.changedSamples >= 8)) return;
  const selected = page.controls[page.priority[0] - 1];
  if (!selected?.eligible || selected.actionId !== transition.actionId) return;
  const features = page.features.flatMap(({ number, name }) => {
    const control = page.controls[number - 1];
    return control.actionId ? [{ binding: binding(control), name }] : [];
  });
  const record = step.parse({ ...transition, page: page.page, features, signature: signature(page.controls, page.viewport) });
  return { ...record, viewport: page.viewport };
}

function sameSurface(a, b) {
  return a.surfaceId === b.surfaceId && a.environmentId === b.environmentId;
}

export function recall(record, current, controls, viewport, afterScroll = false, independent = false) {
  if (!record || !sameSurface(record.from, current)) return;
  if (independent) {
    if (record.viewport?.width !== viewport.width || record.viewport?.height !== viewport.height) return;
  } else if (record.signature !== signature(controls, viewport)) return;
  const matches = controls.filter(control => control.eligible && control.actionId === record.actionId);
  const [selected] = matches;
  if (matches.length !== 1) return;
  // Scroll offsets can vary between runs. Only a fixed navigation tab may
  // survive that difference after this run confirmed a scroll on the list.
  if (record.from.stateId !== current.stateId && !(afterScroll && selected.widget === 'NavigationDestination')) return;
  const names = new Map(record.features.map(feature => [feature.binding, feature.name]));
  const features = controls.flatMap(control => {
    const name = names.get(binding(control));
    return name ? [{ number: control.number, name }] : [];
  });
  if (!features.some(feature => feature.number === selected.number)) return;
  return { page: record.page, features, priority: [selected.number], unmapped: [] };
}

export function checkResult(expected, observed, mode) {
  if (!observed || expected.actionId !== observed.actionId || expected.outcome !== observed.outcome ||
      !sameSurface(expected.to, observed.to)) return 'diverged';
  if (expected.to.stateId === observed.to.stateId ||
      (expected.actionId.endsWith('.scroll') && expected.outcome === 'state-change')) return 'matched';
  return mode === 'auto' && expected.outcome === 'transition' ? 'replan' : 'diverged';
}

function matchesObservation(observation, expected, buildId, scenario) {
  return observation?.context?.buildId === buildId && observation.context.scenarioId === scenario &&
    observation.context.environmentId === expected.environmentId && observation.surfaceId === expected.surfaceId &&
    observation.stateId === expected.stateId && Array.isArray(observation.targets);
}

async function checkTrace(directory, record, buildId, scenario) {
  const trace = JSON.parse(await readFile(join(directory, '..', `${record.evidenceId}.json`), 'utf8'));
  if (`trace-${hash(trace)}` !== record.evidenceId) return false;
  const attempt = trace?.trace?.attempts?.[0];
  const [before, after] = trace?.observations ?? [];
  if (attempt?.actionId !== record.actionId || attempt.outcome !== record.outcome ||
      !matchesObservation(before, record.from, buildId, scenario) || !matchesObservation(after, record.to, buildId, scenario)) return false;
  record.targets = after.targets.map(target => target.targetId);
  record.viewport = before.viewport;
  return true;
}

// robotDirectory already partitions Discovery Store by project, checkout, revision and mode.
// Each complete route has a distinct file. Concurrent runs never rewrite a shared index.
export async function openMemory(directory, { app, buildId, scenario, environmentId, mode, allowAction, steps: budget, schedule = false }) {
  const scope = hash([1, app, buildId, scenario, environmentId]);
  const prefix = `vision-${scope}-`;
  const file = `${prefix}${hash([schedule ? 'schedule' : budget, [...new Set(allowAction)].sort()])}.json`;
  const routes = [];
  if (mode !== 'learn') {
    const files = (await readdir(directory, { withFileTypes: true })).filter(item => item.isFile() &&
      item.name.startsWith(prefix) && item.name.endsWith('.json') && (mode === 'auto' || item.name === file));
    files.sort((a, b) => Number(b.name === file) - Number(a.name === file) || a.name.localeCompare(b.name));
    for (const entry of files) {
      try {
        const stored = route.safeParse(JSON.parse(await readFile(join(directory, entry.name), 'utf8')));
        if (!stored.success || stored.data.scope !== scope) continue;
        const steps = stored.data.steps;
        if (mode === 'replay' && steps.length !== budget) continue;
        const checks = await Promise.all(steps.map(record => checkTrace(directory, record, buildId, scenario)));
        if (checks.every(Boolean)) routes.push(steps);
      } catch (error) {
        if (!(error instanceof SyntaxError) && error.code !== 'ENOENT') throw error;
      }
    }
  }
  return {
    mode, routes,
    async save(steps) {
      if (mode === 'replay' || !steps.length || steps.length > budget || (!schedule && steps.length !== budget) || steps.some(item => !item)) return;
      const data = route.parse({ scope, steps });
      const temporary = join(directory, `${file}.${randomUUID()}.tmp`);
      try {
        await writeFile(temporary, JSON.stringify(data), { mode: 0o600, flag: 'wx', flush: true });
        await rename(temporary, join(directory, file));
      } finally { await rm(temporary, { force: true }); }
    },
  };
}
