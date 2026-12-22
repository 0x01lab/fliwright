type Result = {status: string};

/** A timeline represents one attempt. Its nodes are individual operations, not tests. */
export function runCounts(run: { timeline: Result; cases?: {tests: Result[]} }) {
  const totals = { passed: 0, failed: 0, skipped: 0 };
  for (const {status} of run.cases?.tests ?? [run.timeline]) {
    if (status === 'passed' || status === 'failed' || status === 'skipped') totals[status]++;
  }
  return totals;
}
