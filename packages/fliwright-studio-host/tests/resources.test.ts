import { readFile, mkdtemp, mkdir, writeFile, symlink, rm, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProjectRuntime } from '../src/projects/runtime.js';
import { reply } from '../src/ipc/protocol.js';

let root: string;
let host: ProjectRuntime;
let project: { projectId: string };
async function open(trusted: boolean) {
  project = await host.call('project.open', { path: root, trusted }, 'open') as typeof project;
}
function call(method: string, args: Record<string, unknown> = {}) {
  return host.call(method, { ...args, projectId: project.projectId }, method);
}
async function file(path: string, text: string) {
  await mkdir(join(root, path, '..'), { recursive: true });
  await writeFile(join(root, path), text);
}
beforeEach(async () => {
  root = await realpath(await mkdtemp('/tmp/studio-resources-'));
  host = new ProjectRuntime(() => {});
  await open(false);
});
afterEach(async () => { vi.unstubAllEnvs(); host.close(); await rm(root, { recursive: true, force: true }); });

it('negotiates resources and lists the seven static asset kinds without evaluating project code', async () => {
  const capabilities = ['resources.list', 'resources.read', 'resources.action', 'resources.agent', 'devices.list'];
  expect(reply(JSON.stringify({ jsonrpc: '2.0', method: 'host.hello', id: 'hi', params: { protocolVersion: 1, capabilities } }), 'host'))
    .toMatchObject({ result: { capabilities } });
  await file('fliwright.config.ts', 'throw new Error("must not import")');
  for (const path of ['scripts/a.mjs', 'support/definitions.ts', 'tests/cart.test.ts', 'flows/cart.flow.json', 'forms/a.json']) {
    await file('.fliwright/' + path, '{}');
  }
  await file('.fliwright/mocks/api/cart.json', JSON.stringify({ method: 'GET', endpoint: '/cart', baseRule: { status: 200 }, rules: [{ name: '购物车' }] }));
  await file('.fliwright/mocks/websocket/updates.json', JSON.stringify({ name: 'Orders', pushes: [{ name: 'Update' }] }));
  const scan = await call('resources.list') as { files: { kind: string }[]; warnings: string[] };
  expect(scan.warnings).toEqual([]);
  expect(scan.files.map(file => file.kind).sort()).toEqual(['flow','form','http','script','support','test','ws']);
  expect(scan.files).toContainEqual(expect.objectContaining({ title: 'GET /cart', items: ['购物车'] }));
  expect(scan.files).toContainEqual(expect.objectContaining({ title: 'Orders', items: ['Update'] }));
  for (const method of ['devices.list','resources.action']) await expect(call(method)).rejects.toThrow('trust-required');
});

it('resolves trusted paths and rejects paths outside the catalog and changed resources', async () => {
  await file('fliwright.config.ts', `export default { paths: { scripts: 'qa/scripts' } }`);
  const path = 'qa/scripts/demo.mjs';
  await file(path, '// first');
  await file('.fliwright/forms/broken.json', '{');
  await open(true);
  expect(await call('resources.list')).toMatchObject({ files: [{ issue: 'Invalid resource JSON' }, { path }] });
  const document = await call('resources.read', { path }) as { revision: string };
  await file(path, '// newer');
  await expect(call('resources.action', { path, action: 'run', revision: document.revision })).rejects.toThrow('resource-changed');
  await expect(call('resources.read', { path: '../other.js' })).rejects.toThrow('unknown-resource');
  await rm(join(root, path));
  await symlink(join(root, 'fliwright.config.ts'), join(root, path));
  await expect(call('resources.read', { path })).rejects.toThrow('outside-project');
  await open(false);
  await expect(call('resources.read', { path })).rejects.toThrow('unknown-resource');
});

it('runs and cancels a selected script, keeps output local and redacts the endpoint', async () => {
  await open(true);
  const path = '.fliwright/scripts/local.mjs';
  const vmUrl = 'ws://127.0.0.1:10001/ws';
  for (const cancel of [false, true]) {
    await file(path, cancel ? 'setTimeout(() => {}, 30000)' : 'console.log("done",process.env.FLIWRIGHT_VM_URL)');
    await call('resources.list');
    const { revision } = await call('resources.read', { path }) as { revision: string };
    const { id } = await call('resources.action', { path, revision, vmUrl, action: 'run' }) as { id: string };
    if (cancel) await call('resources.action', { id, action: 'cancel' });
    await expect.poll(async () => {
      await delay(10);
      return call('resources.action', { id, action: 'status' });
    }).toMatchObject(cancel ? { state: 'cancelled' } : { state: 'passed', output: 'done [VM Service]\n' });
  }
});

it('requires explicit approval of isolated Agent proposals and rejects stale or repeated writes', async () => {
  const path = '.fliwright/mocks/api/cart.json';
  const source = JSON.stringify({ endpoint: '/cart', method: 'GET', rules: [] });
  await file(path, source);
  await file('stub.mjs', `let data=''; for await (const chunk of process.stdin) data+=chunk;
    const input=JSON.parse(JSON.parse(data).prompt);
    console.log(JSON.stringify({source:input.source ? input.source.replace('/cart','/basket') : 'export const demo = 1;'}));`);
  vi.stubEnv('FLIWRIGHT_AI_PROVIDER', 'custom-cli');
  vi.stubEnv('FLIWRIGHT_AI_COMMAND', process.execPath);
  vi.stubEnv('FLIWRIGHT_AI_ARGS', join(root, 'stub.mjs'));
  vi.stubEnv('FLIWRIGHT_AI_ENABLED', 'true');
  const agent = (action: string, args: Record<string, unknown>) => call('resources.agent', { action, ...args });
  await expect(agent('start', {})).rejects.toThrow('trust-required');
  await open(true);
  await call('resources.list');
  const { revision } = await call('resources.read', { path }) as { revision: string };
  const request = { provider: 'custom-cli', instruction: 'update', shareSource: true };
  const propose = async (args: Record<string, unknown>) => {
    const { id } = await agent('start', { ...request, ...args }) as { id: string };
    await expect.poll(() => agent('status', { id })).toMatchObject({ source: expect.any(String) });
    return { id, approved: true };
  };
  await expect(agent('start', { ...request, path, revision, shareSource: false })).rejects.toThrow('invalid-agent-request');
  const first = await propose({ path, revision });
  await agent('discard', first);
  await expect(agent('approve', first)).rejects.toThrow('unknown-proposal');
  expect(await readFile(join(root, path), 'utf8')).toBe(source);
  const second = await propose({ path, revision });
  await file(path, source + '\n');
  await expect(agent('approve', second)).rejects.toThrow('resource-changed');
  expect(await readFile(join(root, path), 'utf8')).toBe(source + '\n');
  await file(path, source);
  const third = await propose({ path, revision });
  await agent('approve', third);
  expect(await readFile(join(root, path), 'utf8')).toBe(source.replace('/cart','/basket'));
  await expect(agent('approve', third)).rejects.toThrow('unknown-proposal');
  const create = { kind: 'test', name: 'new' };
  await expect(agent('approve', await propose(create))).resolves.toMatchObject({ path: '.fliwright/tests/new.test.ts' });
  await expect(agent('approve', await propose(create))).rejects.toThrow('file-already-exists');
  await expect(agent('start', { ...request, kind: 'test', name: '../escape' })).rejects.toThrow('invalid-filename');
});
