import { describe, expect, it } from 'vitest';
import { boardDestination, casesDestination, plansDestination, projectViewDestination, reportsDestination } from '../src/web/ProjectNavigation.js';

describe('canonical Cloud URL builders', () => {
  it('sends the global board to /runs and a project board to its project path', () => {
    expect(boardDestination()).toEqual({ to: '/runs', search: { search: undefined } });
    expect(boardDestination('project-1', 'queued')).toEqual({
      to: '/projects/$projectId/kanban',
      params: { projectId: 'project-1' },
      search: { search: 'queued' },
    });
  });

  it('sends the global case directory to /test-cases and a project to its case board', () => {
    expect(casesDestination()).toEqual({ to: '/test-cases' });
    expect(casesDestination('project-1')).toEqual({
      to: '/projects/$projectId/testcases',
      params: { projectId: 'project-1' },
    });
  });

  it('uses one plan-report path for the global and project scopes', () => {
    expect(plansDestination()).toEqual({ to: '/test-plans' });
    expect(plansDestination('project-1')).toEqual({
      to: '/projects/$projectId/plans',
      params: { projectId: 'project-1' },
    });
    expect(reportsDestination()).toEqual({ to: '/plan-reports' });
    expect(reportsDestination('project-1')).toEqual({
      to: '/projects/$projectId/plan-reports',
      params: { projectId: 'project-1' },
    });
  });

  it.each([
    ['tests', '/projects/$projectId/testcases'],
    ['scenarios', '/projects/$projectId/scenarios'],
    ['runs', '/projects/$projectId/runs'],
    ['scans', '/projects/$projectId/scans'],
    ['settings', '/projects/$projectId/settings'],
  ] as const)('maps the %s section to a path segment', (view, to) => {
    expect(projectViewDestination('project-1', view, { q: 'case' })).toEqual({
      to,
      params: { projectId: 'project-1' },
      search: { q: 'case' },
    });
  });
});
