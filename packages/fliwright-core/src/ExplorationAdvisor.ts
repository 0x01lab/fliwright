import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { isAiAdapter, resolveAiConfig } from './ai/config.js';
import type { AiAdapter } from './ai/types.js';
import type { InteractionAttempt } from './DiscoveryContracts.js';
import { liveVision, visualInstructions } from './ExplorationVision.js';
import type { RobotCandidate, RobotFrame, RobotOptions } from './RobotQueue.js';

const label = z.string().trim().min(1).max(64).regex(/^[\p{L}\p{N} _.-]+$/u);
const suggestion = z.object({
  ref: z.number().int().nonnegative(),
  kind: z.enum(['prioritize', 'name', 'group', 'form-value', 'visual-review', 'scenario']),
  value: label.optional(),
}).strict();
const response = z.object({ suggestions: z.array(suggestion).max(16) }).strict();

type Decision = {
  images?: number;
  status: 'accepted' | 'invalid' | 'timeout' | 'unavailable';
  suggestions: Array<{ source: 'model'; evidenceId: string; targetId: string; actionId: string;
    kind: z.infer<typeof suggestion>['kind']; value?: string }>;
};

/** Suggestions can only re-order the current authorized queue. */
export class ExplorationAdvisor {
  readonly decisions: Decision[] = [];
  readonly budget: number;

  constructor(private readonly options: RobotOptions, private readonly adapter?: AiAdapter) {
    this.budget = !options.strategy || options.strategy === 'robot' ? 0 : options.modelBudget ?? 4;
  }

  get visual() {
    return this.options.shareScreenshots === true && this.decisions.length < this.budget;
  }

  async choose(available: RobotCandidate[], blocked: RobotCandidate[], signal: AbortSignal, last?: InteractionAttempt,
    current?: RobotFrame, previous?: { frame: RobotFrame; actionId: string }) {
    const [first, second] = available;
    if (this.decisions.length >= this.budget || (!first && !blocked.length)) return first;
    const tied = first && second && first.route.length === second.route.length && first.rank === second.rank;
    if (this.options.strategy === 'hybrid' && first && !tied) return first;
    const items = [...available, ...blocked].slice(0, 64);
    const vision = this.visual && current ? liveVision(current, items, previous) : undefined;
    const decision: Decision = { status: 'unavailable', suggestions: [] };
    if (vision) decision.images = vision.images.length;
    this.decisions.push(decision);
    const timeoutMs = this.options.modelTimeoutMs ?? (vision ? 30000 : 3000);
    const timeout = AbortSignal.timeout(timeoutMs);
    const stop = AbortSignal.any([signal, timeout]);
    try {
      const config = this.adapter ? { enabled: true, adapter: this.adapter } : resolveAiConfig(undefined);
      if (!config.enabled || !isAiAdapter(config.adapter)) return first;
      const catalog = items.map(({ kind, rank, reason }, ref) => ({ ref, kind, navigation: rank === 0, eligible: !reason }));
      const request = {
        system: 'Return JSON {"suggestions":[{"ref":0,"kind":"prioritize"}]}. Use only catalog refs. Kinds: prioritize, name, group, form-value, visual-review, scenario. Optional value is a short label or synthetic test value.' +
          (vision ? ` ${visualInstructions} Prioritize eligible refs on the current frame. Other catalog entries may require replay.` : ''),
        ...(vision?.images.length && { images: vision.images }),
        prompt: JSON.stringify({ catalog, frames: vision?.frames, ...(this.options.shareResults && last && { lastOutcome: last.outcome }) }),
        responseFormat: 'json' as const,
      };
      const reply = await Promise.race([
        config.adapter.invoke(request, { callId: randomUUID(), isolated: true, runtime: {}, signal: stop, timeoutMs }),
        new Promise<never>((_, reject) => stop.addEventListener('abort', () => reject(stop.reason), { once: true })),
      ]);
      const parsed = response.safeParse(reply.json);
      if (!parsed.success || parsed.data.suggestions.some(item => !items[item.ref])) {
        decision.status = 'invalid';
        return first;
      }
      decision.status = 'accepted';
      for (const { ref, kind, value } of parsed.data.suggestions) {
        const { targetId, actionId, evidenceId } = items[ref];
        decision.suggestions.push({ source: 'model', evidenceId, targetId, actionId, kind, value });
      }
      const priority = parsed.data.suggestions.find(item => item.kind === 'prioritize' && available[item.ref]);
      return priority ? available[priority.ref] : first;
    } catch {
      decision.status = timeout.aborted ? 'timeout' : 'unavailable';
      return first;
    }
  }
}
