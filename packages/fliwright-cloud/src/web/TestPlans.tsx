import React, { useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { Check, ChevronRight, Clock, FileText, Layers, ListChecks, Maximize2, Play, Plus, Repeat, Rocket, Search, Target, X } from 'lucide-react';
import type { Project, TestCatalog } from '@fliwright/cloud-protocol';
import type { PlanRevision, RegressionRevision } from '../PlanScope.js';
import type { CheckResult, CycleSummary, PlanCycleHealth, PlanListEntry, PlanReport, PlanReportList, TestCycle } from './api-contracts.js';
import { catalogCases, cycleScope, resolvePlanCheck } from '../test-plan-configurations.js';
import { ScanBranch } from './BranchCatalogCases.js';
import { api } from './data.js';
import { useResource } from './query.js';
import { Badge } from './components/ui/badge.js';
import { Button } from './components/ui/button.js';
import { Card } from './components/ui/card.js';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from './components/ui/empty.js';
import { Input } from './components/ui/input.js';
import { NativeSelect } from './components/ui/native-select.js';
import { Textarea } from './components/ui/textarea.js';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './components/ui/table.js';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './components/ui/tabs.js';
import { Field, PlanError, PlanSection, RegressionSetEditor, TestPlanEditor, kinds, methods } from './TestPlanEditor.js';
import { plansDestination, reportsDestination, useWorkspaceProjectId } from './ProjectNavigation.js';
import { PageBreadcrumb } from './PageBreadcrumb.js';
import { ListCard } from './ListCard.js';
import { ListSkeleton, ListTable } from './ListTable.js';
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
  return <div className="@container grid gap-3">
    <div className="min-w-0">
      <h1 className="text-lg font-semibold tracking-tight">测试计划</h1>
      <p className="text-xs text-muted-foreground" data-ui="lede">浏览各项目的测试计划，点击计划进入所属项目查看轮次与报告。</p>
    </div>
    <PlanError error={plans.error} />
    {!plans.error && <ListCard heading={<h2 className="text-sm">全部计划 {plans.data && <span className="lane-count" title="计划数">{plans.data.length}</span>}</h2>}>
      <ListTable
        label="全部测试计划"
        className="min-w-[46rem]"
        loading={!plans.data}
        loadingLabel="正在加载测试计划…"
        columns={[
          { header: '计划', className: 'min-w-52' },
          { header: '项目', className: 'w-40' },
          { header: '分支', className: 'hidden w-44 @min-[46rem]:table-cell' },
          { header: '类型', className: 'w-24' },
          { header: '验证项', className: 'w-24' },
          { header: '更新时间', className: 'hidden w-44 @min-[46rem]:table-cell' },
          { header: <span className="sr-only">查看计划</span>, className: 'w-8', skeletonWidth: 'w-4' },
        ]}
        items={plans.data ?? []}
        renderRow={plan => <TableRow key={plan.id} className="relative">
          <TableCell>
            <Link {...planLink(plan.projectId, plan.id)} className="flex items-center gap-2 font-medium whitespace-normal wrap-anywhere after:absolute after:inset-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
              <ListChecks aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />{plan.name}
            </Link>
          </TableCell>
          <TableCell className="text-muted-foreground wrap-anywhere">{plan.projectName}</TableCell>
          <TableCell className="hidden whitespace-normal text-muted-foreground @min-[46rem]:table-cell">{plan.branch ? <code title={plan.branch} className="wrap-anywhere">{plan.branch}</code> : '—'}</TableCell>
          <TableCell className="text-muted-foreground">{kinds[plan.kind]}</TableCell>
          <TableCell className="text-muted-foreground tabular-nums">{plan.checkCount}</TableCell>
          <TableCell className="hidden whitespace-nowrap text-muted-foreground @min-[46rem]:table-cell">
            <time dateTime={new Date(plan.createdAt).toISOString()}>{stamp(plan.createdAt)}</time>
          </TableCell>
          <TableCell><ChevronRight aria-hidden="true" className="size-3.5 text-muted-foreground" /></TableCell>
        </TableRow>}
        empty={<Empty>
          <EmptyHeader>
            <EmptyMedia><ListChecks aria-hidden="true" /></EmptyMedia>
            <EmptyTitle>暂无测试计划</EmptyTitle>
            <EmptyDescription>在项目中创建测试计划后，计划会汇总到这里。</EmptyDescription>
          </EmptyHeader>
        </Empty>}
      />
    </ListCard>}
  </div>;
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
  const Icon = cycle.conclusion === 'passed' ? Check : cycle.conclusion === 'failed' ? X : Clock;
  return <span className={cn('inline-flex h-5 max-w-full items-center gap-1 rounded-full px-2 text-[10px] font-medium whitespace-nowrap',
    cycle.conclusion === 'passed' ? 'bg-pass-bg text-pass-ink'
      : cycle.conclusion === 'failed' ? 'bg-fail-bg text-fail-ink' : 'bg-warn-bg text-warn-ink')}>
    <Icon aria-hidden="true" className="size-3 shrink-0" />{conclusions[cycle.conclusion]}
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

function PlanRow({ plan, projectId, selected, showTrend, open }: {
  plan: PlanListEntry; projectId: string; selected: boolean; showTrend: boolean; open: (element: HTMLElement) => void;
}) {
  const Icon = planKindIcons[plan.kind];
  const latest = plan.latestCycle;
  return <Link {...planLink(projectId, plan.id)} aria-current={selected ? 'true' : undefined}
    onClick={event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      open(event.currentTarget);
    }}
    className="plan-row">
    <span className="plan-ident">
      <span className="plan-icon" aria-hidden="true"><Icon /></span>
      <span className="plan-text">
        <span className="plan-name">{plan.name}</span>
        <span className="plan-branch">{plan.branch ?? '不限分支'}</span>
      </span>
    </span>
    <span className="plan-kind"><Badge variant="secondary">{kinds[plan.kind]}</Badge></span>
    <span className="plan-checks tabular-nums">{plan.checkCount}</span>
    <span className="plan-recent">
      {latest ? <>
        <span className="plan-recent-line">
          <PlanOutcome cycle={latest} />
          <span className="plan-ratio">{latest.passed}/{latest.total}</span>
        </span>
        <time dateTime={new Date(latest.createdAt).toISOString()}>{shortStamp(latest.createdAt)}</time>
      </> : <span className="text-muted-foreground">尚未运行</span>}
    </span>
    {showTrend && <span className="plan-trend"><CycleTrend cycles={plan.recentCycles ?? []} /></span>}
    <span className="plan-updated"><time dateTime={new Date(plan.createdAt).toISOString()}>{shortStamp(plan.createdAt)}</time></span>
    <span className="plan-action"><ChevronRight aria-hidden="true" /></span>
  </Link>;
}

