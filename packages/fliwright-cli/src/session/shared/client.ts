import { connectServer, openProject, RpcError, serverDirectory, type LocalClient } from '@fliwright/client';
import { resolveFliwrightProjectRoot } from '@fliwright/core';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { Permission } from '@fliwright/protocol';
import { CliError, type CommandContext } from '../../CommandRegistry.js';

export function connectSharedServer(directory = serverDirectory(), start = true, method?: string) {
  const entry = import.meta.url.endsWith('.ts') ? '../../../dist/session/shared/server.js' : './server.js';
  return connectServer(fileURLToPath(new URL(entry, import.meta.url)), directory, start, method);
}
export function cliFailure(error: unknown): never {
  if (error instanceof RpcError) throw new CliError(error.code, error.code === 'INCOMPARABLE_COVERAGE' ? 'Incomparable coverage basis. Compare matching scenario and build selections.' : error.message, error.exitCode, error.details);
  throw error;
}
export async function manageServer(action: 'start' | 'status' | 'stop') {
  const connection = await connectSharedServer(serverDirectory(), action === 'start').catch(cliFailure);
  if (!connection) return { state: 'stopped' };
  const { client, hello } = connection;
  try {
    if (action !== 'stop') {
      const status = await client.call<{ instanceId: string; state: string; activeCount: number; retainedCount: number }>('server.status');
      const { protocolVersion, workerVersion, serverRevision, pid } = hello;
      return { ...status, protocolVersion, workerVersion, serverRevision, pid, upgradePending: connection.upgradePending,
        ...(action === 'start' && { endpoint: connection.endpoint }) };
    }
    await client.call('server.stop', { instanceId: hello.instanceId, operationId: randomUUID() });
    for (let n = 0; n < 100; n++) {
      await delay(30);
      const check = await connectSharedServer(serverDirectory(), false);
      if (!check) return { state: 'stopped', instanceId: hello.instanceId };
      check.client.close();
    }
    throw new RpcError('SERVER_UNAVAILABLE');
  } catch (error) { cliFailure(error); }
  finally { client.close(); }
}
export async function withProject<T>(context: CommandContext, mode: 'whitebox' | 'blackbox', permissions: Permission[],
  purpose: string, action: (client: LocalClient, projectHandle: string) => Promise<T>, entry?: string) {
  context.signal.throwIfAborted();
  const { client } = (await (entry ? connectServer(entry) : connectSharedServer()).catch(cliFailure))!;
  const abort = () => client.close();
  context.signal.addEventListener('abort', abort, { once: true });
  try {
    if (mode === 'whitebox') permissions.push('whitebox');
    const handle = await openProject(client, resolveFliwrightProjectRoot(context.cwd), mode, permissions, purpose);
    try { return await action(client, handle); }
    finally { await client.call('project.close', { projectHandle: handle }).catch(() => {}); }
  } catch (error) { context.signal.throwIfAborted(); cliFailure(error); }
  finally { context.signal.removeEventListener('abort', abort); client.close(); }
}
