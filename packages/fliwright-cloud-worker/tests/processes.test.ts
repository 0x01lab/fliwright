import { afterEach, expect, it, vi } from 'vitest';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, appendFileSync, existsSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { stopOwnedProcesses, createLogTail, spawnExecution } from '../src/processes.js';
import type { ExecutionLease } from '@fliwright/cloud-protocol';
import { ManagedAppLifecycle } from '@fliwright/core';
import { catalogId, createCatalogWorkspace, workspaceIdentity } from './fixtures/catalog-workspace.js';
const cleanup: Array<() => void> = [];
it('streams bounded new diagnostics and redacts credentials and VM endpoints', () => {
  const root = mkdtempSync(join(tmpdir(), 'cloud-log-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const tail = createLogTail(root, ['worker-secret']);
  expect(tail()).toBeUndefined();
  writeFileSync(
    join(root, 'commands.log'),
    'x'.repeat(10000) +
      '\nAuthorization: Bearer private-token\nworker-secret\nhttp://127.0.0.1:1234/vm-token=/\n',
  );
  const first = tail()!;
  expect(first.length).toBeLessThanOrEqual(3000);
  expect(first).not.toMatch(/private-token|worker-secret|vm-token/);
  expect(tail()).toBeUndefined();
  appendFileSync(join(root, 'commands.log'), 'new diagnostic\n');
  expect(tail()).toContain('new diagnostic');
  writeFileSync(join(root, 'executor.log'), 'test output');
  expect(tail()).toContain('test output');
});
afterEach(() =>
  cleanup
    .splice(0)
    .reverse()
    .forEach((f) => f()),
);
it.skipIf(process.platform !== 'darwin' && process.platform !== 'linux')(
  'clears a reset journal from before host boot when its PID belongs to an inaccessible group',
  async () => {
    const root = mkdtempSync(join(tmpdir(), 'cloud-stale-reset-'));
    cleanup.push(() => rmSync(root, { recursive: true, force: true }));
    const journal = join(root, 'process.json');
    const pid = 481;
    writeFileSync(journal, JSON.stringify({ pid, start: 'Thu Dec  3 18:13:47 2026' }));
    utimesSync(journal, 1, 1);
    const denied = Object.assign(new Error('kill EPERM'), { code: 'EPERM' });
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => { throw denied; });
    cleanup.push(() => kill.mockRestore());

    await stopOwnedProcesses(root);
    expect(existsSync(journal)).toBe(false);
    expect(kill.mock.calls.every(([target, signal]) => target === -pid && signal === 0)).toBe(true);

    writeFileSync(journal, JSON.stringify({ pid, start: 'unverified current-boot process' }));
    await expect(stopOwnedProcesses(root)).rejects.toBe(denied);
    expect(existsSync(journal)).toBe(true);
  },
);
it.skipIf(process.platform === 'win32')(
  'stops the owned group and refuses a reused process identity',
  async () => {
    const root = mkdtempSync(join(tmpdir(), 'cloud-process-'));
    cleanup.push(() => rmSync(root, { recursive: true, force: true }));
    const child = spawn(
      process.execPath,
      [
        '--input-type=module',
        '--eval',
        `process.send({ready:true});setInterval(()=>{},1000);`,
      ],
      { detached: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] },
    );
    cleanup.push(() => {
      try {
        process.kill(-child.pid!, 'SIGKILL');
      } catch {}
    });
    await new Promise<void>((resolve, reject) => {
      child.once('message', () => resolve());
      child.once('error', reject);
    });
    const start = execFileSync(
      'ps',
      ['-o', 'lstart=', '-p', String(child.pid)],
      { encoding: 'utf8' },
    ).trim();
    writeFileSync(
      join(root, 'process.json'),
      JSON.stringify({ pid: child.pid, start: 'different process' }),
    );
    await expect(stopOwnedProcesses(root)).rejects.toThrow(
      /identity|ambiguous/i,
    );
    expect(() => process.kill(child.pid!, 0)).not.toThrow();
    writeFileSync(
      join(root, 'process.json'),
      JSON.stringify({ pid: child.pid, start }),
    );
    await stopOwnedProcesses(root);
    expect(() => process.kill(child.pid!, 0)).toThrow();
    expect(existsSync(join(root, 'process.json'))).toBe(false);
  },
);

