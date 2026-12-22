import { Alert } from './components/ui/alert.js';
import { ChevronDown, ChevronRight, FileText, Maximize, Monitor, Pause, Play, Plug, Smartphone, TriangleAlert, Unplug } from 'lucide-react';
import { WorkerPairing } from './WorkerPairing.js';
import type { SlotRecoveryStatus, WorkerStatusResponse } from '../catalog-scan-status.js';
import { serviceStatusLabels } from './WorkerDiagnostics.js';
import { WorkerHostDetails } from './WorkerHostDetails.js';
import {
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  redirect,
  RouterProvider,
  useLocation,
  useMatches,
  useNavigate,
  useParams,
  useRouter,
  useSearch,
  type AnyRouter,
  type RouterHistory,
} from '@tanstack/react-router';
import { badgeVariants } from './components/ui/badge.js';
import { Label } from './components/ui/label.js';
import { Input } from './components/ui/input.js';
import { Button } from './components/ui/button.js';
import { NativeSelect } from './components/ui/native-select.js';
import { Checkbox } from './components/ui/checkbox.js';
import { CloudDialog, DialogFooter } from './components/ui/dialog.js';
import { Textarea } from './components/ui/textarea.js';
import { TableCell, TableRow } from './components/ui/table.js';
import React, {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  createContext,
  useContext,
  type ReactNode,
} from 'react';
import type { PlanListEntry, PlanReport, PlanReportList, ReportView, RunPlanOrigin } from './api-contracts.js';
import type {
  ExecutionAttempt,
  ExecutionWorker,
  Project,
  TestRequest,
} from '@fliwright/cloud-protocol';
import { Icon, stageLabel } from './ui.js';
import { Replay } from './Replay.js';
import { ExecutionReport } from './ExecutionReport.js';
import { reportFileUrl } from './replay-model.js';
import { api } from './data.js';
import { CloudProviders, useResource } from './query.js';
import { Devices, DeviceDetail, deviceFilters } from './Devices.js';
import { Projects } from './Projects.js';
import { AllTestPlans, TestPlans, TestPlanDetail, TestCyclePage, PlanReports, PlanReportPage } from './TestPlans.js';
import { AllTestCases } from './TestCases.js';
import { ListTable } from './ListTable.js';
import { ReportListWorkspace } from './ReportListWorkspace.js';
import type { BoardRequest } from './TestBoard.js';
import type { RunSearch } from '../request-board.js';
import { RunHistoryPage, RunTable } from './RunWorkspace.js';
import { runSourceLabel } from './run-source.js';
import { WorkspaceReturn, useWorkspaceReturn } from './WorkspaceReturn.js';
import { QueueBoard } from './QueueBoard.js';
import { OverviewCharts } from './OverviewCharts.js';
import { WorkspaceHeader, type CloudUser, type ProjectDirectory } from './WorkspaceHeader.js';
import { activeProjectView, boardDestination, evidenceDestination, plansDestination, reportsDestination, runHistoryDestination, useWorkspaceProjectId, type ProjectView, type WorkspacePage } from './ProjectNavigation.js';
import { RequestElapsed, RequestMonitor } from './RequestMonitor.js';
import { Tabs, TabsList, TabsTrigger } from './components/ui/tabs.js';
import { WorkspaceStatus } from './WorkspaceStatus.js';
import { WorkspaceAlerts, WorkspaceWarning } from './WorkspaceAlerts.js';
import { PageBreadcrumb } from './PageBreadcrumb.js';
import { WorkspacePanelHeader, WorkspaceSplit } from './WorkspaceSplit.js';
import { cn } from './lib/utils.js';
import { WebMcpConfirmationPage } from './WebMcpConfirmation.js';
import type { ModelContext } from './webmcp.js';
import { CloudPageSelection, currentCloudPage, useCloudPageDetails, type CloudPageSnapshot } from './webmcp-page-context.js';

const TeamContext = createContext<{
  user?: CloudUser;
  directory: ProjectDirectory;
  workers: ReturnType<typeof useResource<WorkerStatusResponse[]>>;
} | null>(null);
type Detail = Omit<TestRequest, 'target' | 'attempts'> & {
  attempts: ExecutionAttempt[];
  reports: Array<{
    id: string;
    attemptId: string;
    state: string;
    expiresAt: number;
  }>;
  queuePosition: number;
  planOrigin?: RunPlanOrigin;
};
const labels: Record<string, string> = {
  queued: '排队中',
  assigned: '已分配',
  preparing: '准备中',
  running: '运行中',
  finalizing: '收集报告',
  cancel_requested: '正在取消',
  completed: '已完成',
  cancelled: '已取消',
  superseded: '已被新提交替代',
  infrastructure_failed: '执行异常',
  passed: '通过',
  failed: '失败',
  skipped: '跳过',
  interrupted: '已中断',
  unknown: '待定',
  published: '已发布',
  staging: '上传中',
  publish_failed: '发布失败',
  unavailable: '暂无报告',
  clean: '清理完成',
  idle: '空闲',
  busy: '执行中',
  quarantined: '已隔离',
  expired: '已过期',
  healthy: '在线',
  offline: '已离线',
  unseen: '尚未连接',
  complete: '完整',
  partial: '部分缺失',
  disabled: '未采集',
};
const text = (v: unknown): string =>
  v === undefined || v === null
    ? '—'
    : typeof v === 'string'
      ? v
      : typeof v === 'number' || typeof v === 'boolean'
        ? String(v)
        : JSON.stringify(v);
const time = (v: number) => new Date(v).toLocaleString('zh-CN');
const terminal = (state: string) =>
  ['completed', 'cancelled', 'superseded', 'infrastructure_failed'].includes(state);
function Badge({ value }: { value: string }) {
  const tone = ['passed', 'healthy', 'idle', 'clean', 'published'].includes(
    value,
  )
    ? 'bg-pass-bg text-pass-ink'
    : ['failed', 'infrastructure_failed', 'publish_failed'].includes(value)
      ? 'bg-fail-bg text-fail-ink'
      : [
            'running',
            'preparing',
            'assigned',
            'busy',
            'finalizing',
            'staging',
          ].includes(value)
        ? 'bg-run-bg text-run-ink'
        : ['quarantined', 'cancel_requested'].includes(value)
          ? 'bg-warn-bg text-warn-ink'
          : value === 'completed'
            ? 'bg-done-bg text-done-ink'
            : 'bg-idle-bg text-idle-ink';
  return (
    <span data-slot="badge" className={cn(badgeVariants({ variant: 'secondary' }), 'gap-1.5 border-transparent', tone)}>
      <span
        className="size-1.5 shrink-0 rounded-full bg-current"
        aria-hidden="true"
      />
      {labels[value] ?? value}
    </span>
  );
}
function ErrorBox({ error }: { error: string }) {
  return error ? (
    <Alert asChild variant="destructive"><div role="alert" data-ui="error">
      {error}
    </div></Alert>
  ) : null;
}
function Empty({ children }: { children: ReactNode }) {
  return <div className="grid justify-items-center gap-2 px-4 py-7 text-center text-muted-foreground [&_svg]:size-6 [&_h3]:text-sm [&_p]:max-w-[44ch] [&_p]:text-xs" data-ui="empty">{children}</div>;
}
function PageTitle({
  eyebrow,
  title,
  children,
}: {
  eyebrow: string;
  title: string;
  children?: ReactNode;
}) {
  const descriptions: Record<string, string> = {
    'TEAM OVERVIEW': '统一查看测试运行、任务队列与设备状态。',
    'TEST REPORTS': '按测试结果浏览已完成的运行，点击卡片查看步骤回放与归档证据。',
    'EXECUTION QUEUE': '从待测试到测试结果，状态自动更新。点击卡片查看详情。',
    'APPLICATION TARGETS': '管理已注册应用及其测试套件与场景。',
  };
  return (
    <div className="flex flex-wrap items-start gap-3">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
        {descriptions[eyebrow] && (
          <p className="text-xs text-muted-foreground" data-ui="lede">{descriptions[eyebrow]}</p>
        )}
      </div>
      <div className="ml-auto flex flex-wrap gap-2">{children}</div>
    </div>
  );
}
function Layout({
  children,
  shared = false,
}: {
  children: ReactNode;
  shared?: boolean;
}) {
  const { data: me } = useResource<CloudUser & { kind?: string }>(
    '/api/me',
    0,
    !shared,
  );
  const directory = useResource<Project[]>('/api/projects', 10000, !shared);
  const reportDetail = useMatches<AnyRouter, boolean>({ select: matches => !!matches.at(-1)?.staticData.reportDetail });
  const workers = useResource<WorkerStatusResponse[]>('/api/workers', 3000, !shared && !reportDetail);

  const path = useLocation({ select: location => location.pathname });
  const pathProject = useWorkspaceProjectId();
  const { id, reportId } = useParams({ strict: false });
  const requestPage = !shared && path.startsWith('/requests/') && !!id;
  const evidencePage = !shared && path.startsWith('/run-reports/') && !!id;
  const planReportPage = !shared && path.startsWith('/plan-reports/') && !!reportId;
  const evidence = useResource<ReportView>(`/api/run-reports/${id}`, 0, evidencePage);
  const requestId = requestPage ? id : evidencePage ? evidence.data?.requestId : undefined;
  const request = useResource<Detail>(`/api/requests/${encodeURIComponent(requestId ?? '')}`, 0, !!requestId);
  const planReport = useResource<PlanReport>(`/api/plan-reports/${reportId}`, 0, planReportPage);
  const projectId = pathProject ?? (planReportPage ? planReport.data?.summary.plan.projectId : request.data?.input.projectId);
  const resolving = requestPage || evidencePage || planReportPage;
  const projectStatus = resolving && !projectId
    ? (request.error || evidence.error || planReport.error) ? 'unavailable' : 'loading'
    : undefined;
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      return localStorage.getItem('cloud-theme') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });
  const page = useMatches<AnyRouter, WorkspacePage>({ select: matches => matches.at(-1)?.staticData.workspacePage ?? 'other' });
  const splitWorkspace = useMatches<AnyRouter, boolean>({ select: matches => matches.at(-1)?.staticData.splitWorkspace ?? false });
  const contentSpacing = ['reports', 'run-reports', 'overview', 'run-history'].includes(page) ? '' : 'gap-3 px-4 pt-4 max-sm:px-3 max-sm:pt-3';
  const [statusHeight, setStatusHeight] = useState(0);
  const showWorkerAlert = !reportDetail && !shared && path !== '/workers' && !path.startsWith('/requests/') && !workers.error &&
    workers.data?.some(worker => worker.health === 'healthy') === false;
  const webMcpUser = !shared && me?.kind === 'browser' ? me.name : undefined;
  const router = useRouter();
  const pageSelection = useRef<CloudPageSnapshot>();
  useEffect(() => {
    const context = (document as Document & { modelContext?: ModelContext }).modelContext;
    if (!webMcpUser || typeof context?.registerTool !== 'function') return;
    const registration = new AbortController();
    void import('./webmcp.js').then(({ registerCloudTools }) => {
      if (!registration.signal.aborted) return registerCloudTools(context, registration.signal,
        () => currentCloudPage(router.state, pageSelection.current));
    }).catch(() => console.warn('Fliwright Cloud WebMCP initialization failed.'));
    return () => registration.abort();
  }, [router, webMcpUser]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem('cloud-theme', theme);
    } catch {}
  }, [theme]);
  return (
    <div className={splitWorkspace || page === 'board' || page === 'cases' || page === 'project' || page === 'directory' ? 'cloud-workspace' : 'min-h-screen min-w-0'} data-ui="cloud-shell" data-workspace-page={page} data-report-page={reportDetail || undefined} data-shared-report={shared && reportDetail || undefined}>
      <a className="absolute -top-16 left-3 z-50 rounded-md bg-card px-4 py-2 shadow-lg transition-all focus:top-3" href="#content" data-ui="skip">
        跳至内容
      </a>
      {(!shared || !reportDetail) && <WorkspaceHeader directory={directory} user={me} shared={shared} page={page} projectId={projectId} projectStatus={projectStatus} theme={theme} toggleTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')} />}
      <WorkspaceAlerts statusHeight={shared ? 0 : statusHeight} theme={theme} workerWarning={showWorkerAlert && (
        <WorkspaceWarning name="worker-connection-alert" action={
          <Link to="/workers">{me?.role === 'admin' ? '设置 Worker' : '查看 Worker 主机'}</Link>
        }>暂无正常连接的 Worker</WorkspaceWarning>
      )}>
        <WorkspaceStatus shared={shared} board={page === 'board'} devices={path === '/devices'} projects={directory.data} onHeight={setStatusHeight}>
        <main className={`grid w-full min-w-0 content-start pb-6 max-sm:pb-4 ${contentSpacing}`} id="content" tabIndex={-1} data-ui="cloud-content">
          <TeamContext.Provider value={{ user: me, directory, workers }}>
            <CloudPageSelection.Provider value={pageSelection}>{children}</CloudPageSelection.Provider>
          </TeamContext.Provider>
        </main>
        </WorkspaceStatus>
      </WorkspaceAlerts>
    </div>
  );
}

