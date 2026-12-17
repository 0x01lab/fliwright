import React, { useId, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { SlidersHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import type { BoardDepth, BoardItem, RunSearch } from '../request-board.js';
import { api } from './data.js';
import { useResource } from './query.js';
import { boardDestination, runHistoryDestination } from './ProjectNavigation.js';
import { useWorkspaceReturn } from './WorkspaceReturn.js';
import { ListTable } from './ListTable.js';
import { Button } from './components/ui/button.js';
import { Input } from './components/ui/input.js';
import { NativeSelect } from './components/ui/native-select.js';
import { TableCell, TableRow } from './components/ui/table.js';
import { StatusBadge } from './StatusBadge.js';
import { runSourceLabel, sourceLabels } from './run-source.js';

const laneLabels = { pending: '排队中', running: '执行中', passed: '已成功', failed: '已失败', other: '其他结果' };

export function useRunSearch(): RunSearch {
  return useSearch({ strict: false });
}

export function runFilterParams({ lane, branch, commit, source, cycleId }: RunSearch) {
  return { lane, branch, commit, source, cycleId };
}

export function ExecutionStats({ projectId }: { projectId?: string }) {
  const query = projectId ? `?${new URLSearchParams({ projectId })}` : '';
  const { data } = useResource<BoardDepth>(`/api/board/totals${query}`, 3000);
  const total = data && Object.values(data).reduce((sum, count) => sum + count, 0);
  const finished = data ? data.passed + data.failed : 0;
  return <p className="whitespace-nowrap tabular-nums text-muted-foreground" aria-label="执行统计">
    {total ?? '—'} 个任务 · 任务通过率 {data && finished ? `${Math.round(data.passed * 100 / finished)}%` : '—'}
  </p>;
}

function RunHistoryToolbar({ projectId, total }: { projectId?: string; total?: number }) {
  const search = useRunSearch();
  const navigate = useNavigate();
  const filters = { ...runFilterParams(search), search: search.search };
  const filterId = useId();
  const [filterOpen, setFilterOpen] = useState(false);
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    function text(key: string) { return String(form.get(key) ?? '').trim() || undefined; }
    void navigate({ to: '.', search: { search: search.search, hidden: search.hidden, lane: text('lane'), branch: text('branch'), commit: text('commit')?.toLowerCase(), source: text('source'), cycleId: text('cycleId') } });
    setFilterOpen(false);
  }
  const activeFilters = Object.values(runFilterParams(search)).filter(Boolean).length;
  return <div className="run-history-controls border-b">
    <div className="workspace-strip">
      <h1>运行记录</h1>
      {total !== undefined && <span className="text-muted-foreground tabular-nums">{total} 条</span>}
      <Button asChild variant="ghost" size="sm"><Link {...boardDestination(projectId, filters)}>执行看板</Link></Button>
      <Button variant="ghost" size="sm" type="button" aria-pressed={!!search.hidden}
        onClick={() => void navigate({ to: '.', search: { ...filters, hidden: search.hidden ? undefined : true } })}>看板已隐藏</Button>
      <div className="ml-auto max-sm:hidden"><ExecutionStats projectId={projectId} /></div>
      <Button variant="ghost" size="sm" aria-expanded={filterOpen} aria-controls={filterOpen ? filterId : undefined}
        onClick={() => setFilterOpen(open => !open)}><SlidersHorizontal />筛选{activeFilters > 0 && `（${activeFilters}）`}</Button>
    </div>
    {filterOpen && <form id={filterId} key={JSON.stringify(runFilterParams(search))} className="flex flex-wrap items-center gap-2 px-3 pb-2" onSubmit={apply} aria-label="筛选测试任务">
      <NativeSelect className="w-auto" name="lane" aria-label="筛选运行状态" defaultValue={filters.lane ?? ''}>
        <option value="">全部状态</option>{Object.entries(laneLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </NativeSelect>
      <NativeSelect className="w-auto" name="source" aria-label="筛选任务来源" defaultValue={filters.source ?? ''}>
        <option value="">全部来源</option>{Object.entries(sourceLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </NativeSelect>
      <Input className="w-32" name="branch" aria-label="分支" placeholder="分支" defaultValue={filters.branch} maxLength={200} />
      <Input className="w-40" name="commit" aria-label="完整提交 SHA" placeholder="完整提交 SHA" defaultValue={filters.commit} pattern="[a-fA-F0-9]{40}" />
      <Input className="w-32" name="cycleId" aria-label="轮次 ID" placeholder="轮次 ID" defaultValue={filters.cycleId} maxLength={100} pattern="[A-Za-z0-9][A-Za-z0-9_\-]{0,99}" />
      <Button variant="secondary" type="submit">应用</Button>
      {activeFilters > 0 && <Button variant="ghost" type="button" onClick={() => {
        void navigate({ to: '.', search: { search: search.search, hidden: search.hidden } });
        setFilterOpen(false);
      }}>清除筛选</Button>}
    </form>}
  </div>;
}

const pageSize = 50;

export function RunHistoryPage({ projectId, canRestore }: { projectId?: string; canRestore: boolean }) {
  const navigate = useNavigate();
  const search = useRunSearch();
  const offset = search.offset ?? 0;
  const query = new URLSearchParams({ offset: String(offset), limit: String(pageSize) });
  for (const [key, value] of Object.entries({ projectId, selectionQuery: search.search, ...runFilterParams(search), hidden: search.hidden ? 'true' : undefined })) {
    if (value) query.set(key, value);
  }
  const { data, error, reload } = useResource<{ items: BoardItem[]; total: number }>(`/api/requests?${query}`, 5000);
  const [restoring, setRestoring] = useState<string>();
  async function restore(id: string) {
    setRestoring(id);
    try {
      await api(`/api/requests/${encodeURIComponent(id)}/restore-to-board`, 'POST', {});
      const result = await reload();
      if (!result.data?.items.length && offset) await navigate({ to: '.', search: { ...search, offset: Math.max(0, offset - pageSize) } });
      toast.success('已恢复到执行看板');
    } catch (cause) { toast.error((cause as Error).message); }
    finally { setRestoring(undefined); }
  }
  const page = (position: number) => void navigate({ to: '.', search: { ...search, offset: position || undefined } });
  const showRestore = canRestore && !!search.hidden;
  return <section className="min-w-0" aria-label="运行记录">
    <RunHistoryToolbar projectId={projectId} total={data?.total} />
    {error && <p role="alert" className="p-3">{error} <Button variant="ghost" onClick={reload}>重试</Button></p>}
    <RunTable items={data?.items ?? []} projectId={projectId} loading={!data && !error}
      empty={data ? '没有匹配的运行记录' : undefined} onRestore={showRestore ? restore : undefined} restoring={!!restoring} />
    {(offset > 0 || (data?.total ?? 0) > pageSize) && <nav className="workspace-strip justify-center border-t" aria-label="运行记录分页">
      <Button size="sm" variant="outline" onClick={() => page(offset - pageSize)} disabled={offset === 0}>上一页</Button>
      <Button size="sm" variant="outline" onClick={() => page(offset + pageSize)} disabled={offset + pageSize >= (data?.total ?? 0)}>下一页</Button>
    </nav>}
  </section>;
}

export function RunTable({ items, projectId, projects, loading, empty, onRestore, restoring }: {
  items: BoardItem[]; projectId?: string; projects?: ReadonlyMap<string, string>;
  loading: boolean; empty?: string; onRestore?: (id: string) => void; restoring?: boolean;
}) {
  const returnState = useWorkspaceReturn();
  return <ListTable label="运行记录列表" className="workspace-table min-w-[34rem]" loading={loading} loadingLabel="正在加载运行记录…"
    columns={[
      { header: '测试任务' }, ...(!projectId ? [{ header: '项目' }] : []),
      { header: '来源' }, { header: '分支 / 提交' }, { header: '状态' }, { header: '发起时间' },
      ...(onRestore ? [{ header: '操作' }] : []),
    ]}
    items={items} renderRow={run => {
      const branch = run.source?.branch ?? run.input.source?.branch;
      const commit = run.input.commit.slice(0, 8);
      return <TableRow key={run.id}>
        <TableCell className="whitespace-normal">
          <Link className="font-medium hover:underline" to="/requests/$id" params={{ id: run.id }} state={returnState}>{run.selection?.titlePath?.join(' › ') || run.input.suite}</Link>
          {run.supersededBy && <Link className="ml-2 text-xs underline" to="/requests/$id" params={{ id: run.supersededBy }} state={returnState}>查看替代任务</Link>}
        </TableCell>
        {!projectId && <TableCell>{run.projectName ?? projects?.get(run.input.projectId) ?? run.input.projectId}</TableCell>}
        <TableCell>{runSourceLabel(run)}{run.input.scenario && ` · ${run.input.scenario}`}</TableCell>
        <TableCell><code title={run.input.commit}>{branch ?? commit}</code>
          {branch && <code className="ml-2 text-muted-foreground" title={run.input.commit}>{commit}</code>}
        </TableCell>
        <TableCell><StatusBadge value={run.state === 'completed' ? run.verdict : run.state} /></TableCell>
        <TableCell><time dateTime={new Date(run.createdAt).toISOString()}>{new Date(run.createdAt).toLocaleString('zh-CN')}</time></TableCell>
        {onRestore && <TableCell><Button size="sm" variant="ghost" disabled={restoring} onClick={() => onRestore(run.id)}>恢复到看板</Button></TableCell>}
      </TableRow>;
    }}
    empty={empty && <p className="workspace-empty">{empty}</p>} />;
}
