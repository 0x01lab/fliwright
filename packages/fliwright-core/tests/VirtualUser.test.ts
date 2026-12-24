import { describe, expect, it } from 'vitest';
import { mergeFliwrightConfig, ScenarioResolver, type TestScenario, type VirtualUser } from '../src/index.js';

const scenarios: Record<string, TestScenario> = {
  guest: { name: 'guest', layers: [{ kind: 'auth', state: 'guest' }], ready: [{ kind: 'auth', state: 'guest' }] },
  member: { name: 'member', layers: [{ kind: 'auth', state: 'authenticated' }] },
  home: { name: 'home', extends: ['guest'], layers: [{ kind: 'navigation', route: '/' }] },
  fresh: { name: 'fresh', startupIsolation: 'required', layers: [{ kind: 'storage', seed: { first: true } }] },
  'market+error': { name: 'market+error', layers: [{ kind: 'app', capability: 'market', method: 'fail' }] },
};
const users: Record<string, VirtualUser> = {
  'alice+访客': { name: 'Alice', description: 'First visit', scenarios: ['home', 'fresh'] },
  bob: { name: 'Bob', scenarios: ['member'] },
};

describe('virtual users', () => {
  it('resolves an ordered baseline and optional extra with the same inheritance and safety checks as scenarios', () => {
    const resolver = new ScenarioResolver(scenarios, users);
    const selected = resolver.resolveUser('alice+访客', 'market+error');
    expect(selected.layers.map(layer => layer.kind)).toEqual(['auth', 'navigation', 'storage', 'app']);
    expect(selected.ready).toEqual(scenarios.guest.ready);
    expect(selected.startupIsolation).toBe('required');
    expect(new ScenarioResolver(scenarios, users).resolveAttempt(selected.name)).toEqual(selected);
    expect(resolver.resolveUser('alice+访客').layers).toEqual(selected.layers.slice(0, 3));
    expect(resolver.resolveUser('bob').layers).toEqual(scenarios.member.layers);
    expect(resolver.resolveAttempt('home')).toEqual(resolver.resolve('home'));
  });

  it('rejects unknown references, conflicting identities and collisions with named scenarios', () => {
    const resolver = new ScenarioResolver(scenarios, users);
    expect(() => resolver.resolveUser('nobody')).toThrow(/unknown virtual user.*nobody/i);
    expect(() => resolver.resolveUser('constructor')).toThrow(/unknown virtual user/i);
    expect(() => resolver.resolveUser('bob', 'missing')).toThrow(/unknown test scenario.*missing/i);
    expect(() => resolver.resolveUser('alice+访客', 'member')).toThrow(/auth.*more than once/);
    const { name } = resolver.resolveUser('bob');
    expect(() => new ScenarioResolver({ ...scenarios, [name]: { name, layers: [] } }, users).resolveUser('bob')).toThrow(/conflict/i);
  });

  it('keeps the user registry in shared config and rejects empty identities and baselines', () => {
    expect(mergeFliwrightConfig({ project: { scenarios, users } }).users).toEqual(users);
    for (const invalid of [{ name: '', scenarios: ['guest'] }, { name: 'Alice', scenarios: [] }, { name: 'Bob', scenarios: [' '] }]) {
      expect(() => mergeFliwrightConfig({ project: { users: { invalid } } })).toThrow();
    }
  });
});