export function TestPlans({ projectId }: { projectId: string }) {
  const plans = useResource<PlanListEntry[]>(`${projectPlans(projectId)}?health=1`);
  const sets = useResource<RegressionRevision[]>(`/api/projects/${projectId}/regression-sets`);
  const search = useSearch({ strict: false }) as PlanDirectorySearch;
  const navigate = useNavigate();
  const query = typeof search.q === 'string' ? search.q : '';
  const kind: PlanListEntry['kind'] | 'all' = search.planKind === 'sprint' || search.planKind === 'release' || search.planKind === 'regression'
    ? search.planKind : 'all';
  const status: PlanStatusFilter = planStatusValues.includes(search.planStatus as PlanStatusFilter)
    ? search.planStatus as PlanStatusFilter : 'all';
  const [side, setSide] = useState<PlanSideView>();
  const opener = useRef<{ view: PlanSideView; element: HTMLElement }>();
  const [tab, setTab] = useState<'plans' | 'sets'>('plans');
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
      <WorkspacePanelHeader title={side.set ? '编辑回归集' : '新建回归集'} onClose={closeSide} />
      <div className="min-h-0 flex-1 overflow-auto p-4"><RegressionSetEditor projectId={projectId} set={side.set} cancel={closeSide} done={() => { closeSide(); sets.reload(); }} /></div>
    </React.Fragment> : undefined;
  return <WorkspaceSplit secondary={secondary}>
    <PlanError error={plans.error || sets.error} />
    <Tabs value={tab} onValueChange={value => setTab(value as 'plans' | 'sets')}
      className="mx-auto w-full max-w-[1240px]">
      <h1 className="sr-only">测试计划</h1>
      <Card className="min-w-0 overflow-hidden">
        <div className="plan-toolbar">
          <TabsList aria-label="测试计划视图" className="h-7">
            <TabsTrigger value="plans">测试计划 {plans.data && <span className="lane-count" title="计划数">{plans.data.length}</span>}</TabsTrigger>
            <TabsTrigger value="sets">回归集 {sets.data && <span className="lane-count" title="回归集数">{sets.data.length}</span>}</TabsTrigger>
          </TabsList>
          <div className="plan-actions">
            {tab === 'plans' && <div className="plan-filters">
              <label className="plan-search">
                <Search aria-hidden="true" />
                <Input type="search" value={query} onChange={event => updateSearch({ q: event.target.value || undefined })}
                  placeholder="搜索计划或分支…" aria-label="搜索计划或分支" />
              </label>
              <label className="plan-filter">
                <NativeSelect aria-label="筛选计划类型" value={kind}
                  onChange={event => updateSearch({ planKind: event.target.value === 'all' ? undefined : event.target.value })}>
                  <option value="all">全部类型</option>
                  <option value="sprint">迭代</option>
                  <option value="release">发版</option>
                  <option value="regression">持续回归</option>
                </NativeSelect>
              </label>
              <label className="plan-filter">
                <NativeSelect aria-label="筛选计划状态" value={status}
                  onChange={event => updateSearch({ planStatus: event.target.value === 'all' ? undefined : event.target.value })}>
                  <option value="all">全部状态</option>
                  <option value="attention">需要处理</option>
                  <option value="passed">验证通过</option>
                  <option value="none">尚未运行</option>
                </NativeSelect>
              </label>
            </div>}
            <Button variant={tab === 'sets' ? 'secondary' : 'default'}
              onClick={event => openSide(tab === 'plans' ? { kind: 'create' } : { kind: 'regression' }, event.currentTarget)}>
              <Plus aria-hidden="true" />{tab === 'plans' ? '新建测试计划' : '新建回归集'}
            </Button>
          </div>
        </div>
        <TabsContent value="plans" className="mt-0">
          <div className="plan-list" role="region" aria-label="测试计划列表">
            <div className="plan-columns" aria-hidden="true">
              <span className="plan-ident">计划</span>
              <span className="plan-kind">类型</span>
              <span className="plan-checks">验证项</span>
              <span className="plan-recent">最近轮次</span>
              {hasTrend && <span className="plan-trend">最近 8 次</span>}
              <span className="plan-updated">更新时间</span>
              <span className="plan-action" />
            </div>
            {!plans.data && !plans.error
              ? <ListSkeleton rows={6} className="gap-0 p-0" itemClassName="min-h-[52px] border-b border-border px-3.5 last:border-0"
                loadingLabel="正在加载测试计划…" />
              : visiblePlans.length
                ? visiblePlans.map(plan => <PlanRow key={plan.id} plan={plan} projectId={projectId}
                  selected={side?.kind === 'detail' && side.planId === plan.id} showTrend={hasTrend}
                  open={element => openSide({ kind: 'detail', planId: plan.id }, element)} />)
                : <Empty>
                  <EmptyHeader>
                    <EmptyMedia><ListChecks aria-hidden="true" /></EmptyMedia>
                    <EmptyTitle>{plans.data?.length ? '没有匹配的计划' : '暂无测试计划'}</EmptyTitle>
                    <EmptyDescription>{plans.data?.length ? '调整搜索或筛选条件，或清除全部筛选。' : '创建计划以组织迭代、发版或持续回归的验证范围。'}</EmptyDescription>
                  </EmptyHeader>
                  {(plans.data?.length ?? 0) > 0 && <Button variant="secondary"
                    onClick={() => updateSearch({ q: undefined, planKind: undefined, planStatus: undefined })}>清除筛选</Button>}
                </Empty>}
          </div>
        </TabsContent>
        <TabsContent value="sets" className="mt-0">
          <div className="plan-list" role="region" aria-label="回归集列表">
            <div className="plan-columns" aria-hidden="true">
              <span className="plan-ident">回归集</span>
              <span className="set-cases">用例</span>
              <span className="set-revision">修订</span>
              <span className="set-action" />
            </div>
            {!sets.data && !sets.error
              ? <ListSkeleton rows={4} className="gap-0 p-0" itemClassName="min-h-[52px] border-b border-border px-3.5 last:border-0"
                loadingLabel="正在加载回归集…" />
              : sets.data?.length
                ? sets.data.map(set => <div className="plan-row" key={set.id}>
                  <span className="plan-ident">
                    <span className="plan-icon" aria-hidden="true"><Layers /></span>
                    <span className="plan-text">
                      <span className="plan-name">{set.name}</span>
                      <span className="plan-note">{set.cases.length} 条用例 · 修订 {set.revision}</span>
                    </span>
                  </span>
                  <span className="set-cases tabular-nums text-muted-foreground">{set.cases.length} 条</span>
                  <span className="set-revision tabular-nums text-muted-foreground">{set.revision}</span>
                  <span className="set-action"><Button variant="ghost" size="sm"
                    onClick={event => openSide({ kind: 'regression', set }, event.currentTarget)} aria-label={`编辑 ${set.name}`}>编辑</Button></span>
                </div>)
                : <Empty>
                  <EmptyHeader>
                    <EmptyMedia><Layers aria-hidden="true" /></EmptyMedia>
                    <EmptyTitle>暂无回归集</EmptyTitle>
                    <EmptyDescription>把可重复验证的用例保存为回归集，供后续计划引用。</EmptyDescription>
                  </EmptyHeader>
                </Empty>}
          </div>
        </TabsContent>
      </Card>
    </Tabs>
  </WorkspaceSplit>;
}

