import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DiscoveryTask, discoveryArtifactRef, observationScreenshotStatus, projectObservedTransitions } from '../src/index.js';
import { discoveryFixture, taskRequest } from './fixtures/discovery.js';

describe('headless discovery contracts', () => {
  it('deduplicates task requests and resumes from ordered snapshots', () => {
    const task = new DiscoveryTask(taskRequest);
    expect(task.retry({ ...taskRequest })).toEqual({ status: 'accepted', snapshot: task.snapshot() });
    expect(task.retry({ ...taskRequest, scenarioId: 'guest' })).toMatchObject({ status: 'error', error: { code: 'request-conflict' } });
    const preflight = { authorized: true, capabilities: ['observe'] } as const;
    expect(task.start(preflight)).toMatchObject({ status: 'accepted', snapshot: { seq: 1, state: 'running' } });
    expect(task.cancel()).toMatchObject({ status: 'accepted', snapshot: { seq: 2, state: 'cancelling' } });
    expect(task.cancel()).toEqual({ status: 'accepted', snapshot: task.snapshot() });
    expect(task.settle('completed')).toMatchObject({ status: 'accepted', snapshot: { seq: 3, state: 'cancelled' } });
    expect(task.start(preflight)).toMatchObject({ status: 'error', error: { code: 'invalid-state' } });
  });

  it('returns structured preflight failures without starting a task', () => {
    const task = new DiscoveryTask(taskRequest);
    expect(task.start({ capabilities: [], authorized: true })).toMatchObject({ status: 'error', error: { code: 'capability-unavailable', capability: 'observe' } });
    expect(task.start({ capabilities: ['observe'], authorized: false })).toMatchObject({ status: 'error', error: { code: 'permission-denied' } });
    expect(new DiscoveryTask({ ...taskRequest, capability: 'analyze-source' }).start({ capabilities: ['analyze-source'], authorized: true }))
      .toMatchObject({ status: 'error', error: { code: 'permission-denied' } });
    expect(task.snapshot()).toMatchObject({ schemaVersion: 1, seq: 0, state: 'preparing', projectId: 'demo', taskId: 'discover-assets', runId: 'run-1' });
    expect(discoveryArtifactRef('snapshots/assets.svg')).toEqual({ kind: 'artifact', path: 'snapshots/assets.svg' });
    expect(() => discoveryArtifactRef('../assets.svg')).toThrow();
  });

  it('keeps action availability and geometry observation-scoped and projects evidence-backed transitions', () => {
    const { targets, catalog, observations, screenshotCases, attempts, candidate, trace, expectedAvailability } = discoveryFixture;
    expect(expectedAvailability).toEqual(Object.fromEntries(observations.member.targets.flatMap(target =>
      target.actions.map(action => [action.actionId, action.availability]))));
    expect(targets.find(target => target.id === 'assets.deposit')).not.toHaveProperty('geometry');
    expect(catalog.actions.filter(action => action.targetId === 'assets.deposit').map(action => action.kind)).toEqual(['tap', 'long-press']);
    expect(observations.guest.targets[0]).toMatchObject({ targetId: 'assets.deposit', actions: [{ actionId: 'deposit.tap', availability: 'blocked', reason: 'disabled' }] });
    expect(observations.member.targets[0]).toMatchObject({ targetId: 'assets.deposit', geometry: { frameId: 'frame-1' } });
    for (const sample of screenshotCases) expect(observationScreenshotStatus(sample.observation)).toBe(sample.expected);
    const screenshot = readFileSync(new URL(`./fixtures/${observations.member.screenshot?.artifact.path}`, import.meta.url), 'utf8');
    expect(screenshot).toContain(`viewBox="0 0 ${observations.member.viewport.width} ${observations.member.viewport.height}"`);
    expect(trace.attempts).toEqual(attempts);
    expect(candidate).toMatchObject({ outcome: 'unverified', destinationHint: 'earn' });
    expect(projectObservedTransitions(Object.values(observations), [attempts[0]])).toEqual([]);
    expect(projectObservedTransitions(Object.values(observations), [attempts[1], attempts[1]])).toEqual([
      { fromSurfaceId: 'assets', fromStateId: 'member', toSurfaceId: 'history', toStateId: 'ready', actionId: 'history.tap', attemptId: 'attempt-history' },
    ]);
    expect(projectObservedTransitions([observations.guest, observations.history], [{ ...attempts[1], beforeId: observations.guest.id }])).toEqual([]);
  });
});
