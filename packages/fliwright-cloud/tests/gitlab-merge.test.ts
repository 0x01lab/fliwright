import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CloudStore, digest } from '../src/CloudStore.js';
import { createCloudServer } from '../src/server.js';

const clean: Array<() => unknown> = [];
afterEach(async () => { for (const dispose of clean.splice(0).reverse()) await dispose(); });
const webUrl = 'https://git.example.com/team/app';
const commit = 'a'.repeat(40), later = 'b'.repeat(40);
const file = 'order.test.ts', titlePath = ['order'], caseId = digest(JSON.stringify([file, titlePath, 0]));
const definition = {
  name: 'Order regression', branch: 'develop', kind: 'regression', scope: 'plan',
  configurations: ['ios', 'android'].map(platform => ({ id: platform, name: platform, platform, environment: 'test' })),
  cases: [{ caseKey: 'order', title: 'Order', binding: { caseId }, configurations: ['ios', 'android'] }],
};

async function setup() {
  const root = mkdtempSync(join(tmpdir(), 'cloud-merge-'));
  const store = new CloudStore(join(root, 'db'));
  clean.push(() => rmSync(root, { recursive: true, force: true }), () => store.close());
  store.configure([{ id: 'app', name: 'App', repository: `${webUrl}.git`, suites: { smoke: '*.test.ts' } }],
    [{ id: 'mac', slots: [{ id: 'ios', deviceId: 'phone', targets: ['app'] }] }]);
  const server = createCloudServer({ store, dataRoot: join(root, 'reports'), publicUrl: 'https://cloud.test', proxySecret: 'proxy',
    publicationSecret: 'publication', users: { admin: 'admin', qa: 'member' }, ciTokens: [], workerTokens: [], minFreeBytes: 0 });
  clean.push(() => server.close());
  const headers = { origin: 'https://cloud.test', 'x-cloud-proxy-secret': 'proxy', 'x-cloud-user': 'admin' };
  const base = '/api/projects/app';
  const plan = (await server.inject({ method: 'POST', url: `${base}/test-plans`, headers, payload: definition })).json();
  expect(plan.id).toBeTruthy();
  const policy = { enabled: true, branch: 'develop', planId: plan.id };
  const configure = (changes = {}, user = 'admin') => server.inject({ method: 'PUT', url: `${base}/auto-run`,
    headers: { ...headers, 'x-cloud-user': user }, payload: { ...policy, ...changes } });
  const token = (await server.inject({ method: 'POST', url: `${base}/webhook-secret`, headers })).json().token;
  const send = (changes = {}, uuid = 'delivery', event = 'Merge Request Hook', repository = webUrl, secret = token) =>
    server.inject({ method: 'POST', url: '/api/webhooks/gitlab/app', headers: {
      'x-gitlab-token': secret, 'x-gitlab-event': event, 'x-gitlab-event-uuid': uuid },
      payload: event === 'Push Hook' ? { object_kind: 'push', ref: 'refs/heads/develop', before: later, after: commit,
        checkout_sha: commit, project: { id: 1, web_url: repository } } : { object_kind: 'merge_request', project: { id: 1, web_url: repository },
        object_attributes: { action: 'merge', state: 'merged', target_branch: 'develop', iid: 42, merge_commit_sha: commit,
          last_commit: { id: later }, ...changes } } });
  const cycles = async () => (await server.inject({ url: `${base}/test-plans/${plan.id}/cycles`, headers })).json();
  const finish = () => {
    const lease = store.claimCatalogScan('mac')!;
    expect(lease.verifyBranch).toBe(true);
    const { scanId, projectId, commit, configRevision } = lease.scan;
    const catalog = { catalogId: scanId, projectId, commit, configRevision, status: 'ready', createdAt: 1,
      scenarios: [], suites: [{ id: 'smoke', pattern: '*.test.ts', files: [file], cases: [{ file, titlePath, caseId, duplicateIndex: 0 }] }],
      scannerVersion: 'test', fliwrightVersion: 'test' };
    expect(() => store.finishCatalogScan('mac', scanId, lease.token, catalog)).toThrow(/verify/);
    return store.finishCatalogScan('mac', scanId, lease.token, catalog, later);
  };
  return { server, base, headers, plan, configure, send, store, cycles, finish };
}

it('only accepts a merged MR for the configured project and target, never a regular push', async () => {
  const { configure, send, store } = await setup();
  expect((await configure({}, 'qa')).statusCode).toBe(403);
  expect((await configure({ planId: 'missing' })).statusCode).toBe(404);
  expect((await configure({ branch: 'main' })).statusCode).toBe(409);
  expect((await configure()).statusCode).toBe(200);
  expect((await send({}, 'bad', 'Merge Request Hook', webUrl, 'invalid')).statusCode).toBe(401);
  expect((await send({}, 'wrong', 'Merge Request Hook', `${webUrl}-other`)).statusCode).toBe(400);
  expect((await send({}, 'push', 'Push Hook')).json()).toMatchObject({ ignored: true });
  for (const changes of [{ action: 'open' }, { action: 'update' }, { state: 'closed' }, { target_branch: 'main' }]) {
    expect((await send(changes)).json()).toMatchObject({ ignored: true });
  }
  expect(store.claimCatalogScan('mac')).toBeNull();
  expect(store.queue()).toHaveLength(0);
});

