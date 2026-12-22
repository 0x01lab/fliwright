import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { connectServer, openProject } from '@fliwright/client';
import { resolveFliwrightProjectRoot } from '@fliwright/core';
import { projectWrites, type Domain, type Params } from '@fliwright/protocol';
import type { CommandContext } from '../../CommandRegistry.js';
import { inspectionOutput } from '../../InspectionOutput.js';
import { cliFailure, connectSharedServer } from './client.js';
import { readBytes } from './capture.js';

export async function sharedOperation(method: Domain, input: Params, context: CommandContext, entry?: string) {
  context.signal.throwIfAborted();
  const { client } = (await (entry ? connectServer(entry, undefined, true, method) : connectSharedServer(undefined, true, method)).catch(cliFailure))!;
  const { session: sessionId, requestId: operationId, cwd, signal } = context;
  try {
    const source = method === 'app.source-map' || (input.mode === 'whitebox' && input.trustProject === true);
    const projectHandle = await openProject(client, resolveFliwrightProjectRoot(cwd), source ? 'whitebox' : 'blackbox',
      ['observe','execute','control', ...(source ? ['whitebox' as const] : []), ...(projectWrites.has(method) ? ['write' as const] : [])], method);
    const abort = () => {
      if (sessionId) void client.call('operation.cancel', { projectHandle, sessionId, operationId: randomUUID(), targetOperationId: operationId }, 2000).catch(() => {}).finally(() => client.close());
      else client.close();
    };
    signal.throwIfAborted();
    signal.addEventListener('abort', abort, { once: true });
    try {
      const result = await client.call<Params>(method, { projectHandle, sessionId, operationId, input }, 210000);
      if (method !== 'app.screenshot') return result;
      const bytes = await readBytes(client, projectHandle, String(result.artifactRef));
      const output = await inspectionOutput({ cwd, output: input.output as string | undefined }, 'screenshot');
      await mkdir(dirname(output), { recursive: true });
      await writeFile(output, bytes);
      if (result.capture) await writeFile(output + '.capture.json', JSON.stringify(result.capture), { mode: 0o600 });
      else await rm(output + '.capture.json', { force: true });
      return { path: output, bytes: bytes.length, capture: result.capture };
    } finally { signal.removeEventListener('abort', abort); }
  } catch (error) { signal.throwIfAborted(); cliFailure(error); }
  finally { client.close(); }
}

export async function sharedProfile<T>(cwd: string, vmUrl: string, method: import('@fliwright/protocol').ProfileMethod, input: Params, entry?: string) {
  const { client } = (await (entry ? connectServer(entry) : connectSharedServer()).catch(cliFailure))!;
  try {
    const projectHandle = await openProject(client, resolveFliwrightProjectRoot(cwd), 'blackbox', ['observe','execute','control'], method);
    const { sessionId } = await client.call<{ sessionId: string }>('session.open', { projectHandle, operationId: randomUUID(), target: { vmUrl } });
    try {
      const read = ['ws.calls','ws.rules','mock.routes','form.analyze'].includes(method);
      return await client.call<T>(method, { ...input, projectHandle, sessionId, ...(!read && { operationId: randomUUID() }) }, 90000);
    } finally {
      await client.call('session.detach', { projectHandle, sessionId }).catch(() => {});
    }
  } finally { client.close(); }
}
