import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  catalogCommitSchema,
  catalogSchema,
  CloudError,
  idSchema,
  leaseKeySchema,
  outcomeSchema,
  resultSchema,
  scanLeaseKeySchema,
  workerTimelineClockSchema,
  workerTimelineFinishSchema,
} from '@fliwright/cloud-protocol';
import { attachWorkerControl, type WorkerControlChannel } from '../../worker-control.js';
import type { BaseContext } from '../context.js';
import type { RequestLike } from '../types.js';

type WorkerOperationRequest = RequestLike & { body: unknown };
type WorkerOperation = (request: WorkerOperationRequest) => unknown;

export function registerWorkerChannel(
  app: FastifyInstance,
  ctx: BaseContext,
): WorkerControlChannel {
  const { store } = ctx;
  const handlers = new Map<string, WorkerOperation>();
  let channel: WorkerControlChannel | undefined;

  const workerControl = (operation: string, handler: WorkerOperation) => {
    handlers.set(operation, handler);
  };

  workerControl('/api/worker/assignments', (req) => store.workerAssignments(ctx.worker(req).name));
  workerControl('/api/worker/diagnostics', (req) => {
    const token = String(req.headers.authorization ?? '').replace(/^Bearer /, '');
    return store.workerDiagnostics.record(ctx.worker(req).name, req.body, [...ctx.secrets, token]);
  });
  workerControl('/api/worker/scans/claim', (req) => store.claimCatalogScan(ctx.worker(req).name));
  workerControl('/api/worker/scans/heartbeat', (req) => {
    const who = ctx.worker(req), key = scanLeaseKeySchema.parse(req.body);
    return store.heartbeatCatalogScan(who.name, key.scanId, key.token);
  });
  workerControl('/api/worker/scans/pin', (req) => {
    const who = ctx.worker(req), input = scanLeaseKeySchema.extend({ commit: catalogCommitSchema }).strict().parse(req.body);
    return store.pinCatalogScanCommit(who.name, input.scanId, input.token, input.commit);
  });
  workerControl('/api/worker/scans/result', (req) => {
    const who = ctx.worker(req), input = scanLeaseKeySchema.extend({ catalog: catalogSchema, head: z.string().regex(/^[a-f0-9]{40}$/).optional() }).strict().parse(req.body);
    return store.finishCatalogScan(who.name, input.scanId, input.token, input.catalog, input.head);
  });
  workerControl('/api/worker/scans/failure', (req) => {
    const who = ctx.worker(req), input = scanLeaseKeySchema.extend({ error: z.string().max(4000) }).strict().parse(req.body);
    store.heartbeatCatalogScan(who.name, input.scanId, input.token);
    return store.updateCatalogScan(input.scanId, 'failed', input.error);
  });
  workerControl('/api/worker/claim', (req) => {
    const who = ctx.worker(req),
      { slotId, deviceId, supportsSecureFiles } = z
        .object({ slotId: idSchema, deviceId: z.string().min(1).max(300), supportsSecureFiles: z.boolean().optional() })
        .strict()
        .parse(req.body);
    return store.claim(who.name, slotId, deviceId, supportsSecureFiles);
  });
  workerControl('/api/worker/secure-files/read', (req) => {
    const key = ctx.lease(req);
    ctx.requireSecureFileTransport();
    const { fileId } = leaseKeySchema.extend({ fileId: z.string().uuid() }).strict().parse(req.body);
    const attempt = store.owned(key), request = store.getRequest(attempt.requestId);
    const file = request.secureFiles?.find(item => item.id === fileId);
    if (!file || !['assigned', 'preparing', 'running'].includes(request.state))
      throw new CloudError(403, 'Secure file outside active execution scope');
    return ctx.secureFiles.read(request.input.projectId, file.id, file.path);
  });
  workerControl('/api/worker/devices', (req) => {
    const who = ctx.worker(req);
    store.recordDeviceInventory(who.name, req.body);
    return { accepted: true };
  });
  workerControl('/api/worker/heartbeat', (req) => {
    const key = ctx.lease(req),
      body = z
        .object({
          stage: z.string().min(1).max(100),
          log: z.string().max(4000).optional(),
          timelineClock: workerTimelineClockSchema.optional(),
        })
        .passthrough()
        .parse(req.body);
    return store.heartbeat(
      key,
      body.stage,
      body.log ? ctx.redact(body.log) : undefined,
      body.timelineClock,
    );
  });
  workerControl('/api/worker/timeline', (req) => {
    ctx.lease(req);
    return store.workerTimelines.append(req.body);
  });
  workerControl('/api/worker/result', (req) => {
    const key = ctx.lease(req),
      body = z.object({ result: resultSchema }).passthrough().parse(req.body);
    return store.recordResult(key, body.result);
  });
  workerControl('/api/worker/finish', (req) => {
    const key = ctx.lease(req),
      { outcome, timeline } = z
        .object({ outcome: outcomeSchema, timeline: workerTimelineFinishSchema.optional() })
        .passthrough()
        .parse(req.body);
    const r = store.finish(key, outcome, timeline);
    return { id: r.id, state: r.state };
  });
  workerControl('/api/worker/recover', (req) => {
    const who = ctx.worker(req),
      body = z
        .object({ slotId: idSchema, evidence: z.string().min(1).max(1000) })
        .strict()
        .parse(req.body);
    if (channel!.slotRecoveryInProgress(who.name, body.slotId))
      throw new CloudError(409, 'Slot recovery was already requested in Cloud');
    store.expireLeases();
    store.recoverSlot(who.name, body.slotId, body.evidence);
    return { recovered: true };
  });

  channel = attachWorkerControl(app.server, {
    store,
    authenticate: request => ctx.worker({ headers: request.headers }).name,
    handle: (request, operation, body) => {
      const handler = handlers.get(operation);
      if (!handler) throw new CloudError(404, 'Unknown worker control operation');
      return handler({ headers: request.headers, body });
    },
  });
  app.addHook('preClose', async () => channel!.close());
  return channel;
}
