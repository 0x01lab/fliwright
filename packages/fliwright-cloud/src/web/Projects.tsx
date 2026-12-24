import { Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription, EmptyContent } from './components/ui/empty.js';
import { Alert } from './components/ui/alert.js';
import { Card } from './components/ui/card.js';
import { ListCard } from './ListCard.js';
import { ListTable } from './ListTable.js';
import { CaseDeckSkeleton, CaseLane, CaseTicketContent, caseTitle, matchesCase } from './CaseDeck.js';
import React, { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { matchesProject, ProjectSectionHeader, projectViewDestination, runHistoryDestination, type ProjectView } from './ProjectNavigation.js';
import type { ProjectDirectory } from './WorkspaceHeader.js';
import { gitLabCaseLinks, repoPath } from './project-identity.js';
import { FolderGit2, GitBranch, GitCommitHorizontal, Plus, Play, ScanLine, Settings2, ArrowUpRight, LoaderCircle, Trash2 } from 'lucide-react';
import type { CatalogScan, Project, TestCatalog } from '@fliwright/cloud-protocol';
import { scanQueueLabels, useRefreshScanActivity } from './scan-activity.js';
import type { CatalogScanRecord } from '../catalog-scan-status.js';
import type { CaseRuns, PlanListEntry } from './api-contracts.js';
import { ProjectWorkerEditor, ProjectWorkers, useProjectWorkers } from './ProjectWorkers.js';
import { TestPlans } from './TestPlans.js';
import { ProjectSecureFiles } from './ProjectSecureFiles.js';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { projectRepositoryDetails, projectSetupDefaults } from '../project-setup.js';
import { api } from './data.js';
import { useResource } from './query.js';
import { useCloudPageDetails } from './webmcp-page-context.js';
import { Input } from './components/ui/input.js';
import { Button } from './components/ui/button.js';
import { NativeSelect } from './components/ui/native-select.js';
import { Checkbox } from './components/ui/checkbox.js';
import { Textarea } from './components/ui/textarea.js';
import { CloudDialog as Dialog, DialogFooter } from './components/ui/dialog.js';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './components/ui/tabs.js';
import { StatusBadge } from './StatusBadge.js';
import { Badge } from './components/ui/badge.js';
import { TableRow, TableCell } from './components/ui/table.js';
import { ScenarioBuilder } from './ScenarioBuilder.js';
import { WorkspaceAlertPortal, WorkspaceWarning } from './WorkspaceAlerts.js';
import { WorkspacePanelHeader, WorkspaceSplit } from './WorkspaceSplit.js';
import { toast } from 'sonner';

const emptyProject = (): Project => ({ ...projectSetupDefaults, id: '', name: '', repository: '', configRevision: 1, webhookSecretDigest: null, webhookStatus: 'disabled', autoRun: { enabled: false, branch: 'main', revision: 1 } });
type ProjectStatus = { ready: boolean; blockers: string[]; head?: { commit: string }; latestScan: CatalogScan | null };
const catalogVersionLabel = (catalog: TestCatalog) => [catalog.branch, catalog.commit.slice(0, 10), dateTime(catalog.createdAt)].filter(Boolean).join(' · ');
function Field({ label, value, change, type = 'text' }: { label: string; value: string; change: (value: string) => void; type?: string }) {
  return <label className="grid gap-1 text-sm"><span>{label}</span><Input aria-label={label} type={type} value={value} onChange={event => change(event.target.value)} /></label>;
}
function ProjectEditor({ project, creating, saved, cancel, busyChanged }: { project: Project; creating: boolean; saved: () => void; cancel?: () => void; busyChanged?: (busy: boolean) => void }) {
  const [draft, setDraft] = useState(project);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [nameEdited, setNameEdited] = useState(false);
  const repositoryDetails = projectRepositoryDetails(draft.repository);
  const field = (key: keyof Project, label: string) => <Field label={label} value={String(draft[key] ?? '')} change={value => setDraft({ ...draft, [key]: value })} />;
  return <form className="@container [&_summary]:cursor-pointer [&_summary]:text-xs [&_summary]:font-medium [&_label]:min-w-0 [&_label]:text-xs [&_label>span:first-child]:font-medium" onSubmit={async event => {
    event.preventDefault(); if (busy || (creating && !repositoryDetails)) return; setBusy(true); busyChanged?.(true); setSaveError('');
    try {
      const normalized = {
        ...draft,
        scenarios: draft.scenarios.map(name => name.trim()).filter(Boolean),
        flutterArgs: draft.flutterArgs.filter(arg => arg.trim()),
        install: draft.install.map(command => ({ ...command, args: command.args.filter(arg => arg.trim()) })),
      };
      const { id: _id, configRevision: _revision, webhookSecretDigest: _digest, webhookStatus: _status, autoRun: _autoRun, ...settings } = normalized;
      const body = creating ? { ...settings, repository: repositoryDetails?.repository ?? draft.repository } : { ...normalized, webhookSecretDigest: undefined };
      await api(creating ? '/api/projects' : `/api/projects/${project.id}`, creating ? 'POST' : 'PUT', body);
      toast.success('项目配置已保存。'); saved();
    } catch (error) { setSaveError((error as Error).message); } finally { setBusy(false); busyChanged?.(false); }
  }}>
    <div className="p-4 grid gap-4 @xl:grid-cols-2">
    {saveError && <Alert asChild variant="destructive"><p role="alert" className="@xl:col-span-2">{saveError}</p></Alert>}
    <fieldset disabled={busy} className="contents">
    {creating ? <>
      <label className="grid gap-2 @xl:col-span-2"><span>GitLab 仓库 URL</span>
        <Input required autoFocus aria-label="GitLab 仓库 URL" placeholder="https://gitlab.example.com/team/my-app" value={draft.repository} onChange={event => {
          const repository = event.target.value, details = projectRepositoryDetails(repository);
          setDraft({ ...draft, repository, ...(!nameEdited ? { name: details?.name ?? '' } : {}) });
        }} />
      </label>
      {draft.repository && !repositoryDetails && <p role="alert" className="@xl:col-span-2">请输入完整的 GitLab 项目地址，例如 https://gitlab.example.com/team/my-app。</p>}
      {repositoryDetails && <div className="rounded-lg bg-muted/40 p-4 @xl:col-span-2 space-y-1"><p>项目名称：{draft.name || repositoryDetails.name}</p><p className="text-xs leading-[1.45] text-muted-foreground">默认使用 main 分支、仓库根目录和 lib/main.dart 入口，可在下方调整。</p></div>}
    </> : <>{field('name', '项目名称')}{field('repository', '仓库 HTTPS / SSH URL')}</>}
    <details open={creating ? undefined : true} className="@xl:col-span-2"><summary className="cursor-pointer">{creating ? '调整名称和项目配置（可选）' : '项目配置'}</summary>
    <div className="grid gap-4 pt-4 @xl:grid-cols-2">
    {creating && <Field label="项目名称" value={draft.name} change={name => { setNameEdited(Boolean(name)); setDraft({ ...draft, name: name || repositoryDetails?.name || '' }); }} />}
    {field('defaultBranch', '默认分支')}{field('projectPath', 'Flutter 项目目录')}{field('entry', 'Flutter 入口')}
    <Field label="只读仓库凭据引用" value={draft.repositoryCredentialRef ?? ''} change={value => setDraft({ ...draft, repositoryCredentialRef: value || null })} />
    <Field label="超时（毫秒）" type="number" value={String(draft.timeoutMs)} change={value => setDraft({ ...draft, timeoutMs: Number(value) })} />
    <label className="grid gap-1 text-sm"><span>场景名称（每行一个）</span><Textarea aria-label="场景名称" value={draft.scenarios.join('\n')} onChange={event => setDraft({ ...draft, scenarios: event.target.value.split('\n') })} /><span className="text-xs leading-[1.45] text-muted-foreground">可选。默认直接运行，不应用场景或加载 Mock 规则；命名场景用于额外的测试准备。</span></label>
    <label className="grid gap-1 text-sm"><span>Flutter 参数（每行一个）</span><Textarea aria-label="Flutter 参数" placeholder={'--flavor\ndev\n--dart-define=EXIO_ENV=dev'} spellCheck={false} value={draft.flutterArgs.join('\n')} onChange={event => setDraft({ ...draft, flutterArgs: event.target.value.split('\n') })} /></label>
    <label className="grid gap-1 text-sm"><span>需要的能力（逗号分隔）</span><Input aria-label="需要的能力" value={draft.requiredCapabilities.join(',')} onChange={event => setDraft({ ...draft, requiredCapabilities: event.target.value.split(',').map(item => item.trim()).filter(Boolean) })} /></label>
    <label className="grid gap-1 text-sm @xl:col-span-2"><span>套件分组</span><NativeSelect aria-label="套件分组" value={draft.suiteMode} onChange={event => setDraft({ ...draft, suiteMode: event.target.value as Project['suiteMode'] })}><option value="directories">按测试目录自动分组</option><option value="patterns">手动配置套件</option></NativeSelect><span className="text-xs leading-[1.45] text-muted-foreground">按目录分组时，测试目录下每个一级子目录自动成为一个套件，目录根部文件归入 default；显式套件仍可优先覆盖指定文件。</span></label>
    <div className="space-y-3 @xl:col-span-2"><h3>{draft.suiteMode === 'directories' ? '显式套件（可选）' : '测试套件'}</h3>
      {draft.suiteMode === 'directories' && <p className="text-xs leading-[1.45] text-muted-foreground">显式套件会先认领匹配的文件；如果保留覆盖整个测试目录的 glob，就不会再产生目录套件。</p>}
      {Object.entries(draft.suites).map(([id, pattern], index) => <div className="flex gap-2" key={index}>
        <Input aria-label={`Suite ID ${index + 1}`} value={id} onChange={event => { const entries = Object.entries(draft.suites); entries[index] = [event.target.value, pattern]; setDraft({ ...draft, suites: Object.fromEntries(entries) }); }} />
        <Input aria-label={`Suite glob ${index + 1}`} value={pattern} onChange={event => setDraft({ ...draft, suites: { ...draft.suites, [id]: event.target.value } })} />
        <Button type="button" variant="ghost" onClick={() => setDraft({ ...draft, suites: Object.fromEntries(Object.entries(draft.suites).filter(([key]) => key !== id)) })}>移除</Button>
      </div>)}
      <Button type="button" variant="secondary" onClick={() => setDraft({ ...draft, suites: { ...draft.suites, [`suite${Object.keys(draft.suites).length + 1}`]: '.fliwright/tests/**/*.test.ts' } })}>添加套件</Button>
    </div>
    <details className="space-y-3 @xl:col-span-2"><summary>高级配置：安装命令（仅管理员）</summary><p className="text-xs leading-[1.45] text-muted-foreground">这些命令在 Worker 导入仓库前执行。参数每行一个；不经过 shell。</p>
      {draft.install.map((command, index) => <div className="grid gap-2 py-3" key={index}>
        <Field label={`程序 ${index + 1}`} value={command.program} change={value => setDraft({ ...draft, install: draft.install.map((item, i) => i === index ? { ...item, program: value } : item) })} />
        <Textarea aria-label={`参数 ${index + 1}`} value={command.args.join('\n')} onChange={event => setDraft({ ...draft, install: draft.install.map((item, i) => i === index ? { ...item, args: event.target.value.split('\n') } : item) })} />
        <Button type="button" variant="ghost" onClick={() => setDraft({ ...draft, install: draft.install.filter((_, i) => i !== index) })}>移除命令</Button>
      </div>)}
      <Button type="button" variant="secondary" onClick={() => setDraft({ ...draft, install: [...draft.install, { program: 'pnpm', args: ['install', '--frozen-lockfile', '--ignore-scripts'] }] })}>添加命令</Button>
    </details>
    </div></details>
    </fieldset></div>
    <DialogFooter className="sticky bottom-0 z-10 flex items-center justify-end gap-2 border-t border-border bg-card px-4 py-3"><Button variant="ghost" disabled={busy} onClick={cancel}>取消</Button><Button disabled={busy || (creating && !repositoryDetails)} type="submit">{busy ? '保存中…' : creating ? '创建项目' : '保存项目配置'}</Button></DialogFooter>
  </form>;
}
function AutoRunSettings({ project, plans, changed, busyChanged }: { project: Project; plans: ReturnType<typeof useResource<PlanListEntry[]>>; changed: () => void; busyChanged: (busy: boolean) => void }) {
  const [policy, setPolicy] = useState(project.autoRun);
  const selected = plans.data?.find(plan => plan.id === policy.planId);
  const mismatch = Boolean(selected?.branch && selected.branch !== policy.branch.trim());
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const action = async (work: () => Promise<void>, success: string) => {
    if (busy) return;
    setBusy(true); busyChanged(true); setError('');
    try { await work(); changed(); toast.success(success); }
    catch (error) { setError((error as Error).message); }
    finally { setBusy(false); busyChanged(false); }
  };
  return <section className="space-y-4">
    {error && <Alert asChild variant="destructive"><p role="alert">{error}</p></Alert>}
    <fieldset disabled={busy} className="space-y-4">
      <label className="flex items-center gap-2"><Checkbox checked={policy.enabled} onCheckedChange={value => setPolicy({ ...policy, enabled: value === true })} />启用自动运行</label>
      <p className="text-xs text-muted-foreground">仅在 MR 合并到目标分支后执行所选计划。普通 Push 不触发测试。</p>
      <Field label="目标分支" value={policy.branch} change={branch => setPolicy({ ...policy, branch })} />
      <label className="grid gap-1 text-sm"><span>测试计划</span>
        <NativeSelect aria-label="测试计划" value={policy.planId ?? ''} disabled={!plans.data?.length}
          onChange={event => setPolicy({ ...policy, planId: event.target.value || undefined })}>
          <option value="">{plans.data ? '选择测试计划' : '正在加载计划…'}</option>
          {plans.data?.map(plan => <option key={plan.id} value={plan.id} disabled={Boolean(plan.branch && plan.branch !== policy.branch.trim())}>
            {plan.name}{plan.branch ? ` · ${plan.branch}` : ''}
          </option>)}
        </NativeSelect>
      </label>
      {plans.error && <p role="alert" className="text-sm text-destructive">{plans.error}</p>}
      {plans.data?.length === 0 && <p className="text-xs text-muted-foreground">请先在本项目中创建测试计划。</p>}
      {mismatch && <p role="alert" className="text-xs text-destructive">所选计划绑定了 {selected?.branch} 分支，请修改目标分支或更换计划。</p>}
      <Button disabled={!policy.branch.trim() || (policy.enabled && (!selected || mismatch))} onClick={() => void action(async () => { const { revision: _revision, ...body } = policy; await api(`/api/projects/${project.id}/auto-run`, 'PUT', body); }, '自动运行策略已保存。')}>保存策略</Button>
      <div className="space-y-3 border-t pt-4"><h3>Webhook 连接</h3><p className="text-xs leading-[1.45] text-muted-foreground">{project.webhookStatus === 'active' ? 'Webhook 已启用' : 'Webhook 未启用，生成 Secret Token 后即可接收合并事件。'}</p>
        <label className="grid gap-2"><span>Webhook URL</span><Input readOnly value={`${window.location.origin}/api/webhooks/gitlab/${project.id}`} aria-label="Webhook URL" /></label>
        <p className="text-xs leading-[1.45] text-muted-foreground">在 GitLab 的 Webhooks 中勾选 Merge request events，取消勾选 Push events。Secret Token 仅显示一次。</p>
        <div className="flex flex-wrap gap-2"><Button variant="secondary" onClick={() => void action(async () => { const result = await api<{ token: string }>(`/api/projects/${project.id}/webhook-secret`, 'POST', {}); setSecret(result.token); }, 'Secret Token 已生成，请立即复制。')}>生成 / 轮换 Secret Token</Button><Button variant="ghost" onClick={() => void action(async () => { await api(`/api/projects/${project.id}/webhook-secret`, 'DELETE'); setSecret(''); }, 'Webhook 已停用。')}>停用 Webhook</Button></div>
        {secret && <label className="grid gap-2 rounded-md bg-muted p-3"><span>请立即复制 Secret Token，关闭面板后无法再次查看。</span><Input readOnly aria-label="一次性 Webhook Secret Token" value={secret} /><Button variant="ghost" onClick={() => setSecret('')}>隐藏 Token</Button></label>}
      </div>
    </fieldset>
  </section>;
}

const dateTime = (value: number) => new Date(value).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
function EmptyState({ title, children, action, loading = false }: { title: string; children?: ReactNode; action?: ReactNode; loading?: boolean }) {
  return <Empty>
    <EmptyHeader>
      <EmptyMedia aria-hidden="true">{loading ? <LoaderCircle className="text-primary motion-safe:animate-spin" /> : <FolderGit2 />}</EmptyMedia>
      <EmptyTitle>{title}</EmptyTitle>
      {children && <EmptyDescription>{children}</EmptyDescription>}
    </EmptyHeader>
    {action && <EmptyContent>{action}</EmptyContent>}
  </Empty>;
}
function ProjectRow({ project }: { project: Project }) {
  const repository = repoPath(project.repository);
  return <TableRow className="project-row relative">
    <TableCell>
      <Link
        {...projectViewDestination(project.id, 'tests')}
        aria-label={`${project.name}，${repository}`}
        className="project-link flex items-center gap-2 font-medium text-primary wrap-anywhere after:absolute after:inset-0"
      >
        <FolderGit2 aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />{project.name}
      </Link>
    </TableCell>
    <TableCell className="text-muted-foreground"><code>{repository}</code></TableCell>
    <TableCell className="text-muted-foreground">
      <span className="flex items-center gap-2 wrap-anywhere"><GitBranch aria-hidden="true" className="size-3.5 shrink-0" />{project.defaultBranch}</span>
    </TableCell>
    <TableCell className="whitespace-nowrap text-muted-foreground">{project.suiteMode === 'directories' ? '按目录分组' : `${Object.keys(project.suites).length} 个套件`}</TableCell>
    <TableCell className="text-right">
      <Button asChild variant="ghost" size="sm" className="relative text-muted-foreground">
        <Link {...projectViewDestination(project.id, 'settings')} aria-label={`${project.name} 的项目设置`}><Settings2 aria-hidden="true" />设置</Link>
      </Button>
    </TableCell>
  </TableRow>;
}

function ProjectDirectoryView({ directory, missing, create }: { directory: ProjectDirectory; missing: boolean; create?: () => void }) {
  const { data: projects, error } = directory;
  const { q, archived } = useSearch({ strict: false });
  const active: Project[] = [];
  const archivedProjects: Project[] = [];
  for (const project of projects ?? []) {
    if (q && !matchesProject(project, q)) continue;
    if (project.archivedAt === undefined) active.push(project);
    else archivedProjects.push(project);
  }
  function emptyState() {
    if (!projects) return null;
    if (missing) return <EmptyState title="项目不存在" action={<Link to="/projects" search={{}}>所有项目</Link>} />;
    if (q?.trim()) return <EmptyState title="没有匹配的项目" action={
      <Button asChild variant="secondary"><Link to="/projects" search={{ archived }}>清除搜索</Link></Button>
    } />;
    if (archived) return <EmptyState title="暂无归档项目" />;
    if (projects.length) return <EmptyState title="暂无活跃项目" />;
    return <EmptyState title="暂无项目">{!create && '请联系管理员创建项目。'}</EmptyState>;
  }

  return <section className="inventory-workspace project-directory" aria-labelledby="project-directory-heading">
    <header className="workspace-strip inventory-toolbar" data-ui="project-page-heading">
      <h1 id="project-directory-heading">项目目录</h1>
      {!missing && <nav aria-label="项目状态" className="project-sections tabular-nums">
        <Link to="/projects" search={{ q }} activeOptions={{ exact: true }} data-selected={!archived}>
          活跃 {projects && <span>{active.length}</span>}
        </Link>
        <Link to="/projects" search={{ q, archived: true }} activeOptions={{ exact: true }} data-selected={!!archived}>
          已归档 {projects && <span>{archivedProjects.length}</span>}
        </Link>
      </nav>}
      {create && <Button className="ml-auto" aria-label="创建项目" onClick={create}><Plus aria-hidden="true" />创建项目</Button>}
    </header>
    <div className="project-list min-h-0 flex-1" key={archived ? 'archived' : 'active'}>
      <ListTable
        labelledBy="project-directory-heading"
        className="project-listing workspace-table asset-list-table table-fixed"
        loading={!projects && !error}
        loadingLabel="正在加载项目…"
        columns={[
          { header: '项目名称', className: 'w-1/4' },
          { header: '仓库' },
          { header: '默认分支', className: 'w-1/5' },
          { header: '测试套件', className: 'w-28' },
          { header: <span className="sr-only">操作</span>, className: 'w-20', skeletonWidth: 'w-10' },
        ]}
        items={missing ? [] : archived ? archivedProjects : active}
        renderRow={project => <ProjectRow key={project.id} project={project} />}
        empty={emptyState()}
      />
    </div>
  </section>;
}

export function Projects({ directory, role, view, createRequested = false, creationHandled }: { directory: ProjectDirectory; role?: string; view?: ProjectView; createRequested?: boolean; creationHandled?: () => void }) {
  const { projectId } = useParams({ strict: false });
  const { data: projects, error, reload, update } = directory;
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!createRequested || !role) return;
    if (role === 'admin') setCreating(true);
    creationHandled?.();
  }, [createRequested, role, creationHandled]);
  const refreshProjects = async () => { try { update(await api<Project[]>('/api/projects')); } catch (error) { toast.error((error as Error).message); } };
  const selected = projects?.find(item => item.id === projectId);
  return <div className="flex min-h-0 w-full min-w-0 flex-1 flex-col">
    {error && <WorkspaceAlertPortal>
      <Alert variant="destructive" className="pointer-events-auto bg-card shadow-md">{error}<Button variant="ghost" onClick={reload}>重试</Button></Alert>
    </WorkspaceAlertPortal>}
    {selected ? <ProjectDetail key={selected.id} project={selected} role={role ?? 'member'} tab={view ?? 'tests'} changed={() => void refreshProjects()} /> :
      <ProjectDirectoryView directory={directory} missing={Boolean(projectId)} create={role === 'admin' ? () => setCreating(true) : undefined} />}
    {creating && <Dialog title="创建项目" wide busy={saving} onClose={() => setCreating(false)}><ProjectEditor project={emptyProject()} creating saved={() => { reload(); setCreating(false); }} cancel={() => setCreating(false)} busyChanged={setSaving} /></Dialog>}
  </div>;
}

