import React, { useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { ChevronRight, CircleDashed, Clock, FileText, Layers, ListChecks, Maximize2, Play, Plus, Repeat, Rocket, Search, SlidersHorizontal, Target } from 'lucide-react';
import type { Project, TestCatalog } from '@fliwright/cloud-protocol';
import type { PlanRevision, RegressionRevision } from '../PlanScope.js';
import { ReportBadge, ReportSheet, type ReportRow } from './ReportSheet.js';
import { AttemptEvidence } from './ExecutionReport.js';
import { reportFileUrl } from './replay-model.js';
import type { ReportView, CheckResult, CycleSummary, PlanCycleHealth, PlanListEntry, PlanReport, PlanReportList, TestCycle } from './api-contracts.js';
import { catalogCases, cycleScope, resolvePlanCheck } from '../test-plan-configurations.js';
import { ScanBranch } from './BranchCatalogCases.js';
import { api } from './data.js';
import { useResource } from './query.js';
import { Badge } from './components/ui/badge.js';
import { Button } from './components/ui/button.js';
import { Input } from './components/ui/input.js';
import { NativeSelect } from './components/ui/native-select.js';
import { Textarea } from './components/ui/textarea.js';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './components/ui/table.js';
import { Field, PlanBlock, PlanError, PlanSection, RegressionSetEditor, TestPlanEditor, kinds, methods } from './TestPlanEditor.js';
import { plansDestination, ProjectSectionHeader, reportsDestination, useWorkspaceProjectId } from './ProjectNavigation.js';
import { ReportListWorkspace } from './ReportListWorkspace.js';
import { ResultIcon } from './ui.js';
import { WorkspaceReturn, useWorkspaceReturn } from './WorkspaceReturn.js';
import { useCloudPageDetails } from './webmcp-page-context.js';
import { PageBreadcrumb } from './PageBreadcrumb.js';
import { ListTable } from './ListTable.js';
import { cn } from './lib/utils.js';
import { WorkspacePanelHeader, WorkspaceSplit } from './WorkspaceSplit.js';

const statuses = { pending: '待执行', running: '已提交', passed: '通过', failed: '失败', blocked: '阻塞', skipped: '跳过', interrupted: '中断' };
const conclusions = { passed: '验证通过', failed: '有必测项失败', incomplete: '验证不完整' };
const coverageStatuses = { uncovered: '缺少用例', pending: '待验证', failed: '失败', passed: '通过' };
const stamp = (value: number) => new Date(value).toLocaleString('zh-CN');
const projectPlans = (projectId: string) => `/api/projects/${projectId}/test-plans`;
const cyclePath = (projectId: string, planId: string, cycleId: string) => `${projectPlans(projectId)}/${planId}/cycles/${cycleId}`;
const planLink = (projectId: string, planId: string) => ({ to: '/projects/$projectId/plans/$planId', params: { projectId, planId } } as const);
const cycleLink = (projectId: string, planId: string, cycleId: string) => ({ to: '/projects/$projectId/plans/$planId/cycles/$cycleId', params: { projectId, planId, cycleId } } as const);
const reportLink = (reportId: string) => ({ to: '/plan-reports/$reportId', params: { reportId } } as const);

/** Cross-project plan directory used when no project is selected. */
export function AllTestPlans() {
  const plans = useResource<PlanListEntry[]>('/api/test-plans');
  return <>
    <header className="workspace-strip plan-toolbar"><h1>测试计划</h1>
      {plans.data && <span className="plan-count">{plans.data.length} 项</span>}
    </header>
    <div className="@container/plan-directory min-h-0 flex-1 overflow-auto overscroll-contain" data-scroll-restoration-id="all-test-plans">
      {plans.error && <div className="m-3 flex items-center gap-2" role="alert">
        <span className="text-destructive">{plans.error}</span><Button variant="ghost" onClick={plans.reload}>重试</Button>
      </div>}
      <ListTable
        label="全部测试计划"
        className="plan-table min-w-[19rem]"
        loading={!plans.data && !plans.error}
        loadingLabel="正在加载测试计划…"
        columns={[
          { header: '计划' },
          { header: '项目', className: 'w-[30%]' },
          { header: '类型', className: 'plan-kind' },
          { header: '验证项', className: 'plan-checks' },
          { header: '更新时间', className: 'plan-updated' },
          { header: <span className="sr-only">查看计划</span>, className: 'w-8', skeletonWidth: 'w-3' },
        ]}
        items={plans.data ?? []}
        renderRow={plan => <TableRow key={plan.id} className="plan-row">
          <TableCell>
            <Link {...planLink(plan.projectId, plan.id)} className="plan-link" title={plan.branch ? `${plan.name} · ${plan.branch}` : plan.name}>
              <PlanIdentity plan={plan} />
            </Link>
          </TableCell>
          <TableCell className="text-muted-foreground wrap-anywhere">{plan.projectName}</TableCell>
          <PlanMetadata plan={plan} />
          <PlanChevron />
        </TableRow>}
        empty={!plans.error && <p className="workspace-empty" role="status">暂无测试计划</p>}
      />
    </div>
  </>;
}

type PlanSideView = { kind: 'create' } | { kind: 'detail'; planId: string } | { kind: 'regression'; set?: RegressionRevision };
type PlanDirectorySearch = { q?: string; planKind?: string; planStatus?: string };
const planStatusValues = ['all', 'attention', 'passed', 'none'] as const;
type PlanStatusFilter = (typeof planStatusValues)[number];
const planKindIcons: Record<PlanRevision['kind'], typeof ListChecks> = { sprint: Target, release: Rocket, regression: Repeat };

const shortStamp = (value: number) => {
  const date = new Date(value);
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

function planMatchesStatus(plan: PlanListEntry, status: PlanStatusFilter) {
  if (status === 'all') return true;
  if (status === 'none') return !plan.latestCycle;
  if (status === 'passed') return plan.latestCycle?.conclusion === 'passed';
  return plan.latestCycle?.conclusion === 'failed' || plan.latestCycle?.conclusion === 'incomplete';
}

function PlanOutcome({ cycle }: { cycle: PlanCycleHealth }) {
  return <span className={cn('inline-flex h-5 items-center gap-1 rounded-full px-1.5 text-[10px] font-medium whitespace-nowrap',
    cycle.conclusion === 'passed' ? 'bg-pass-bg text-pass-ink'
      : cycle.conclusion === 'failed' ? 'bg-fail-bg text-fail-ink' : 'bg-warn-bg text-warn-ink')}>
    {cycle.conclusion === 'incomplete' ? <Clock aria-hidden="true" className="size-3 shrink-0" />
      : <span aria-hidden="true" className="inline-flex"><ResultIcon status={cycle.conclusion} className="size-3 [&_svg]:size-2" /></span>}
    {conclusions[cycle.conclusion]}
  </span>;
}

function CycleTrend({ cycles }: { cycles: PlanCycleHealth[] }) {
  if (!cycles.length) return <span className="text-muted-foreground">—</span>;
  const counts = { passed: 0, failed: 0, incomplete: 0 };
  for (const cycle of cycles) counts[cycle.conclusion]++;
  const label = `最近 ${cycles.length} 次：${[
    counts.passed && `${counts.passed} 次通过`,
    counts.failed && `${counts.failed} 次失败`,
    counts.incomplete && `${counts.incomplete} 次不完整`,
  ].filter(Boolean).join('，')}`;
  return <span role="img" aria-label={label} title={label} className="plan-trend-squares">
    {cycles.map(cycle => <i key={cycle.id} data-tone={cycle.conclusion === 'passed' ? 'pass' : cycle.conclusion === 'failed' ? 'fail' : 'warn'} />)}
  </span>;
}

function PlanIdentity({ plan }: { plan: PlanListEntry }) {
  const Icon = planKindIcons[plan.kind];
  return <>
    <Icon className="size-3.5 shrink-0 self-start text-muted-foreground" aria-hidden="true" />
    <span className="grid min-w-0 gap-px">
      <span className="truncate font-medium">{plan.name}</span>
      <span className={cn('truncate text-[11px] text-muted-foreground', plan.branch && 'font-mono')}>
        {plan.branch ?? '不限分支'}
      </span>
      <span className="plan-compact-meta text-[11px] text-muted-foreground">{kinds[plan.kind]} · {plan.checkCount} 项验证</span>
    </span>
  </>;
}

function PlanMetadata({ plan }: { plan: PlanListEntry }) {
  return <>
    <TableCell className="plan-kind text-muted-foreground">{kinds[plan.kind]}</TableCell>
    <TableCell className="plan-checks text-muted-foreground tabular-nums">{plan.checkCount}</TableCell>
    <TableCell className="plan-updated text-muted-foreground tabular-nums">
      <time dateTime={new Date(plan.createdAt).toISOString()} title={stamp(plan.createdAt)}>{shortStamp(plan.createdAt)}</time>
    </TableCell>
  </>;
}

function PlanChevron() {
  return <TableCell><ChevronRight aria-hidden="true" className="size-3.5 text-muted-foreground" /></TableCell>;
}

function PlanRow({ plan, selected, showTrend, open }: {
  plan: PlanListEntry; selected: boolean; showTrend: boolean; open: (element: HTMLElement) => void;
}) {
  const latest = plan.latestCycle;
  return <TableRow className="plan-row" data-state={selected ? 'selected' : undefined}>
    <TableCell>
      <Link {...planLink(plan.projectId, plan.id)} aria-current={selected ? 'true' : undefined} className="plan-link"
        title={plan.branch ? `${plan.name} · ${plan.branch}` : plan.name}
        onClick={event => {
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          open(event.currentTarget);
        }}>
        <PlanIdentity plan={plan} />
      </Link>
    </TableCell>
    <TableCell className="plan-recent">
      {latest ? <>
        <span className="plan-recent-line">
          <PlanOutcome cycle={latest} />
          <span className="text-[11px] text-muted-foreground tabular-nums">{latest.passed}/{latest.total}</span>
        </span>
        <time className="block text-[11px] text-muted-foreground tabular-nums" dateTime={new Date(latest.createdAt).toISOString()}>{shortStamp(latest.createdAt)}</time>
      </> : <span className="text-muted-foreground">尚未运行</span>}
    </TableCell>
    {showTrend && <TableCell className="plan-trend"><CycleTrend cycles={plan.recentCycles ?? []} /></TableCell>}
    <PlanMetadata plan={plan} />
    <PlanChevron />
  </TableRow>;
}

export function TestPlans({ projectId, regression }: { projectId: string; regression?: { project: Project; version?: string } }) {
  const plans = useResource<PlanListEntry[]>(`${projectPlans(projectId)}?health=1`, 0, !regression);
  const sets = useResource<RegressionRevision[]>(`/api/projects/${projectId}/regression-sets`, 0, Boolean(regression));
  const search = useSearch({ strict: false }) as PlanDirectorySearch;
  const navigate = useNavigate();
  const query = typeof search.q === 'string' ? search.q : '';
  const kind: PlanListEntry['kind'] | 'all' = search.planKind === 'sprint' || search.planKind === 'release' || search.planKind === 'regression'
    ? search.planKind : 'all';
  const status: PlanStatusFilter = planStatusValues.includes(search.planStatus as PlanStatusFilter)
    ? search.planStatus as PlanStatusFilter : 'all';
  const [side, setSide] = useState<PlanSideView>();
  const opener = useRef<{ view: PlanSideView; element: HTMLElement }>();
  const updateSearch = (patch: PlanDirectorySearch) => {
    void navigate({ to: '.', search: (previous: PlanDirectorySearch) => ({ ...previous, ...patch }), replace: true });
  };
  function openSide(view: PlanSideView, element: HTMLElement) {
    opener.current = { view, element };
    setSide(view);
  }
  function closeSide() {
    const opened = opener.current;
    if (!opened || opened.view !== side) return;
    opener.current = undefined;
    setSide(undefined);
    requestAnimationFrame(() => {
      if (!opener.current) opened.element.focus({ preventScroll: true });
    });
  }
  function updatePlans(saved: PlanRevision) {
    if (!plans.data) { plans.reload(); return; }
    const { id, projectId: savedProjectId, name, kind, branch, revision, createdAt, checks } = saved;
    const previous = plans.data.find(plan => plan.id === id);
    const projectName = previous?.projectName ?? savedProjectId;
    const summary = { id, projectId: savedProjectId, projectName, name, kind, branch, revision, createdAt, checkCount: checks.length,
      ...(previous?.recentCycles ? { latestCycle: previous.latestCycle, recentCycles: previous.recentCycles } : {}) };
    plans.update(current => current?.some(plan => plan.id === id)
      ? current.map(plan => plan.id === id ? summary : plan)
      : [summary, ...(current ?? [])]);
  }
  const visiblePlans = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (plans.data ?? []).filter(plan => (kind === 'all' || plan.kind === kind) && planMatchesStatus(plan, status) &&
      (!needle || `${plan.name} ${plan.branch ?? ''}`.toLowerCase().includes(needle)))
      .sort((left, right) => right.createdAt - left.createdAt);
  }, [plans.data, kind, status, query]);
  const hasTrend = (plans.data ?? []).some(plan => plan.recentCycles?.length);
  const secondary = side?.kind === 'detail' ? <TestPlanDetail key={side.planId} projectId={projectId} planId={side.planId} sideClose={closeSide} onSaved={updatePlans} />
    : side?.kind === 'create' ? <TestPlanEditor projectId={projectId} cancel={closeSide} done={saved => { updatePlans(saved); closeSide(); }} />
    : side?.kind === 'regression' ? <React.Fragment key={side.set?.id ?? 'new-set'}>
      <WorkspacePanelHeader title={side.set ? '编辑回归集' : '新建回归集'} onClose={closeSide}
        actions={side.set && <span className="text-xs text-muted-foreground tabular-nums">修订 {side.set.revision}</span>} />
      <div className="min-h-0 flex-1 overflow-auto p-4"><RegressionSetEditor projectId={projectId} set={side.set} cancel={closeSide} done={() => { closeSide(); sets.reload(); }} /></div>
    </React.Fragment> : undefined;
  if (regression) return <>
    <ProjectSectionHeader project={regression.project} view="regression" version={regression.version} count={sets.data?.length}>
      <Button className="max-[480px]:size-9" title="新建回归集" onClick={event => openSide({ kind: 'regression' }, event.currentTarget)}>
        <Plus aria-hidden="true" /><span className="max-[480px]:sr-only">新建回归集</span>
      </Button>
    </ProjectSectionHeader>
    <WorkspaceSplit secondary={secondary} secondaryLabel="回归集编辑器" primaryClassName="flex flex-col gap-0 overflow-hidden p-0 max-sm:p-0">
      <div className="min-h-0 flex-1 overflow-y-auto" data-scroll-restoration-id={`project-${projectId}-regression`}>
        {sets.error && <div className="m-3 flex items-center gap-2" role="alert">
          <span className="text-destructive">{sets.error}</span><Button variant="ghost" size="sm" onClick={sets.reload}>重试</Button>
        </div>}
        <ListTable label="回归集列表" className="workspace-table asset-list-table min-w-[21rem]" items={sets.data ?? []}
          loading={!sets.data && !sets.error} loadingRows={4} loadingLabel="正在加载回归集…"
          columns={[
            { header: '名称', className: 'min-w-32' }, { header: '用例数', className: 'w-20' },
            { header: '修订', className: 'w-16' }, { header: <span className="sr-only">操作</span>, className: 'w-16', skeletonWidth: 'w-4' },
          ]}
          renderRow={set => <TableRow key={set.id} data-state={side?.kind === 'regression' && side.set?.id === set.id ? 'selected' : undefined}>
            <TableCell><span className="flex items-center gap-2 font-medium wrap-anywhere"><Layers aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />{set.name}</span></TableCell>
            <TableCell className="text-muted-foreground tabular-nums">{set.cases.length}</TableCell>
            <TableCell className="text-muted-foreground tabular-nums">{set.revision}</TableCell>
            <TableCell className="text-right"><Button size="sm" variant="ghost" className="pointer-coarse:min-h-9" aria-label={`编辑 ${set.name}`}
              onClick={event => openSide({ kind: 'regression', set }, event.currentTarget)}>编辑</Button></TableCell>
          </TableRow>}
          empty={sets.data && <p className="workspace-empty" role="status">暂无回归集。将常用用例保存为回归集，供测试计划引用。</p>}
        />
      </div>
    </WorkspaceSplit>
  </>;
  return <section className="plan-directory flex min-h-0 flex-1 flex-col" aria-label="测试计划">
    <header className="workspace-strip plan-toolbar" data-side-open={side ? '' : undefined}>
      <div className="flex items-center gap-2">
        <h1>测试计划</h1>
        {plans.data && <span className="plan-count">
          {visiblePlans.length === plans.data.length ? visiblePlans.length : `${visiblePlans.length} / ${plans.data.length}`} 项
        </span>}
      </div>
      <div className="plan-filters">
        <label className="plan-search">
          <Search aria-hidden="true" />
          <Input type="search" value={query} onChange={event => updateSearch({ q: event.target.value || undefined })}
            placeholder="搜索计划或分支…" aria-label="搜索计划或分支" />
        </label>
        <NativeSelect aria-label="筛选计划类型" value={kind}
          onChange={event => updateSearch({ planKind: event.target.value === 'all' ? undefined : event.target.value })}>
          <option value="all">全部类型</option>
          <option value="sprint">迭代</option>
          <option value="release">发版</option>
          <option value="regression">持续回归</option>
        </NativeSelect>
        <NativeSelect aria-label="筛选计划状态" value={status}
          onChange={event => updateSearch({ planStatus: event.target.value === 'all' ? undefined : event.target.value })}>
          <option value="all">全部状态</option>
          <option value="attention">需要处理</option>
          <option value="passed">验证通过</option>
          <option value="none">尚未运行</option>
        </NativeSelect>
      </div>
      <Button className="plan-create" onClick={event => openSide({ kind: 'create' }, event.currentTarget)}>
        <Plus aria-hidden="true" />新建测试计划
      </Button>
    </header>
    <WorkspaceSplit secondary={secondary} primaryClassName="block overflow-hidden p-0 max-sm:p-0">
      <div className="@container/plan-directory h-full overflow-auto overscroll-contain" role="region" aria-label="测试计划列表"
        data-scroll-restoration-id={`project-${projectId}-plans`}>
        {plans.error && <div className="m-3 flex items-center gap-2" role="alert">
          <span className="text-destructive">{plans.error}</span><Button variant="ghost" onClick={plans.reload}>重试</Button>
        </div>}
        <ListTable label="计划及轮次" className="plan-table min-w-[19rem]"
          items={visiblePlans} loading={!plans.data && !plans.error} loadingLabel="正在加载测试计划…"
          columns={[
            { header: '计划' },
            { header: '最近轮次', className: 'plan-recent' },
            ...(hasTrend ? [{ header: '最近 8 次', className: 'plan-trend' }] : []),
            { header: '类型', className: 'plan-kind' },
            { header: '验证项', className: 'plan-checks' },
            { header: '更新时间', className: 'plan-updated' },
            { header: <span className="sr-only">查看计划</span>, className: 'w-8', skeletonWidth: 'w-3' },
          ]}
          renderRow={plan => <PlanRow key={plan.id} plan={plan}
            selected={side?.kind === 'detail' && side.planId === plan.id} showTrend={hasTrend}
            open={element => openSide({ kind: 'detail', planId: plan.id }, element)} />}
          empty={!plans.error && <div className="workspace-empty flex flex-wrap items-center gap-2">
            <p role="status">{plans.data?.length ? '没有匹配的计划' : '暂无测试计划'}</p>
            {Boolean(plans.data?.length) && <Button variant="ghost" size="sm"
              onClick={() => updateSearch({ q: undefined, planKind: undefined, planStatus: undefined })}>清除筛选</Button>}
          </div>}
        />
      </div>
    </WorkspaceSplit>
  </section>;
}