function Overview() {
  const runs = useResource<{ items: BoardRequest[]; queue: string[] }>('/api/requests?limit=12', 3000);
  const { directory, workers } = useContext(TeamContext)!;
  const hosts = workers.data;
  const projectNames = new Map(directory.data?.map(project => [project.id, project.name]));
  const metrics = [
    ['等待执行', runs.data?.queue.length],
    ['正在执行', hosts?.flatMap(worker => worker.slots).filter(slot => slot.state === 'busy').length],
    ['可用槽位', hosts?.filter(worker => !worker.paused && worker.health === 'healthy').flatMap(worker => worker.slots).filter(slot => slot.state === 'idle').length],
  ] as const;
  return <div className="overview-workspace">
    <header className="workspace-strip border-b">
      <h1>运行概览</h1>
      <dl className="overview-metrics">{metrics.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? '—'}</dd></div>)}</dl>
    </header>
    <OverviewCharts />
    <div className="overview-tables">
      <section className="min-w-0" aria-labelledby="overview-runs-heading">
        <div className="workspace-strip border-b">
          <h2 id="overview-runs-heading">最近运行</h2>
          <Button asChild variant="ghost" size="sm" className="ml-auto"><Link {...runHistoryDestination()}>全部运行</Link></Button>
        </div>
        <ErrorBox error={runs.error} />
        <RunTable items={runs.data?.items ?? []} projects={projectNames} loading={!runs.data && !runs.error}
          empty={runs.data ? '暂无运行记录' : undefined} />
      </section>
      <OverviewActivity workers={hosts} error={workers.error} />
    </div>
  </div>;
}
function Reports() {
  const projectId = useWorkspaceProjectId();
  return <PlanReports key={projectId ?? 'all'} projectId={projectId} />;
}

function ExecutionReports() {
  const projectId = useWorkspaceProjectId();
  return <ReportList key={projectId ?? ''} projectId={projectId} />;
}

