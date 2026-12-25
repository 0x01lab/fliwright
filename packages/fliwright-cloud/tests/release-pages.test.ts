import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CloudStore, digest } from '../src/CloudStore.js';
import { ReportStore } from '../src/ReportStore.js';
import { TestPlanStore } from '../src/TestPlanStore.js';
import { createCloudServer } from '../src/server.js';
import { serverConfigSchema } from '../src/config.js';

const target = { repository: 123, pages: 'https://reports.gitlab.io', tokenEnv: 'APP_PAGES_TOKEN' };
function mockProject(path: string, project = 'app') {
  if (path.endsWith('/projects/123')) return Response.json({ id: 123, visibility: 'private', pages_access_level: 'private',
    package_registry_access_level: 'private', builds_access_level: 'private', default_branch: 'main', ci_pipeline_variables_minimum_override_role: 'no_one_allowed' });
  if (path.endsWith('/variables/CLOUD_PROJECT_ID')) return Response.json({ value: project, protected: true });
  if (path.endsWith('/pages')) return Response.json({ url: target.pages });
}
const clean: Array<() => unknown> = [];
afterEach(async () => {
  for (const dispose of clean.splice(0).reverse()) await dispose();
  vi.unstubAllGlobals(); vi.unstubAllEnvs();
});
function setup() {
  vi.stubEnv(target.tokenEnv, 'fake-project-token');
  const root = mkdtempSync(join(tmpdir(), 'release-pages-'));
  const store = new CloudStore(join(root, 'db'));
  clean.push(() => rmSync(root, { recursive: true }), () => store.close());
  store.configure([{ id: 'app', name: 'App', repository: '/test', suites: { demo: '*.test.ts' } }], []);
  const plans = new TestPlanStore(store, new ReportStore(store, root));
  const plan = plans.savePlan('app', { name: 'Payments', kind: 'release',
    configurations: [{ id: 'ios', name: 'iOS', environment: 'demo', platform: 'ios' }],
    cases: [{ caseKey: 'A', title: 'Pay', method: 'manual' }, { caseKey: 'B', title: 'Refund', method: 'manual', required: false }] }, 'qa');
  const cycle = plans.createCycle('app', plan.id, { name: 'RC1', revision: 1,
    candidates: [{ configurationId: 'ios', build: '42', commit: 'a'.repeat(40) }] }, 'qa', 'cycle');
  let n = 0;
  function result(index: number, status = 'passed') {
    plans.recordManual('app', plan.id, cycle.id, { checkId: plan.checks[index].id, status, build: '42', note: 'PRIVATE NOTE' }, 'qa', String(++n));
  }
  result(0);
  const config = { dataRoot: root, publicUrl: 'https://cloud.test', proxySecret: 'test-proxy-secret', publicationSecret: 'publication-secret',
    users: { qa: 'member', admin: 'admin' } as const, ciTokens: [{ name: 'ci', hash: digest('ci') }], workerTokens: [], releasePages: { app: target } };
  const server = createCloudServer({ store, ...config });
  clean.push(() => server.close());
  const path = `/api/projects/app/test-plans/${plan.id}/cycles/${cycle.id}`;
  const call = (url: string, payload?: object, actor = 'admin', key = String(++n)) => server.inject({
    url, method: payload ? 'POST' : 'GET', payload, headers: { origin: config.publicUrl,
      'x-cloud-proxy-secret': config.proxySecret, 'x-cloud-user': actor, 'idempotency-key': key } });
  const post = (body: object, actor?: string, key?: string) => call(path + '/reports', body, actor, key);
  const release = async () => ({ version: 'v2.8.0', confirmed: true, fingerprint: (await call(path)).json().release?.fingerprint });
  return { call, path, post, release, result, config, store, server };
}

