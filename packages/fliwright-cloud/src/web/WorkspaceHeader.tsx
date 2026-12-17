import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useMatches, useNavigate, useSearch, type AnyRouter } from '@tanstack/react-router';
import { Columns3, Cpu, Ellipsis, Files, ClipboardList, Folders, Gauge, ListChecks, Moon, Settings2, Search, Smartphone, Sun } from 'lucide-react';
import type { Project } from '@fliwright/cloud-protocol';
import { Button } from './components/ui/button.js';
import { Input } from './components/ui/input.js';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLinkItem, DropdownMenuSeparator, DropdownMenuTrigger } from './components/ui/dropdown-menu.js';
import { boardDestination, casesDestination, evidenceDestination, overviewDestination, ProjectSwitcher, plansDestination, projectViewDestination, reportsDestination, type ProjectView, type WorkspacePage } from './ProjectNavigation.js';
import { useResource } from './query.js';

const brandLogo = new URL('./assets/fliwright-logo.svg', import.meta.url).href;
const tools = [
  { to: '/devices', title: '设备管理', Icon: Smartphone },
  { to: '/workers', title: 'Worker 主机', Icon: Cpu },
] as const;

export type ProjectDirectory = ReturnType<typeof useResource<Project[]>>;
export type CloudUser = { name: string; role: string };

function WorkspaceSearch({ scope, projectId }: { scope: 'board' | 'cases' | 'directory' | 'devices' | 'workers' | 'global'; projectId?: string }) {
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const editing = useRef(false);
  const key = scope === 'board' || scope === 'devices' ? 'search' : 'q';
  const query = scope === 'global' ? '' : search[key] ?? '';
  const [draft, setDraft] = useState(query);
  useEffect(() => { setDraft(query); }, [query]);
  useEffect(() => {
    const focus = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented ||
        (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable=true],[role=dialog]'))) return;
      event.preventDefault(); input.current?.focus();
    };
    window.addEventListener('keydown', focus);
    return () => window.removeEventListener('keydown', focus);
  }, []);
  const update = (value: string, submit: boolean) => {
    if (scope === 'global') {
      if (submit) void navigate(boardDestination(projectId, value || undefined));
    } else {
      if (value !== query) void navigate({ to: '.', search: { ...search, [key]: value || undefined, offset: undefined }, replace: editing.current, resetScroll: false });
      editing.current = !submit;
    }
  };
  const [label, placeholder] = {
    cases: ['筛选文件或用例名称', '搜索用例、文件或套件…'],
    directory: ['搜索项目名或仓库', '搜索项目、仓库或分支…'],
    devices: ['搜索设备', '搜索设备名称、标识、主机或标签…'],
    workers: ['搜索 Worker 主机', '搜索主机 ID…'],
    board: ['搜索任务', '搜索任务、分支或提交…'],
    global: ['搜索任务', '搜索任务、分支或提交…'],
  }[scope];
  return <form className="workspace-search header-search" role="search" onSubmit={event => {
    event.preventDefault(); update(input.current?.value ?? '', true);
  }}>
    <Search /><Input ref={input} type="search" id="global-search" aria-label={label} placeholder={placeholder} maxLength={200} value={draft}
      onBlur={() => { editing.current = false; }}
      onChange={event => { setDraft(event.target.value); if (!(event.nativeEvent as InputEvent).isComposing) update(event.target.value, false); }}
      onCompositionEnd={event => update(event.currentTarget.value, false)} />
  </form>;
}

