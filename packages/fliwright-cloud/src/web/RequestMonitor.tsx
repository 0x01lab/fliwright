import React, { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { ExecutionAttempt, WorkerTimelineSpan, WorkerTimelineView } from '@fliwright/cloud-protocol';
import { Activity, Info, Timer } from 'lucide-react';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from './components/ui/resizable.js';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './components/ui/tabs.js';
import { useResource } from './query.js';
import { stageLabel } from './ui.js';
import { eventsForAttempt, inPhase, requestActivity } from './request-activity.js';
import { RequestPhases, timerLabel } from './RequestPhases.js';
import { RequestActivity } from './RequestActivity.js';
import { useRequestEvents } from './useRequestEvents.js';
import { workerDuration, workerSpanLabel, workerSpanStatuses } from './worker-timeline-labels.js';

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

function PhaseDetails({ span }: { span: WorkerTimelineSpan }) {
  const fields = [
    ['状态', workerSpanStatuses[span.status]],
    ['开始时间', new Date(span.startedAt).toLocaleString('zh-CN')],
    ['结束时间', span.endedAt && new Date(span.endedAt).toLocaleString('zh-CN')],
    ['开始偏移', workerDuration(span.startMs)],
    ['持续时间', span.durationMs !== undefined && workerDuration(span.durationMs)],
    ['事件序号', `#${span.startSeq}${span.endSeq ? ` → #${span.endSeq}` : ''}`],
    ['退出码', span.exitCode], ['停止原因', span.reason], ['测试结果', span.testVerdict], ['Run ID', span.runId],
  ] as const;
  return <div className="text-xs">
    <h3 className="border-b bg-muted/50 px-3 py-2">{workerSpanLabel(span)}</h3>
    {span.error && <p role="alert" className="bg-fail-bg px-3 py-2 text-fail-ink">{span.error.code} · {span.error.message}</p>}
    <dl className="grid grid-cols-[minmax(7rem,22%)_1fr] gap-y-2 p-3">
      {fields.map(([label, value]) => value !== undefined && value !== false && <React.Fragment key={label}>
        <dt className="text-muted-foreground">{label}</dt><dd className="wrap-anywhere">{value}</dd>
      </React.Fragment>)}
    </dl>
  </div>;
}

export function RequestMonitor({ requestId, attempts, attempt, finished, info }: {
  requestId: string;
  attempts: ExecutionAttempt[];
  attempt?: ExecutionAttempt;
  finished: boolean;
  info: ReactNode;
}) {
  const activity = useRequestEvents(requestId, finished);
  const now = useRunClock(!finished);
  const [panel, setPanel] = useState('events');
  const [selection, setSelection] = useState<{ attemptId: string; spanId: string }>();
  const attemptId = attempt?.attemptId;
  const timelinePath = `/api/requests/${encodeURIComponent(requestId)}/attempts/${encodeURIComponent(attemptId ?? '')}/worker-timeline`;
  const { data: timeline, error, reload } = useResource<WorkerTimelineView>(timelinePath, 0, !!attemptId);
  const revision = attempt?.workerTimeline?.revision;
  useEffect(() => {
    if (attemptId) void reload();
  }, [attemptId, finished, revision, reload]);
  const rows = useMemo(() => requestActivity(eventsForAttempt(activity.events, attempts, attempt), timeline), [activity.events, attempts, attempt, timeline]);
  const selected = selection && selection.attemptId === attemptId
    ? timeline?.spans.find(span => span.id === selection.spanId) : undefined;
  const filtered = useMemo(() => selected && timeline ? rows.filter(row => inPhase(row, selected, timeline) && !(row.spanId === selected.id && row.tone === 'failure')) : rows, [rows, timeline, selected]);
  const started = timeline?.originAt ? Date.parse(timeline.originAt) : attempt?.assignedAt;
  const running = !finished && timeline?.executionStatus === 'running';
  const elapsed = Math.max(timeline?.observedOffsetMs ?? 0, running && started ? now - started : 0,
    ...timeline?.spans.map(span => span.endMs ?? span.startMs) ?? []);
  const hasPhases = !!timeline?.spans.length;
  const currentPanel = panel === 'phase' && !selected ? 'events' : panel;
  const onSelect = (span: WorkerTimelineSpan) => {
    if (attemptId) setSelection({ attemptId, spanId: span.id });
    setPanel('phase');
  };
  const empty = error ? '无法加载阶段记录' : timeline?.expiredAt ? '阶段记录已过期' : attempt ? stageLabel(attempt.stage) : stageLabel();
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col border-t bg-card" data-ui="request-monitor">
    <ResizablePanelGroup direction="horizontal" className="max-md:flex-col!">
      <ResizablePanel order={1} defaultSize={40} minSize={30} maxSize={65} className="min-w-[21rem] max-md:min-w-0 max-md:flex-[0_0_32%]!">
        {hasPhases ? <RequestPhases key={attemptId} timeline={timeline} range={Math.max(1, elapsed)} selected={selected} onSelect={onSelect} />
          : <section aria-label="执行时间轴"><h2 className="flex h-9 items-center border-b bg-background px-3 text-xs">执行时间轴</h2>
            <p className="px-3 py-2 text-muted-foreground">{empty}</p></section>}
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
            <RequestActivity key={attemptId} {...activity} rows={rows} now={now} finished={finished || !!attempt?.finishedAt} embedded active={currentPanel === 'events'} />
          </TabsContent>
          {selected && timeline && <TabsContent value="phase" className="mt-0 flex min-h-0 flex-1 flex-col overflow-auto data-[state=inactive]:hidden">
            <PhaseDetails span={selected} />
            <h3 className="border-y bg-background px-3 py-1.5 text-xs">同期事件</h3>
            {filtered.length || selected.status === 'running' ? <div className="min-h-52 flex-1">
              <RequestActivity key={`${attemptId}-${selected.id}`} {...activity} rows={filtered} now={now} finished={selected.status !== 'running' || finished} embedded />
            </div> : <p className="p-3 text-muted-foreground">此阶段没有同期事件。</p>}
          </TabsContent>}
          <TabsContent value="info" className="mt-0 min-h-0 flex-1 overflow-auto">{info}</TabsContent>
        </Tabs>
      </ResizablePanel>
    </ResizablePanelGroup>
  </div>;
}

export function ReportRequestActivity({ requestId, finished }: { requestId: string; finished: boolean }) {
  const activity = useRequestEvents(requestId, finished);
  const rows = useMemo(() => requestActivity(activity.events), [activity.events]);
  return <RequestActivity {...activity} rows={rows} now={useRunClock(!finished)} finished={finished} />;
}