function ReportList({ projectId }: { projectId?: string }) {
  const navigate = useNavigate();
  const { offset = 0 } = useSearch({ strict: false });
  const returnState = useWorkspaceReturn();
  const setOffset = (value: number) => void navigate({ to: '.', search: { offset: value || undefined } });
  const params = new URLSearchParams({ offset: String(offset), ...(projectId && { projectId }) });
  const { data, error, reload } = useResource<{
    items: Array<{ id: string; title: string; sha: string; projectName: string; createdAt: number }>;
    hasMore: boolean;
  }>(`/api/run-reports?${params}`, 5000);
  return <ReportListWorkspace projectId={projectId} evidence count={data?.items.length} offset={offset} hasMore={data?.hasMore}
    setOffset={setOffset} error={error} retry={reload}>
    {headingId => <ListTable
        labelledBy={headingId}
        className="workspace-table report-list-table min-w-[32rem]"
        loading={!data && !error}
        loadingLabel="正在加载报告…"
        columns={[
          { header: '报告名称', className: 'min-w-44' },
          ...(!projectId ? [{ header: '项目', className: 'w-1/5' }] : []),
          { header: '提交', className: 'w-24' },
          { header: '发布时间', className: 'w-36' },
          { header: <span className="sr-only">查看报告</span>, className: 'w-8', skeletonWidth: 'w-4' },
        ]}
        items={data?.items ?? []}
        renderRow={report => <TableRow key={report.id} className="relative">
          <TableCell>
            <Link to="/run-reports/$id" params={{ id: report.id }} state={returnState} className="flex items-center gap-2 font-medium wrap-anywhere after:absolute after:inset-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
              <FileText aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
              {report.title}
            </Link>
          </TableCell>
          {!projectId && <TableCell className="wrap-anywhere text-muted-foreground">{report.projectName}</TableCell>}
          <TableCell className="text-muted-foreground"><code title={report.sha}>{report.sha.slice(0, 8)}</code></TableCell>
          <TableCell className="whitespace-nowrap text-muted-foreground tabular-nums">
            <time dateTime={new Date(report.createdAt).toISOString()}>{time(report.createdAt)}</time>
          </TableCell>
          <TableCell><ChevronRight aria-hidden="true" className="size-3.5 text-muted-foreground" /></TableCell>
        </TableRow>}
        empty={data && <p className="workspace-empty" role="status">暂无已发布的报告</p>}
      />}
  </ReportListWorkspace>;
}
function OverviewActivity({ workers, error }: { workers?: ExecutionWorker[]; error: string }) {
  const rows = workers?.flatMap<{ worker: ExecutionWorker; slot?: ExecutionWorker['slots'][number] }>(worker => worker.slots.length
    ? worker.slots.map(slot => ({ worker, slot }))
    : [{ worker, slot: undefined }]) ?? [];
  return <section className="min-w-0" aria-labelledby="overview-workers-heading">
    <div className="workspace-strip border-b">
      <h2 id="overview-workers-heading">Worker 与设备</h2>
      {workers && <span className="text-muted-foreground">{workers.length} 台主机</span>}
      <div className="ml-auto flex gap-1">
        <Button asChild variant="ghost" size="sm"><Link to="/workers">主机</Link></Button>
        <Button asChild variant="ghost" size="sm"><Link to="/devices">设备</Link></Button>
      </div>
    </div>
    <ErrorBox error={error} />
    <ListTable labelledBy="overview-workers-heading" className="workspace-table" items={rows} loading={!workers && !error} loadingRows={3}
      columns={[{ header: '主机' }, { header: '设备 ID' }, { header: '槽位' }]}
      renderRow={({ worker, slot }) => <TableRow key={JSON.stringify([worker.id, slot?.id])}>
        <TableCell><span className="mr-2 font-medium">{worker.id}</span><Badge value={worker.health} /></TableCell>
        <TableCell className="min-w-0"><code className="block max-w-[18ch] truncate" title={slot?.deviceId}>{slot?.deviceId ?? '—'}</code></TableCell>
        <TableCell>{slot ? <Badge value={slot.state} /> : '—'}</TableCell>
      </TableRow>}
      empty={workers && <p className="workspace-empty">暂无 Worker</p>} />
  </section>;
}
function RequestAction({
  request,
  onChange,
}: {
  request: Detail;
  onChange: () => void;
}) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmCancel, setConfirmCancel] = useState(false);
  const finished = terminal(request.state);
  async function action() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await api<{ id: string }>(
        `/api/requests/${request.id}/${finished ? 'rerun' : 'cancel'}`,
        'POST',
        undefined,
        finished ? crypto.randomUUID() : undefined,
      );
      if (finished)
        await navigate({ to: '/requests/$id', params: { id: result.id } });
      else {
        setConfirmCancel(false);
        onChange();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button
        variant={finished ? 'secondary' : 'destructive'}
        size="default"
        disabled={busy || request.state === 'cancel_requested'}
        onClick={() => {
          if (finished) void action();
          else { setError(''); setConfirmCancel(true); }
        }}
      >
        <Icon name={finished ? 'refresh' : 'x'} />
        {busy ? '处理中…' : finished ? '重新运行' : '取消任务'}
      </Button>
      {confirmCancel && !finished ? (
        <CloudDialog title="取消这次执行？" onClose={() => setConfirmCancel(false)} busy={busy}>
          <div className="grid gap-3 p-4">
            <ErrorBox error={error} />
            <DialogFooter>
              <Button variant="outline" disabled={busy} onClick={() => setConfirmCancel(false)}>继续运行</Button>
              <Button variant="destructive" disabled={busy} onClick={action}>{busy ? '正在取消…' : '确认取消'}</Button>
            </DialogFooter>
          </div>
        </CloudDialog>
      ) : <ErrorBox error={error} />}
    </>
  );
}
function RequestDetail({ id }: { id: string }) {
  const { data: r, error, reload } = useResource<Detail>(`/api/requests/${encodeURIComponent(id)}`);
  const { workers, user, directory } = useContext(TeamContext)!;
  const noWorkers = !workers.error && workers.data?.some(worker => worker.health === 'healthy') === false;
  const [picked, setPicked] = useState<string>();
  const latest = r?.attempts.at(-1);
  const attempt = r?.attempts.find(item => item.attemptId === picked) ?? latest;
  const projectId = r?.input.projectId;
  const finished = !!r && terminal(r.state);
  const canRerun = directory.data?.some(project => project.id === projectId && project.archivedAt === undefined);
  const origin = r?.planOrigin;
  useCloudPageDetails({ pageType: 'test_run_detail', contextStatus: projectId ? 'ready' : error ? 'unavailable' : 'loading',
    projectId, requestId: id, executionAttemptId: attempt?.attemptId, runStatus: r?.state,
    caseId: r?.selection?.caseId, title: r?.selection?.titlePath?.join(' › ').slice(0, 200),
    nextTool: projectId ? { name: 'cloud_get_failure_evidence', arguments: { projectId, requestId: id, executionAttemptId: attempt?.attemptId } } : undefined,
    message: error ? 'The Cloud run could not be loaded.' : undefined,
  });
  const report = r?.reports.filter(p => p.state === 'published' && (!attempt || p.attemptId === attempt.attemptId)).at(-1);
  const status = attempt !== latest ? attempt?.outcome?.verdict ?? 'interrupted'
    : r?.state === 'completed' && r.verdict !== 'unknown' ? r.verdict : r?.state;
  return <div className="flex min-h-0 flex-1 flex-col">
    <section className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b px-3 py-2" data-ui="sum">
      <div className="grid min-w-0 flex-[1_1_25rem] gap-1">
        <PageBreadcrumb parents={[{ label: '运行记录', destination: runHistoryDestination(projectId) }]}
          current={<code title={id}>{id.slice(0, 12)}</code>} />
        {r && <h1 className="truncate text-sm" title={r.selection?.titlePath?.join(' › ') || r.input.suite}>
          {r.selection?.titlePath?.join(' › ') || r.input.suite}
        </h1>}
        {r && <p className="text-xs text-muted-foreground">{runSourceLabel(r)}{origin && ` · ${origin.planName} / ${origin.cycleName}`}
          {origin && origin.checks.length > 0 && ` · ${[...new Set(origin.checks.map(check => check.configuration).filter(Boolean))].join('、')}`}</p>}
      </div>
      <WorkspaceReturn />
      {r && <div className="flex flex-wrap items-center gap-2" data-ui="sum-acts">
        {origin && <Button asChild variant="secondary"><Link to="/projects/$projectId/plans/$planId/cycles/$cycleId"
          params={{ projectId: r.input.projectId, planId: origin.planId, cycleId: origin.cycleId }} search={{ requestId: r.id }}>查看测试轮次</Link></Button>}
        {r.attempts.length > 1 && <NativeSelect aria-label="执行尝试" value={picked ?? ''} onChange={event => setPicked(event.target.value || undefined)}>
          <option value="">最新执行 #{latest?.number}</option>
          {r.attempts.slice(0, -1).map(item => <option key={item.attemptId} value={item.attemptId}>执行 #{item.number}</option>)}
        </NativeSelect>}
        {noWorkers && !finished && <Link className="flex items-center gap-1 text-warn-ink" to="/workers" title={user?.role === 'admin' ? '设置 Worker' : '查看 Worker 主机'}>
          <TriangleAlert className="size-3.5" />暂无正常连接的 Worker
        </Link>}
        {status && <Badge value={status} />}
        <RequestElapsed assignedAt={attempt?.assignedAt} finishedAt={attempt?.finishedAt} finished={finished || attempt !== latest} />
        {r.queuePosition > 0 && <span className="text-xs text-muted-foreground">队列第 {r.queuePosition} 位</span>}
        {report && <Button asChild><Link to="/run-reports/$id" params={{ id: report.id }}><FileText />查看报告</Link></Button>}
        {attempt === latest && (!finished || (!r.planExecution && canRerun)) && <RequestAction request={r} onChange={reload} />}
      </div>}
    </section>
    <ErrorBox error={error} />
    {!r && !error && <Empty>正在加载任务状态…</Empty>}
    {attempt?.outcome?.error && <Alert role="alert" className="rounded-none bg-warn-bg text-warn-ink"><Icon name="alert" />{attempt.outcome.error}</Alert>}
    {r && <RequestMonitor requestId={id} attempts={r.attempts} attemptId={attempt?.attemptId} finished={finished}
      info={<RequestDiagnostics request={r} attempt={attempt} />} />}
  </div>;
}
function RequestDiagnostics({ request: r, currentReportId, attempt: execution }: {
  request: Detail;
  currentReportId?: string;
  attempt?: ExecutionAttempt;
}) {
  const published = r.reports.filter(p => p.state === 'published');
  const otherAttempts = r.attempts.filter(item => item.attemptId !== execution?.attemptId);
  const outcome = execution?.outcome;
  const sections = [
    { title: '执行环境', fields: [
      ['Worker', execution?.workerId ?? (currentReportId ? undefined : '等待分配')], ['设备', execution?.deviceId], ['槽位', execution?.slotId],
      ['执行尝试', execution && `#${execution.number} · ${stageLabel(execution.stage)}`],
      ['执行 ID', execution?.attemptId], ['Generation', execution?.generation],
      ['分配时间', execution?.assignedAt && time(execution.assignedAt)],
      ['完成时间', execution?.finishedAt && time(execution.finishedAt)],
      ['租约到期', execution && !execution.finishedAt && time(execution.expiresAt)],
      ['设备清理', outcome && labels[outcome.cleanup]], ['报告发布', outcome && labels[outcome.publication]],
      ['异常', currentReportId && (outcome?.error ?? execution?.result?.error)],
    ] },
    { title: '任务来源', fields: [
      ['任务 ID', r.id], ['项目', r.input.projectId], ['测试套件', r.input.suite], ['用例 ID', r.selection?.caseId],
      ['场景', r.input.scenario ?? '直接运行'], ['分支', r.input.source?.branch], ['Commit', r.input.commit],
      ['发起人', r.actor], ['提交时间', time(r.createdAt)], ['来源', r.source?.kind ?? 'manual'],
      ['配置版本', r.configRevision], ['目录版本', r.catalogId], ['自动策略版本', r.autoPolicyRevision], ['替代任务', r.supersededBy],
    ] },
  ];
  return <section data-ui="run-info diagnostic-section">
    {sections.map(section => <div key={section.title}>
      <h3 className="border-b bg-muted/50 px-3 py-1.5">{section.title}</h3>
      <dl className="grid grid-cols-[minmax(6rem,22%)_1fr] gap-y-1.5 p-3" data-ui="meta-grid">
        {section.fields.map(([label, value]) => value !== undefined && value !== false && <React.Fragment key={String(label)}>
          <dt className="text-muted-foreground">{label}</dt><dd className="wrap-anywhere">{value}</dd>
        </React.Fragment>)}
      </dl>
    </div>)}
    {terminal(r.state) && !published.length && <p className="px-3 py-1 text-muted-foreground">此运行没有已发布的报告。</p>}
    {currentReportId && otherAttempts.length > 0 && <details className="border-t px-3 py-2" data-ui="execution-attempts">
      <summary>其他执行尝试 · {otherAttempts.length} 次</summary>
      {otherAttempts.map(item => <div key={item.attemptId} className="grid gap-1 border-t py-2 wrap-anywhere" data-ui="attempt-row">
        <div className="flex flex-wrap items-center gap-2">
          <b>执行 #{item.number}</b>
          <Badge value={item.outcome?.verdict ?? item.result?.verdict ?? 'unknown'} />
          <span>{stageLabel(item.stage)}</span>
          <span>{item.workerId} / {item.slotId}</span>
          {item.outcome && <span>{labels[item.outcome.cleanup]} · {labels[item.outcome.publication]}</span>}
        </div>
        <small>{item.attemptId} · Generation {item.generation} · {item.finishedAt ? `完成于 ${time(item.finishedAt)}` : `租约至 ${time(item.expiresAt)}`}</small>
        {item.outcome?.error ?? item.result?.error}
      </div>)}
    </details>}
    {r.input.source?.pipelineUrl && /^https?:/.test(r.input.source.pipelineUrl) &&
      <a className="inline-block p-3" href={r.input.source.pipelineUrl} target="_blank" rel="noreferrer">GitLab Pipeline ↗</a>}
  </section>;
}
function reportAttemptSearch(search: Record<string, unknown>): { testId?: string; attemptId?: string; planReportId?: string } {
  return {
    testId: typeof search.testId === 'string' ? search.testId : undefined,
    attemptId: typeof search.attemptId === 'string' ? search.attemptId : undefined,
    planReportId: typeof search.planReportId === 'string' ? search.planReportId : undefined,
  };
}

function ReportAttemptPicker({
  id,
  runId,
  shared,
  attempts,
  selected,
  onSelect,
}: {
  id: string;
  runId: string;
  shared: boolean;
  attempts: ReportView['tests'];
  selected: ReportView['tests'][number] | undefined;
  onSelect: () => void;
}) {
  const title = selected ? text(selected.result.testName ?? selected.testId) : '选择用例执行记录';
  const workspaceReturn = useLocation({ select: location => location.state.workspaceReturn });
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const pickerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const selectedRef = useRef<HTMLAnchorElement>(null);
  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };
  useEffect(() => setOpen(false), [selected]);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!pickerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);
  useLayoutEffect(() => {
    const list = listRef.current;
    const link = selectedRef.current;
    if (!list || !link) return;
    const bottom = link.offsetTop + link.offsetHeight;
    if (link.offsetTop < list.scrollTop) list.scrollTop = link.offsetTop;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }, [open, selected]);

  return (
    <div ref={pickerRef} className="relative min-w-0" data-ui="report-attempt-picker"
      onBlur={event => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={event => {
        if (open && event.key === 'Escape') {
          event.preventDefault();
          close();
        }
      }}>
      <h1 className="min-w-0 text-sm font-semibold">
        <button type="button" ref={triggerRef} aria-expanded={open} aria-controls={open ? menuId : undefined}
          aria-label={`${title}，选择用例执行记录`} title={`${title} · ${runId}`}
          className="flex min-h-7 max-w-full items-center gap-1.5 rounded-md pr-1 text-left hover:bg-muted aria-expanded:bg-muted focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-9"
          onClick={() => setOpen(value => !value)}>
          <span className="min-w-0 truncate">{title}</span>
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </h1>
      {open && (
        <nav id={menuId} aria-label="测试用例执行记录" data-ui="report-attempts"
          className="absolute top-full left-0 z-30 mt-1.5 w-[min(26rem,calc(100vw-1.5rem))] rounded-lg border border-border bg-popover p-1.5 text-popover-foreground shadow-lg">
          <ul ref={listRef} className="relative m-0 grid max-h-[min(55dvh,22rem)] list-none gap-0.5 overflow-y-auto overscroll-contain p-0">
            {attempts.map((attempt) => {
              const { testId, attemptId, result } = attempt;
              const current = attempt === selected;
              const name = text(result.testName ?? testId);
              return (
                <li key={JSON.stringify([testId, attemptId])} className="min-w-0">
                  <Link
                    to={shared ? '/shared/run-reports/$id' : '/run-reports/$id'}
                    params={{ id }}
                    state={{ workspaceReturn }}
                    search={({ planReportId }: { planReportId?: string }) => ({ testId, attemptId, planReportId })}
                    activeOptions={{ exact: true }}
                    aria-current={current ? 'page' : undefined}
                    ref={current ? selectedRef : undefined}
                    className="flex min-h-7 items-center gap-2 rounded-md px-2 py-1 text-xs hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-[current=page]:bg-accent pointer-coarse:min-h-9"
                    onClick={(event) => {
                      if (event.button === 0 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
                        close();
                        onSelect();
                      }
                    }}
                  >
                    <span className="min-w-0 flex-1 font-medium wrap-anywhere">{name}</span>
                    <code className="shrink-0 whitespace-nowrap text-muted-foreground">{attemptId}</code>
                    <Badge value={text(result.status ?? 'unknown')} />
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      )}
    </div>
  );
}

function ReportContent({
  id,
  selection: { testId, attemptId, planReportId },
  shared = false,
}: {
  id: string;
  selection: ReturnType<typeof reportAttemptSearch>;
  shared?: boolean;
}) {
  const [sharing, setSharing] = useState(false);
  const { directory } = useContext(TeamContext)!;
  const navigate = useNavigate();
  const workspaceReturn = useLocation({ select: location => location.state.workspaceReturn });
  const hasSelection = testId !== undefined || attemptId !== undefined;
  const [workerOpen, setWorkerOpen] = useState(false);
  const reportView = workerOpen ? 'worker' : hasSelection ? 'tests' : 'summary';
  const [fullscreen, setFullscreen] = useState(false);
  const fullscreenButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    setWorkerOpen(false);
    setFullscreen(false);
  }, [testId, attemptId]);
  function exitFullscreen() {
    setFullscreen(false);
    fullscreenButton.current?.focus({ preventScroll: true });
  }
  const prefix = shared ? '/api/shared/run-reports' : '/api/run-reports';
  const { data: r, error } = useResource<ReportView>(`${prefix}/${id}`);
  const { data: request, error: requestError, reload } = useResource<Detail>(
    `/api/requests/${r?.requestId}`,
    2000,
    !shared && !!r,
  );
  const published = request?.reports.filter(report => report.state === 'published') ?? [];
  const executionAttemptId = shared ? undefined : r?.executionAttemptId ?? published.find(report => report.id === id)?.attemptId;
  const execution = request?.attempts.find(item => item.attemptId === executionAttemptId);
  const attempt = hasSelection
    ? r?.tests.find((item) => item.testId === testId && item.attemptId === attemptId)
    : r?.tests[0];
  const missingAttempt = hasSelection && !attempt;
  const projectId = request?.input.projectId;
  const canRerun = directory.data?.some(project => project.id === projectId && project.archivedAt === undefined);
  const attemptOutcome = attempt?.result.attemptOutcome ?? attempt?.result.status ?? attempt?.result.testOutcome;
  const testOutcome = attempt?.result.testOutcome;
  const replayTest = attempt && { testId: attempt.testId, testAttemptId: attempt.attemptId,
    title: typeof attempt.result.testName === 'string' ? attempt.result.testName.slice(0, 200) : undefined,
    attemptOutcome: typeof attemptOutcome === 'string' ? attemptOutcome.slice(0, 32) : undefined,
    testOutcome: typeof testOutcome === 'string' ? testOutcome.slice(0, 32) : undefined,
  };
  const evidenceArguments = projectId && r && executionAttemptId && replayTest ? {
    projectId, requestId: r.requestId, executionAttemptId,
    testId: replayTest.testId, testAttemptId: replayTest.testAttemptId,
  } : undefined;
  useCloudPageDetails(shared ? undefined : reportView === 'summary' ? {
    pageType: 'execution_report', projectId, reportId: id, requestId: r?.requestId, runId: r?.manifest.runId,
    executionAttemptId, runStatus: r?.manifest.status, contextStatus: error ? 'unavailable' : r ? 'no_case_selected' : 'loading',
  } : {
    pageType: 'test_replay', projectId, reportId: id, requestId: r?.requestId, runId: r?.manifest.runId, runStatus: r?.manifest.status,
    executionAttemptId, test: replayTest,
    contextStatus: evidenceArguments ? 'ready' : error || requestError || (r && missingAttempt) ? 'unavailable'
      : r && !replayTest ? 'no_case_selected' : r && request ? 'unavailable' : 'loading',
    message: error || requestError ? 'The replay or its Cloud run could not be loaded.'
      : r && missingAttempt ? 'The test attempt selected in the URL is unavailable.'
      : r && !replayTest ? 'This replay contains no selected test attempt.' : undefined,
    nextTool: evidenceArguments ? { name: 'cloud_get_failure_evidence', arguments: evidenceArguments } : undefined,
  });
  const reportRoute = { to: shared ? '/shared/run-reports/$id' : '/run-reports/$id', params: { id } } as const;
  function changeView(view: string) {
    setWorkerOpen(view === 'worker');
    if (view === 'summary' && hasSelection) void navigate({ ...reportRoute, state: { workspaceReturn }, search: { planReportId } });
    if (view === 'tests' && !hasSelection && attempt) {
      void navigate({ ...reportRoute, state: { workspaceReturn }, search: { testId: attempt.testId, attemptId: attempt.attemptId, planReportId } });
    }
  }
  return (
    <div className="report-workspace flex min-h-0 flex-1 flex-col overflow-y-auto" data-view={reportView}>
      {(!shared || reportView !== 'summary') && <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-2" data-ui="report-header">
        <div className="flex min-w-0 flex-[1_1_25rem] flex-wrap items-center gap-x-2 gap-y-1" data-ui="report-heading">
          {!shared && <PageBreadcrumb
            parents={planReportId ? [
              { label: '测试报告', destination: reportsDestination(projectId) },
              { label: '计划报告', destination: { to: '/plan-reports/$reportId', params: { reportId: planReportId } } },
            ] : [{ label: '任务执行证据', destination: evidenceDestination(projectId) }]}
            current={r?.tests.length ? r.manifest.runId : '运行报告'}
          />}
          {!shared && <WorkspaceReturn />}
          {reportView !== 'summary' && <div className="flex min-w-0 items-center gap-2" data-ui="report-identity">
            {r?.tests.length ? (
              <ReportAttemptPicker id={id} runId={r.manifest.runId} shared={shared} attempts={r.tests} selected={attempt} onSelect={() => setWorkerOpen(false)} />
            ) : (
              <h1 className="min-w-0 font-mono text-sm font-semibold wrap-anywhere" title={r?.manifest.runId}>{r?.manifest.runId ?? id}</h1>
            )}
            {r && (
              <span className="inline-flex shrink-0 items-center">
                <span className="sr-only">测试结果：</span>
                <Badge value={r.manifest.status} />
              </span>
            )}
          </div>}
          {shared && reportView !== 'summary' && !!r?.tests.length && <code className="text-xs text-muted-foreground wrap-anywhere">{r.manifest.runId}</code>}
          {r && reportView !== 'summary' && (
            <dl className="m-0 flex flex-wrap gap-x-3 gap-y-1 text-xs [&>div]:flex [&>div]:items-baseline [&>div]:gap-1 [&_dt]:text-muted-foreground [&_dd]:m-0 [&_dd]:tabular-nums" data-ui="report-metadata">
              <div>
                <dt>证据完整性</dt>
                <dd>{labels[r.manifest.evidenceStatus]}</dd>
              </div>
              <div>
                <dt>保留至</dt>
                <dd>
                  <time dateTime={new Date(r.expiresAt).toISOString()}>
                    {time(r.expiresAt)}
                  </time>
                </dd>
              </div>
            </dl>
          )}
          {published.length > 1 && <div className="flex flex-wrap items-center gap-3 text-xs" data-ui="report-switch">
            <span>执行报告</span>
            {published.map(report => <Link key={report.id} to="/run-reports/$id" params={{ id: report.id }} state={{ workspaceReturn }} className="text-primary aria-[current=page]:font-semibold" aria-current={report.id === id ? 'page' : undefined}>
              执行 #{request?.attempts.find(item => item.attemptId === report.attemptId)?.number ?? '—'}
            </Link>)}
          </div>}
        </div>
        {r && (
          <div className="flex min-w-0 flex-wrap items-center gap-2 max-sm:gap-1">
              <Tabs value={reportView} onValueChange={changeView} data-ui="report-view-tabs">
                <TabsList className="h-7 max-[420px]:[&_svg]:hidden pointer-coarse:h-9" aria-label="报告视图">
                  <TabsTrigger value="summary"><Icon name="doc" />测试报告</TabsTrigger>
                  <TabsTrigger value="tests" disabled={!attempt && !missingAttempt}><Icon name="play" />测试回放</TabsTrigger>
                  {!shared && <TabsTrigger value="worker"><Icon name="cpu" />Worker 执行</TabsTrigger>}
                </TabsList>
              </Tabs>
            {reportView === 'tests' && !missingAttempt && <Button ref={fullscreenButton} variant="ghost"
              aria-label="全屏回放" title="全屏回放" data-ui="focus-button" onClick={() => setFullscreen(true)}>
              <Maximize /><span className="max-sm:hidden">全屏回放</span>
            </Button>}
            {!shared && <Button variant="ghost" aria-label="报告分享" title="报告分享" onClick={() => setSharing(true)}>
              <Icon name="link" /><span className="max-sm:hidden">分享</span>
            </Button>}
            {!shared && request && (!terminal(request.state) || (!request.planExecution && canRerun)) && (
              <div className="flex min-w-0 flex-wrap items-center gap-1.5 [&>[role=alert]]:basis-full [&>[role=alert]]:wrap-anywhere pointer-coarse:[&_[data-slot=button]]:min-h-9" data-ui="rowline">
                <RequestAction request={request} onChange={reload} />
              </div>
            )}
          </div>
        )}
      </header>}
      {sharing && <Shares id={id} onClose={() => setSharing(false)} />}
      <ErrorBox error={error} />
      {!r && !error && <Empty>正在加载报告…</Empty>}
      {r && (
        <>
          {r.issues.length > 0 && (
            <details className="shrink-0 break-words bg-destructive/10 px-3 py-2.5 text-xs text-destructive" data-ui="evidence-issues">
              <summary>有 {r.issues.length} 项证据不可用</summary>
              {r.issues.map((issue, i) => (
                <p key={i}>{issue}</p>
              ))}
            </details>
          )}
          {r.manifest.runnerErrors?.map((e, i) => (
            <div className="break-words bg-destructive/10 px-3 py-2.5 text-xs text-destructive" key={i} data-ui="error">
              {e.phase}: {e.message}
            </div>
          ))}
          <div className="min-h-0 flex-1 overflow-auto [&[hidden]]:hidden" hidden={reportView !== 'summary'} data-ui="report-summary-pane">
            <ExecutionReport report={r} project={directory.data?.find(project => project.id === projectId)?.name ?? projectId}
              suite={request?.input.suite} commit={request?.input.commit} device={execution?.deviceId}
              startedAt={execution?.assignedAt} endedAt={execution?.finishedAt} fileUrl={path => reportFileUrl(id, shared, path)}
              playback={item => <Button asChild size="sm" variant="outline"><Link {...reportRoute} state={{ workspaceReturn }}
                search={{ testId: item.testId, attemptId: item.attemptId, planReportId }}><Play />回放</Link></Button>} />
            <footer className="report-footer">
              {shared && <span>只读报告分享</span>}
              <span>证据完整性 {labels[r.manifest.evidenceStatus]}</span>
              <span>保留至 <time dateTime={new Date(r.expiresAt).toISOString()}>{time(r.expiresAt)}</time></span>
            </footer>
          </div>
          <div className="flex min-w-0 flex-1 flex-col [&[hidden]]:hidden" hidden={reportView !== 'tests'} data-ui="report-view-pane">
            {missingAttempt ? (
              <ErrorBox error="该报告中找不到链接指定的用例执行记录。" />
            ) : (
              hasSelection && <Replay
                key={attempt && JSON.stringify([attempt.testId, attempt.attemptId])}
                report={r}
                attempt={attempt}
                shared={shared}
                active={reportView === 'tests'}
                onExitFullscreen={fullscreen ? exitFullscreen : undefined}
              />
            )}
          </div>
          {!shared && <div className="flex min-h-80 flex-1 flex-col bg-card [&[hidden]]:hidden" hidden={reportView !== 'worker'} data-ui="report-worker-pane">
            <ErrorBox error={requestError} />
            {!request && !requestError && <Empty>正在加载运行信息…</Empty>}
            {request && reportView === 'worker' && <RequestMonitor requestId={r.requestId} attempts={request.attempts}
              attemptId={executionAttemptId} finished={terminal(request.state)} active={reportView === 'worker'}
              info={<RequestDiagnostics request={request} attempt={execution} currentReportId={id} />} />}
          </div>}
        </>
      )}
    </div>
  );
}
function Shares({ id, onClose }: { id: string; onClose: () => void }) {
  const [creating, setCreating] = useState(false);
  const {
    data: shares,
    error: loadError,
    reload,
  } = useResource<
    Array<{ id: string; expiresAt: number; revoked: number; sensitive: number }>
  >(`/api/run-reports/${id}/shares`);
  const [url, setUrl] = useState(''),
    [error, setError] = useState(''),
    [sensitive, setSensitive] = useState(false),
    [days, setDays] = useState(1);
  async function create() {
    setCreating(true);
    setError('');
    try {
      const share = await api<{ url: string }>(
        `/api/run-reports/${id}/shares`,
        'POST',
        { ttlMs: days * 86400000, sensitive },
      );
      setUrl(share.url);
      reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCreating(false);
    }
  }
  return (
    <CloudDialog title="报告分享" description="只读 · 可撤销 · 内网访问" onClose={onClose} busy={creating}>
      <section className="grid min-w-0 gap-3 p-4" data-ui="share-panel">
        <ErrorBox error={error || loadError} />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2" data-ui="share-controls">
          <NativeSelect
            aria-label="分享有效期"
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
          >
            <option value={1}>有效期 1 天</option>
            <option value={3}>有效期 3 天</option>
            <option value={7}>有效期 7 天</option>
          </NativeSelect>
          <Label className="flex min-w-0 max-w-full items-start gap-2 text-muted-foreground">
            <Checkbox
              className="mt-0.5"
              checked={sensitive}
              onCheckedChange={(checked) => setSensitive(checked === true)}
            />
            <span className="min-w-0 wrap-anywhere">包含日志、源码及 Trace（可能含敏感数据）</span>
          </Label>
          <Button variant="default" size="default" disabled={creating} onClick={create}>
            生成分享链接
          </Button>
        </div>
        {url && (
          <Label className="grid min-w-0 gap-1.5" data-ui="share-url">
            分享链接
            <Input
              className="font-mono"
              aria-label="分享链接"
              readOnly
              value={url}
              onFocus={(e) => e.currentTarget.select()}
            />
            <small>链接只显示一次；有效期不会超过报告保留时间。</small>
          </Label>
        )}
        {!!shares?.length && (
          <div>
            {shares.map((s) => (
              <div className="flex items-center gap-3 border-t border-border py-2" key={s.id} data-ui="share-row">
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                  <code>{s.id.slice(0, 8)}</code>
                  <span>{time(s.expiresAt)}</span>
                  <span>
                    {s.revoked
                      ? '已撤销'
                      : s.expiresAt < Date.now()
                        ? '已过期'
                        : s.sensitive
                          ? '完整范围'
                          : '步骤与截图'}
                  </span>
                </div>
                <Button
                  variant="secondary"
                  size="default"
                  disabled={!!s.revoked}
                  onClick={async () => {
                    try {
                      await api(`/api/shares/${s.id}`, 'DELETE');
                      reload();
                    } catch (e) {
                      setError((e as Error).message);
                    }
                  }}
                >
                  撤销
                </Button>
              </div>
            ))}
          </div>
        )}
      </section>
    </CloudDialog>
  );
}
function WorkerRow({ worker, selected, panelId, onSelect }: {
  worker: WorkerStatusResponse;
  selected: boolean;
  panelId: string;
  onSelect: (trigger: HTMLButtonElement) => void;
}) {
  const { id, health, paused, inventory, slots, service, catalogScannerConnected } = worker;
  const needsAttention = service && (service.status !== 'healthy' || service.activeSessions > 1 || (service.catalogWorkspace && service.catalogWorkspace.directoryCount !== 0));
  const ScannerIcon = catalogScannerConnected ? Plug : Unplug;
  return <li className="min-w-0">
    <button type="button" aria-expanded={selected} aria-controls={selected ? panelId : undefined}
      className="worker-grid worker-row w-full cursor-pointer text-left hover:bg-muted aria-expanded:bg-accent"
      onClick={event => onSelect(event.currentTarget)}>
      <span className="worker-identity flex min-w-0 flex-wrap items-center gap-2">
        <Monitor aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 font-semibold wrap-anywhere">{id}</span><Badge value={health} />
      </span>
      <span className={`inline-flex items-center gap-1 ${paused ? 'text-warn-ink' : ''}`}>
        {paused ? <Pause className="size-3" /> : <Play className="size-3" />}{paused ? '已暂停调度' : '允许领取任务'}
      </span>
      <span className="tabular-nums">{inventory ? `${inventory.devices.length} 台设备` : '等待设备上报'} · {slots.length} 个槽位
        {inventory?.stale && <span className="ml-1 inline-flex items-center gap-1 text-warn-ink"><TriangleAlert className="size-3" />检测已过期</span>}
      </span>
      <span className="inline-flex items-center gap-1 text-muted-foreground"><ScannerIcon className="size-3.5" />
        {catalogScannerConnected === undefined ? '扫描服务状态未知' : catalogScannerConnected ? '扫描服务已连接' : '扫描服务未连接'}
      </span>
      <span className="worker-seen text-muted-foreground tabular-nums">{worker.seenAt > 0 ? time(worker.seenAt) : '—'}</span>
      <ChevronRight aria-hidden="true" className="worker-chevron size-4 text-muted-foreground" />
      {needsAttention && <span className="col-span-full flex items-center gap-1.5 text-warn-ink"><TriangleAlert aria-hidden="true" className="size-3.5 shrink-0" />{service.status !== 'healthy' ? serviceStatusLabels[service.status] : service.activeSessions > 1 ? '检测到多个服务实例' : '扫描目录需要检查'}</span>}
    </button>
  </li>;
}
function Workers() {
  const { user, directory, workers } = useContext(TeamContext)!;
  const role = user?.role;
  const canOperate = role === 'operator' || role === 'admin';
  const { data, error, update } = workers;
  const [selectedId, setSelectedId] = useState<string>();
  const [scheduling, setScheduling] = useState(new Map<string, { busy: boolean; error?: string }>());
  const panelId = useId();
  const trigger = useRef<HTMLButtonElement | null>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const query = useSearch({ from: '/workers' }).q?.trim().toLowerCase();
  const visible = query ? data?.filter(worker => worker.id.toLowerCase().includes(query)) : data;
  const selectedWorker = visible?.find(worker => worker.id === selectedId);
  const close = () => setSelectedId(undefined);

  useLayoutEffect(() => {
    if (selectedWorker || !trigger.current) return;
    const target = trigger.current.isConnected ? trigger.current : listHeading.current;
    trigger.current = null;
    setSelectedId(undefined);
    if (document.activeElement?.id !== 'global-search') target?.focus({ preventScroll: true });
  }, [selectedWorker]);

  async function toggleScheduling({ id, paused }: WorkerStatusResponse) {
    if (scheduling.get(id)?.busy) return;
    setScheduling(current => new Map(current).set(id, { busy: true }));
    let error: string | undefined;
    try {
      const result = await api<{ paused: boolean }>(`/api/workers/${encodeURIComponent(id)}/pause`, 'POST', { paused: !paused });
      update(rows => rows?.map(row => row.id === id ? { ...row, paused: result.paused } : row));
    } catch (cause) {
      error = cause instanceof Error ? cause.message : '更新调度状态失败';
    } finally {
      setScheduling(current => {
        const next = new Map(current);
        if (error) next.set(id, { busy: false, error });
        else next.delete(id);
        return next;
      });
    }
  }

  function onRecoveryRequested(id: string, status: SlotRecoveryStatus) {
    update(rows => rows?.map(row => {
      if (row.id !== id || !row.slots.some(slot => slot.id === status.slotId && slot.state === 'quarantined') || row.slotRecoveries?.[status.slotId]?.id === status.id) return row;
      return { ...row, slotRecoveries: { [status.slotId]: status } };
    }));
  }

  const schedulingState = selectedWorker && scheduling.get(selectedWorker.id);
  const panel = selectedWorker && <div key={selectedWorker.id} id={panelId} className="flex min-h-0 flex-1 flex-col" onKeyDown={event => {
    if (event.key !== 'Escape' || event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return;
    event.preventDefault();
    close();
  }}>
    <WorkspacePanelHeader title={selectedWorker.id} closeLabel="关闭主机详情" onClose={close} actions={<>
      <Badge value={selectedWorker.health} />
      <Button asChild variant="ghost"><Link to="/devices" search={{ worker: selectedWorker.id }} aria-label="查看设备" title="查看设备">
        <Smartphone /><span className="@max-sm:sr-only">查看设备</span>
      </Link></Button>
      {canOperate && <Button variant="secondary" disabled={schedulingState?.busy} title={selectedWorker.paused ? '恢复调度' : '暂停调度，正在执行的任务会继续运行'} onClick={() => void toggleScheduling(selectedWorker)}>
        {selectedWorker.paused ? <Play /> : <Pause />}<span className="@max-sm:sr-only">{selectedWorker.paused ? '恢复调度' : '暂停调度'}</span>
      </Button>}
    </>} />
    <ErrorBox error={schedulingState?.error ?? ''} />
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-card">
      <WorkerHostDetails worker={selectedWorker} canOperate={canOperate} projects={directory.data} onRecoveryRequested={status => onRecoveryRequested(selectedWorker.id, status)} />
    </div>
  </div>;

  return <div className="inventory-workspace">
    <WorkspaceSplit secondary={panel} secondaryLabel="主机详情" primaryClassName="flex flex-col gap-0 overflow-hidden p-0 max-sm:p-0">
      <section aria-label="主机列表" className="flex min-h-0 flex-1 flex-col">
        <header className="workspace-strip inventory-toolbar worker-toolbar">
          <h1 ref={listHeading} tabIndex={-1}>Worker 主机</h1>
          {visible && <span className="text-muted-foreground tabular-nums">{visible.filter(w => w.health === 'healthy').length} 台在线 / 共 {visible.length} 台</span>}
          <div className="ml-auto flex gap-1"><WorkerPairing role={role} workers={data} /></div>
        </header>
        <ErrorBox error={error} />
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {!data && !error && <p role="status" className="workspace-empty">正在读取主机…</p>}
          {data?.length === 0 && <Empty><Monitor /><h3>尚无 Worker 主机</h3>{role !== 'admin' && <p>请联系管理员添加主机。</p>}</Empty>}
          {data && data.length > 0 && visible?.length === 0 && <p className="workspace-empty">没有符合搜索条件的主机。</p>}
          {!!visible?.length && <>
            <div className="worker-grid worker-columns sticky top-0 border-b bg-background font-medium text-muted-foreground" aria-hidden="true">
              <span>主机</span><span>任务调度</span><span>设备与槽位</span><span>扫描服务</span><span>最近联系</span>
            </div>
            <ul className="divide-y border-b bg-card">{visible.map(worker => <WorkerRow key={worker.id} worker={worker} selected={selectedId === worker.id} panelId={panelId} onSelect={button => {
              trigger.current = button;
              setSelectedId(worker.id === selectedId ? undefined : worker.id);
            }} />)}</ul>
          </>}
        </div>
      </section>
    </WorkspaceSplit>
  </div>;
}
function ShareExchange() {
  const [error, setError] = useState('');
  const [token] = useState(() => window.location.hash.slice(1));
  const navigate = useNavigate();
  useEffect(() => {
    // Remove the one-time credential from the address bar before exchanging it.
    void (async () => {
      await navigate({ to: '/share', hash: '', replace: true });
      if (!token) {
        setError('分享链接缺少授权信息，请使用完整链接。');
        return;
      }
      const result = await api<{ url: string }>('/api/share/exchange', 'POST', {
        token,
      });
      await navigate({ to: result.url, replace: true });
    })().catch((e) => setError(e.message));
  }, [navigate, token]);
  return (
    <>
      <PageTitle eyebrow="REPORT SHARING" title="打开分享报告" />
      <ErrorBox error={error} />
      {!error && <Empty>正在验证分享授权…</Empty>}
    </>
  );
}

function Shell() {
  const path = useLocation({ select: (location) => location.pathname });
  const shared = path.startsWith('/shared/') || path === '/share';
  return (
    <Layout shared={shared}>
      <Outlet />
    </Layout>
  );
}

const rootRoute = createRootRoute({
  component: Shell,
  notFoundComponent: () => (
    <Empty>
      页面不存在。<Link to="/">返回看板</Link>
    </Empty>
  ),
});

function offsetSearch(search: Record<string, unknown>) {
  return { offset: typeof search.offset === 'number' && Number.isSafeInteger(search.offset) && search.offset > 0 ? search.offset : undefined };
}
function boardSearch(search: Record<string, unknown>): RunSearch {
  return {
    search: typeof search.search === 'string' ? search.search.slice(0, 200) : undefined,
    lane: typeof search.lane === 'string' && ['pending', 'running', 'passed', 'failed', 'other'].includes(search.lane) ? search.lane as RunSearch['lane'] : undefined,
    branch: typeof search.branch === 'string' ? search.branch.trim().slice(0, 200) : undefined,
    commit: typeof search.commit === 'string' && /^[a-f0-9]{40}$/.test(search.commit) ? search.commit : undefined,
    source: typeof search.source === 'string' && ['plan', 'push', 'ci', 'manual'].includes(search.source) ? search.source as RunSearch['source'] : undefined,
    cycleId: typeof search.cycleId === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/.test(search.cycleId) ? search.cycleId : undefined,
  };
}
function legacyBoardSearch(search: Record<string, unknown>) {
  return { ...boardSearch(search), targetId: typeof search.targetId === 'string' ? search.targetId : undefined };
}
function runHistorySearch(search: Record<string, unknown>) {
  return { ...boardSearch(search), ...offsetSearch(search), hidden: search.hidden === true ? true : undefined };
}
function listSearch(search: Record<string, unknown>) {
  return { q: typeof search.q === 'string' ? search.q.slice(0, 200) : undefined };
}
function directorySearch(search: Record<string, unknown>) {
  return {
    q: typeof search.q === 'string' ? search.q.slice(0, 200) : undefined,
    archived: search.archived === true ? true : undefined,
    createProject: search.createProject === true ? true : undefined,
  };
}
function projectSearch(search: Record<string, unknown>) {
  return {
    v: typeof search.v === 'string' ? search.v : undefined,
    q: typeof search.q === 'string' ? search.q.slice(0, 200) : undefined,
    state: typeof search.state === 'string' ? search.state : undefined,
    planKind: typeof search.planKind === 'string' ? search.planKind : undefined,
    planStatus: typeof search.planStatus === 'string' ? search.planStatus : undefined,
    createProject: search.createProject === true ? true : undefined,
  };
}
function legacyProjectViewSearch(search: Record<string, unknown>) {
  return {
    ...projectSearch(search),
    view: typeof search.view === 'string' ? search.view : undefined,
  };
}
function planReportSearch(search: Record<string, unknown>) {
  const field = (key: string) => typeof search[key] === 'string' ? String(search[key]) : undefined;
  const conclusion = field('conclusion'), review = field('review'), since = field('since'), until = field('until');
  const date = (value?: string) => value && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) ? value : undefined;
  return { ...offsetSearch(search), planId: field('planId'),
    conclusion: conclusion && ['passed', 'failed', 'incomplete'].includes(conclusion) ? conclusion : undefined,
    review: review && ['pending', 'accepted', 'deferred', 'rejected'].includes(review) ? review : undefined,
    since: date(since), until: date(until) };
}
function legacyReportListSearch(search: Record<string, unknown>) {
  return {
    ...planReportSearch(search),
    targetId: typeof search.targetId === 'string' ? search.targetId : undefined,
  };
}
function redirectScopedBoard({ search }: { search: { targetId?: string; search?: string } }) {
  if (search.targetId) throw redirect({ ...boardDestination(search.targetId, search.search), replace: true });
}
function redirectLegacyBoard({ search }: { search: { targetId?: string; search?: string } }) {
  redirectScopedBoard({ search });
  throw redirect({ to: '/runs', search: { search: search.search }, replace: true });
}

const requestRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/requests/$id',
  staticData: { splitWorkspace: true, workspacePage: 'board' },
  component: function RequestPage() {
    const { id } = requestRoute.useParams();
    return <RequestDetail key={id} id={id} />;
  },
});
const runReportRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/run-reports/$id',
  staticData: { workspacePage: 'run-reports', splitWorkspace: true, reportDetail: true },
  validateSearch: reportAttemptSearch,
  component: function RunReportPage() {
    const { id } = runReportRoute.useParams();
    const selection = runReportRoute.useSearch();
    return <ReportContent key={id} id={id} selection={selection} />;
  },
});
const legacyRunReportRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/reports/$id',
  validateSearch: reportAttemptSearch,
  beforeLoad: ({ params, search }) => {
    throw redirect({ to: '/run-reports/$id', params, search, replace: true });
  },
});
const sharedRunReportRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/shared/run-reports/$id',
  staticData: { workspacePage: 'reports', splitWorkspace: true, reportDetail: true },
  validateSearch: reportAttemptSearch,
  component: function SharedRunReportPage() {
    const { id } = sharedRunReportRoute.useParams();
    const selection = sharedRunReportRoute.useSearch();
    return <ReportContent key={id} id={id} selection={selection} shared />;
  },
});
const legacySharedReportRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/shared/reports/$id',
  validateSearch: reportAttemptSearch,
  beforeLoad: ({ params, search }) => {
    throw redirect({ to: '/shared/run-reports/$id', params, search, replace: true });
  },
});
function ProjectsPage({ view }: { view?: ProjectView } = {}) {
    const team = useContext(TeamContext)!;
    const search = useSearch({ strict: false });
    const navigate = useNavigate();
    return <Projects directory={team.directory} role={team.user?.role} view={view} createRequested={search.createProject === true} creationHandled={() => {
      void navigate({ to: '.', search: (previous: { search?: string; createProject?: boolean }) => ({ ...previous, createProject: undefined }), replace: true });
    }} />;
}
const projectsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects',
  validateSearch: directorySearch,
});
const projectRoute = createRoute({
  getParentRoute: () => projectsRoute,
  path: '$projectId',
  validateSearch: projectSearch,
});
function QueueBoardPage() {
  const { user } = useContext(TeamContext)!;
  return <QueueBoard canHide={user?.role === 'operator' || user?.role === 'admin'} />;
}
function RunHistoryRoutePage() {
  const { user } = useContext(TeamContext)!;
  const projectId = useWorkspaceProjectId();
  return <RunHistoryPage key={projectId ?? 'all'} projectId={projectId} canRestore={user?.role === 'operator' || user?.role === 'admin'} />;
}
function ProjectOverview() {
  const returnState = useWorkspaceReturn();
  const projectId = useWorkspaceProjectId()!;
  const { directory } = useContext(TeamContext)!;
  const project = directory.data?.find(item => item.id === projectId);
  const plans = useResource<PlanListEntry[]>(`/api/projects/${encodeURIComponent(projectId)}/test-plans?health=1`);
  const reports = useResource<PlanReportList>(`/api/plan-reports?offset=0&projectId=${encodeURIComponent(projectId)}`);
  const active = (plans.data ?? []).filter(plan => !plan.latestCycle || plan.latestCycle.conclusion === 'incomplete');
  const recent = (plans.data ?? []).flatMap(plan => (plan.recentCycles ?? []).map(cycle => ({ plan, cycle })))
    .sort((a, b) => b.cycle.createdAt - a.cycle.createdAt);
  if (directory.data && !project) return <Empty>项目不存在。<Link to="/projects">返回项目目录</Link></Empty>;
  const cycleLabels = { passed: '通过', failed: '失败', incomplete: '未完成' };
  return <div className="overview-workspace">
    <header className="workspace-strip border-b">
      <h1>{project?.name ?? projectId}</h1>
      {project && <code className="text-muted-foreground">{project.defaultBranch}</code>}
      {project?.archivedAt !== undefined && <span role="status">项目已归档</span>}
    </header>
    <OverviewCharts projectId={projectId} />
    <ErrorBox error={plans.error || reports.error} />
    <div className="overview-tables overview-project-tables">
      <div className="overview-plan-lists">
        <section aria-labelledby="overview-cycles-heading">
          <div className="workspace-strip border-b"><h2 id="overview-cycles-heading">近期轮次</h2></div>
          <ListTable labelledBy="overview-cycles-heading" className="workspace-table min-w-[23rem]" items={recent}
            loading={!plans.data && !plans.error} loadingRows={3}
            columns={[{ header: '计划' }, { header: '时间' }, { header: '通过 / 预定' }, { header: '结论' }]}
            renderRow={({ plan, cycle }) => <TableRow key={cycle.id}>
              <TableCell className="whitespace-normal"><Link className="font-medium hover:underline" to="/projects/$projectId/plans/$planId/cycles/$cycleId" params={{ projectId, planId: plan.id, cycleId: cycle.id }}>{plan.name}</Link></TableCell>
              <TableCell>{time(cycle.createdAt)}</TableCell>
              <TableCell className="tabular-nums">{cycle.passed} / {cycle.total}</TableCell>
              <TableCell>{cycleLabels[cycle.conclusion]}</TableCell>
            </TableRow>}
            empty={plans.data && <p className="workspace-empty">暂无测试轮次</p>} />
        </section>
        <section className="border-t" aria-labelledby="overview-plans-heading">
          <div className="workspace-strip border-b"><h2 id="overview-plans-heading">待验证计划</h2>
            {plans.data && <span className="text-muted-foreground tabular-nums">{active.length} 项</span>}
            <Button asChild variant="ghost" size="sm" className="ml-auto"><Link {...plansDestination(projectId)}>全部计划</Link></Button>
          </div>
          <ListTable labelledBy="overview-plans-heading" className="workspace-table" items={active}
            loading={!plans.data && !plans.error} loadingRows={2}
            columns={[{ header: '计划' }, { header: '分支' }, { header: '验证项' }]}
            renderRow={plan => <TableRow key={plan.id}>
              <TableCell className="whitespace-normal"><Link className="font-medium hover:underline" to="/projects/$projectId/plans/$planId" params={{ projectId, planId: plan.id }}>{plan.name}</Link></TableCell>
              <TableCell><code>{plan.branch ?? '—'}</code></TableCell>
              <TableCell className="tabular-nums">{plan.checkCount}</TableCell>
            </TableRow>}
            empty={plans.data && <p className="workspace-empty">暂无待验证计划</p>} />
        </section>
      </div>
      <section className="min-w-0" aria-labelledby="overview-reports-heading">
        <div className="workspace-strip border-b"><h2 id="overview-reports-heading">最新计划报告</h2>
          <Button asChild variant="ghost" size="sm" className="ml-auto"><Link {...reportsDestination(projectId)}>全部报告</Link></Button>
        </div>
        <ListTable labelledBy="overview-reports-heading" className="workspace-table min-w-[23rem]" items={reports.data?.items ?? []}
          loading={!reports.data && !reports.error} loadingRows={3}
          columns={[{ header: '计划 / 轮次' }, { header: '通过 / 预定' }, { header: '结论' }, { header: '发布时间' }]}
          renderRow={report => <TableRow key={report.id}>
            <TableCell className="whitespace-normal"><Link className="font-medium hover:underline" to="/plan-reports/$reportId" params={{ reportId: report.id }} state={returnState}>{report.planName} · {report.cycleName}</Link></TableCell>
            <TableCell className="tabular-nums">{report.counts.passed} / {report.counts.total}</TableCell>
            <TableCell>{cycleLabels[report.conclusion]}</TableCell>
            <TableCell>{time(report.createdAt)}</TableCell>
          </TableRow>}
          empty={reports.data && <p className="workspace-empty">暂无已发布报告</p>} />
      </section>
    </div>
  </div>;
}
function ProjectSectionPage({ view }: { view: ProjectView }) {
  return <ProjectsPage view={view} />;
}
const planListRoute = createRoute({ getParentRoute: () => projectRoute, path: 'plans', staticData: { workspacePage: 'plans', splitWorkspace: true }, component: () => {
  const { projectId } = planListRoute.useParams();
  return <TestPlans key={projectId} projectId={projectId} />;
} });
const planDetailRoute = createRoute({ getParentRoute: () => projectRoute, path: 'plans/$planId', staticData: { workspacePage: 'plans', splitWorkspace: true }, component: () => {
  const { projectId, planId } = planDetailRoute.useParams();
  return <TestPlanDetail key={planId} projectId={projectId} planId={planId} />;
} });
const planCycleRoute = createRoute({ getParentRoute: () => projectRoute, path: 'plans/$planId/cycles/$cycleId', validateSearch: search => ({ requestId: typeof search.requestId === 'string' ? search.requestId : undefined, failed: search.failed === true || undefined }), staticData: { workspacePage: 'plans', splitWorkspace: true }, component: () => {
  const { projectId, planId, cycleId } = planCycleRoute.useParams();
  return <TestCyclePage key={cycleId} projectId={projectId} planId={planId} cycleId={cycleId} />;
} });
const planReportsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/plan-reports',
  validateSearch: planReportSearch,
  staticData: { workspacePage: 'reports', splitWorkspace: true },
  component: Reports,
});
const planReportRoute = createRoute({ getParentRoute: () => rootRoute, path: '/plan-reports/$reportId', staticData: { workspacePage: 'reports', reportDetail: true }, component: () => {
  const { reportId } = planReportRoute.useParams();
  return <PlanReportPage key={reportId} id={reportId} />;
} });
const legacyPlanReportsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/reports',
  validateSearch: legacyReportListSearch,
  beforeLoad: ({ search }) => {
    if (search.targetId) throw redirect({ ...reportsDestination(search.targetId), search: { planId: search.planId }, replace: true });
    throw redirect({ to: '/plan-reports', search: { planId: search.planId }, replace: true });
  },
});
const runReportsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/run-reports',
  validateSearch: offsetSearch,
  staticData: { workspacePage: 'run-reports', splitWorkspace: true },
  component: ExecutionReports,
});
const legacyExecutionReportsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/execution-reports',
  beforeLoad: () => {
    throw redirect({ to: '/run-reports', replace: true });
  },
});
const webMcpConfirmationRoute = createRoute({ getParentRoute: () => rootRoute, path: '/webmcp/confirm/$draftId', component: () => {
  const { draftId } = webMcpConfirmationRoute.useParams();
  return <WebMcpConfirmationPage key={draftId} draftId={draftId} />;
} });
const routeTree = rootRoute.addChildren([
  planReportsRoute,
  planReportRoute,
  legacyPlanReportsRoute,
  webMcpConfirmationRoute,
  runReportsRoute,
  createRoute({ getParentRoute: () => rootRoute, path: '/run-history', validateSearch: runHistorySearch, staticData: { workspacePage: 'run-history' }, component: RunHistoryRoutePage }),
  legacyExecutionReportsRoute,
  createRoute({ getParentRoute: () => rootRoute, path: '/test-cases', staticData: { workspacePage: 'cases' }, validateSearch: listSearch, component: AllTestCases }),
  createRoute({ getParentRoute: () => rootRoute, path: '/test-plans', staticData: { workspacePage: 'plans', splitWorkspace: true }, component: () => {
    const { directory } = useContext(TeamContext)!;
    return <AllTestPlans directory={directory} />;
  } }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    validateSearch: legacyBoardSearch,
    beforeLoad: redirectLegacyBoard,
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/overview',
    staticData: { workspacePage: 'overview', splitWorkspace: true },
    component: Overview,
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/runs',
    staticData: { workspacePage: 'board' },
    validateSearch: legacyBoardSearch,
    beforeLoad: redirectScopedBoard,
    component: QueueBoardPage,
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/queue',
    validateSearch: legacyBoardSearch,
    beforeLoad: redirectLegacyBoard,
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/devices',
    staticData: { splitWorkspace: true },
    validateSearch: deviceFilters,
    component: function DeviceListPage() {
      const { workers } = useContext(TeamContext)!;
      return <Devices workerIds={workers.data?.map(worker => worker.id)} />;
    },
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/devices/$id',
    staticData: { splitWorkspace: true },
    validateSearch: deviceFilters,
    component: DeviceDetail,
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/workers',
    validateSearch: listSearch,
    staticData: { splitWorkspace: true },
    component: Workers,
  }),
  projectsRoute.addChildren([
    createRoute({ getParentRoute: () => projectsRoute, path: '/', staticData: { workspacePage: 'directory' }, component: ProjectsPage }),
    projectRoute.addChildren([
      planListRoute, planDetailRoute, planCycleRoute,
      createRoute({
        getParentRoute: () => projectRoute,
        path: '/',
        validateSearch: legacyProjectViewSearch,
        staticData: { workspacePage: 'project' },
        beforeLoad: ({ params, search }) => {
          const view = activeProjectView(search.view);
          const { v, q, state, createProject } = search;
          if (search.view === 'runs') throw redirect({ ...runHistoryDestination(params.projectId, { lane: state === 'active' ? 'running' : state === 'passed' || state === 'failed' ? state : undefined }), replace: true });
          const to = view === 'tests' ? '/projects/$projectId/testcases'
            : view === 'scenarios' ? '/projects/$projectId/scenarios'
                : view === 'scans' ? '/projects/$projectId/scans'
                  : '/projects/$projectId/settings';
          throw redirect({ to, params, search: { v, q, state, createProject }, replace: true });
        },
      }),
      createRoute({ getParentRoute: () => projectRoute, path: 'kanban', staticData: { workspacePage: 'board' }, validateSearch: boardSearch, component: QueueBoardPage }),
      createRoute({
        getParentRoute: () => projectRoute, path: 'reports', validateSearch: planReportSearch,
        beforeLoad: ({ params, search }) => {
          throw redirect({ to: '/projects/$projectId/plan-reports', params, search, replace: true });
        },
      }),
      createRoute({ getParentRoute: () => projectRoute, path: 'plan-reports', staticData: { workspacePage: 'reports', splitWorkspace: true }, validateSearch: planReportSearch, component: Reports }),
      createRoute({ getParentRoute: () => projectRoute, path: 'testcases', staticData: { workspacePage: 'cases', splitWorkspace: true, projectView: 'tests' }, component: () => <ProjectSectionPage view="tests" /> }),
      createRoute({ getParentRoute: () => projectRoute, path: 'scenarios', staticData: { workspacePage: 'project', projectView: 'scenarios' }, component: () => <ProjectSectionPage view="scenarios" /> }),
      createRoute({ getParentRoute: () => projectRoute, path: 'runs', staticData: { workspacePage: 'run-history' }, validateSearch: runHistorySearch, component: RunHistoryRoutePage }),
      createRoute({ getParentRoute: () => projectRoute, path: 'run-reports', staticData: { workspacePage: 'run-reports', splitWorkspace: true }, validateSearch: offsetSearch, component: ExecutionReports }),
      createRoute({ getParentRoute: () => projectRoute, path: 'overview', staticData: { workspacePage: 'overview', splitWorkspace: true }, component: ProjectOverview }),
      createRoute({ getParentRoute: () => projectRoute, path: 'regression-sets', staticData: { workspacePage: 'project', splitWorkspace: true, projectView: 'regression' }, component: () => <ProjectSectionPage view="regression" /> }),
      createRoute({ getParentRoute: () => projectRoute, path: 'scans', staticData: { workspacePage: 'project', projectView: 'scans' }, component: () => <ProjectSectionPage view="scans" /> }),
      createRoute({ getParentRoute: () => projectRoute, path: 'settings', staticData: { workspacePage: 'project', splitWorkspace: true, projectView: 'settings' }, component: () => <ProjectSectionPage view="settings" /> }),
    ]),
  ]),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/targets',
    validateSearch: directorySearch,
    beforeLoad: ({ search }) => {
      throw redirect({ to: '/projects', search, replace: true });
    },
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/share',
    component: ShareExchange,
  }),
  requestRoute,
  runReportRoute,
  legacyRunReportRoute,
  sharedRunReportRoute,
  legacySharedReportRoute,
]);

export function createCloudRouter(
  history: RouterHistory = createBrowserHistory(),
) {
  return createRouter({ routeTree, history, scrollRestoration: true });
}

declare module '@tanstack/react-router' {
  interface StaticDataRouteOption {
    workspacePage?: WorkspacePage;
    splitWorkspace?: boolean;
    reportDetail?: boolean;
    projectView?: ProjectView;
  }
  interface Register {
    router: ReturnType<typeof createCloudRouter>;
  }
}

export function App() {
  const [router] = useState(createCloudRouter);
  return (
    <CloudProviders>
      <RouterProvider router={router} />
    </CloudProviders>
  );
}
