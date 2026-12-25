import { z } from 'zod';
import { RpcError } from '@fliwright/protocol';
import type { CommandRegistry } from '../CommandRegistry.js';
import { withProject } from '../session/shared/client.js';

export function registerApps(registry: CommandRegistry) {
  registry.add({ path: 'app.configurations', description: 'List Dart launch configurations in .vscode/launch.json',
    effects: [], input: z.object({}), execute: (_, context) => withProject(context, 'blackbox', ['readStatic'],
      'List launch configurations', (client, projectHandle) => client.call('app.configurations', { projectHandle })) });
  registry.add({ path: 'app.launch', description: 'Start a Flutter app on a device through the shared server', effects: ['app-launch'],
    input: z.object({ deviceId: z.string().min(1), configuration: z.string().min(1) }),
    execute: (input, context) => withProject(context, 'blackbox', ['execute'], 'Launch Flutter app', (client, projectHandle) =>
      client.call('app.launch', { projectHandle, operationId: context.requestId, ...input })) });
  registry.add({ path: 'app.list', description: 'List or watch managed Flutter apps and build stages', effects: [],
    input: z.object({ watch: z.boolean().optional() }),
    execute: ({ watch }, context) => withProject(context, 'blackbox', ['observe'], 'Watch Flutter apps', async (client, projectHandle) => {
      if (!watch || !context.waitForInterrupt) return client.call('app.list', { projectHandle });
      const emit = (update: object) => context.onOutput?.(JSON.stringify(update) + '\n');
      client.on('app.event', ({ run }) => emit(run));
      emit(await client.call('app.subscribe', { projectHandle }));
      await Promise.race([context.waitForInterrupt(context.signal), new Promise<never>((_, reject) => {
        client.once('disconnect', () => reject(new RpcError('SERVER_DISCONNECTED')));
      })]);
      return client.call('app.list', { projectHandle });
    }) });
  for (const [action, method] of [['hot-reload', 'app.hotReload'], ['hot-restart', 'app.hotRestart'], ['stop', 'app.stop']] as const) {
    registry.add({ path: 'app.' + action, description: action + ' a managed Flutter app', effects: ['app-control'],
      input: z.object({ runId: z.string().min(1) }),
      execute: ({ runId }, context) => withProject(context, 'blackbox', ['execute', 'control'], method, (client, projectHandle) =>
        client.call(method, { projectHandle, operationId: context.requestId, runId }, 65000)) });
  }
}
