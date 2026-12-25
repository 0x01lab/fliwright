import React, { useId, type ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { evidenceDestination, reportsDestination } from './ProjectNavigation.js';
import { Alert } from './components/ui/alert.js';
import { Button } from './components/ui/button.js';

const pageSize = 25;

export function ReportListWorkspace({ projectId, evidence = false, count, offset, hasMore, setOffset, error, retry, actions, filters, children }: {
  projectId?: string;
  evidence?: boolean;
  count?: number;
  offset: number;
  hasMore?: boolean;
  setOffset: (offset: number) => void;
  error: string;
  retry: () => void;
  actions?: ReactNode;
  filters?: ReactNode;
  children: (headingId: string) => ReactNode;
}) {
  const headingId = useId();
  return <section className="flex min-h-0 min-w-0 flex-1 flex-col" aria-labelledby={headingId} data-ui="report-list">
    <header className="shrink-0 border-b">
      <h1 id={headingId} className="sr-only">{evidence ? '任务执行证据' : '计划报告'}</h1>
      <div className="workspace-strip report-list-toolbar">
        <nav className="project-sections" aria-label="报告类型">
          <Link {...reportsDestination(projectId)} data-selected={!evidence} aria-current={!evidence ? 'page' : undefined}>计划报告</Link>
          <Link {...evidenceDestination(projectId)} data-selected={evidence} aria-current={evidence ? 'page' : undefined}>任务执行证据</Link>
        </nav>
        {count !== undefined && <span className="shrink-0 whitespace-nowrap text-muted-foreground tabular-nums" title="本页报告数">{count} 条</span>}
        {actions && <div className="ml-auto flex shrink-0">{actions}</div>}
      </div>
      {filters}
    </header>
    <div key={offset} className="min-h-0 flex-1 overflow-y-auto" data-ui="report-list-body">
      {error && <Alert asChild variant="destructive"><div role="alert" className="m-3 flex flex-wrap items-center gap-2">
        <span>{error}</span><Button variant="ghost" onClick={retry}>重试</Button>
      </div></Alert>}
      {children(headingId)}
    </div>
    {(offset > 0 || hasMore) && <nav className="workspace-strip shrink-0 justify-center border-t" aria-label="测试报告分页">
      <Button size="sm" variant="outline" disabled={!offset} onClick={() => setOffset(Math.max(0, offset - pageSize))}>上一页</Button>
      <Button size="sm" variant="outline" disabled={!hasMore} onClick={() => setOffset(offset + pageSize)}>下一页</Button>
    </nav>}
  </section>;
}