it('blocks unconfirmed, partial, stale or unauthorized releases before freezing or uploading', async () => {
  vi.stubGlobal('fetch', vi.fn());
  const { result, post, release, call, path } = setup();
  expect((await post({})).statusCode).toBe(400);
  result(1, 'failed');
  expect((await call(path)).json().conclusion).toBe('passed');
  for (const status of ['failed', 'skipped', 'interrupted', 'blocked']) {
    result(1, status);
    expect((await post(await release())).statusCode).toBe(409);
  }
  result(1);
  const body = await release();
  expect((await post(body, 'qa')).statusCode).toBe(403);
  expect((await post({ ...body, confirmed: false })).statusCode).toBe(400);
  expect((await post({ ...body, version: '../bad' })).statusCode).toBe(400);
  result(1, 'failed'); result(1);
  expect((await post(body)).statusCode).toBe(409);
  expect((await call(path + '/reports')).json()).toEqual([]);
  expect(fetch).not.toHaveBeenCalled();
});

it('binds a repository to only one project', () => {
  const { config } = setup();
  expect(serverConfigSchema.safeParse(config).success).toBe(true);
  expect(serverConfigSchema.safeParse({ ...config, releasePages: { app: target, other: target } }).success).toBe(false);
});

it('freezes once, validates the destination, retries and exposes the link only after Pages serves the version', async () => {
  const { post, call, result, release, path } = setup();
  result(1);
  let bound = 'other';
  let uploaded: any;
  let live = false;
  const requests: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const { pathname } = new URL(url);
    requests.push(pathname);
    expect(init.redirect).toBe('error');
    const info = mockProject(pathname, bound);
    if (info) return info;
    if (pathname.endsWith('/packages')) return Response.json([]);
    if (pathname.endsWith('/site.json')) { uploaded = JSON.parse(String(init.body)); return new Response(null, { status: 201 }); }
    if (pathname.endsWith('/pipeline')) return Response.json({ id: 22 });
    if (pathname.endsWith('/pipelines/22')) return Response.json({ status: 'success' });
    if (pathname.endsWith('/version.json')) return Response.json({ project: 'app', version: live ? uploaded.version : '000000000000', paths: ['releases/v2.8.0/'] });
    if (pathname === '/releases/v2.8.0/') return new Response('<h1>v2.8.0 · Payments</h1>', { headers: { 'content-type': 'text/html' } });
    throw new Error('Unexpected request');
  }));
  const body = await release();
  const response = await post(body, 'admin', 'publish');
  expect(response.statusCode, response.body).toBe(202);
  const { id } = response.json();
  const url = '/api/plan-reports/' + id;
  const state = async () => (await call(url)).json().release;
  await vi.waitFor(async () => expect((await state()).status).toBe('failed'));
  expect(uploaded).toBeUndefined();
  expect((await post(body, 'admin', 'publish')).json().id).toBe(id);
  expect((await post(body)).statusCode).toBe(409);
  expect((await call(path + '/reports')).json()).toHaveLength(1);
  bound = 'app';
  expect((await call(url + '/retry', {}, 'qa')).statusCode).toBe(403);
  expect((await call(url + '/retry', {})).statusCode).toBe(202);
  await vi.waitFor(() => expect(requests).toContain('/version.json'), { timeout: 5000 });
  expect((await state()).url).toBeUndefined();
  expect(uploaded.reports[0]).toMatchObject({ id, version: 'v2.8.0', confirmed: true, builds: [{ build: '42', commit: 'a'.repeat(40) }] });
  expect(JSON.stringify(uploaded)).not.toMatch(/PRIVATE NOTE|fake-project-token|RC1/);
  live = true;
  await vi.waitFor(async () => expect(await state()).toMatchObject({ status: 'published', url: target.pages + '/releases/v2.8.0/' }), { timeout: 5000 });
}, 15000);

it('lets admins inspect a binding and check access without uploading any files', async () => {
  const { call } = setup();
  const url = '/api/projects/app/release-pages';
  expect((await call(url, undefined, 'qa')).statusCode).toBe(403);
  const config = await call(url);
  expect(config.json()).toEqual({ pages: target.pages, repository: 123, configured: true });
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 403 })));
  const check = await call(url + '/check', {});
  expect(check.statusCode).toBe(409);
  expect(check.body).not.toContain('fake-project-token');
});