function PlanBranchDirectory({ projectId, branch, onSyncing }: { projectId: string; branch: string; onSyncing: (syncing: boolean) => void }) {
  const project = useResource<Project>(`/api/projects/${projectId}`);
  const { data, error, reload } = useResource<TestCatalog[]>(`/api/projects/${projectId}/catalogs`);
  const user = useResource<{ role: string }>('/api/me');
  const catalog = data?.find(item => item.status === 'ready' && item.branch === branch && item.configRevision === project.data?.configRevision);
  return <section aria-label="分支测试用例"><PlanBlock title="分支测试用例">
    <code className="wrap-anywhere">{branch}</code>
    <PlanError error={project.error || error || user.error} />
    {(project.error || error) && <Button type="button" variant="secondary" className="w-fit" onClick={() => { project.reload(); reload(); }}>重新读取目录</Button>}
    {project.data && data ? <>
        <ScanBranch projectId={projectId} branch={branch} role={user.data?.role} reload={reload} hasCatalog={Boolean(catalog)} onSyncing={onSyncing} />
        {catalog && <DirectoryCases key={catalog.catalogId} catalog={catalog} />}
      </> : !project.error && !error && <p role="status">正在读取测试目录…</p>}
  </PlanBlock></section>;
}

function DirectoryCases({ catalog }: { catalog: TestCatalog }) {
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const cases = useMemo(() => [...catalogCases(catalog).values()], [catalog]);
  const term = search.trim().toLowerCase();
  const visible = cases.filter(({ entry, suite }) => `${suite} ${entry.titlePath.join(' ')} ${entry.file}`.toLowerCase().includes(term));
  return <>
    <p className="text-sm text-muted-foreground"><code title={catalog.commit}>{catalog.commit.slice(0, 12)}</code> · {stamp(catalog.createdAt)} · {cases.length} 条用例</p>
    <Input aria-label="搜索分支用例" placeholder="搜索用例、文件或套件…" value={search} onChange={event => { setSearch(event.target.value); setOffset(0); }} />
    <ul className="grid gap-2 divide-y divide-border" aria-label="用例列表">{visible.slice(offset, offset + 50).map(({ entry, suite }) =>
      <li key={entry.caseId} className="min-w-0 pb-2"><span className="font-medium wrap-anywhere">{entry.titlePath.join(' › ')}{entry.duplicateIndex > 0 && ` #${entry.duplicateIndex + 1}`}</span>
        <p className="text-xs text-muted-foreground wrap-anywhere">{suite} · {entry.file}</p></li>)}</ul>
    {!visible.length && <p role="status">{cases.length ? '没有匹配的用例。' : '本次扫描未发现测试用例。'}</p>}
    {visible.length > 50 && <nav aria-label="分支用例分页" className="flex items-center gap-2">
      <Button type="button" variant="outline" disabled={!offset} onClick={() => setOffset(offset - 50)}>上一页</Button>
      <span className="text-sm text-muted-foreground">{offset + 1}–{Math.min(offset + 50, visible.length)} / {visible.length}</span>
      <Button type="button" variant="outline" disabled={offset + 50 >= visible.length} onClick={() => setOffset(offset + 50)}>下一页</Button>
    </nav>}
  </>;
}