type RunSelection = { suite: string; caseId?: string; title: string };
type CatalogCase = TestCatalog['suites'][number]['cases'][number];
type CaseDetail = { catalog: TestCatalog; suite: string; item: CatalogCase };
type ProjectDialog = 'scan' | 'delete' | 'scenario' | null;
const caseDateTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });

function CaseTime({ value }: { value: number }) {
  return <time dateTime={new Date(value).toISOString()}>{caseDateTime.format(value)}</time>;
}

function CaseDetailsPanel({ detail, project, recent, runsLoaded, runsError, retry, canRun, close, run }: {
  detail: CaseDetail;
  project: Project;
  recent?: CaseRuns['items'][number];
  runsLoaded: boolean;
  runsError: string;
  retry: () => void;
  canRun: boolean;
  close: () => void;
  run: () => void;
}) {
  const { catalog, item, suite } = detail;
  useCloudPageDetails({
    pageType: 'test_case_detail', projectId: project.id, catalogId: catalog.catalogId, commit: catalog.commit,
    caseId: item.caseId, suite, title: caseTitle(item).slice(0, 200), requestId: recent?.id, runStatus: recent?.status,
    contextStatus: recent ? 'ready' : runsError ? 'unavailable' : runsLoaded ? 'no_run' : 'loading',
    message: recent ? 'This is the latest direct run shown for the selected case and scanned version.'
      : runsError ? 'The run history could not be loaded.'
      : runsLoaded ? 'This case has no direct run for the selected scanned version.' : 'The run history is loading.',
    nextTool: recent ? { name: 'cloud_get_failure_evidence', arguments: { projectId: project.id, requestId: recent.id } } : undefined,
  });
  const links = gitLabCaseLinks(project.repository, catalog.commit, project.projectPath, item.file);
  return <>
      <WorkspacePanelHeader title={caseTitle(item)} description={`${project.name} · ${repoPath(project.repository)}`} onClose={close} closeLabel="关闭用例详情" />
      <div role="region" aria-label="用例信息" tabIndex={0} className="min-h-0 flex-1 overflow-y-auto overscroll-contain focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-ring">
        <dl className="case-facts">
          <dt>套件</dt><dd>{suite}</dd>
          <dt>测试文件</dt><dd>{links ? <a className="text-primary underline-offset-2 hover:underline" href={links.file} target="_blank" rel="noopener noreferrer" title="在 GitLab 中查看测试文件">
            <code>{item.file}</code> <ArrowUpRight aria-hidden="true" className="inline size-3.5 align-text-bottom" />
          </a> : <code>{item.file}</code>}</dd>
          {catalog.branch && <><dt>扫描分支</dt><dd><code>{catalog.branch}</code></dd></>}
          <dt>扫描时间</dt><dd><CaseTime value={catalog.createdAt} /></dd>
          <dt>扫描提交</dt><dd>{links ? <a className="text-primary underline-offset-2 hover:underline" href={links.commit} target="_blank" rel="noopener noreferrer" title="在 GitLab 中查看提交">
            <code>{catalog.commit}</code> <ArrowUpRight aria-hidden="true" className="inline size-3.5 align-text-bottom" />
          </a> : <code>{catalog.commit}</code>}</dd>
        </dl>
        {item.description && <section className="mx-4 mb-4 space-y-2" aria-label="用例描述">
          <h3 className="font-medium">用例描述</h3>
          <p className="whitespace-pre-wrap wrap-anywhere text-sm">{item.description}</p>
        </section>}
        <section aria-label="最近一次单独运行" className="mx-4 mb-4 space-y-2 rounded-md bg-muted/50 p-3">
          <h3 className="font-medium">最近一次单独运行</h3>
          {recent ? <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <StatusBadge value={recent.status} />
            <span className="text-muted-foreground">提交于 <CaseTime value={recent.createdAt} /></span>
            {recent.scenario && <span className="wrap-anywhere text-muted-foreground">场景 <span className="text-foreground">{recent.scenario}</span></span>}
          </div> : runsError ? <div className="flex flex-wrap items-center gap-2">
            <p role="alert" className="text-muted-foreground">运行记录加载失败</p><Button variant="ghost" size="sm" onClick={retry}>重试</Button>
          </div> : <p role="status" className="text-muted-foreground">{runsLoaded ? '该版本暂无单独运行记录' : '正在读取运行记录…'}</p>}
        </section>
      </div>
      <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t bg-card px-4 py-3 max-sm:pb-[max(.75rem,env(safe-area-inset-bottom))] [&_button]:max-sm:min-h-9 [&_a]:max-sm:min-h-9">
        {recent && <Button variant="outline" asChild><Link to="/requests/$id" params={{ id: recent.id }}>查看运行详情</Link></Button>}
        <Button disabled={!canRun} onClick={run}><Play />运行用例</Button>
      </footer>
  </>;
}