it('passes the private native grant to a real executor which requests fresh endpoints directly from the retained owner', async () => {
  const root = mkdtempSync(join(tmpdir(), 'worker-native-ipc-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const entry = join(root, 'child.mjs'), resultPath = join(root, 'result.json');
  const project = createCatalogWorkspace(root, 'app');
  writeFileSync(entry, `
    import {writeFileSync} from 'node:fs';
    import {prepareManagedAppAttempt} from ${JSON.stringify(import.meta.resolve('@fliwright/core'))};
    process.on('message', async message=>{
      if(message.go)process.send({nativeOwnership:{id:'request',project:${JSON.stringify(project)}}});
      if(message.nativeOwnershipReply){
        const r=message.nativeOwnershipReply;
        const first=await prepareManagedAppAttempt(r.grant.managedAppControl,{attemptKey:'first'});
        const retry=await prepareManagedAppAttempt(r.grant.managedAppControl,{attemptKey:'retry'});
        writeFileSync(${JSON.stringify(resultPath)},JSON.stringify({verdict:r.ok&&r.grant?.delegation?.token===${JSON.stringify('b'.repeat(64))}&&first.url!==retry.url&&first.generation!==retry.generation?'passed':'failed'}));
        process.exit(0);
      }
    });
  `);
  const requests: string[] = [];
  const lifecycle = new ManagedAppLifecycle({ async prepare(request) {
    requests.push(request.attemptKey); return { url: `ws://127.0.0.1:${1234 + requests.length}/auth=/ws` };
  } });
  const managedAppControl = await lifecycle.start();
  const lease = { request: { catalogId, configRevision: workspaceIdentity.configRevision, input: { projectId: 'app', commit: workspaceIdentity.commit }, target: { projectPath: 'app' } } } as ExecutionLease;
  try {
  const result = await spawnExecution(lease, root, new AbortController().signal, () => {}, {
    mainFile: entry, catalogRoot: root, flutterBin: 'flutter', resetCommands: [],
    prepareNative: async selected => {
      expect(selected).toBe(project);
      return { delegation: { rootDir: '/lease', key: 'a'.repeat(64), token: 'b'.repeat(64) }, managedAppControl };
    },
  });
  expect(result.verdict).toBe('passed');
  const { readFileSync } = await import('node:fs');
  expect(readFileSync(join(root, 'job.json'), 'utf8')).not.toContain('b'.repeat(64));
  expect(readFileSync(join(root, 'job.json'), 'utf8')).not.toContain(managedAppControl.token);
  expect(readFileSync(resultPath, 'utf8')).not.toContain(managedAppControl.token);
  expect(requests).toEqual(['first', 'retry']);
  } finally { await lifecycle.dispose(); }
}, 15000);

it('routes real executor attempt preparation through the retained supervisor and cancels before allowing reuse', async () => {
  const root = mkdtempSync(join(tmpdir(), 'worker-native-preparation-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const entry = join(root, 'child.mjs'), resultPath = join(root, 'result.json');
  const project = createCatalogWorkspace(root, 'app');
  writeFileSync(entry, `
    import {writeFileSync,watch} from 'node:fs';
    const project=${JSON.stringify(project)};
    const watcher=watch(${JSON.stringify(root)},(_event,name)=>{
      if(name==='preparation-entered'){
        watcher.close();
        process.send({nativePreparationCancel:{id:'cancelled'}});
      }
    });
    process.on('message', message=>{
      if(message.go)process.send({nativePreparation:{id:'first',project,request:{attemptKey:'first'}}});
      const reply=message.nativePreparationReply;
      if(reply?.id==='first'&&reply.ok){
        process.send({nativePreparation:{id:'cancelled',project,request:{attemptKey:'cancelled'}}});
      }
      if(reply?.id==='cancelled')process.send({nativePreparation:{id:'late',project,request:{attemptKey:'late'}}});
      if(reply?.id==='late'){
        writeFileSync(${JSON.stringify(resultPath)},JSON.stringify({verdict:reply.ok?'failed':'passed'}));
        process.exit(0);
      }
    });
  `);
  const calls: string[] = [];
  // The child cannot forge a successful preparation response; it only sends an identity.
  const result = await spawnExecution({ request: { catalogId, configRevision: workspaceIdentity.configRevision, input: { projectId: 'app', commit: workspaceIdentity.commit }, target: { projectPath: 'app' } } } as ExecutionLease, root,
    new AbortController().signal, () => {}, {
      mainFile: entry, catalogRoot: root, flutterBin: 'flutter', resetCommands: [],
      prepareNativeAttempt: async (selected, request, signal) => {
        expect(selected).toBe(project); calls.push(request.attemptKey);
        if (request.attemptKey === 'cancelled') {
          await new Promise<void>(resolve => {
            signal.addEventListener('abort', () => { calls.push('stopped'); resolve(); }, { once: true });
            signal.throwIfAborted();
            writeFileSync(join(root, 'preparation-entered'), 'ready');
          });
        }
      },
    });
  expect(result.verdict).toBe('passed');
  expect(calls).toEqual(['first', 'cancelled', 'stopped']);
}, 15000);
it.skipIf(process.platform === 'win32')(
  'lets the executor persist cancellation evidence before terminating the group',
  async () => {
    const root = mkdtempSync(join(tmpdir(), 'cloud-graceful-'));
    cleanup.push(() => rmSync(root, { recursive: true, force: true }));
    const marker = join(root, 'partial.json');
    const child = spawn(
      process.execPath,
      [
        '--input-type=module',
        '--eval',
        `
    import {spawn} from 'node:child_process';import {writeFileSync} from 'node:fs';
    const runner=spawn(process.execPath,['--input-type=module','--eval',"process.on('SIGTERM',()=>process.exit(99));process.on('message',()=>process.exit(42));process.send({ready:true});setInterval(()=>{},1000);"],{stdio:['ignore','ignore','ignore','ipc']});
    process.on('SIGTERM',()=>{runner.once('exit',(code)=>{writeFileSync(${JSON.stringify(marker)},JSON.stringify({code}));process.exit(0);});runner.send({abort:true});});
    runner.once('message',()=>process.send({ready:true}));setInterval(()=>{},1000);
  `,
      ],
      { detached: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] },
    );
    cleanup.push(() => {
      try {
        process.kill(-child.pid!, 'SIGKILL');
      } catch {}
    });
    await new Promise<void>((resolve, reject) => {
      child.once('message', () => resolve());
      child.once('error', reject);
    });
    const start = execFileSync(
      'ps',
      ['-o', 'lstart=', '-p', String(child.pid)],
      { encoding: 'utf8' },
    ).trim();
    writeFileSync(
      join(root, 'process.json'),
      JSON.stringify({ pid: child.pid, start }),
    );
    await stopOwnedProcesses(root);
    expect(
      JSON.parse((await import('node:fs')).readFileSync(marker, 'utf8')).code,
    ).toBe(42);
  },
);

it('waits for a short-lived process group to drain after its executor exits without signalling an unidentified group', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cloud-draining-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const { pid } = spawnSync(process.execPath, ['-e', '']);
  const journal = join(root, 'process.json');
  writeFileSync(journal, JSON.stringify({ pid, start: 'exited leader' }));
  let probes = 0;
  const kill = vi.spyOn(process, 'kill').mockImplementation((target, signal) => {
    if (target !== -pid || signal !== 0) throw new Error('Unexpected signal');
    if (++probes <= 2) return true;
    throw Object.assign(new Error('group drained'), { code: 'ESRCH' });
  });
  cleanup.push(() => kill.mockRestore());
  await stopOwnedProcesses(root);
  expect(kill.mock.calls).toEqual([[-pid, 0], [-pid, 0], [-pid, 0]]);
  expect(existsSync(journal)).toBe(false);
});

it('confirms group disappearance after a transient EPERM without sending a termination signal', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cloud-exiting-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const journal = join(root, 'process.json');
  const pid = 481;
  writeFileSync(journal, JSON.stringify({ pid, start: 'exited leader' }));
  let probes = 0;
  const kill = vi.spyOn(process, 'kill').mockImplementation(() => {
    throw Object.assign(new Error('probe'), { code: ++probes < 3 ? 'EPERM' : 'ESRCH' });
  });
  cleanup.push(() => kill.mockRestore());
  await stopOwnedProcesses(root);
  expect(kill.mock.calls).toEqual([[-pid, 0], [-pid, 0], [-pid, 0]]);
  expect(existsSync(journal)).toBe(false);
});

it.skipIf(process.platform === 'win32')('waits for confirmed group exit when a probe gets EPERM after SIGTERM', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cloud-terminating-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const journal = join(root, 'process.json');
  const pid = process.pid;
  const start = execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8' }).trim();
  writeFileSync(journal, JSON.stringify({ pid, start }));
  let probes = 0;
  const kill = vi.spyOn(process, 'kill').mockImplementation((target, signal) => {
    if (target === pid && signal === 'SIGTERM') return true;
    if (target !== -pid || signal !== 0) throw new Error('Unexpected signal');
    if (++probes === 1) return true;
    expect(existsSync(journal)).toBe(true);
    throw Object.assign(new Error('probe'), { code: probes === 2 ? 'EPERM' : 'ESRCH' });
  });
  cleanup.push(() => kill.mockRestore());
  await stopOwnedProcesses(root);
  expect(kill.mock.calls).toEqual([[-pid, 0], [pid, 'SIGTERM'], [-pid, 0], [-pid, 0]]);
  expect(existsSync(journal)).toBe(false);
});
