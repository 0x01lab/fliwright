import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CloudStore, digest } from '../src/CloudStore.js';
import { createCloudServer } from '../src/server.js';

const clean: Array<() => void | Promise<unknown>> = [];
afterEach(async () => { for (const dispose of clean.splice(0).reverse()) await dispose(); });

const commit = 'a'.repeat(40);
const catalogCase = { file: 'order.test.ts', titlePath: ['order', 'coupon'], duplicateIndex: 0 };
const caseId = digest(JSON.stringify([catalogCase.file, catalogCase.titlePath, 0]));

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'cloud-test-plans-'));
  const store = new CloudStore(join(root, 'db'));
  clean.push(() => rmSync(root, { recursive: true, force: true }), () => store.close());
  store.configure([{ id: 'app', name: 'App', repository: '/private', suites: { order: '*.test.ts' } }], [
    { id: 'mac', slots: [{ id: 'ios', deviceId: 'phone', targets: ['app'] }, { id: 'ios-alt', deviceId: 'phone-alt', targets: ['app'] }, { id: 'android', deviceId: 'android', targets: ['app'] }] },
  ]);
  store.recordDeviceInventory('mac', { scannedAt: new Date().toISOString(), devices: [
    { id: 'phone', name: 'Phone', platform: 'ios', kind: 'physical', state: 'online' },
    { id: 'phone-alt', name: 'Alternate phone', platform: 'ios', kind: 'physical', state: 'online' },
    { id: 'android', name: 'Android', platform: 'android', kind: 'physical', state: 'online' },
  ], diagnostics: [] });
  const scan = store.createCatalogScan('app', commit);
  const lease = store.claimCatalogScan('mac')!;
  store.finishCatalogScan('mac', scan.scanId, lease.token, {
    catalogId: scan.scanId, projectId: 'app', commit, configRevision: 1, status: 'ready', createdAt: 1,
    scenarios: [], suites: [{ id: 'order', pattern: '*.test.ts', files: [catalogCase.file], cases: [{ caseId, ...catalogCase }] }],
    scannerVersion: 'test', fliwrightVersion: 'test',
  });
  const server = createCloudServer({ store, dataRoot: join(root, 'reports'), publicUrl: 'https://cloud.test', proxySecret: 'proxy', publicationSecret: 'publication', users: { qa: 'member', ops: 'operator' }, ciTokens: [{ name: 'nightly', hash: digest('nightly') }, { name: 'other', hash: digest('other') }], workerTokens: [], minFreeBytes: 0 });
  clean.push(() => server.close());
  async function call(method: 'GET' | 'POST' | 'PUT', path: string, payload?: object, key?: string) {
    const response = await server.inject({ method, url: `/api/projects/app/${path}`, payload, headers: {
      origin: 'https://cloud.test', 'x-cloud-proxy-secret': 'proxy', 'x-cloud-user': 'qa', ...(key ? { 'idempotency-key': key } : {}),
    } });
    expect(response.statusCode, response.body).toBeLessThan(300);
    return response.json();
  }
  const headers = {
    origin: 'https://cloud.test',
    'x-cloud-proxy-secret': 'proxy',
    'x-cloud-user': 'qa',
  };
  return { store, server, call, headers, catalogId: scan.scanId };
}

