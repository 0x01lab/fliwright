import { it, expect } from 'vitest';
import { runCounts } from '../src/webview/viewer/runCounts.js';

it('counts one case for a single attempt with zero or many steps', () => {
  for (const nodes of [[], [{status:'passed'}, {status:'passed'}]]) {
    expect(runCounts({timeline:{status:'passed', nodes}})).toEqual({passed:1,failed:0,skipped:0});
  }
  expect(runCounts({timeline:{status:'passed'},cases:{tests:[{status:'failed'},{status:'skipped'}]}}))
    .toEqual({passed:0,failed:1,skipped:1});
});
