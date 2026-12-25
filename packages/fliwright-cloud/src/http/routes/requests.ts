import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  CloudError,
  idSchema,
  projectSubmissionSchema,
  submissionSchema,
} from '@fliwright/cloud-protocol';
import { boardBatch, boardColumns, resultColumns } from '../../request-board.js';
import type { RouteContext } from '../context.js';
import { param, query } from '../request.js';
import { deprecated } from './legacy.js';

const runFilters = z.object({
  lane: z.enum(boardColumns).optional(),
  branch: z.string().trim().max(200).optional(),
  commit: z.string().regex(/^[a-f0-9]{40}$/).optional(),
  source: z.enum(['plan', 'push', 'ci', 'manual']).optional(),
  cycleId: idSchema.optional(),
});

export function registerRequestRoutes(app: FastifyInstance, ctx: RouteContext) {
  const { store, reports, plans, publicUrl } = ctx;

  app.post('/api/projects/:id/requests', (req, reply) => {
    const who = ctx.team(req), id = param(req, 'id'), body = req.body as Record<string, unknown>;
    if (!body || body.projectId !== id) throw new CloudError(400, 'Project identity mismatch');
    const input = projectSubmissionSchema.parse(body);
    if (!input.catalogId) throw new CloudError(409, 'Scan the selected commit before submitting');
    if (input.source.kind !== 'manual' || input.autoPolicyRevision) throw new CloudError(400, 'Webhook metadata is server owned');
    const request = store.submitProject(input, who.name, String(req.headers['idempotency-key'] ?? ''), undefined, undefined, who.kind === 'ci' ? 'ci' : 'manual');
    reply.status(201);
    return { id: request.id, state: request.state, url: new URL(`/requests/${request.id}`, publicUrl).href };
  });

  app.get('/api/board/totals', (req) => {
    ctx.browser(req, 'Use the submitted request URL');
    const { projectId } = z.object({ projectId: idSchema.optional() }).parse(query(req));
    return store.requestBoardTotals(projectId);
  });
  app.get('/api/overview/run-activity', (req) => {
    ctx.browser(req, 'Use the submitted request URL');
    const { projectId } = z.object({ projectId: idSchema.optional() }).parse(query(req));
    return store.dailyRunActivity(projectId);
  });
  app.get('/api/board', (req) => {
    ctx.browser(req, 'Use the submitted request URL');
    const size = z.coerce.number().int().positive().default(boardBatch);
    const options = runFilters.extend({ pending: size, running: size, passed: size, failed: size, other: size,
      search: z.string().max(200).default(''), projectId: idSchema.optional() }).parse(query(req));
    return store.requestBoard(options, options.search.trim(), options.projectId ?? '', options);
  });
  app.post('/api/board/columns/:column/hide', (req) => {
    const who = ctx.operator(req);
    const { column } = z.object({ column: z.enum(resultColumns) }).parse(req.params);
    const options = runFilters.extend({ projectId: idSchema.optional(), search: z.string().trim().max(200).default('') }).parse(req.body);
    return { hidden: store.hideBoardColumn(column, { ...options, filters: options }, who.name) };
  });
  app.post('/api/requests/:id/restore-to-board', req => {
    const who = ctx.operator(req), id = param(req, 'id');
    store.restoreBoardRequest(id, who.name);
    return { id };
  });
  app.delete('/api/board/columns/:column', (req) => {
    const who = ctx.operator(req);
    const { column } = z.object({ column: z.enum(resultColumns) }).parse(req.params);
    const { projectId, search } = z.object({ projectId: idSchema.optional(), search: z.string().trim().max(200).default('') })
      .strict().parse(query(req));
    const deleted = store.clearBoardColumn(column, { projectId, search }, who.name, ids => plans.preserveClearedRunResults(ids));
    reports.purgeClearedReports();
    return { deleted };
  });

  app.get('/api/requests', (req) => {
    ctx.browser(req, 'Use the submitted request URL');
    const q = query(req);
    const parsed = runFilters
      .extend({
        state: z.string().optional(),
        projectId: idSchema.optional(),
        search: z.string().max(200).optional(),
        selectionQuery: z.string().trim().max(200).optional(),
        hidden: z.enum(['true', 'false']).optional(),
        offset: z.coerce.number().int().min(0).default(0),
        limit: z.coerce.number().int().min(1).max(100).default(50),
      })
      .parse(q);
    const result = store.listRequests({ ...parsed, filters: parsed, boardHidden: parsed.hidden === undefined ? undefined : parsed.hidden === 'true' });
    return {
      ...result,
      items: result.items.map(({ target, ...r }) => r),
      queue: store.queue().map((r) => r.id),
    };
  });
  /** Deprecated global submission; project-scoped requests carry catalog identity. */
  app.post('/api/requests', (req, reply) => {
    const who = ctx.team(req);
    deprecated(reply, '/api/projects');
    const input = submissionSchema.parse(req.body);
    const r = store.submit(input, who.name, String(req.headers['idempotency-key'] ?? ''), who.kind === 'ci' ? 'ci' : 'manual');
    reply.status(201);
    return {
      id: r.id,
      state: r.state,
      url: new URL(`/requests/${r.id}`, publicUrl).href,
    };
  });
  app.get('/api/requests/:id', (req) => {
    const id = param(req, 'id'),
      { request } = ctx.ownRequest(req, id);
    const { target, ...safe } = request;
    return {
      ...safe,
      planOrigin: plans.requestOrigin(request),
      attempts: store.attempts(id),
      reports: reports.list(id),
      queuePosition: store.queue().findIndex((r) => r.id === id) + 1,
    };
  });
  app.post('/api/requests/:id/cancel', (req) => {
    const id = param(req, 'id'),
      { who, request } = ctx.ownRequest(req, id);
    if (who.role === 'member' && request.actor !== who.name)
      throw new CloudError(403, 'Only the submitter or an operator can cancel');
    const r = store.cancel(id, who.name);
    return { id: r.id, state: r.state };
  });
  app.get('/api/requests/:id/attempts/:attemptId/worker-timeline', (req) => {
    const id = param(req, 'id');
    ctx.ownRequest(req, id);
    return store.workerTimelines.view(id, param(req, 'attemptId'));
  });
  app.get('/api/requests/:id/attempts/:attemptId/worker-timeline/events', (req) => {
    const id = param(req, 'id');
    ctx.ownRequest(req, id);
    const after = z.coerce.number().int().nonnegative().safe().parse(query(req).after ?? 0);
    const limit = z.coerce.number().int().min(1).max(500).parse(query(req).limit ?? 200);
    return store.workerTimelines.events(id, param(req, 'attemptId'), after, limit);
  });
  app.get('/api/requests/:id/attempts/:attemptId/worker-timeline/logs', (req) => {
    const id = param(req, 'id');
    ctx.ownRequest(req, id);
    const spanId = z.string().max(100).optional().parse(query(req).spanId);
    return store.workerTimelines.logs(id, param(req, 'attemptId'), spanId);
  });
  app.post('/api/requests/:id/rerun', (req, reply) => {
    const who = ctx.operator(req),
      original = store.getRequest(param(req, 'id')),
      r = store.rerun(
        original.id,
        who.name,
        String(req.headers['idempotency-key'] ?? ''),
      );
    store.event(r.id, 'manual-rerun', {
      original: original.id,
      actor: who.name,
    });
    reply.status(201);
    return { id: r.id };
  });
  app.get('/api/requests/:id/events', async (req, reply) => {
    const id = param(req, 'id');
    ctx.ownRequest(req, id);
    let after = z.coerce
      .number()
      .int()
      .min(0)
      .safe()
      .parse(query(req).after ?? req.headers['last-event-id'] ?? 0);
    if (!req.headers.accept?.includes('text/event-stream'))
      return { events: store.events(id, after) };
    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
      'Referrer-Policy': 'no-referrer',
    });
    const send = () => {
      for (const event of store.events(id, after)) {
        reply.raw.write(`id: ${event.seq}\ndata: ${JSON.stringify(event)}\n\n`);
        after = event.seq;
      }
      reply.raw.write(': keepalive\n\n');
    };
    send();
    const timer = setInterval(send, 2000);
    const close = () => {
      clearInterval(timer);
      reply.raw.end();
    };
    req.raw.on('aborted', close);
    reply.raw.on('close', () => clearInterval(timer));
    // Short streams force proxy identity and permissions to be rechecked on reconnect.
    const expiry = setTimeout(close, 60000);
    reply.raw.on('close', () => clearTimeout(expiry));
  });
}