function ProjectDetail({ project, role, tab, changed }: { project: Project; role: string; tab: ProjectView; changed: () => void }) {
  const search = useSearch({strict:false});
  const navigate = useNavigate();
  const catalogId = search.v, filter = search.q ?? '';
  const setTab = (view: ProjectView) => void navigate(projectViewDestination(project.id, view, { v: catalogId }));
  const setCatalogId = (v:string) => void navigate({to:'.',search: { ...search,v},replace:true,resetScroll:false});
  const setFilter = (q:string) => void navigate({to:'.',search: { ...search,q:q || undefined},replace:true,resetScroll:false});
  const [caseDetail, setCaseDetail] = useState<CaseDetail>();
  const caseTrigger = useRef<HTMLButtonElement | null>(null);
  const caseList = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (caseDetail || !caseTrigger.current) return;
    const target = caseTrigger.current.isConnected ? caseTrigger.current : caseList.current;
    caseTrigger.current = null;
    target?.focus({ preventScroll: true });
  }, [caseDetail]);
  const [runCatalog, setRunCatalog] = useState<TestCatalog>();
  const [dialog, setDialog] = useState<ProjectDialog>(null);
  const [selection, setSelection] = useState<RunSelection | null>(null);
  const [scenarioCatalog, setScenarioCatalog] = useState<TestCatalog>();
  const { data: status, error: statusError, reload: reloadStatus } = useResource<ProjectStatus>(`/api/projects/${project.id}/status`, 5000);
  const refreshActivity = useRefreshScanActivity();
  const { data: scans, error: scansError, reload: reloadScans } = useResource<CatalogScanRecord[]>(`/api/projects/${project.id}/scans`, 5000);
  const { data: catalogs, error: catalogsError, reload: reloadCatalogs } = useResource<TestCatalog[]>(`/api/projects/${project.id}/catalogs`, 5000);
  const readyCatalogs = [...(catalogs?.filter(item => item.configRevision === project.configRevision && item.status === 'ready') ?? [])].sort((a, b) => b.createdAt - a.createdAt);
  const current = readyCatalogs.find(item => item.catalogId === catalogId) ?? readyCatalogs[0];
  const { data: caseRuns, error: caseRunError, reload: reloadCaseRuns } = useResource<CaseRuns>(
    `/api/projects/${project.id}/catalogs/${current?.catalogId}/case-runs`, 5000, Boolean(tab === 'tests' && current),
  );
  const detailCatalogId = caseDetail?.catalog.catalogId;
  const detailUsesDifferentCatalog = Boolean(detailCatalogId && detailCatalogId !== current?.catalogId);
  const { data: otherCaseRuns, error: otherCaseRunError, reload: reloadOtherCaseRuns } = useResource<CaseRuns>(
    `/api/projects/${project.id}/catalogs/${detailCatalogId}/case-runs`, 5000, detailUsesDifferentCatalog,
  );
  const detailRuns = detailUsesDifferentCatalog ? otherCaseRuns : caseRuns;
  const recentCases = new Map((caseRuns?.items ?? []).map(run => [JSON.stringify([run.suite, run.caseId]), run]));
  const detailRunsLoaded = Boolean(detailCatalogId && detailRuns?.catalogId === detailCatalogId);
  const detailRun = caseDetail && detailRunsLoaded ? detailRuns?.items.find(run => run.suite === caseDetail.suite && run.caseId === caseDetail.item.caseId) : undefined;
  const isScanning = scans?.some(scan => scan.status === 'queued' || scan.status === 'running') ?? false;
  const query = filter.trim().toLowerCase();
  const visibleSuites = current?.suites.map(suite => ({
    ...suite, cases: suite.cases.filter(item => matchesCase(item, suite.id, query)),
  })).filter(suite => suite.cases.length > 0) ?? [];
  const archived = project.archivedAt !== undefined;
  const canScan = !archived && (role === 'admin' || role === 'operator');
  const canRun = Boolean(!archived && status?.ready && current);
  const openScenarioBuilder = () => { setScenarioCatalog(current); setDialog('scenario'); };
  const refresh = () => { reloadStatus(); reloadScans(); reloadCatalogs(); };
  const runReason = !status?.ready ? '项目尚未就绪，请检查项目设置' : undefined;
  const statusAlert = statusError && <Alert asChild variant="destructive"><p role="alert">项目状态加载失败：{statusError}<Button variant="ghost" onClick={reloadStatus}>重试</Button></p></Alert>;
  const casePanel = caseDetail && <CaseDetailsPanel detail={caseDetail} project={project} recent={detailRun} runsLoaded={detailRunsLoaded}
    runsError={detailUsesDifferentCatalog ? otherCaseRunError : caseRunError} retry={detailUsesDifferentCatalog ? reloadOtherCaseRuns : reloadCaseRuns}
    canRun={Boolean(!archived && status?.ready)} close={() => setCaseDetail(undefined)} run={() => {
      setRunCatalog(caseDetail.catalog);
      setSelection({ suite: caseDetail.suite, caseId: caseDetail.item.caseId, title: caseTitle(caseDetail.item) });
      setCaseDetail(undefined);
    }} />;
  return <section aria-label={`${project.name} 项目详情`} data-project-id={project.id} data-ui="project-detail" className="project-workspace" onKeyDown={event => {
    if (event.key !== 'Escape' || event.defaultPrevented || !caseDetail || selection || dialog) return;
    event.preventDefault();
    setCaseDetail(undefined);
  }}>
    {tab !== 'regression' && tab !== 'scans' && <ProjectSectionHeader project={project} view={tab} version={catalogId}>
      {tab === 'tests' && current && <div className="ml-auto flex min-w-0 items-center gap-2">
        <label className="catalog-version min-w-0"><GitCommitHorizontal /><NativeSelect aria-label="已扫描版本" value={current.catalogId} onChange={event => setCatalogId(event.target.value)}>{readyCatalogs.map(catalog => <option key={catalog.catalogId} value={catalog.catalogId}>{catalogVersionLabel(catalog)}</option>)}</NativeSelect></label>
        {canScan && <Button variant="secondary" className="max-[720px]:h-9" onClick={() => setDialog('scan')}><ScanLine />更新测试用例</Button>}
      </div>}
    </ProjectSectionHeader>}
    {tab === 'tests' ? <WorkspaceSplit secondary={casePanel} secondaryLabel="用例详情"
      secondaryPanelProps={{ defaultSize: 33 }} primaryClassName="flex flex-col p-0 max-sm:p-0">
      <div className="case-workbody" data-scroll-restoration-id={`project-${project.id}-${tab}`}>
        {statusAlert}
          {catalogsError ? <Alert asChild variant="destructive"><p role="alert" className="m-3">{catalogsError}<Button variant="ghost" onClick={reloadCatalogs}>重试</Button></p></Alert> : !catalogs ? <CaseDeckSkeleton /> : !current ? <EmptyState
            loading={isScanning}
            title={isScanning ? '正在发现测试用例' : '暂无测试目录'}
            action={canScan && <Button variant="outline" onClick={() => isScanning ? setTab('scans') : setDialog('scan')}>{isScanning ? '查看扫描进度' : '扫描仓库'}</Button>}
          /> : <>
            {caseRunError && <Alert role="alert">用例运行状态加载失败。<Button variant="ghost" onClick={reloadCaseRuns}>重试</Button></Alert>}
            {status && !status.ready && <WorkspaceAlertPortal>
              <WorkspaceWarning name="project-readiness-alert" action={
                <Link {...projectViewDestination(project.id, 'settings', { v: catalogId })}>检查项目设置</Link>
              }>项目尚未就绪</WorkspaceWarning>
            </WorkspaceAlertPortal>}
            {!visibleSuites.length && <EmptyState title={filter ? '没有匹配的测试用例' : '这个版本还没有测试用例'} action={filter && <Button variant="ghost" onClick={() => setFilter('')}>清除搜索</Button>} />}
            {visibleSuites.length > 0 && <div ref={caseList} className="case-deck" aria-label="测试用例套件" tabIndex={0}
              data-scroll-restoration-id={`suites-${project.id}-${current.catalogId}`}>
              {visibleSuites.map(suite => <CaseLane key={suite.id} title={suite.id} count={suite.cases.length}
                scrollId={`cases-${current.catalogId}-${suite.id}`}
                action={<Button size="sm" variant="ghost" disabled={!canRun} title={runReason} aria-label={`运行套件 ${suite.id}`}
                  onClick={() => {
                    setRunCatalog(current);
                    setSelection({ suite: suite.id, title: suite.id });
                  }}><Play />运行套件</Button>}>
                {suite.cases.map(item => {
                  const loaded = caseRuns?.catalogId === current.catalogId;
                  const recent = loaded && recentCases.get(JSON.stringify([suite.id, item.caseId]));
                  const selected = caseDetail?.catalog.catalogId === current.catalogId && caseDetail.suite === suite.id && caseDetail.item.caseId === item.caseId;
                  return <button type="button" className="case-ticket" key={item.caseId} aria-current={selected ? 'true' : undefined} onClick={event => {
                    caseTrigger.current = event.currentTarget;
                    setCaseDetail({ catalog: current, suite: suite.id, item });
                  }}>
                    <CaseTicketContent item={item} status={recent ? <StatusBadge value={recent.status} /> : loaded ? '未运行' : caseRunError ? '状态未知' : '读取状态中…'} />
                  </button>;
                })}
              </CaseLane>)}
            </div>}
          </>}
      </div>
    </WorkspaceSplit> : tab === 'settings' ? <ProjectSettings project={project} editable={role === 'admin'} status={status}
      statusAlert={statusAlert} reloadStatus={reloadStatus}
      changed={changed} saved={() => { changed(); refresh(); }} onDelete={() => setDialog('delete')} />
    : tab === 'regression' ? <TestPlans projectId={project.id} regression={{ project, version: catalogId }} />
    : tab === 'scans' ? <ScanHistory scans={scans} error={scansError} canCancel={canScan} project={project} version={catalogId}
      changed={() => { refresh(); void refreshActivity(); }} retry={reloadScans} createScan={canScan ? () => setDialog('scan') : undefined} />
    : <div className="project-workbody" data-scroll-restoration-id={`project-${project.id}-${tab}`}>
      {statusAlert}
      <ListCard
        heading={<h2 className="text-sm">运行场景 {current && <span className="lane-count">{current.scenarios.length}</span>}</h2>}
        controls={<>
          {current && <NativeSelect aria-label="场景扫描版本" value={current.catalogId} onChange={event => setCatalogId(event.target.value)}>
            {readyCatalogs.map(catalog => <option key={catalog.catalogId} value={catalog.catalogId}>{catalogVersionLabel(catalog)}</option>)}
          </NativeSelect>}
          <Button onClick={openScenarioBuilder}><Plus />新建运行场景</Button>
        </>}
      >
        {catalogsError && <Alert asChild variant="destructive"><p role="alert" className="m-3">{catalogsError}<Button variant="ghost" onClick={reloadCatalogs}>重试</Button></p></Alert>}
        <ListTable
          label="运行场景列表"
          loading={!catalogs && !catalogsError}
          loadingLabel="正在加载扫描版本…"
          columns={[{ header: '场景名称' }]}
          items={current?.scenarios ?? []}
          renderRow={scenario => <TableRow key={scenario.name}><TableCell className="font-medium wrap-anywhere">{scenario.name}</TableCell></TableRow>}
          empty={(current || !catalogsError) && <EmptyState title={current ? '该版本暂无场景' : '暂无扫描版本'} />}
        />
      </ListCard>
    </div>}
    {dialog === 'scan' && <ScanDialog project={project} scans={scans} close={() => setDialog(null)} submitted={() => { refresh(); setDialog(null); setTab('scans'); void refreshActivity(); toast.success('仓库扫描已排队。'); }} />}
    {dialog === 'delete' && <DeleteProjectDialog project={project} close={() => setDialog(null)} deleted={() => { setDialog(null); changed(); toast.success('项目已删除。'); }} />}
    {dialog === 'scenario' && <ScenarioBuilder catalog={scenarioCatalog} close={() => setDialog(null)} />}
    {selection && runCatalog && <RunDialog key={`${runCatalog.catalogId}:${selection.caseId ?? selection.suite}`} project={project} catalog={runCatalog} selection={selection} ready={Boolean(status?.ready)} close={() => setSelection(null)} submitted={id => { setSelection(null); toast.success(`任务已提交：${id}`); void navigate(runHistoryDestination(project.id)); }} />}
  </section>;
}