function PlanBranchDirectory({ projectId, branch, onSyncing }: { projectId: string; branch: string; onSyncing: (syncing: boolean) => void }) {
  const project = useResource<Project>(`/api/projects/${projectId}`);
  const { data, error, reload } = useResource<TestCatalog[]>(`/api/projects/${projectId}/catalogs`);
  const user = useResource<{ role: string }>('/api/me');
  const catalog = data?.find(item => item.status === 'ready' && item.branch === branch && item.configRevision === project.data?.configRevision);
  return <section aria-label="分支测试用例"><PlanSection title="分支测试用例">
    <code className="wrap-anywhere">{branch}</code>
    <PlanError error={project.error || error || user.error} />
    {(project.error || error) && <Button type="button" variant="secondary" className="w-fit" onClick={() => { project.reload(); reload(); }}>重新读取目录</Button>}
    {project.data && data ? <>
        <ScanBranch projectId={projectId} branch={branch} role={user.data?.role} reload={reload} hasCatalog={Boolean(catalog)} onSyncing={onSyncing} />
        {catalog && <DirectoryCases key={catalog.catalogId} catalog={catalog} />}
      </> : !project.error && !error && <p role="status">正在读取测试目录…</p>}
  </PlanSection></section>;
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
    <PlanSection title={needsCatalog ? '运行测试' : '开启人工验证'}>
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
            <fieldset className="grid gap-2 rounded border border-border p-2 @min-[28rem]:grid-cols-2" disabled={busy}>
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
    </PlanSection>
  </form>;
}

