import { z } from 'zod';
import { CliError, type CommandRegistry } from '../CommandRegistry.js';
import { manageService } from '../commands/services.js';

const cloud = z.object({
  port: z.number().int().min(1).max(65535).optional().describe('Initial loopback port (default 4780)'),
  gitlab: z.string().max(253).regex(/^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z][a-z\d-]*[a-z\d]$/i)
    .refine(host => !/\.(?:local|localhost)$/i.test(host)).optional().describe('Initial GitLab repository hostname'),
});
const worker = z.object({
  server: z.string().url().refine(value => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
      && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash;
  }).optional().describe('Cloud origin for first pairing'),
  codeStdin: z.boolean().optional().describe('Read a one-time pairing code from stdin'),
});
export function registerServices(registry: CommandRegistry) {
  for (const role of ['cloud', 'worker'] as const) for (const action of ['start', 'status', 'stop'] as const) {
    registry.add({
      path: `${role}.${action}`, description: `${action} the managed Fliwright ${role} on macOS`,
      effects: action === 'status' ? [] : action === 'start' ? ['npm-install', 'launch-agent'] : ['launch-agent'],
      input: action !== 'start' ? z.object({}) : role === 'cloud' ? cloud : worker,
      execute(input, context) {
        if (Boolean(input.server) !== Boolean(input.codeStdin)) throw new CliError('INVALID_INPUT', 'Use --server and --code-stdin together for first pairing.', 2);
        return manageService(role, action, input, context.signal);
      },
    });
  }
}