it('pins the MR commit and plan revision, executing every configuration once despite retries and a newer branch HEAD', async () => {
  const { server, base, headers, plan, configure, send, store, cycles, finish } = await setup();
  expect((await configure()).statusCode).toBe(200);
  const result = await send();
  expect(result.statusCode).toBe(202);
  expect(store.catalogScan('app', result.json().scanId)).toMatchObject({ branch: 'develop', commit });
  expect((await send()).json()).toMatchObject({ duplicate: true });
  expect((await server.inject({ method: 'PUT', url: `${base}/test-plans/${plan.id}?revision=1`, headers,
    payload: { ...definition, name: 'Edited' } })).statusCode).toBe(200);
  expect(await cycles()).toEqual([]);
  finish();
  expect((await send({}, 'redelivery')).json()).toMatchObject({ duplicate: true });
  expect(store.claimCatalogScan('mac')).toBeNull();
  const [cycle] = await cycles();
  expect(cycle).toMatchObject({ planId: plan.id, revision: 1, name: expect.stringContaining('!42') });
  expect(store.queue()).toHaveLength(2);
  for (const platform of ['ios', 'android']) expect(store.queue()).toContainEqual(expect.objectContaining({
    trigger: 'merge_request', input: expect.objectContaining({ commit }), selection: expect.objectContaining({ caseId }),
    planExecution: expect.objectContaining({ cycleId: cycle.id, platform }),
  }));
});

it('pins squash and fast-forward commits and fences disabled policies while scans are in flight', async () => {
  const { configure, send, store, cycles, finish } = await setup();
  expect((await configure()).statusCode).toBe(200);
  const squash = await send({ merge_commit_sha: null, squash_commit_sha: commit });
  expect(store.catalogScan('app', squash.json().scanId).commit).toBe(commit);
  await configure({ enabled: false });
  finish();
  expect((await send({ iid: 43 }, 'disabled')).json()).toMatchObject({ ignored: true });
  expect(await cycles()).toEqual([]);
  expect(store.queue()).toHaveLength(0);
  await configure();
  expect((await send({ iid: 44, merge_commit_sha: null, last_commit: null }, 'missing')).statusCode).toBe(400);
  const ff = await send({ iid: 45, merge_commit_sha: null }, 'ff');
  expect(store.catalogScan('app', ff.json().scanId).commit).toBe(later);
  finish();
  expect(await cycles()).toHaveLength(1);
});

it('keeps discovery and records a diagnostic when a plan scenario disappears', async () => {
  const { server, base, headers, plan, configure, send, store, cycles, finish } = await setup();
  const edited = { ...definition, configurations: definition.configurations.map(config => ({ ...config, scenario: 'removed' })) };
  expect((await server.inject({ method: 'PUT', url: `${base}/test-plans/${plan.id}?revision=1`, headers, payload: edited })).statusCode).toBe(200);
  expect((await configure()).statusCode).toBe(200);
  const response = await send();
  finish();
  expect(store.catalogScan('app', response.json().scanId)).toMatchObject({ status: 'ready', errorSummary: expect.stringContaining('removed') });
  expect(store.queue()).toHaveLength(0);
  expect(await cycles()).toEqual([]);
});

it('does not consume the MR identity when the scan queue is full', async () => {
  const { configure, send, store } = await setup();
  await configure();
  const scans = Array.from({ length: 100 }, (_, index) => store.createCatalogScan('app', (index + 1).toString(16).padStart(40, '0')));
  expect((await send()).statusCode).toBe(429);
  store.cancelCatalogScan('app', scans[0]!.scanId);
  expect((await send()).json()).toMatchObject({ scanId: expect.any(String) });
});

it('upgrades stored Push settings without activating a plan and cancels only legacy Push scans', () => {
  const root = mkdtempSync(join(tmpdir(), 'cloud-merge-upgrade-'));
  const path = join(root, 'db');
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const seed = new CloudStore(path);
  seed.configure([{ id: 'app', name: 'App', repository: `${webUrl}.git`, suites: { smoke: '*.test.ts' } }],
    [{ id: 'mac', slots: [{ id: 'ios', deviceId: 'phone', targets: ['app'] }] }]);
  const push = seed.createCatalogScan('app', commit);
  const regular = seed.createCatalogScan('app', later);
  const old = { enabled: true, branch: 'develop', revision: 3, selections: [{ suite: 'smoke' }] };
  seed.db.prepare("UPDATE projects SET data=json_set(data,'$.autoRun',json(?))").run(JSON.stringify(old));
  seed.db.prepare("UPDATE catalog_scans SET data=json_set(data,'$.project.autoRun',json(?))").run(JSON.stringify(old));
  seed.db.prepare("UPDATE catalog_scans SET data=json_set(data,'$.push',json('{}')) WHERE scan_id=?").run(push.scanId);
  seed.db.exec('PRAGMA user_version=14');
  seed.close();
  const store = new CloudStore(path);
  clean.push(() => store.close());
  expect(store.project('app').autoRun).toEqual({ enabled: false, branch: 'develop', revision: 3 });
  expect(store.catalogScan('app', push.scanId).status).toBe('cancelled');
  expect(store.claimCatalogScan('mac')).toMatchObject({ scan: { scanId: regular.scanId }, project: { autoRun: { enabled: false } } });
});

it('uses the configured catalog scope for each MR, retaining the preceding queued cycle', async () => {
  const { server, base, headers, plan, configure, send, store, cycles, finish } = await setup();
  const edited = { ...definition, kind: 'release', scope: 'catalog', cases: [] };
  expect((await server.inject({ method: 'PUT', url: `${base}/test-plans/${plan.id}?revision=1`, headers, payload: edited })).statusCode).toBe(200);
  expect((await configure()).statusCode).toBe(200);
  for (const iid of [42, 43]) {
    expect((await send({ iid, merge_commit_sha: iid === 42 ? commit : later }, `mr-${iid}`)).statusCode).toBe(202);
    finish();
  }
  expect(await cycles()).toHaveLength(2);
  expect(store.queue()).toHaveLength(4);
  expect(store.queue().map(request => request.source?.kind)).toEqual(Array(4).fill('merge_request'));
});