it('counts a shared regression case once and reports planned manual work with no execution', async () => {
  const { call, server, headers, catalogId, store } = setup();
  const automated = { caseKey: 'coupon', title: 'Apply coupon', module: 'Order', binding: { caseId }, configurations: ['ios'] };
  const set = await call('POST', 'regression-sets', { name: 'Order regression', cases: [automated] });
  const plan = await call('POST', 'test-plans', {
    name: 'Sprint 24', kind: 'sprint', configurations: [{ id: 'ios', name: 'iOS', platform: 'ios', environment: 'staging' }],
    sources: [{ id: 'story', kind: 'requirement', title: 'Coupon story', criteria: [{ id: 'discount', text: 'Apply discount' }] }],
    cases: [{ ...automated, criteria: [{ sourceId: 'story', criterionId: 'discount' }] }, { caseKey: 'manual', title: 'Check accessibility', configurations: ['ios'], method: 'manual' }],
    regressionSets: [{ id: set.id, revision: 1 }],
  });
  const base = `test-plans/${plan.id}/cycles`;
  const cycle = await call('POST', base, { revision: 1, name: 'RC1', candidates: [{ configurationId: 'ios', catalogId, build: 'RC1' }] }, 'rc1');
  const path = `${base}/${cycle.id}`;
  const first = await call('GET', path);
  expect(first.counts).toMatchObject({ total: 2, pending: 2 });
  expect(first.items[0].check.sources).toHaveLength(2);
  const itemId = first.items[0].check.id;
  const submit = await call('POST', `${path}/execute`, { checkIds: [itemId] }, 'submit');
  expect(await call('POST', `${path}/execute`, { checkIds: [itemId] }, 'submit')).toEqual(submit);
  expect(store.claim('mac', 'android', 'android')).toBeNull();
  const attempt = store.claim('mac', 'ios', 'phone')!;
  expect(attempt.request.selection).toMatchObject({ mode: 'case', caseId });
  store.finish(attempt, { verdict: 'passed', cleanup: 'clean', publication: 'unavailable' });
  expect((await call('GET', path)).counts).toMatchObject({ passed: 1, pending: 1 });
  await call('POST', `${path}/manual`, { checkId: first.items[1].check.id, status: 'passed', build: 'RC1', note: 'VoiceOver verified' }, 'manual');
  const frozen = await call('POST', `${path}/reports`, {}, 'report');
  expect(await call('POST', `${path}/reports`, {}, 'report')).toEqual(frozen);
  expect(frozen).toMatchObject({ summary: { conclusion: 'passed', counts: { total: 2, passed: 2 } } });
  await call('POST', `${path}/execute`, { checkIds: [itemId] }, 'rerun');
  expect((await call('GET', path)).counts).toMatchObject({ running: 1, passed: 1 });
  expect((await call('GET', path)).items[0].result.requestState).toBe('queued');
  const frozenReport = await call('GET', `plan-reports/${frozen.id}`);
  expect(frozenReport).toMatchObject({ summary: { counts: { passed: 2 } } });
  expect((await server.inject({ url: `/api/plan-reports/${frozen.id}`, headers })).json()).toEqual(frozenReport);
  const deprecated = await server.inject({ url: `/api/projects/app/plan-reports/${frozen.id}`, headers });
  expect(deprecated.headers).toMatchObject({
    deprecation: 'true',
    sunset: '2027-06-30',
    link: `</api/plan-reports/${frozen.id}>; rel="successor-version", </docs/superpowers/specs/2026-12-09-cloud-admin-resource-contract.md>; rel="deprecation"`,
  });
  expect(await call('GET', `${path}/reports`)).toMatchObject([{ id: frozen.id }]);
  const cycleHealth = await call('GET', `${base}?health=true`);
  expect(cycleHealth[0]).toMatchObject({ id: cycle.id, counts: { running: 1 }, reports: [{ id: frozen.id }] });
  const filter = `/api/plan-reports?projectId=app&planId=${plan.id}&conclusion=passed`;
  expect((await server.inject({ url: `${filter}&review=pending`, headers })).json().items).toMatchObject([{ id: frozen.id, review: 'pending' }]);
  expect((await server.inject({ url: `${filter}&review=rejected`, headers })).json().items).toEqual([]);
  const listed = await server.inject({ url: '/api/plan-reports?projectId=app', headers });
  expect(listed.json().items.map((item: { id: string }) => item.id)).toContain(frozen.id);
  expect(listed.json().items[0]).toMatchObject({ projectId: 'app', projectName: 'App' });
  expect(listed.headers.deprecation).toBeUndefined();
  const globalPlans = await server.inject({ url: '/api/test-plans', headers });
  expect(globalPlans.json()).toMatchObject([{ id: plan.id, projectId: 'app', projectName: 'App', name: 'Sprint 24' }]);
  const cases = await server.inject({ url: '/api/test-cases', headers });
  expect(cases.json().items).toMatchObject([{ projectId: 'app', projectName: 'App', catalogId,
    suite: 'order', caseId, file: 'order.test.ts', titlePath: ['order', 'coupon'] }]);
  const legacyFilter = await server.inject({ url: '/api/plan-reports?targetId=app', headers });
  expect(legacyFilter.json()).toEqual(listed.json());
  expect(legacyFilter.headers.deprecation).toBe('true');
  const next = await call('POST', base, { revision: 1, name: 'RC2', candidates: [{ configurationId: 'ios', catalogId, build: 'RC2' }] }, 'rc2');
  expect((await call('GET', `${base}/${next.id}`)).counts).toMatchObject({ pending: 2 });
  const health = await server.inject({ url: '/api/projects/app/test-plans?health=1', headers });
  expect(health.json()).toMatchObject([{
    id: plan.id, checkCount: 2,
    latestCycle: { id: next.id, conclusion: 'incomplete', passed: 0, total: 2 },
    recentCycles: [{ id: cycle.id, conclusion: 'incomplete' }, { id: next.id, conclusion: 'incomplete' }],
  }]);
  expect(globalPlans.json()[0].latestCycle).toBeUndefined();
});

