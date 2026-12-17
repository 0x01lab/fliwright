import React from 'react';
import type { ExecutionAttempt, WorkerTimelineSpan, WorkerTimelineView } from '@fliwright/cloud-protocol';
import { RefreshCw } from 'lucide-react';
import { Button } from './components/ui/button.js';
import { RequestPhases } from './RequestPhases.js';
import { stageLabel } from './ui.js';
import { workerDuration, workerSpanLabel, workerSpanStatuses } from './worker-timeline-labels.js';

const qualities = { recording: '记录中', complete: '记录完整', partial: '记录不完整', not_recorded: '无记录' };
const verdicts = { passed: '测试通过', failed: '测试失败', skipped: '测试跳过', interrupted: '测试已中断', unknown: '测试结果待定' };
const reasons = { cancelled: '任务取消', timeout: '执行超时', shutdown: 'Worker 停止', process_exit: '执行进程退出', lease_lost: '租约失效' };
const issues: Record<string, string> = { storage_error: '本机记录写入失败', ipc_timeout: '进程间确认超时', capacity: '记录达到容量上限', delivery_error: '部分事件未获服务端确认', missing_events: '存在未收到的事件', open_spans: '部分阶段没有结束记录', truncated: '本机记录尾部截断' };

export function PhaseDetails({ span }: { span: WorkerTimelineSpan }) {
  const fields = [
    ['状态', workerSpanStatuses[span.status]],
    ['开始时间', new Date(span.startedAt).toLocaleString('zh-CN')],
    ['结束时间', span.endedAt && new Date(span.endedAt).toLocaleString('zh-CN')],
    ['开始偏移', workerDuration(span.startMs)],
    ['结束偏移', span.endMs !== undefined && workerDuration(span.endMs)],
    ['持续时间', span.durationMs !== undefined && workerDuration(span.durationMs)],
    ['事件序号', `#${span.startSeq}${span.endSeq ? ` → #${span.endSeq}` : ''}`],
    ['退出码', span.exitCode], ['停止原因', span.reason && reasons[span.reason]], ['测试结果', span.testVerdict && verdicts[span.testVerdict]], ['Run ID', span.runId],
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

export function WorkerExecutionTimeline({ timeline, attempt, error, reload, now, finished, selected, onSelect }: {
  timeline?: WorkerTimelineView;
  attempt?: ExecutionAttempt;
  error: string;
  reload: () => void;
  now: number;
  finished: boolean;
  selected?: WorkerTimelineSpan;
  onSelect: (span: WorkerTimelineSpan) => void;
}) {
  if (!timeline?.spans.length) {
    const message = error ? '无法加载阶段记录' : timeline?.expiredAt ? '阶段明细已过期。'
      : timeline?.quality === 'not_recorded' || (finished && !timeline && !attempt) ? '此执行没有 Worker 时间轴记录。'
      : stageLabel(attempt?.stage);
    return <section aria-label="执行时间轴">
      <h2 className="flex h-9 items-center border-b bg-background px-3 text-xs">执行时间轴</h2>
      <p className="px-3 py-2 text-muted-foreground">{message}</p>
      {error && <Button variant="ghost" onClick={reload}>重试</Button>}
    </section>;
  }
  const started = timeline.originAt ? Date.parse(timeline.originAt) : attempt?.assignedAt;
  const running = !finished && timeline.executionStatus === 'running';
  const elapsed = Math.max(timeline.observedOffsetMs ?? 0, running && started ? now - started : 0,
    ...timeline.spans.map(span => span.endMs ?? span.startMs));
  return <RequestPhases timeline={timeline} range={Math.max(1, elapsed)} selected={selected} onSelect={onSelect} />;
}

export function WorkerTimelineSummary({ timeline, attempt, reload }: {
  timeline: WorkerTimelineView;
  attempt?: ExecutionAttempt;
  reload: () => void;
}) {
  return <div className="grid gap-1 px-3 py-2" data-ui="worker-timeline-summary">
    <div className="flex flex-wrap items-center gap-x-3">
      <span>{timeline.executionStatus === 'running' ? 'Worker 执行中' : timeline.executionStatus === 'lost' ? 'Worker 已失联' : 'Worker 已结束'}</span>
      <span>{verdicts[timeline.testVerdict]}</span>
      <span>{qualities[timeline.quality]}</span>
      {timeline.lastReceivedAt !== undefined && <span>最后接收 {new Date(timeline.lastReceivedAt).toLocaleString('zh-CN')}</span>}
      <Button className="ml-auto" variant="ghost" size="icon-sm" aria-label="刷新 Worker 时间轴" onClick={reload}><RefreshCw /></Button>
    </div>
    {!attempt && <p className="wrap-anywhere">{timeline.workerId} / {timeline.slotId} · {timeline.deviceId} · {timeline.executionAttemptId}</p>}
    {timeline.issues.length > 0 && <p className="text-warn-ink">{timeline.issues.map(issue => issues[issue] ?? issue).join('；')}</p>}
  </div>;
}
