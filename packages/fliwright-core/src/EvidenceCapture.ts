export type EvidenceChannel = 'screenshot' | 'snapshot' | 'diagnostics';
export type EvidenceChannelStatus = 'captured' | 'unavailable' | 'timeout' | 'disabled';

type EvidenceSource = (signal: AbortSignal) => Promise<unknown>;

export interface EvidenceCaptureSources {
  screenshot?: EvidenceSource;
  snapshot?: EvidenceSource;
  diagnostics?: EvidenceSource;
}

export interface EvidenceChannelResult {
  status: EvidenceChannelStatus;
  value?: unknown;
  error?: unknown;
}

export interface EvidenceCaptureResult {
  failureId: string;
  status: 'complete' | 'partial' | 'disabled';
  channels: Record<EvidenceChannel, EvidenceChannelResult>;
}

export interface EvidenceCaptureOptions {
  channelTimeoutMs?: number;
  totalBudgetMs?: number;
}

export class EvidenceCapture {
  private readonly captured = new Map<string, Promise<EvidenceCaptureResult>>();
  private readonly channelTimeoutMs: number;
  private readonly totalBudgetMs: number;

  constructor(options: EvidenceCaptureOptions = {}) {
    this.channelTimeoutMs = options.channelTimeoutMs ?? 1000;
    this.totalBudgetMs = options.totalBudgetMs ?? 3000;
  }

  async capture(failureId: string, sources: EvidenceCaptureSources, options: { signal?: AbortSignal } = {}): Promise<EvidenceCaptureResult> {
    const existing = this.captured.get(failureId);
    if (existing) return existing;
    // Cache the in-flight result as well as the completed one. All consumers
    // see the same channel errors and never manufacture complete evidence.
    const result = this.captureOnce(failureId, sources, options.signal);
    this.captured.set(failureId, result);
    return result;
  }

  private async captureOnce(failureId: string, sources: EvidenceCaptureSources, signal?: AbortSignal): Promise<EvidenceCaptureResult> {
    const deadline = Date.now() + this.totalBudgetMs;
    const channels = {} as Record<EvidenceChannel, EvidenceChannelResult>;
    for (const channel of ['screenshot', 'snapshot', 'diagnostics'] as const) {
      const source = sources[channel];
      if (!source) {
        channels[channel] = { status: 'disabled' };
        continue;
      }
      const remaining = Math.min(this.channelTimeoutMs, deadline - Date.now());
      if (remaining <= 0 || signal?.aborted) {
        channels[channel] = { status: 'timeout', error: signal?.reason ?? new EvidenceTimeoutError() };
        continue;
      }
      channels[channel] = await captureChannel(source, remaining, signal);
    }
    const statuses = Object.values(channels).map((channel) => channel.status);
    return {
      failureId,
      status: statuses.every((status) => status === 'disabled') ? 'disabled'
        : statuses.every((status) => status === 'captured' || status === 'disabled') ? 'complete' : 'partial',
      channels,
    };
  }
}

async function captureChannel(source: EvidenceSource, timeoutMs: number, parent?: AbortSignal): Promise<EvidenceChannelResult> {
  const deadline = new AbortController();
  const signal = parent ? AbortSignal.any([parent, deadline.signal]) : deadline.signal;
  const timer = setTimeout(() => deadline.abort(new EvidenceTimeoutError()), timeoutMs);
  let abort: (() => void) | undefined;
  try {
    const value = await Promise.race([
      Promise.resolve().then(() => { signal.throwIfAborted(); return source(signal); }),
      new Promise<never>((_, reject) => {
        abort = () => reject(signal.reason);
        if (signal.aborted) abort();
        else signal.addEventListener('abort', abort, { once: true });
      }),
    ]);
    return { status: 'captured', value };
  } catch (error) {
    return { status: signal.aborted ? 'timeout' : 'unavailable', error };
  } finally {
    clearTimeout(timer);
    if (abort) signal.removeEventListener('abort', abort);
  }
}

class EvidenceTimeoutError extends Error {
  constructor() {
    super('Evidence capture timed out.');
    this.name = 'EvidenceTimeoutError';
  }
}