it('reserves the slot for one plan submission and keeps individual check results', async () => {
  const { call, catalogId, store } = setup();
  const plan = await call('POST', 'test-plans', {
    name: 'Grouped checks', kind: 'sprint',
    configurations: [{ id: 'ios', name: 'iOS', platform: 'ios', environment: 'staging' }],
    cases: ['first', 'second'].map(caseKey => ({ caseKey, title: caseKey, binding: { caseId } })),
  });
  const base = `test-plans/${plan.id}/cycles`;
  const cycle = await call('POST', base, {
    revision: 1, name: 'RC1', candidates: [{ configurationId: 'ios', catalogId, build: 'RC1' }],
  }, 'create');
  const execute = `${base}/${cycle.id}/execute`;
  const group = await call('POST', execute, {}, 'group');
  const first = store.claim('mac', 'ios', 'phone')!;
  expect(first.request.id).toBe(group.requests[0].requestId);
  expect(first.request.planExecution?.groupId).toEqual(expect.any(String));
  const clean = { verdict: 'failed', cleanup: 'clean', publication: 'unavailable' } as const;
  const anotherCycle = await call('POST', base, { revision: 1, name: 'RC2',
    candidates: [{ configurationId: 'ios', catalogId, build: 'RC2' }] }, 'create-next');
  const rerun = await call('POST', `${base}/${anotherCycle.id}/execute`, { checkIds: [cycle.resolution[0].id] }, 'rerun');
  store.finish(first, clean);
  expect(store.claim('mac', 'ios-alt', 'phone-alt')).toBeNull();
  const second = store.claim('mac', 'ios', 'phone')!;
  expect(second.request.id).toBe(group.requests[1].requestId);
  expect(second.request.planExecution?.groupId).toBe(first.request.planExecution?.groupId);
  store.finish(second, { ...clean, verdict: 'passed' });
  expect(await call('GET', `${base}/${cycle.id}`)).toMatchObject({ counts: { failed: 1, passed: 1 } });
  const later = store.claim('mac', 'ios-alt', 'phone-alt')!;
  expect(later.request.id).toBe(rerun.requests[0].requestId);
  expect(later.request.planExecution?.groupId).not.toBe(first.request.planExecution?.groupId);
});

it('keeps plan conclusions and worker quarantine after clearing a finished run', async () => {
  const { call, catalogId, store, server } = setup();
  const plan = await call('POST', 'test-plans', {
    name: 'Board cleanup', kind: 'sprint',
    configurations: [{ id: 'ios', name: 'iOS', platform: 'ios', environment: 'staging' }],
    cases: [{ caseKey: 'coupon', title: 'Apply coupon', binding: { caseId } }],
  });
  const base = `test-plans/${plan.id}/cycles`;
  const cycle = await call('POST', base, {
    revision: 1, name: 'RC1', candidates: [{ configurationId: 'ios', catalogId, build: 'RC1' }],
  }, 'create');
  const path = `${base}/${cycle.id}`;
  await call('POST', `${path}/execute`, {}, 'first');
  const first = store.claim('mac', 'ios', 'phone')!;
  store.finish(first, { verdict: 'failed', cleanup: 'failed', publication: 'unavailable' });
  const frozen = await call('POST', `${path}/reports`, {}, 'report');
  await call('POST', `${path}/execute`, {}, 'second');
  const clear = await server.inject({ method: 'DELETE', url: '/api/board/columns/failed?projectId=app', headers: {
    origin: 'https://cloud.test', 'x-cloud-proxy-secret': 'proxy', 'x-cloud-user': 'ops',
  } });
  expect(clear.statusCode, clear.body).toBe(200);
  expect(clear.json()).toEqual({ deleted: 1 });
  const live = await call('GET', path);
  expect(live.items[0].history[0]).toMatchObject({ status: 'failed' });
  expect(live.items[0].history[0]).not.toHaveProperty('requestId');
  const published = await call('GET', `plan-reports/${frozen.id}`);
  expect(published.summary.conclusion).toBe('failed');
  expect(published.summary.items[0].result).not.toHaveProperty('executionAttemptId');
  expect(published.summary.items[0].result).not.toHaveProperty('requestId');
  expect(store.slot('mac', 'ios')).toMatchObject({ state: 'quarantined', attemptId: null });
  expect(store.claim('mac', 'ios-alt', 'phone-alt')).toBeNull();
  store.recoverSlot('mac', 'ios', 'Verified clean checkout');
  expect(store.claim('mac', 'ios-alt', 'phone-alt')).not.toBeNull();
});

