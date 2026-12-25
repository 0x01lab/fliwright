import { afterEach, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CloudStore, digest } from '../src/CloudStore.js';
import { createCloudServer } from '../src/server.js';
import { WorkerControlClient, CloudError } from '@fliwright/cloud-protocol';
async function workerRpc(server: ReturnType<typeof createCloudServer>, token: string, path: string, body: unknown) {
  if (!server.server.listening) await server.listen({ host: '127.0.0.1', port: 0 });
  const address = server.server.address() as import('node:net').AddressInfo;
  const client = new WorkerControlClient(`http://127.0.0.1:${address.port}`, token);
  try {
    const data = await client.request(path, { body });
    return { statusCode: 200, json: () => data as any };
  } catch (error) {
    return { statusCode: error instanceof CloudError ? error.statusCode : 401, json: () => ({}) as any };
  } finally { client.close(); }
}
const clean: Array<() => Promise<unknown> | void> = [];
afterEach(async () => {
  for (const f of clean.splice(0).reverse()) await f();
});
function setup(project: Record<string, unknown> = {}, now = Date.now) {
  const root = mkdtempSync(join(tmpdir(), 'server-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const store = new CloudStore(join(root, 'db'), now);
  clean.push(() => store.close());
  store.configure(
    [
      {
        id: 'app',
        name: 'App',
        repository: '/private',
        suites: { smoke: '*.test.ts' },
        scenarios: ['clean'],
        ...project,
      },
    ],
    [
      {
        id: 'mac',
        slots: [{ id: 'ios', deviceId: 'device', targets: ['app'] }],
      },
    ],
  );
  store.recordDeviceInventory('mac', {
    scannedAt: new Date().toISOString(),
    devices: [
      {
        id: 'device',
        name: 'Phone',
        platform: 'ios',
        kind: 'physical',
        state: 'online',
      },
    ],
    diagnostics: [],
  });
  const server = createCloudServer({
    store,
    dataRoot: join(root, 'reports'),
    publicUrl: 'https://cloud.test',
    proxySecret: 'proxy-secret',
    publicationSecret: 'publication-secret',
    users: { alice: 'member', ops: 'operator', admin: 'admin' },
    ciTokens: [{ name: 'gitlab', hash: digest('ci-token') }],
    workerTokens: [{ workerId: 'mac', hash: digest('worker-token') }],
    repositoryHosts: ['git.example.com'],
    minFreeBytes: 0,
  });
  clean.push(() => server.close());
  const browser = (user = 'alice', origin = 'https://cloud.test') => ({
    'x-cloud-proxy-secret': 'proxy-secret',
    'x-cloud-user': user,
    origin,
  });
  return { server, store, browser, root };
}

it('returns 365 UTC submission dates by current status, scoped to the project', async () => {
  const now = Date.parse('2026-12-15T09:00:00Z');
  const { server, store, browser } = setup({}, () => now);
  store.configure([{ id: 'other', name: 'Other', repository: '/other', suites: { smoke: '*.test.ts' } }], []);
  function seed(id: string, createdAt: string, state: string, verdict: string, projectId = 'app') {
    const request = store.submit({ projectId, suite: 'smoke', commit: 'a'.repeat(40) }, 'alice', id);
    const timestamp = Date.parse(createdAt);
    store.db.prepare('UPDATE requests SET created_at=?,state=?,data=? WHERE id=?').run(
      timestamp, state, JSON.stringify({ ...request, createdAt: timestamp, state, verdict }), request.id,
    );
  }
  seed('old', '2025-12-15T23:59:59.999Z', 'completed', 'passed');
  seed('passed', '2025-12-16T00:00:00Z', 'completed', 'passed');
  seed('failed', '2026-12-15T08:13:45Z', 'infrastructure_failed', 'unknown');
  seed('active', '2026-12-15T08:00:00Z', 'running', 'passed');
  seed('aborted', '2026-12-15T08:00:00Z', 'cancelled', 'unknown');
  seed('foreign', '2026-12-15T08:00:00Z', 'queued', 'unknown', 'other');
  seed('future', '2026-12-15T09:00:00.001Z', 'completed', 'passed');
  const endpoint = '/api/overview/run-activity';
  const scoped = await server.inject({ url: `${endpoint}?projectId=app`, headers: browser() });
  expect(scoped.statusCode, scoped.body).toBe(200);
  const empty = { pending: 0, running: 0, passed: 0, failed: 0, other: 0 };
  const days = scoped.json();
  expect(days).toHaveLength(365);
  expect(days[0]).toEqual({ day: '2025-12-16', totals: { ...empty, passed: 1 } });
  expect(days[1]).toEqual({ day: '2025-12-17', totals: empty });
  expect(days.at(-2)).toEqual({ day: '2026-12-14', totals: empty });
  expect(days.at(-1)).toEqual({ day: '2026-12-15', totals: { ...empty, running: 1, failed: 1, other: 1 } });
  const team = await server.inject({ url: endpoint, headers: browser() });
  expect(team.json().at(-1).totals.pending).toBe(1);
  expect((await server.inject({ url: endpoint, headers: { authorization: 'Bearer ci-token' } })).statusCode).toBe(403);
});
it('serves independently sized board columns with full filtered counts and global queue ranks', async () => {
  const { server, store, browser } = setup();
  const ids = Array.from({length:8}, (_,i) => store.submit({projectId:'app', suite:'smoke',commit:String(i).repeat(40)},'alice',`board-${i}`).id);
  for (const [i,id] of ids.entries()) {
    const r = store.getRequest(id);
    if (i === 5) r.selection = { mode: 'case', suite: 'smoke', caseId: 'case', titlePath: ['Checkout', '确认支付'] };
    r.verdict = i===3?'failed':'passed';
    r.state = i<3?'queued':i===3?'finalizing':'completed';
    store.db.prepare('UPDATE requests SET state=?,queued_at=?,data=? WHERE id=?').run(r.state,8-i,JSON.stringify(r),id);
  }
  const read = async (query:string) => (await server.inject({url:`/api/board?${query}`,headers:browser()})).json();
  const page = await read('pending=2&passed=1');
  expect(page.totals).toEqual({pending:3,running:1,passed:4,failed:0,other:0});
  expect(page.queue).toEqual(ids.slice(0,3).reverse());
  expect(page.items.filter((r:{state:string})=>r.state==='queued').map((r:{id:string})=>r.id)).toEqual([ids[2],ids[1]]);
  expect(page.items).toHaveLength(4);
  expect(page.items[0]).not.toHaveProperty('target');
  expect(page.items[0]).not.toHaveProperty('repository');
  expect((await read('pending=2&passed=4')).items).toHaveLength(7);
  expect((await read(`search=${ids[0]}`)).totals.pending).toBe(1);
  expect((await read('search=SMOKE')).totals).toEqual(page.totals);
  expect((await read(`search=${encodeURIComponent('checkout › 确认')}`)).items.map((r: { id: string }) => r.id)).toEqual([ids[5]]);
  expect((await read('search=checkout&projectId=other')).items).toEqual([]);
  expect((await server.inject({url:'/api/board',headers:{authorization:'Bearer ci-token'}})).statusCode).toBe(403);
  const { json: totals } = await server.inject({ url: '/api/board/totals?projectId=app', headers: browser() });
  expect(totals()).toEqual(page.totals);
  expect((await server.inject({ url: '/api/board/totals?projectId=other', headers: browser() })).json())
    .toEqual({ pending: 0, running: 0, passed: 0, failed: 0, other: 0 });
  expect((await server.inject({ url: '/api/board/totals', headers: { authorization: 'Bearer ci-token' } })).statusCode).toBe(403);
});

it('persistently clears every matching result beyond the board page and deletes execution evidence', async () => {
  const { server, store, browser, root } = setup();
  const seed = (id: string, state: string, verdict: string, projectId = 'app') => {
    const request = store.submit({ projectId: 'app', suite: 'smoke', commit: 'a'.repeat(40) }, 'alice', id);
    store.db.prepare('UPDATE requests SET state=?,data=? WHERE id=?').run(state,
      JSON.stringify({ ...request, state, verdict, projectId, input: { ...request.input, projectId },
        selection: { titlePath: ['Checkout', id] } }), request.id);
    return request.id;
  };
  const passed = Array.from({ length: 18 }, (_, index) => seed(`matching-${index}`, 'completed', 'passed'));
  const survivors = [seed('unmatched', 'completed', 'passed'), seed('matching-foreign', 'completed', 'passed', 'foreign'),
    seed('matching-queued', 'queued', 'unknown'), seed('matching-active', 'finalizing', 'passed')];
  const failed = [seed('failed', 'completed', 'failed'), seed('infrastructure', 'infrastructure_failed', 'passed')];
  const other = [seed('cancelled', 'cancelled', 'passed'), seed('skipped', 'completed', 'skipped')];
  const requestId = passed[0];
  store.db.prepare('INSERT INTO attempts VALUES(?,?,?)').run('attempt', requestId, '{}');
  store.db.prepare('INSERT INTO worker_timeline_events VALUES(?,?,?,?)').run('attempt', 1, 1, '{}');
  store.db.prepare('INSERT INTO publications VALUES(?,?,?,?,?,?,?)').run('bundle', 'attempt', requestId, 'published', 1, store.now() + 60000, '{}');
  store.db.prepare('INSERT INTO shares VALUES(?,?,?,?,?,?)').run('share', 'bundle', 'digest', store.now() + 60000, 0, 0);
  store.db.prepare('INSERT INTO share_sessions VALUES(?,?,?)').run('session', 'share', store.now() + 60000);
  const bundle = join(root, 'reports', 'bundles', 'bundle');
  const staging = join(root, 'reports', 'staging', 'bundle');
  mkdirSync(bundle);
  mkdirSync(staging);

  const clear = (column: string, scope = '', headers = browser('ops')) => server.inject({
    method: 'DELETE', url: `/api/board/columns/${column}${scope}`, headers,
  });
  const scope = '?projectId=app&search=Checkout%20%E2%80%BA%20matching';
  expect((await server.inject({ url: `/api/board${scope}`, headers: browser() })).json().totals.passed).toBe(18);
  expect((await clear('passed', scope, browser())).statusCode).toBe(403);
  expect((await clear('passed', scope, browser('ops', 'https://other.test'))).statusCode).toBe(403);
  expect((await clear('running')).statusCode).toBe(400);
  const result = await clear('passed', scope);
  expect(result.statusCode, result.body).toBe(200);
  expect(result.json()).toEqual({ deleted: 18 });
  expect((await clear('passed', scope)).json()).toEqual({ deleted: 0 });
  expect((await clear('failed')).json()).toEqual({ deleted: 2 });
  expect((await clear('other')).json()).toEqual({ deleted: 2 });
  for (const id of [...passed, ...failed, ...other]) expect(() => store.getRequest(id)).toThrow(/not found/i);
  for (const id of survivors) expect(store.getRequest(id).id).toBe(id);
  expect(store.attempts(requestId)).toEqual([]);
  expect(store.events(requestId, 0)).toEqual([]);
  expect(store.db.prepare('SELECT * FROM worker_timeline_events').all()).toEqual([]);
  expect(store.db.prepare('SELECT * FROM publications').all()).toEqual([]);
  expect(store.db.prepare('SELECT * FROM shares').all()).toEqual([]);
  expect(store.db.prepare('SELECT * FROM share_sessions').all()).toEqual([]);
  expect(existsSync(bundle)).toBe(false);
  expect(existsSync(staging)).toBe(false);
  expect((await server.inject({ url: `/api/requests/${requestId}`, headers: browser() })).statusCode).toBe(404);
  const reopened = new CloudStore(join(root, 'db'));
  try {
    expect(reopened.requestBoardTotals('app')).toEqual({ pending: 1, running: 1, passed: 1, failed: 0, other: 0 });
  } finally { reopened.close(); }
});

it('lists published, unexpired reports and applies the project filter before pagination', async () => {
  const { server, store, browser } = setup();
  const sha = 'a'.repeat(40);
  const request = store.submit({ projectId: 'app', suite: 'smoke', commit: sha }, 'alice', 'report-list');
  const now = store.now();
  const insert = store.db.prepare('INSERT INTO publications(id,attempt_id,request_id,state,created_at,expires_at,data) VALUES(?,?,?,?,?,?,?)');
  for (const [i, state] of ['published', 'published', 'staging', 'published'].entries()) {
    insert.run(`report-${i}`, `attempt-${i}`, request.id, state, now + i, now + (i === 3 ? -1 : 60000), '{}');
  }
  const result = await server.inject({ url: '/api/run-reports', headers: browser() });
  expect(result.statusCode).toBe(200);
  expect(result.json()).toEqual({ hasMore: false, items: [1, 0].map(i => ({
    id: `report-${i}`, title: 'smoke', sha, projectName: 'App', createdAt: now + i,
  })) });
  const other = { ...request, id: 'other-request', projectId: 'other', input: { ...request.input, projectId: 'other' } };
  store.db.prepare(`INSERT INTO requests (id, actor, idem, fingerprint, created_at, queued_at, state, data)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(other.id, 'alice', 'other-report', '', now, now, other.state, JSON.stringify(other));
  for (let index = 0; index < 26; index++) {
    insert.run(`other-${index}`, `other-attempt-${index}`, other.id, 'published', now + 10 + index, now + 60000, '{}');
  }
  const project = await server.inject({ url: '/api/run-reports?projectId=app&offset=1', headers: browser() });
  expect(project.json()).toEqual({ hasMore: false, items: [result.json().items[1]] });
  const otherPage = await server.inject({ url: '/api/run-reports?projectId=other&offset=25', headers: browser() });
  expect(otherPage.json()).toMatchObject({ hasMore: false, items: [{ id: 'other-0' }] });
  expect((await server.inject({ url: '/api/run-reports', headers: { authorization: 'Bearer ci-token' } })).statusCode).toBe(403);
  expect((await server.inject({ url: '/api/run-reports' })).statusCode).toBe(401);

  const alias = await server.inject({ url: '/api/reports?targetId=app&offset=1', headers: browser() });
  expect(alias.json()).toEqual(project.json());
  expect(alias.headers).toMatchObject({
    deprecation: 'true',
    sunset: '2027-06-30',
    link: '</api/run-reports>; rel="successor-version", </docs/superpowers/specs/2026-12-09-cloud-admin-resource-contract.md>; rel="deprecation"',
  });
});

it('accepts device inventories only from the owning worker and keeps discovery separate from slots', async () => {
  const { server, store, browser } = setup();
  const inventory = {
    scannedAt: '2026-10-19T00:00:00.000Z',
    devices: [
      {
        id: 'unregistered-phone',
        name: 'Pixel',
        platform: 'android',
        kind: 'physical',
        state: 'unauthorized',
      },
    ],
    diagnostics: [
      { source: 'ios-device', code: 'missing-tool', message: 'Xcode missing' },
    ],
  };
  const send = (token: string, payload: unknown = inventory) =>
    workerRpc(server, token, '/api/worker/devices', payload);
  expect((await send('ci-token')).statusCode).toBe(401);
  expect((await server.inject({ method: 'POST', url: '/api/worker/devices', headers: browser('admin'), payload: inventory })).statusCode).toBe(404);
  expect(
    (await send('worker-token', { ...inventory, workerId: 'another-worker' }))
      .statusCode,
  ).toBe(400);
  expect(
    (
      await send('worker-token', {
        ...inventory,
        devices: [{ ...inventory.devices[0], state: 'idle' }],
      })
    ).statusCode,
  ).toBe(400);
  expect((await send('worker-token')).statusCode).toBe(200);
  const workers = (
    await server.inject({ url: '/api/workers', headers: browser() })
  ).json();
  expect(workers[0].inventory).toMatchObject({
    ...inventory,
    stale: false,
    receivedAt: expect.any(Number),
  });
  expect(workers[0].slots).toHaveLength(1);
  expect(workers[0].slots[0].deviceId).toBe('device');
  // The last-known snapshot survives disconnection and is explicitly marked stale.
  store.db
    .prepare('UPDATE device_inventories SET received_at=? WHERE worker_id=?')
    .run(Date.now() - 100000, 'mac');
  expect(store.listWorkers()[0].inventory).toMatchObject({
    stale: true,
    devices: inventory.devices,
  });
  expect(
    (await send('worker-token', { ...inventory, devices: [] })).statusCode,
  ).toBe(200);
  expect(store.listWorkers()[0].inventory?.devices).toEqual([]);
});
it('manages projects with admin writes, monotonic revisions, case catalog checks and ignored pushes', async () => {
  const { server, store, browser } = setup();
  const create = (headers: Record<string, string>, payload: unknown) => server.inject({ method: 'POST', url: '/api/projects', headers, payload });
  const project = {
    id: 'web', name: 'Web', repository: 'https://git.example.com/team/web.git', defaultBranch: 'main', projectPath: '.', entry: 'lib/main.dart',
    suites: { smoke: '.fliwright/tests/smoke.test.ts' }, scenarios: ['clean'], requiredCapabilities: [], install: [], flutterArgs: [], timeoutMs: 60000,
    configRevision: 1, repositoryCredentialRef: null, webhookSecretDigest: null, webhookStatus: 'disabled',
    autoRun: { enabled: false, branch: 'main', revision: 1 },
  };
  const { id: _id, configRevision: _revision, webhookSecretDigest: _secret, webhookStatus: _status, autoRun: _policy, ...creation } = project;
  expect((await create(browser(), creation)).statusCode).toBe(403);
  expect((await create(browser('admin'), { ...creation, repository: 'https://localhost/team/web.git' })).statusCode).toBe(400);
  expect((await create(browser('admin'), { ...creation, repository: 'https://[fc00::1]/team/web.git' })).statusCode).toBe(400);
  const response = await create(browser('admin'), creation);
  expect(response.statusCode).toBe(201);
  const id = response.json().id;
  expect(id).toMatch(/^project-[a-f0-9]{24}$/);
  const created = (await server.inject({ url: `/api/projects/${id}`, headers: browser() })).json();
  expect(created).not.toHaveProperty('webhookSecretDigest');
  const update = await server.inject({ method: 'PUT', url: `/api/projects/${id}`, headers: browser('admin'), payload: { ...project, id, name: 'Web App' } });
  expect(update.json()).toMatchObject({ name: 'Web App', configRevision: 2, autoRun: { revision: 1 } });
  const scan = await server.inject({ method: 'POST', url: `/api/projects/${id}/scans`, headers: browser('ops'), payload: { commit: 'c'.repeat(40) } });
  expect(scan.json()).toMatchObject({ status: 'queued', configRevision: 2 });
  const scanBranch = (payload: Record<string, string>) => server.inject({ method: 'POST', url: `/api/projects/${id}/scans`, headers: browser('ops'), payload });
  expect((await scanBranch({ branch: 'releases/v1.6.0' })).json()).toMatchObject({ status: 'queued', branch: 'releases/v1.6.0' });
  expect((await scanBranch({ branch: 'releases/*' })).statusCode).toBe(400);
  expect((await scanBranch({ branch: 'main', commit: 'a'.repeat(40) })).statusCode).toBe(400);
  expect((await server.inject({ method: 'PUT', url: `/api/projects/${id}/auto-run`, headers: browser('admin'), payload: { enabled: true, branch: 'main', selections: [{ suite: 'smoke', scenario: 'clean' }] } })).statusCode).toBe(400);
  const token = (await server.inject({ method: 'POST', url: `/api/projects/${id}/webhook-secret`, headers: browser('admin') })).json().token;
  const push = { object_kind: 'push', ref: 'refs/heads/main', checkout_sha: 'd'.repeat(40), before: 'e'.repeat(40), after: 'd'.repeat(40), project: { id: 1, web_url: 'https://git.example.com/team/web' } };
  const webhook = (delivery: string) => server.inject({ method: 'POST', url: `/api/webhooks/gitlab/${id}`, headers: { 'x-gitlab-token': token, 'x-gitlab-event': 'Push Hook', 'x-gitlab-event-uuid': delivery }, payload: push });
  expect((await webhook('delivery-1')).statusCode).toBe(202);
  expect((await webhook('delivery-1')).json()).toMatchObject({ accepted: true, ignored: true });
  expect(store.branchHead(id, 'main')).toBeUndefined(); // Remote HEAD is verified by the scan worker.
  expect(store.queue().length).toBe(0);
});
it('approves scenario-free catalogs and accepts direct case and suite runs', async () => {
  const { server, store, browser } = setup();
  const publish = (commit: string, scenarios: Array<{ name: string; fingerprint: string }>) => {
    store.createCatalogScan('app', commit);
    const lease = store.claimCatalogScan('mac')!;
    const file = 'proof.test.ts', titlePath = ['proof'];
    store.finishCatalogScan('mac', lease.scan.scanId, lease.token, {
      catalogId: lease.scan.scanId, projectId: 'app', commit, configRevision: 1,
      status: 'ready', createdAt: Date.now(), scannerVersion: 'test', fliwrightVersion: 'test', scenarios,
      mocks: [{ directory: '.fliwright/mocks', endpoints: [{ endpoint: '/assets', method: 'GET', rules: ['success', 'empty'], activeRule: 'success' }] }],
      suites: [{ id: 'smoke', pattern: '*.test.ts', files: [file], cases: [{ file, titlePath, duplicateIndex: 0, caseId: digest(JSON.stringify([file, titlePath, 0])) }] }],
    });
  };
  publish('a'.repeat(40), []);
  const status = (await server.inject({ url: '/api/projects/app/status', headers: browser() })).json();
  expect(status.blockers).toEqual(['等待管理员确认项目就绪']);
  expect((await server.inject({ url: '/api/projects/app/catalogs', headers: browser() })).json()[0].suites[0].cases).toHaveLength(1);
  expect((await server.inject({ url: '/api/projects/app/catalogs', headers: browser() })).json()[0].mocks[0].endpoints[0]).toEqual({ endpoint: '/assets', method: 'GET', rules: ['success', 'empty'], activeRule: 'success' });
  expect((await server.inject({ method: 'POST', url: '/api/projects/app/ready', headers: browser('admin'), payload: {} })).statusCode).toBe(200);
  expect((await server.inject({ url: '/api/projects/app/status', headers: browser() })).json().ready).toBe(true);
  const catalog = store.catalogs('app')[0]!;
  let caseRequestId = '';
  for (const mode of ['suite', 'case']) {
    const response = await server.inject({ method: 'POST', url: '/api/projects/app/requests', headers: { ...browser(), 'idempotency-key': `direct-${mode}` }, payload: { projectId: 'app', commit: catalog.commit, catalogId: catalog.catalogId, mode, suite: 'smoke', ...(mode === 'case' ? { caseId: catalog.suites[0]!.cases[0]!.caseId } : {}) } });
    expect(response.statusCode).toBe(201);
    expect(store.getRequest(response.json().id).input).not.toHaveProperty('scenario');
    if (mode === 'case') caseRequestId = response.json().id;
  }
  for (let i = 0; i < 101; i++) {
    store.submitProject({ projectId: 'app', catalogId: catalog.catalogId, commit: catalog.commit, mode: 'suite', suite: 'smoke', source: { kind: 'manual' } }, 'alice', `suite-${i}`);
  }
  const caseRuns = (await server.inject({ url: `/api/projects/app/catalogs/${catalog.catalogId}/case-runs`, headers: browser() })).json();
  expect(caseRuns.items).toEqual([{ id: caseRequestId, suite: 'smoke', caseId: catalog.suites[0]!.cases[0]!.caseId, status: 'queued', createdAt: store.getRequest(caseRequestId).createdAt }]);
  publish('b'.repeat(40), [{ name: 'guest', fingerprint: digest('guest') }]);
  const newer = store.catalogs('app')[0]!;
  expect((await server.inject({ url: `/api/projects/app/catalogs/${newer.catalogId}/case-runs`, headers: browser() })).json().items).toEqual([]);
  expect((await server.inject({ method: 'POST', url: '/api/projects/app/ready', headers: browser('admin'), payload: {} })).statusCode).toBe(200);
  expect((await server.inject({ url: '/api/projects/app/status', headers: browser() })).json().ready).toBe(true);
  const caseId = newer.suites[0]!.cases[0]!.caseId;
  const run = store.submitProject({ projectId: 'app', catalogId: newer.catalogId, commit: newer.commit, mode: 'case', suite: 'smoke', caseId, scenario: 'guest', source: { kind: 'manual' } }, 'alice', 'with-scenario');
  const newerCaseRuns = (await server.inject({ url: `/api/projects/app/catalogs/${newer.catalogId}/case-runs`, headers: browser() })).json();
  expect(newerCaseRuns.items).toEqual([{ id: run.id, suite: 'smoke', caseId, status: 'queued', createdAt: run.createdAt, scenario: 'guest' }]);
});
it('accepts directory-derived suites without a configured suite map', async () => {
  const { server, store, browser } = setup({ suites: {}, suiteMode: 'directories', scenarios: [] });
  const commit = 'f'.repeat(40);
  const pattern = '.fliwright/tests/app/**/*.test.ts';
  const file = '.fliwright/tests/app/nav.test.ts', titlePath = ['nav'];
  store.createCatalogScan('app', commit);
  const lease = store.claimCatalogScan('mac')!;
  store.finishCatalogScan('mac', lease.scan.scanId, lease.token, {
    catalogId: lease.scan.scanId, projectId: 'app', commit, configRevision: 1,
    status: 'ready', createdAt: Date.now(), scannerVersion: 'test', fliwrightVersion: 'test', scenarios: [], mocks: [],
    suites: [{ id: 'app', pattern, files: [file], cases: [{ file, titlePath, duplicateIndex: 0, caseId: digest(JSON.stringify([file, titlePath, 0])) }] }],
  });
  expect((await server.inject({ url: '/api/projects/app/status', headers: browser() })).json().blockers).toEqual(['等待管理员确认项目就绪']);
  expect((await server.inject({ url: '/api/targets', headers: browser() })).json()[0].suites).toEqual(['app']);
  expect((await server.inject({ method: 'POST', url: '/api/projects/app/ready', headers: browser('admin'), payload: {} })).statusCode).toBe(200);
  const catalog = store.catalogs('app')[0]!;
  const request = await server.inject({ method: 'POST', url: '/api/projects/app/requests', headers: { ...browser(), 'idempotency-key': 'directory-suite' }, payload: { projectId: 'app', commit, catalogId: catalog.catalogId, mode: 'suite', suite: 'app' } });
  expect(request.statusCode, JSON.stringify(request.json())).toBe(201);
  expect(store.getRequest(request.json().id).selection).toEqual({ mode: 'suite', suite: 'app', pattern });
  const unknown = await server.inject({ method: 'POST', url: '/api/projects/app/requests', headers: { ...browser(), 'idempotency-key': 'directory-unknown' }, payload: { projectId: 'app', commit, catalogId: catalog.catalogId, mode: 'suite', suite: 'unknown' } });
  expect(unknown.statusCode).toBe(400);
});
it('keeps the legacy target projection behind a deprecation header and retires admin targets', async () => {
  const { server, browser } = setup();
  const targets = await server.inject({ url: '/api/targets', headers: browser() });
  expect(targets.statusCode).toBe(200);
  expect(targets.headers).toMatchObject({
    deprecation: 'true',
    sunset: '2027-06-30',
    link: '</api/projects>; rel="successor-version", </docs/superpowers/specs/2026-12-09-cloud-admin-resource-contract.md>; rel="deprecation"',
  });
  expect((await server.inject({ url: '/api/admin/targets', headers: browser('admin') })).statusCode).toBe(404);
});
it('creates a project from only its repository URL and keeps identifiers server generated', async () => {
  const { server, browser } = setup();
  const create = (payload: unknown) => server.inject({ method: 'POST', url: '/api/projects', headers: browser('admin'), payload });
  const first = await create({ repository: ' https://git.example.com/group/subgroup/my-app.git/ ' });
  expect(first.statusCode).toBe(201);
  expect(first.json()).toMatchObject({ name: 'my-app', repository: 'https://git.example.com/group/subgroup/my-app.git', defaultBranch: 'main', projectPath: '.', entry: 'lib/main.dart', suites: {}, suiteMode: 'directories', scenarios: [], autoRun: { enabled: false, branch: 'main' } });
  const second = await create({ repository: 'git@git.example.com:other/my-app.git', name: 'Custom name', defaultBranch: 'develop' });
  expect(second.statusCode).toBe(201);
  expect(second.json()).toMatchObject({ name: 'Custom name', repository: 'ssh://git@git.example.com/other/my-app.git', defaultBranch: 'develop', autoRun: { branch: 'develop' } });
  expect(second.json().id).not.toBe(first.json().id);
  expect((await create({ repository: 'https://git.example.com/group/app', id: 'chosen-by-client' })).statusCode).toBe(400);
  expect((await create({ repository: 'https://git.example.com/group/app/-/issues' })).statusCode).toBe(400);
});
it('separates proxy, CI and worker identities and protects mutations against CSRF', async () => {
  const { server, browser } = setup();
  expect((await server.inject({ url: '/api/requests' })).statusCode).toBe(401);
  expect(
    (
      await server.inject({
        url: '/api/requests',
        headers: { 'x-cloud-user': 'alice' },
      })
    ).statusCode,
  ).toBe(401);
  expect(
    (await server.inject({ url: '/api/targets', headers: browser() })).json()[0]
      .repository,
  ).toBeUndefined();
  const input = {
    projectId: 'app',
    commit: 'a'.repeat(40),
    suite: 'smoke',
    scenario: 'clean',
  };
  expect(
    (
      await server.inject({
        method: 'POST',
        url: '/api/requests',
        headers: {
          ...browser('alice', 'https://evil.test'),
          'idempotency-key': 'key',
        },
        payload: input,
      })
    ).statusCode,
  ).toBe(403);
  const submitted = await server.inject({
    method: 'POST',
    url: '/api/requests',
    headers: { ...browser(), 'idempotency-key': 'key' },
    payload: input,
  });
  expect(submitted.statusCode).toBe(201);
  expect(submitted.headers).toMatchObject({
    deprecation: 'true',
    sunset: '2027-06-30',
    link: '</api/projects>; rel="successor-version", </docs/superpowers/specs/2026-12-09-cloud-admin-resource-contract.md>; rel="deprecation"',
  });
  const id = submitted.json().id;
  const projectRequests = await server.inject({ url: '/api/requests?projectId=app', headers: browser() });
  expect(projectRequests.json().items).toEqual(expect.arrayContaining([expect.objectContaining({ id, projectId: 'app' })]));
  expect((await workerRpc(server, 'ci-token', '/api/worker/claim', { slotId: 'ios', deviceId: 'device' })).statusCode).toBe(401);
  const claimed = await workerRpc(server, 'worker-token', '/api/worker/claim', { slotId: 'ios', deviceId: 'device' });
  expect(claimed.json().request.id).toBe(id);
  expect(
    (
      await server.inject({
        url: '/api/requests',
        headers: { authorization: 'Bearer worker-token' },
      })
    ).statusCode,
  ).toBe(403);
  expect(
    (
      await server.inject({
        method: 'POST',
        url: '/api/workers/mac/pause',
        headers: browser(),
        payload: { paused: true },
      })
    ).statusCode,
  ).toBe(403);
});
it('CI submits idempotently and cannot cancel another actor’s task', async () => {
  const { server, browser, store } = setup();
  const input = {
    projectId: 'app',
    commit: 'b'.repeat(40),
    suite: 'smoke',
    scenario: 'clean',
  };
  const req = () =>
    server.inject({
      method: 'POST',
      url: '/api/requests',
      headers: {
        authorization: 'Bearer ci-token',
        'idempotency-key': 'pipeline',
      },
      payload: input,
    });
  expect((await req()).statusCode).toBe(409);
  expect(store.queue()).toHaveLength(0);
  const scan = store.createCatalogScan('app', input.commit);
  const lease = store.claimCatalogScan('mac')!;
  store.finishCatalogScan('mac', scan.scanId, lease.token, {
    catalogId: scan.scanId, projectId: 'app', commit: input.commit, configRevision: 1, status: 'ready', createdAt: 1,
    scannerVersion: 'test', fliwrightVersion: 'test', scenarios: [{ name: 'clean', fingerprint: 'c'.repeat(64) }],
    suites: [{ id: 'smoke', pattern: '*.test.ts', files: ['smoke.test.ts'], cases: [] }],
  });
  const first = (await req()).json();
  expect(store.getRequest(first.id).catalogId).toBe(scan.scanId);
  expect((await req()).json().id).toBe(first.id);
  const other = (
    await server.inject({
      method: 'POST',
      url: '/api/requests',
      headers: { ...browser(), 'idempotency-key': 'own' },
      payload: input,
    })
  ).json();
  expect(
    (
      await server.inject({
        method: 'POST',
        url: `/api/requests/${other.id}/cancel`,
        headers: { authorization: 'Bearer ci-token' },
      })
    ).statusCode,
  ).toBe(403);
  expect(
    (await server.inject({ url: '/api/workers', headers: browser('ops') }))
      .statusCode,
  ).toBe(200);
  expect(
    (
      await server.inject({
        url: `/api/requests/${first.id}/events?after=0`,
        headers: { authorization: 'Bearer ci-token' },
      })
    ).json().events[0].kind,
  ).toBe('submitted');
});

it('serves device details to members, restricts changes to operators and enforces origin and schema', async () => {
  const { server, store, browser } = setup();
  store.recordDeviceInventory('mac', {
    scannedAt: new Date().toISOString(),
    devices: [
      {
        id: 'phone2',
        name: 'Pixel',
        platform: 'android',
        kind: 'physical',
        state: 'online',
      },
    ],
    diagnostics: [],
  });
  const list = await server.inject({ url: '/api/devices', headers: browser() });
  expect(list.statusCode).toBe(200);
  const device = list
    .json()
    .find((d: { nativeId: string }) => d.nativeId === 'phone2');
  const url = `/api/devices/${device.id}`;
  expect(
    (await server.inject({ url, headers: browser() })).json().settings.managed,
  ).toBe(false);
  const payload = {
    alias: 'QA Pixel',
    tags: ['qa'],
    managed: true,
    enabled: true,
    targets: ['app'],
    slotId: 'pixel',
  };
  const put = (headers: Record<string, string>, body = payload) =>
    server.inject({ method: 'PUT', url, headers, payload: body });
  expect((await put(browser())).statusCode).toBe(403);
  expect((await put(browser('ops', 'https://evil.test'))).statusCode).toBe(403);
  expect((await put({ authorization: 'Bearer worker-token' })).statusCode).toBe(
    403,
  );
  expect(
    (await put(browser('ops'), { ...payload, slotId: '../bad' })).statusCode,
  ).toBe(400);
  const saved = await put(browser('ops'));
  expect(saved.statusCode).toBe(200);
  expect(saved.json()).toMatchObject({
    settings: payload,
    ready: false,
    blockers: expect.arrayContaining(['runtime-missing']),
  });
  expect(
    (await server.inject({ url: '/api/devices/absent', headers: browser() }))
      .statusCode,
  ).toBe(404);
});


it('hides matching completed cards and restores them without removing runs or evidence', async () => {
  const { server, store, browser, root } = setup();
  const request = store.submit({ projectId: 'app', suite: 'smoke', commit: 'a'.repeat(40) }, 'alice', 'completed');
  const unrelated = store.submit({ projectId: 'app', suite: 'smoke', commit: 'b'.repeat(40) }, 'alice', 'unrelated');
  for (const run of [request, unrelated]) {
    store.db.prepare('UPDATE requests SET state=?,data=? WHERE id=?').run('completed', JSON.stringify({ ...run, state: 'completed', verdict: 'passed' }), run.id);
  }
  store.db.prepare('INSERT INTO attempts VALUES(?,?,?)').run('attempt', request.id, '{}');
  store.db.prepare('INSERT INTO publications VALUES(?,?,?,?,?,?,?)').run('bundle', 'attempt', request.id, 'published', 1, store.now() + 60000, '{}');
  const hide = (user: string) => server.inject({ method: 'POST', url: '/api/board/columns/passed/hide', headers: browser(user), payload: { projectId: 'app', commit: request.input.commit } });
  expect((await hide('alice')).statusCode).toBe(403);
  const hidden = await hide('ops');
  expect(hidden.statusCode, hidden.body).toBe(200);
  expect(hidden.json()).toEqual({ hidden: 1 });
  expect((await hide('ops')).json()).toEqual({ hidden: 0 });
  expect((await server.inject({ url: '/api/board', headers: browser() })).json().items.map((run: { id: string }) => run.id)).toEqual([unrelated.id]);
  const hiddenRuns = await server.inject({ url: '/api/requests?projectId=app&lane=passed&hidden=true', headers: browser() });
  expect(hiddenRuns.json()).toMatchObject({ total: 1, items: [{ id: request.id }] });
  expect(store.db.prepare('SELECT state FROM publications WHERE id=?').get('bundle')).toMatchObject({ state: 'published' });
  const reopened = new CloudStore(join(root, 'db'));
  try { expect(reopened.listRequests({ boardHidden: true }).items.map(run => run.id)).toEqual([request.id]); }
  finally { reopened.close(); }
  const restore = await server.inject({ method: 'POST', url: `/api/requests/${request.id}/restore-to-board`, headers: browser('ops') });
  expect(restore.statusCode).toBe(200);
  expect((await server.inject({ url: '/api/board', headers: browser() })).json().totals.passed).toBe(2);
});

it('protects test history and lets administrators restore an archived project', async () => {
  const { server, store, browser } = setup();
  const plan = await server.inject({ method: 'POST', url: '/api/projects/app/test-plans', headers: browser(), payload: {
    name: 'Release', kind: 'release', configurations: [{ id: 'ios', name: 'iOS', platform: 'ios', environment: 'staging' }],
    cases: [{ caseKey: 'manual', title: 'Verify checkout', method: 'manual', configurations: ['ios'] }],
  } });
  expect(plan.statusCode, plan.body).toBe(201);
  const before = store.submit({ projectId: 'app', suite: 'smoke', commit: 'a'.repeat(40) }, 'alice', 'before-archive');
  const archive = (user: string, archived: boolean) => server.inject({ method: 'PUT', url: '/api/projects/app/archive', headers: browser(user), payload: { archived } });
  expect((await archive('ops', true)).statusCode).toBe(403);
  expect((await archive('admin', true)).json()).toMatchObject({ id: 'app', archivedAt: expect.any(Number) });
  const lease = store.claim('mac', 'ios', 'device')!;
  expect(lease.request.id).toBe(before.id);
  store.finish(lease, { verdict: 'passed', cleanup: 'clean', publication: 'unavailable' });
  expect(() => store.submit({ projectId: 'app', suite: 'smoke', commit: 'a'.repeat(40) }, 'alice', 'after-archive')).toThrow(/archived/i);
  expect(() => store.createCatalogScan('app')).toThrow(/archived/i);
  expect(() => store.rerun(before.id, 'ops', 'rerun-archived')).toThrow(/archived/i);
  const cycle = await server.inject({ method: 'POST', url: `/api/projects/app/test-plans/${plan.json().id}/cycles`, headers: { ...browser(), 'idempotency-key': 'cycle-archived' }, payload: {
    name: 'RC', revision: 1, candidates: [{ configurationId: 'ios', commit: 'a'.repeat(40), build: 'RC' }],
  } });
  expect(cycle.statusCode, cycle.body).toBe(409);
  const impact = await server.inject({ url: '/api/projects/app/deletion-impact', headers: browser('admin') });
  expect(impact.json()).toMatchObject({ plans: 1, requests: 1 });
  expect((await server.inject({ method: 'DELETE', url: '/api/projects/app', headers: browser('admin') })).statusCode).toBe(409);
  expect((await server.inject({ url: '/api/projects/app/test-plans', headers: browser() })).json()).toMatchObject([{ id: plan.json().id }]);
  expect((await archive('admin', false)).json()).not.toHaveProperty('archivedAt');
  expect(store.submit({ projectId: 'app', suite: 'smoke', commit: 'a'.repeat(40) }, 'alice', 'after-archive').state).toBe('queued');
});

it('reports team scan activity including transitions since the last snapshot', async () => {
  let now = 1000;
  const { store, server, browser } = setup({}, () => now);
  const activity = (since?: number) => server.inject({ url: '/api/scan-activity' + (since ? '?since=' + since : ''), headers: browser() });
  expect((await server.inject({ url: '/api/scan-activity' })).statusCode).toBe(401);
  const first = store.createCatalogScan('app', undefined, undefined, 'main');
  const second = store.createCatalogScan('app', undefined, undefined, 'next');
  const initial = (await activity()).json();
  expect(initial.observedAt).toBe(now);
  expect(initial.scans).toHaveLength(2);
  now += 10;
  store.claimCatalogScan('mac');
  const snapshot = (await activity(initial.observedAt)).json();
  expect(snapshot.scans).toEqual(expect.arrayContaining([
    expect.objectContaining({ scanId: first.scanId, status: 'running', workerId: 'mac' }),
    expect.objectContaining({ scanId: second.scanId, status: 'queued', queue: expect.objectContaining({ reason: 'scanner_disconnected' }) }),
  ]));
  expect(JSON.stringify(snapshot)).not.toContain('tokenHash');
  now += 10;
  await server.inject({ method: 'POST', url: '/api/projects/app/scans/' + second.scanId + '/cancel', headers: browser('ops'), payload: {} });
  expect((await activity(snapshot.observedAt)).json().scans).toContainEqual(expect.objectContaining({ scanId: second.scanId, status: 'cancelled' }));
  expect((await activity()).json().scans).toHaveLength(1);
});

it('allows CI to prepare a pinned commit, reuses the ready scan and enforces platform selection', async () => {
  const { server, store, browser } = setup();
  const commit = 'a'.repeat(40), headers = { authorization: 'Bearer ci-token', 'idempotency-key': 'pipeline' };
  const prepare = (payload: object, auth: Record<string, string> = headers) => server.inject({ method: 'POST', url: '/api/projects/app/scans', headers: auth, payload });
  expect((await prepare({ commit }, browser())).statusCode).toBe(403);
  expect((await prepare({ branch: 'main' })).statusCode).toBe(403);
  const scan = (await prepare({ commit })).json();
  expect(scan.status).toBe('queued');
  expect(store.queue()).toHaveLength(0);
  const lease = store.claimCatalogScan('mac')!;
  const file = 'nav.test.ts', titlePath = ['nav'];
  store.finishCatalogScan('mac', scan.scanId, lease.token, {
    catalogId: scan.scanId, projectId: 'app', commit, configRevision: 1, status: 'ready', createdAt: 1,
    scannerVersion: 'test', fliwrightVersion: 'test', scenarios: [], suites: [{ id: 'smoke', pattern: '*.test.ts', files: [file],
      cases: [{ file, titlePath, platform: 'android', duplicateIndex: 0, caseId: digest(JSON.stringify([file, titlePath, 0])) }] }],
  });
  expect((await prepare({ commit })).json()).toMatchObject({ scanId: scan.scanId, status: 'ready' });
  const response = await server.inject({ method: 'POST', url: '/api/projects/app/requests', headers, payload: {
    projectId: 'app', commit, mode: 'suite', suite: 'smoke', catalogId: scan.scanId, source: { branch: 'main' },
  } });
  expect(store.getRequest(response.json().id)).toMatchObject({ trigger: 'ci', selection: { platform: 'android' }, source: { branch: 'main' } });
  expect(store.claim('mac', 'ios', 'device')).toBeNull();
});
