import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { catalogCommitSchema, CloudError, webhookMergeRequestSchema } from '@fliwright/cloud-protocol';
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
    reply.status(202);
    const ignored = { accepted: true, ignored: true };
    if (req.headers['x-gitlab-event'] === 'Push Hook') return ignored;
    if (req.headers['x-gitlab-event'] !== 'Merge Request Hook') throw new CloudError(400, 'Unsupported GitLab event');
    const { project: source, object_attributes: mr } = webhookMergeRequestSchema.parse(req.body);
    const repository = new URL(project.repository), target = new URL(source.web_url);
    const path = (url: URL) => url.pathname.replace(/\/$/, '').replace(/\.git$/, '');
    if (repository.host !== target.host || path(repository) !== path(target))
      throw new CloudError(400, 'Webhook repository identity mismatch');
    const { enabled, branch, planId, revision: policyRevision } = project.autoRun;
    if (!enabled || !planId || mr.action !== 'merge' || mr.state !== 'merged' || mr.target_branch !== branch) return ignored;
    const deliveryId = z.string().min(1).max(300).parse(req.headers['x-gitlab-event-uuid']);
    // Fast-forward merges may only carry the source tip. A squash must use its resulting commit.
    const commit = catalogCommitSchema.parse(mr.merge_commit_sha ?? mr.squash_commit_sha ?? (mr.squash ? undefined : mr.last_commit?.id));
    return store.transaction(() => {
      const event = { branch, iid: mr.iid, deliveryId, policyRevision, planId };
      const identity = digest(JSON.stringify([repository.host, path(repository), mr.iid]));
      if (!store.recordWebhook(id, `mr:${identity}`, { ...event, commit })) return { accepted: true, duplicate: true };
      const plan = ctx.plans.mergePlan(id, planId, branch);
      const scan = store.createCatalogScan(id, commit, { ...event, planRevision: plan.revision });
      store.event(null, 'gitlab-merge-accepted', { projectId: id, ...event, commit, scanId: scan.scanId });
      return { accepted: true, scanId: scan.scanId };
    });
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
