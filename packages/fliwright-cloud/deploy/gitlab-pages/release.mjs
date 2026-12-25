import assert from 'node:assert/strict';

export function validateRelease(report, project) {
  assert.equal(report.project, project, 'Unexpected project');
  assert.match(report.version, /^[a-zA-Z0-9][a-zA-Z0-9._+-]{0,99}$/, 'Invalid release version');
  assert(Array.isArray(report.builds) && report.builds.length > 0);
  for (const build of report.builds) assert.match(build.commit, /^[0-9a-f]{40}$/);
  assert.equal(report.confirmed, true, 'Confirm release readiness before publishing');
  assert.equal(report.conclusion, 'passed', 'Plan has not passed');
  assert(Array.isArray(report.items) && report.items.length > 0 &&
    report.items.every(item => item.status === 'passed'), 'All tests must pass');
}