function ReleaseSettings({ projectId }: { projectId: string }) {
  const path = `/api/projects/${projectId}/release-pages`;
  const { data, error } = useResource<{ pages?: string; repository?: number; configured: boolean }>(path);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function check() {
    setBusy(true); setMessage('');
    try { await api(path + '/check', 'POST', {}); setMessage('项目绑定和访问权限检查通过'); }
    catch (err) { setMessage((err as Error).message); }
    finally { setBusy(false); }
  }
  return <Card asChild><section className="grid gap-3 p-4 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3>GitLab Pages</h3>
      {data?.pages && <Button variant="outline" disabled={busy || !data.configured} onClick={check}>{busy ? '检查中…' : '测试连接'}</Button>}
    </div>
    {data?.pages ? <>
      <p className="break-all">报告仓库 #{data.repository} · <a className="underline" href={data.pages} target="_blank" rel="noreferrer">{data.pages}</a></p>
      <p>{data.configured ? '所有验证项通过后，由管理员在测试轮次中确认并发布发版报告。' : '尚未配置发布凭据，请检查 Cloud 服务端的环境变量。'}</p>
    </> : data && <p>尚未绑定独立报告仓库。请在 Cloud 服务端的 releasePages 配置中添加此项目。</p>}
    <p className="text-muted-foreground break-all">Cloud 项目 ID　<code>{projectId}</code></p>
    {(message || error) && <p role="status">{message || error}</p>}
  </section></Card>;
}

