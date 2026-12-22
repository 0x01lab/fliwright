import { expect, it } from 'vitest';
import { once } from 'node:events';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openProject } from '@fliwright/client';
import { connectSharedServer } from '../dist/session/shared/client.js';

const cli = fileURLToPath(new URL('../dist/index.js', import.meta.url));
it.skipIf(process.platform === 'win32')('shares Flutter launches, events and controls across CLI and Studio connections without a VM service', async () => {
  const root = await realpath(await mkdtemp('/tmp/fw-app-'));
  const cwd = join(root, 'project');
  const env = { ...process.env, FLIWRIGHT_SERVER_DIR: root, FLIWRIGHT_RUNTIME_ROOT: '', FLIWRIGHT_SESSION: '' };
  const run = async (...args: string[]) => JSON.parse((await promisify(execFile)(process.execPath, [cli, 'app', ...args, '--json'], { cwd, env })).stdout).data;
  const bin = join(cwd, '.fvm/flutter_sdk/bin');
  await mkdir(bin, { recursive: true });
  await mkdir(join(cwd, '.vscode'));
  await writeFile(join(cwd, '.vscode/launch.json'), `{ // comments, URLs and trailing commas
    "configurations":[{"name":"Dev","request":"launch","type":"dart","program":"lib/dev.dart",
    "toolArgs":["--flavor","dev","--dart-define=URL=https://private.example"],"args":["hello world"],"env":{"APP_MODE":"dev"},},
    {"name":"Attach","request":"attach","type":"dart"},]}`);
  await writeFile(join(bin, 'flutter'), `#!${process.execPath}
const fs = require('node:fs'), args = process.argv.slice(2), appId = args[args.indexOf('-d')+1];
const emit = event => console.log(JSON.stringify([event]));
const send = (event, params={}) => emit({event,params:{appId,...params}});
fs.writeFileSync(appId+'.json',JSON.stringify([process.env.APP_MODE,...args]));
console.log('Compiler output for '+appId);
console.error('Build warning for '+appId);
send('app.start',{supportsRestart:true});
send('daemon.logMessage',{level:'warning',message:'Installing dependencies'});
send('app.log',{log:'\\x1b[31mANSI error\\x1b[0m'});
send('app.log',{log:'hello '+appId+' https://private.example/token --dart-define=PASS=hidden'});
send('app.log',{log:'Authorization: Bearer private-token'});
send('app.progress',{id:'1',message:'Running Gradle task secret'});
if (appId === 'debug') send('app.debugPort',{wsUri:fs.readFileSync('endpoint','utf8')});
if (appId !== 'building') send('app.started');
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
 const [request] = JSON.parse(line);
 fs.appendFileSync('commands',line+'\\n');
 emit({id:request.id,result:{code:0}});
 if(request.method==='app.stop') process.exit();
});
`, { mode: 0o700 });
  const { client, hello } = (await connectSharedServer(root))!;
  const projectHandle = await openProject(client, cwd, 'blackbox', ['observe', 'execute', 'control'], 'test');
  const events: any[] = [];
  client.on('app.event', e => events.push(e.run));
  const launch = (deviceId: string) => client.call<any>('app.launch', { projectHandle, deviceId, configuration: 'Dev', operationId: deviceId });
  const stop = (runId: string) => client.call('app.stop', { projectHandle, runId, operationId: runId });
  try {
    await client.call('app.subscribe', { projectHandle });
    const configs = await run('configurations');
    expect(configs.items.map((c: any) => c.name)).toEqual(['Dev']);
    expect(JSON.stringify(configs)).not.toContain('private.example');
    const first = await run('launch', '--configuration', 'Dev', '--device-id', 'one');
    await expect.poll(() => events.at(-1)?.state).toBe('running');
    expect(events.map(e => e.stage)).toContain('Building with Gradle');
    expect(JSON.stringify(events)).not.toContain('secret');
    expect(JSON.parse(await readFile(join(cwd,'one.json'),'utf8'))).toEqual(expect.arrayContaining(['dev','run','--machine','-d','one','--debug','-t','lib/dev.dart','--flavor','--dart-entrypoint-args=hello world']));
    expect((await run('list')).items).toMatchObject([{runId:first.runId,state:'running'}]);
    const logs = (runId: string, after = 0) => client.call<any>('app.logs', { projectHandle, runId, after });
    const history = await logs(first.runId);
    expect(history.items).toContainEqual(expect.objectContaining({ source: 'Warning', text: 'Installing dependencies' }));
    expect(history.items).toContainEqual(expect.objectContaining({ text: 'ANSI error', styles: [{ start: 0, length: 10, foreground: 0xcd0000 }] }));
    expect(history.items.map((line: any) => line.text)).toEqual(expect.arrayContaining([
      'Starting Flutter', 'Compiler output for one', 'Installing dependencies', 'Preparing build', 'Building with Gradle', 'Running',
    ]));
    await expect.poll(async () => JSON.stringify(await logs(first.runId))).toContain('Build warning for one');
    expect(JSON.stringify(history)).toContain('hello one');
    expect(JSON.stringify(history)).not.toMatch(/private.example|hidden|private-token/);
    expect((await logs(first.runId, history.items.at(-1).seq)).items.every((line: any) => line.seq > history.items.at(-1).seq)).toBe(true);
    await expect(launch('one')).rejects.toMatchObject({code:'DEVICE_BUSY'});
    await expect(client.call('server.stop', { instanceId: hello.instanceId, operationId:'busy' })).rejects.toMatchObject({code:'SERVER_BUSY'});
    const observer = await openProject(client, cwd, 'blackbox', ['observe'], 'observe');
    await expect(client.call('app.logs', { projectHandle: observer, runId: first.runId })).rejects.toMatchObject({ code: 'TRUST_REQUIRED' });
    await expect(client.call('app.stop',{projectHandle:observer,runId:first.runId,operationId:'stop'})).rejects.toMatchObject({code:'TRUST_REQUIRED'});
    await client.call('app.hotRestart',{projectHandle,runId:first.runId,operationId:'restart'});
    await run('hot-reload','--run-id',first.runId);
    const building = await launch('building');
    await expect.poll(() => events.at(-1)?.stage).toBe('Building with Gradle');
    const queued = await launch('two');
    await expect.poll(() => events.at(-1)?.stage).toBe('Waiting for the previous build');
    const cancelled = await launch('cancelled');
    await stop(cancelled.runId);
    await expect(client.call('session.acquire', { projectHandle, target: { deviceId: 'building' }, operationId: 'busy' }))
      .rejects.toMatchObject({ code: 'DEVICE_BUSY' });
    await stop(building.runId);
    await expect.poll(() => events.find(e=>e.runId===queued.runId && e.state==='running')).toBeDefined();
    await stop(queued.runId);
    const finished = await logs(queued.runId);
    expect(finished.items.at(-1).text).toBe('Stopped');
    expect(JSON.stringify(finished)).toContain('Waiting for the previous build');
    expect(JSON.stringify(finished)).toContain('hello two');
    expect(JSON.stringify(finished)).not.toContain('hello one');
    await run('stop','--run-id',first.runId);
    await expect(readFile(join(cwd, 'cancelled.json'))).rejects.toMatchObject({code:'ENOENT'});
    // Attaching a test session to a managed debug app must not spawn a second Flutter tool.
    const vm = spawn(process.execPath, [fileURLToPath(new URL('./studio-robot-vm.mjs', import.meta.url))], { cwd });
    try {
      const { url } = JSON.parse(String((await once(vm.stdout, 'data'))[0]));
      await writeFile(join(cwd, 'endpoint'), url);
      const debug = await launch('debug');
      await expect.poll(() => events.find(e => e.runId === debug.runId && e.state === 'running')).toBeDefined();
      const target = { deviceId: 'debug' };
      const session = await client.call<any>('session.acquire', { projectHandle, target, operationId: 'attach' });
      expect(session).toMatchObject({ deviceId: 'debug', connected: true, leaseScope: 'endpoint' });
      expect(JSON.stringify(events)).not.toContain(url);
      await client.call('session.close', { projectHandle, sessionId: session.sessionId, operationId: 'close' });
      expect((await client.call<any>('app.list', { projectHandle })).items.at(-1)).toMatchObject({runId:debug.runId,state:'running'});
      await stop(debug.runId);
    } finally { vm.kill(); }
    const commands = (await readFile(join(cwd,'commands'),'utf8')).trim().split('\n').map(line=>JSON.parse(line)[0]);
    expect(commands.filter(c=>c.method==='app.restart').map(c=>c.params)).toEqual([{appId:'one',fullRestart:true},{appId:'one',fullRestart:false}]);
    expect(commands.filter(c=>c.method==='app.stop').map(c=>c.params.appId)).toEqual(['building', 'two', 'one', 'debug']);
  } finally {
    const apps = await client.call<any>('app.list',{projectHandle}).catch(()=>undefined);
    for (const app of apps?.items ?? []) await stop(app.runId).catch(()=>{});
    await client.call('server.stop', { instanceId:hello.instanceId,operationId:'done' }).catch(()=>{});
    client.close();
    await rm(root,{recursive:true,force:true,maxRetries:5});
  }
}, 40000);
