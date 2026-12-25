import React, { useMemo, useState } from 'react';
import { Layers, Plus, SlidersHorizontal } from 'lucide-react';
import type { Project, TestCatalog } from '@fliwright/cloud-protocol';
import type { PlanRevision } from '../PlanScope.js';
import type { PlanCase, TestPlanDefinition } from '../test-plan-contracts.js';
import { caseBindingIssue, catalogCases, resolvePlanCheck } from '../test-plan-configurations.js';
import { CaseEditor, methods, PlanError, RegressionSetEditor } from './TestPlanEditor.js';
import { ScanBranch } from './BranchCatalogCases.js';
import { WorkspacePanelHeader, WorkspaceSplit } from './WorkspaceSplit.js';
import { Button } from './components/ui/button.js';
import { NativeSelect } from './components/ui/native-select.js';
import { Input } from './components/ui/input.js';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './components/ui/table.js';
import { useResource } from './query.js';
import { api } from './data.js';

interface CaseRow {
  entry: PlanCase;
  direct: boolean;
  origins: Set<string>;
  missing?: boolean;
}

// Use the same identity as expandScope, folding configuration variants into a single case.
const identity = (entry: PlanCase) => JSON.stringify([entry.caseKey, entry.version, entry.method]);
function caseRows(plan: PlanRevision, entries: PlanCase[], catalog: TestCatalog | undefined, full: boolean) {
  const rows = new Map<string, CaseRow>();
  for (const entry of entries) rows.set(identity(entry), { entry, direct: true, origins: new Set(['计划']) });
  if (!full) for (const check of plan.checks) {
    const sets = check.sources.filter(source => source.kind === 'regression');
    if (!sets.length) continue;
    const key = identity(check);
    let row = rows.get(key);
    if (!row) {
      row = { entry: { ...check, configurations: [] }, direct: false, origins: new Set() };
      rows.set(key, row);
    }
    for (const set of sets) row.origins.add(set.title);
    if (!row.direct) row.entry.configurations?.push(check.configurationId);
  }
  const directory = catalog && catalogCases(catalog);
  const linked = new Set<string>();
  for (const row of rows.values()) {
    const { entry } = row;
    if (entry.method === 'manual') continue;
    const selection = catalog && (entry.binding && 'caseId' in entry.binding
      ? directory?.has(entry.binding.caseId) ? { caseId: entry.binding.caseId } : undefined
      : resolvePlanCheck({ ...entry, id: entry.caseKey }, catalog).selection);
    const bound = selection && directory?.get(selection.caseId)?.entry;
    row.missing = entry.binding ? !!catalog && (!bound || plan.configurations.some(config =>
      (!entry.configurations || entry.configurations.includes(config.id)) && caseBindingIssue(bound, config.platform))) : entry.method === 'automated';
    if (full && selection) {
      linked.add(selection.caseId);
      row.origins.add('分支');
    }
  }
  if (full && directory) for (const [caseId, { entry, suite }] of directory) {
    if (linked.has(caseId)) continue;
    const configurations = plan.configurations.filter(config => !caseBindingIssue(entry, config.platform)).map(config => config.id);
    if (!configurations.length) continue;
    rows.set(`catalog/${caseId}`, { direct: false, origins: new Set(['分支']), entry: { caseKey: caseId,
      configurations, title: entry.titlePath.join(' › '), module: suite, method: 'automated', binding: { caseId }, version: '1', required: true, criteria: [] } });
  }
  return [...rows.values()];
}

