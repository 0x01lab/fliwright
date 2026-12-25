import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { CloudStore, digest } from '../src/CloudStore.js';
import { ReportStore } from '../src/ReportStore.js';
import { createCloudServer } from '../src/server.js';

const origin = 'https://cloud.test';
const commit = 'a'.repeat(40);
const dispose: Array<() => void | Promise<unknown>> = [];
afterEach(async () => { for (const close of dispose.splice(0).reverse()) await close(); });

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'cloud-webmcp-'));
  let now = Date.parse('2026-12-08T00:00:00Z');
  const store = new CloudStore(join(root, 'cloud.sqlite'), () => now);
  dispose.push(() => rmSync(root, { recursive: true, force: true }), () => store.close());
  store.configure(['app', 'other'].map(id => ({ id, name: id, repository: '/private', suites: { smoke: '*.test.ts' } })), [
    { id: 'mac', slots: [{ id: 'ios', deviceId: 'phone', targets: ['app'] }] },
  ]);
  store.recordDeviceInventory('mac', { scannedAt: new Date(store.now()).toISOString(), devices: [
    { id: 'phone', name: 'Phone', platform: 'ios', kind: 'physical', state: 'online' },
  ], diagnostics: [] });
  const file = 'order.test.ts';
  const titlePath = ['Order', 'Apply coupon'];
  const caseId = digest(JSON.stringify([file, titlePath, 0]));
  const { scanId: catalogId } = store.createCatalogScan('app', undefined, undefined, 'main');
  const lease = store.claimCatalogScan('mac')!;
  store.pinCatalogScanCommit('mac', catalogId, lease.token, commit);
  store.finishCatalogScan('mac', catalogId, lease.token, {
    catalogId, projectId: 'app', branch: 'main', commit, configRevision: 1, status: 'ready', createdAt: 1,
    scenarios: [], suites: [{ id: 'smoke', pattern: '*.test.ts', files: [file], cases: [{ caseId, file, titlePath }] }],
    scannerVersion: 'test', fliwrightVersion: 'test',
  });
  const server = createCloudServer({ store, dataRoot: join(root, 'reports'), publicUrl: origin, proxySecret: 'test-proxy', publicationSecret: 'test-publication', users: { qa: 'member', second: 'member', admin: 'admin' }, ciTokens: [{ name: 'ci', hash: digest('test-ci') }], workerTokens: [], minFreeBytes: 0 });
  dispose.push(() => server.close());
  const headers = (user: string) => ({ origin, 'x-cloud-proxy-secret': 'test-proxy', 'x-cloud-user': user });
  const tool = (name: string, payload: object, user = 'qa') => server.inject({ method: 'POST', url: `/api/webmcp/tools/${name}`, payload, headers: headers(user) });
  const confirm = (draftId: string, method: 'GET' | 'POST', user = 'qa') => server.inject({ method, url: `/api/webmcp/drafts/${draftId}`, headers: headers(user) });
  const run = { projectId: 'app', catalogId, commit, selection: { mode: 'case', suite: 'smoke', caseId } };
  const reports = new ReportStore(store, join(root, 'reports'), { minFreeBytes: 0, publicationSecret: 'test-publication' });
  return { store, reports, server, headers, tool, confirm, run, caseId, catalogId, advance: (ms: number) => { now += ms; } };
}

it('finds projects and pinned cases through browser-only, validated tool inputs', async () => {
  const { server, tool, caseId, catalogId } = setup();
  const projects = await tool('cloud_find_projects', { query: 'app' });
  expect(projects.statusCode, projects.body).toBe(200);
  expect(projects.json().items).toEqual([expect.objectContaining({ projectId: 'app', name: 'app' })]);
  expect(projects.body).not.toContain('/private');
  const cases = await tool('cloud_find_test_cases', { projectId: 'app', ref: { branch: 'main' }, query: 'coupon' });
  expect(cases.statusCode, cases.body).toBe(200);
  expect(cases.json()).toMatchObject({ catalogId, commit, items: [{ suite: 'smoke', caseId }] });
  expect((await tool('cloud_find_test_cases', { projectId: 'app', ref: { branch: 'main', commit } })).statusCode).toBe(400);
  const ci = await server.inject({ method: 'POST', url: '/api/webmcp/tools/cloud_find_projects', payload: {}, headers: { authorization: 'Bearer test-ci', origin } });
  expect(ci.statusCode).toBe(403);
});

