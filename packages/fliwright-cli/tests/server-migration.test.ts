import { expect, it } from 'vitest';
import { capabilities, isDomain, isolatedKinds } from '@fliwright/protocol';
import { createRegistry } from '../src/index.js';

it('requires every CLI execution route to have a negotiated domain or task capability', () => {
  const adapters = new Set(['schema', 'record', 'recording.finish', 'explore.start','explore.replay','explore.pause','explore.resume','explore.stop','explore.status']);
  // These commands manage local launch agents independently of the project server.
  for (const service of ['cloud', 'worker']) {
    for (const action of ['start', 'status', 'stop']) adapters.add(service + '.' + action);
  }
  // Lifecycle commands use dedicated, strictly typed RPCs instead of the generic domain envelope.
  for (const path of ['app.configurations', 'app.list', 'app.launch', 'app.hot-reload', 'app.hot-restart', 'app.stop']) {
    expect(capabilities).toContain(path.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase()));
    adapters.add(path);
  }
  const missing = [...createRegistry().definitions.keys()].filter(path => !adapters.has(path) && !/^(server|session)\./.test(path) && !isDomain(path) && !(isolatedKinds as readonly string[]).includes(path));
  expect(missing).toEqual([]);
});