it('keeps uncovered criteria and old results visible across plan edits and out-of-order completions', async () => {
  const { call, store, catalogId, server } = setup();
  const definition = {
    name: 'Sprint 25', kind: 'sprint', configurations: [{ id: 'ios', name: 'iOS', platform: 'ios', environment: 'staging' }],
    sources: [{ id: 'story', title: 'Checkout', kind: 'requirement', criteria: [{ id: 'missing', text: 'Check refund' }] }],
    cases: [{ caseKey: 'coupon', title: 'Apply coupon', binding: { caseId } }],
  };
  const plan = await call('POST', 'test-plans', definition);
  const base = `test-plans/${plan.id}/cycles`;
  const candidates = [{ configurationId: 'ios', catalogId, build: 'RC1' }];
  const cycle = await call('POST', base, { revision: 1, name: 'RC1', candidates }, 'start');
  const path = `${base}/${cycle.id}`;
  const first = await call('GET', path);
  expect(first.coverage).toMatchObject([{ status: 'uncovered', required: true }]);
  const { check } = first.items[0];
  const earlier = await call('POST', `${path}/execute`, { checkIds: [check.id] }, 'earlier');
  const late = store.claim('mac', 'ios', 'phone')!;
  const newer = await call('POST', `${path}/execute`, { checkIds: [check.id] }, 'newer');
  store.finish(late, { verdict: 'failed', cleanup: 'clean', publication: 'unavailable' });
  expect(await call('GET', path)).toMatchObject({ items: [{ result: { status: 'running', requestId: newer.requests[0].requestId }, history: [
    { status: 'failed', requestId: earlier.requests[0].requestId }, { status: 'running' },
  ] }] });
  const next = store.claim('mac', 'ios', 'phone')!;
  store.finish(next, { verdict: 'passed', cleanup: 'clean', publication: 'unavailable' });
  expect((await call('GET', path)).conclusion).toBe('incomplete');
  const snapshot = await call('POST', `${path}/reports`, { note: 'Pending refund' }, 'snapshot');
  const response = await server.inject({ method: 'POST', url: `/api/plan-reports/${snapshot.id}/reviews`, payload: { decision: 'deferred', note: 'Await refund check' }, headers: {
    origin: 'https://cloud.test', 'x-cloud-proxy-secret': 'proxy', 'x-cloud-user': 'qa', 'idempotency-key': 'review',
  } });
  expect(response.statusCode).toBe(201);
  expect(await call('GET', `plan-reports/${snapshot.id}`)).toMatchObject({ summary: { conclusion: 'incomplete' }, reviews: [{ decision: 'deferred' }] });
  await call('PUT', `test-plans/${plan.id}?revision=1`, { ...definition, sources: [], cases: [...definition.cases,
    { caseKey: 'refund', title: 'Refund', method: 'manual' },
  ] });
  const expanded = await call('POST', base, { revision: 2, name: 'Expanded scope', candidates, carryFrom: cycle.id }, 'expanded');
  expect(await call('GET', `${base}/${expanded.id}`)).toMatchObject({ counts: { total: 2, pending: 1, passed: 1 }, items: [
    { result: { kind: 'carried', carriedFrom: cycle.id } }, { result: { status: 'pending' } },
  ] });
  expect(await call('GET', path)).toMatchObject({ counts: { total: 1 }, coverage: [{ status: 'uncovered' }] });
});