it('filters by verdict and exposes bounded run data within the named project', async () => {
  const { store, tool, run } = setup();
  const input = { projectId: run.projectId, catalogId: run.catalogId, commit, ...run.selection };
  const failed = store.submitProject(input, 'qa', 'failed');
  const lease = store.claim('mac', 'ios', 'phone')!;
  store.finish(lease, { verdict: 'failed', cleanup: 'clean', publication: 'unavailable', error: 'Expected coupon to apply' });
  store.submitProject(input, 'qa', 'pending');
  const listed = await tool('cloud_list_test_runs', { projectId: 'app', verdict: 'failed', query: 'coupon', limit: 1 });
  expect(listed.statusCode, listed.body).toBe(200);
  expect(listed.json().items).toEqual([expect.objectContaining({ requestId: failed.id, state: 'completed', verdict: 'failed' })]);
  const detail = (await tool('cloud_get_test_run', { projectId: 'app', requestId: failed.id })).json();
  expect(detail.attempts).toEqual([expect.objectContaining({ executionAttemptId: lease.attemptId })]);
  expect(detail.attempts[0]).not.toHaveProperty('generation');
  expect(detail.attempts[0]).not.toHaveProperty('workerId');
  expect((await tool('cloud_get_test_run', { projectId: 'other', requestId: failed.id })).statusCode).toBe(404);
  expect((await tool('cloud_get_failure_evidence', { projectId: 'app', requestId: failed.id })).json()).toMatchObject({ state: 'completed', verdict: 'failed', evidenceStatus: 'unavailable' });
});

it('prepares actor-scoped confirmation and submits exactly once after project approval', async () => {
  const { store, server, headers, tool, confirm, run } = setup();
  expect((await tool('cloud_prepare_test_run', run)).statusCode).toBe(409);
  const approval = await server.inject({ method: 'POST', url: '/api/projects/app/ready', headers: headers('admin') });
  expect(approval.statusCode).toBe(200);
  const prepared = await tool('cloud_prepare_test_run', run);
  expect(prepared.statusCode, prepared.body).toBe(200);
  const { draftId, confirmationUrl } = prepared.json();
  expect(confirmationUrl).toBe(`/webmcp/confirm/${draftId}`);
  expect(store.queue()).toHaveLength(0);
  expect((await confirm(draftId, 'POST', 'second')).statusCode).toBe(404);
  expect((await server.inject({ method: 'POST', url: `/api/webmcp/drafts/${draftId}`,
    headers: { ...headers('qa'), origin: 'https://example.test' } })).statusCode).toBe(403);
  expect((await confirm(draftId, 'GET')).json()).toMatchObject({ kind: 'test-run', commit, projectId: 'app' });
  expect(store.queue()).toHaveLength(0);
  const first = await confirm(draftId, 'POST');
  expect(first.statusCode, first.body).toBe(200);
  expect((await confirm(draftId, 'POST')).json()).toEqual(first.json());
  expect(store.queue().map(item => item.id)).toEqual([first.json().requestId]);
});

it('expires confirmations and revalidates readiness after a project configuration changes', async () => {
  const { store, server, headers, tool, confirm, run, advance } = setup();
  await server.inject({ method: 'POST', url: '/api/projects/app/ready', headers: headers('admin') });
  const draft = (await tool('cloud_prepare_test_run', run)).json();
  advance(600_001);
  expect((await confirm(draft.draftId, 'POST')).statusCode).toBe(410);
  const next = (await tool('cloud_prepare_test_run', run)).json();
  const current = store.project('app');
  store.updateProject('app', { ...current, entry: 'lib/updated.dart' });
  expect((await confirm(next.draftId, 'POST')).json()).toMatchObject({ code: 'PROJECT_NOT_READY' });
  expect(store.queue()).toHaveLength(0);
});

