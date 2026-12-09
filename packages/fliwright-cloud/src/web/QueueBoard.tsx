import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  useLocation,
  useSearch,
} from '@tanstack/react-router';
import { Clock3 } from 'lucide-react';
import { toast } from 'sonner';
import {
  boardBatch,
  type BoardSnapshot,
  type ResultColumn,
  type TestColumn,
} from '../request-board.js';
import { TestBoard } from './TestBoard.js';
import { useWorkspaceProjectId } from './ProjectNavigation.js';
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
  onCleared,
}: {
  search: string;
  projectId: string;
  locationKey: string;
  onCleared?: () => void;
}) {
  const [position] = useState<BoardPosition>(
    () => positions.get(locationKey) ?? { depths: {}, left: 0, tops: {} },
  );
  const [depths, setDepths] = useState(position.depths);
  const params = new URLSearchParams({
    ...(search && { search }),
    ...(projectId && { projectId }),
  });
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
    const scope = new URLSearchParams({ ...(projectId && { projectId }), ...(search && { search }) });
    try {
      const { deleted } = await api<{ deleted: number }>(`/api/board/columns/${clearColumn.id}?${scope}`, 'DELETE');
      setClearColumn(undefined);
      reload();
      onCleared?.();
      toast.success(deleted ? `已清空 ${deleted} 条测试任务记录` : '列表已为空');
    } catch (error) {
      setClearError(error instanceof Error ? error.message : '清空列表失败');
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
        filtered={!!(search || projectId)}
        onClear={onCleared && ((id, title, trigger) => {
          clearTrigger.current = trigger;
          setClearError('');
          setClearColumn({ id, title });
        })}
      />
      <Dialog open={!!clearColumn} onOpenChange={open => { if (!open && !clearing) setClearColumn(undefined); }}>
        {clearColumn && <DialogContent onCloseAutoFocus={event => {
          event.preventDefault();
          if (clearTrigger.current?.isConnected) clearTrigger.current.focus();
          else host.current?.querySelector<HTMLElement>('[data-ui=test-board-scroll]')?.focus();
        }}>
          <DialogHeader>
            <DialogTitle>清空「{clearColumn.title}」列表</DialogTitle>
            <DialogDescription>
              将永久删除{projectId ? '当前项目' : '所有项目'}中该列{search.trim() ? '符合当前搜索条件的' : '的全部'}任务记录及其回放证据。此操作无法撤销。
            </DialogDescription>
          </DialogHeader>
          {clearError && <p role="alert" className="text-destructive">{clearError}</p>}
          <DialogFooter>
            <Button variant="outline" disabled={clearing} onClick={() => setClearColumn(undefined)}>取消</Button>
            <Button variant="destructive" disabled={clearing} onClick={() => void confirmClear()}>{clearing ? '清空中…' : '确认清空'}</Button>
          </DialogFooter>
        </DialogContent>}
      </Dialog>
      <footer className="board-status" aria-label="看板状态">
        <span className="sync-state" data-state={error ? 'error' : updatedAt ? 'ready' : 'loading'}>
          <i aria-hidden="true" />{error ? '刷新失败' : updatedAt ? '自动刷新' : '同步中…'}
        </span>
        {updatedAt && <time className="board-updated" dateTime={updatedAt.toISOString()} title="最近更新"><Clock3 />{updatedAt.toLocaleTimeString('zh-CN', { hour12: false })}</time>}
      </footer>
    </div>
  );
}

export function QueueBoard({ onCleared }: { onCleared?: () => void }) {
  const search = useSearch({ strict: false });
  const path = useLocation({ select: (l) => l.pathname });
  const query = search.search ?? '';
  const projectId = useWorkspaceProjectId() ?? '';
  const key = JSON.stringify([path, query, projectId]);
  return (
    <section className="queue-scene" aria-label={projectId ? '项目执行看板' : '团队执行看板'}>
      <h1 className="sr-only">执行看板</h1>
      <QueueLanes
        key={key}
        locationKey={key}
        search={query}
        projectId={projectId}
        onCleared={onCleared}
      />
    </section>
  );
}
