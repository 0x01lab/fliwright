import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { CloudError, webhookPushSchema } from '@fliwright/cloud-protocol';
import { digest } from '../../CloudStore.js';
import type { RouteContext } from '../context.js';
import { equals, param, query } from '../request.js';

export function registerServiceRoutes(app: FastifyInstance, ctx: RouteContext) {
  const { store } = ctx;

  app.get('/healthz', () => ({ status: 'ok' }));
  app.get('/api/me', (req) => ctx.team(req));

  const webhookRates = new Map<string, { start: number; count: number }>();
  app.post('/api/webhooks/gitlab/:projectId', { bodyLimit: 256 * 1024 }, (req, reply) => {
    const id = param(req, 'projectId'), project = store.project(id);
    const now = Date.now(), rate = webhookRates.get(id);
    if (rate && now - rate.start < 60000) {
      if (++rate.count > 60) throw new CloudError(429, 'Webhook rate limit exceeded');
    } else webhookRates.set(id, { start: now, count: 1 });
    const token = String(req.headers['x-gitlab-token'] ?? '');
    if (!project.webhookSecretDigest || project.webhookStatus !== 'active' || !equals(digest(token), project.webhookSecretDigest))
      throw new CloudError(401, 'Invalid webhook credential');
    store.activeProject(id);
    if (req.headers['x-gitlab-event'] !== 'Push Hook') throw new CloudError(400, 'Unsupported GitLab event');
    const deliveryId = z.string().min(1).max(300).parse(req.headers['x-gitlab-event-uuid']);
    const payload = webhookPushSchema.parse(req.body);
    const branch = payload.ref.slice('refs/heads/'.length);
    const repository = new URL(project.repository), hookRepository = payload.project.web_url ? new URL(payload.project.web_url) : undefined;
    if (!hookRepository || repository.host.toLowerCase() !== hookRepository.host.toLowerCase() || repository.pathname.replace(/\.git$/, '').replace(/\/$/, '') !== hookRepository.pathname.replace(/\.git$/, '').replace(/\/$/, '')) throw new CloudError(400, 'Webhook repository identity mismatch');
    const accepted = store.recordWebhook(id, deliveryId, { branch, commit: payload.after, policyRevision: project.autoRun.revision });
    if (!accepted) { reply.status(202); return { accepted: true, duplicate: true }; }
    if (payload.after === '0'.repeat(40) || payload.before === payload.after || payload.checkout_sha !== payload.after || !project.autoRun.enabled || project.autoRun.branch !== branch) {
      store.event(null, 'gitlab-push-ignored', { projectId: id, deliveryId, branch });
      reply.status(202);
      return { accepted: true, ignored: true };
    }
    const scan = store.createCatalogScan(id, payload.after, { branch, deliveryId, policyRevision: project.autoRun.revision });
    store.event(null, 'gitlab-push-accepted', { projectId: id, deliveryId, branch, commit: payload.after, scanId: scan.scanId });
    reply.status(202);
    return { accepted: true, scanId: scan.scanId };
  });

  app.get('/api/operations', (req) => {
    ctx.operator(req);
    return {
      storage: ctx.reports.capacity(),
      events: store.events(
        null,
        z.coerce
          .number()
          .int()
          .min(0)
          .parse(query(req).after ?? 0),
      ),
    };
  });
}
