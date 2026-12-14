import type { ReactNode } from 'react';
import { FolderGit2 } from 'lucide-react';
import type { TestCaseListEntry } from './api-contracts.js';
import { Badge } from './components/ui/badge.js';
import { Skeleton } from './components/ui/skeleton.js';

type CaseSummary = Pick<TestCaseListEntry, 'titlePath' | 'duplicateIndex' | 'file'>;

export function caseTitle(item: CaseSummary) {
  const name = item.titlePath.join(' › ');
  return item.duplicateIndex > 0 ? `${name}（同名 #${item.duplicateIndex + 1}）` : name;
}

export function matchesCase(item: CaseSummary, suite: string, query: string, projectName = '') {
  if (!query) return true;
  const text = `${projectName} ${suite} ${item.titlePath.join(' ')} ${item.file}`;
  return text.toLowerCase().includes(query) || caseTitle(item).toLowerCase().includes(query);
}

export function CaseLane({ title, count, scrollId, action, children }: {
  title: string; count: number; scrollId: string; action?: ReactNode; children: ReactNode;
}) {
  return <section className="case-lane">
    <header><FolderGit2 /><h2>{title}</h2><Badge variant="secondary">{count}</Badge>{action}</header>
    <div className="case-list" tabIndex={0} aria-label={`${title} 用例`} data-scroll-restoration-id={scrollId}>
      {children}
    </div>
  </section>;
}

export function CaseTicketContent({ item, status }: { item: CaseSummary; status: ReactNode }) {
  const title = caseTitle(item);
  return <>
    <strong title={title}>{title}</strong>
    <code title={item.file}>{item.file}</code>
    <span className="case-ticket-status">{status}</span>
  </>;
}

/** Mirrors the case deck lanes so the test catalog loads in place instead of shifting the page. */
export function CaseDeckSkeleton() {
  return <div className="case-deck" aria-busy="true" data-ui="case-deck-skeleton">
    <span role="status" className="sr-only">正在加载测试目录…</span>
    {Array.from({ length: 3 }, (_, lane) => <section className="case-lane" key={lane} aria-hidden="true">
      <header><Skeleton className="size-4 rounded-full" /><Skeleton className="h-3.5 w-28" /><Skeleton className="ml-auto h-5 w-24" /></header>
      <div className="case-list">{Array.from({ length: 5 }, (_, index) => <Skeleton key={index} className="h-14 rounded-md" />)}</div>
    </section>)}
  </div>;
}