it('returns redacted failure steps and a replay link for the exact test attempt', async () => {
  const { store, reports, tool, run } = setup();
  const request = store.submitProject({ projectId: 'app', catalogId: run.catalogId, commit, ...run.selection }, 'qa', 'report');
  const attempt = store.claim('mac', 'ios', 'phone')!;
  const dir = 'tests/coupon/last';
  const resultPath = `${dir}/result.json`;
  const retry = 'tests/coupon/retry/result.json';
  const files = {
    'run.json': { schemaVersion: 1, runId: 'run', status: 'failed', evidenceStatus: 'complete', tests: [{ testId: 'coupon', attempts: [{ attemptId: 'last', resultPath }, { attemptId: 'retry', resultPath: retry }] }] },
    [resultPath]: { runId: 'run', testId: 'coupon', attemptId: 'last', testName: 'Apply coupon', testOutcome: 'passed', attemptOutcome: 'failed' },
    [retry]: { runId: 'run', testId: 'coupon', attemptId: 'retry', testName: 'Apply coupon', testOutcome: 'passed', attemptOutcome: 'passed' },
    [`${dir}/timeline.json`]: { runId: 'run', nodes: [{ kind: 'assertion', title: 'Check discount', status: 'failed', error: { message: 'Expected a discount. Bearer known-secret', stack: 'private stack' } }] },
  };
  const bytes = Object.entries(files).map(([path, data]) => ({ path, data: Buffer.from(JSON.stringify(data)) }));
  const publication = reports.create(attempt, { runId: 'run', files: bytes.map(({ path, data }) => ({ path, size: data.length, sha256: digest(data) })) });
  for (const { path, data } of bytes) reports.put(publication.id, publication.token, path, data);
  reports.commit(publication.id, publication.token);
  store.finish(attempt, { verdict: 'failed', cleanup: 'clean', publication: 'published' });
  const scope = { projectId: 'app', requestId: request.id, executionAttemptId: attempt.attemptId };
  const evidence = await tool('cloud_get_failure_evidence', { ...scope, testId: 'coupon', testAttemptId: 'last' });
  expect((await tool('cloud_get_failure_evidence', { ...scope, testId: 'coupon', testAttemptId: 'retry' })).json()).toMatchObject({ selectedTest: { attemptOutcome: 'passed' }, failures: [] });
  expect((await tool('cloud_get_failure_evidence', { ...scope, testId: 'coupon', testAttemptId: 'missing' })).statusCode).toBe(404);
  expect((await tool('cloud_get_failure_evidence', { ...scope, testId: 'coupon' })).statusCode).toBe(400);
  expect((await tool('cloud_get_failure_evidence', scope)).json()).toMatchObject({ failures: [] });
  expect(evidence.statusCode, evidence.body).toBe(200);
  expect(evidence.json()).toMatchObject({ evidenceStatus: 'available', failureKind: 'test_failure', failures: [{
    testId: 'coupon', testAttemptId: 'last', replayUrl: `/reports/${publication.id}?testId=coupon&attemptId=last`,
    steps: [{ title: 'Check discount', message: 'Expected a discount. Bearer [redacted]' }],
  }] });
  expect(evidence.body).not.toContain('private stack');
  expect(evidence.body).not.toContain('known-secret');
});

it.each([undefined, 'main'])('separates snapshots from progress and queues confirmed cycle checks (branch %s)', async branch => {
  const { store, server, headers, tool, confirm, caseId, catalogId } = setup();
  const post = async (path: string, payload: object) => {
    const response = await server.inject({ method: 'POST', url: path, payload, headers: { ...headers('qa'), 'idempotency-key': path } });
    expect(response.statusCode, response.body).toBe(201);
    return response.json();
  };
  const plans = '/api/projects/app/test-plans';
  const plan = await post(plans, { name: 'Release checks', kind: 'release', branch,
    configurations: [{ id: 'ios', name: 'iOS', platform: 'ios', environment: 'staging' }],
    cases: branch ? [{ caseKey: 'manual', title: 'Check copy', method: 'manual' }]
      : [{ caseKey: 'coupon', title: 'Apply coupon', binding: { caseId } }, { caseKey: 'second', title: 'Recheck coupon', binding: { caseId } }],
  });
  const cycle = await post(`${plans}/${plan.id}/cycles`, { name: 'RC1', revision: 1, candidates: [{ configurationId: 'ios', catalogId, build: '1.0.0' }] });
  const report = await post(`${plans}/${plan.id}/cycles/${cycle.id}/reports`, {});
  const listed = (await tool('cloud_list_test_plans', { projectId: 'app' })).json();
  expect(listed.items[0]).toMatchObject({ planId: plan.id, recentCycles: [{ cycleId: cycle.id }], recentReports: [{ reportId: report.id }] });
  const scope = { projectId: 'app', planId: plan.id, cycleId: cycle.id };
  const checkId = cycle.resolution.find((check: { selection?: { caseId: string } }) => check.selection?.caseId === caseId).id;
  expect((await tool('cloud_prepare_cycle_run', scope)).statusCode).toBe(400);
  const prepared = await tool('cloud_prepare_cycle_run', { ...scope, checkIds: [checkId] });
  expect(prepared.statusCode, prepared.body).toBe(200);
  expect(store.queue()).toHaveLength(0);
  const { draftId } = prepared.json();
  expect((await confirm(draftId, 'GET')).json().checks).toHaveLength(1);
  const queued = await confirm(draftId, 'POST');
  expect(queued.statusCode, queued.body).toBe(200);
  expect(queued.json().requests).toEqual([expect.objectContaining({ checkId })]);
  expect(store.queue()).toHaveLength(1);
  const live = (await tool('cloud_get_cycle_progress', { ...scope, status: 'running' })).json();
  expect(live).toMatchObject({ counts: { total: 2, pending: 1, running: 1 }, items: [{ checkId, status: 'running', requestState: 'queued', requestId: queued.json().requests[0].requestId }] });
  expect((await tool('cloud_get_plan_report', { projectId: 'app', reportId: report.id })).json()).toMatchObject({ counts: { total: 2, pending: 2, running: 0 } });
});
