import type { ExecutionAttempt, WorkerTimelineSpan, WorkerTimelineView } from '@fliwright/cloud-protocol';
import { stageLabel } from './ui.js';
import type { RequestEvent } from './useRequestEvents.js';
import { workerMilestoneLabels, workerSpanLabel } from './worker-timeline-labels.js';

export interface ActivityRow {
  id: string;
  at: number;
  label: string;
  source: string;
  kind: 'phase' | 'log' | 'milestone' | 'result';
  tone?: 'success' | 'failure' | 'warning';
  detail?: string;
  spanId?: string;
}

function commandMessage(raw: string) {
  const line = raw.replace(/^\[commands\.log\]\s*/, '').trim();
  if (/^[a-f0-9]{40}$/.test(line)) return `校验项目提交 ${line.slice(0, 8)}`;
  if (line.includes('isTerminal=YES') && line.includes('Finished')) return '设备启动完成';
  if (line.includes('The following plugins do not support Swift Package Manager')) return '部分插件不支持 Swift Package Manager';
  if (line.includes('Using the Impeller rendering backend')) return '启用 Impeller 渲染引擎';
  if (line.includes('"event":"vm.verification"') && line.includes('"status":"ok"')) return 'VM 连接验证通过';
  if (line.includes('"event":"app.progress"') && line.includes('"finished":true') && !line.includes('"message"')) return 'Flutter 构建步骤完成';
  const launch = line.match(/Launching .*? on (.*?) in (debug|profile|release) mode/);
  if (launch) return `在 ${launch[1]} 上启动应用 (${launch[2]})`;
  const progress = Array.from(raw.matchAll(/"message"\s*:\s*"([^"]+)"/g)).at(-1)?.[1];
  const lines = line.split('\n').map(item => item.trim()).filter(Boolean);
  const summary = progress ?? lines.find(item => item.startsWith('flutter: '))?.slice(9) ?? lines[0];
  if (!summary) return 'Worker 日志';
  if (summary.startsWith('Running Xcode build')) return '开始 Xcode 构建';
  if (summary.startsWith('Running pod install')) return '安装 CocoaPods 依赖';
  if (summary.startsWith('Resolving dependencies')) return '解析项目依赖';
  if (summary.startsWith('Monitoring boot status')) return '等待测试设备启动';
  return summary.length > 180 ? `${summary.slice(0, 180)}…` : summary;
}

const verdicts: Record<string, string> = {
  passed: '测试通过', failed: '测试失败', skipped: '测试跳过', interrupted: '测试已中断', unknown: '测试结果待定',
};
const finalStates: Record<string, string> = {
  completed: '任务已结束', cancelled: '任务已取消', infrastructure_failed: '执行异常',
};

export function eventsForAttempt(events: RequestEvent[], attempts: ExecutionAttempt[], attemptId?: string) {
  if (!attemptId) return events;
  const index = attempts.findIndex(item => item.attemptId === attemptId);
  const attempt = attempts[index];
  const next = attempts[index + 1];
  return events.filter(({ data, at }) => {
    if (data.attemptId) return data.attemptId === attemptId;
    if (!attempt) return attempts.length === 0;
    return (index === 0 || at >= (attempt.assignedAt ?? 0)) && at < (next?.assignedAt ?? Infinity);
  });
}

