import React, { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronsDownUp, ChevronsUpDown, CircleDashed, Printer } from 'lucide-react';
import { Button } from './components/ui/button.js';
import { ResultIcon } from './ui.js';

const labels = {
  passed: '通过', failed: '失败', skipped: '跳过', blocked: '阻塞', interrupted: '中断',
  running: '进行中', pending: '待执行', unknown: '未知',
};
export type ReportStatus = keyof typeof labels;
const statuses = Object.keys(labels) as ReportStatus[];

export function reportStatus(value: unknown): ReportStatus {
  return typeof value === 'string' && Object.hasOwn(labels, value) ? value as ReportStatus : 'unknown';
}

export function ReportBadge({ status, label }: { status: ReportStatus; label?: string }) {
  return <span className="report-badge" data-result={status}>
    {status === 'failed' || status === 'passed'
      ? <ResultIcon status={status} className="size-4 [&_svg]:size-2.5" />
      : <CircleDashed aria-hidden="true" className="size-3.5" />}
    {label ?? labels[status]}
  </span>;
}

export interface ReportRow {
  id: string;
  title: string;
  status: ReportStatus;
  context?: string;
  matches?: boolean;
  facts?: ReactNode;
  action?: ReactNode;
  detail: () => ReactNode;
}

/** Render a report snapshot. The host supplies links, evidence and any live actions. */
export function ReportSheet({ title, kind, verdict, metadata, rows, unit, filters, children, notes }: {
  title: string; kind: string; verdict: ReactNode; metadata: ReactNode; rows: ReportRow[];
  unit: '用例' | '验证项'; filters?: ReactNode; children?: ReactNode; notes?: ReactNode;
}) {
  const [filter, setFilter] = useState<ReportStatus | 'all'>('all');
  const [expanded, setExpanded] = useState(() => {
    const first = rows.find(row => row.status === 'failed') ?? rows.find(row => row.status === 'blocked') ?? rows[0];
    return new Set(first ? [first.id] : []);
  });
  const counts = statuses.map(status => ({ status, count: rows.filter(row => row.status === status).length }));
  const passed = counts.find(item => item.status === 'passed')!.count;
  const measured = counts.filter(item => item.count || ['passed', 'failed', 'skipped'].includes(item.status));
  const total = rows.length;
  const visible = rows.filter(row => row.matches !== false && (filter === 'all' || row.status === filter));
  const allOpen = visible.every(row => expanded.has(row.id));
  function toggle(items: ReportRow[], open: boolean) {
    const next = new Set(expanded);
    for (const item of items) {
      if (open) next.add(item.id);
      else next.delete(item.id);
    }
    setExpanded(next);
  }
  return <article className="report-sheet" aria-label={kind}>
    <header className="report-cover">
      <div className="report-heading">
        <div className="flex flex-wrap items-center gap-3"><span className="text-muted-foreground">{kind}</span>{verdict}</div>
        <h1>{title}</h1>
        <div className="report-meta">{metadata}</div>
      </div>
      <div className="report-stats">
        <div className="report-chart">
          <svg viewBox="0 0 100 100" aria-hidden="true">
            <circle cx="50" cy="50" r="45" stroke="var(--muted)" />
            {measured.map(({ status, count }, index) => {
              if (!count) return null;
              const preceding = measured.slice(0, index).reduce((sum, item) => sum + item.count, 0);
              const arc = 100 * count / total;
              const gap = count === total ? 0 : Math.min(0.85, arc / 4);
              return <circle key={status} cx="50" cy="50" r="45" pathLength="100" data-result={status}
                stroke="var(--result)" strokeDasharray={`${arc - gap} 100`} strokeDashoffset={-100 * preceding / total} />;
            })}
          </svg>
          <strong>{total ? `${Number((100 * passed / total).toFixed(1))}%` : '—'}</strong>
          <span>通过率</span>
        </div>
        <dl className="report-counts">
          <div><dt>{unit}总数</dt><dd>{total}</dd></div>
          {measured.map(({ status, count }) => <div key={status} data-result={status}>
            <dt>{labels[status]}</dt><dd>{count}</dd>
          </div>)}
        </dl>
      </div>
      {notes && <div className="report-notes">{notes}</div>}
    </header>
    <section aria-label={`${unit}明细`} className="report-results">
      <div className="report-controls">
        <h2>{unit}明细</h2>
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="按结果筛选">
          <Button variant="ghost" size="sm" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>全部 {rows.length}</Button>
          {counts.filter(item => item.count).map(({ status, count }) => <Button key={status} variant="ghost" size="sm"
            aria-pressed={filter === status} onClick={() => setFilter(status)}>{labels[status]} {count}</Button>)}
        </div>
        {filters}
        <Button className="ml-auto" variant="ghost" size="sm" disabled={!visible.length} onClick={() => toggle(visible, !allOpen)}>
          {allOpen ? <ChevronsDownUp /> : <ChevronsUpDown />}{allOpen ? '收起全部' : '展开全部'}
        </Button>
        <Button variant="outline" size="sm" title="打印当前筛选和展开的内容，或保存为 PDF" onClick={() => window.print()}><Printer />打印 / PDF</Button>
      </div>
      <p className="hidden print:block">{unit}明细 · 当前显示 {visible.length} / {total}</p>
      {visible.map(row => {
        const open = expanded.has(row.id);
        return <section key={row.id} className="report-case">
          <div className="report-case-line">
            <button aria-expanded={open} type="button" onClick={() => toggle([row], !open)}>
              <ChevronDown className={open ? '' : '-rotate-90'} aria-hidden="true" />
              <ReportBadge status={row.status} />
              <span className="report-case-title">{row.title}</span>
              {row.context && <span className="report-context">{row.context}</span>}
              {row.facts}
              <span className="shrink-0 text-xs font-medium text-primary print:hidden">{open ? '收起详情' : '测试详情'}</span>
            </button>
            {row.action}
          </div>
          {open && <div className="report-detail">{row.detail()}</div>}
        </section>;
      })}
      {!visible.length && <p role="status" className="p-8 text-center text-muted-foreground">暂无{unit}记录</p>}
    </section>
    {children}
  </article>;
}
