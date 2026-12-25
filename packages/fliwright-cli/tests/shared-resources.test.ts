import { it, expect } from 'vitest';
import { join } from 'node:path';
import { mkdtemp, realpath, rm, writeFile, mkdir, symlink, readdir } from 'node:fs/promises';
import { openProject } from '@fliwright/client';
import { connectSharedServer } from '../dist/session/shared/client.js';

it('fences concurrent resource edits and keeps static scans inside the worktree', async () => {
  const root = await realpath(await mkdtemp('/tmp/fw-files-'));
  const cwd = join(root, 'app');
  const folder = '.fliwright/forms';
  const path = folder + '/login.json';
  await mkdir(join(cwd,folder),{recursive:true});
  await writeFile(join(cwd,'fliwright.config.ts'), 'throw new Error("static scan imported code")');
  const { client, hello } = (await connectSharedServer(root))!;
  const peer = (await connectSharedServer(root))!.client;
  try {
    const { projectHandle: viewer } = await client.call<any>('project.open',{path:cwd,mode:'blackbox',requestedPermissions:['readStatic']});
    const projectHandle = await openProject(client,cwd,'blackbox',['observe','execute','write'],'edit');
    const other = await openProject(peer,cwd,'blackbox',['observe','execute','write'],'edit');
    await expect(client.call('task.start',{projectHandle,kind:'proposal',requestKey:'private',input:{instruction:'edit',shareSource:true}})).rejects.toMatchObject({code:'TRUST_REQUIRED'});
    await expect(client.call('proposal.approve',{projectHandle,taskId:'missing',operationId:'approve',approved:true})).rejects.toMatchObject({code:'TASK_UNAVAILABLE'});
    const create = {projectHandle,operationId:'create',path,revision:null,source:'{"rules":[]}'};
    await expect(client.call('resources.write',{...create,projectHandle:viewer})).rejects.toMatchObject({code:'TRUST_REQUIRED'});
    const first = await client.call<any>('resources.write',create);
    expect(await client.call('resources.write',create)).toEqual(first);
    expect(await client.call('resources.list',{projectHandle:viewer})).toMatchObject({warnings:[],files:[{path,revision:first.revision}]});
    expect(await peer.call('resources.read',{projectHandle:other,path})).toMatchObject({source:create.source});
    const edit = {...create,revision:first.revision};
    const results = await Promise.allSettled([
      client.call('resources.write',{...edit,operationId:'left',source:'{"rules":[],"n":1}'}),
      peer.call('resources.write',{...edit,operationId:'right',projectHandle:other,source:'{"rules":[],"n":2}'}),
    ]);
    expect(results.filter(item=>item.status==='fulfilled')).toHaveLength(1);
    expect(results.find(item=>item.status==='rejected')).toMatchObject({reason:{code:'REVISION_CONFLICT'}});
    await mkdir(join(root,'outside'));
    await symlink(join(root,'outside'),join(cwd,folder,'link'));
    await expect(client.call('resources.write',{...create,path:folder+'/link/test.json',operationId:'link'})).rejects.toMatchObject({code:'OUTSIDE_PROJECT'});
    expect(await readdir(join(root,'outside'))).toEqual([]);
  } finally { peer.close(); client.close(); if (hello.pid) process.kill(hello.pid); await rm(root,{recursive:true,force:true}); }
},20000);
