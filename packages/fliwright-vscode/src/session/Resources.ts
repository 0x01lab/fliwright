import * as vscode from 'vscode';
import { randomUUID } from 'node:crypto';
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectServer, openProject, type LocalClient } from '@fliwright/client';

async function withResources<T>(root: vscode.Uri, writing: boolean, action: (client: LocalClient, projectHandle:string) => Promise<T>) {
  const trusted = vscode.workspace.isTrusted !== false;

  if (writing && !trusted) throw new Error('Trust the workspace before changing project resources.');
  const entry = fileURLToPath(new URL(import.meta.url.endsWith('.ts')
    ? '../../../fliwright-cli/dist/session/shared/server.js' : './local/dist/session/server.js',import.meta.url));
  const {client} = (await connectServer(entry))!;
  try {
    const handle = await openProject(client, root.fsPath, 'blackbox', writing ? ['readStatic','execute','write']
      : trusted ? ['readStatic','execute'] : ['readStatic'], 'Project resources');
    return await action(client, handle);
  } finally { client.close(); }
}

export function resourceFiles(root:vscode.Uri, kind:string, scriptPatterns?:string[]) {
  return withResources(root,false,async (client,projectHandle) => {
    const {files} = await client.call<{files:{path:string; kind:string}[]}>('resources.list',{projectHandle,scriptPatterns});
    return files.filter(file=>file.kind===kind).map(file=>vscode.Uri.joinPath(root,file.path));
  });
}

export function writeResource(root:vscode.Uri, uri:vscode.Uri, value:unknown, revision:string|null = null) {
  if (vscode.workspace.textDocuments?.some(document=>document.isDirty && document.uri.fsPath===uri.fsPath)) {
    throw new Error('Save the open document before changing its rules.');
  }
  return withResources(root,true,(client,projectHandle)=>client.call('resources.write',{
    projectHandle,operationId:randomUUID(),path:relative(root.fsPath,uri.fsPath),revision,
    source:JSON.stringify(value,null,2)+'\n',
  }));
}