export function PlanCases({ plan, project, edit, saved, dirty, syncing, readOnly }: {
  plan: PlanRevision; project?: Project; edit: (section: 'cases' | 'sets') => void; saved: (plan: PlanRevision) => void;
  dirty: (value: boolean) => void; syncing: (value: boolean) => void; readOnly: boolean;
}) {
  const { id, projectId, revision, author, createdAt, checks, ...definition } = plan;
  const catalogs = useResource<TestCatalog[]>(`/api/projects/${projectId}/catalogs`, 0, !!plan.branch);
  const user = useResource<{ role: string }>('/api/me', 0, !!plan.branch);
  const catalog = plan.branch ? catalogs.data?.find(item => item.status === 'ready' && item.branch === plan.branch && item.configRevision === project?.configRevision) : undefined;
  const [draft, setDraft] = useState<TestPlanDefinition>();
  const current = draft ?? definition;
  const full = !!plan.branch && current.scope !== 'plan';
  const [selected, select] = useState(new Set<string>());
  const [detail, inspect] = useState<CaseRow | 'promote'>();
  const [more, showMore] = useState(false);
  const [query, search] = useState('');
  const [group, setGroup] = useState('');
  const [filter, setFilter] = useState('全部');
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const rows = useMemo(() => caseRows(plan, current.cases, catalog, full), [plan, current.cases, catalog, full]);
  const groups = [...new Set(rows.map(row => row.entry.module).filter((value): value is string => !!value))];
  const filters: Record<string, (row: CaseRow) => boolean> = { 全部: () => true, 自动化: row => row.entry.method !== 'manual',
    人工: row => row.entry.method !== 'automated', 必测: row => row.entry.required, 绑定异常: row => !!row.missing };
  const term = query.trim().toLowerCase();
  const matches = rows.filter(({ entry, origins }) => (!group || group === entry.module) && `${entry.title} ${entry.module ?? ''} ${[...origins].join(' ')}`.toLowerCase().includes(term));
  const filtered = matches.filter(filters[filter]);
  const start = Math.min(page, Math.max(0, Math.ceil(filtered.length / 50) - 1)) * 50;
  const visible = filtered.slice(start, start + 50);
  const editable = visible.filter(row => row.direct).map(row => row.entry.caseKey);
  const reset = () => { select(new Set()); setPage(0); inspect(undefined); };
  function change(next?: TestPlanDefinition) {
    setDraft(next); dirty(!!next); setError(''); reset(); setGroup(''); setFilter('全部');
  }
  function batch(patch?: Partial<PlanCase>) {
    change({ ...current, cases: current.cases.flatMap(entry => !selected.has(entry.caseKey) ? [entry] : patch ? [{ ...entry, ...patch }] : []) });
  }
  async function save() {
    if (!draft || busy) return;
    setBusy(true);
    try {
      const result = await api<PlanRevision>(`/api/projects/${projectId}/test-plans/${id}?revision=${revision}`, 'PUT', draft);
      change(); saved(result);
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  const close = () => inspect(undefined);
  const panel = detail === 'promote' ? <>
    <WorkspacePanelHeader title="保存为回归集" onClose={close} />
    <div className="overflow-auto p-3"><RegressionSetEditor projectId={projectId} initialCases={current.cases.filter(entry => selected.has(entry.caseKey)).map(entry => ({ ...entry, criteria: [], configurations: undefined }))} done={reset} cancel={close} /></div>
  </> : detail && <>
    <WorkspacePanelHeader title="用例详情" onClose={close} />
    <div className="overflow-auto p-3">
      {detail.direct && !readOnly ? <form key={detail.entry.caseKey} onSubmit={event => {
        event.preventDefault(); change({ ...current, cases: current.cases.map(entry => entry.caseKey === detail.entry.caseKey ? detail.entry : entry) });
      }}>
        <CaseEditor expandedByDefault entry={detail.entry} hidden={false} configs={plan.configurations} sources={plan.sources}
          change={entry => inspect({ ...detail, entry })} remove={() => change({ ...current, cases: current.cases.filter(entry => entry.caseKey !== detail.entry.caseKey) })} />
        <Button className="mt-3" type="submit">应用更改</Button>
      </form> : <div className="grid gap-3 wrap-anywhere"><strong>{detail.entry.title}</strong><span>{[...detail.origins].join(' · ')}</span>
        {detail.entry.steps && <p className="whitespace-pre-wrap">{detail.entry.steps}</p>}{detail.entry.expected && <p>预期结果　{detail.entry.expected}</p>}
        {detail.entry.binding && <code>{'caseId' in detail.entry.binding ? detail.entry.binding.caseId : detail.entry.binding.file}</code>}
      </div>}
    </div>
  </>;
  return <WorkspaceSplit secondary={panel} primaryClassName="plan-pane">
    <div className="plan-bar plan-filters-row plan-case-tools" data-expanded={more} aria-label="分支测试用例">
      {plan.branch && <><NativeSelect aria-label="默认运行范围" value={full ? 'catalog' : 'plan'} disabled={readOnly || busy}
        onChange={event => change({ ...current, scope: event.target.value === 'plan' ? 'plan' : 'catalog' })}>
        <option value="catalog">分支全部用例</option><option value="plan">指定用例与回归集</option>
      </NativeSelect><div className="plan-branch-tools"><span className="truncate" title={plan.branch}>{plan.branch}</span><code>{catalog?.commit.slice(0, 12)}</code>
      {!readOnly && catalogs.data && <ScanBranch projectId={projectId} branch={plan.branch} role={user.data?.role} reload={catalogs.reload} hasCatalog={!!catalog} onSyncing={syncing} />}</div></>}
      <Button className="plan-mobile-filter" size="icon" variant={more || query || group ? 'secondary' : 'ghost'} aria-label="搜索、筛选和同步" aria-expanded={more} onClick={() => showMore(!more)}><SlidersHorizontal /></Button>
      <div className="plan-switch">{Object.entries(filters).map(([name, predicate]) => <Button variant="ghost" key={name} aria-pressed={filter === name} onClick={() => { reset(); setFilter(name); }}>{name} {matches.filter(predicate).length}</Button>)}</div>
      <div className="plan-tools plan-query"><Input type="search" placeholder="搜索用例、模块或来源" aria-label="搜索计划用例" value={query} onChange={event => { reset(); search(event.target.value); }} />
        <NativeSelect aria-label="筛选模块" value={group} onChange={event => { reset(); setGroup(event.target.value); }}><option value="">全部模块</option>{groups.map(name => <option key={name}>{name}</option>)}</NativeSelect></div>
      {!readOnly && <div className="plan-tools plan-case-actions">{draft ? <><Button variant="ghost" disabled={busy} onClick={() => change()}>撤销更改</Button>
        <Button disabled={busy} onClick={save}>保存更改</Button></> : <>
        <Button variant="secondary" onClick={() => edit('sets')}><Layers />引用回归集</Button>
        <Button variant="secondary" onClick={() => edit('cases')}><Plus />添加用例</Button></>}</div>}
    </div>
    <PlanError error={error || catalogs.error || user.error} />
    {!!selected.size && !readOnly && <div className="plan-bar plan-bulk">已选 {selected.size}
      <Button variant="ghost" onClick={() => batch({ required: true })}>设为必测</Button><Button variant="ghost" onClick={() => batch({ required: false })}>设为选测</Button>
      <NativeSelect aria-label="批量设置配置" value="" onChange={event => batch({ configurations: event.target.value === '*' ? undefined : [event.target.value] })}>
        <option value="" disabled>设置配置</option><option value="*">全部配置</option>{plan.configurations.map(config => <option key={config.id} value={config.id}>{config.name}</option>)}
      </NativeSelect><Button variant="ghost" onClick={() => inspect('promote')}>保存为回归集</Button><Button variant="ghost" onClick={() => batch()}>移除</Button>
    </div>}
    <Table aria-label="计划用例列表" className="plan-grid" containerClassName="min-h-0 flex-1">
      <TableHeader><TableRow><TableHead className="w-9">{!readOnly && <input type="checkbox" aria-label="选择本页计划用例" disabled={!editable.length} checked={!!editable.length && editable.every(key => selected.has(key))} onChange={event => select(new Set(event.target.checked ? editable : []))} />}</TableHead>
        <TableHead>用例名称</TableHead><TableHead>模块</TableHead><TableHead>方式</TableHead><TableHead>来源</TableHead><TableHead>配置</TableHead><TableHead>要求</TableHead></TableRow></TableHeader>
      <TableBody>{visible.map(row => {
        const { entry } = row;
        return <TableRow key={identity(entry) + row.direct} data-state={detail && detail !== 'promote' && detail.entry.caseKey === entry.caseKey ? 'selected' : undefined}>
          <TableCell>{row.direct && !readOnly && <input type="checkbox" aria-label={`选择 ${entry.title}`} checked={selected.has(entry.caseKey)} onChange={event => {
            const next = new Set(selected); if (event.target.checked) next.add(entry.caseKey); else next.delete(entry.caseKey); select(next);
          }} />}</TableCell>
          <TableCell><button className="plan-title" onClick={() => inspect(row)}>{entry.title}</button>{row.missing && <span className="ml-2 text-destructive">绑定异常</span>}</TableCell>
          <TableCell>{entry.module ?? '—'}</TableCell><TableCell>{methods[entry.method]}</TableCell><TableCell>{[...row.origins].join(' · ')}</TableCell>
          <TableCell>{entry.configurations ? plan.configurations.filter(config => entry.configurations?.includes(config.id)).map(config => config.name).join('、') : '全部'}</TableCell>
          <TableCell>{entry.required ? '必测' : '选测'}</TableCell></TableRow>;
      })}</TableBody>
    </Table>
    {!visible.length && <p className="workspace-empty" role="status">{rows.length ? '没有匹配的用例' : full && !catalog ? '暂无分支目录' : '计划还没有验证项'}</p>}
    {filtered.length > 50 && <div className="plan-bar"><Button variant="ghost" disabled={!start} onClick={() => { reset(); setPage(start / 50 - 1); }}>上一页</Button>{start + 1}–{start + visible.length} / {filtered.length}<Button variant="ghost" disabled={start + 50 >= filtered.length} onClick={() => { reset(); setPage(start / 50 + 1); }}>下一页</Button></div>}
  </WorkspaceSplit>;
}
