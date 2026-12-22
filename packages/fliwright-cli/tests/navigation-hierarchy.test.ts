import { expect, it } from 'vitest';
import { withNavigation } from '../src/commands/navigation-png.js';
import { readNavigation } from '../src/session/shared/notebook/navigation.mjs';
import { pageGraph } from '../src/session/shared/notebook/graph.mjs';

it('identifies each tab once, even with a restored view, a guarded entry and a cross-link', () => {
  const steps = [['landing', 1], ['saved', 3], ['otherView', 3], ['modal'], ['otherView', 3],
    ['feed', 0], ['detail'], ['saved', 3], ['feed', 0], ['otherView', 3], ['login']] as const;
  const visits = steps.map(([location, index], i) => ({ id: String(i), from: String(i-1), start: !i, location,
    navigation: index == null ? undefined : { index, count: 4 }, action: 'tap' }));
  const graph = pageGraph({ visits, pages: [] });
  const roles = Object.fromEntries(graph.nodes.map(n => [n.id, n.navigation]));
  expect(roles.landing).toEqual({ role: 'tab', index: 1 });
  expect(roles.feed).toEqual({ role: 'tab', index: 0 });
  expect(roles.saved).toEqual({ role: 'tab', index: 3 });
  expect(roles.otherView).toEqual({ role: 'child', index: 3, parent: 'saved' });
  expect(roles.modal.parent).toBe('otherView');
  expect(roles.detail.parent).toBe('feed');
  expect(roles.login.role).toBe('child');
});

it('recognizes only intact viewport evidence and leaves ordinary screenshots unclassified', () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  expect(readNavigation(png)).toBeUndefined();
  const tab = { index: 1, count: 3 };
  const captured = withNavigation(png, tab);
  expect(readNavigation(captured)).toEqual(tab);
  captured[captured.indexOf('1/3')] = 48;
  expect(readNavigation(captured)).toBeUndefined();
  expect(readNavigation(withNavigation(png, { index: 3, count: 3 }))).toBeUndefined();
});

it('uses only an observed startup transition as the common entry to peer tabs', () => {
  const visits = [
    { id: '1', location: 'launch', start: true },
    { id: '2', location: 'default', from: '1', navigation: { index: 1, count: 2 } },
    { id: '3', location: 'first', from: '2', navigation: { index: 0, count: 2 } },
  ];
  const graph = pageGraph({ visits, pages: [] });
  expect(graph.nodes.map(n => n.navigation)).toEqual([
    undefined, { role: 'tab', index: 1, parent: 'launch' }, { role: 'tab', index: 0, parent: 'launch' },
  ]);
  expect(graph.edges.map(e => [e.from, e.to])).toEqual([['launch', 'default'], ['default', 'first']]);
  for (const boundary of [{ start: true }, { transition: 'reset' }, { transition: 'observe' }]) {
    const separated = pageGraph({ visits: [visits[0], { ...visits[1], ...boundary }, visits[2]], pages: [] });
    expect(separated.nodes.slice(1).map(n => n.navigation?.parent)).toEqual([undefined, undefined]);
  }
});