it('lets CI trigger and publish its own continuous regression cycle using the same report model', async () => {
  const { call, store, catalogId, server } = setup();
  const plan = await call('POST', 'test-plans', {
    name: 'Nightly', kind: 'regression', configurations: [{ id: 'ios', name: 'iOS', platform: 'ios', environment: 'staging' }],
    cases: [{ caseKey: 'coupon', title: 'Coupon', binding: { caseId } }],
  });
  const cycles = `/api/projects/app/test-plans/${plan.id}/cycles`;
  const ci = (method: 'GET' | 'POST', url: string, payload?: object, token = 'nightly') => server.inject({ method, url, payload,
    headers: { authorization: `Bearer ${token}`, 'idempotency-key': 'nightly-rc1' },
  });
  const scan = await ci('POST', `/api/projects/app/test-plans/${plan.id}/candidate-scans`, { commit });
  expect(scan.json()).toMatchObject({ scanId: catalogId, status: 'ready' });
  const created = await ci('POST', cycles, { name: 'Nightly RC1', revision: 1, execute: true, candidates: [{ configurationId: 'ios', catalogId, build: 'nightly-1' }] });
  expect(created.statusCode, created.body).toBe(201);
  const path = `${cycles}/${created.json().id}`;
  expect((await ci('GET', path, undefined, 'other')).statusCode).toBe(403);
  expect((await ci('POST', `${path}/reports`, {})).statusCode).toBe(409);
  const attempt = store.claim('mac', 'ios', 'phone')!;
  store.finish(attempt, { verdict: 'unknown', infrastructure: 'permanent', cleanup: 'clean', publication: 'unavailable', error: 'Device preparation failed' });
  const published = await ci('POST', `${path}/reports`, {});
  expect(published.statusCode, published.body).toBe(201);
  expect(published.json()).toMatchObject({ summary: { conclusion: 'incomplete', counts: { blocked: 1 }, items: [{ result: { status: 'blocked', note: 'Device preparation failed' } }] } });
});

it('imports GitLab acceptance criteria and binds portable file/title cases against the candidate catalog', async () => {
  const { call, catalogId } = setup();
  const imported = await call('POST', 'test-plans/import-gitlab', { schemaVersion: 2, items: [{
    source: {
      id: 'gid://gitlab/WorkItem/120', title: 'Coupon acceptance', type: 'Task', url: 'https://git.example.test/team/app/-/work_items/120',
      updatedAt: '2026-11-30T00:00:00Z', description: 'Verify the coupon total', comments: [],
    },
    acceptanceCriteria: [{ id: 'AC1', text: 'Verify the coupon total', source: { kind: 'description', quote: 'coupon total' } }],
    openQuestions: [],
    cases: [{ id: '120-1', title: 'Coupon total', preconditions: [], expectedResult: 'Total shows discount', acceptanceCriteria: ['AC1'],
      steps: [{ action: 'Apply coupon', expectedResult: 'Total shows discount' }], automation: { status: 'complete' },
      binding: { file: catalogCase.file, name: catalogCase.titlePath.join(' ') },
    }],
  }] });
  expect(imported.sources).toMatchObject([{ revision: '2026-11-30T00:00:00Z', criteria: [{ quote: 'coupon total' }] }]);
  const plan = await call('POST', 'test-plans', {
    ...imported, name: 'Coupon sprint', kind: 'sprint', configurations: [{ id: 'ios', name: 'iOS', platform: 'ios', environment: 'staging' }],
  });
  const path = `test-plans/${plan.id}/cycles`;
  const cycle = await call('POST', path, { name: 'RC1', revision: 1, candidates: [{ configurationId: 'ios', catalogId, build: '1' }] }, 'create');
  expect(cycle.resolution).toMatchObject([{ selection: { caseId, suite: 'order' } }]);
  expect(await call('GET', `${path}/${cycle.id}`)).toMatchObject({ coverage: [{ status: 'pending', required: true }], conclusion: 'incomplete' });
});

it('creates a manual candidate without scanning that commit while keeping automation pinned to a catalog', async () => {
  const { call, server, catalogId } = setup();
  const plan = await call('POST', 'test-plans', {
    name: 'Mixed validation', kind: 'sprint', configurations: [
      { id: 'ios', name: 'iOS', platform: 'ios', environment: 'staging' },
      { id: 'android', name: 'Android', platform: 'android', environment: 'staging' },
    ],
    cases: [
      { caseKey: 'accessibility', title: 'Check accessibility', method: 'manual', configurations: ['ios'] },
      { caseKey: 'coupon', title: 'Coupon', binding: { caseId }, configurations: ['android'] },
    ],
  });
  const path = `test-plans/${plan.id}/cycles`;
  const unscanned = 'b'.repeat(40);
  const manualCandidate = { configurationId: 'ios', commit: unscanned, build: 'ios-rc1' };
  const cycle = await call('POST', path, { name: 'RC1', revision: 1, candidates: [manualCandidate,
    { configurationId: 'android', catalogId, build: 'android-rc1' },
  ] }, 'mixed');
  expect(cycle.candidates[0]).toMatchObject(manualCandidate);
  expect(cycle.candidates[0]).not.toHaveProperty('catalogId');
  const summary = await call('GET', `${path}/${cycle.id}`);
  expect(summary.counts).toMatchObject({ pending: 2, blocked: 0 });
  await call('POST', `${path}/${cycle.id}/manual`, {
    checkId: summary.items[0].check.id, status: 'passed', build: 'ios-rc1', note: 'Verified on iOS',
  }, 'manual');
  const missingCatalog = await server.inject({ method: 'POST', url: `/api/projects/app/${path}`, payload: {
    name: 'Missing automation catalog', revision: 1, candidates: [manualCandidate, { configurationId: 'android', commit: unscanned, build: 'android-rc1' }],
  }, headers: { origin: 'https://cloud.test', 'x-cloud-proxy-secret': 'proxy', 'x-cloud-user': 'qa', 'idempotency-key': 'missing-catalog' } });
  expect(missingCatalog.statusCode).toBe(409);
});

