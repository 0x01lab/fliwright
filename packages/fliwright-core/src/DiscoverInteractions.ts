import type { SourceAssociation, SourceIndex } from './SourceAnalysis.js';
import type { DiscoveryMode } from './DiscoveryContracts.js';
import { z } from 'zod';
import { digest } from './LivingAppMap.js';
import type { AppMapEvidenceContext } from './LivingAppMap.js';

const rect = z.object({ x: z.number().finite(), y: z.number().finite(), width: z.number().nonnegative().finite(), height: z.number().nonnegative().finite() });
const action = z.object({
  kind: z.enum(['tap', 'double-tap', 'long-press', 'drag', 'scroll', 'write', 'toggle', 'adjust', 'unknown']),
  evidence: z.enum(['widget-binding', 'semantics', 'none']),
  availability: z.enum(['available', 'blocked', 'unknown']), reason: z.string().optional(),
  details: z.object({ axes: z.array(z.enum(['horizontal', 'vertical'])).optional(), axis: z.enum(['horizontal', 'vertical']).optional(),
    directions: z.array(z.enum(['up', 'down', 'left', 'right'])).optional(), paging: z.boolean().optional(), selected: z.boolean().optional(),
    risk: z.literal('dismiss').optional(),
    min: z.number().finite().optional(), max: z.number().finite().optional(), offset: z.number().finite().optional(),
    value: z.number().finite().optional(), divisions: z.number().int().optional() }).optional(),
}).refine(value => value.availability === 'available' || value.reason !== undefined);
const wire = z.object({ protocolVersion: z.literal(1), frameId: z.string().min(1), buildId: z.string().min(1).optional(), views: z.array(z.object({
  viewId: z.string().min(1), viewport: rect,
  environment: z.object({ pixelRatio: z.number().positive().finite(), textScale: z.number().positive().finite(),
    locale: z.string(), brightness: z.string(), keyboardInset: z.number().finite() }).optional(),
  targets: z.array(z.object({ surface: z.string().min(1), identity: z.array(z.string()).min(1), identityKind: z.enum(['key', 'structure']),
    key: z.string().optional(), widgetType: z.string().min(1), bounds: rect.optional(), visibleRegion: rect.optional(),
    hitPoint: z.object({ x: z.number().finite(), y: z.number().finite() }).optional(), actions: z.array(action).min(1),
    inScrollView: z.boolean().optional(), popup: z.boolean().optional(),
  })),
})).min(1) });

export type DiscoveredAction = z.infer<typeof action> & { id: string };
export type DiscoveredTarget = Omit<z.infer<typeof wire>['views'][number]['targets'][number], 'actions'> & {
  id: string;
  surfaceId: string;
  identityStatus: 'stable' | 'needs-review';
  actions: DiscoveredAction[];
};
export interface InteractionDiscovery {
  protocolVersion: 1;
  mode: DiscoveryMode;
  source?: SourceIndex;
  associations?: SourceAssociation[];
  frameId: string;
  runtimeBuildId?: string;
  fingerprintVersion: 1;
  context?: Partial<Pick<AppMapEvidenceContext, 'buildId' | 'scenarioId' | 'stateId'>>;
  views: {
    viewId: string;
    viewport: z.infer<typeof rect>;
    environmentId?: string;
    targets: DiscoveredTarget[];
    fingerprints: { structure: string; layout: string; interactions: string };
  }[];
}

export class DiscoveryProtocolError extends Error {
  constructor(readonly code: 'protocol-mismatch' | 'view-unavailable' | 'permission-denied' | 'build-mismatch') {
    super(`Flutter discovery: ${code}`);
  }
}

export function discoverySurfaceId(surface: string) {
  return `surface-${digest(surface).slice(0, 24)}`;
}

export async function discoverInteractions(send: (method: string, params: Record<string, unknown>) => Promise<unknown>,
  context?: InteractionDiscovery['context'], captureScreenshot = false): Promise<InteractionDiscovery> {
  const response = await send('ext.fliwright.discover', { protocolVersion: '1', mode: 'blackbox',
    ...(captureScreenshot && { captureScreenshot: 'true' }) });
  if (typeof response === 'object' && response !== null && 'error' in response &&
    (response.error === 'permission-denied' || response.error === 'view-unavailable')) throw new DiscoveryProtocolError(response.error);
  const parsed = wire.safeParse(response);
  if (!parsed.success || new Set(parsed.data.views.map(view => view.viewId)).size !== parsed.data.views.length) {
    throw new DiscoveryProtocolError('protocol-mismatch');
  }
  if (context?.buildId && parsed.data.buildId && context.buildId !== parsed.data.buildId) {
    throw new DiscoveryProtocolError('build-mismatch');
  }
  const candidates = parsed.data.views.map(view => view.targets.map(target => {
    const surfaceId = discoverySurfaceId(target.surface);
    const id = `target-${digest([surfaceId, target.identity]).slice(0, 24)}`;
    return { ...target, surfaceId, id, actions: target.actions.map(action => ({ ...action, id: `${id}.${action.kind}` })) };
  }));
  const counts = new Map<string, number>();
  for (const target of candidates.flat()) counts.set(target.id, (counts.get(target.id) ?? 0) + 1);
  return { protocolVersion: 1, fingerprintVersion: 1, mode: 'blackbox', frameId: parsed.data.frameId,
    ...(parsed.data.buildId && { runtimeBuildId: parsed.data.buildId }),
    ...(context && { context }),
    views: parsed.data.views.map(({ viewId, viewport, environment }, index) => {
      const targets = candidates[index].map((target, ordinal): DiscoveredTarget => {
        const ambiguous = counts.get(target.id) !== 1;
        const id = ambiguous ? `${target.id}.${viewId}.${ordinal}` : target.id;
        const identityStatus = !ambiguous && target.identityKind === 'key' && target.surface !== 'current-view' ? 'stable' : 'needs-review';
        return { ...target, id, identityStatus, actions: target.actions.map(action => ({ ...action, id: `${id}.${action.kind}` })) };
      });
      const ordered = [...targets].sort((left, right) => left.id < right.id ? -1 : Number(left.id > right.id));
      return { viewId, viewport, targets, environmentId: digest([viewport, environment]), fingerprints: {
        structure: digest(ordered.map(target => [target.id, target.widgetType])),
        layout: digest([viewport, ordered.map(target => [target.id, target.bounds])]),
        interactions: digest(ordered.map(target => [target.id, target.actions.map(action => action.kind).sort()])),
      } };
    }),
  };
}

const screenshot = z.object({ frameId: z.string(), viewId: z.string(), png: z.string().min(1) });

export async function captureDiscoveryScreenshot(
  send: (method: string, params: Record<string, unknown>) => Promise<unknown>, observation: InteractionDiscovery,
): Promise<{ viewId: string; png: Uint8Array } | undefined> {
  if (observation.views.length !== 1) return undefined;
  const response = screenshot.safeParse(await send('ext.fliwright.discoveryScreenshot', { frameId: observation.frameId }));
  if (!response.success || response.data.frameId !== observation.frameId || response.data.viewId !== observation.views[0].viewId) return undefined;
  const png = Buffer.from(response.data.png, 'base64');
  if (png.length < 8 || png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return undefined;
  return { viewId: response.data.viewId, png };
}
