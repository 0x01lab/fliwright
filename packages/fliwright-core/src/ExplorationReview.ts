import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { AiCliAdapterOptions } from './ai/types.js';
import { isAiAdapter, resolveAiConfig } from './ai/config.js';
import type { DiscoveryWorkspace } from './DiscoveryStore.js';
import { explorationContext, instructions } from './ExplorationHandoff.js';
import { reviewVision, visualInstructions } from './ExplorationVision.js';
import { digest } from './LivingAppMap.js';
import { currentSourceRevision } from './SourceAnalysis.js';
import { saveSourcePlan, sourceExcerpts, sourceInventory, sourceReviewSchema, validateReview } from './SourcePlan.js';

const text = z.string().trim().min(1).max(256);
const pageIds = z.array(text);
const response = z.object({
  snapshotId: text, planId: text.nullable(), review: sourceReviewSchema,
  findings: z.array(z.object({ pageIds, reason: text }).strict()),
  unresolved: z.array(z.object({ pageIds, gap: text, nextCheck: text }).strict()),
}).strict();

type Snapshot = Parameters<typeof explorationContext>[0];
type Batch = ReturnType<typeof explorationContext>;

interface ReviewOptions {
  adapter?: AiCliAdapterOptions;
  shareResults?: boolean;
  shareSource?: boolean;
  shareScreenshots?: boolean;
  offset?: number;
  limit?: number;
}

async function analyze(workspace: DiscoveryWorkspace, batch: Batch, options: ReviewOptions, signal?: AbortSignal) {
  const { shareSource, shareScreenshots } = options;
  const { adapter, enabled, timeoutMs = 60000 } = resolveAiConfig(options.adapter ? { adapter: options.adapter } : undefined);
  if (!enabled || !isAiAdapter(adapter)) throw new Error('Exploration review requires a configured AI adapter.');
  const entries = [];
  const excerpts = sourceExcerpts(workspace);
  for (const entry of batch.entries) {
    signal?.throwIfAborted();
    entries.push(shareSource ? { ...entry, ...await excerpts(entry) } : entry);
  }
  if (await currentSourceRevision(workspace, signal) !== batch.summary.revision) throw new Error('Source revision changed. Refresh the inventory.');
  const vision = shareScreenshots ? await reviewVision(workspace, batch, signal) : undefined;
  const timeout = AbortSignal.timeout(timeoutMs);
  const stop = signal ? AbortSignal.any([timeout, signal]) : timeout;
  let output: unknown;
  try {
    const reply = await adapter.invoke({
      system: instructions + (vision ? visualInstructions : '') + '\n只使用本次请求内的数据，禁止调用工具、访问文件或网络。',
      ...(vision?.images.length && { images: vision.images }),
      prompt: JSON.stringify({ ...batch, entries, frames: vision?.frames }), responseFormat: 'json',
    }, { isolated: true, callId: randomUUID(), runtime: {}, timeoutMs, signal: stop });
    stop.throwIfAborted();
    output = reply.json;
  } catch {
    signal?.throwIfAborted();
    throw new Error(timeout.aborted ? 'Exploration review timed out.' : 'Exploration adapter failed to return JSON.');
  }
  const parsed = response.safeParse(output);
  if (!parsed.success) throw new Error('Invalid exploration review response.');
  const { snapshotId, planId, findings, review, unresolved } = parsed.data;
  if (snapshotId !== batch.summary.snapshotId || planId !== batch.summary.planId || review.revision !== batch.summary.revision) {
    throw new Error('Agent response belongs to a different snapshot.');
  }
  const allowed = new Set(entries.map(entry => entry.id));
  if ([...review.steps, ...review.excluded].some(item => !allowed.has(item.entryId))) {
    throw new Error('Agent returned references outside the review batch.');
  }
  const pages = new Set(batch.pages.flatMap(page => page.sources.map(source => source.id)));
  if ([...findings, ...unresolved].some(item => item.pageIds.some(id => !pages.has(id)))) {
    throw new Error('Unknown page in exploration analysis.');
  }
  return parsed.data;
}