const settingsSections = [
  { value: 'config', label: '仓库与运行配置' },
  { value: 'workers', label: '绑定 Worker' },
  { value: 'files', label: '安全文件', adminOnly: true },
  { value: 'pages', label: '发版报告', adminOnly: true },
  { value: 'auto', label: 'MR 合并自动运行' },
  { value: 'readiness', label: '项目就绪检查' },
  { value: 'delete', label: '归档与删除', adminOnly: true },
];
const settingsEditorTitles = { config: '编辑项目', workers: '选择 Worker', auto: '配置自动运行' } as const;
type SettingsEditor = keyof typeof settingsEditorTitles;

function ProjectSettings({ project, editable, status, statusAlert, reloadStatus, changed, saved, onDelete }: {
  project: Project;
  editable: boolean;
  status?: ProjectStatus;
  statusAlert: ReactNode;
  reloadStatus: () => void;
  changed: () => void;
  saved: () => void;
  onDelete: () => void;
}) {
  const workers = useProjectWorkers(project.id);
  const plans = useResource<PlanListEntry[]>(`/api/projects/${project.id}/test-plans`);
  const boundPlan = plans.data?.find(plan => plan.id === project.autoRun.planId);
  const archived = project.archivedAt !== undefined;
  const [changingArchive, setChangingArchive] = useState(false);
  async function changeArchive() {
    setChangingArchive(true);
    try {
      await api(`/api/projects/${encodeURIComponent(project.id)}/archive`, 'PUT', { archived: !archived });
      saved();
      toast.success(archived ? '项目已恢复' : '项目已归档');
    } catch (cause) { toast.error((cause as Error).message); }
    finally { setChangingArchive(false); }
  }
  const [editor, setEditor] = useState<SettingsEditor>();
  const [busy, setBusy] = useState(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const open = (next: SettingsEditor, button: HTMLButtonElement) => {
    trigger.current = button;
    setEditor(next);
  };
  const close = () => setEditor(undefined);
  useLayoutEffect(() => {
    if (!editor && trigger.current) {
      trigger.current.focus({ preventScroll: true });
      trigger.current = null;
    }
  }, [editor]);
  const title = editor && settingsEditorTitles[editor];
  const panel = editable && title && <div key={editor} className="flex min-h-0 flex-1 flex-col" onKeyDown={event => {
    if (event.key === 'Escape' && !event.defaultPrevented && !busy) {
      event.preventDefault();
      close();
    }
  }}>
    <WorkspacePanelHeader title={title} closeLabel="关闭编辑面板" busy={busy} onClose={close}
      description={editor === 'config' ? `${project.name} · 保存后将更新配置版本，请重新扫描测试目录。` : project.name} />
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      {editor === 'config' && <ProjectEditor project={project} creating={false} saved={() => { saved(); close(); }} cancel={close} busyChanged={setBusy} />}
      {editor === 'workers' && <ProjectWorkerEditor workers={workers.data ?? []} saveBindings={workers.save} close={close} busy={busy} busyChanged={setBusy} />}
      {editor === 'auto' && <div className="p-4"><AutoRunSettings project={project} plans={plans} changed={changed} busyChanged={setBusy} /></div>}
    </div>
    {editor === 'auto' && <div className="flex shrink-0 justify-end border-t bg-card px-4 py-3"><Button variant="outline" disabled={busy} onClick={close}>完成</Button></div>}
  </div>;
  return <WorkspaceSplit secondary={panel} secondaryLabel={title}>
    {statusAlert}
    <Tabs defaultValue="config" orientation="vertical" onValueChange={() => {
      trigger.current = null;
      close();
    }} className="grid min-w-0 grid-cols-[minmax(5.5rem,22%)_minmax(0,1fr)] items-start gap-2 @lg:grid-cols-[10rem_minmax(0,1fr)] @lg:gap-4">
      <TabsList aria-label="项目设置分区" className="sticky top-0 h-auto flex-col items-stretch gap-1 bg-transparent p-0">
        {settingsSections.filter(section => editable || !section.adminOnly).map(section => (
          <TabsTrigger key={section.value} value={section.value} disabled={busy}
            className="h-auto min-h-8 justify-start whitespace-normal px-2 py-1.5 text-left data-[state=active]:bg-muted">
            {section.label}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value="config" className="@container mt-0 min-w-0">
        <Card asChild><section className="overflow-hidden p-4"><div className="mb-4 flex flex-wrap items-center justify-between gap-2"><h3>仓库与运行配置</h3>{editable && <Button variant="outline" size="sm" disabled={busy} onClick={event => open('config', event.currentTarget)}>编辑配置</Button>}</div><dl className="grid gap-x-3 gap-y-1 @xs:gap-y-3 @xs:grid-cols-[88px_minmax(0,1fr)] [&_dt]:text-muted-foreground [&_dd]:m-0 [&_dd]:break-words"><dt>仓库</dt><dd><code>{repoPath(project.repository)}</code></dd><dt>默认分支</dt><dd>{project.defaultBranch}</dd><dt>配置版本</dt><dd>{project.configRevision}</dd><dt>Flutter 目录</dt><dd><code>{project.projectPath}</code></dd><dt>入口文件</dt><dd><code>{project.entry}</code></dd><dt>测试套件</dt><dd>{project.suiteMode === 'directories' ? `按测试目录自动分组${Object.keys(project.suites).length ? `（显式：${Object.keys(project.suites).join('、')}）` : ''}` : Object.keys(project.suites).join('、') || '未配置'}</dd><dt>运行超时</dt><dd>{project.timeoutMs / 60000} 分钟</dd></dl></section></Card>
      </TabsContent>
      <TabsContent value="workers" className="@container mt-0 min-w-0">
        <ProjectWorkers workers={workers} busy={busy} onEdit={editable ? trigger => open('workers', trigger) : undefined} />
      </TabsContent>
      {editable && <TabsContent value="pages" className="mt-0 min-w-0"><ReleaseSettings key={project.id} projectId={project.id} /></TabsContent>}
      {editable && <TabsContent value="files" className="@container mt-0 min-w-0">
        <ProjectSecureFiles projectId={project.id} />
      </TabsContent>}
      <TabsContent value="auto" className="@container mt-0 min-w-0">
        <Card asChild><section className="overflow-hidden p-4"><div className="mb-4 flex flex-wrap items-center justify-between gap-2"><h3>MR 合并自动运行</h3>{editable && <Button variant="outline" size="sm" disabled={busy} onClick={event => open('auto', event.currentTarget)}>配置自动运行</Button>}</div><dl className="grid gap-x-3 gap-y-1 @xs:gap-y-3 @xs:grid-cols-[88px_minmax(0,1fr)] [&_dt]:text-muted-foreground [&_dd]:m-0 [&_dd]:break-words"><dt>当前策略</dt><dd>{project.autoRun.enabled ? '已启用' : '未启用'}</dd><dt>目标分支</dt><dd>{project.autoRun.branch}</dd><dt>测试计划</dt><dd>{boundPlan?.name ?? project.autoRun.planId ?? '未选择'}</dd><dt>Webhook</dt><dd>{project.webhookStatus === 'active' ? '已启用' : '未启用'}</dd></dl></section></Card>
      </TabsContent>
      <TabsContent value="readiness" className="@container mt-0 min-w-0">
        <Card asChild><section className="overflow-hidden p-4"><div className="mb-4 flex flex-wrap items-center justify-between gap-2"><h3>项目就绪检查</h3><Badge variant="secondary">{status ? status.ready ? '已就绪' : '待处理' : '加载中'}</Badge></div>{status?.blockers.length ? <ul className="list-disc pl-4 space-y-2 text-muted-foreground">{status.blockers.map(blocker => <li key={blocker}>{blocker}</li>)}</ul> : null}{editable && status && !status.ready && <Button className="mt-3" variant="outline" onClick={async () => { try { await api(`/api/projects/${project.id}/ready`, 'POST', {}); reloadStatus(); toast.success('项目已确认就绪。'); } catch (error) { toast.error((error as Error).message); } }}>重新检查并确认就绪</Button>}</section></Card>
      </TabsContent>
      {editable && <TabsContent value="delete" className="@container mt-0 min-w-0">
        <Card asChild><section className="grid gap-3 p-4">
          <h3>归档与删除</h3>
          <p className="text-xs text-muted-foreground">{archived ? '项目已归档。恢复后可重新提交扫描和运行。' : '归档后暂停新扫描、轮次和执行。已接受的工作继续完成，历史记录保留。'}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" disabled={changingArchive || busy} onClick={() => void changeArchive()}>{archived ? '恢复项目' : '归档项目'}</Button>
            <Button variant="outline" className="text-destructive" disabled={busy} onClick={onDelete}><Trash2 className="size-3.5" />删除项目</Button>
          </div>
        </section></Card>
      </TabsContent>}
    </Tabs>
  </WorkspaceSplit>;
}

function ScanDialog({ project, scans, close, submitted }: { project: Project; scans?: CatalogScan[]; close: () => void; submitted: () => void }) {
  const [mode, setMode] = useState<'branch' | 'commit'>('branch');
  const [branch, setBranch] = useState(project.defaultBranch);
  const [commit, setCommit] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const branches = new Set([project.defaultBranch, ...(scans?.flatMap(scan => scan.branch ? [scan.branch] : []) ?? [])]);
  const valid = mode === 'branch' ? Boolean(branch.trim()) : /^[0-9a-f]{40}$/.test(commit) && /[1-9a-f]/.test(commit);
  return <Dialog title="扫描仓库" description="发现测试套件、用例与场景。扫描不会执行测试。" busy={busy} onClose={close}>
    <form onSubmit={async event => {
      event.preventDefault(); if (busy || !valid) return;
      setBusy(true); setError('');
      try { await api(`/api/projects/${project.id}/scans`, 'POST', mode === 'commit' ? { commit } : { branch: branch.trim() }); submitted(); }
      catch (error) { setError((error as Error).message); } finally { setBusy(false); }
    }}>
      <div className="p-4 space-y-4">
        {error && <Alert asChild variant="destructive"><p role="alert">{error}</p></Alert>}
        <fieldset disabled={busy} className="space-y-3"><legend className="font-medium mb-2">扫描来源</legend>
          <label className="flex cursor-pointer items-center gap-3 rounded-lg bg-muted/30 p-3 has-[:checked]:bg-muted [&_input]:accent-primary [&>span]:min-w-0 [&>span]:flex-1 [&_strong]:block [&_strong]:font-medium [&_small]:mt-1 [&_small]:block [&_small]:text-muted-foreground"><input type="radio" name="scan-mode" value="branch" checked={mode === 'branch'} onChange={() => setMode('branch')} /><span><strong>默认分支</strong><small>检测仓库连接，扫描 {project.defaultBranch} 的最新提交</small></span><GitBranch className="size-4 text-muted-foreground" /></label>
          <label className="flex cursor-pointer items-center gap-3 rounded-lg bg-muted/30 p-3 has-[:checked]:bg-muted [&_input]:accent-primary [&>span]:min-w-0 [&>span]:flex-1 [&_strong]:block [&_strong]:font-medium [&_small]:mt-1 [&_small]:block [&_small]:text-muted-foreground"><input type="radio" name="scan-mode" value="commit" checked={mode === 'commit'} onChange={() => setMode('commit')} /><span><strong>指定提交</strong><small>为一个确定的版本生成测试目录</small></span><GitCommitHorizontal className="size-4 text-muted-foreground" /></label>
          {mode === 'commit' && <label className="grid gap-2"><span>完整 Commit SHA</span><Input autoFocus required pattern="[0-9a-f]{40}" aria-label="完整 Commit SHA" placeholder="输入 40 位提交 SHA" value={commit} onChange={event => setCommit(event.target.value.trim())} /></label>}
          {mode === 'branch' && <label className="grid gap-2"><span>分支名称</span><Input autoFocus required maxLength={200} list="scan-branches" aria-label="分支名称" value={branch} onChange={event => setBranch(event.target.value)} /><datalist id="scan-branches">{[...branches].map(name => <option key={name} value={name} />)}</datalist></label>}
        </fieldset>
      </div>
      <DialogFooter className="sticky bottom-0 z-10 flex items-center justify-end gap-2 border-t border-border bg-card px-4 py-3"><Button variant="ghost" disabled={busy} onClick={close}>取消</Button><Button type="submit" disabled={busy || !valid}>{busy ? <LoaderCircle className="size-3.5 animate-spin" /> : <ScanLine className="size-3.5" />}{busy ? '提交中…' : '开始扫描'}</Button></DialogFooter>
    </form>
  </Dialog>;
}
function ScanHistory({ scans, error, canCancel, project, version, changed, retry, createScan }: {
  scans?: CatalogScanRecord[]; error: string; canCancel: boolean; project: Project; version?: string;
  changed: () => void; retry: () => void; createScan?: () => void;
}) {
  const [filter, setFilter] = useState('all');
  const [limit, setLimit] = useState(10);
  const [busyId, setBusyId] = useState('');
  const [actionError, setActionError] = useState('');
  const filtered = [...(scans ?? [])].sort((a, b) => b.createdAt - a.createdAt).filter(scan => filter === 'all' || (filter === 'active' ? ['queued', 'running'].includes(scan.status) : scan.status === filter));
  const cancelScan = async (scanId: string) => {
    setBusyId(scanId);
    setActionError('');
    try {
      await api(`/api/projects/${project.id}/scans/${scanId}/cancel`, 'POST', {});
      changed();
    } catch (error) {
      setActionError((error as Error).message);
    } finally {
      setBusyId('');
    }
  };
  return <section className="flex min-h-0 flex-1 flex-col" aria-label="扫描记录">
    <ProjectSectionHeader project={project} view="scans" version={version} count={scans && filtered.length}>
      <NativeSelect className="w-28 max-[480px]:w-20" aria-label="筛选扫描状态" value={filter} onChange={event => { setFilter(event.target.value); setLimit(10); }}>
        <option value="all">全部状态</option><option value="active">进行中</option><option value="ready">扫描完成</option><option value="failed">失败</option><option value="cancelled">已取消</option>
      </NativeSelect>
      {createScan && <Button className="max-[480px]:size-9" title="新建扫描" onClick={createScan}>
        <Plus aria-hidden="true" /><span className="max-[480px]:sr-only">新建扫描</span>
      </Button>}
    </ProjectSectionHeader>
    <div className="min-h-0 flex-1 overflow-y-auto" data-scroll-restoration-id={`project-${project.id}-scans`}>
      {(error || actionError) && <Alert asChild variant="destructive"><p role="alert" className="m-3">{error || actionError}{error && <Button variant="ghost" onClick={retry}>重试</Button>}</p></Alert>}
      <ListTable
        label="扫描记录列表"
        className="workspace-table asset-list-table min-w-[43rem]"
        loading={!scans && !error}
        loadingLabel="正在加载扫描记录…"
        columns={[
          { header: '分支 / 提交', className: 'min-w-36' },
          { header: '配置', className: 'w-20' },
          { header: '状态 / Worker', className: 'w-52 min-w-40' },
          { header: '发起时间', className: 'w-32' },
          ...(canCancel ? [{ header: <span className="sr-only">操作</span>, className: 'w-24', skeletonWidth: 'w-4' }] : []),
        ]}
        items={filtered.slice(0, limit)}
        renderRow={scan => <TableRow key={scan.scanId}>
          <TableCell>
            <span className="block font-medium wrap-anywhere">{scan.branch ?? '指定提交'}</span>
            {/[1-9a-f]/.test(scan.commit) ? <code className="text-muted-foreground" title={scan.commit}>{scan.commit.slice(0, 12)}</code> : <span className="text-muted-foreground">尚未解析提交</span>}
            {scan.errorSummary && <details className="mt-2 max-w-xs text-[10px] [&_summary]:text-destructive [&_p]:mt-2 [&_p]:whitespace-pre-wrap [&_p]:wrap-anywhere [&_p]:rounded-md [&_p]:bg-muted [&_p]:p-2 [&_p]:text-muted-foreground"><summary>查看失败原因</summary><p>{scan.errorSummary}</p></details>}
          </TableCell>
          <TableCell>v{scan.configRevision}</TableCell>
          <TableCell className="whitespace-normal">
            <StatusBadge value={scan.status} />
            {scan.queue && <p className="mt-1 text-xs text-muted-foreground">{scanQueueLabels[scan.queue.reason]}</p>}
            {scan.workerId && <p className="mt-1 text-xs text-muted-foreground break-all">{scan.workerId}</p>}
            {scan.queue?.reason === 'scanner_disconnected' && <p className="mt-1 text-xs text-muted-foreground break-all">
              {scan.queue.workerIds.slice(0, 2).join('、')}{scan.queue.workerIds.length > 2 && ` 等 ${scan.queue.workerIds.length} 台`}
            </p>}
          </TableCell>
          <TableCell className="whitespace-nowrap text-muted-foreground tabular-nums"><CaseTime value={scan.createdAt} /></TableCell>
          {canCancel && <TableCell className="text-right">
            {['queued', 'running'].includes(scan.status) && <Button size="sm" variant="ghost" className="pointer-coarse:min-h-9" disabled={Boolean(busyId)} onClick={() => void cancelScan(scan.scanId)}>{busyId === scan.scanId ? '取消中…' : '取消扫描'}</Button>}
          </TableCell>}
        </TableRow>}
        empty={scans && <p className="workspace-empty" role="status">{filter === 'all' ? '暂无扫描记录' : '暂无匹配的扫描记录'}</p>}
      />
      {filtered.length > limit && <div className="workspace-strip justify-center border-t">
        <Button variant="ghost" size="sm" onClick={() => setLimit(limit + 10)}>显示更多（剩余 {filtered.length - limit} 条）</Button>
      </div>}
    </div>
  </section>;
}
function RunDialog({ project, catalog, selection, ready, close, submitted }: { project: Project; catalog: TestCatalog; selection: RunSelection; ready: boolean; close: () => void; submitted: (id: string) => void }) {
  const [scenario, setScenario] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Preserve the same key on retry when a successful response was lost.
  const [key] = useState(() => crypto.randomUUID());
  return <Dialog title={selection.caseId ? '运行测试用例' : '运行测试套件'} onClose={close} busy={busy}>
    <form onSubmit={async event => {
      event.preventDefault(); if (busy || !ready || (scenario && !catalog.scenarios.some(item => item.name === scenario))) return;
      setBusy(true); setError('');
      try {
        const result = await api<{ id: string }>(`/api/projects/${project.id}/requests`, 'POST', { projectId: project.id, commit: catalog.commit, catalogId: catalog.catalogId, mode: selection.caseId ? 'case' : 'suite', suite: selection.suite, ...(scenario ? { scenario } : {}), ...(selection.caseId ? { caseId: selection.caseId } : {}) }, `${key}:${scenario}`);
        submitted(result.id);
      } catch (error) { setError((error as Error).message); } finally { setBusy(false); }
    }}>
      <div className="p-4 space-y-4">
        {error && <Alert asChild variant="destructive"><p role="alert">{error}</p></Alert>}
        <div className="rounded-md bg-muted p-3"><p className="text-xs leading-[1.45] text-muted-foreground mb-1">{project.name} / {selection.suite}</p><p className="font-medium break-words">{selection.title}</p></div>
        {catalog.branch && <p className="flex items-center gap-2 text-sm"><GitBranch className="size-4 shrink-0" /><code className="break-all">{catalog.branch}</code></p>}
        <label className="grid gap-2"><span>运行版本</span><Input aria-label="运行 commit（完整 SHA）" readOnly value={catalog.commit} className="font-mono" /></label>
        <label className="grid gap-2"><span>运行场景</span><NativeSelect aria-label="运行场景" disabled={busy} value={scenario} onChange={event => setScenario(event.target.value)}><option value="">直接运行（无场景）</option>{catalog.scenarios.map(item => <option key={item.name}>{item.name}</option>)}</NativeSelect></label>
        {!ready && <Alert asChild variant="destructive"><p role="alert">项目尚未就绪，请先检查项目设置。</p></Alert>}
      </div>
      <DialogFooter className="sticky bottom-0 z-10 flex items-center justify-end gap-2 border-t border-border bg-card px-4 py-3"><Button variant="ghost" disabled={busy} onClick={close}>取消</Button><Button type="submit" disabled={busy || !ready}><Play className="size-3.5" />{busy ? '提交中…' : '确认运行'}</Button></DialogFooter>
    </form>
  </Dialog>;
}
function DeleteProjectDialog({ project, close, deleted }: { project: Project; close: () => void; deleted: () => void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const impact = useResource<Record<string, number>>(`/api/projects/${encodeURIComponent(project.id)}/deletion-impact`);
  const counts = impact.data;
  const protectedHistory = !!(counts?.plans || counts?.regressionSets);
  const ready = !!counts && !impact.error && !protectedHistory && name === project.name;
  return <Dialog title="删除项目" description="请确认永久删除的影响。" busy={busy} onClose={close}>
    <form onSubmit={async event => {
      event.preventDefault();
      if (busy || !ready) return;
      setBusy(true); setError('');
      try { await api(`/api/projects/${encodeURIComponent(project.id)}`, 'DELETE'); deleted(); }
      catch (cause) { setError((cause as Error).message); }
      finally { setBusy(false); }
    }}>
      <div className="space-y-3 p-4">
        {(error || impact.error) && <Alert role="alert" variant="destructive">{error || impact.error}</Alert>}
        {!counts && !impact.error && <p role="status">正在计算删除影响…</p>}
        {counts && <dl className="grid grid-cols-[1fr_auto] gap-1">
          {Object.entries({ plans: '测试计划', regressionSets: '回归集', cycles: '轮次', reports: '计划报告', reviews: '评审记录', scans: '扫描记录', catalogs: '用例目录版本', secureFiles: '安全文件', requests: '历史执行任务' }).map(([key, label]) => <React.Fragment key={key}><dt>{label}</dt><dd>{counts[key]}</dd></React.Fragment>)}
        </dl>}
        {protectedHistory ? <p role="status">此项目有受保护的测试历史，请使用归档。</p> : <>
          <p className="text-muted-foreground">永久移除配置、扫描目录和安全文件。历史任务和回放按现有保留策略管理。</p>
          <label className="grid gap-2"><span>输入 <strong>{project.name}</strong> 以确认删除</span><Input autoFocus aria-label="确认项目名称" value={name} disabled={busy} onChange={event => setName(event.target.value)} /></label>
        </>}
      </div>
      <DialogFooter className="border-t px-4 py-3">
        <Button variant="ghost" disabled={busy} onClick={close}>取消</Button>
        <Button variant="destructive" type="submit" disabled={busy || !ready}>{busy ? '删除中…' : '永久删除项目'}</Button>
      </DialogFooter>
    </form>
  </Dialog>;
}
