import React, { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useParams, useSearch } from '@tanstack/react-router';
import { Check, ChevronDown, FolderGit2, Folders, Layers, ListChecks, Plus, ScanLine, Search } from 'lucide-react';
import type { RunSearch } from '../request-board.js';
import type { Project } from '@fliwright/cloud-protocol';
import { Input } from './components/ui/input.js';
import { repoPath } from './project-identity.js';

export const projectViews = {
  tests: '测试用例', regression: '回归集', scenarios: '运行场景', scans: '扫描记录', settings: '项目设置',
} as const;
export type ProjectView = keyof typeof projectViews;
export type WorkspacePage = 'board' | 'reports' | 'plans' | 'cases' | 'run-history' | 'run-reports' | 'overview' | 'project' | 'directory' | 'other';
const assetNavigation = { tests: ListChecks, regression: Layers, scans: ScanLine };

export function activeProjectView(view?: string): ProjectView {
  return view && Object.hasOwn(projectViews, view) ? view as ProjectView : 'tests';
}

/** Project context comes only from the `$projectId` path segment. */
export function useWorkspaceProjectId() {
  const { projectId } = useParams({ strict: false });
  return projectId;
}

export function boardDestination(projectId?: string, filters?: string | RunSearch) {
  const search = typeof filters === 'string' ? { search: filters } : filters ?? {};
  return projectId
    ? { to: '/projects/$projectId/kanban', params: { projectId }, search } as const
    : { to: '/runs', search } as const;
}

export function runHistoryDestination(projectId?: string, search: RunSearch = {}) {
  return projectId
    ? { to: '/projects/$projectId/runs', params: { projectId }, search } as const
    : { to: '/run-history', search } as const;
}

export function evidenceDestination(projectId?: string) {
  return projectId ? { to: '/projects/$projectId/run-reports', params: { projectId } } as const : { to: '/run-reports' } as const;
}

export function overviewDestination(projectId?: string) {
  return projectId ? { to: '/projects/$projectId/overview', params: { projectId } } as const : { to: '/overview' } as const;
}

export function casesDestination(projectId?: string) {
  return projectId
    ? { to: '/projects/$projectId/testcases', params: { projectId } } as const
    : { to: '/test-cases' } as const;
}

export function plansDestination(projectId?: string) {
  return projectId
    ? { to: '/projects/$projectId/plans', params: { projectId } } as const
    : { to: '/test-plans' } as const;
}

export function reportsDestination(projectId?: string) {
  return projectId
    ? { to: '/projects/$projectId/plan-reports', params: { projectId } } as const
    : { to: '/plan-reports' } as const;
}

const projectViewPaths = {
  tests: '/projects/$projectId/testcases',
  scenarios: '/projects/$projectId/scenarios',
  regression: '/projects/$projectId/regression-sets',
  scans: '/projects/$projectId/scans',
  settings: '/projects/$projectId/settings',
} as const;

export function projectViewDestination(projectId: string, view: ProjectView, search: { v?: string; q?: string; state?: string } = {}) {
  return { to: projectViewPaths[view], params: { projectId }, search } as const;
}

export function matchesProject(project: Project, search: string) {
  return `${project.name} ${project.repository} ${project.defaultBranch}`.toLowerCase().includes(search.trim().toLowerCase());
}

