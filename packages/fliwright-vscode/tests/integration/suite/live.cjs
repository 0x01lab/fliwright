const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { readFile, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { promisify } = require('node:util');
const vscode = require('vscode');

async function until(label, check) {
  for (let i = 0; i < 100; ++i) {
    const value = await check();
    if (value) return value;
    await delay(120);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

// Only the isolated test profile exposes its workbench to this test.
async function workbench() {
  const port = (await readFile(join(process.env.FLIWRIGHT_TEST_PROFILE, 'user-data/DevToolsActivePort'), 'utf8')).split('\n')[0];
  const targets = async () => (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = (await targets()).find(t => t.type === 'page' && t.url.includes('workbench'));
  assert.ok(page, 'expected a running workbench');
  async function evaluate(target, expression) {
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    try {
      return await new Promise((resolve, reject) => {
        socket.onopen = () => socket.send(JSON.stringify({id:1, method:'Runtime.evaluate',params:{expression,returnByValue:true}}));
        socket.onerror = () => reject(new Error('Test window unavailable'));
        socket.onmessage = ({data}) => {
          const message = JSON.parse(data);
          if (message.id === 1) resolve(message.result?.result?.value);
        };
      });
    } finally { socket.close(); }
  }
  return {
    async pick(command, title) {
      const result = vscode.commands.executeCommand(`fliwright.${command}`);
      await until(title, () => evaluate(page, `Array.from(document.querySelectorAll('.quick-input-widget')).some(el => el.offsetWidth && el.innerText.includes(${JSON.stringify(title)}))`));
      await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
      await result;
    },
    async confirm() {
      const result = vscode.commands.executeCommand('fliwright.tddTakeOver');
      await until('take-over confirmation', () => evaluate(page, `(() => {
        const button = Array.from(document.querySelectorAll('.monaco-dialog-box .monaco-button')).find(el => el.innerText.includes('Request take-over'));
        if (button) {button.click(); return true;}
      })()`));
      await result;
    },
    async panel(title, text) {
      const tab = await until(title, () => vscode.window.tabGroups.all.flatMap(g => g.tabs).find(t => t.isActive && t.label === title && t.input instanceof vscode.TabInputWebview));
      if (text) await until(`rendered ${text}`, async () => {
        for (const frame of (await targets()).filter(t => t.type === 'iframe' && t.url.includes('webview'))) {
          if (await evaluate(frame, `Array.from(document.querySelectorAll('iframe')).some(f => f.contentDocument?.body.innerText.includes(${JSON.stringify(text)})) || document.body.innerText.includes(${JSON.stringify(text)})`)) return true;
        }
      });
      return tab;
    },
  };
}

exports.run = async function run(extension) {
  const {connectServer,openProject} = await import('@fliwright/client');
  const {FliwrightDriver} = await import('@fliwright/core');
  const cwd = vscode.workspace.workspaceFolders[0].uri.fsPath;
  const ui = await workbench();
  const {client,hello} = await connectServer(join(__dirname, '../../../../fliwright-cli/dist/session/shared/server.js'), undefined, false);
  const projectHandle = await openProject(client,cwd,'blackbox',['observe','execute','control'],'Live VSIX smoke');
  const rpc = (method,params={}) => client.call(method,{projectHandle,...params},60000);
  const cli = async (...args) => {
    const entry = join(__dirname,'../../../../fliwright-cli/dist/index.js');
    const {stdout} = await promisify(execFile)(process.env.FLIWRIGHT_TEST_NODE,[entry,...args,'--cwd',cwd,'--json'],{timeout:60000}).catch(error => {
      throw new Error(`${args.slice(0,2).join(' ')} failed: ${JSON.parse(error.stdout || '{}').error?.message?.replace(/(?:https?|ws):\S+/g,'[local]') ?? error.code}`);
    });
    return JSON.parse(stdout).data;
  };
  const pointer = new FliwrightDriver();
  try {
    await ui.pick('connect','Connect to VM Service');
    await ui.pick('startRecording','Start Fliwright Recording');
    await ui.panel('Fliwright Recording');
    const [task] = (await rpc('task.list',{kind:'recording'})).items;
    assert.equal(task?.state,'running');
    const {sessionId,taskId,runId} = task;
    const snapshot = () => rpc('task.snapshot',{taskId,runId});
    await pointer.connect(process.env.FLIWRIGHT_VM_URL);
    await pointer.page.getByKey('counter_increment').click();
    await until('recorded tap',async () => (await snapshot()).operationCount === 1);
    await pointer.dispose();
    console.log('Live recording panel captured a Flutter tap');
    await vscode.window.tabGroups.close(await ui.panel('Fliwright Recording'));
    await until('recording release',async () => (await snapshot()).allowedActions.includes('task.claim'));
    const finish = () => cli('recording','finish','--task-id',taskId);
    const {artifactRef,state} = await finish();
    assert.equal(state,'completed');
    assert.ok(artifactRef);
    assert.equal((await finish()).artifactRef,artifactRef);
    const {recording} = await rpc('recording.get',{recordingId:taskId});
    assert.ok(recording.frames.some(f => f.operationIndex === 0 && f.status === 'ready'));
    assert.equal(recording.operations[0].kind,'tap');
    await ui.pick('openRecording','Open Saved Fliwright Recording');
    await vscode.window.tabGroups.close(await ui.panel('Fliwright Recording','counter_increment'));
    console.log('CLI published once and VS Code rendered the recorded selector');
    await testLoop({rpc,cli,cwd,sessionId,ui});
  } finally {
    await pointer.dispose().catch(()=>{});
    for (const {sessionId} of (await rpc('session.list')).items) {
      await rpc('session.close',{sessionId,operationId:randomUUID(),keepAppAlive:true}).catch(()=>{});
    }
    client.close();
    if (hello.pid) process.kill(hello.pid);
  }
};

async function testLoop({rpc,cli,cwd,sessionId,ui}) {
  const file = 'counter.test.ts';
  await writeFile(join(cwd,file), `
    import { test, expect } from 'vitest';
    import { FliwrightDriver } from '@fliwright/core';
    test('counter', async () => {
      const driver = new FliwrightDriver();
      try {
        await driver.connect(process.env.FLIWRIGHT_VM_SERVICE_URL!);
        const counter = driver.page.getByKey('counter_value');
        const before = (await counter.resolve()).text;
        await driver.page.getByKey('counter_increment').click();
        await expect.poll(async () => (await counter.resolve()).text).toBe('Count: ' + (Number(before.split(' ')[1])+1));
      } finally { await driver.dispose(); }
    });`);
  const tdd = (name,...args) => cli('tdd',name,'--session',sessionId,...args);
  await tdd('start');
  await tdd('focus','--file',file);
  const status = () => rpc('tdd.status',{sessionId,input:{}});
  const {generation} = await status();
  await vscode.commands.executeCommand('fliwright.openTddLoop');
  await ui.panel('Fliwright TDD Loop',file);
  const cycle = tdd('cycle','--sync','none');
  await until('active cycle',async () => (await status()).operations.length);
  const takeOver = () => rpc('tdd.takeOver',{sessionId,generation,operationId:randomUUID()});
  await assert.rejects(takeOver(),{code:'RESOURCE_BUSY'});
  await cycle;
  assert.equal((await status()).tdd.lastResult.status,'green');
  await ui.confirm();
  await assert.rejects(takeOver(),{code:'RESOURCE_BUSY'});
  for (const method of ['tdd.stop','session.reconnect','session.close']) {
    await assert.rejects(rpc(method,{sessionId,operationId:randomUUID(),...(method==='tdd.stop' && {input:{}})}),{code:'RESOURCE_BUSY'});
  }
  await vscode.window.tabGroups.close(await ui.panel('Fliwright TDD Loop'));
  await until('control release',async () => rpc('tdd.focus',{sessionId,operationId:randomUUID(),input:{file}}).catch(error=>{if(error.code!=='RESOURCE_BUSY')throw error;}));
  await tdd('cycle','--sync','none');
  const after = await status();
  assert.equal(after.generation,generation);
  assert.equal(after.tdd.driverConnections,1);
  assert.equal(after.tdd.lastResult.status,'green');
  console.log('Confirmed takeover and resumed green cycle on same TDD runtime');
  await tdd('stop','--keep-app-alive');
}
