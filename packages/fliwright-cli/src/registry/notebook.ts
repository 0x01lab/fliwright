import { resolve } from 'node:path';
import { z } from 'zod';
import type { CommandRegistry } from '../CommandRegistry.js';

const text = z.string().trim().min(1);
const scope = { revision: text, scenario: text };

// The bundled Skill and the CLI use the same local file format and writer.
export function registerNotebook(registry: CommandRegistry) {
  function add<Shape extends z.ZodRawShape>(name: string, description: string, shape: Shape, writes = false) {
    registry.add({
      path: 'explore.notebook.' + name, description,
      input: z.object({ directory: text.describe('Local exploration directory'), ...shape }),
      effects: writes ? ['local-discovery-evidence'] : [],
      async execute(input, { cwd }) {
        const moduleUrl = new URL('../../dist/skills/fliwright-exploration/scripts/map.mjs', import.meta.url);
        const { notebook } = await import(moduleUrl.href);
        const { directory, ...record } = input;
        const paths = Object.fromEntries(Object.entries(record).map(([key, value]) =>
          [key, (key === 'plan' || key === 'image') && typeof value === 'string' ? resolve(cwd, value) : value]));
        return notebook(resolve(cwd, directory), name, paths);
      },
    });
  }
  add('init', 'Start a local map from explore plan JSON', { plan: text, scenario: text }, true);
  add('status', 'Read recorded progress and pending routes', {});
  add('graph', 'Read the directed page graph or all incoming and outgoing edges of a location', {
    location: text.optional(),
    resource: text.optional().describe('Focus on a graph ID such as resource:case1 or visit:v1'),
    depth: z.number().int().nonnegative().optional().describe('Resource hops in both directions from a page or resource, default 2'),
  });
  add('resource', 'Attach a resource to pages, transitions, visits, screenshots or other resources', {
    ...scope, id: text.describe('Local key, e.g. case1'), kind: text.describe('Resource kind, e.g. test, model, mock, api or run'),
    ref: text.describe('Project-relative reference or stable identifier'), title: text.optional(),
    relation: text.describe('Directed relation from this resource to every target'),
    target: z.array(text).min(1).describe('Repeat for each target node ID from graph, e.g. page:/home'),
  }, true);
  add('link', 'Declare a directed relation without recording a visit', {
    ...scope, kind: z.enum(['navigation', 'requires']),
    from: text.describe('Source location'), to: text.describe('Destination or prerequisite location'),
    action: text.describe('Navigation action or prerequisite description'),
  }, true);
  add('visit', 'Record an observed screen without executing the action', {
    ...scope, id: text, start: z.boolean().optional(), from: text.optional(), location: text,
    title: text, action: text, image: text, issue: text.optional(),
    transition: z.enum(['navigate', 'observe', 'reset']).optional()
      .describe('Defaults to navigate for location changes and observe for the same location. Omit at session start.'),
  }, true);
  add('block', 'Record why specific routes were skipped', { ...scope, locations: z.array(text).min(1), reason: text }, true);
  add('path', 'Read observed steps from the session start through a visit', { id: text });
  add('report', 'Verify local screenshots and generate an offline HTML map', {}, true);
}
