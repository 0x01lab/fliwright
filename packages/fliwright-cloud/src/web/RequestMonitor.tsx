import React, { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { ExecutionAttempt, WorkerTimelineSpan, WorkerTimelineView } from '@fliwright/cloud-protocol';
import { Activity, Info, Timer } from 'lucide-react';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from './components/ui/resizable.js';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './components/ui/tabs.js';
import { useResource } from './query.js';
import { eventsForAttempt, inPhase, requestActivity } from './request-activity.js';
import { timerLabel } from './RequestPhases.js';
import { RequestActivity } from './RequestActivity.js';
import { useRequestEvents } from './useRequestEvents.js';
import { PhaseDetails, WorkerExecutionTimeline, WorkerTimelineSummary } from './WorkerExecutionTimeline.js';

function useRunClock(running: boolean) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  return now;
}

export function RequestElapsed({ assignedAt, finishedAt, finished }: {
  assignedAt?: number;
  finishedAt?: number;
  finished: boolean;
}) {
  const now = useRunClock(!finished && assignedAt !== undefined);
  const end = finished ? finishedAt : now;
  return assignedAt !== undefined && end !== undefined ? (
    <span className="font-mono text-lg leading-none font-semibold tabular-nums" title="执行耗时">{timerLabel(end - assignedAt)}</span>
  ) : null;
}

export function RequestMonitor({ requestId, attempts, attemptId, finished, info, active = true }: {
  requestId: string;
  attempts: ExecutionAttempt[];
  attemptId?: string;
  active?: boolean;
  finished: boolean;
  info: ReactNode;
}) {
  const activity = useRequestEvents(requestId, finished);
  const now = useRunClock(!finished);
  const [panel, setPanel] = useState('events');
  const [selection, setSelection] = useState<{ attemptId: string; spanId: string }>();
  const attempt = attempts.find(item => item.attemptId === attemptId);
  const timelinePath = `/api/requests/${encodeURIComponent(requestId)}/attempts/${encodeURIComponent(attemptId ?? '')}/worker-timeline`;
  const { data: timeline, error, reload } = useResource<WorkerTimelineView>(timelinePath, 0, !!attemptId);
  const revision = attempt?.workerTimeline?.revision;
  useEffect(() => {
    if (attemptId) void reload();
  }, [attemptId, finished, revision, reload]);
  const rows = useMemo(() => requestActivity(eventsForAttempt(activity.events, attempts, attemptId), timeline), [activity.events, attempts, attemptId, timeline]);
  const selected = selection && selection.attemptId === attemptId
    ? timeline?.spans.find(span => span.id === selection.spanId) : undefined;
  const filtered = useMemo(() => selected && timeline ? rows.filter(row => inPhase(row, selected, timeline) && !(row.spanId === selected.id && row.tone === 'failure')) : rows, [rows, timeline, selected]);
  const currentPanel = panel === 'phase' && !selected ? 'events' : panel;
  const onSelect = (span: WorkerTimelineSpan) => {
    if (attemptId) setSelection({ attemptId, spanId: span.id });
    setPanel('phase');
  };
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-card" data-ui="request-monitor">
    <ResizablePanelGroup direction="horizontal" className="max-md:flex-col!">
      <ResizablePanel order={1} defaultSize={40} minSize={30} maxSize={65} className="min-w-[21rem] max-md:min-w-0 max-md:flex-[0_0_32%]!">
        <WorkerExecutionTimeline key={attemptId} timeline={timeline} attempt={attempt} error={error} reload={reload}
          now={now} finished={finished} selected={selected} onSelect={onSelect} />
      </ResizablePanel>
      <ResizableHandle aria-label="调整时间轴宽度" className="max-md:hidden" />
      <ResizablePanel order={2} minSize={35} className="max-md:flex-1! max-md:border-t">
        <Tabs value={currentPanel} onValueChange={setPanel} className="flex h-full min-w-0 flex-col">
          <TabsList aria-label="执行检查器" className="h-9 w-full shrink-0 justify-start gap-0.5 rounded-none border-b bg-background px-2 [&_button]:rounded-sm [&_button]:px-2 [&_button]:data-[state=active]:bg-primary/10 [&_button]:data-[state=active]:text-primary [&_svg]:size-3.5 max-sm:[&_svg]:hidden">
            <TabsTrigger value="events"><Activity />运行动态</TabsTrigger>
            <TabsTrigger value="phase" disabled={!selected}><Timer />阶段详情</TabsTrigger>
            <TabsTrigger value="info"><Info />运行信息</TabsTrigger>
          </TabsList>
          <TabsContent forceMount value="events" className="mt-0 min-h-0 flex-1 data-[state=inactive]:hidden">
            <RequestActivity key={attemptId} {...activity} rows={rows} now={now} finished={finished || !!attempt?.finishedAt} active={active && currentPanel === 'events'} />
          </TabsContent>
          {selected && timeline && <TabsContent value="phase" className="mt-0 flex min-h-0 flex-1 flex-col overflow-auto data-[state=inactive]:hidden">
            <PhaseDetails span={selected} />
            <h3 className="border-y bg-background px-3 py-1.5 text-xs">同期事件</h3>
            {filtered.length || selected.status === 'running' ? <div className="min-h-52 flex-1">
              <RequestActivity key={`${attemptId}-${selected.id}`} {...activity} rows={filtered} now={now} finished={selected.status !== 'running' || finished} active={active} />
            </div> : <p className="p-3 text-muted-foreground">此阶段没有同期事件。</p>}
          </TabsContent>}
          <TabsContent value="info" className="mt-0 min-h-0 flex-1 overflow-auto">
            {timeline && <WorkerTimelineSummary timeline={timeline} attempt={attempt} reload={reload} />}
            {info}
          </TabsContent>
        </Tabs>
      </ResizablePanel>
    </ResizablePanelGroup>
  </div>;
}