export function requestActivity(events: RequestEvent[], timeline?: WorkerTimelineView): ActivityRow[] {
  const spans = timeline?.spans ?? [];
  const verdictsByAttempt = new Set(events.filter(event => event.kind === 'test-result').map(event => event.data.attemptId));
  const hasCleanupError = spans.some(span => span.phase === 'device.reset.after' && span.status === 'failed');
  const hasPublishError = spans.some(span => span.phase === 'report.publish' && span.status === 'failed');
  // The scheduler tracks broad state changes. Recorded Worker spans supply the phase tree.
  const rows = events.filter(event => event.kind !== 'stage' || !spans.length).map(({ seq, at, kind, data }): ActivityRow => {
    const row: ActivityRow = { id: `request-${seq}`, at, label: kind, source: '调度', kind: 'phase' };
    const verdict = verdicts[String(data.verdict)];
    switch (kind) {
      case 'log': {
        const detail = typeof data.text === 'string' ? data.text : '';
        const origin = timeline?.originAt && Date.parse(timeline.originAt);
        const recorded = origin && typeof data.offsetMs === 'number' ? origin + data.offsetMs : at;
        return { ...row, at: recorded, kind: 'log', source: '日志', label: commandMessage(detail), detail };
      }
      case 'submitted': return { ...row, label: '收到测试任务' };
      case 'assigned': return { ...row, label: data.workerId ? `分配至 ${data.workerId}` : '已分配 Worker' };
      case 'stage': return { ...row, label: stageLabel(String(data.stage)), source: '调度阶段' };
      case 'manual-rerun': return { ...row, label: '重新运行任务' };
      case 'cancelled-requested': return { ...row, label: data.state === 'cancelled' ? '任务已取消' : '已请求取消任务', tone: 'warning' };
      case 'lease-lost': return { ...row, label: 'Worker 执行租约失效', tone: 'warning' };
      case 'superseded': return { ...row, label: '已被新提交替代' };
      case 'report-published': return { ...row, label: '测试报告已发布', kind: 'result', source: '报告', tone: 'success' };
      case 'test-result': return {
        ...row, label: verdict ?? '收到测试结果', kind: 'result', source: '测试结果',
        tone: data.verdict === 'passed' ? 'success' : data.verdict === 'failed' ? 'failure' : undefined,
      };
      case 'finished': return {
        ...row, label: [finalStates[String(data.state)] ?? '任务已结束', !verdictsByAttempt.has(data.attemptId) && verdict, !hasCleanupError && data.cleanup === 'failed' && '设备清理失败',
          !hasPublishError && data.publication === 'publish_failed' && '报告发布失败'].filter(Boolean).join(' · '), kind: 'result',
        tone: data.state === 'infrastructure_failed' || data.verdict === 'failed' ? 'failure'
          : (!hasCleanupError && data.cleanup === 'failed') || (!hasPublishError && data.publication === 'publish_failed') ? 'warning' : undefined,
      };
      default: return { ...row, detail: JSON.stringify(data, null, 2) };
    }
  });
  if (timeline) {
    const prefix = `worker-${timeline.executionAttemptId}`;
    for (const span of spans) {
      if (span.status !== 'failed' && span.status !== 'interrupted') continue;
      if (span.parentSpanId && spans.some(parent => parent.id === span.parentSpanId && parent.status === span.status)) continue;
      rows.push({
        id: `${prefix}-${span.id}-error`, at: Date.parse(span.endedAt ?? span.startedAt), spanId: span.id,
        label: `${workerSpanLabel(span)}${span.status === 'failed' ? '失败' : '中断'}`,
        source: '异常', kind: 'phase', tone: 'failure', detail: span.error?.message,
      });
    }
    for (const milestone of timeline.milestones) rows.push({
      id: `${prefix}-milestone-${milestone.seq}`, at: Date.parse(milestone.recordedAt), spanId: milestone.spanId,
      label: workerMilestoneLabels[milestone.name], source: '里程碑', kind: 'milestone',
    });
  }
  return rows.sort((a, b) => a.at - b.at);
}

export function inPhase(row: ActivityRow, span: WorkerTimelineSpan, timeline: WorkerTimelineView) {
  if (row.spanId) return row.spanId === span.id || timeline.spans.some(child => child.id === row.spanId && child.parentSpanId === span.id);
  const start = Date.parse(span.startedAt);
  const end = span.endedAt ? Date.parse(span.endedAt) : timeline.finishedAt ?? Infinity;
  return row.at >= start && row.at <= end;
}