/** One bounded model call. Only the caller can authorize and dispatch Robot actions. */
export async function reviewExploration(workspace: DiscoveryWorkspace, loadSnapshot: () => Promise<Snapshot>,
  options: ReviewOptions, signal?: AbortSignal) {
  if (workspace.mode !== 'whitebox' || !workspace.trustProject) throw new Error('Whitebox access required.');
  if (options.shareResults !== true) throw new Error('Sharing exploration metadata and evidence requires --share-results.');
  const snapshot = await loadSnapshot();
  const batch = explorationContext(snapshot, options.offset, options.limit);
  const { summary } = batch;
  if (!batch.entries.length) return { status: 'unchanged', reason: 'empty-batch', summary } as const;
  const analysis = await analyze(workspace, batch, options, signal);
  return mergeReview(workspace, loadSnapshot, snapshot, summary, analysis, signal);
}

/** Extend a reviewed map with the selected entries, preserving the exact evidence used to choose them. */
export async function extendExplorationPath(workspace: DiscoveryWorkspace, loadSnapshot: () => Promise<Extract<Snapshot, { map: unknown }>>,
  snapshot: Extract<Snapshot, { map: unknown }>, scenario: string, entryIds: string[], signal?: AbortSignal) {
  const scheduled = new Set(snapshot.review.steps.filter(step => step.scenario === scenario).map(step => step.entryId));
  const steps = [...new Set(entryIds)].filter(id => !scheduled.has(id)).map(entryId => {
    const entry = snapshot.entries.find(item => item.id === entryId);
    if (!entry) throw new Error('Unknown path entry.');
    return { entryId, scenario, name: entry.key || entryId, priority: 50 };
  });
  if (!steps.length) return snapshot.planId;
  const { summary } = explorationContext(snapshot);
  const { planId, revision, snapshotId } = summary;
  const analysis = { planId, snapshotId, findings: [], unresolved: [], review: { revision, steps, groups: [], excluded: [] } };
  const result = await mergeReview(workspace, loadSnapshot, snapshot, { ...summary, batchSize: steps.length }, analysis, signal);
  if (result.status !== 'ready') throw new Error('The selected entries could not be scheduled.');
  return result.planId;
}

async function mergeReview(workspace: DiscoveryWorkspace, loadSnapshot: () => Promise<Snapshot>, snapshot: Snapshot,
  summary: Batch['summary'], analysis: z.infer<typeof response>, signal?: AbortSignal) {
  const { review, findings, unresolved } = analysis;
  const parent = 'map' in snapshot ? snapshot : undefined;
  const merged = {
    revision: snapshot.revision,
    groups: [...(parent?.review.groups ?? []), ...review.groups],
    steps: [...(parent?.review.steps ?? []), ...review.steps],
    excluded: [...(parent?.review.excluded ?? []), ...review.excluded],
  };
  if (!review.steps.length && (!parent || (!review.groups.length && !review.excluded.length))) {
    validateReview(review, snapshot, snapshot.scenarios);
    return { status: 'unchanged', reason: 'no-new-steps', summary, analysis } as const;
  }
  const draft = parent && await sourceInventory(workspace, parent.scenarios, false, signal);
  const fresh = await loadSnapshot();
  if (digest(fresh) !== summary.snapshotId) throw new Error('Exploration snapshot changed during review. Refresh the handoff.');
  const { status: _status, ...inventory } = fresh;
  const graph = draft ? { ...draft, diagnostics: fresh.diagnostics } : inventory;
  const plan = await saveSourcePlan(workspace, graph, merged, signal, {
    planId: summary.planId, snapshotId: summary.snapshotId, offset: summary.offset, batchSize: summary.batchSize,
    runs: parent?.map.runs ?? [], findings, unresolved,
  });
  if (plan.status !== 'ready') throw new Error('Expected a reviewed plan.');
  const entries = new Map(plan.entries.map(entry => [entry.id, entry]));
  const candidates = review.steps.map(({ entryId, scenario }) => {
    const { candidateId, key, action } = entries.get(entryId)!;
    return { entryId, scenario, candidateId, key, action };
  });
  return { status: 'ready', planId: plan.planId, revision: plan.revision, summary, analysis, candidates } as const;
}