it('queues automation with candidates for the configurations covered by the plan', async () => {
  const { call, catalogId, store } = setup();
  const plan = await call('POST', 'test-plans', {
    name: 'iOS verification', kind: 'sprint', configurations: [
      { id: 'ios', name: 'iOS', platform: 'ios', environment: 'staging' },
      { id: 'android', name: 'Android', platform: 'android', environment: 'staging' },
    ],
    cases: [{ caseKey: 'coupon', title: 'Coupon', binding: { caseId }, configurations: ['ios'] }],
  });
  const path = `test-plans/${plan.id}/cycles`;
  const cycle = await call('POST', path, { revision: 1, name: 'Test cycle', execute: true,
    candidates: [{ configurationId: 'ios', catalogId, build: 'ios-aaaaaaaaaaaa' }],
  }, 'run-ios');
  expect(await call('GET', `${path}/${cycle.id}`)).toMatchObject({ counts: { total: 1, running: 1 } });
  expect(store.claim('mac', 'android', 'android')).toBeFalsy();
  expect(store.claim('mac', 'ios', 'phone')?.request).toMatchObject({ catalogId, planExecution: { cycleId: cycle.id, platform: 'ios' } });
});

it('keeps the plan branch binding across revisions and lists it', async () => {
  const { call } = setup();
  const plan = await call('POST', 'test-plans', {
    name: 'Sprint 24', kind: 'sprint', branch: 'feature/sprint-24',
    configurations: [{ id: 'ios', name: 'iOS', platform: 'ios', environment: 'staging' }],
  });
  expect((await call('GET', `test-plans/${plan.id}`)).branch).toBe('feature/sprint-24');
  expect(await call('GET', 'test-plans')).toMatchObject([{ id: plan.id, branch: 'feature/sprint-24' }]);
  const updated = await call('PUT', `test-plans/${plan.id}?revision=1`, {
    name: 'Sprint 24', kind: 'sprint', branch: 'feature/sprint-24-fix',
    configurations: [{ id: 'ios', name: 'iOS', platform: 'ios', environment: 'staging' }],
  });
  expect(updated).toMatchObject({ revision: 2, branch: 'feature/sprint-24-fix' });
});

it('accepts only catalogs of the requested plan revision’s branch for automation', async () => {
  const { call, server, headers, catalogId, store } = setup();
  const branch = 'feature/sprint-24';
  const definition = {
    name: 'Sprint 24', kind: 'sprint', branch,
    configurations: [{ id: 'ios', name: 'iOS', platform: 'ios', environment: 'staging' }],
    cases: [{ caseKey: 'coupon', title: 'Coupon', binding: { caseId } }],
  };
  const plan = await call('POST', 'test-plans', definition);
  const path = `test-plans/${plan.id}/cycles`;
  const payload = { revision: 1, name: 'RC1', candidates: [{ configurationId: 'ios', catalogId, build: 'RC1' }] };
  const rejected = await server.inject({ method: 'POST', url: `/api/projects/app/${path}`, payload,
    headers: { ...headers, 'idempotency-key': 'wrong-branch' } });
  expect(rejected.statusCode).toBe(409);
  expect(rejected.body).toContain(branch);

  const scan = store.createCatalogScan('app', undefined, undefined, branch);
  const lease = store.claimCatalogScan('mac')!;
  store.pinCatalogScanCommit('mac', scan.scanId, lease.token, commit);
  store.finishCatalogScan('mac', scan.scanId, lease.token, { ...store.catalog('app', catalogId), catalogId: scan.scanId, createdAt: 2 });
  await call('PUT', `test-plans/${plan.id}?revision=1`, { ...definition, branch: 'feature/next' });
  const cycle = await call('POST', path, { ...payload, execute: true,
    candidates: [{ ...payload.candidates[0], catalogId: scan.scanId }] }, 'old-revision');
  expect(cycle).toMatchObject({ revision: 1, candidates: [{ catalogId: scan.scanId, commit }] });
  expect(store.claim('mac', 'ios', 'phone')?.request.input).toMatchObject({ commit, source: { branch } });
});