export function WorkspaceHeader({ directory, user, shared, page, projectId, projectStatus, theme, toggleTheme }: {
  directory: ProjectDirectory; user?: CloudUser; shared: boolean; page: WorkspacePage; projectId?: string; projectStatus?: 'loading' | 'unavailable'; theme: string; toggleTheme: () => void;
}) {
  const path = useLocation({ select: location => location.pathname });
  const search = useSearch({ strict: false });
  const view = useMatches<AnyRouter, ProjectView | undefined>({ select: matches => matches.at(-1)?.staticData.projectView });
  const [moreOpen, setMoreOpen] = useState(false);
  useEffect(() => { setMoreOpen(false); }, [path, projectId]);
  const scope = path === '/devices' ? 'devices' : path === '/workers' ? 'workers'
    : path.startsWith('/requests/') ? 'global' : page === 'run-history' ? 'board' : page === 'board' || page === 'directory' || page === 'cases' ? page : 'global';
  const activeBoard = page === 'board' || page === 'run-history' || path.startsWith('/requests/');
  const casesPage = page === 'cases' || view === 'regression' || view === 'scans' || view === 'scenarios';
  const casesLink = projectId
    ? projectViewDestination(projectId, 'tests', { v: page === 'cases' || page === 'project' ? search.v : undefined })
    : casesDestination();
  const management = projectId
    ? projectViewDestination(projectId, 'settings')
    : { to: '/projects' } as const;
  const links = [
    { title: '概览', Icon: Gauge, active: page === 'overview', destination: overviewDestination(projectId) },
    { title: '测试资产', Icon: ListChecks, active: casesPage, destination: casesLink },
    { title: '测试计划', Icon: ClipboardList, active: page === 'plans', destination: plansDestination(projectId) },
    { title: '测试执行', Icon: Columns3, active: activeBoard, destination: boardDestination(projectId) },
    { title: '测试报告', Icon: Files, active: page === 'reports' || page === 'run-reports', destination: page === 'run-reports' ? evidenceDestination(projectId) : reportsDestination(projectId) },
  ] as const;
  const activeTool = tools.find(({ to }) => path === to || path.startsWith(`${to}/`))?.to;
  const managing = view === 'settings' || page === 'directory';
  const ThemeIcon = theme === 'dark' ? Sun : Moon;
  const themeLabel = theme === 'dark' ? '切换浅色主题' : '切换深色主题';
  return <header className="workspace-header" data-ui="app-header">
    <div className="workspace-topbar" data-ui="topbar">
      <Link {...boardDestination(projectId)} disabled={shared} data-ui="brand" className="workspace-brand" title="Fliwright Cloud" aria-label="Fliwright Cloud 首页"><img src={brandLogo} alt="" width="28" height="28" /></Link>
      {shared ? <><span className="share-label">只读报告分享</span><Button variant="ghost" size="icon" title={themeLabel} aria-label={themeLabel} onClick={toggleTheme}><ThemeIcon /></Button></> : <>
        {projectStatus ? <span role="status" className="text-xs text-muted-foreground">{projectStatus === 'loading' ? '正在识别项目…' : '项目范围不可用'}</span>
          : <ProjectSwitcher projects={directory.data} error={directory.error} retry={directory.reload} selectedId={projectId} page={page} view={view} canCreate={user?.role === 'admin'} />}
        {!projectStatus && <WorkspaceSearch key={`${path}:${scope}`} scope={scope} projectId={projectId} />}
        <nav className="workspace-nav" aria-label="主导航">
          {links.map(({ title, Icon, destination, active }) => <Link key={title} {...destination} disabled={!!projectStatus} activeOptions={{ exact: true }} aria-current={active ? 'page' : undefined} data-selected={active} aria-label={title} title={title}><Icon /><span>{title}</span></Link>)}
        </nav>
        {user?.name && <span className="workspace-user" aria-label={`当前用户 ${user.name}`} title={`${user.name} · ${user.role}`}>{user.name.slice(0, 2).toLocaleUpperCase()}</span>}
        <DropdownMenu modal={false} open={moreOpen} onOpenChange={setMoreOpen}>
          <DropdownMenuTrigger aria-label="更多" title="更多" data-ui={managing || activeTool ? 'configuration-active' : undefined}
            render={<Button variant="ghost" size="icon-lg" className="workspace-more" />}>
            <Ellipsis aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={8} className="workspace-more-menu">
            <DropdownMenuLinkItem closeOnClick render={<Link {...management} activeOptions={{ exact: true, includeSearch: true }} />} aria-current={managing ? 'page' : undefined}>
              {projectId ? <Settings2 aria-hidden="true" /> : <Folders aria-hidden="true" />}{projectId ? '项目设置' : '项目目录'}
            </DropdownMenuLinkItem>
            <DropdownMenuLinkItem closeOnClick render={<Link to="/overview" />}><Gauge aria-hidden="true" />团队运行概览</DropdownMenuLinkItem>
            {tools.map(({ to, title, Icon }) => <DropdownMenuLinkItem closeOnClick key={to} render={<Link to={to} />} aria-current={activeTool === to ? 'page' : undefined}>
              <Icon aria-hidden="true" />{title}
            </DropdownMenuLinkItem>)}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={toggleTheme}><ThemeIcon aria-hidden="true" />{themeLabel}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </>}
    </div>
  </header>;
}