export function TestPlanDetail({ projectId, planId, sideClose, onSaved }: { projectId: string; planId: string; sideClose?: () => void; onSaved?: (saved: PlanRevision) => void }) {
  const { data: plan, error, update } = useResource<PlanRevision>(`${projectPlans(projectId)}/${planId}`);
  const cycles = useResource<Array<Omit<TestCycle, 'resolution' | 'checks'>>>(`${projectPlans(projectId)}/${planId}/cycles`);
  const [mode, setMode] = useState<'edit' | 'cycle' | 'promote'>();
  const [showCases, setShowCases] = useState(false);
  const [syncingCases, setSyncingCases] = useState(false);
  const [regressionCases, setRegressionCases] = useState(new Set<string>());
  const editButton = useRef<HTMLButtonElement>(null);
  const canAutomate = Boolean(plan && cycleScope(plan).requiredCatalogs.size);
  function closeEditor() {
    setMode(undefined);
    if (!sideClose) requestAnimationFrame(() => editButton.current?.focus({ preventScroll: true }));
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
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold tracking-tight wrap-anywhere">{plan.name}</h1>
          <p className="text-xs text-muted-foreground" data-ui="lede">
            {kinds[plan.kind]} · 修订 {plan.revision} · 分支 {plan.branch ?? '不限'} · {plan.checks.length} 项验证 · {plan.author} · 更新于 {stamp(plan.createdAt)}
          </p>
        </div>
        {!mode && <div className="flex flex-wrap gap-2">
          {plan.branch && <Button variant="secondary" aria-expanded={showCases} disabled={syncingCases} onClick={() => setShowCases(!showCases)}>{showCases ? '收起测试用例' : '查看测试用例'}</Button>}
          <Button ref={editButton} variant={plan.checks.length || plan.branch ? 'secondary' : 'default'} disabled={syncingCases} onClick={() => setMode('edit')}>{plan.checks.length || plan.branch ? '编辑计划' : '添加用例'}</Button>
          {(plan.branch || plan.checks.length > 0) && <Button disabled={syncingCases} onClick={() => setMode('cycle')}>{canAutomate ? '运行测试' : '开启人工验证'}</Button>}
        </div>}
      </div>
      {!mode && showCases && plan.branch && <PlanBranchDirectory key={plan.branch} projectId={projectId} branch={plan.branch} onSyncing={setSyncingCases} />}
      {mode === 'promote' && <PlanSection title="从计划保存回归集">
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
      </PlanSection>}
      {mode !== 'promote' && <>
        {!plan.branch && !plan.checks.length && <p role="status" className="text-muted-foreground">计划还没有验证项。绑定分支或加入用例后，即可开启测试。</p>}
        {mode === 'cycle' && <CycleForm key={plan.revision} projectId={projectId} plan={plan} cycles={cycles.data ?? []} cancel={() => setMode(undefined)} />}
        <div className="grid gap-3 @min-[54rem]:grid-cols-2">
          <Card className="grid content-start gap-3 p-3" data-ui="stack">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-medium">验收来源</h2>
              <span className="lane-count" title="来源数">{plan.sources.length}</span>
            </div>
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
          </Card>
          <Card className="grid content-start gap-3 p-3" data-ui="stack">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-medium">运行配置</h2>
              <span className="lane-count" title="配置数">{plan.configurations.length}</span>
            </div>
            <ul className="grid gap-2">
              {plan.configurations.map(config => <li className="flex flex-wrap items-center gap-x-2 gap-y-1" key={config.id}>
                <span className="font-medium">{config.name}</span>
                <Badge variant="secondary">{config.platform === 'ios' ? 'iOS' : 'Android'}</Badge>
                <span className="text-muted-foreground wrap-anywhere">{config.environment}{config.scenario && ` · ${config.scenario}`}</span>
              </li>)}
            </ul>
          </Card>
        </div>
        {!cycles.error && <ListCard
          heading={<h2 className="text-sm">测试轮次 {cycles.data && <span className="lane-count" title="轮次数">{cycles.data.length}</span>}</h2>}
          controls={<Button asChild variant="secondary"><Link to="/projects/$projectId/plan-reports" params={{ projectId }} search={{ planId }}>查看计划报告历史</Link></Button>}
        >
          <ListTable
            label="测试轮次列表"
            className="min-w-[38rem]"
            loading={!cycles.data && !cycles.error}
            loadingLabel="正在加载轮次…"
            columns={[
              { header: '轮次', className: 'min-w-40' },
              { header: '计划修订', className: 'w-24' },
              { header: '构建' },
              { header: '创建时间', className: 'w-44' },
              { header: <span className="sr-only">查看轮次</span>, className: 'w-8', skeletonWidth: 'w-4' },
            ]}
            items={cycles.data ?? []}
            renderRow={cycle => <TableRow key={cycle.id} className="relative">
              <TableCell>
                <Link {...cycleLink(projectId, planId, cycle.id)} className="flex items-center gap-2 font-medium wrap-anywhere after:absolute after:inset-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
                  <Play aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />{cycle.name}
                </Link>
              </TableCell>
              <TableCell className="text-muted-foreground tabular-nums">{cycle.revision}</TableCell>
              <TableCell className="text-muted-foreground wrap-anywhere">{cycle.candidates.map(candidate => candidate.build).join('、') || '—'}</TableCell>
              <TableCell className="whitespace-nowrap text-muted-foreground">
                <time dateTime={new Date(cycle.createdAt).toISOString()}>{stamp(cycle.createdAt)}</time>
              </TableCell>
              <TableCell><ChevronRight aria-hidden="true" className="size-3.5 text-muted-foreground" /></TableCell>
            </TableRow>}
            empty={cycles.error ? null : <Empty>
              <EmptyHeader>
                <EmptyMedia><Play aria-hidden="true" /></EmptyMedia>
                <EmptyTitle>暂无测试轮次</EmptyTitle>
                <EmptyDescription>开启测试后可在这里查看进度与结果。</EmptyDescription>
              </EmptyHeader>
            </Empty>}
          />
        </ListCard>}
        {!mode && plan.cases.length > 0 && <details className="rounded border border-border px-3 py-2">
          <summary className="cursor-pointer text-sm font-medium">回归集（可选）</summary>
          <Button className="mt-2" variant="secondary" disabled={syncingCases} onClick={() => { setRegressionCases(new Set()); setMode('promote'); }}>保存计划用例为回归集</Button>
        </details>}
      </>}
    </>}
  </>;
  if (!sideClose) return <WorkspaceSplit secondary={editor}>{content}</WorkspaceSplit>;
  return editor ?? <>
    <WorkspacePanelHeader title="测试计划详情" onClose={sideClose} actions={<Button asChild variant="ghost" size="icon">
      <Link {...planLink(projectId, planId)} title="打开完整详情" aria-label="打开完整详情"><Maximize2 aria-hidden="true" /></Link>
    </Button>} />
    <div className="grid min-h-0 flex-1 content-start gap-3 overflow-auto overscroll-contain p-4">{content}</div>
  </>;
}

