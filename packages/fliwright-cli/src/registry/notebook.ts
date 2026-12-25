import { resolveFliwrightRuntimeRoot, readDiscoveryWorkspace, runAppMap } from '@fliwright/core';
import { lstat, readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { discoverDevice } from '../session/shared/sessions.js';
import { selectRunDevice } from '../RunPlatform.js';
import { z } from 'zod';
import type { CommandRegistry } from '../CommandRegistry.js';

const text = z.string().trim().min(1);
const scope = { revision: text, scenario: text };

// Notebook commands run in the shared Server, independently of any device session.
export function registerNotebook(registry: CommandRegistry) {
  const capture = () => import(new URL('../session/shared/notebook/capture.mjs', import.meta.url).href);
  const rootFor = (cwd: string) => join(resolveFliwrightRuntimeRoot({ projectRoot: cwd }), 'exploration');
  registry.add({
    path: 'explore.notebook.device', description: 'Pin the project map capture device for subsequent exploration batches',
    input: z.object({ deviceId: text }), effects: ['local-discovery-evidence'],
    async execute({ deviceId }, { cwd }) {
      const device = await discoverDevice(deviceId);
      if (!device) throw Error('CAPTURE_DEVICE_UNAVAILABLE');
      return (await capture()).configure(rootFor(cwd), { deviceId, deviceName: device.name, platform: device.platform, osVersion: device.osVersion });
    },
  });
  registry.add({
    path: 'explore.notebook.list', description: 'Find local project notebooks, newest first',
    input: z.object({}), effects: [],
    async execute(_, { cwd }) {
      const root = rootFor(cwd);
      const captureProfile = await (await capture()).profile(root);
      const items: { directory: string; updatedAt: number }[] = [];
      const stat = (path: string) => lstat(path).catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return undefined;
      });
      if ((await stat(root))?.isDirectory()) {
        for (const entry of await readdir(root, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          const directory = join(root, entry.name);
          const file = await stat(join(directory, 'map.json'));
          if (file?.isFile()) items.push({ directory, updatedAt: file.mtimeMs });
        }
      }
      return { root, captureProfile, items: items.sort((a, b) => b.updatedAt - a.updatedAt || a.directory.localeCompare(b.directory)) };
    },
  });

  function add<Shape extends z.ZodRawShape>(name: string, description: string, shape: Shape, writes = false) {
    registry.add({
      path: 'explore.notebook.' + name, description,
      input: z.object({ directory: text.describe('Local exploration directory'), ...shape }),
      effects: writes ? ['local-discovery-evidence'] : [],
      async execute(input, { cwd }) {
        const moduleUrl = new URL('../session/shared/notebook/map.mjs', import.meta.url);
        const { notebook } = await import(moduleUrl.href);
        const { directory, ...record } = input;
        const paths = Object.fromEntries(Object.entries(record).map(([key, value]) =>
          [key, (key === 'plan' || key === 'image') && typeof value === 'string' ? resolve(cwd, value) : value]));
        const root = rootFor(cwd);
        const dir = resolve(cwd, directory);
        if (name === 'init') {
          const { version } = await readDiscoveryWorkspace(cwd);
          if (version.kind === 'git') Object.assign(paths, { commit: version.commit ?? undefined, ref: version.ref ?? undefined });
          const pinned = await (await capture()).profile(root);
          if (pinned) {
            const device = await discoverDevice(pinned.deviceId);
            if (!device || device.name !== pinned.deviceName || device.platform !== pinned.platform || device.osVersion !== pinned.osVersion) throw Error('CAPTURE_DEVICE_UNAVAILABLE');
            if (device.state === 'shutdown') await selectRunDevice(device.platform, pinned.deviceId);
            else if (device.state !== 'online') throw Error('CAPTURE_DEVICE_UNAVAILABLE');
          }
        }
        const result = await notebook(dir, name, paths, root);
        if (name === 'visit' && dirname(dir) === root) {
          // The visit has committed. Never ask the caller to repeat it if indexing fails.
          try { await runAppMap(cwd, { command: 'summary' }); }
          catch { return { ...result, mapWarning: 'Visit saved. The next map refresh will retry indexing.' }; }
        }
        return result;
      },
    });
  }
  add('init', 'Start an empty agent map or seed from a source plan', { plan: text.optional(), scenario: text }, true);
  add('discover', 'Register a pending page without claiming a visit', { ...scope, location: text }, true);
  add('events', 'Read committed exploration events after a sequence number', { after: z.number().int().nonnegative().optional() });
  add('control', 'Pause, resume, stop or complete an exploration', {
    ...scope, action: z.enum(['pause', 'resume', 'stop', 'complete']),
    branchSequence: z.number().int().nonnegative().optional().describe('Last observed event sequence for automatic branch pauses'),
  }, true);
  add('status', 'Read recorded progress and pending routes', {});
  add('graph', 'Read the directed page graph or all incoming and outgoing edges of a location', {
    location: text.optional(),
    latest: z.boolean().optional().describe('Project latest compatible previews across notebook batches'),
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
  add('focus', 'Show the current exploration target in Studio or clear it', { ...scope, location: text.optional() }, true);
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
