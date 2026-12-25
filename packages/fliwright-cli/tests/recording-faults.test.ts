import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectServer, openProject } from '@fliwright/client';
import { expect, it } from 'vitest';

const cases = ['intent.json', 'capture.json', 'published', 'receipt', 'disk-full', 'gap', 'device-disconnected', 'storage-limit', 'revoked', 'damage', 'duration'];
it.skipIf(process.platform === 'win32').each(cases)('preserves recording outcome across %s', async fault => {
  const root = await realpath(await mkdtemp('/tmp/fw-fault-'));
  const vm = spawn(process.execPath, [fileURLToPath(new URL('./studio-robot-vm.mjs', import.meta.url))], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
  const endpoint = once(vm.stdout, 'data');
  const entry = join(root, 'server.mjs');
  const server = new URL('../dist/session/shared/server.js', import.meta.url);
  // Instrument only this test server's children. Stop at real atomic rename boundaries.
  await writeFile(entry, `process.env.NODE_OPTIONS = '--import=${new URL('./recording-fault.mjs',import.meta.url)}';
    process.env.RECORDING_FAULT = '${fault}'; await import('${server}');`);
  await writeFile(join(root, 'fliwright.config.ts'), 'export default {}');
  const { client, hello } = (await connectServer(entry, root))!;
  let sessionId: string | undefined;
  try {
    const permissions = ['observe', 'execute', 'control'];
    const observer = await openProject(client, root, 'blackbox', ['observe','execute','control'], 'observe');
    const { projectHandle } = await client.call<any>('project.open', { path: root, mode: 'blackbox', requestedPermissions: permissions });
    const { challengeId } = await client.call<any>('project.authorize', { projectHandle, permissions, purpose: 'record', operationId: 'authorize', expiresAt: new Date(Date.now()+60000).toISOString() });
    const { grantId } = await client.call<any>('project.confirm', { projectHandle, challengeId, approved: true, operationId: 'grant' });
    const input = { vmUrl: JSON.parse(String((await endpoint)[0])).url, captureScreenshots: false, ...(fault === 'storage-limit' && {maxBytes:1}), ...(fault === 'duration' && {durationMs:100}) };
    const task = await client.call<any>('task.start', { projectHandle, kind:'recording', requestKey:'key', input });
    sessionId = task.sessionId;
    const ref = { taskId: task.taskId, runId: task.runId };
    const snapshot = () => client.call<any>('task.snapshot', { projectHandle: observer, ...ref });
    const finish = () => client.call<any>('recording.finish', { projectHandle, ...ref, expectedEpoch:1, operationId:'finish' });
    if (fault === 'gap') await writeFile(join(root,'gap'), '');
    if (fault === 'device-disconnected') vm.kill();
    else if (fault === 'revoked') {
      await client.call('project.revoke', { projectHandle, grantId, operationId:'revoke' });
      await expect(finish()).rejects.toMatchObject({ code:'INVALID_PROJECT_HANDLE' });
    } else if (!['storage-limit','duration'].includes(fault)) await finish().catch(() => {});
    if (['intent.json','capture.json'].includes(fault)) {
      await expect(finish()).rejects.toMatchObject({code:'OUTCOME_UNKNOWN'});
      await expect.poll(snapshot).toMatchObject({state:'lost', completeness:'partial', leaseState:fault === 'capture.json' ? 'released' : 'unknown'});
    } else if (['published','receipt','duration','damage'].includes(fault)) {
      await expect.poll(snapshot).toMatchObject({state:'completed',completeness:'complete',leaseState:'released'});
      if (fault !== 'duration') expect(await finish()).toEqual(await snapshot());
      if (fault === 'damage') {
        const records = join(root, 'recordings');
        await writeFile(join(records,(await readdir(records))[0],task.taskId,'capture.json'), '{}');
        await expect(finish()).rejects.toMatchObject({code:'OUTCOME_UNKNOWN'});
      }
    } else {
      await expect.poll(snapshot,{timeout:8000}).toMatchObject({state:fault === 'revoked' ? 'cancelled':'failed', completeness:'partial', leaseState:'released', reason:fault === 'gap' ? 'capture-partial' : fault});
      expect((await snapshot()).artifactRef).toBeUndefined();
    }
    expect(await readFile(join(root,'captures'),'utf8')).toBe(['intent.json','device-disconnected'].includes(fault) ? 'start\n' : 'start\nstop\n');
  } finally {
    if (sessionId) {
      const projectHandle = await openProject(client, root, 'blackbox', ['observe','execute','control'], 'cleanup');
      await client.call('session.close',{projectHandle, sessionId, operationId:'cleanup'}).catch(()=>{});
    }
    client.close(); vm.kill(); if (hello.pid) process.kill(hello.pid);
    await rm(root,{recursive:true,force:true});
  }
},20000);
