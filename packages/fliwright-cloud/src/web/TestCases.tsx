import React, { useState } from 'react';
import { Link, useSearch } from '@tanstack/react-router';
import { ChevronRight, ListChecks } from 'lucide-react';
import type { TestCaseList } from './api-contracts.js';
import { useResource } from './query.js';
import { ListCard } from './ListCard.js';
import { ListTable } from './ListTable.js';
import { StatusBadge } from './Projects.js';
import { Button } from './components/ui/button.js';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from './components/ui/empty.js';
import { TableCell, TableRow } from './components/ui/table.js';

const pageSize = 100;

const caseTitle = (item: TestCaseList['items'][number]) =>
  item.titlePath.join(' › ');

const caseLabel = (item: TestCaseList['items'][number]) => {
  const title = caseTitle(item);
  return item.duplicateIndex > 0 ? `${title}（同名 #${item.duplicateIndex + 1}）` : title;
};

/** Cross-project case directory: each project's current scanned catalog in one searchable list. */
export function AllTestCases() {
  const search = useSearch({ strict: false });
  const query = String(search.q ?? '').trim().toLowerCase();
  const { data, error, reload } = useResource<TestCaseList>('/api/test-cases');
  const [limit, setLimit] = useState(pageSize);
  const matches = (data?.items ?? []).filter(item =>
    !query || `${item.projectName} ${item.suite} ${item.titlePath.join(' ')} ${item.file}`.toLowerCase().includes(query));
  const visible = matches.slice(0, limit);
  return <div className="@container grid min-h-0 flex-1 content-start gap-3 overflow-y-auto p-4">
    <div className="min-w-0">
      <h1 className="text-lg font-semibold tracking-tight">测试用例</h1>
      <p className="text-xs text-muted-foreground" data-ui="lede">浏览各项目当前扫描版本中的测试用例，点击用例进入所属项目的用例板。</p>
    </div>
    <ListCard
      heading={<h2 className="text-sm">全部用例 {data && <span className="lane-count" title="用例数">{matches.length}</span>}</h2>}
      footer={matches.length > limit && <Button variant="ghost" onClick={() => setLimit(limit + pageSize)}>显示更多（剩余 {matches.length - limit} 条）</Button>}
    >
      {error ? <div className="flex flex-wrap items-center gap-2 p-3" role="alert">
        <span>{error}</span><Button variant="ghost" onClick={reload}>重试</Button>
      </div>
        : <ListTable
          label="全部测试用例"
          className="min-w-[50rem]"
          loading={!data}
          loadingLabel="正在加载测试用例…"
          columns={[
            { header: '用例', className: 'min-w-64' },
            { header: '项目', className: 'w-40' },
            { header: '套件', className: 'w-32' },
            { header: '测试文件', className: 'hidden w-52 @min-[60rem]:table-cell' },
            { header: '最近结果', className: 'w-28' },
            { header: <span className="sr-only">查看用例</span>, className: 'w-8', skeletonWidth: 'w-4' },
          ]}
          items={visible}
          renderRow={item => <TableRow key={`${item.projectId}/${item.suite}/${item.caseId}`} className="relative">
            <TableCell>
              <Link to="/projects/$projectId/testcases" params={{ projectId: item.projectId }}
                search={{ v: item.catalogId, q: caseTitle(item) }}
                className="flex items-center gap-2 font-medium whitespace-normal wrap-anywhere after:absolute after:inset-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
                <ListChecks aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />{caseLabel(item)}
              </Link>
            </TableCell>
            <TableCell className="text-muted-foreground wrap-anywhere">{item.projectName}</TableCell>
            <TableCell className="text-muted-foreground wrap-anywhere">{item.suite}</TableCell>
            <TableCell className="hidden text-muted-foreground @min-[60rem]:table-cell"><code className="wrap-anywhere">{item.file}</code></TableCell>
            <TableCell>{item.status ? <StatusBadge value={item.status} /> : <span className="text-muted-foreground">未运行</span>}</TableCell>
            <TableCell><ChevronRight aria-hidden="true" className="size-3.5 text-muted-foreground" /></TableCell>
          </TableRow>}
          empty={<Empty>
            <EmptyHeader>
              <EmptyMedia><ListChecks aria-hidden="true" /></EmptyMedia>
              <EmptyTitle>{query ? '没有匹配的测试用例' : '暂无测试用例'}</EmptyTitle>
              <EmptyDescription>{query ? '清除搜索条件或换一个关键词。' : '扫描项目仓库生成测试目录后，用例会显示在这里。'}</EmptyDescription>
            </EmptyHeader>
          </Empty>}
        />}
    </ListCard>
  </div>;
}