function CycleForm({ projectId, plan, cycles, cancel }: { projectId: string; plan: PlanRevision; cycles: Array<Omit<TestCycle, 'resolution' | 'checks'>>; cancel: () => void }) {
  const navigate = useNavigate();
  const [scope, setScope] = useState<'catalog' | 'plan'>(plan.branch ? 'catalog' : 'plan');
  const { fullCatalog, checks, configurations, requiredCatalogs } = cycleScope(plan, scope);
  const needsCatalog = requiredCatalogs.size > 0;
  const project = useResource<Project>(`/api/projects/${projectId}`, 0, needsCatalog);
  const { data, error: catalogError, reload } = useResource<TestCatalog[]>(`/api/projects/${projectId}/catalogs`, 0, needsCatalog);
  const [defaultName] = useState(() => `测试轮次 · ${stamp(Date.now())}`);
  const [name, setName] = useState('');
  const [catalogIds, setCatalogIds] = useState<Record<string, string>>({});
  const [fullCatalogId, setFullCatalogId] = useState('');
  const [syncedCatalogId, setSyncedCatalogId] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [manualCommits, setManualCommits] = useState<Record<string, string>>({});
  const [builds, setBuilds] = useState<Record<string, string>>({});
  const [carryFrom, setCarryFrom] = useState('');
  const [execute, setExecute] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submission = useRef<{ payload: string; key: string }>();

  const configRevision = project.data?.configRevision;
  const catalogs = useMemo(() => data?.filter(catalog => catalog.status === 'ready' && catalog.configRevision === configRevision &&
    (!plan.branch || catalog.branch === plan.branch)) ?? [], [data, configRevision, plan.branch]);
  const catalogChoices = useMemo(() => new Map(plan.configurations.map(config => [config.id, config.scenario
    ? catalogs.filter(catalog => catalog.scenarios.some(scenario => scenario.name === config.scenario)) : catalogs])), [catalogs, plan.configurations]);
  const fullCatalogChoices = catalogs.filter(catalog => plan.configurations.every(config =>
    !config.scenario || catalog.scenarios.some(scenario => scenario.name === config.scenario)));
  const fullSelection = fullCatalogId || syncedCatalogId;
  const selectedFullCatalog = fullSelection ? fullCatalogChoices.find(catalog => catalog.catalogId === fullSelection) : fullCatalogChoices[0];
  const selectedCatalogs = useMemo(() => new Map([...catalogChoices].map(([id, choices]) => {
    if (fullCatalog) return [id, selectedFullCatalog];
    const selectedId = catalogIds[id] || syncedCatalogId;
    return [id, selectedId ? choices.find(catalog => catalog.catalogId === selectedId) : choices[0]];
  })), [catalogChoices, catalogIds, fullCatalog, selectedFullCatalog, syncedCatalogId]);
  const directoryCount = useMemo(() => selectedFullCatalog ? catalogCases(selectedFullCatalog).size : 0, [selectedFullCatalog]);
  const bindings = checks.filter(check => check.method === 'automated' || (check.method === 'either' && check.binding));
  const missingBindings = bindings.filter(check => !resolvePlanCheck(check, selectedCatalogs.get(check.configurationId)).selection).length;
  const runnableCount = fullCatalog ? directoryCount * configurations.length : bindings.length - missingBindings;
  const missingCatalogs = configurations.filter(config => requiredCatalogs.has(config.id) && !selectedCatalogs.get(config.id));
  const branch = plan.branch ?? project.data?.defaultBranch;
  const catalogProblem = project.error || catalogError;
  const catalogLoading = needsCatalog && (!project.data || !data) && !catalogProblem;
  const needsScan = !catalogLoading && !catalogProblem && missingCatalogs.length > 0;
  const showBranchScan = Boolean(branch && (syncing || needsScan || (plan.branch && needsCatalog && project.data && data)));
  const user = useResource<{ role: string }>('/api/me', 0, showBranchScan);
  const missingVersions = `${missingCatalogs.map(config => [config.name, config.scenario].filter(Boolean).join(' · ')).join('、')} 缺少可用的候选版本。`;
  const defaultBuild = (id: string, platform: string) => {
    const catalog = selectedCatalogs.get(id);
    return catalog ? `${platform}-${catalog.commit.slice(0, 12)}` : '';
  };
  const submitLabel = execute && needsCatalog ? '启动测试' : '创建轮次';

  function selectSyncedCatalog(scanId: string) {
    setSyncedCatalogId(scanId);
    setCatalogIds({});
    setFullCatalogId('');
    setBuilds(previous => Object.fromEntries(Object.entries(previous).filter(([id]) => !requiredCatalogs.has(id))));
    project.reload();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || syncing || !configurations.length || missingCatalogs.length || catalogProblem || (execute && needsCatalog && !runnableCount)) return;
    const candidates = configurations.map(config => {
      const catalog = requiredCatalogs.has(config.id) ? selectedCatalogs.get(config.id) : undefined;
      const build = builds[config.id]?.trim() || (catalog ? defaultBuild(config.id, config.platform) : '');
      return { configurationId: config.id, build, ...(catalog ? { catalogId: catalog.catalogId } : { commit: manualCommits[config.id]?.trim().toLowerCase() }) };
    });
    if (candidates.some(candidate => !candidate.build || ('commit' in candidate && !/^[a-f0-9]{40}$/.test(candidate.commit ?? '')))) {
      setError('请填写人工验证所用的完整 Git SHA 和构建标识。');
      return;
    }
    const body = { name: name.trim() || defaultName, revision: plan.revision, candidates,
      ...(plan.branch && !fullCatalog ? { scope: 'plan' as const } : {}),
      ...(carryFrom ? { carryFrom } : {}), execute: execute && needsCatalog };
    const payload = JSON.stringify(body);
    if (submission.current?.payload !== payload) submission.current = { payload, key: crypto.randomUUID() };
    setError('');
    setBusy(true);
    try {
      const cycle = await api<TestCycle>(`${projectPlans(projectId)}/${plan.id}/cycles`, 'POST', body, submission.current.key);
      await navigate(cycleLink(projectId, plan.id, cycle.id));
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  return <form onSubmit={submit}>
    <PlanBlock title={needsCatalog ? '运行测试' : '开启人工验证'}>
      {catalogLoading && <p role="status" className="text-muted-foreground">正在读取候选版本…</p>}
      <PlanError error={catalogProblem || user.error} />
      {catalogProblem && <Button type="button" variant="secondary" className="w-fit" onClick={() => { project.reload(); reload(); }}>重新读取候选版本</Button>}
      {showBranchScan && branch
        ? <ScanBranch key={branch} projectId={projectId} branch={branch} role={user.data?.role} reload={reload}
          hasCatalog={Boolean(data?.some(catalog => catalog.status === 'ready' && catalog.branch === branch && catalog.configRevision === configRevision))}
          emptyMessage={needsScan ? missingVersions : undefined} onSyncing={setSyncing} onSynced={selectSyncedCatalog} />
        : needsScan && <p role="status" className="text-muted-foreground">{missingVersions}</p>}
      {fullCatalog && fullCatalogChoices.length > 0 && <Field label="选择提交"><NativeSelect disabled={busy || syncing} value={fullSelection || selectedFullCatalog?.catalogId || ''}
        onChange={event => { setFullCatalogId(event.target.value); setBuilds({}); }}>
        {!selectedFullCatalog && <option value={fullSelection} disabled>同步的版本缺少所需场景，请选择其他提交</option>}
        {fullCatalogChoices.map(catalog => <option key={catalog.catalogId} value={catalog.catalogId}>{catalog.commit.slice(0, 12)} · {stamp(catalog.createdAt)}</option>)}
      </NativeSelect></Field>}
      <ul className="grid gap-2" aria-label="候选版本">
        {configurations.map(config => {
          const catalog = selectedCatalogs.get(config.id);
          const label = [config.name, config.environment, config.scenario].filter(Boolean).join(' · ');
          if (!requiredCatalogs.has(config.id)) return <li key={config.id}>
            <fieldset className="grid gap-2 border-t pt-2 @min-[28rem]:grid-cols-2" disabled={busy}>
              <legend className="px-1">{label} · 人工验证</legend>
              <Field label="候选提交（完整 Git SHA）"><Input required pattern="[a-fA-F0-9]{40}" value={manualCommits[config.id] ?? ''}
                onChange={event => setManualCommits({ ...manualCommits, [config.id]: event.target.value.trim() })} /></Field>
              <Field label="构建标识"><Input required maxLength={500} value={builds[config.id] ?? ''}
                onChange={event => setBuilds({ ...builds, [config.id]: event.target.value })} /></Field>
            </fieldset>
          </li>;
          if (!catalog) return null;
          return <li key={config.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 rounded bg-muted/50 px-3 py-2">
            <span className="font-medium wrap-anywhere">{label}</span>
            <span className="text-muted-foreground wrap-anywhere">{catalog.branch && `${catalog.branch} · `}<code title={catalog.commit}>{catalog.commit.slice(0, 12)}</code> · {stamp(catalog.createdAt)}</span>
          </li>;
        })}
      </ul>
      {needsCatalog && !catalogProblem && !missingCatalogs.length && <p role="status" className="text-muted-foreground">
        {runnableCount ? `${execute && !carryFrom ? '将提交' : '可运行'} ${runnableCount} 项自动化测试。` : '所选版本中没有匹配的自动化用例，请更换候选版本或检查计划中的用例绑定。'}
        {fullCatalog && runnableCount > 0 && `所选提交的全部 ${directoryCount} 条用例将在 ${configurations.length} 个配置中运行。`}
        {runnableCount > 0 && missingBindings > 0 && `另有 ${missingBindings} 项缺少可执行的绑定，请在轮次中查看。`}
      </p>}
      <details className="rounded border border-border px-3 py-2">
        <summary className="cursor-pointer font-medium">高级选项</summary>
        <fieldset className="mt-3 grid gap-3" disabled={busy}>
          {plan.branch && plan.checks.length > 0 && <Field label="运行范围"><NativeSelect value={scope} disabled={syncing} onChange={event => {
            setScope(event.target.value === 'plan' ? 'plan' : 'catalog');
            setBuilds({});
          }}><option value="catalog">所选提交的全部自动化用例</option><option value="plan">计划用例与已选回归集</option></NativeSelect></Field>}
          <Field label="轮次名称（可选）"><Input maxLength={500} placeholder={defaultName} value={name} onChange={event => setName(event.target.value)} /></Field>
          {configurations.filter(config => requiredCatalogs.has(config.id)).map(config => <fieldset key={config.id} className="grid gap-2 @min-[28rem]:grid-cols-2">
            <legend className="mb-1">{config.name} · {config.environment}</legend>
            {!fullCatalog && <Field label="候选版本"><NativeSelect value={catalogIds[config.id] ?? ''}
              onChange={event => setCatalogIds({ ...catalogIds, [config.id]: event.target.value })}>
              <option value="">{syncedCatalogId ? '本次同步的版本' : '最近扫描成功的匹配版本'}</option>
              {catalogChoices.get(config.id)?.map(catalog => <option key={catalog.catalogId} value={catalog.catalogId}>
                {catalog.branch ? `${catalog.branch} · ` : ''}{catalog.commit.slice(0, 12)}
              </option>)}
            </NativeSelect></Field>}
            <Field label="构建标识（可选）"><Input maxLength={500} placeholder={defaultBuild(config.id, config.platform)} value={builds[config.id] ?? ''}
              onChange={event => setBuilds({ ...builds, [config.id]: event.target.value })} /></Field>
          </fieldset>)}
          {needsCatalog && !plan.branch && <Link className="w-fit underline" to="/projects/$projectId/testcases" params={{ projectId }}>在测试用例中扫描新提交</Link>}
          {cycles.length > 0 && <Field label="沿用同构建同范围的通过项"><NativeSelect value={carryFrom} onChange={event => setCarryFrom(event.target.value)}>
            <option value="">从待执行开始</option>{cycles.map(cycle => <option key={cycle.id} value={cycle.id}>{cycle.name} · 修订 {cycle.revision}</option>)}
          </NativeSelect></Field>}
          {needsCatalog && <label className="flex gap-2"><input type="checkbox" checked={execute} onChange={event => setExecute(event.target.checked)} />创建后立即提交自动化测试</label>}
        </fieldset>
      </details>
      <PlanError error={error} />
      <div className="flex gap-2">
        <Button type="submit" disabled={busy || syncing || !configurations.length || Boolean(catalogProblem) || missingCatalogs.length > 0 || (execute && needsCatalog && !runnableCount)}>{busy ? '正在提交…' : submitLabel}</Button>
        <Button type="button" variant="secondary" onClick={cancel} disabled={busy}>取消</Button>
      </div>
    </PlanBlock>
  </form>;
}

export function TestPlanDetail({ projectId, planId, sideClose, onSaved }: { projectId: string; planId: string; sideClose?: () => void; onSaved?: (saved: PlanRevision) => void }) {
  const { data: plan, error, update } = useResource<PlanRevision>(`${projectPlans(projectId)}/${planId}`);
  const cycles = useResource<Array<TestCycle & { counts?: CycleSummary['counts']; conclusion?: keyof typeof conclusions; reports?: CycleReport[] }>>(`${projectPlans(projectId)}/${planId}/cycles?health=true`, 5000);
  const { data: project } = useResource<Project>(`/api/projects/${projectId}`);
  const archived = project?.archivedAt !== undefined;
  const [mode, setMode] = useState<'edit' | 'cycle' | 'promote'>();
  const [showCases, setShowCases] = useState(false);
  const [syncingCases, setSyncingCases] = useState(false);
  const [regressionCases, setRegressionCases] = useState(new Set<string>());
  const editButton = useRef<HTMLButtonElement>(null);
  const canAutomate = Boolean(plan && cycleScope(plan).requiredCatalogs.size);
  function closeEditor() {
    setMode(undefined);
    requestAnimationFrame(() => editButton.current?.focus({ preventScroll: true }));
  }
  const editor = mode === 'edit' && plan ? <TestPlanEditor projectId={projectId} plan={plan} cancel={closeEditor} done={saved => {
    update(saved);
    onSaved?.(saved);
    closeEditor();
  }} /> : undefined;
  const content = <>
    {!sideClose && <PageBreadcrumb parents={[{ label: '测试计划', destination: plansDestination(projectId) }]}
      current={plan?.name ?? planId} />}
    <PlanError error={error || cycles.error} />
    {!plan && !error && <p role="status">正在加载计划…</p>}
    {plan && <>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
        <div className="min-w-0">
          <h1 className="text-sm font-semibold wrap-anywhere">{plan.name}</h1>
          <p className="mt-1 text-xs text-muted-foreground wrap-anywhere" data-ui="lede">
            {kinds[plan.kind]} · 修订 {plan.revision} · 分支 {plan.branch ?? '不限'} · {plan.checks.length} 项验证 · {plan.author} · 更新于 {stamp(plan.createdAt)}
          </p>
        </div>
        {!mode && <div className="flex flex-wrap gap-2">
          {plan.branch && <Button variant="secondary" aria-expanded={showCases} disabled={syncingCases} onClick={() => setShowCases(!showCases)}>{showCases ? '收起测试用例' : '查看测试用例'}</Button>}
          <Button ref={editButton} variant={plan.checks.length || plan.branch ? 'secondary' : 'default'} disabled={syncingCases} onClick={() => setMode('edit')}>{plan.checks.length || plan.branch ? '编辑计划' : '添加用例'}</Button>
          {(plan.branch || plan.checks.length > 0) && <Button disabled={syncingCases || archived} onClick={() => setMode('cycle')}>{canAutomate ? '运行测试' : '开启人工验证'}</Button>}
        </div>}
      </div>
      {!mode && showCases && plan.branch && <PlanBranchDirectory key={plan.branch} projectId={projectId} branch={plan.branch} onSyncing={setSyncingCases} />}
      {mode === 'promote' && <PlanBlock title="从计划保存回归集">
        <fieldset className="grid gap-1"><legend className="text-muted-foreground">选择可重复验证的用例</legend>
          {plan.cases.map(entry => <label className="flex items-start gap-2" key={entry.caseKey}>
            <input className="mt-1" type="checkbox" checked={regressionCases.has(entry.caseKey)} onChange={event => {
              const next = new Set(regressionCases);
              if (event.target.checked) next.add(entry.caseKey); else next.delete(entry.caseKey);
              setRegressionCases(next);
            }} />{entry.title}
          </label>)}
        </fieldset>
        {regressionCases.size > 0 && <RegressionSetEditor key={[...regressionCases].sort().join('/')} projectId={projectId}
          initialCases={plan.cases.filter(entry => regressionCases.has(entry.caseKey)).map(entry => ({ ...entry, criteria: [], configurations: undefined }))}
          done={() => setMode(undefined)} cancel={() => setMode(undefined)} />}
        {!regressionCases.size && <Button className="w-fit" variant="secondary" onClick={() => setMode(undefined)}>取消</Button>}
      </PlanBlock>}
      {mode !== 'promote' && <>
        {!plan.branch && !plan.checks.length && <p role="status" className="workspace-empty text-muted-foreground">计划还没有验证项。绑定分支或加入用例后，即可开启测试。</p>}
        {mode === 'cycle' && <CycleForm key={plan.revision} projectId={projectId} plan={plan} cycles={cycles.data ?? []} cancel={() => setMode(undefined)} />}
        {!cycles.error && <PlanBlock title={<>测试轮次 {cycles.data && <span className="plan-count">{cycles.data.length}</span>}</>}
          action={<Button asChild variant="ghost"><Link to="/projects/$projectId/plan-reports" params={{ projectId }} search={{ planId }}><FileText aria-hidden="true" />查看计划报告历史</Link></Button>}>
          <ListTable
            label="测试轮次列表"
            className="workspace-table min-w-[38rem]"
            loading={!cycles.data && !cycles.error}
            loadingLabel="正在加载轮次…"
            columns={[
              { header: '轮次', className: 'min-w-40' },
              { header: '计划修订', className: 'w-24' },
              { header: '构建' },
              { header: '进度与结论' },
              { header: '报告' },
              { header: '创建时间', className: 'w-44' },
              { header: <span className="sr-only">查看轮次</span>, className: 'w-8', skeletonWidth: 'w-4' },
            ]}
            items={cycles.data ?? []}
            renderRow={cycle => <TableRow key={cycle.id}>
              <TableCell>
                <Link {...cycleLink(projectId, planId, cycle.id)} className="flex items-center gap-2 font-medium wrap-anywhere focus-visible:outline-2 focus-visible:outline-ring">
                  <Play aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />{cycle.name}
                </Link>
              </TableCell>
              <TableCell className="text-muted-foreground tabular-nums">{cycle.revision}</TableCell>
              <TableCell className="text-muted-foreground wrap-anywhere">{cycle.candidates.map(candidate => candidate.build).join('、') || '—'}</TableCell>
              <TableCell>{cycle.counts && `${cycle.counts.passed}/${cycle.counts.total} 已通过`}{cycle.conclusion && <p className="text-xs text-muted-foreground">{conclusions[cycle.conclusion]}</p>}</TableCell>
              <TableCell>{cycle.reports?.length ? <Link {...reportLink(cycle.reports[0].id)} className="underline">最新报告（{cycle.reports.length}）</Link> : '—'}</TableCell>
              <TableCell className="whitespace-nowrap text-muted-foreground">
                <time dateTime={new Date(cycle.createdAt).toISOString()}>{stamp(cycle.createdAt)}</time>
              </TableCell>
              <TableCell><ChevronRight aria-hidden="true" className="size-3.5 text-muted-foreground" /></TableCell>
            </TableRow>}
            empty={<p className="text-muted-foreground" role="status">还没有测试轮次。开启测试后可在这里查看进度与结果。</p>}
          />
        </PlanBlock>}
        <PlanBlock title={<>运行配置 <span className="plan-count">{plan.configurations.length}</span></>}>
            <ul className="grid gap-2">
              {plan.configurations.map(config => <li className="flex flex-wrap items-center gap-x-2 gap-y-1" key={config.id}>
                <span className="font-medium">{config.name}</span>
                <Badge variant="secondary">{config.platform === 'ios' ? 'iOS' : 'Android'}</Badge>
                <span className="text-muted-foreground wrap-anywhere">{config.environment}{config.scenario && ` · ${config.scenario}`}</span>
              </li>)}
            </ul>
        </PlanBlock>
        <PlanBlock title={<>验收来源 <span className="plan-count">{plan.sources.length}</span></>}>
            {plan.sources.length ? <ul className="grid gap-2">
              {plan.sources.map(source => <li className="grid min-w-0 gap-1" key={source.id}>
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <span className="font-medium wrap-anywhere">{source.title}</span>
                  <span className="shrink-0 text-muted-foreground">{source.criteria.length} 条验收标准</span>
                </div>
                {source.url && <a className="w-fit text-primary underline-offset-2 hover:underline" href={source.url} target="_blank" rel="noreferrer">打开来源</a>}
                {source.openQuestions.length > 0 && <p className="text-muted-foreground">{source.openQuestions.length} 个待澄清问题</p>}
              </li>)}
            </ul> : <p className="text-muted-foreground">未关联需求或缺陷来源。</p>}
        </PlanBlock>
        {!mode && plan.cases.length > 0 && <PlanBlock title={<>计划用例 <span className="plan-count">{plan.cases.length}</span></>}
          action={<Button variant="secondary" disabled={syncingCases} onClick={() => { setRegressionCases(new Set()); setMode('promote'); }}><Layers aria-hidden="true" />保存计划用例为回归集</Button>}>
          <ul className="divide-y">{plan.cases.map(entry => <li key={entry.caseKey} className="flex items-baseline gap-2 py-1.5">
            <span className="min-w-0 flex-1 wrap-anywhere">{entry.title}</span>
            <span className="text-muted-foreground">{methods[entry.method]}</span>
          </li>)}</ul>
        </PlanBlock>}
      </>}
    </>}
  </>;
  if (!sideClose) return <WorkspaceSplit secondary={editor} primaryClassName="plan-detail block gap-0 bg-card p-0 max-sm:p-0">{content}</WorkspaceSplit>;
  return editor ?? <>
    <WorkspacePanelHeader title="测试计划详情" onClose={sideClose} actions={<Button asChild variant="ghost" size="icon">
      <Link {...planLink(projectId, planId)} title="打开完整详情" aria-label="打开完整详情"><Maximize2 aria-hidden="true" /></Link>
    </Button>} />
    <div className="plan-detail min-h-0 flex-1 overflow-auto overscroll-contain bg-card">{content}</div>
  </>;
}

function ResultEvidence({ result, reportId }: { result: CheckResult['result']; reportId?: string }) {
  return <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
    {result.replay && <Link className="underline" to="/run-reports/$id" params={{ id: result.replay.id }} search={{ testId: result.replay.testId, attemptId: result.replay.attemptId, planReportId: reportId }}>查看回放</Link>}
    {result.requestId && <Link className="underline" to="/requests/$id" params={{ id: result.requestId }}>执行任务</Link>}
    {result.kind === 'automated' && result.status !== 'running' && result.requestId && !result.replay && <span className="text-muted-foreground">回放不可用</span>}
    {result.evidence?.map(url => <a className="underline" href={url} key={url} target="_blank" rel="noreferrer">人工证据</a>)}
    {result.carriedFrom && <span className="text-muted-foreground" title={result.carriedFrom}>沿用同构建验证</span>}
  </div>;
}

function ManualForm({ path, item, summary, close, done }: { path: string; item: CheckResult; summary: CycleSummary; close: () => void; done: () => void }) {
  const [status, setStatus] = useState('passed');
  const [note, setNote] = useState('');
  const [evidence, setEvidence] = useState('');
  const [build, setBuild] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const updateKey = () => setKey(crypto.randomUUID());
  const candidate = summary.cycle.candidates.find(candidate => candidate.configurationId === item.check.configurationId);
  return <form onSubmit={async event => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await api(`${path}/manual`, 'POST', { checkId: item.check.id, build, status, note, evidence: evidence.split('\n').map(line => line.trim()).filter(Boolean) }, key);
      done(); close();
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }}>
    <PlanSection title={`录入人工结果 · ${item.check.title}`}>
      {item.check.steps && <p className="whitespace-pre-wrap">{item.check.steps}</p>}
      {item.check.expected && <p className="whitespace-pre-wrap">预期结果　{item.check.expected}</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label={`实际构建（候选 ${candidate?.build ?? ''}）`}><Input required value={build} onChange={event => { setBuild(event.target.value); updateKey(); }} /></Field>
        <Field label="结果"><NativeSelect value={status} onChange={event => { setStatus(event.target.value); updateKey(); }}>
          {Object.entries(statuses).filter(([key]) => !['pending', 'running'].includes(key)).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
        </NativeSelect></Field>
        <Field label="验证记录"><Textarea required value={note} onChange={event => { setNote(event.target.value); updateKey(); }} /></Field>
        <Field label="HTTPS 证据链接（每行一项）"><Textarea value={evidence} onChange={event => { setEvidence(event.target.value); updateKey(); }} /></Field>
      </div>
      <PlanError error={error} />
      <div className="flex gap-2"><Button disabled={busy} type="submit">保存结果</Button><Button variant="secondary" type="button" onClick={close}>取消</Button></div>
    </PlanSection>
  </form>;
}

function Candidates({ summary: { plan, cycle } }: { summary: CycleSummary }) {
  return <ul className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
        {cycle.candidates.map(candidate => {
          const config = plan.configurations.find(config => config.id === candidate.configurationId);
          return <li key={candidate.configurationId} className="break-all">{config?.name} · {config?.environment} · {candidate.build} · <code title={candidate.commit}>{candidate.commit.slice(0, 12)}</code></li>;
        })}
      </ul>;
}

function Coverage({ summary: { plan, coverage } }: { summary: CycleSummary }) {
  return plan.sources.length > 0 && <PlanSection title="验收覆盖">
      <div className="grid gap-2">{plan.sources.map(source => <details key={source.id} className="rounded border border-border p-2" open={source.openQuestions.length > 0 || coverage.some(item => item.sourceId === source.id && item.status === 'uncovered') ? true : undefined}>
        <summary className="cursor-pointer break-words">{source.title} · {coverage.filter(item => item.sourceId === source.id && item.status === 'passed').length}/{source.criteria.length} 已验证</summary>
        {source.url && <a href={source.url} target="_blank" rel="noreferrer" className="my-1 inline-block underline">打开来源</a>}
        <ul className="my-1 grid gap-1">{source.criteria.map(criterion => {
          const item = coverage.find(row => row.sourceId === source.id && row.criterionId === criterion.id);
          return <li className="flex flex-wrap items-start gap-2 break-words" key={criterion.id}><Badge variant="secondary">{item && coverageStatuses[item.status]}</Badge><span>{criterion.text}</span></li>;
        })}</ul>
        {source.openQuestions.map(question => <p className="break-words text-muted-foreground" key={question}>待澄清　{question}</p>)}
      </details>)}</div>
    </PlanSection>;
}

function Summary({ summary, chooseManual, selected, select, requestId }: { summary: CycleSummary; requestId?: string; chooseManual?: (item: CheckResult) => void; selected?: Set<string>; select?: (id: string, checked: boolean) => void }) {
  const [filter, setFilter] = useState('all');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [configFilter, setConfigFilter] = useState('all');
  const [requestedPage, setPage] = useState(0);
  const { plan, items, counts } = summary;
  const rows = items.filter(item => (!requestId || item.result.requestId === requestId || item.history.some(result => result.requestId === requestId)) && (filter === 'all' || filter === item.result.status) &&
    (configFilter === 'all' || configFilter === item.check.configurationId) &&
    (sourceFilter === 'all' || item.check.sources.some(source => `${source.kind}/${source.id}` === sourceFilter)));
  const sourceOptions = new Map(items.flatMap(item => item.check.sources.map(source => [`${source.kind}/${source.id}`, source.title] as const)));
  const pageSize = 50;
  const page = Math.min(requestedPage, Math.max(0, Math.ceil(rows.length / pageSize) - 1));
  const offset = page * pageSize;
  return <>
    <PlanSection title="轮次总览" action={<Badge variant={summary.conclusion === 'failed' ? 'destructive' : 'secondary'}>{conclusions[summary.conclusion]}</Badge>}>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
        {Object.entries({ total: '预定验证', ...statuses }).map(([key, label]) => <div className="rounded bg-muted px-2 py-1.5" key={key}>
          <dt className="text-xs text-muted-foreground">{label}</dt><dd className="text-base font-medium tabular-nums">{counts[key as keyof typeof counts]}</dd>
        </div>)}
      </dl>
      <Candidates summary={summary} />
    </PlanSection>
    <Coverage summary={summary} />
    <PlanSection title="验证结果" action={<div className="flex flex-wrap items-center gap-2">
      <NativeSelect aria-label="筛选验证结果" value={filter} onChange={event => { setFilter(event.target.value); setPage(0); }}><option value="all">全部状态</option>{Object.entries(statuses).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</NativeSelect>
      <NativeSelect aria-label="筛选验证来源" value={sourceFilter} onChange={event => { setSourceFilter(event.target.value); setPage(0); }}><option value="all">全部来源</option>{[...sourceOptions].map(([key, label]) => <option value={key} key={key}>{label}</option>)}</NativeSelect>
      <NativeSelect aria-label="筛选运行配置" value={configFilter} onChange={event => { setConfigFilter(event.target.value); setPage(0); }}><option value="all">全部配置</option>{plan.configurations.map(config => <option value={config.id} key={config.id}>{config.name}</option>)}</NativeSelect>
    </div>}>
      {rows.length ? <Table><TableHeader><TableRow>{select && <TableHead className="w-8"><span className="sr-only">选择自动化项</span></TableHead>}
        <TableHead>验证项</TableHead><TableHead>配置</TableHead><TableHead>结果</TableHead><TableHead>记录与证据</TableHead>
      </TableRow></TableHeader><TableBody>{rows.slice(offset, offset + pageSize).map(item => <TableRow key={item.check.id}>
        {select && <TableCell>{item.check.method !== 'manual' && !item.issue && <input type="checkbox" aria-label={`选择 ${item.check.title} ${plan.configurations.find(config => config.id === item.check.configurationId)?.name ?? ''}`} checked={selected?.has(item.check.id) ?? false} onChange={event => select(item.check.id, event.target.checked)} />}</TableCell>}
        <TableCell className="whitespace-normal"><strong className="break-words">{item.check.title}</strong><p className="text-xs text-muted-foreground">{[item.check.module, ...new Set(item.check.sources.map(source => source.title))].filter(Boolean).join(' · ')}</p></TableCell>
        <TableCell className="whitespace-normal">{plan.configurations.find(config => config.id === item.check.configurationId)?.name}<p className="text-xs text-muted-foreground">{methods[item.check.method]}{item.check.required ? ' · 必测' : ''}</p></TableCell>
        <TableCell className="whitespace-normal"><Badge variant={item.result.status === 'failed' ? 'destructive' : 'secondary'}>{statuses[item.result.status]}</Badge>{item.result.retried && <p className="text-xs text-muted-foreground">含重试</p>}
          {item.issue && <p className="text-xs text-muted-foreground">{item.issue}</p>}{item.result.note && <p className="whitespace-pre-wrap text-xs text-muted-foreground">{item.result.note}</p>}
        </TableCell>
        <TableCell className="whitespace-normal"><div className="grid gap-1">
          <ResultEvidence result={item.result} />
          {chooseManual && item.check.method !== 'automated' && <Button className="w-fit" variant="ghost" onClick={() => chooseManual(item)}>录入人工结果</Button>}
          {item.history.length > 0 && <details><summary className="cursor-pointer text-muted-foreground">{item.history.length} 条记录</summary><ul className="grid gap-2 py-1">{item.history.map((result, index) => <li key={`${index}/${result.at}`}>
            {statuses[result.status]} · {result.author} · {stamp(result.at)}{result.note && <p className="break-words">{result.note}</p>}<ResultEvidence result={result} />
          </li>)}</ul></details>}
        </div></TableCell>
      </TableRow>)}</TableBody></Table> : <p className="text-muted-foreground">暂无符合条件的验证项</p>}
      {rows.length > pageSize && <nav aria-label="验证结果分页" className="flex items-center gap-2">
        <Button type="button" variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>上一页</Button>
        <span className="text-sm text-muted-foreground">{offset + 1}–{Math.min(offset + pageSize, rows.length)} / {rows.length}</span>
        <Button type="button" variant="outline" disabled={offset + pageSize >= rows.length} onClick={() => setPage(page + 1)}>下一页</Button>
      </nav>}
    </PlanSection>
  </>;
}

type CycleReport = { id: string; createdAt: number };

export function TestCyclePage({ projectId, planId, cycleId }: { projectId: string; planId: string; cycleId: string }) {
  const navigate = useNavigate();
  const path = cyclePath(projectId, planId, cycleId);
  const data = useResource<CycleSummary>(path, 3000);
  const reports = useResource<CycleReport[]>(`${path}/reports`, 5000);
  const { data: project } = useResource<Project>(`/api/projects/${projectId}`);
  const archived = project?.archivedAt !== undefined;
  const { requestId } = useSearch({ strict: false });
  const [selection, setSelection] = useState<{ requestId?: string; ids: Set<string> }>({ ids: new Set() });
  const selected = selection.requestId === requestId ? selection.ids : new Set<string>();
  const [manual, setManual] = useState<CheckResult>();
  const [publish, setPublish] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [publishKey, setPublishKey] = useState(() => crypto.randomUUID());
  const summary = data.data;
  const runnable = summary?.items.filter(item => (!requestId || item.result.requestId === requestId || item.history.some(result => result.requestId === requestId)) && item.check.method !== 'manual' && !item.issue && ['pending', 'blocked', 'failed', 'interrupted', 'skipped'].includes(item.result.status)) ?? [];
  async function execute(ids: string[]) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      await api(`${path}/execute`, 'POST', { checkIds: ids }, `${key}:${ids.join(',').length}:${ids[0]}`);
      setSelection({ requestId, ids: new Set() }); setKey(crypto.randomUUID()); data.reload();
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  return <>
    <PageBreadcrumb parents={[
      { label: '测试计划', destination: plansDestination(projectId) },
      { label: summary?.plan.name ?? planId, destination: planLink(projectId, planId) },
    ]} current={summary?.cycle.name ?? cycleId} />
    <PlanError error={data.error || error} />
    {!summary && !data.error && <p role="status">正在加载轮次…</p>}
    {summary && <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold tracking-tight wrap-anywhere">{summary.cycle.name}</h1>
          <p className="text-xs text-muted-foreground" data-ui="lede">
            {summary.plan.name} · 计划修订 {summary.plan.revision} · 分支 {summary.plan.branch ?? '不限'} · {summary.cycle.candidates.length} 个运行配置 · 创建于 {stamp(summary.cycle.createdAt)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={archived || busy || !runnable.length} onClick={() => { void execute(runnable.map(item => item.check.id)); }}>运行待测与失败项</Button>
          <Button variant="secondary" disabled={archived || busy || !selected.size} onClick={() => { void execute([...selected]); }}>运行所选项{selected.size ? ` (${selected.size})` : ''}</Button>
          <Button disabled={busy} onClick={() => setPublish(!publish)}>发布报告</Button>
        </div>
      </div>
      {reports.error && <PlanError error={reports.error} />}
      {!!reports.data?.length && <PlanSection title="已发布报告"><ul className="grid gap-1">
        {reports.data.map(report => <li key={report.id}><Link {...reportLink(report.id)} className="underline">{stamp(report.createdAt)}</Link></li>)}
      </ul></PlanSection>}
      {requestId && <p className="text-sm">正在查看任务 {requestId} 的验证项 <Link {...cycleLink(projectId, planId, cycleId)} className="underline">显示全部验证项</Link></p>}
      {publish && <form onSubmit={async event => {
        event.preventDefault();
        if (busy) return;
        setBusy(true); setError('');
        try { const report = await api<PlanReport>(`${path}/reports`, 'POST', { note }, publishKey); void navigate(reportLink(report.id)); }
        catch (cause) { setError((cause as Error).message); }
        finally { setBusy(false); }
      }}><PlanSection title="发布当前轮次报告"><Field label="剩余风险或评审备注（可选）"><Textarea value={note} onChange={event => { setNote(event.target.value); setPublishKey(crypto.randomUUID()); }} /></Field>
        <div className="flex gap-2"><Button type="submit" disabled={busy}>确认发布</Button><Button variant="secondary" type="button" onClick={() => setPublish(false)}>取消</Button></div>
      </PlanSection></form>}
      {manual && <ManualForm key={manual.check.id} path={path} item={manual} summary={summary} done={data.reload} close={() => setManual(undefined)} />}
      <Summary key={requestId ?? 'all'} summary={summary} requestId={requestId} selected={selected} select={archived ? undefined : (id, checked) => {
        const next = new Set(selected);
        if (checked) next.add(id); else next.delete(id);
        setSelection({ requestId, ids: next }); setKey(crypto.randomUUID());
      }} chooseManual={setManual} />
    </>}
  </>;
}

export function PlanReports({ projectId }: { projectId?: string }) {
  const navigate = useNavigate();
  const returnState = useWorkspaceReturn();
  const { offset = 0, planId, conclusion, review, since, until } = useSearch({ strict: false });
  const [filterOpen, setFilterOpen] = useState(false);
  const filterId = useId();
  const filterButton = useRef<HTMLButtonElement>(null);
  const activeFilters = [planId, conclusion, review, since, until].filter(Boolean).length;
  const setOffset = (value: number) => void navigate({ to: '.', search: { planId, conclusion, review, since, until, offset: value || undefined } });
  const query = new URLSearchParams({ offset: String(offset), ...(projectId ? { projectId } : {}), ...(planId ? { planId } : {}) });
  if (conclusion) query.set('conclusion', conclusion);
  if (review) query.set('review', review);
  if (since) query.set('since', String(new Date(`${since}T00:00:00`).getTime()));
  if (until) {
    const nextDay = new Date(`${until}T00:00:00`);
    nextDay.setDate(nextDay.getDate() + 1);
    query.set('until', String(nextDay.getTime()));
  }
  const { data, error, reload } = useResource<PlanReportList>(`/api/plan-reports?${query}`, 5000);
  const { data: plans } = useResource<PlanListEntry[]>(projectId ? projectPlans(projectId) : '/api/test-plans', 0, filterOpen);
  const planOptions = Array.isArray(plans) ? plans : [];
  const closeFilters = () => {
    setFilterOpen(false);
    filterButton.current?.focus();
  };
  return <ReportListWorkspace projectId={projectId} count={data?.items.length} offset={offset} hasMore={data?.hasMore}
    setOffset={setOffset} error={error} retry={reload}
    actions={<Button ref={filterButton} size="sm" variant={activeFilters ? 'secondary' : 'ghost'}
      aria-expanded={filterOpen} aria-controls={filterOpen ? filterId : undefined} onClick={() => setFilterOpen(open => !open)}>
      <SlidersHorizontal aria-hidden="true" />筛选{activeFilters > 0 && `（${activeFilters}）`}
    </Button>}
    filters={filterOpen && <form id={filterId} key={JSON.stringify([planId, conclusion, review, since, until])}
      className="report-list-filters flex flex-wrap items-end gap-2 px-3 pb-2 [&_label]:text-xs" aria-label="筛选计划报告" onInput={event => {
      if (!(event.target instanceof HTMLInputElement) || event.target.type !== 'date') return;
      const start = event.currentTarget.elements.namedItem('since') as HTMLInputElement;
      const end = event.currentTarget.elements.namedItem('until') as HTMLInputElement;
      start.max = end.value;
      end.min = start.value;
    }} onSubmit={event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const field = (key: string) => String(form.get(key) ?? '') || undefined;
      void navigate({ to: '.', search: { planId: field('planId'), conclusion: field('conclusion'), review: field('review'), since: field('since'), until: field('until') } });
      closeFilters();
    }}>
      <Field label="测试计划"><NativeSelect className="w-40" aria-label="测试计划" name="planId" defaultValue={planId ?? ''}><option value="">全部计划</option>
        {planId && !planOptions.some(plan => plan.id === planId) && <option value={planId}>{data?.items[0]?.planName ?? planId}</option>}
        {planOptions.map(plan => <option key={plan.id} value={plan.id}>{!projectId && plan.projectName ? `${plan.projectName} · ` : ''}{plan.name}</option>)}
      </NativeSelect></Field>
      <Field label="结论"><NativeSelect aria-label="结论" name="conclusion" defaultValue={conclusion ?? ''}><option value="">全部结论</option>
        {Object.entries(conclusions).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </NativeSelect></Field>
      <Field label="评审状态"><NativeSelect aria-label="评审状态" name="review" defaultValue={review ?? ''}><option value="">全部评审状态</option><option value="pending">待评审</option>
        {Object.entries(decisions).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </NativeSelect></Field>
      <Field label="发布起始日"><Input type="date" name="since" defaultValue={since} max={until} /></Field>
      <Field label="发布截止日"><Input type="date" name="until" defaultValue={until} min={since} /></Field>
      <Button type="submit" variant="secondary">应用</Button>
      {activeFilters > 0 && <Button asChild variant="ghost"><Link {...reportsDestination(projectId)} onClick={closeFilters}>清除筛选</Link></Button>}
    </form>}>
      {headingId => <ListTable
          labelledBy={headingId}
          className={cn('workspace-table report-list-table', projectId ? 'min-w-[46rem]' : 'min-w-[54rem]')}
          loading={!data && !error}
          loadingLabel="正在加载报告…"
          columns={[
            ...(!projectId ? [{ header: '项目', className: 'w-40' }] : []),
            { header: '计划', className: 'w-40 min-w-40 lg:w-[28%]' },
            { header: '轮次', className: 'min-w-52' },
            { header: '结论', className: 'w-32' },
            { header: '评审状态', className: 'w-24' },
            { header: '已通过 / 预定', className: 'w-32' },
            { header: '发布时间', className: 'w-40' },
            { header: <span className="sr-only">查看报告</span>, className: 'w-8', skeletonWidth: 'w-4' },
          ]}
          items={data?.items ?? []}
          renderRow={report => <TableRow key={report.id} className="relative">
            {!projectId && <TableCell className="text-muted-foreground wrap-anywhere">{report.projectName}</TableCell>}
            <TableCell>
              <Link {...reportLink(report.id)} state={returnState} className="flex items-center gap-2 font-medium wrap-anywhere after:absolute after:inset-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
                <FileText aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />{report.planName}
              </Link>
            </TableCell>
            <TableCell className="wrap-anywhere text-muted-foreground">{report.cycleName}
              {!!report.builds?.length && <p className="text-[11px]">{report.builds.join(' · ')}</p>}
            </TableCell>
            <TableCell><Badge variant="secondary" className={conclusionColors[report.conclusion]}>
              {report.conclusion === 'incomplete' ? <CircleDashed className="size-3" aria-hidden="true" /> : <ResultIcon status={report.conclusion} className="size-3 [&_svg]:size-2" />}
              {conclusions[report.conclusion]}
            </Badge></TableCell>
            <TableCell>{report.review && report.review !== 'pending' ? decisions[report.review] : '待评审'}</TableCell>
            <TableCell className="text-muted-foreground tabular-nums">{report.counts.passed} / {report.counts.total}</TableCell>
            <TableCell className="whitespace-nowrap text-muted-foreground tabular-nums"><time dateTime={new Date(report.createdAt).toISOString()}>{stamp(report.createdAt)}</time></TableCell>
            <TableCell><ChevronRight aria-hidden="true" className="size-3.5 text-muted-foreground" /></TableCell>
          </TableRow>}
          empty={data && <p className="workspace-empty" role="status">{activeFilters ? '没有匹配的计划报告' : '暂无已发布的计划报告'}</p>}
        />}
  </ReportListWorkspace>;
}

const conclusionColors = { passed: 'bg-pass-bg text-pass-ink', failed: 'bg-fail-bg text-fail-ink', incomplete: 'bg-warn-bg text-warn-ink' };
const decisions = { accepted: '接受结果', deferred: '暂缓决定', rejected: '要求补测' };

function ReportReviews({ report, saved }: { report: PlanReport; saved: (report: PlanReport) => void }) {
  const [editing, setEditing] = useState(false);
  const [decision, setDecision] = useState<keyof typeof decisions>('deferred');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState(() => crypto.randomUUID());
  return <PlanSection title="评审记录" action={<Button variant="secondary" onClick={() => setEditing(!editing)}>{editing ? '取消' : '记录评审决定'}</Button>}>
    {report.reviews?.map((review, index) => <div className="grid gap-1 border-b border-border pb-2" key={`${review.at}/${index}`}>
      <span>{decisions[review.decision]} · {review.author} · {stamp(review.at)}</span><p className="whitespace-pre-wrap break-words">{review.note}</p>
    </div>)}
    {!editing && !report.reviews?.length && <p className="text-muted-foreground">暂无评审记录</p>}
    {editing && <form className="grid gap-2" onSubmit={async event => {
      event.preventDefault();
      if (busy) return;
      setBusy(true); setError('');
      try {
        const review = await api<NonNullable<PlanReport['reviews']>[number]>(`/api/plan-reports/${report.id}/reviews`, 'POST', { decision, note }, key);
        saved({ ...report, reviews: [...(report.reviews ?? []), review] });
        setEditing(false); setNote(''); setKey(crypto.randomUUID());
      } catch (cause) { setError((cause as Error).message); }
      finally { setBusy(false); }
    }}>
      <Field label="评审决定"><NativeSelect value={decision} onChange={event => { setDecision(event.target.value as keyof typeof decisions); setKey(crypto.randomUUID()); }}>
        {Object.entries(decisions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </NativeSelect></Field>
      <Field label="决定依据"><Textarea required value={note} onChange={event => { setNote(event.target.value); setKey(crypto.randomUUID()); }} /></Field>
      <PlanError error={error} /><Button type="submit" className="w-fit" disabled={busy}>保存决定</Button>
    </form>}
  </PlanSection>;
}

function PublishedEvidence({ replay }: { replay: NonNullable<CheckResult['result']['replay']> }) {
  const { data, error } = useResource<ReportView>(`/api/run-reports/${replay.id}`);
  const attempt = data?.tests.find(item => item.testId === replay.testId && item.attemptId === replay.attemptId);
  if (error || (data && !attempt)) return <p className="text-muted-foreground">执行证据不可用</p>;
  if (!data || !attempt) return <p role="status">正在读取执行证据…</p>;
  return <AttemptEvidence report={data} attempt={attempt} fileUrl={path => reportFileUrl(data.id, false, path)} />;
}

function PublishedResults({ report, saved }: { report: PlanReport; saved: (report: PlanReport) => void }) {
  const { summary } = report;
  const { plan, cycle, items, conclusion } = summary;
  const [source, setSource] = useState('');
  const [config, setConfig] = useState('');
  const sources = new Map(items.flatMap(item => item.check.sources.map(entry => [`${entry.kind}/${entry.id}`, entry.title] as const)));
  const rows: ReportRow[] = items.map(({ check, result, issue, history }) => {
    const configuration = plan.configurations.find(item => item.id === check.configurationId);
    return {
      id: check.id, title: check.title, status: result.status,
      matches: (!config || config === check.configurationId) && (!source || check.sources.some(entry => `${entry.kind}/${entry.id}` === source)),
      context: [check.module, ...new Set(check.sources.map(entry => entry.title))].filter(Boolean).join(' · '),
      facts: <span className="report-facts">{configuration?.name} · {methods[check.method]}{check.required && ' · 必测'}{result.retried && ' · 含重试'}</span>,
      action: <ResultEvidence result={result} reportId={report.id} />,
      detail: () => <>
        {(issue || result.note) && <p className={result.status === 'failed' ? 'report-failure' : 'whitespace-pre-wrap'}>{[issue, result.note].filter(Boolean).join('\n')}</p>}
        {check.steps && <p className="whitespace-pre-wrap"><strong>验证步骤　</strong>{check.steps}</p>}
        {check.expected && <p className="whitespace-pre-wrap"><strong>预期结果　</strong>{check.expected}</p>}
        {result.replay && <PublishedEvidence replay={result.replay} />}
        {history.length ? <ol className="grid gap-2">{history.map((entry, index) => <li key={index} className="flex flex-wrap items-center gap-2">
          <ReportBadge status={entry.status} label={statuses[entry.status]} />{entry.author} · {stamp(entry.at)}
          {index < history.length - 1 && <>{entry.note}<ResultEvidence result={entry} reportId={report.id} /></>}
        </li>)}</ol> : <p className="text-muted-foreground">暂无验证记录</p>}
      </>,
    };
  });
  return <ReportSheet title={`${plan.name} · ${cycle.name}`} kind="计划测试报告" unit="验证项" rows={rows}
    verdict={<ReportBadge status={conclusion === 'incomplete' ? 'pending' : conclusion} label={conclusions[conclusion]} />}
    metadata={<><span>{plan.projectId}</span><span>修订 {plan.revision}</span><span>分支 {plan.branch ?? '不限'}</span>
      <span>{report.author} 发布于 {stamp(report.createdAt)}</span></>}
    notes={<><Candidates summary={summary} />{report.note && <p className="whitespace-pre-wrap">{report.note}</p>}</>}
    filters={<>
      {sources.size > 0 && <NativeSelect aria-label="筛选验证来源" value={source} onChange={event => setSource(event.target.value)}>
        <option value="">全部来源</option>{[...sources].map(([key, label]) => <option value={key} key={key}>{label}</option>)}
      </NativeSelect>}
      {plan.configurations.length > 1 && <NativeSelect aria-label="筛选运行配置" value={config} onChange={event => setConfig(event.target.value)}>
        <option value="">全部配置</option>{plan.configurations.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
      </NativeSelect>}
    </>}>
    <Coverage summary={summary} />
    <ReportReviews report={report} saved={saved} />
  </ReportSheet>;
}

export function PlanReportPage({ id }: { id: string }) {
  const currentProjectId = useWorkspaceProjectId();
  const { data: report, error, update } = useResource<PlanReport>(`/api/plan-reports/${id}`);
  const summary = report?.summary;
  useCloudPageDetails({ pageType: 'plan_report', projectId: summary?.plan.projectId, reportId: id, contextStatus: summary ? 'ready' : error ? 'unavailable' : 'loading' });
  return <div className="flex min-w-0 flex-col">
    <div className="order-last flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2 print:hidden">
      <PageBreadcrumb parents={[{ label: '测试报告', destination: reportsDestination(summary?.plan.projectId ?? currentProjectId) }]}
        current={summary ? `${summary.plan.name} · ${summary.cycle.name}` : id} />
      <div className="flex gap-2"><WorkspaceReturn />{summary && <Button asChild variant="secondary"><Link {...cycleLink(summary.plan.projectId, summary.plan.id, summary.cycle.id)}>查看测试轮次</Link></Button>}</div>
    </div>
    <PlanError error={error} />
    {!report && !error && <p role="status">正在加载报告…</p>}
    {report && <PublishedResults report={report} saved={update} />}
  </div>;
}