it('requires branch verification for a branch-bound CI candidate scan', async () => {
  const { call, store, server, catalogId } = setup();
  const branch = 'feature/sprint-24';
  const plan = await call('POST', 'test-plans', {
    name: 'Nightly', kind: 'regression', branch,
    configurations: [{ id: 'ios', name: 'iOS', platform: 'ios', environment: 'staging' }],
  });
  const response = await server.inject({ method: 'POST', url: `/api/projects/app/test-plans/${plan.id}/candidate-scans`,
    payload: { commit }, headers: { authorization: 'Bearer nightly' } });
  expect(response.statusCode).toBe(202);
  const scan = response.json();
  expect(scan).toMatchObject({ branch, commit, status: 'queued' });
  const lease = store.claimCatalogScan('mac')!;
  expect(lease).toMatchObject({ scan: { branch, commit }, verifyBranch: true });
  const result = { ...store.catalog('app', catalogId), catalogId: scan.scanId };
  expect(() => store.finishCatalogScan('mac', scan.scanId, lease.token, result)).toThrow('branch HEAD');
  expect(store.finishCatalogScan('mac', scan.scanId, lease.token, result, commit)).toMatchObject({ branch, commit });
});

it('freezes the full branch catalog per configuration and runs shared bindings once', async () => {
  const { call, store, catalogId, server, headers } = setup();
  const branch = 'feature/full-cycle';
  const firstCatalog = store.catalog('app', catalogId);
  const extraCase = { ...catalogCase, titlePath: ['order', 'historical checkout'] };
  const extraId = digest(JSON.stringify([extraCase.file, extraCase.titlePath, extraCase.duplicateIndex]));
  function scan(commit: string, cases: typeof firstCatalog.suites[number]['cases']) {
    const job = store.createCatalogScan('app', undefined, undefined, branch);
    const lease = store.claimCatalogScan('mac')!;
    store.pinCatalogScanCommit('mac', job.scanId, lease.token, commit);
    return store.finishCatalogScan('mac', job.scanId, lease.token, { ...firstCatalog, catalogId: job.scanId, commit,
      createdAt: cases.length, suites: [{ ...firstCatalog.suites[0], cases }] });
  }
  const original = scan(commit, [{ caseId, ...catalogCase }, { caseId: extraId, ...extraCase }]);
  const planned = { title: 'Coupon', binding: { caseId }, configurations: ['ios'] };
  const set = await call('POST', 'regression-sets', { name: 'Smoke', cases: [{ caseKey: 'smoke', ...planned }] });
  const plan = await call('POST', 'test-plans', {
    name: 'Iteration', kind: 'sprint', branch,
    configurations: [
      { id: 'ios', name: 'iOS', platform: 'ios', environment: 'staging' },
      { id: 'android', name: 'Android', platform: 'android', environment: 'staging' },
    ],
    cases: [{ caseKey: 'coupon', ...planned }, { caseKey: 'coupon-alias', ...planned },
      { caseKey: 'manual', title: 'Manual check', method: 'manual', configurations: ['ios'] }],
    regressionSets: [{ id: set.id, revision: 1 }],
  });
  const base = `test-plans/${plan.id}/cycles`;
  const create = { name: 'RC1', revision: 1, candidates: ['ios', 'android'].map(configurationId => ({ configurationId, catalogId: original.catalogId, build: 'RC1' })) };
  const cycle = await call('POST', base, create, 'create-full');
  const path = `${base}/${cycle.id}`;
  const latest = scan('b'.repeat(40), [{ caseId, ...catalogCase }]);
  const mixed = await server.inject({ method: 'POST', url: `/api/projects/app/${base}`, headers: { ...headers, 'idempotency-key': 'mixed' },
    payload: { ...create, candidates: [create.candidates[0], { ...create.candidates[1], catalogId: latest.catalogId }] } });
  expect(mixed.statusCode).toBe(409);
  expect(await call('POST', base, create, 'create-full')).toEqual(cycle);
  const detail = await call('GET', path);
  expect(detail.cycle.candidates).toMatchObject([{ commit }, { commit }]);
  expect(detail.counts).toMatchObject({ total: 6, pending: 6 });
  expect(detail.items.filter((item: { check: { binding?: { caseId?: string } } }) => item.check.binding?.caseId === extraId)).toHaveLength(2);
  const execution = await call('POST', `${path}/execute`, {}, 'execute-full');
  expect(new Set(execution.requests.map((request: { requestId: string }) => request.requestId)).size).toBe(4);
  const sharedRun = execution.requests.find((item: { requestId: string }) =>
    execution.requests.filter((other: { requestId: string }) => other.requestId === item.requestId).length > 1);
  const runDetail = await server.inject({ url: `/api/requests/${sharedRun.requestId}`, headers });
  expect(runDetail.json()).toMatchObject({ trigger: 'manual', planOrigin: { planId: plan.id, cycleId: cycle.id } });
  expect(runDetail.json().planOrigin.checks.length).toBeGreaterThan(1);
  expect((await call('GET', path)).counts).toMatchObject({ total: 6, running: 5, pending: 1 });
  for (let index = 0; index < 2; index++) {
    const attempt = store.claim('mac', 'ios', 'phone')!;
    expect(attempt.request).toMatchObject({ catalogId: original.catalogId, input: { commit } });
    store.finish(attempt, { verdict: 'passed', cleanup: 'clean', publication: 'unavailable' });
  }
  expect(store.claim('mac', 'android', 'android')?.request).toMatchObject({ catalogId: original.catalogId, input: { commit } });

  const next = await call('POST', base, { ...create, candidates: create.candidates.map(candidate => ({ ...candidate, catalogId: latest.catalogId })) }, 'next');
  expect((await call('GET', `${base}/${next.id}`)).counts.total).toBe(4);
  expect((await call('POST', `${path}/reports`, {}, 'full-report')).summary.counts.total).toBe(6);
  const subset = await call('POST', base, { ...create, scope: 'plan', candidates: [create.candidates[0]] }, 'subset');
  expect((await call('GET', `${base}/${subset.id}`)).counts.total).toBe(4);
  const { name, kind, configurations, cases, regressionSets } = plan;
  const saved = await call('PUT', `test-plans/${plan.id}?revision=1`, { name, kind, configurations, cases, regressionSets, branch, scope: 'plan' });
  const limited = await call('POST', base, { ...create, revision: saved.revision, candidates: [create.candidates[0]] }, 'saved-scope');
  expect((await call('GET', `${base}/${limited.id}`)).counts.total).toBe(4);
  const full = await call('POST', base, { ...create, revision: saved.revision, scope: 'catalog' }, 'explicit-full');
  expect((await call('GET', `${base}/${full.id}`)).counts.total).toBe(6);
});

