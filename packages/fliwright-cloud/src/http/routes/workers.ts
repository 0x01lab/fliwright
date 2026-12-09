import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  CloudError,
  workerLogLevelSchema,
  workerPairingRequestSchema,
} from '@fliwright/cloud-protocol';
import type { WorkerStatusResponse } from '../../catalog-scan-status.js';
import type { RouteContext } from '../context.js';
import { param, query } from '../request.js';

export function registerWorkerRoutes(app: FastifyInstance, ctx: RouteContext) {
  const { store } = ctx;

  app.get('/api/worker-pairings', (req) => {
    ctx.pairingAdmin(req);
    return store.listWorkerPairings();
  });
  app.post('/api/worker-pairings', (req) => {
    const who = ctx.pairingAdmin(req);
    return store.createWorkerPairing(workerPairingRequestSchema.parse(req.body), who.name);
  });
  app.get('/api/worker-pairings/:id', (req) => {
    ctx.pairingAdmin(req);
    return store.workerPairing(param(req, 'id'));
  });
  app.delete('/api/worker-pairings/:id', (req) => {
    const who = ctx.pairingAdmin(req);
    return store.revokeWorkerPairing(param(req, 'id'), who.name);
  });

  // Bound unauthenticated attempts by source address and globally (no forwarded-IP trust).
  const pairingAttempts = new Map<string, { at: number; count: number }>();
  app.post('/api/worker/pair', { bodyLimit: 1024 }, (req) => {
    const now = store.now();
    for (const [key, entry] of pairingAttempts) if (now - entry.at >= 60000) pairingAttempts.delete(key);
    for (const [key, limit] of [['*', 300], [req.ip, 30]] as const) {
      const entry = pairingAttempts.get(key) ?? { at: now, count: 0 };
      pairingAttempts.set(key, entry);
      if (++entry.count > limit) throw new CloudError(429, 'Too many pairing attempts');
    }
    const input = z.object({ code: z.string().max(64) }).strict().safeParse(req.body);
    if (!input.success) throw new CloudError(400, 'Pairing code unavailable');
    return store.redeemWorkerPairing(input.data.code);
  });

  app.get('/api/workers', (req): WorkerStatusResponse[] => {
    ctx.team(req);
    return store.workerStatuses(ctx.channel.connectedCatalogWorkers()).map(worker => ({
      ...worker, ...ctx.channel.slotRecoveryStatus(worker.id, worker.slots),
    }));
  });
  app.post('/api/workers/:id/slots/:slotId/recover', (req, reply) => {
    const who = ctx.operator(req);
    const { generation } = z.object({ generation: z.number().int().nonnegative().safe() }).strict().parse(req.body);
    return reply.code(202).send(ctx.channel.requestSlotRecovery(param(req, 'id'), param(req, 'slotId'), generation, who.name));
  });
  app.get('/api/workers/:id/diagnostics', (req) => {
    ctx.operator(req);
    const filters = z.object({ before: z.coerce.number().int().positive().safe().optional(), level: workerLogLevelSchema.optional(), sessionId: z.string().uuid().optional(), search: z.string().max(200).optional() }).strict().parse(query(req));
    return store.workerDiagnostics.view(param(req, 'id'), filters);
  });
  app.post('/api/workers/:id/pause', (req) => {
    const who = ctx.operator(req),
      id = param(req, 'id'),
      { paused } = z.object({ paused: z.boolean() }).strict().parse(req.body);
    store.pauseWorker(id, paused, who.name);
    return { id, paused };
  });
}
