import type { FastifyInstance, FastifyRequest } from 'fastify';
import { catalogCommitSchema, CloudError, idSchema } from '@fliwright/cloud-protocol';
import { z } from 'zod';
import { importGitLabPlan } from './GitLabPlanImport.js';
import type { TestPlanStore } from './TestPlanStore.js';
import { deprecated } from './http/routes/legacy.js';

const project = '/api/projects/:projectId';
const plans = `${project}/test-plans`;
const sets = `${project}/regression-sets`;
const cycles = `${plans}/:planId/cycles`;
const cycle = `${cycles}/:cycleId`;
const param = (request: FastifyRequest, key: string) => idSchema.parse((request.params as Record<string, unknown>)[key]);
const projectId = (request: FastifyRequest) => param(request, 'projectId');
const planId = (request: FastifyRequest) => param(request, 'planId');
const cycleId = (request: FastifyRequest) => param(request, 'cycleId');
const key = (request: FastifyRequest) => String(request.headers['idempotency-key'] ?? '');
const revision = z.coerce.number().int().positive();
const readRevision = (request: FastifyRequest) => z.object({ revision: revision.optional() }).parse(request.query).revision;

export function registerTestPlanRoutes(app: FastifyInstance, store: TestPlanStore, team: (request: FastifyRequest) => { kind: string; name: string; role: string }) {
  const browser = (request: FastifyRequest) => {
    const who = team(request);
    if (who.kind === 'ci') throw new CloudError(403, 'Team browser access required');
    return who;
  };
  app.post(`${plans}/import-gitlab`, request => { browser(request); return importGitLabPlan(request.body); });
  app.get(plans, request => {
    browser(request);
    const { health } = z.object({ health: z.enum(['0', '1']).optional() }).parse(request.query);
    return store.listPlans(projectId(request), health === '1');
  });
  app.get('/api/test-plans', request => {
    browser(request);
    const { projectId: scope, health } = z.object({ projectId: idSchema.optional(), health: z.enum(['0', '1']).optional() }).parse(request.query);
    return store.listPlans(scope, health === '1');
  });
  app.post(plans, (request, reply) => {
    const author = browser(request).name;
    return reply.code(201).send(store.savePlan(projectId(request), request.body, author));
  });
  app.get(`${plans}/:planId`, request => { browser(request); return store.plan(projectId(request), planId(request), readRevision(request)); });
  app.put(`${plans}/:planId`, request => store.savePlan(projectId(request), request.body, browser(request).name,
    { id: planId(request), revision: revision.parse(readRevision(request)) }));
  app.get(sets, request => { browser(request); return store.listRegressionSets(projectId(request)); });
  app.post(sets, (request, reply) => {
    browser(request);
    return reply.code(201).send(store.saveRegressionSet(projectId(request), request.body));
  });
  app.get(`${sets}/:setId`, request => { browser(request); return store.regressionSet(projectId(request), param(request, 'setId'), readRevision(request)); });
  app.put(`${sets}/:setId`, request => {
    browser(request);
    return store.saveRegressionSet(projectId(request), request.body, { id: param(request, 'setId'), revision: revision.parse(readRevision(request)) });
  });
  app.get(cycles, request => { browser(request); return store.cycles(projectId(request), planId(request), (request.query as { health?: string }).health === 'true'); });
  app.post(`${plans}/:planId/candidate-scans`, (request, reply) => {
    team(request);
    const { commit } = z.object({ commit: catalogCommitSchema }).strict().parse(request.body);
    return reply.code(202).send(store.scanRegressionCandidate(projectId(request), planId(request), commit));
  });
  app.post(cycles, (request, reply) => {
    const who = team(request);
    return reply.code(201).send(store.createCycle(projectId(request), planId(request), request.body, who.name, key(request), who.kind === 'ci'));
  });
  app.get(cycle, request => {
    const who = team(request);
    const summary = store.summary(projectId(request), planId(request), cycleId(request), who.kind === 'ci' ? who.name : undefined);
    const release = store.releases.preview(summary);
    return release && who.kind === 'browser' ? { ...summary, release: { ...release, canPublish: who.role === 'admin' } } : summary;
  });
  app.post(`${cycle}/execute`, (request, reply) => {
    const who = team(request);
    return reply.code(201).send(store.execute(projectId(request), planId(request), cycleId(request), request.body, who.name, key(request), who.kind === 'ci'));
  });
  app.post(`${cycle}/manual`, (request, reply) => reply.code(201).send(store.recordManual(projectId(request), planId(request), cycleId(request), request.body, browser(request).name, key(request))));
  app.get(`${cycle}/reports`, request => {
    browser(request);
    store.cycle(projectId(request), planId(request), cycleId(request));
    return store.cycleReports(cycleId(request));
  });
  app.post(`${cycle}/reports`, (request, reply) => {
    const who = team(request);
    const bound = store.releases.binding(projectId(request));
    if (bound && who.role !== 'admin') throw new CloudError(403, '请由管理员确认发版');
    const report = store.publish(projectId(request), planId(request), cycleId(request), request.body, who.name, key(request), who.kind === 'ci');
    if (bound) store.releases.tick();
    return reply.code(bound ? 202 : 201).send(report);
  });
  app.post('/api/plan-reports/:reportId/retry', (request, reply) => {
    if (browser(request).role !== 'admin') throw new CloudError(403, '请由管理员重试发布');
    const id = param(request, 'reportId');
    store.releases.retry(id);
    return reply.code(202).send(store.releases.status(id));
  });
  app.get('/api/plan-reports', (request, reply) => {
    browser(request);
    const { projectId: scope, targetId, offset, planId: filter, ...filters } = z.object({
      projectId: idSchema.optional(), targetId: idSchema.optional(), planId: idSchema.optional(),
      offset: z.coerce.number().int().min(0).default(0),
      conclusion: z.enum(['passed', 'failed', 'incomplete']).optional(),
      review: z.enum(['pending', 'accepted', 'deferred', 'rejected']).optional(),
      since: z.coerce.number().int().nonnegative().optional(), until: z.coerce.number().int().nonnegative().optional(),
    }).parse(request.query);
    if (targetId) deprecated(reply, '/api/plan-reports?projectId=');
    return store.listReports(scope ?? targetId, offset, filter, filters);
  });
  app.get('/api/plan-reports/:reportId', request => { browser(request); return store.report(param(request, 'reportId')); });
  app.post('/api/plan-reports/:reportId/reviews', (request, reply) => reply.code(201).send(
    store.recordReview(param(request, 'reportId'), request.body, browser(request).name, key(request))));
  /** Deprecated project-scoped detail; the report identity is globally unique. */
  app.get(`${project}/plan-reports/:reportId`, (request, reply) => {
    browser(request);
    deprecated(reply, `/api/plan-reports/${param(request, 'reportId')}`);
    return store.report(param(request, 'reportId'), projectId(request));
  });
}