export function ProjectSwitcher({ projects, error, retry, selectedId, page, view, canCreate }: {
  projects?: Project[]; error: string; retry: () => void; selectedId?: string; page: WorkspacePage;
  view?: ProjectView; canCreate: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const [index, setIndex] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const search = useSearch({ strict: false });
  const path = useLocation({ select: location => location.pathname });
  const allOption = page !== 'directory' && (page !== 'project' || view !== 'settings');
  const includeAll = allOption && !filter.trim();
  const destination = (projectId?: string) => {
    if (page === 'plans') return plansDestination(projectId);
    if (page === 'reports') return { ...reportsDestination(projectId), search: { conclusion: search.conclusion, review: search.review, since: search.since, until: search.until } };
    if (page === 'run-reports') return evidenceDestination(projectId);
    const runSearch = { search: search.search, lane: search.lane, branch: search.branch, commit: search.commit, source: search.source, hidden: search.hidden };
    if (page === 'run-history') return runHistoryDestination(projectId, runSearch);
    if (page === 'overview') return overviewDestination(projectId);
    if ((page === 'cases' || view === 'regression' || view === 'scenarios' || view === 'scans') && !projectId) return casesDestination();
    if (page === 'board' || !projectId) return boardDestination(projectId, runSearch);
    const currentView = projectId === selectedId && (page === 'cases' || page === 'project');
    const targetView = page === 'project' ? view ?? 'settings' : 'tests';
    return projectViewDestination(projectId, targetView, currentView ? { v: search.v, q: search.q, state: search.state } : {});
  };
  const selected = projects?.find(project => project.id === selectedId);
  const matches = projects?.filter(project => project.archivedAt === undefined && matchesProject(project, filter)) ?? [];
  const count = matches.length + Number(includeAll);
  const active = Math.min(index, count - 1);
  const close = () => { setOpen(false); trigger.current?.focus(); };
  useEffect(() => { setOpen(false); }, [path, selectedId]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!panel.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  return <div ref={panel} className="project-switcher" data-ui="project-switcher"
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    onKeyDown={event => { if (event.key === 'Escape' && open) { event.preventDefault(); close(); } }}>
    <button type="button" ref={trigger} className="project-picker" aria-haspopup="dialog" aria-expanded={open}
      aria-label={`切换项目，${selected ? `${selected.name}，${repoPath(selected.repository)}` : selectedId ?? '全部项目'}`}
      onClick={() => {
        setOpen(!open); setFilter('');
        const selectedIndex = matches.findIndex(project => project.id === selectedId) ?? -1;
        setIndex(selectedIndex < 0 ? 0 : selectedIndex + Number(allOption));
      }}>
      <strong>{selected?.name ?? selectedId ?? '全部项目'}{selected?.archivedAt !== undefined && '（已归档）'}</strong><ChevronDown />
    </button>
    {open && <div role="dialog" aria-label="切换项目" className="project-menu" data-ui="project-switcher-menu">
      <div className="workspace-search"><Search /><Input type="search" autoFocus role="combobox" aria-label="搜索项目" placeholder="搜索项目或仓库…"
        aria-controls="project-options" aria-expanded="true" aria-activedescendant={active >= 0 ? `project-option-${active}` : undefined}
        value={filter} onChange={event => { setFilter(event.target.value); setIndex(0); }} onKeyDown={event => {
          if (!count || event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') {
            event.preventDefault(); document.getElementById(`project-option-${active}`)?.click();
          } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const next = (active + (event.key === 'ArrowDown' ? 1 : -1) + count) % count;
            setIndex(next); document.getElementById(`project-option-${next}`)?.scrollIntoView?.({ block: 'nearest' });
          }
        }} /></div>
      <div id="project-options" role="listbox" aria-label="项目列表" data-ui="project-list">
        {includeAll && <Link {...destination()} role="option" id="project-option-0" aria-selected={!selectedId}
          data-active={active === 0} onMouseEnter={() => setIndex(0)} onClick={close}>
          <Folders /><strong>全部项目</strong>{!selectedId && <Check />}
        </Link>}
        {matches.map((project, i) => {
          const option = i + Number(includeAll);
          const isSelected = project.id === selectedId;
          return <Link key={project.id} {...destination(project.id)} id={`project-option-${option}`} role="option" data-ui="project-list-item"
            aria-selected={isSelected} aria-current={isSelected ? 'page' : undefined} data-active={active === option}
            onMouseEnter={() => setIndex(option)} onClick={close}>
            <FolderGit2 /><span><strong>{project.name}</strong><code>{repoPath(project.repository)}</code></span>{isSelected && <Check />}
          </Link>;
        })}
      </div>
      {error ? <p role="alert">{error} <button type="button" onClick={retry}>重试</button></p> : !matches.length && <p role="status">{!projects ? '正在加载项目…' : filter ? '没有匹配的项目' : '暂无项目'}</p>}
      <div className="project-menu-actions">
        <Link to="/projects" onClick={close}><Folders />项目目录</Link>
        {canCreate && <Link to="/projects" search={{ createProject: true }} onClick={close}><Plus />创建项目</Link>}
      </div>
    </div>}
  </div>;
}

export function ProjectSectionHeader({ project, view, version, count, children }: {
  project: Project; view: ProjectView; version?: string; count?: number; children?: ReactNode;
}) {
  const listToolbar = view === 'scans' || view === 'regression';
  return <header className={listToolbar ? 'project-page-heading project-list-heading' : 'project-page-heading'} data-ui="project-page-heading">
    <h1 className="sr-only">{project.name} · {projectViews[view]}</h1>
    <ProjectNavigation view={view} version={version} selected={project} count={count} />
    {listToolbar ? <div className="project-list-actions">{children}</div> : children}
  </header>;
}

function ProjectNavigation({ selected, view, version, count }: { selected: Project; view: ProjectView; version?: string; count?: number }) {
  if (view === 'settings') return <h1 className="px-3 text-sm font-medium">项目设置</h1>;
  return <nav className="project-sections" aria-label="项目分区">
    {(Object.keys(assetNavigation) as (keyof typeof assetNavigation)[]).map(key => {
      const Icon = assetNavigation[key];
      const showCount = key === view && count !== undefined;
      return <Link key={key} {...projectViewDestination(selected.id, key, { v: version })}
        activeOptions={{ exact: true }} data-selected={key === view} aria-current={key === view ? 'page' : undefined}
        aria-label={projectViews[key]} aria-description={showCount ? `共 ${count} 条` : undefined}>
        <Icon aria-hidden="true" />{projectViews[key]}
        {showCount && <span className="text-[11px] text-muted-foreground tabular-nums" aria-hidden="true">{count}</span>}
      </Link>;
    })}
  </nav>;
}
