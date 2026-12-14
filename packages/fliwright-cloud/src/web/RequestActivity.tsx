import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowDownToLine, Check, ChevronRight, CircleAlert, Flag, Funnel, Play, Terminal, Waypoints } from 'lucide-react';
import { Button } from './components/ui/button.js';
import { Input } from './components/ui/input.js';
import { cn } from './lib/utils.js';
import type { ActivityRow } from './request-activity.js';
import type { useRequestEvents } from './useRequestEvents.js';

const modes = [['all', '全部'], ['key', '关键事件'], ['log', '日志']] as const;
const connectionLabels = {
  connecting: '连接中', connected: '已连接', reconnecting: '连接中断，正在重连',
  'loading-history': '正在加载历史', ended: '已结束', 'history-error': '历史加载失败',
};
const icons = { phase: Play, log: Terminal, milestone: Waypoints, result: Flag };
const timestamp = new Intl.DateTimeFormat('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });

function ActivityEntry({ row, onInspect }: { row: ActivityRow; onInspect: () => void }) {
  const Icon = row.tone === 'success' ? Check : row.tone ? CircleAlert : icons[row.kind];
  const content = <>
    <time className="font-mono text-[11px] whitespace-nowrap text-muted-foreground" dateTime={new Date(row.at).toISOString()}>{timestamp.format(row.at)}</time>
    <span className={cn('flex items-center gap-1.5 text-[11px] text-muted-foreground',
      row.kind !== 'log' && 'text-primary', row.tone === 'success' && 'text-pass-ink',
      row.tone === 'failure' && 'text-fail-ink', row.tone === 'warning' && 'text-warn-ink')}>
      <Icon className="size-3.5 shrink-0" aria-hidden="true" /><span className="max-sm:sr-only">{row.source}</span>
    </span>
    <span className={cn('truncate', row.kind === 'log' && 'font-mono text-[11.5px]', row.tone === 'failure' && 'text-fail-ink')} title={row.label}>{row.label}</span>
    {row.detail && <ChevronRight className="size-3.5 text-muted-foreground group-open:rotate-90" aria-hidden="true" />}
  </>;
  const columns = 'grid min-h-7 grid-cols-[3.75rem_1rem_minmax(0,1fr)_1rem] items-center gap-1.5 px-2 py-1 text-xs sm:grid-cols-[4.5rem_5rem_minmax(0,1fr)_1rem] sm:px-3 pointer-coarse:min-h-9';
  return <li data-ui="event" className="even:bg-muted/45 hover:bg-accent">
    {row.detail ? (
      <details className="group open:bg-primary/5" onToggle={event => { if (event.currentTarget.open) onInspect(); }}>
        <summary className={cn(columns, 'mb-0! cursor-pointer list-none [&::-webkit-details-marker]:hidden')}>{content}</summary>
        <pre className="max-h-60 overflow-auto bg-code px-3 py-2 text-code-foreground">{row.detail}</pre>
      </details>
    ) : <div className={columns}>{content}</div>}
  </li>;
}

export function RequestActivity({ rows, connection, retryHistory, now, finished, embedded, active = true }: {
  rows: ActivityRow[];
  connection: ReturnType<typeof useRequestEvents>['connection'];
  retryHistory: () => void;
  now: number;
  finished: boolean;
  embedded?: boolean;
  active?: boolean;
}) {
  const [mode, setMode] = useState<typeof modes[number][0]>('all');
  const [search, setSearch] = useState('');
  const [following, setFollowing] = useState(true);
  const [unread, setUnread] = useState(0);
  const viewport = useRef<HTMLDivElement>(null);
  const previousRows = useRef(new Set<string>());
  const visibleRows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return rows.filter(row => {
      if (mode !== 'all' && (row.kind === 'log') !== (mode === 'log')) return false;
      return !term || `${row.source} ${row.label} ${row.detail ?? ''}`.toLowerCase().includes(term);
    });
  }, [rows, mode, search]);
  const tail = rows.at(-1);
  const gap = tail ? Math.max(0, Math.floor((now - tail.at) / 1000)) : undefined;
  const since = gap === undefined ? '等待首条事件' : gap < 1 ? '刚刚更新' : `上次输出 ${gap >= 60 ? `${Math.floor(gap / 60)} 分 ` : ''}${gap % 60} 秒前`;

  useLayoutEffect(() => {
    const node = viewport.current;
    if (!node) return;
    if (following) {
      if (active) node.scrollTop = node.scrollHeight;
      setUnread(0);
    } else {
      const added = visibleRows.filter(row => !previousRows.current.has(row.id)).length;
      if (added) setUnread(count => count + added);
    }
    previousRows.current = new Set(visibleRows.map(row => row.id));
  }, [visibleRows, following, active]);

  return <section className={cn('flex min-h-0 min-w-0 flex-col bg-card', embedded ? 'h-full' : 'h-[60dvh]')} aria-label="运行动态" data-ui="runtime-events">
    <header className="flex shrink-0 flex-wrap items-center gap-2 border-b px-2 py-1">
      <label className="relative min-w-28 flex-1">
        <Funnel aria-hidden="true" className="absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input type="search" aria-label="筛选运行动态" placeholder="筛选事件或日志原文" value={search}
          className="h-6 border-transparent bg-muted pl-7 text-xs max-sm:h-8" onChange={event => { setSearch(event.target.value); setFollowing(true); }} />
      </label>
      <div className="flex gap-0.5" role="group" aria-label="显示事件">
        {modes.map(([id, label]) => <Button key={id} variant="ghost" size="sm" aria-pressed={mode === id}
          className="rounded-sm px-2 text-muted-foreground aria-pressed:bg-primary/10 aria-pressed:text-primary pointer-coarse:h-9"
          onClick={() => { setMode(id); setFollowing(true); }}>{label}</Button>)}
      </div>
    </header>
    <div ref={viewport} className="min-h-0 flex-1 overflow-auto overscroll-contain" role="region" aria-label="按时间排序的事件流" data-ui="event-list" tabIndex={0}
      onScroll={event => {
        const node = event.currentTarget;
        if (following && node.scrollHeight - node.scrollTop - node.clientHeight > 6) setFollowing(false);
      }}>
      {visibleRows.length ? <ol className="m-0 list-none p-0">{visibleRows.map(row => <ActivityEntry key={row.id} row={row} onInspect={() => setFollowing(false)} />)}</ol>
        : <p className="p-4 text-muted-foreground">{connection === 'loading-history' ? '正在加载运行事件…' : rows.length ? '没有匹配的事件。' : '暂无运行事件。'}</p>}
    </div>
    <footer className="flex min-h-8 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-t bg-background px-3 py-1 text-[11px] text-muted-foreground">
      <span className={cn('flex items-center gap-1.5', connection === 'connected' && 'text-pass-ink',
        (connection === 'reconnecting' || connection === 'history-error') && 'text-warn-ink')} role="status">
        <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />{connectionLabels[connection]}
      </span>
      <span>{visibleRows.length === rows.length ? rows.length : `${visibleRows.length} / ${rows.length}`} 条事件</span>
      {!finished && <span>{since}</span>}
      {connection === 'history-error' && <Button variant="ghost" size="sm" onClick={retryHistory}>重试</Button>}
      <div className="ml-auto" aria-live="polite">
        {(!finished || !following) && <Button variant={following ? 'ghost' : 'default'} size="sm"
          className={cn(following && 'text-primary')} aria-pressed={following && !finished}
          aria-label={following ? '暂停自动跟随' : unread ? `${unread} 条新事件，回到最新` : '回到最新'}
          onClick={() => setFollowing(!following)}>
          {following ? <ArrowDownToLine /> : <ArrowDown />}{following ? '自动跟随' : unread ? `${unread} 条新事件` : '回到最新'}
        </Button>}
      </div>
    </footer>
  </section>;
}
