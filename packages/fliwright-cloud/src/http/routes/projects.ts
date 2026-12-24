import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  autoRunInputSchema,
  catalogScanInputSchema,
  CloudError,
  idSchema,
  projectSchema,
  secureFileMaxBytes,
  targetSchema,
} from '@fliwright/cloud-protocol';
import { digest } from '../../CloudStore.js';
import { projectRepositoryDetails, projectSetupDefaults } from '../../project-setup.js';
import type { RouteContext } from '../context.js';
import { safeProject } from '../dto.js';
import { param, query } from '../request.js';

export function registerProjectRoutes(app: FastifyInstance, ctx: RouteContext) {
  const { store, secureFiles } = ctx;

  app.get('/api/projects/:id/release-pages', req => {
    ctx.admin(req);
    const project = store.project(param(req, 'id'));
    const target = ctx.plans.releases.binding(project.id);
    if (!target) return { configured: false };
    return { pages: target.pages, repository: target.repository, configured: (process.env[target.tokenEnv]?.length ?? 0) >= 16 };
  });
  app.post('/api/projects/:id/release-pages/check', req => {
    ctx.admin(req);
    return ctx.plans.releases.check(store.project(param(req, 'id')).id);
  });
  app.get('/api/projects', (req) => {
    ctx.team(req);
    return store.projects().map(safeProject);
  });
  app.post('/api/projects', (req, reply) => {
    const who = ctx.admin(req);
    const input = targetSchema.omit({ id: true, name: true }).extend({
      name: z.string().trim().min(1).max(100).optional(),
      defaultBranch: z.string().trim().min(1).max(200).default('main'),
      repositoryCredentialRef: z.string().trim().min(1).max(200).nullable().default(null),
      suites: targetSchema.shape.suites.default(projectSetupDefaults.suites),
      suiteMode: targetSchema.shape.suiteMode.default(projectSetupDefaults.suiteMode),
      scenarios: targetSchema.shape.scenarios.default(projectSetupDefaults.scenarios),
    }).strict().parse(req.body);
    const details = projectRepositoryDetails(input.repository);
    if (!details) throw new CloudError(400, 'Enter a GitLab project URL or HTTPS/SSH clone address');
    ctx.validateRepository(details.repository);
    const project = projectSchema.parse({
      ...input, id: `project-${randomBytes(12).toString('hex')}`, repository: details.repository,
      name: input.name ?? details.name,
      autoRun: { enabled: false, branch: input.defaultBranch, revision: 1 },
    });
    const created = store.createProject(project);
    store.event(null, 'project-created', { projectId: created.id, actor: who.name });
    reply.status(201);
    return safeProject(created);
  });
  app.get('/api/projects/:id', (req) => {
    ctx.team(req);
    return safeProject(store.project(param(req, 'id')));
  });
  app.put('/api/projects/:id', (req) => {
    const who = ctx.admin(req), id = param(req, 'id'), input = projectSchema.parse(req.body);
    ctx.validateRepository(input.repository);
    const current = store.project(id);
    const credentialRef = Object.hasOwn(req.body as object, 'repositoryCredentialRef') ? input.repositoryCredentialRef : current.repositoryCredentialRef;
    const updated = store.updateProject(id, { ...input, repositoryCredentialRef: credentialRef, autoRun: current.autoRun, webhookSecretDigest: current.webhookSecretDigest, webhookStatus: current.webhookStatus });
    store.event(null, 'project-updated', { projectId: id, revision: updated.configRevision, actor: who.name });
    return safeProject(updated);
  });
  app.get('/api/projects/:id/deletion-impact', req => {
    ctx.admin(req);
    return store.projectDeletionImpact(param(req, 'id'));
  });
  app.put('/api/projects/:id/archive', req => {
    const who = ctx.admin(req);
    const { archived } = z.object({ archived: z.boolean() }).strict().parse(req.body);
    return safeProject(store.setProjectArchived(param(req, 'id'), archived, who.name));
  });
  app.delete('/api/projects/:id', (req) => {
    const who = ctx.admin(req), id = param(req, 'id');
    store.deleteProject(id);
    store.event(null, 'project-removed', { projectId: id, actor: who.name });
    return { id };
  });
  app.get('/api/projects/:id/workers', (req) => {
    ctx.team(req);
    return store.projectWorkers(param(req, 'id'));
  });
  app.get('/api/projects/:id/secure-files', (req) => {
    ctx.admin(req);
    return secureFiles.list(param(req, 'id'));
  });
  app.post('/api/projects/:id/secure-files', { bodyLimit: secureFileMaxBytes }, (req, reply) => {
    const who = ctx.admin(req);
    ctx.requireSecureFileTransport();
    if (!Buffer.isBuffer(req.body)) throw new CloudError(415, 'Secure file upload requires binary content');
    const file = secureFiles.upload(param(req, 'id'), query(req).path ?? '', req.body, who.name);
    return reply.code(201).send(file);
  });
  app.delete('/api/projects/:id/secure-files/:fileId', (req, reply) => {
    const who = ctx.admin(req);
    secureFiles.remove(param(req, 'id'), param(req, 'fileId'), who.name);
    return reply.code(204).send();
  });
  app.put('/api/projects/:id/workers', (req) => {
    const who = ctx.admin(req);
    const ids = z.array(idSchema);
    const input = z.object({ workerIds: ids, expectedWorkerIds: ids }).strict().parse(req.body);
    return store.setProjectWorkers(param(req, 'id'), input.workerIds, input.expectedWorkerIds, who.name);
  });
  app.get('/api/scan-activity', (req) => {
    ctx.team(req);
    const since = z.coerce.number().int().nonnegative().optional().parse(query(req).since);
    return store.scanActivity(ctx.channel.connectedCatalogWorkers(), since);
  });
  app.post('/api/projects/:id/scans', (req) => {
    const who = ctx.team(req), id = param(req, 'id');
    if (who.kind !== 'ci') ctx.operator(req);
    const { branch, commit } = catalogScanInputSchema.parse(req.body ?? {});
    if (who.kind === 'ci' && !commit) throw new CloudError(403, 'CI scans require a pinned commit');
    const scan = who.kind === 'ci' && commit ? store.prepareCiScan(id, commit) : store.createCatalogScan(id, commit, undefined, branch);
    store.event(null, 'catalog-scan-requested', { projectId: id, scanId: scan.scanId, actor: who.name });
    return scan;
  });
  app.get('/api/projects/:id/scans', (req) => {
    ctx.team(req);
    return store.catalogScanRecords(param(req, 'id'), ctx.channel.connectedCatalogWorkers());
  });
  app.get('/api/projects/:id/scans/:scanId', (req) => {
    ctx.team(req);
    return store.catalogScan(param(req, 'id'), param(req, 'scanId'));
  });
  app.get('/api/projects/:id/catalogs', (req) => {
    ctx.team(req);
    return store.catalogs(param(req, 'id'));
  });
  app.get('/api/test-cases', (req) => {
    ctx.team(req);
    return { items: store.testCaseDirectory() };
  });
  app.get('/api/projects/:id/catalogs/:catalogId', (req) => {
    ctx.team(req);
    return store.catalog(param(req, 'id'), param(req, 'catalogId'));
  });
  app.get('/api/projects/:id/catalogs/:catalogId/case-runs', (req) => {
    ctx.browser(req, 'Team access required');
    return store.latestCaseRuns(param(req, 'id'), param(req, 'catalogId'));
  });
  app.post('/api/projects/:id/webhook-secret', (req) => {
    const who = ctx.admin(req), id = param(req, 'id'), token = randomBytes(32).toString('hex');
    const project = store.setWebhookSecret(id, digest(token), 'active');
    store.event(null, 'project-webhook-configured', { projectId: id, actor: who.name });
    return { token, project: safeProject(project) };
  });
  app.delete('/api/projects/:id/webhook-secret', (req) => {
    const who = ctx.admin(req), id = param(req, 'id');
    const project = store.setWebhookSecret(id, null, 'disabled');
    store.event(null, 'project-webhook-disabled', { projectId: id, actor: who.name });
    return { webhookStatus: project.webhookStatus };
  });
  app.put('/api/projects/:id/auto-run', (req) => {
    const who = ctx.admin(req), id = param(req, 'id'), current = store.project(id);
    const autoRun = autoRunInputSchema.parse(req.body);
    if (autoRun.enabled) {
      if (!autoRun.planId) throw new CloudError(400, '请选择测试计划');
      ctx.plans.mergePlan(id, autoRun.planId, autoRun.branch);
    }
    const updated = store.updateProject(id, { ...current, autoRun: { ...autoRun, revision: current.autoRun.revision } });
    store.event(null, 'project-auto-run-updated', { projectId: id, revision: updated.autoRun.revision, actor: who.name });
    return updated.autoRun;
  });
  app.post('/api/projects/:id/scans/:scanId/cancel', (req) => {
    ctx.operator(req);
    return store.cancelCatalogScan(param(req, 'id'), param(req, 'scanId'));
  });
  app.get('/api/projects/:id/status', (req) => {
    ctx.team(req);
    return store.projectStatus(param(req, 'id'));
  });
  app.post('/api/projects/:id/ready', (req) => {
    const who = ctx.admin(req), id = param(req, 'id'), project = store.project(id);
    const catalog = store.catalogs(id).find(item => item.status === 'ready' && item.configRevision === project.configRevision);
    if (!catalog || (project.suiteMode === 'patterns' && !Object.keys(project.suites).length) || !catalog.suites.some(suite => suite.cases.length)) throw new CloudError(409, 'A successful catalog with suites and cases is required');
    store.approveProject(id, project.configRevision);
    store.event(null, 'project-ready', { projectId: id, revision: project.configRevision, actor: who.name });
    return { ready: true };
  });
}
