import { readActivity, watchActivity, type ProjectActivity } from '@fliwright/client';
import { manageServer, withProject } from '../session/shared/client.js';
import { z } from 'zod';
import { CliError, type CommandRegistry } from '../CommandRegistry.js';

import { str, bool } from './finite.js';
export function registerSessions(registry: CommandRegistry) {
  for (const action of ['start', 'status', 'stop'] as const) registry.add({
    path: `server.${action}`, description: `Shared local server ${action}`, effects: action === 'status' ? [] : ['local-server'],
    input: z.object({}), execute: () => manageServer(action),
  });
  registry.add({
    path: 'server.activity', description: 'Inspect connected apps and recent test runs in this project', effects: [],
    input: z.object({watch: bool.describe('Stream changes until Ctrl+C (progress uses stderr with --json)')}),
    execute: ({watch}, context) => withProject(context, 'blackbox', ['observe', 'execute'], 'Observe project test activity', async (client, handle) => {
      if (!watch || !context.waitForInterrupt) return readActivity(client, [handle]);
      const stop = new AbortController();
      void context.waitForInterrupt(context.signal).then(() => stop.abort());
      let current: ProjectActivity | undefined;
      let previous = '';
      for await (const view of watchActivity(client, [handle], stop.signal)) {
        current = view;
        const line = JSON.stringify({ ...view, runs: view.runs.slice(0, 5) });
        if (line !== previous) context.onOutput?.(line + '\n');
        previous = line;
      }
      return current;
    }),
  });
  registry.add({ path: 'session.open', description: 'Reuse a project session or connect a Flutter app', effects: ['local-worker', 'app-connection'],
    input: z.object({ vmUrl: str, deviceId: str, target: str, config: str, projectId: str, flutterArgs: z.array(z.string()).optional(), scenario: str }),
    execute: (input, context) => {
      if (input.vmUrl && input.deviceId) throw new CliError('INVALID_INPUT', 'Choose vmUrl or deviceId.', 2);
      const { vmUrl = process.env.FLIWRIGHT_VM_URL ?? process.env.FLIWRIGHT_VM_SERVICE_URL, deviceId, ...options } = input;
      return withProject(context, 'blackbox', ['execute'], 'Open session', (client, projectHandle) => client.call('session.open', {
        projectHandle, operationId: context.requestId, target: deviceId ? { deviceId } : vmUrl ? { vmUrl } : context.session ? {sessionId:context.session} : undefined, options,
      }, 210000));
    } });
  registry.add({ path: 'session.list', description: 'Probe local project connection sessions', effects: [], input: z.object({}), execute: (_input, context) => withProject(context, 'blackbox', ['observe'], 'List sessions', async (client, projectHandle) => {
    const sessions: unknown[] = [];
    let cursor: string | undefined;
    do {
      const result = await client.call<{ items: unknown[]; nextCursor?: string }>('session.list', { projectHandle, cursor });
      sessions.push(...result.items);
      cursor = result.nextCursor;
    } while (cursor);
    return { sessions };
  }) });
  for (const type of ['status', 'close', 'reconnect', 'cancel'] as const) registry.add({
    path: `session.${type}`, description: `Connection session ${type}`, effects: type === 'status' ? [] : ['session-state'],
    input: z.object(type === 'cancel' ? { operationId: z.string().regex(/^[a-zA-Z0-9-]{1,64}$/) } : type === 'close' ? { keepAppAlive: bool } : type === 'status' ? { operationId: str } : {}), execute: (input, context) => {
      const session = context.session ?? process.env.FLIWRIGHT_SESSION;
      if (!session) throw new CliError('SESSION_REQUIRED', 'Pass --session or FLIWRIGHT_SESSION.', 2);
      return withProject(context, 'blackbox', type === 'status' ? (input.operationId ? ['observe', 'execute'] : ['observe']) : ['execute', 'control'], `Session ${type}`, (client, projectHandle) => {
        const ref = { projectHandle, sessionId: session };
        if (type === 'status') return client.call(input.operationId ? 'operation.get' : 'session.status', { ...ref, ...input });
        if (type === 'cancel') return client.call('operation.cancel', { ...ref, operationId: context.requestId, targetOperationId: input.operationId });
        return client.call(`session.${type}`, { ...ref, operationId: context.requestId, ...input });
      });
    },
  });
}
