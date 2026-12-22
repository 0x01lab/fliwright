import { expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FliwrightDriver } from '@fliwright/core';
import { SharedRecording } from '../dist/run.js';
import { connectSharedServer } from '../dist/session/shared/client.js';
import { openProject } from '@fliwright/client';

const endpoint = process.env.FLIWRIGHT_RECORDING_FIXTURE_URL;
it.skipIf(!endpoint)('records a Flutter pointer, detaches the editor, observes and finishes from another process', async () => {
  const root = await realpath(await mkdtemp('/tmp/fw-frames-'));
  const cwd = join(root, 'app');
  const { mkdir } = await import('node:fs/promises');
  await mkdir(cwd);
  await writeFile(join(cwd,'fliwright.config.ts'), 'export default {}');
  const {client, hello} = (await connectSharedServer(root))!;
  const projectHandle = await openProject(client, cwd, 'blackbox', ['observe','execute','control'], 'fixture');
  const pointer = new FliwrightDriver();
  let editor: SharedRecording | undefined;
  const previous = process.env.FLIWRIGHT_SERVER_DIR;
  try {
    process.env.FLIWRIGHT_SERVER_DIR = root;
    await pointer.connect(endpoint!);
    const counter = pointer.page.getByKey('counter_value');
    const initial = (await counter.resolve()).text;
    expect(initial).toMatch(/^Count: \d+$/);
    editor = await SharedRecording.open(cwd,{vmUrl:endpoint, captureScreenshots:true});
    const {taskId,runId,sessionId} = editor.task;
    const ref = {projectHandle,taskId,runId};
    const {snapshot} = await client.call<any>('task.subscribe',ref);
    expect(snapshot.state).toBe('running');
    await pointer.page.getByKey('counter_increment').click();
    await expect.poll(async () => (await counter.resolve()).text).toBe(`Count: ${Number(initial!.split(' ')[1])+1}`);
    await expect.poll(() => client.call('task.snapshot',ref),{timeout:5000}).toMatchObject({operationCount:1});
    editor.close();
    await expect.poll(() => client.call('task.snapshot',ref)).toMatchObject({allowedActions:['task.claim']});
    const cli = fileURLToPath(new URL('../dist/index.js',import.meta.url));
    const {stdout} = await promisify(execFile)(process.execPath,[cli,'recording','finish','--task-id',taskId,'--cwd',cwd,'--json'],{env:{...process.env,FLIWRIGHT_SESSION:''}});
    const result = JSON.parse(stdout).data;
    expect(result).toMatchObject({taskId, state:'completed',leaseState:'released',operationCount:1});
    const review = await client.call<any>('recording.get',{projectHandle,recordingId:taskId});
    expect(review.recording.frames).toContainEqual(expect.objectContaining({operationIndex:0,status:'ready'}));
    expect(review.recording.operations[0].kind).toBe('tap');
    const flow = await client.call<any>('artifact.read',{projectHandle,artifactRef:result.artifactRef,offset:0,length:1048576});
    expect(Buffer.from(flow.base64,'base64').toString()).toContain('counter_increment');
    const reopened = await SharedRecording.open(cwd,taskId);
    try {
      await reopened.capture();
      const frameId = review.recording.frames.find((frame: {operationIndex:number}) => frame.operationIndex === 0).id;
      await reopened.update({frame:{frameId,included:false}});
      const next = await client.call<any>('recording.get',{projectHandle,recordingId:taskId});
      expect(next.flowRef).not.toBe(result.artifactRef);
      expect(next.recording.operations[0].status).toBe('ignored');
      const updated = await reopened.flow();
      expect(updated.equals(Buffer.from(flow.base64,'base64'))).toBe(false);
    } finally { reopened.close(); }
    await client.call('session.reconnect',{projectHandle,sessionId,operationId:'reconnect'});
  } finally {
    if (previous === undefined) delete process.env.FLIWRIGHT_SERVER_DIR; else process.env.FLIWRIGHT_SERVER_DIR = previous;
    await pointer.dispose();
    if (editor) {
      await editor.stop(true).catch(()=>{}); editor.close();
      await client.call('session.close',{projectHandle,sessionId:editor.task.sessionId,operationId:'cleanup',keepAppAlive:true}).catch(()=>{});
    }
    client.close(); if (hello.pid) process.kill(hello.pid);
    await rm(root,{recursive:true,force:true});
  }
},40000);
