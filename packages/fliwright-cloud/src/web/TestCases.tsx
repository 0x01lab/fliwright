import React, { useState } from 'react';
import { Link, useSearch } from '@tanstack/react-router';
import { ListChecks } from 'lucide-react';
import type { TestCaseList, TestCaseListEntry } from './api-contracts.js';
import { CaseDeckSkeleton, CaseLane, CaseTicketContent, caseTitle, matchesCase } from './CaseDeck.js';
import { useResource } from './query.js';
import { StatusBadge } from './StatusBadge.js';
import { Button } from './components/ui/button.js';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from './components/ui/empty.js';

const pageSize = 100;

function groupCases(items: TestCaseListEntry[]) {
  const lanes = new Map<string, TestCaseListEntry[]>();
  for (const item of items) {
    const key = JSON.stringify([item.projectId, item.suite]);
    const lane = lanes.get(key);
    if (lane) lane.push(item);
    else lanes.set(key, [item]);
  }
  return lanes;
}

function DirectoryLane({ items }: { items: TestCaseListEntry[] }) {
  const [limit, setLimit] = useState(pageSize);
  const { projectName, projectId, catalogId, suite } = items[0];
  return <CaseLane title={`${projectName} · ${suite}`} count={items.length} scrollId={`all-cases-${projectId}-${catalogId}-${suite}`}>
    {items.slice(0, limit).map(item => <Link key={item.caseId} className="case-ticket" to="/projects/$projectId/testcases"
      params={{ projectId }} search={{ v: catalogId, q: caseTitle(item) }}>
      <CaseTicketContent item={item} status={item.status ? <StatusBadge value={item.status} /> : '未运行'} />
    </Link>)}
    {items.length > limit && <Button className="col-span-full" variant="ghost" onClick={() => setLimit(limit + pageSize)}>
      显示更多（剩余 {items.length - limit} 条）
    </Button>}
  </CaseLane>;
}

export function AllTestCases() {
  const search = useSearch({ strict: false });
  const query = String(search.q ?? '').trim().toLowerCase();
  const { data, error, reload } = useResource<TestCaseList>('/api/test-cases');
  const matches = (data?.items ?? []).filter(item => matchesCase(item, item.suite, query, item.projectName));
  const lanes = groupCases(matches);
  return <div className="case-workbody">
    <header className="project-page-heading">
      <h1 className="text-sm">全部用例 {data && <span className="lane-count" title="用例数">{matches.length}</span>}</h1>
    </header>
    {error ? <div className="flex flex-wrap items-center gap-2 p-3" role="alert">
      <span>{error}</span><Button variant="ghost" onClick={reload}>重试</Button>
    </div> : !data ? <CaseDeckSkeleton /> : !matches.length ? <Empty>
      <EmptyHeader>
        <EmptyMedia><ListChecks aria-hidden="true" /></EmptyMedia>
        <EmptyTitle>{query ? '没有匹配的测试用例' : '暂无测试用例'}</EmptyTitle>
        <EmptyDescription>{query ? '清除搜索条件或换一个关键词。' : '扫描项目仓库生成测试目录后，用例会显示在这里。'}</EmptyDescription>
      </EmptyHeader>
    </Empty> : <div className="case-deck" aria-label="全部测试用例" tabIndex={0} data-scroll-restoration-id="all-case-suites">
      {[...lanes].map(([key, items]) => <DirectoryLane key={key} items={items} />)}
    </div>}
  </div>;
}
