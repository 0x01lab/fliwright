import React, { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { Popover } from '@base-ui/react/popover';
import { Activity, ChevronRight, ChevronUp, CircleAlert, CircleCheck, CircleSlash, Clock3, CloudOff, GitBranch, LoaderCircle, X } from 'lucide-react';
import type { Project } from '@fliwright/cloud-protocol';
import type { CatalogScanRecord, ScanActivity } from '../catalog-scan-status.js';
import { useAlertOffset } from './WorkspaceAlerts.js';
import { api } from './data.js';
import { queryKeyForPath } from './query.js';
import { scanActivityPath, scanQueueLabels } from './scan-activity.js';

const Slots = createContext<{ left: HTMLDivElement | null; right: HTMLDivElement | null } | null>(null);

export function StatusSlot({ side, children }: { side: 'left' | 'right'; children: ReactNode }) {
  const target = useContext(Slots)?.[side];
  return target && createPortal(children, target);
}

export function WorkspaceStatus({ children, shared, board, devices, projects, onHeight }: {
  children: ReactNode; shared: boolean; board: boolean; devices: boolean; projects?: Project[]; onHeight: (height: number) => void;
}) {
  const bar = useRef<HTMLElement>(null);
  const [left, setLeft] = useState<HTMLDivElement | null>(null);
  const [right, setRight] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const element = bar.current;
    if (!element) return;
    const measure = () => onHeight(element.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [shared, onHeight]);
  return <Slots.Provider value={{ left, right }}>
    {children}
    {!shared && <footer ref={bar} data-ui="workspace-status" aria-label={board ? '看板状态' : '工作区状态'}>
      <div ref={setLeft} className="status-left" />
      <ScanActivityButton projects={projects} collapseIdle={board || devices} />
      <div ref={setRight} className="status-right" />
    </footer>}
  </Slots.Provider>;
}

const states = {
  running: { label: '正在扫描', icon: LoaderCircle, style: 'text-primary motion-safe:animate-spin' },
  queued: { label: '扫描排队中', icon: Clock3, style: 'text-warn' },
  failed: { label: '扫描失败', icon: CircleAlert, style: 'text-destructive' },
  cancelled: { label: '扫描已取消', icon: CircleSlash, style: '' },
  ready: { label: '扫描完成', icon: CircleCheck, style: 'text-pass' },
};

function active(scan: CatalogScanRecord) {
  return scan.status === 'running' || scan.status === 'queued';
}

function useScanActivity() {
  const cursor = useRef<number>();
  const query = useQuery({
    queryKey: queryKeyForPath(scanActivityPath),
    queryFn: async () => {
      const result = await api<ScanActivity>(scanActivityPath + (cursor.current === undefined ? '' : `?since=${cursor.current}`));
      if (!Array.isArray(result?.scans) || !Number.isFinite(result.observedAt)) throw new Error('无法读取扫描状态');
      return result;
    },
    refetchInterval: 3000,
    refetchOnWindowFocus: true,
    gcTime: 0,
  });
  const [finished, setFinished] = useState<Array<{ scan: CatalogScanRecord; expires: number }>>([]);
  useEffect(() => {
    if (!query.data) return;
    const previous = cursor.current;
    cursor.current = query.data.observedAt;
    if (previous === undefined) return;
    const results = query.data.scans.filter(scan => !active(scan) && scan.updatedAt >= previous);
    if (results.length) {
      const now = Date.now();
      setFinished(items => [...results.filter(scan => !items.some(item => item.scan.scanId === scan.scanId))
        .map(scan => ({ scan, expires: scan.status === 'failed' ? Infinity : now + 5000 })), ...items]);
    }
  }, [query.data]);
  useEffect(() => {
    const next = Math.min(...finished.map(item => item.expires));
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(() => setFinished(items => items.filter(item => item.expires > Date.now())), Math.max(0, next - Date.now()));
    return () => window.clearTimeout(timer);
  }, [finished]);
  const dismiss = (id: string) => setFinished(items => items.filter(item => item.scan.scanId !== id));
  const failures = finished.filter(item => item.scan.status === 'failed');
  const running = query.data?.scans.filter(active) ?? [];
  const scans = [...failures.map(item => item.scan), ...running, ...finished.filter(item => item.scan.status !== 'failed').map(item => item.scan)];
  return { scans, dismiss, error: query.isError, retry: query.refetch, observedAt: query.data?.observedAt };
}

function revision(scan: CatalogScanRecord) {
  return scan.branch || scan.commit.slice(0, 10);
}

function details(scan: CatalogScanRecord) {
  if (scan.queue) return scanQueueLabels[scan.queue.reason];
  if (scan.status === 'failed') return scan.errorSummary;
  return scan.workerId && `Worker ${scan.workerId}`;
}

function time(value: number) {
  return new Date(value).toLocaleTimeString('zh-CN', { hour12: false });
}

function ScanActivityButton({ projects, collapseIdle }: { projects?: Project[]; collapseIdle: boolean }) {
  const { scans, dismiss, error, retry, observedAt } = useScanActivity();
  const [open, setOpen] = useState(false);
  const alertOffset = useAlertOffset();
  const name = (scan: CatalogScanRecord) => projects?.find(project => project.id === scan.projectId)?.name ?? scan.projectId;
  const first = scans[0];
  const multi = scans.length > 1;
  const count = (status: CatalogScanRecord['status']) => scans.filter(scan => scan.status === status).length;
  const stats = [count('failed') && `${count('failed')} 项失败`, count('running') && `${count('running')} 项运行中`,
    count('queued') && `${count('queued')} 项排队`, count('ready') && `${count('ready')} 项完成`, count('cancelled') && `${count('cancelled')} 项取消`].filter(Boolean).join(' · ');
  const status = error ? { label: '扫描状态未更新', icon: CloudOff, style: 'text-warn' }
    : first ? states[first.status] : { label: '后台活动', icon: Activity, style: '' };
  const label = multi && !error ? `仓库扫描 ${scans.length}` : status.label;
  if (!first && !error && collapseIdle && !open) return null;
  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Trigger data-ui="scan-activity" className="status-activity">
      <status.icon className={status.style} />
      <span aria-live="polite">{label}<span className="sr-only">{multi && !error ? stats : ''}</span></span>
      {first && !error && (multi ? <span aria-hidden="true" className="scan-info">{stats}</span> : <>
        <span className="scan-project truncate">{name(first)}</span>
        <span className="scan-revision truncate"><GitBranch className="inline" /> {revision(first)}</span>
        {active(first) && <span className="scan-info truncate">· {first.queue ? details(first) : `提交于 ${time(first.createdAt)}`}</span>}
      </>)}
      <ChevronUp />
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner side="top" sideOffset={alertOffset} align="start" className="z-40">
        <Popover.Popup data-ui="scan-activity-panel" className="w-[min(23rem,calc(100vw-16px))] overflow-y-auto rounded-lg border bg-popover text-xs text-popover-foreground shadow-md">
          <div className="flex items-center justify-between px-3 py-1">
            <Popover.Title className="font-semibold">后台活动</Popover.Title>
            <Popover.Close aria-label="关闭后台活动" className="grid size-7 place-items-center rounded-md hover:bg-accent pointer-coarse:size-9"><X size={14} /></Popover.Close>
          </div>
          {error && <div className="flex items-center justify-between border-t p-3 text-warn">扫描状态未更新{observedAt && `，上次更新 ${time(observedAt)}`}<button onClick={() => void retry()}>重试</button></div>}
          {!first && !error && <p className="border-t p-3 text-muted-foreground">暂无后台活动</p>}
          {scans.map(scan => {
            const state = states[scan.status];
            return <div key={scan.scanId} className="flex items-center border-t">
              <Link to="/projects/$projectId/scans" params={{ projectId: scan.projectId }} className="flex min-w-0 flex-1 items-center gap-2 p-3 hover:bg-accent"
                onClick={() => { dismiss(scan.scanId); setOpen(false); }}>
                <state.icon size={15} className={`shrink-0 ${state.style}`} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2"><span className="wrap-anywhere"><strong>{name(scan)}</strong> · {revision(scan)}</span><span className="shrink-0">{state.label}</span></div>
                  <div className="mt-1 text-[11px] text-muted-foreground wrap-anywhere">{details(scan) && `${details(scan)} · `}提交于 {time(scan.createdAt)}</div>
                </div>
                <ChevronRight size={14} className="shrink-0" />
              </Link>
              {scan.status === 'failed' && <button className="grid size-9 place-items-center hover:bg-accent" aria-label={`忽略 ${name(scan)} 扫描失败`} onClick={() => dismiss(scan.scanId)}><X size={14} /></button>}
            </div>;
          })}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>;
}
