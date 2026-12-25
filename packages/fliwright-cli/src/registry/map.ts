import { resolve } from 'node:path';
import { indexDiscoverySource, sourceImpact, resolveFliwrightProjectRoot, runAppMap, type AppMapRequest } from '@fliwright/core';
import { z } from 'zod';
import { CliError, type CommandRegistry } from '../CommandRegistry.js';
import { checkedAccess, discoveryFlags, discoveryWorkspace, optionalAccess } from '../commands/discovery-access.js';
import { appDiscoverCommand } from '../commands/app-discover.js';
import type { AppSessionDeps } from '../capabilities/session.js';

const text = z.string().min(1);
const changes = z.array(text).min(1);
const optionalAccessSchema = z.object(optionalAccess);
const flag = z.boolean().optional();

export function registerMap(registry: CommandRegistry, deps?: AppSessionDeps) {
  registry.add({ path: 'discover.index', description: 'Index Dart source candidates in a trusted project',
    input: z.object({ ...discoveryFlags, buildId: text.optional() }), effects: ['whitebox-source-analysis'],
    async execute(input, { cwd, signal }) {
      const workspace = await discoveryWorkspace(cwd, checkedAccess(input, true), signal);
      return indexDiscoverySource(workspace, input.buildId, signal);
    } });
  registry.add({ path: 'map.impact', description: 'Suggest reviews from committed Dart source changes',
    input: z.object({ ...discoveryFlags, base: text }), effects: ['whitebox-source-analysis'],
    async execute(input, { cwd, signal }) {
      const workspace = await discoveryWorkspace(cwd, checkedAccess(input, true), signal);
      return sourceImpact(workspace, input.base, signal);
    } });
  registry.add({ path: 'map.refresh', description: 'Observe the current Flutter surface without navigating', needsApp: true,
    input: z.object({ vmUrl: text.optional(), surface: text.optional(), buildId: text.optional(), scenarioId: text.optional(), stateId: text.optional() }),
    effects: ['local-discovery-evidence', 'local-discovery-overlay'], async execute(input, context) {
      const result = await appDiscoverCommand({ ...input, mode: 'blackbox', cwd: context.cwd, signal: context.signal }, deps);
      const surfaces = [...new Set(result.views.flatMap(view => view.targets.filter(target => target.identityStatus === 'stable').map(target => target.surfaceId)))];
      const reached = input.surface ? surfaces.includes(input.surface) : surfaces.length > 0;
      return { surfaces, reached, ...(!reached && { reason: 'surface-not-observed' }), overlay: result.overlay };
    } });
  function add<Shape extends z.ZodRawShape>(name: string, description: string, shape: Shape,
    request: (input: z.infer<z.ZodObject<Shape>>, cwd: string) => AppMapRequest, effects: string[] = []) {
    registry.add({ path: `map.${name}`, description, input: z.object(shape), effects,
      async execute(input, { cwd, signal }) {
        const access = 'mode' in shape ? checkedAccess(optionalAccessSchema.parse(input)) : undefined;
        const result = await runAppMap(resolveFliwrightProjectRoot(cwd), request(input, cwd), signal, access);
        if ('status' in result && result.status === 'blocked' && 'reason' in result) {
          throw new CliError('MAP_REVIEW_BLOCKED', String(result.reason), 4, result);
        }
        return result;
      } });
  }
  const report = { ...optionalAccess, buildId: text.optional(), scenarios: z.array(text).min(1).optional(),
    surface: text.optional(), target: text.optional(), basis: text.optional() };
  add('status', 'Inspect working map, Git and local evidence', report, input => ({ command: 'status', ...input }));
  add('coverage', 'Report coverage by build, scenario set and catalog', report, input => ({ command: 'coverage', ...input }));
  add('evidence', 'Read one local observation or trace', { ...optionalAccess, evidenceId: text }, input => ({ command: 'evidence', ...input }));
  add('summary', 'Count projected map entities and evidence', optionalAccess, () => ({ command: 'summary' }));
  add('surfaces', 'List known surfaces by stable identity', optionalAccess, () => ({ command: 'surfaces' }));
  add('changes', 'List local proposals and dependencies', optionalAccess, () => ({ command: 'changes' }));
  add('rebuild', 'Rebuild the local projection from evidence', { ...optionalAccess, trace: text.optional() }, ({ trace }, cwd) =>
    ({ command: 'rebuild', trace: trace && resolve(cwd, trace) }), ['local-discovery-overlay', 'local-discovery-evidence']);
  add('path', 'Find a path supported by local observations', { ...optionalAccess, from: text, to: text, buildId: text.optional(), scenarioId: text.optional() },
    input => ({ command: 'path', ...input }));
  add('history', 'Inspect local Git history by surface ID', { surface: text }, ({ surface }) => ({ command: 'history', surface }));
  add('diff', 'Compare working or committed map definitions', { from: text.optional(), to: text.optional(), base: text.optional(), head: text.optional() },
    ({ from, to, base, head }) => {
      if (base && !from && !to) return { command: 'diff', comparison: { base, head: head ?? 'HEAD' } };
      if (from && to && !base && !head) return { command: 'diff', comparison: { from, to } };
      if (base || head || from || to) throw new CliError('INVALID_INPUT', 'Use --base [--head] or --from and --to together.', 2);
      return { command: 'diff' };
    });
  add('discard', 'Discard local proposals without deleting evidence', { change: changes }, ({ change }) =>
    ({ command: 'discard', selection: change }), ['local-discovery-overlay']);
  add('apply', 'Preview changes or approve one exact preview', { change: changes.optional(), dryRun: flag, preview: text.optional(), approve: flag, confirmRetirement: flag },
    ({ change, dryRun, preview, approve, confirmRetirement }) => {
      if (change && dryRun && !preview && !approve) return { command: 'preview', selection: change, confirmRetirement };
      if (preview && !change && !dryRun && !confirmRetirement) return { command: 'approve', previewId: preview, approved: approve === true };
      throw new CliError('INVALID_INPUT', 'Use --change <id> --dry-run or --preview <id> --approve.', 2);
    }, ['local-discovery-overlay', 'project-files']);
}
