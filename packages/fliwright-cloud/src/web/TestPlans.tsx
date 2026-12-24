import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './components/ui/dropdown-menu.js';
import { PlanCases } from './PlanCases.js';
import { RequestMonitor, RequestElapsed } from './RequestMonitor.js';
import type { ExecutionAttempt } from '@fliwright/cloud-protocol';
import React, { useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { ChevronRight, Ellipsis, CircleDashed, ClipboardCheck, Clock, FileText, Layers, ListChecks, Maximize2, Play, Plus, Repeat, Rocket, Search, SlidersHorizontal } from 'lucide-react';
import type { Project, TestCatalog } from '@fliwright/cloud-protocol';
import type { PlanRevision, RegressionRevision } from '../PlanScope.js';
import { ReportBadge, ReportSheet, type ReportRow } from './ReportSheet.js';
import { AttemptEvidence } from './ExecutionReport.js';
import { reportFileUrl } from './replay-model.js';
import type { ReleaseStatus, ReportView, CheckResult, CycleSummary, PlanCycleHealth, PlanListEntry, PlanReport, PlanReportList, TestCycle } from './api-contracts.js';
import { caseBindingIssue, catalogCases, cycleScope, resolvePlanCheck } from '../test-plan-configurations.js';
import { ScanBranch } from './BranchCatalogCases.js';
import { api } from './data.js';
import { useQuery } from '@tanstack/react-query';
import { queryKeyForPath, useResource } from './query.js';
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
import type { ProjectDirectory } from './WorkspaceHeader.js';
import { ListTable } from './ListTable.js';
import { cn } from './lib/utils.js';
import { WorkspacePanelHeader, WorkspaceSplit } from './WorkspaceSplit.js';

const statuses = { pending: '待执行', running: '已提交', passed: '通过', failed: '失败', blocked: '阻塞', skipped: '跳过', interrupted: '中断' };
const conclusions = { passed: '验证通过', failed: '有必测项失败', incomplete: '验证不完整' };
const coverageStatuses = { uncovered: '缺少用例', pending: '待验证', failed: '失败', passed: '通过' };
const stamp = (value: number) => new Date(value).toLocaleString('zh-CN');
const projectPlans = (projectId: string) => `/api/projects/${projectId}/test-plans`;
const planLink = (projectId: string, planId: string) => ({ to: '/projects/$projectId/plans/$planId', params: { projectId, planId } } as const);
const cycleLink = (projectId: string, planId: string, cycleId: string) => ({ to: '/projects/$projectId/plans/$planId/cycles/$cycleId', params: { projectId, planId, cycleId } } as const);
const reportLink = (reportId: string) => ({ to: '/plan-reports/$reportId', params: { reportId } } as const);

/** Cross-project plan directory used when no project is selected. */
export function AllTestPlans({ directory }: { directory: ProjectDirectory }) {
  const plans = useResource<PlanListEntry[]>('/api/test-plans');
  const projects = directory.data?.filter(project => project.archivedAt === undefined);
  const [creating, setCreating] = useState<Project | 'choose'>();
  const opener = useRef<HTMLElement>();
  function close() {
    setCreating(undefined);
    requestAnimationFrame(() => opener.current?.focus({ preventScroll: true }));
  }
  const secondary = creating === 'choose' ? <>
    <WorkspacePanelHeader title="新建测试计划" onClose={close} />
    <div className="p-3">
      {directory.error ? <div role="alert">{directory.error} <Button variant="ghost" onClick={directory.reload}>重试</Button></div>
        : !projects ? <p role="status">正在加载项目…</p>
        : !projects.length ? <p role="status">暂无可用项目。<Link className="text-primary" to="/projects">查看项目目录</Link></p>
        : <Field label="所属项目">
          <NativeSelect aria-label="所属项目" defaultValue="" onChange={event => {
            const selected = projects.find(project => project.id === event.target.value);
            if (selected) setCreating(selected);
          }}>
            <option value="" disabled>请选择项目</option>
            {projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
          </NativeSelect>
        </Field>}
    </div>
  </> : creating && <TestPlanEditor projectId={creating.id} projectName={creating.name} cancel={close} done={() => { close(); plans.reload(); }} />;
  return <PlanDirectory plans={plans} secondary={secondary} onCreate={element => {
    opener.current = element;
    setCreating(projects?.length === 1 ? projects[0] : 'choose');
  }}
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
  />;
}

type PlanSideView = { kind: 'create' } | { kind: 'detail'; planId: string } | { kind: 'regression'; set?: RegressionRevision };
type PlanDirectorySearch = { q?: string; planKind?: string; planStatus?: string };
const planStatusValues = ['all', 'attention', 'passed', 'none'] as const;
type PlanStatusFilter = (typeof planStatusValues)[number];
const planKindIcons: Record<PlanRevision['kind'], typeof ListChecks> = { sprint: ClipboardCheck, release: Rocket, regression: Repeat };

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

function PlanPreview({ projectId, planId, close, saved }: { projectId: string; planId: string; close: () => void; saved: (plan: PlanRevision) => void }) {
  const { data: plan, error, update } = useResource<PlanRevision>(`${projectPlans(projectId)}/${planId}`);
  const [editing, edit] = useState(false);
  if (editing && plan) return <TestPlanEditor projectId={projectId} plan={plan} done={value => { saved(value); update(value); edit(false); }} cancel={() => edit(false)} />;
  return <><WorkspacePanelHeader title="测试计划详情" onClose={close} actions={<Button asChild variant="ghost" size="icon">
    <Link {...planLink(projectId, planId)} aria-label="打开完整详情"><Maximize2 /></Link></Button>} />
    <PlanError error={error} />{plan && <><div className="plan-bar"><h1>{plan.name}</h1><Button variant="secondary" onClick={() => edit(true)}>{plan.checks.length || plan.branch ? '编辑计划' : '添加用例'}</Button></div>
    <div className="plan-bar">{plan.branch} · 修订 {plan.revision} · {plan.checks.length} 项验证</div>
    {plan.configurations.map(config => <div key={config.id} className="plan-bar">{config.name} · {config.environment}</div>)}</>}</>;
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
        >
        <PlanIdentity plan={plan} />
      </Link>
    </TableCell>
    <TableCell className="plan-recent">
      {latest ? <>
        <span className="plan-recent-line">
          {latest.counts?.running ? <span className="text-run-ink">运行中</span> : <PlanOutcome cycle={latest} />}
          <span className="tabular-nums">{latest.counts ? `${latest.total - latest.counts.pending - latest.counts.running}/${latest.total} 已结束` : `${latest.passed}/${latest.total} 通过`}</span>
        </span>
        {!!latest.counts?.failed && <Link className="relative z-10 text-destructive" {...cycleLink(plan.projectId, plan.id, latest.id)} search={{ failed: true }}>失败 {latest.counts.failed}</Link>}
      </> : <span className="text-muted-foreground">尚未运行</span>}
    </TableCell>
    {showTrend && <TableCell className="plan-trend"><CycleTrend cycles={plan.recentCycles ?? []} /></TableCell>}
    <PlanMetadata plan={plan} />
    <TableCell><Button variant="ghost" size="icon" className="relative z-10" aria-label={`预览 ${plan.name}`} onClick={event => open(event.currentTarget)}><ChevronRight /></Button></TableCell>
  </TableRow>;
}

export function TestPlans({ projectId, regression }: { projectId: string; regression?: { project: Project; version?: string } }) {
  const plans = useResource<PlanListEntry[]>(`${projectPlans(projectId)}?health=1`, 10000, !regression);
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
  const secondary = side?.kind === 'detail' ? <PlanPreview key={side.planId} projectId={projectId} planId={side.planId} close={closeSide} saved={updatePlans} />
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
  return <PlanDirectory projectId={projectId} plans={plans} visiblePlans={visiblePlans} hasTrend={hasTrend} secondary={secondary}
    onCreate={element => openSide({ kind: 'create' }, element)}
    clearFilters={() => updateSearch({ q: undefined, planKind: undefined, planStatus: undefined })}
    renderRow={plan => <PlanRow key={plan.id} plan={plan}
      selected={side?.kind === 'detail' && side.planId === plan.id} showTrend={hasTrend}
      open={element => openSide({ kind: 'detail', planId: plan.id }, element)} />}>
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
  </PlanDirectory>;
}

function PlanDirectory({ projectId, plans, visiblePlans = plans.data ?? [], hasTrend, secondary, onCreate, renderRow, clearFilters, children }: {
  projectId?: string;
  plans: ReturnType<typeof useResource<PlanListEntry[]>>;
  visiblePlans?: PlanListEntry[];
  hasTrend?: boolean;
  secondary?: React.ReactNode;
  onCreate: (element: HTMLElement) => void;
  renderRow: (plan: PlanListEntry) => React.ReactNode;
  clearFilters?: () => void;
  children?: React.ReactNode;
}) {
  return <section className="plan-directory flex min-h-0 flex-1 flex-col" aria-label="测试计划">
    <header className="workspace-strip plan-toolbar" data-side-open={secondary ? '' : undefined}>
      <div className="flex items-center gap-2">
        <h1>测试计划</h1>
        {plans.data && <span className="plan-count">
          {visiblePlans.length === plans.data.length ? visiblePlans.length : `${visiblePlans.length} / ${plans.data.length}`} 项
        </span>}
      </div>
      {children}
      <Button className={cn('plan-create', !projectId && 'ml-auto')} disabled={Boolean(secondary && !projectId)} onClick={event => onCreate(event.currentTarget)}>
        <Plus aria-hidden="true" />新建测试计划
      </Button>
    </header>
    <WorkspaceSplit secondary={secondary} primaryClassName="block overflow-hidden p-0 max-sm:p-0">
      <div className="@container/plan-directory h-full overflow-auto overscroll-contain" role="region" aria-label="测试计划列表"
        data-scroll-restoration-id={projectId ? `project-${projectId}-plans` : 'all-test-plans'}>
        {plans.error && <div className="m-3 flex items-center gap-2" role="alert">
          <span className="text-destructive">{plans.error}</span><Button variant="ghost" onClick={plans.reload}>重试</Button>
        </div>}
        <ListTable label={projectId ? '计划及轮次' : '全部测试计划'} className="plan-table min-w-[19rem]"
          items={visiblePlans} loading={!plans.data && !plans.error} loadingLabel="正在加载测试计划…"
          columns={[
            { header: '计划' },
            projectId ? { header: '最近轮次', className: 'plan-recent' } : { header: '项目', className: 'w-[30%]' },
            ...(hasTrend ? [{ header: '最近 8 次', className: 'plan-trend' }] : []),
            { header: '类型', className: 'plan-kind' },
            { header: '验证项', className: 'plan-checks' },
            { header: '更新时间', className: 'plan-updated' },
            { header: <span className="sr-only">查看计划</span>, className: projectId ? 'w-12' : 'w-8', skeletonWidth: 'w-3' },
          ]}
          renderRow={renderRow}
          empty={!plans.error && <div className="workspace-empty flex flex-wrap items-center gap-2">
            <p role="status">{plans.data?.length ? '没有匹配的计划' : '暂无测试计划'}</p>
            {plans.data?.length && clearFilters ? <Button variant="ghost" size="sm"
              onClick={clearFilters}>清除筛选</Button> : null}
          </div>}
        />
      </div>
    </WorkspaceSplit>
  </section>;
}

function CycleForm({ projectId, plan, cycles, cancel }: { projectId: string; plan: PlanRevision; cycles: Array<Omit<TestCycle, 'resolution' | 'checks'>>; cancel: () => void }) {
  const navigate = useNavigate();
  const [scope, setScope] = useState<'catalog' | 'plan'>(plan.branch && plan.scope !== 'plan' ? 'catalog' : 'plan');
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
  const catalogRuns = useMemo(() => {
    if (!fullCatalog || !selectedFullCatalog) return 0;
    let count = 0;
    for (const { entry } of catalogCases(selectedFullCatalog).values()) {
      for (const config of configurations) if (!caseBindingIssue(entry, config.platform)) count++;
    }
    return count;
  }, [fullCatalog, selectedFullCatalog, configurations]);
  const bindings = checks.filter(check => check.method === 'automated' || (check.method === 'either' && check.binding));
  const missingBindings = bindings.filter(check => !resolvePlanCheck(check, selectedCatalogs.get(check.configurationId),
    configurations.find(config => config.id === check.configurationId)?.platform).selection).length;
  const runnableCount = fullCatalog ? catalogRuns : bindings.length - missingBindings;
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
      ...(plan.branch && (!fullCatalog || plan.scope === 'plan') ? { scope } : {}),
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
          {plan.branch && (plan.checks.length > 0 || plan.scope === 'plan') && <Field label="运行范围"><NativeSelect value={scope} disabled={syncing} onChange={event => {
            setScope(event.target.value === 'plan' ? 'plan' : 'catalog');
            setBuilds({});
          }}><option value="catalog">所选提交的全部自动化用例</option><option value="plan">计划用例与已选回归集</option></NativeSelect></Field>}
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
        {fullCatalog && runnableCount > 0 && '仅运行已启用且与配置平台匹配的用例。'}
        {runnableCount > 0 && missingBindings > 0 && `另有 ${missingBindings} 项缺少可执行的绑定，请在轮次中查看。`}
      </p>}
      <details className="rounded border border-border px-3 py-2">
        <summary className="cursor-pointer font-medium">高级选项</summary>
        <fieldset className="mt-3 grid gap-3" disabled={busy}>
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

type PlanView = '测试执行' | '测试用例' | '需求覆盖' | '测试报告' | '设置';
type CycleEntry = Omit<TestCycle, 'resolution' | 'checks'> & { counts?: CycleSummary['counts']; conclusion?: keyof typeof conclusions };

export function TestPlanDetail({ projectId, planId, cycleId }: { projectId: string; planId: string; cycleId?: string }) {
  const navigate = useNavigate();
  const base = `${projectPlans(projectId)}/${planId}`;
  const { data: plan, error, update } = useResource<PlanRevision>(base);
  const cycles = useResource<CycleEntry[]>(`${base}/cycles?health=true`, 10000);
  const project = useResource<Project>(`/api/projects/${projectId}`);
  const archived = project.data?.archivedAt !== undefined;
  const [view, setView] = useState<PlanView>();
  const [mode, setMode] = useState<'cases' | 'sets' | 'settings' | 'sources' | 'cycle'>();
  const [dirty, setDirty] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [initialCycle, setInitialCycle] = useState<string>();
  const current = cycleId ?? initialCycle ?? cycles.data?.find(cycle => cycle.counts?.running)?.id ?? cycles.data?.[0]?.id;
  React.useEffect(() => { if (current && !cycleId) setInitialCycle(current); }, [current, cycleId]);
  const active = view ?? (current ? '测试执行' : '测试用例');
  const path = `${base}/cycles/${current}`;
  const cycle = useResource<CycleSummary>(path, active === '测试执行' ? 3000 : 0, !!current);
  const reports = useResource<CycleReport[]>(`${path}/reports`, 0, !!current && active === '测试报告');
  const close = () => setMode(undefined);
  const locked = dirty || syncing || !!mode;
  const panel = plan && mode && (mode === 'cycle' ? <>
    <WorkspacePanelHeader title="新建轮次" onClose={close} />
    <div className="overflow-auto"><CycleForm projectId={projectId} plan={plan} cycles={cycles.data ?? []} cancel={close} /></div>
  </> : <TestPlanEditor initialTab={mode} projectId={projectId} plan={plan} cancel={close} done={saved => { update(saved); close(); }} />);
  const summary = cycle.data;
  const [casesVisited, visitCases] = useState(false);
  React.useEffect(() => { if (cycles.data && active === '测试用例') visitCases(true); }, [cycles.data, active]);
  const picker = current && plan && <>
          <NativeSelect aria-label="测试轮次" value={current} disabled={locked} onChange={event => void navigate(cycleLink(projectId, planId, event.target.value))}>
            {!cycles.data?.some(item => item.id === current) && <option value={current}>{summary?.cycle.name ?? current}</option>}
            {cycles.data?.map(item => <option value={item.id} key={item.id}>{item.name} · v{item.revision}</option>)}
          </NativeSelect>
          {summary && <>
            {summary.plan.revision !== plan.revision && <span className="text-warn-ink">本轮使用修订 {summary.plan.revision}，最新修订 {plan.revision} 下轮生效</span>}
            {active === '测试执行' && <Progress summary={summary} />}
          </>}
  </>;
  return <WorkspaceSplit secondary={panel} primaryClassName="plan-pane plan-workspace">
    <header className="plan-bar plan-heading">
      <PageBreadcrumb parents={[{ label: '测试计划', destination: plansDestination(projectId) },
        ...(cycleId ? [{ label: plan?.name ?? planId, destination: planLink(projectId, planId) }] : [])]}
        current={cycleId ? summary?.cycle.name ?? cycleId : plan?.name ?? planId} />
      {plan && <>
        <nav className="plan-switch" aria-label="计划视图">
          {(['测试执行', '测试用例'] as const).map(name => <Button key={name} variant="ghost" aria-pressed={name === active} onClick={() => setView(name)}>{name}</Button>)}
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger aria-label="更多计划视图" className="inline-flex h-7 items-center gap-1 rounded-md px-2 hover:bg-muted">
              {active !== '测试执行' && active !== '测试用例' && active}<Ellipsis className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {(['需求覆盖', '测试报告', '设置'] as const).map(name => <DropdownMenuItem key={name} onClick={() => setView(name)}>{name}</DropdownMenuItem>)}
            </DropdownMenuContent>
          </DropdownMenu>
        </nav>
        {!archived && <div className="plan-tools">
          <Button variant="ghost" className="plan-edit" disabled={locked} onClick={() => setMode('settings')}>编辑计划</Button>
          {(plan.branch || plan.checks.length > 0) && <Button disabled={locked} onClick={() => setMode('cycle')}><Play />{cycleScope(plan).requiredCatalogs.size ? '运行测试' : '开启人工验证'}</Button>}
        </div>}</>}
    </header>
    <PlanError error={error || cycles.error || project.error} />
    {plan && <>
      {active !== '测试用例' && active !== '设置' && <>
        {active !== '测试执行' && current && <div className="plan-bar">{picker}</div>}
        <PlanError error={cycle.error} />
        {!summary && !cycle.error && <p className="workspace-empty" role="status">{current || !cycles.data ? '正在加载轮次…' : '尚未运行'}</p>}
      </>}
      <section className="plan-view" hidden={active !== '测试用例'}>
        {(active === '测试用例' || casesVisited) && <PlanCases key={plan.revision} plan={plan} project={project.data} saved={update} edit={setMode} readOnly={archived || !!mode} dirty={setDirty} syncing={setSyncing} />}
      </section>
      {summary && <section className="plan-view" hidden={active !== '测试执行'}>
        <Execution picker={picker} key={summary.cycle.id} summary={summary} path={path} reload={cycle.reload} archived={archived} active={active === '测试执行'} />
      </section>}
      {active === '需求覆盖' && <div className="overflow-auto p-3">
        {!archived && <Button variant="secondary" disabled={locked} onClick={() => setMode('sources')}>管理需求与缺陷</Button>}
        {summary ? <Coverage summary={summary} /> : plan.sources.map(source => <p className="py-2" key={source.id}>{source.title} · {source.criteria.length} 条标准</p>)}
        {!(summary?.plan ?? plan).sources.length && <p className="workspace-empty">未关联需求或缺陷</p>}
      </div>}
      {active === '测试报告' && <div className="overflow-auto p-3"><Button asChild variant="secondary"><Link to="/projects/$projectId/plan-reports" params={{ projectId }} search={{ planId }}>查看计划报告历史</Link></Button>
        <PlanError error={reports.error} />
        {reports.data?.map(report => <Link key={report.id} className="block border-b py-3 text-primary" {...reportLink(report.id)}>{report.release && `${report.release.version} · ${releaseLabels[report.release.status]} · `}{stamp(report.createdAt)}</Link>)}
        {reports.data?.length === 0 && <p className="workspace-empty">本轮尚未发布报告</p>}
      </div>}
      {active === '设置' && <div className="overflow-auto">{!archived && <Button className="m-2 md:hidden" disabled={locked} onClick={() => setMode('settings')}>编辑计划</Button>}<div className="plan-bar">修订 {plan.revision} · {kinds[plan.kind]} · {plan.branch ?? '不限分支'} · {plan.author} · {stamp(plan.createdAt)}</div>
        {plan.configurations.map(item => <div className="plan-bar" key={item.id}>{item.name} · {item.platform} · {item.environment} {item.scenario}</div>)}
      </div>}
    </>}
  </WorkspaceSplit>;
}

export const TestCyclePage = TestPlanDetail;

function Progress({ summary }: { summary: CycleSummary }) {
  const { counts, conclusion } = summary;
  const done = counts.total - counts.pending - counts.running;
  return <><progress aria-label="轮次进度" max={counts.total || 1} value={done} />
    <strong>已结束 {done}/{counts.total} · {counts.total ? Math.floor(done * 100 / counts.total) : 0}%</strong>
    {!counts.running && !counts.pending && <span>{conclusions[conclusion]}</span>}
    {!!summary.cycle.candidates.length && <details className="plan-builds"><summary>构建</summary><Candidates summary={summary} /></details>}</>;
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

const releaseLabels = { queued: '等待发布', deploying: '正在部署', verifying: '正在验证页面', published: '已发布', failed: '发布失败' };
type CycleReport = { id: string; createdAt: number; release?: ReleaseStatus };
const liveLabels = { preparing: '准备中', finalizing: '收尾中', queued: '排队中', running: '执行中', pending: '待执行', failed: '失败', passed: '通过', blocked: '阻塞', skipped: '跳过', interrupted: '中断' };
function liveStatus({ result }: CheckResult) {
  if (result.status !== 'running') return result.status;
  switch (result.requestState) {
    case 'queued': return 'queued';
    case 'assigned': case 'preparing': return 'preparing';
    case 'finalizing': return 'finalizing';
    default: return 'running';
  }
}
function LiveMonitor({ requestId, finished }: { requestId: string; finished: boolean }) {
  const { data, error } = useResource<{ attempts: ExecutionAttempt[] }>(`/api/requests/${encodeURIComponent(requestId)}`, finished ? 0 : 3000);
  const attempt = data?.attempts.at(-1);
  return <><PlanError error={error} />{data && <RequestMonitor requestId={requestId} attempts={data.attempts} attemptId={attempt?.attemptId} finished={finished}
    info={<span>{attempt?.workerId ?? '等待分配 Worker'}</span>} />}</>;
}

function Execution({ summary, path, reload, archived, active, picker }: { picker: React.ReactNode; summary: CycleSummary; path: string; reload: () => void; archived: boolean; active: boolean }) {
  const navigate = useNavigate();
  const { requestId, failed } = useSearch({ strict: false });
  const { plan, cycle } = summary;
  const [submitted, setSubmitted] = useState(new Set<string>());
  const [filter, setFilter] = useState(failed ? 'failed' : 'all');
  const [more, showMore] = useState(false);
  const [config, setConfig] = useState('');
  const [source, setSource] = useState('');
  const [query, search] = useState('');
  const [page, setPage] = useState(0);
  const [picked, pick] = useState<string>();
  const [selected, select] = useState(new Set<string>());
  const [manual, setManual] = useState(false);
  const [publish, setPublish] = useState(false);
  const [version, setVersion] = useState('');
  const [confirmation, confirm] = useState('');
  const release = summary.release;
  const confirmationKey = `${release?.fingerprint}:${version}`;
  const ready = !!release && release.canPublish && !release.reason && !archived;
  const signed = confirmation === confirmationKey;
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submission = useRef<{ body: string; key: string }>();
  const term = query.trim().toLowerCase();
  const sources = new Map<string, string>();
  const totals = { failed: 0, running: 0, preparing: 0, finalizing: 0, queued: 0, pending: 0, passed: 0, blocked: 0, skipped: 0, interrupted: 0 };
  const matches = summary.items.filter(item => {
    const { check } = item;
    for (const origin of check.sources) if (origin.kind !== 'additional') sources.set(`${origin.kind}/${origin.id}`, origin.title);
    if ((requestId && item.result.requestId !== requestId && !item.history.some(record => record.requestId === requestId)) ||
      (config && config !== check.configurationId) || (source && !check.sources.some(origin => `${origin.kind}/${origin.id}` === source)) ||
      (term && !`${check.title} ${check.module ?? ''}`.toLowerCase().includes(term))) return false;
    totals[liveStatus(item)]++;
    return true;
  });
  const tracked = matches.filter(item => submitted.has(item.check.id));
  const rows = filter === 'submitted' ? tracked : matches.filter(item => filter === 'all' || liveStatus(item) === filter);
  const start = Math.min(page, Math.max(0, Math.ceil(rows.length / 50) - 1)) * 50;
  const runnable = rows.filter(item => !archived && item.check.method !== 'manual' && !item.issue && !['running', 'passed'].includes(item.result.status));
  const ids = new Set(runnable.map(item => item.check.id));
  const chosen = [...selected].filter(id => ids.has(id));
  const failures = runnable.filter(item => item.result.status === 'failed');
  const detail = summary.items.find(item => item.check.id === picked);
  const close = () => { pick(undefined); setManual(false); setPublish(false); confirm(''); };
  const reset = () => { select(new Set()); setPage(0); close(); };
  async function submit(action: 'reports' | 'execute', payload: { note: string; version?: string; confirmed?: boolean; fingerprint?: string } | { checkIds: string[] }) {
    if (busy) return;
    const body = JSON.stringify(payload);
    if (submission.current?.body !== body) submission.current = { body, key: crypto.randomUUID() };
    setBusy(true); setError('');
    try {
      const result = await api<{ id: string }>(`${path}/${action}`, 'POST', payload, submission.current.key);
      submission.current = undefined;
      if (action === 'reports') await navigate(reportLink(result.id));
      else if ('checkIds' in payload) {
        select(new Set()); setPage(0);
        setSubmitted(new Set(payload.checkIds)); setFilter('submitted');
        if (picked && !payload.checkIds.includes(picked)) close();
        await reload();
      }
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  const panel = publish && release ? <>
    <WorkspacePanelHeader title="创建发版报告" onClose={close} busy={busy} />
    <form className="grid gap-4 overflow-auto p-4 text-sm" onSubmit={event => {
      event.preventDefault();
      if (ready && signed) void submit('reports', { note, version, confirmed: true, fingerprint: release.fingerprint });
    }}>
      <div className="grid gap-1"><strong>{plan.name} · {cycle.name}</strong>
        <span>已通过 {summary.counts.passed} / {summary.counts.total} 项</span>
        <Candidates summary={summary} />
      </div>
      <Field label="发版版本"><Input aria-label="发版版本" required maxLength={100} value={version} placeholder="例如 v2.8.0"
        onChange={event => { setVersion(event.target.value); confirm(''); }} /></Field>
      <Field label="Cloud 内部备注（可选）"><Textarea value={note} onChange={event => setNote(event.target.value)} /></Field>
      <div className="grid gap-1 text-muted-foreground"><span>以下站点的项目成员可查看计划名称、构建、提交、验证项名称和最终结果。</span>
        <span className="break-all">{release.pages}</span></div>
      {ready ? <label className="flex items-start gap-2"><input className="mt-1" aria-label="确认满足发版要求" type="checkbox" checked={signed}
        onChange={event => confirm(event.target.checked ? confirmationKey : '')} />我已核对最终构建和测试范围，确认满足发版要求</label>
        : <p role="status">{archived ? '项目已归档' : release.reason ?? '请由管理员确认发版'}</p>}
      <Button type="submit" aria-label="创建并发布发版报告" disabled={busy || !ready || !signed || !version.trim()}>创建并发布发版报告</Button>
      <PlanError error={error} />
    </form>
  </> : publish ? <>
    <WorkspacePanelHeader title="发布当前轮次报告" onClose={close} busy={busy} />
    <form className="grid gap-3 p-3" onSubmit={event => { event.preventDefault(); void submit('reports', { note }); }}>
      <Field label="剩余风险或评审备注（可选）"><Textarea value={note} onChange={event => setNote(event.target.value)} /></Field>
      <Button type="submit" disabled={busy}>确认发布</Button><PlanError error={error} />
    </form>
  </> : detail && <>
    <WorkspacePanelHeader title={detail.check.title} onClose={close} />
    <div className="min-h-0 overflow-auto">
      <div className="plan-bar">{liveLabels[liveStatus(detail)]} · {methods[detail.check.method]} · {detail.check.required ? '必测' : '选测'}
        <ResultEvidence result={detail.result} />
        {!archived && detail.check.method !== 'automated' && !manual && <Button variant="secondary" onClick={() => setManual(true)}>录入人工结果</Button>}
      </div>
      {(detail.issue || detail.result.note) && <p className="whitespace-pre-wrap p-3 wrap-anywhere">{detail.issue} {detail.result.note}</p>}
      {manual && <ManualForm key={detail.check.id} path={path} item={detail} summary={summary} done={reload} close={() => setManual(false)} />}
      {!!detail.history.length && <details className="p-3"><summary>执行记录 {detail.history.length}</summary>{detail.history.map((result, i) => <div className="py-2" key={i}>
        {stamp(result.at)} · {statuses[result.status]} · {result.author}<p>{result.note}</p><ResultEvidence result={result} /></div>)}</details>}
    </div>
    {active && detail.result.requestId && <LiveMonitor key={detail.result.requestId} requestId={detail.result.requestId} finished={detail.result.status !== 'running'} />}
  </>;
  return <WorkspaceSplit secondary={panel} primaryClassName="plan-pane">
    {requestId && <div className="plan-bar">任务 {requestId} <Link {...cycleLink(plan.projectId, plan.id, cycle.id)} className="text-primary">显示全部验证项</Link></div>}
    <div className="plan-bar plan-filters-row plan-execution-tools" data-expanded={more}>{picker}
      <Button className="plan-mobile-filter" size="icon" variant={more || query || source || config ? 'secondary' : 'ghost'} aria-label="筛选与执行操作" aria-expanded={more} onClick={() => showMore(!more)}><SlidersHorizontal /></Button>
      <div className="plan-switch">
      <Button variant="ghost" aria-pressed={filter === 'all'} onClick={() => { reset(); setFilter('all'); }}>全部 {matches.length}</Button>
      {!!submitted.size && <Button variant="ghost" aria-pressed={filter === 'submitted'} onClick={() => { reset(); setFilter('submitted'); }}>本次提交 {tracked.length}</Button>}
      {Object.entries(totals).map(([key, count]) => {
        const label = liveLabels[key as keyof typeof totals];
        return !count && !['failed', 'passed', 'running', 'pending', filter].includes(key) ? null : <Button key={key} variant="ghost" aria-label={`${label} ${count}`} aria-pressed={filter === key} onClick={() => { reset(); setFilter(key); }}>{label} {count}</Button>;
      })}
    </div><div className="plan-tools plan-query">
      <Input type="search" placeholder="搜索用例或模块" aria-label="搜索验证项" value={query} onChange={event => { reset(); search(event.target.value); }} />
      {!!sources.size && <NativeSelect aria-label="筛选验证来源" value={source} onChange={event => { reset(); setSource(event.target.value); }}><option value="">全部来源</option>{[...sources].map(([key, name]) => <option key={key} value={key}>{name}</option>)}</NativeSelect>}
      <NativeSelect aria-label="筛选运行配置" value={config} onChange={event => { reset(); setConfig(event.target.value); }}><option value="">全部配置</option>{plan.configurations.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</NativeSelect>
      {!!ids.size && <Button variant="secondary" disabled={busy} onClick={() => void submit('execute', { checkIds: chosen.length ? chosen : failures.length ? failures.map(item => item.check.id) : [...ids] })}>
        {chosen.length ? `运行所选 ${chosen.length}` : failures.length ? `重跑失败项 ${failures.length}` : `运行可执行项 ${ids.size}`}</Button>}
      <Button variant="ghost" onClick={() => { close(); setPublish(true); }}>{release ? '发版报告' : '发布报告'}</Button>
    </div></div>
    {!publish && <PlanError error={error} />}
    <Table className="plan-grid plan-execution-grid" aria-label="轮次验证项" containerClassName="min-h-0 flex-1">
      <TableHeader><TableRow><TableHead className="w-9">{!!ids.size && <input type="checkbox" aria-label="选择所有可执行项" checked={chosen.length === ids.size} onChange={event => { showMore(true); select(event.target.checked ? ids : new Set()); }} />}</TableHead>
        <TableHead>验证项</TableHead><TableHead>状态</TableHead><TableHead>配置</TableHead><TableHead>模块</TableHead><TableHead>方式</TableHead><TableHead>耗时</TableHead><TableHead>记录与证据</TableHead></TableRow></TableHeader>
      <TableBody>{rows.slice(start, start + 50).map(item => {
        const { check, result } = item;
        const status = liveStatus(item);
        const open = () => { close(); pick(check.id); };
        return <TableRow key={check.id} data-state={picked === check.id ? 'selected' : undefined}>
          <TableCell>{ids.has(check.id) && <input type="checkbox" aria-label={`选择 ${check.title} ${check.configurationId}`} checked={selected.has(check.id)} onChange={event => {
            showMore(true);
            const next = new Set(selected); if (event.target.checked) next.add(check.id); else next.delete(check.id); select(next);
          }} />}</TableCell>
          <TableCell><button className="plan-title" onClick={open}>{check.title}</button></TableCell>
          <TableCell><button className="inline-flex items-center gap-1.5" onClick={open}>{status === 'passed' || status === 'failed' ? <ResultIcon status={status} /> : status === 'running' ? <Play className="size-3 text-run-ink" /> : <Clock className="size-3 text-muted-foreground" />}{liveLabels[status]}{result.retried && ' · 重试'}</button></TableCell>
          <TableCell>{plan.configurations.find(c => c.id === check.configurationId)?.name}</TableCell>
          <TableCell>{check.module ?? '—'}</TableCell><TableCell>{methods[check.method]}</TableCell>
          <TableCell className="[&_span]:text-xs">{result.assignedAt ? <RequestElapsed assignedAt={result.assignedAt} finishedAt={result.finishedAt} finished={result.status !== 'running'} /> : '—'}</TableCell>
          <TableCell>{check.method !== 'automated' && !archived ? <Button variant="ghost" size="sm" onClick={() => { open(); setManual(true); }}>录入人工结果</Button> :
            <button className="plan-note" title={result.note ?? item.issue} onClick={open}>{result.note ?? item.issue ?? (result.replay ? '查看证据' : result.requestId ? '执行任务' : '详情')}</button>}</TableCell>
        </TableRow>;
      })}</TableBody>
    </Table>
    {!rows.length && <p className="workspace-empty">暂无符合条件的验证项</p>}
    {rows.length > 50 && <div className="plan-bar"><Button variant="ghost" disabled={!start} onClick={() => setPage(start / 50 - 1)}>上一页</Button>{start + 1}–{start + 50 > rows.length ? rows.length : start + 50} / {rows.length}<Button variant="ghost" disabled={start + 50 >= rows.length} onClick={() => setPage(start / 50 + 1)}>下一页</Button></div>}
  </WorkspaceSplit>;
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
                {report.release && <span className="text-muted-foreground">{report.release.version} · {releaseLabels[report.release.status]}</span>}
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

function PublishedCase({ projectId, catalogId, selection }: {
  projectId: string; catalogId: string; selection: { suite: string; caseId: string };
}) {
  // The cycle pins an immutable scan. Share it across expanded checks, including after a run is cleared.
  const path = `/api/projects/${projectId}/catalogs/${catalogId}`;
  const { data, isPending } = useQuery({
    queryKey: queryKeyForPath(path), queryFn: () => api<TestCatalog>(path), staleTime: Infinity,
  });
  const entry = data?.suites.find(suite => suite.id === selection.suite)?.cases.find(item => item.caseId === selection.caseId);
  if (isPending) return <p role="status">正在读取用例信息…</p>;
  if (!entry) return <p className="text-muted-foreground">本轮次的用例信息不可用</p>;
  return <div className="grid gap-2 wrap-anywhere">
    {entry.description && <p className="whitespace-pre-wrap"><strong>用例描述　</strong>{entry.description}</p>}
    <p><strong>测试文件　</strong><code>{entry.file}</code></p>
  </div>;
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
  const [more, showMore] = useState(false);
  const [config, setConfig] = useState('');
  const sources = new Map(items.flatMap(item => item.check.sources.map(entry => [`${entry.kind}/${entry.id}`, entry.title] as const)));
  const selections = new Map(cycle.resolution.map(item => [item.id, item.selection]));
  const rows: ReportRow[] = items.map(({ check, result, issue, history }) => {
    const configuration = plan.configurations.find(item => item.id === check.configurationId);
    const catalogId = cycle.candidates.find(item => item.configurationId === check.configurationId)?.catalogId;
    const selection = selections.get(check.id);
    return {
      id: check.id, title: check.title, status: result.status,
      matches: (!config || config === check.configurationId) && (!source || check.sources.some(entry => `${entry.kind}/${entry.id}` === source)),
      context: [check.module, ...new Set(check.sources.map(entry => entry.title))].filter(Boolean).join(' · '),
      facts: <span className="report-facts">{configuration?.name} · {methods[check.method]}{check.required && ' · 必测'}{result.retried && ' · 含重试'}</span>,
      action: <ResultEvidence result={result} reportId={report.id} />,
      detail: () => <>
        {(issue || result.note) && <p className={result.status === 'failed' ? 'report-failure' : 'whitespace-pre-wrap'}>{[issue, result.note].filter(Boolean).join('\n')}</p>}
        {catalogId && selection && <PublishedCase projectId={plan.projectId} catalogId={catalogId} selection={selection} />}
        {check.steps && <p className="whitespace-pre-wrap"><strong>验证步骤　</strong>{check.steps}</p>}
        {check.expected && <p className="whitespace-pre-wrap"><strong>预期结果　</strong>{check.expected}</p>}
        {result.replay && <PublishedEvidence replay={result.replay} />}
        {history.length ? <ol className="grid gap-2">{history.map((entry, index) => <li key={index} className="flex flex-wrap items-center gap-2">
          <ReportBadge status={entry.status} label={statuses[entry.status]} />{entry.author} · {stamp(entry.at)}
          {entry.kind === 'automated' && !entry.requestId && !entry.replay && <span className="text-muted-foreground">执行任务已清理，无法查看回放</span>}
          {index < history.length - 1 && <>{entry.note}<ResultEvidence result={entry} reportId={report.id} /></>}
        </li>)}</ol> : <p className="text-muted-foreground">暂无验证记录</p>}
      </>,
    };
  });
  return <ReportSheet title={`${plan.name} · ${cycle.name}`} kind="计划测试报告" unit="验证项" rows={rows}
    verdict={<ReportBadge status={conclusion === 'incomplete' ? 'pending' : conclusion} label={conclusions[conclusion]} />}
    metadata={<><span>{plan.projectId}</span><span>修订 {plan.revision}</span><span>分支 {plan.branch ?? '不限'}</span>
      <span>{report.author} 发布于 {stamp(report.createdAt)}</span></>}
    notes={<><Candidates summary={summary} />{report.note && <p className="whitespace-pre-wrap wrap-anywhere"><strong>发布备注　</strong>{report.note}</p>}</>}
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

function ReleaseBar({ id, release, reload }: { id: string; release: ReleaseStatus; reload: () => void }) {
  const { data: user } = useResource<{ role: string }>('/api/me');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  React.useEffect(() => {
    if (release.status === 'failed' || release.status === 'published') return;
    const timer = window.setInterval(reload, 3000);
    return () => window.clearInterval(timer);
  }, [release.status, reload]);
  async function retry() {
    setBusy(true); setMessage('');
    try { await api(`/api/plan-reports/${id}/retry`, 'POST', {}); reload(); }
    catch (err) { setMessage((err as Error).message); }
    finally { setBusy(false); }
  }
  return <div className="workspace-strip flex flex-wrap items-center gap-2 border-b px-4 py-2 text-sm print:hidden">
    <strong>发版报告 · {release.version}</strong>
    <span role="status">{releaseLabels[release.status]} {release.error} {message}</span>
    {release.status === 'failed' && user?.role === 'admin' && <Button variant="secondary" disabled={busy} onClick={retry}>重试发布</Button>}
    {release.url && <><Button asChild variant="secondary"><a href={release.url} target="_blank" rel="noreferrer">打开 GitLab Pages</a></Button>
      <Button variant="ghost" onClick={async () => {
        try { await navigator.clipboard.writeText(release.url!); setMessage('链接已复制'); }
        catch { setMessage(release.url!); }
      }}>复制链接</Button></>}
  </div>;
}

export function PlanReportPage({ id }: { id: string }) {
  const currentProjectId = useWorkspaceProjectId();
  const { data: report, error, update, reload } = useResource<PlanReport>(`/api/plan-reports/${id}`);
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
    {report?.release && <ReleaseBar id={id} release={report.release} reload={reload} />}
    {report && <PublishedResults report={report} saved={update} />}
  </div>;
}