it('expands only enabled compatible catalog cases and diagnoses incompatible explicit bindings', async () => {
  const { call, store, catalogId } = setup();
  const branch = 'main';
  const configurations = ['ios', 'android'].map(platform => ({ id: platform, name: platform, platform, environment: 'staging' }));
  const catalog = store.catalog('app', catalogId);
  const scan = store.createCatalogScan('app', undefined, undefined, branch);
  const lease = store.claimCatalogScan('mac')!;
  store.pinCatalogScanCommit('mac', scan.scanId, lease.token, commit);
  const entry = (name: string) => ({ ...catalogCase, titlePath: [name], caseId: digest(JSON.stringify([catalogCase.file, [name], 0])) });
  catalog.suites[0].cases = [{ caseId, ...catalogCase, platform: 'android' }, entry('common'), { ...entry('disabled'), disabled: true }];
  store.finishCatalogScan('mac', scan.scanId, lease.token, { ...catalog, catalogId: scan.scanId });
  const plan = await call('POST', 'test-plans', { name: 'Mixed', kind: 'regression', branch, configurations,
    cases: [{ caseKey: 'wrong', title: 'Wrong binding', binding: { caseId }, configurations: ['ios'] }] });
  const cycle = await call('POST', `test-plans/${plan.id}/cycles`, { revision: 1, name: 'RC1', execute: true,
    candidates: configurations.map(({ id }) => ({ configurationId: id, catalogId: scan.scanId, build: '1' })) }, 'mixed');
  expect(cycle.resolution.find((item: { issue?: string }) => item.issue)?.issue).toMatch(/android.*ios/i);
  expect(store.queue().map(r => [r.planExecution?.platform, r.selection?.caseId]).sort()).toEqual([
    ['android', caseId], ['android', entry('common').caseId], ['ios', entry('common').caseId],
  ].sort());
});
