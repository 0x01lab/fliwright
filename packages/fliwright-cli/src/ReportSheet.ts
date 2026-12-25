/** Browser-safe report model shared by Cloud and standalone HTML exports. */
export const reportLabels = {
  passed: '通过', failed: '失败', skipped: '跳过', blocked: '阻塞', interrupted: '中断',
  running: '进行中', pending: '待执行', unknown: '未知',
};
export type ReportStatus = keyof typeof reportLabels;

export function summarizeReport<Status extends string>(rows: ReadonlyArray<{ status: Status }>, labels: Record<Status, string>) {
  const total = rows.length;
  const counts = (Object.keys(labels) as Status[]).map(status => ({
    status, count: rows.filter(row => row.status === status).length,
  }));
  const passed = counts.find(item => item.status === 'passed')?.count ?? 0;
  const measured = counts.filter(item => item.count || ['passed', 'failed', 'skipped'].includes(item.status));
  const filters = measured.filter(item => item.count);
  let preceding = 0;
  const arcs = filters.map(({ status, count }) => {
    const arc = 100 * count / total;
    const gap = count === total ? 0 : Math.min(0.85, arc / 4);
    const offset = -100 * preceding / total;
    preceding += count;
    return { status, dash: `${arc - gap} 100`, offset };
  });
  const first = rows.find(row => row.status === 'failed') ?? rows.find(row => row.status === 'blocked') ?? rows[0];
  const rate = total ? `${Number((100 * passed / total).toFixed(1))}%` : '—';
  return { total, measured, filters, arcs, rate, firstIndex: rows.indexOf(first) };
}

export { groupReportSteps, recordedTitle, reportImageTitle } from './ReportStep.js';