function ResultEvidence({ result, projectId, reportId }: { result: CheckResult['result']; projectId: string; reportId?: string }) {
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

function Summary({ summary, chooseManual, selected, select, reportId }: { summary: CycleSummary; reportId?: string; chooseManual?: (item: CheckResult) => void; selected?: Set<string>; select?: (id: string, checked: boolean) => void }) {
  const [filter, setFilter] = useState('all');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [configFilter, setConfigFilter] = useState('all');
  const [requestedPage, setPage] = useState(0);
  const { plan, cycle, items, counts, coverage } = summary;
  const rows = items.filter(item => (filter === 'all' || filter === item.result.status) &&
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
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
        {cycle.candidates.map(candidate => {
          const config = plan.configurations.find(config => config.id === candidate.configurationId);
          return <li key={candidate.configurationId} className="break-all">{config?.name} · {config?.environment} · {candidate.build} · <code title={candidate.commit}>{candidate.commit.slice(0, 12)}</code></li>;
        })}
      </ul>
    </PlanSection>
    {plan.sources.length > 0 && <PlanSection title="验收覆盖">
      <div className="grid gap-2">{plan.sources.map(source => <details key={source.id} className="rounded border border-border p-2" open={source.openQuestions.length > 0 || coverage.some(item => item.sourceId === source.id && item.status === 'uncovered') ? true : undefined}>
        <summary className="cursor-pointer break-words">{source.title} · {coverage.filter(item => item.sourceId === source.id && item.status === 'passed').length}/{source.criteria.length} 已验证</summary>
        {source.url && <a href={source.url} target="_blank" rel="noreferrer" className="my-1 inline-block underline">打开来源</a>}
        <ul className="my-1 grid gap-1">{source.criteria.map(criterion => {
          const item = coverage.find(row => row.sourceId === source.id && row.criterionId === criterion.id);
          return <li className="flex flex-wrap items-start gap-2 break-words" key={criterion.id}><Badge variant="secondary">{item && coverageStatuses[item.status]}</Badge><span>{criterion.text}</span></li>;
        })}</ul>
        {source.openQuestions.map(question => <p className="break-words text-muted-foreground" key={question}>待澄清　{question}</p>)}
      </details>)}</div>
    </PlanSection>}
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
          <ResultEvidence projectId={plan.projectId} reportId={reportId} result={item.result} />
          {chooseManual && item.check.method !== 'automated' && <Button className="w-fit" variant="ghost" onClick={() => chooseManual(item)}>录入人工结果</Button>}
          {item.history.length > 0 && <details><summary className="cursor-pointer text-muted-foreground">{item.history.length} 条记录</summary><ul className="grid gap-2 py-1">{item.history.map((result, index) => <li key={`${index}/${result.at}`}>
            {statuses[result.status]} · {result.author} · {stamp(result.at)}{result.note && <p className="break-words">{result.note}</p>}<ResultEvidence projectId={plan.projectId} reportId={reportId} result={result} />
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

export function TestCyclePage({ projectId, planId, cycleId }: { projectId: string; planId: string; cycleId: string }) {
  const navigate = useNavigate();
  const path = cyclePath(projectId, planId, cycleId);
  const data = useResource<CycleSummary>(path, 3000);
  const [selected, setSelected] = useState(new Set<string>());
  const [manual, setManual] = useState<CheckResult>();
  const [publish, setPublish] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [publishKey, setPublishKey] = useState(() => crypto.randomUUID());
  const summary = data.data;
  const runnable = summary?.items.filter(item => item.check.method !== 'manual' && !item.issue && ['pending', 'blocked', 'failed', 'interrupted', 'skipped'].includes(item.result.status)) ?? [];
  async function execute(ids: string[]) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      await api(`${path}/execute`, 'POST', { checkIds: ids }, `${key}:${ids.join(',').length}:${ids[0]}`);
      setSelected(new Set()); setKey(crypto.randomUUID()); data.reload();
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
          <Button variant="secondary" disabled={busy || !runnable.length} onClick={() => { void execute(runnable.map(item => item.check.id)); }}>运行待测与失败项</Button>
          <Button variant="secondary" disabled={busy || !selected.size} onClick={() => { void execute([...selected]); }}>运行所选项{selected.size ? ` (${selected.size})` : ''}</Button>
          <Button disabled={busy} onClick={() => setPublish(!publish)}>发布报告</Button>
        </div>
      </div>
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
      <Summary summary={summary} selected={selected} select={(id, checked) => {
        const next = new Set(selected);
        if (checked) next.add(id); else next.delete(id);
        setSelected(next); setKey(crypto.randomUUID());
      }} chooseManual={setManual} />
    </>}
  </>;
}

export function PlanReports({ projectId, planId }: { projectId?: string; planId?: string }) {
  const [offset, setOffset] = useState(0);
  const query = new URLSearchParams({ offset: String(offset), ...(projectId ? { projectId } : {}), ...(planId ? { planId } : {}) });
  const { data, error } = useResource<PlanReportList>(`/api/plan-reports?${query}`, 5000);
  return <div className="grid gap-3 p-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">测试报告</h1>
        <p className="text-xs text-muted-foreground" data-ui="lede">查看已发布的计划轮次结论、验证覆盖与评审记录。</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="secondary"><Link {...plansDestination(projectId)}>测试计划</Link></Button>
        <Button asChild variant="ghost"><Link to="/run-reports">任务执行证据</Link></Button>
      </div>
    </div>
    <ListCard
      heading={<h2 className="text-sm">计划报告 {data && <span className="lane-count" title="本页报告数">{data.items.length}</span>}</h2>}
      footer={(offset || data?.hasMore) ? <nav aria-label="测试报告分页" className="flex gap-2"><Button variant="outline" disabled={!offset} onClick={() => setOffset(offset - 25)}>上一页</Button><Button variant="outline" disabled={!data?.hasMore} onClick={() => setOffset(offset + 25)}>下一页</Button></nav> : undefined}
    >
      {error ? <div className="p-3"><PlanError error={error} /></div>
        : <ListTable
          label="计划报告列表"
          className="min-w-[46rem]"
          loading={!data}
          loadingLabel="正在加载报告…"
          columns={[
            ...(!projectId ? [{ header: '项目', className: 'w-40' }] : []),
            { header: '计划', className: 'min-w-40' },
            { header: '轮次' },
            { header: '结论', className: 'w-28' },
            { header: '已通过 / 预定', className: 'w-32' },
            { header: '发布时间', className: 'w-40' },
            { header: <span className="sr-only">查看报告</span>, className: 'w-8', skeletonWidth: 'w-4' },
          ]}
          items={data?.items ?? []}
          renderRow={report => <TableRow key={report.id} className="relative">
            {!projectId && <TableCell className="text-muted-foreground wrap-anywhere">{report.projectName}</TableCell>}
            <TableCell>
              <Link {...reportLink(report.id)} className="flex items-center gap-2 font-medium wrap-anywhere after:absolute after:inset-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
                <FileText aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />{report.planName}
              </Link>
            </TableCell>
            <TableCell className="text-muted-foreground">{report.cycleName}{report.builds?.length ? <p className="text-xs text-muted-foreground">{report.builds.join(' · ')}</p> : null}</TableCell>
            <TableCell><Badge variant={report.conclusion === 'failed' ? 'destructive' : 'secondary'}>{conclusions[report.conclusion]}</Badge></TableCell>
            <TableCell className="text-muted-foreground tabular-nums">{report.counts.passed} / {report.counts.total}</TableCell>
            <TableCell className="whitespace-nowrap text-muted-foreground"><time dateTime={new Date(report.createdAt).toISOString()}>{stamp(report.createdAt)}</time></TableCell>
            <TableCell><ChevronRight aria-hidden="true" className="size-3.5 text-muted-foreground" /></TableCell>
          </TableRow>}
          empty={<p className="p-6 text-center text-muted-foreground" role="status">暂无已发布的计划报告</p>}
        />}
    </ListCard>
  </div>;
}

const decisions = { accepted: '接受结果', deferred: '暂缓决定', rejected: '要求补测' };

function ReportReviews({ report, saved }: { report: PlanReport; saved: (report: PlanReport) => void }) {
  const [editing, setEditing] = useState(false);
  const [decision, setDecision] = useState<keyof typeof decisions>('deferred');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState(() => crypto.randomUUID());
  return <PlanSection title="评审记录" action={<Button variant="secondary" onClick={() => setEditing(!editing)}>{editing ? '取消' : '记录评审决定'}</Button>}>
    {report.note && <p className="break-words whitespace-pre-wrap">{report.note}</p>}
    {report.reviews?.map((review, index) => <div className="grid gap-1 border-b border-border pb-2" key={`${review.at}/${index}`}>
      <span>{decisions[review.decision]} · {review.author} · {stamp(review.at)}</span><p className="whitespace-pre-wrap break-words">{review.note}</p>
    </div>)}
    {!editing && !report.note && !report.reviews?.length && <p className="text-muted-foreground">暂无评审记录</p>}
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

export function PlanReportPage({ id }: { id: string }) {
  const currentProjectId = useWorkspaceProjectId();
  const { data: report, error, update } = useResource<PlanReport>(`/api/plan-reports/${id}`);
  const summary = report?.summary;
  return <div className="grid gap-3 p-4">
    <PageBreadcrumb parents={[{ label: '测试报告', destination: reportsDestination(summary?.plan.projectId ?? currentProjectId) }]}
      current={summary ? `${summary.plan.name} · ${summary.cycle.name}` : id} />
    <PlanError error={error} />
    {!report && !error && <p role="status">正在加载报告…</p>}
    {report && summary && <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold tracking-tight wrap-anywhere">{summary.plan.name} · {summary.cycle.name}</h1>
          <p className="text-xs text-muted-foreground" data-ui="lede">修订 {summary.plan.revision} · 分支 {summary.plan.branch ?? '不限'} · {report.author} · {stamp(report.createdAt)}</p>
        </div>
        <Button asChild variant="secondary"><Link {...cycleLink(summary.plan.projectId, summary.plan.id, summary.cycle.id)}>查看测试轮次</Link></Button>
      </div>
      <Summary summary={summary} reportId={report.id} />
      <ReportReviews report={report} saved={update} />
    </>}
  </div>;
}
