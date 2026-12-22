import { expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { openProject } from '@fliwright/client';
import { WebSocketServer } from 'ws';
import { connectSharedServer } from '../src/session/shared/client.js';

it('finishes server test jobs once, before publication, even when assertions or cleanup fail', async () => {
  const root = await realpath(await mkdtemp('/tmp/fw-finish-'));
  const cwd = join(root, 'app');
  await mkdir(cwd);
  await symlink(resolve('node_modules'), join(cwd, 'node_modules'));
  await writeFile(join(cwd, 'fliwright.config.ts'), "export default { lifecycle: { goHome: './home.ts' } }");
  const receipt = join(cwd, 'calls');
  const hook = "import { appendFileSync } from 'node:fs'; export async function goHome({ page }) { await page.resetToHome({ homeRoute: '/custom' }); appendFileSync('" + receipt + "', '1'); }";
  await writeFile(join(cwd, 'home.ts'), hook);
  await writeFile(join(cwd, 'sample.test.mjs'), "import { test } from 'vitest'; test('one', () => {}); test('two', () => {}); test('bad', () => { throw Error('assertion failed'); });");
  const vm = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise<void>(resolve => vm.once('listening', resolve));
  const routes: string[] = [];
  vm.on('connection', socket => socket.on('message', raw => {
    const { method, id, params } = JSON.parse(String(raw));
    if (method === 'ext.fliwright.resetRouteStack') routes.push(params.path);
    const result = method === 'getVM' ? { isolates: [{ id: 'isolates/1' }] }
      : method === 'ext.fliwright.handshake' ? { status: 'ok', compatible: true, initialized: true, protocolVersion: 2, dartSdkVersion: '3.test' }
      : { success: true };
    socket.send(JSON.stringify({ jsonrpc: '2.0', id, result }));
  }));
  const vmUrl = 'ws://127.0.0.1:' + (vm.address() as { port: number }).port + '/ws';
  const { client, hello } = (await connectSharedServer(root))!;
  const projectHandle = await openProject(client, cwd, 'blackbox', ['observe','execute','control'], 'run');
  const { sessionId } = await client.call<{sessionId:string}>('session.acquire', { projectHandle, operationId:'attach', target: { vmUrl } });
  async function run(source: string, requestKey: string, options = {}, timeout = 15000) {
    const input = { test: 'sample.test.mjs', testName: 'one|two', runsRoot: join(root, 'runs'), ...(source === 'VS Code' && { editor: true }), ...options };
    const request = { projectHandle, kind: 'run', sessionId, source, requestKey, input };
    const task = await client.call<any>('task.start', request);
    const ref = { projectHandle, taskId: task.taskId, runId: task.runId };
    const snapshot = () => client.call<any>('task.snapshot', ref);
    await expect.poll(async () => (await snapshot()).state, { timeout }).toMatch(/completed|failed/);
    expect((await client.call<any>('task.start', request)).taskId).toBe(task.taskId);
    return snapshot();
  }
  try {
    for (const [index, source] of ['CLI', 'Studio', 'VS Code'].entries()) {
      const job = await run(source, 'client-' + index);
      expect(job).toMatchObject({ state:'completed', result: { passedTests: 2, homeReset: { status:'succeeded', method:'lifecycle.goHome' } } });
      expect(await readFile(receipt,'utf8')).toBe('1'.repeat(index + 1));
    }
    expect(await run('CLI','failed',{ testName:'bad' })).toMatchObject({ state:'failed', error:{code:'TEST_FAILED'},
      result:{ failedTests:1, homeReset:{status:'succeeded'} } });
    for (const [key, options] of Object.entries({ keep:{testAppFinish:'keep-alive'}, fixture:{selfManagedApp:true} })) {
      const job = await run('CLI',key,options);
      expect(job.state).toBe('completed');
      expect(job.result.homeReset).toBeUndefined();
    }
    await writeFile(join(cwd,'home.ts'), "export function goHome() { throw Error('home unavailable'); }");
    expect(await run('VS Code','warn')).toMatchObject({ state:'completed', result:{ passed:true, homeReset:{status:'failed',message:expect.stringContaining('home unavailable')} } });
    await writeFile(join(cwd, 'home.ts'), "export function goHome() { return new Promise(() => {}); }");
    expect(await run('Studio', 'timeout', {}, 35000)).toMatchObject({ state: 'completed', result: {
      passed: true, homeReset: { status: 'failed', code: 'DEADLINE_EXCEEDED' },
    } });
    await writeFile(join(cwd, 'home.ts'), hook);
    expect(await run('VS Code', 'retry')).toMatchObject({ state: 'completed', result: {
      passed: true, homeReset: { status: 'succeeded' },
    } });
    expect(routes).toEqual(Array(5).fill('/custom'));
  } finally {
    await client.call('session.close',{projectHandle,sessionId,operationId:'close',keepAppAlive:true}).catch(()=>{});
    await client.call('server.stop',{instanceId:hello.instanceId,operationId:'stop'}).catch(()=>{});
    client.close();
    for (const socket of vm.clients) socket.terminate();
    vm.close();
    await rm(root,{recursive:true,force:true});
  }
}, 90000);
