import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from '@tanstack/react-router';
import { StatusSlot } from './WorkspaceStatus.js';
import { Clock3 } from 'lucide-react';
import { toast } from 'sonner';
import {
  boardBatch,
  type BoardSnapshot,
  type ResultColumn,
  type TestColumn,
} from '../request-board.js';
import { TestBoard } from './TestBoard.js';
import { boardDestination, runHistoryDestination, useWorkspaceProjectId } from './ProjectNavigation.js';
import { ExecutionStats, runFilterParams, useRunSearch } from './RunWorkspace.js';
import { api } from './data.js';
import { useResource } from './query.js';
import { Button } from './components/ui/button.js';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './components/ui/dialog.js';

type Depths = Partial<Record<TestColumn, number>>;
type BoardPosition = {
  depths: Depths;
  left: number;
  tops: Record<string, number>;
};
const positions = new Map<string, BoardPosition>();

function QueueLanes({
  search,
  projectId,
  locationKey,
  canHide,
  filters,
}: {
  search: string;
  projectId: string;
  locationKey: string;
  canHide: boolean;
  filters: ReturnType<typeof runFilterParams>;
}) {
  const [position] = useState<BoardPosition>(
    () => positions.get(locationKey) ?? { depths: {}, left: 0, tops: {} },
  );
  const [depths, setDepths] = useState(position.depths);
  const params = new URLSearchParams({
    ...(search && { search }),
    ...(projectId && { projectId }),
  });
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, String(value));
  for (const [lane, size] of Object.entries(depths))
    params.set(lane, String(size));
  const { data, error, reload } = useResource<BoardSnapshot>(
    `/api/board?${params}`,
    3000,
  );
  const retained = useRef<BoardSnapshot>();
  const [updatedAt, setUpdatedAt] = useState<Date>();
  const host = useRef<HTMLDivElement>(null);
  const restored = useRef(false);
  const snapshot = data ?? retained.current;
  const [clearColumn, setClearColumn] = useState<{ id: ResultColumn; title: string }>();
  const clearTrigger = useRef<HTMLElement | null>(null);
  const [clearing, setClearing] = useState(false);
  const [clearError, setClearError] = useState('');
  async function confirmClear() {
    if (!clearColumn || clearing) return;
    setClearing(true);
    setClearError('');
    try {
      const { hidden } = await api<{ hidden: number }>(`/api/board/columns/${clearColumn.id}/hide`, 'POST', {
        projectId: projectId || undefined, search, ...filters,
      });
      setClearColumn(undefined);
      reload();
      toast.success(hidden ? `已隐藏 ${hidden} 条任务` : '没有可隐藏的任务');
    } catch (error) {
      setClearError(error instanceof Error ? error.message : '隐藏任务失败');
    } finally {
      setClearing(false);
    }
  }
  useLayoutEffect(() => {
    if (!data) return;
    retained.current = data;
    setUpdatedAt(new Date());
    if (restored.current || !host.current) return;
    const deck = host.current.querySelector<HTMLElement>(
      '[data-ui=test-board-scroll]',
    )!;
    deck.scrollLeft = position.left;
    host.current
      .querySelectorAll<HTMLElement>('[data-lane]')
      .forEach((list) => {
        list.scrollTop = position.tops[list.dataset.lane!] ?? 0;
      });
    restored.current = true;
  }, [data, position]);
  useEffect(() => {
    if (!data || !host.current || typeof IntersectionObserver === 'undefined')
      return;
    const observer = new IntersectionObserver((entries) => {
      const additions: Depths = {};
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const lane = entry.target.parentElement!.dataset.lane as TestColumn;
        additions[lane] = Math.min(
          data.totals[lane],
          (depths[lane] ?? boardBatch) + boardBatch,
        );
        observer.unobserve(entry.target);
      }
      if (Object.keys(additions).length)
        setDepths((previous) => {
          position.depths = { ...previous, ...additions };
          positions.set(locationKey, position);
          return position.depths;
        });
    });
    host.current.querySelectorAll('[data-lane]').forEach((list) => {
      if (
        list.children.length &&
        list.children.length <
          data.totals[(list as HTMLElement).dataset.lane as TestColumn]
      )
        observer.observe(list.lastElementChild!);
    });
    return () => observer.disconnect();
  }, [data, depths, position, locationKey]);
  return (
    <div
      ref={host}
      className="queue-lanes"
      onScrollCapture={(event) => {
        if (!restored.current) return;
        const element = event.target as HTMLElement;
        if (element.dataset.lane)
          position.tops[element.dataset.lane] = element.scrollTop;
        else if (element.dataset.ui === 'test-board-scroll')
          position.left = element.scrollLeft;
        positions.set(locationKey, position);
      }}
    >
      {error && (
        <div role="alert" className="bg-card p-2">
          {error}{' '}
          <Button variant="ghost" onClick={reload}>
            重试
          </Button>
        </div>
      )}
      <TestBoard
        items={snapshot?.items ?? []}
        totals={snapshot?.totals}
        queue={snapshot?.queue ?? []}
        targets={[]}
        loading={!snapshot && !error}
        unavailable={!snapshot && !!error}
        filtered={Boolean(search || projectId || Object.values(filters).some(Boolean))}
        onClear={canHide ? ((id, title, trigger) => {
          clearTrigger.current = trigger;
          setClearError('');
          setClearColumn({ id, title });
        }) : undefined}
      />
      <Dialog open={!!clearColumn} onOpenChange={open => { if (!open && !clearing) setClearColumn(undefined); }}>
        {clearColumn && <DialogContent onCloseAutoFocus={event => {
          event.preventDefault();
          if (clearTrigger.current?.isConnected) clearTrigger.current.focus();
          else host.current?.querySelector<HTMLElement>('[data-ui=test-board-scroll]')?.focus();
        }}>
          <DialogHeader>
            <DialogTitle>隐藏「{clearColumn.title}」中的任务</DialogTitle>
            <DialogDescription>
              将隐藏{projectId ? '当前项目' : '所有项目'}中该列符合当前筛选的任务。任务和回放可继续访问，管理员和操作员可从运行记录恢复。
            </DialogDescription>
          </DialogHeader>
          {clearError && <p role="alert" className="text-destructive">{clearError}</p>}
          <DialogFooter>
            <Button variant="outline" disabled={clearing} onClick={() => setClearColumn(undefined)}>取消</Button>
            <Button variant="secondary" disabled={clearing} onClick={() => void confirmClear()}>{clearing ? '隐藏中…' : '确认隐藏'}</Button>
          </DialogFooter>
        </DialogContent>}
      </Dialog>
      <StatusSlot side="left">
        <span className="sync-state" data-state={error ? 'error' : updatedAt ? 'ready' : 'loading'}>
          <i aria-hidden="true" />{error ? '刷新失败' : updatedAt ? '自动刷新' : '同步中…'}
        </span>
        {updatedAt && <time className="board-updated" dateTime={updatedAt.toISOString()} title="最近更新"><Clock3 />{updatedAt.toLocaleTimeString('zh-CN', { hour12: false })}</time>}
      </StatusSlot>
      <StatusSlot side="right">
        {Object.values(filters).some(Boolean) && <Link {...boardDestination(projectId || undefined, search || undefined)} className="board-footer-link">清除详细筛选</Link>}
        <Link {...runHistoryDestination(projectId || undefined, { search: search || undefined, ...filters })} className="board-footer-link">运行记录</Link>
        <div className="status-stats"><ExecutionStats projectId={projectId || undefined} /></div>
      </StatusSlot>
    </div>
  );
}

export function QueueBoard({ canHide }: { canHide: boolean }) {
  const search = useRunSearch();
  const path = useLocation({ select: (l) => l.pathname });
  const query = search.search ?? '';
  const projectId = useWorkspaceProjectId() ?? '';
  const filters = runFilterParams(search);
  const key = JSON.stringify([path, query, projectId, filters]);
  return (
    <section className="queue-scene" aria-label={projectId ? '项目执行看板' : '团队执行看板'}>
      <h1 className="sr-only">执行看板</h1>
      <QueueLanes
        key={key}
        locationKey={key}
        search={query}
        projectId={projectId}
        canHide={canHide}
        filters={filters}
      />
    </section>
  );
}