it('resumes an accepted pipeline after a restart without creating another package or pipeline', async () => {
  const { store, config, post, result, release, server } = setup();
  result(1);
  const writes: string[] = [];
  let running = true;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    if (init.method !== 'GET' && init.method) writes.push(init.method);
    const info = mockProject(url);
    if (info) return info;
    if (url.includes('/packages?')) return Response.json([]);
    if (url.endsWith('/site.json')) return new Response(null, { status: 201 });
    if (url.endsWith('/pipeline')) return Response.json({ id: 30 });
    if (url.endsWith('/pipelines/30')) return Response.json({ status: running ? 'running' : 'success' });
    if (url.endsWith('/version.json')) return Response.json({ project: 'app', version: '000000000001', paths: ['releases/v2.8.0/'] });
    return new Response('<h1>v2.8.0 · Payments</h1>', { headers: { 'content-type': 'text/html' } });
  }));
  const { id } = (await post(await release())).json();
  const state = () => store.db.prepare('SELECT status FROM release_publications WHERE report_id=?').get(id)?.status;
  await vi.waitFor(() => expect(state()).toBe('deploying'));
  await server.close();
  running = false;
  const restarted = createCloudServer({ store, ...config });
  clean.push(() => restarted.close());
  await restarted.ready();
  await vi.waitFor(() => expect(state()).toBe('published'));
  expect(writes).toEqual(['PUT', 'POST']);
});

it('rejects a previously confirmed cycle when there is a newer candidate build', async () => {
  vi.stubGlobal('fetch', vi.fn());
  const { call, path, post, release, result } = setup();
  result(1);
  const stale = await release();
  const next = await call(path.slice(0, path.lastIndexOf('/')), { name: 'RC2', revision: 1,
    candidates: [{ configurationId: 'ios', build: '43', commit: 'b'.repeat(40) }] });
  expect(next.statusCode).toBe(201);
  expect((await post(stale)).statusCode).toBe(409);
  expect((await call(path + '/reports')).json()).toEqual([]);
  expect(fetch).not.toHaveBeenCalled();
});

it('preserves previous releases and does not upload twice when the first pipeline trigger failed', async () => {
  const { call, post, result, release } = setup();
  result(1);
  const previous = { project: 'app', id: 'previous', title: 'Original', version: 'v2.7.0', confirmed: true, conclusion: 'passed',
    builds: [{ configuration: 'iOS', build: '41', commit: 'c'.repeat(40) }], items: [{ title: 'original', status: 'passed' }] };
  let archive = { project: 'app', name: 'App', version: '000000000001', reports: [previous] };
  let uploads = 0, triggers = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const info = mockProject(url);
    if (info) return info;
    if (url.includes('/packages?')) return Response.json([{ name: 'release-site', version: archive.version }]);
    if (url.endsWith('/site.json') && init.method === 'GET') return Response.json(archive);
    if (url.endsWith('/site.json')) { uploads++; archive = JSON.parse(String(init.body)); return new Response(null, { status: 201 }); }
    if (url.endsWith('/pipeline')) return ++triggers === 1 ? new Response(null, { status: 503 }) : Response.json({ id: 31 });
    if (url.endsWith('/pipelines/31')) return Response.json({ status: 'success' });
    if (url.endsWith('/version.json')) return Response.json({ project: 'app', version: archive.version, paths: ['releases/v2.8.0/'] });
    return new Response('<h1>v2.8.0 · Payments</h1>', { headers: { 'content-type': 'text/html' } });
  }));
  const { id } = (await post(await release())).json();
  const url = '/api/plan-reports/' + id;
  await vi.waitFor(async () => expect((await call(url)).json().release.status).toBe('failed'));
  expect((await call(url + '/retry', {})).statusCode).toBe(202);
  await vi.waitFor(async () => expect((await call(url)).json().release.status).toBe('published'));
  expect(archive.version).toBe('000000000002');
  expect(archive.reports[1]).toEqual(previous);
  expect(uploads).toBe(1);
  expect(triggers).toBe(2);
});
