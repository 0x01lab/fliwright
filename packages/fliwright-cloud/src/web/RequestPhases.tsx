import React, { useState } from 'react';
import type { WorkerTimelineSpan, WorkerTimelineView } from '@fliwright/cloud-protocol';
import { ChevronRight, CircleAlert, LoaderCircle } from 'lucide-react';
import { Button } from './components/ui/button.js';
import { cn } from './lib/utils.js';
import { ResultIcon } from './ui.js';
import { workerDuration, workerMilestoneLabels, workerSpanLabel, workerSpanStatuses } from './worker-timeline-labels.js';

export function timerLabel(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const pad = (value: number) => String(value).padStart(2, '0');
  return hours ? `${hours}:${pad(minutes % 60)}:${pad(seconds % 60)}` : `${pad(minutes)}:${pad(seconds % 60)}`;
}

function duration(span: WorkerTimelineSpan, elapsed: number) {
  const ms = span.durationMs ?? (span.status === 'running' ? Math.max(0, elapsed - span.startMs) : undefined);
  if (ms === undefined) return '—';
  return ms >= 60000 ? timerLabel(ms) : workerDuration(ms);
}

function phaseGroups(spans: WorkerTimelineSpan[]) {
  const groups: WorkerTimelineSpan[][] = [];
  for (const span of spans) {
    if (span.parentSpanId) continue;
    const last = groups.at(-1);
    if (last && workerSpanLabel(last[0]) === workerSpanLabel(span)) last.push(span);
    else groups.push([span]);
  }
  return groups;
}

function statusIcon(status: WorkerTimelineSpan['status']) {
  if (status === 'succeeded' || status === 'failed') {
    return <ResultIcon status={status === 'succeeded' ? 'passed' : 'failed'} className="size-3.5 [&_svg]:size-2.5" />;
  }
  if (status === 'running') return <LoaderCircle className="size-3.5 shrink-0 text-primary motion-safe:animate-spin" />;
  return <CircleAlert className="size-3.5 shrink-0 text-warn-ink" />;
}

type PhaseProps = {
  timeline: WorkerTimelineView;
  range: number;
  selected?: WorkerTimelineSpan;
  onSelect: (span: WorkerTimelineSpan) => void;
};

function PhaseRow({ span, label, timeline, range, selected, onSelect, toggle, expanded, child }: PhaseProps & {
  span: WorkerTimelineSpan;
  label: string;
  toggle?: () => void;
  expanded?: boolean;
  child?: boolean;
}) {
  const end = span.endMs ?? (span.status === 'running' ? range : span.startMs);
  const time = duration(span, range);
  const active = selected?.id === span.id;
  const status = workerSpanStatuses[span.status];
  return <div className={cn('relative flex items-center even:bg-muted/40 hover:bg-accent', active && 'bg-primary/10! text-primary')}>
    {toggle && <Button variant="ghost" size="icon-sm" aria-expanded={expanded} aria-label={`${expanded ? '收起' : '展开'}${label}`} className="absolute left-0 z-[1]" onClick={toggle}>
      <ChevronRight className={cn(expanded && 'rotate-90')} />
    </Button>}
    <button type="button" className="grid min-h-8 w-full grid-cols-[var(--phase-width)_minmax(0,1fr)] items-stretch text-left pointer-coarse:min-h-9"
      aria-pressed={active} aria-label={`${label}，${status}`} title={`${label} · ${status} · ${time}`} onClick={() => onSelect(span)}>
      <span className={cn('flex min-w-0 items-center gap-2 border-r pr-2 pl-6', child && 'pl-10 text-muted-foreground')}>
        {statusIcon(span.status)}
        <span className={cn('truncate', span.status === 'failed' && 'text-fail-ink', span.status === 'running' && 'font-semibold text-primary')}>{label}</span>
        <span className="ml-auto shrink-0 font-mono text-[11px] text-muted-foreground">{time}</span>
      </span>
      <span className="relative mr-3 ml-2 min-w-0">
        <span className={cn('absolute top-1/2 h-2 min-w-[3px] -translate-y-1/2 rounded-sm bg-primary/60',
          child && 'h-1.5 bg-muted-foreground/60', (active || span.status === 'running') && 'bg-primary', span.status === 'failed' && 'bg-destructive')}
          style={{ left: `${span.startMs / range * 100}%`, width: `${Math.max(0, end - span.startMs) / range * 100}%` }} />
        {timeline.milestones.filter(item => item.spanId === span.id).map(mark => <span key={mark.seq}
          title={`${workerMilestoneLabels[mark.name]} · ${workerDuration(mark.offsetMs)}`}
          className="absolute top-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rotate-45 bg-foreground"
          style={{ left: `${mark.offsetMs / range * 100}%` }} />)}
      </span>
    </button>
  </div>;
}

function PhaseGroup({ group, ...props }: PhaseProps & { group: WorkerTimelineSpan[] }) {
  const [open, setOpen] = useState(false);
  const first = group[0];
  const children = props.timeline.spans.filter(item => item.parentSpanId === first.id);
  const label = workerSpanLabel(first);
  const more = group.slice(1);
  return <>
    <PhaseRow {...props} span={first} label={more.length ? `${label} · 1/${group.length}` : label}
      expanded={open} toggle={children.length || more.length ? () => setOpen(!open) : undefined} />
    {open && children.map(child => <PhaseRow key={child.id} {...props} span={child} label={workerSpanLabel(child)} child />)}
    {open && more.map((span, index) => <PhaseRow key={span.id} {...props} span={span} label={`${label} · ${index + 2}/${group.length}`} child />)}
  </>;
}

export function RequestPhases(props: PhaseProps) {
  const { timeline, range } = props;
  const ticks = Array.from({ length: 3 }, (_, index) => index / 2);
  return <section className="@container relative h-full overflow-auto overscroll-contain bg-card [--phase-width:min(14rem,60%)]" aria-label="执行时间轴" data-ui="request-phases">
    <header className="sticky top-0 z-10 grid h-9 grid-cols-[var(--phase-width)_minmax(0,1fr)] items-stretch border-b bg-background text-[11px] text-muted-foreground">
      <div className="flex items-center justify-between border-r pr-2 pl-3"><h2 className="text-xs text-foreground">执行时间轴</h2>耗时</div>
      <div className="relative mr-3 ml-2 font-mono tabular-nums">
        {ticks.map((fraction, index) => <span key={index} style={{ left: `${fraction * 100}%` }}
          className={cn('absolute top-1/2 -translate-y-1/2 whitespace-nowrap', index === 2 ? '-translate-x-full' : index > 0 && '-translate-x-1/2', index === 1 && '@max-[25rem]:hidden')}>
          {range < 8000 ? `${Math.round(range * fraction)} ms` : timerLabel(range * fraction)}
        </span>)}
      </div>
    </header>
    <div className="relative">
      <div className="pointer-events-none absolute inset-y-0 right-3 left-[calc(var(--phase-width)+0.5rem)]">
        {ticks.slice(1, -1).map(fraction => <span key={fraction} style={{ left: `${fraction * 100}%` }} className="absolute inset-y-0 w-px bg-border/60" />)}
      </div>
      {phaseGroups(timeline.spans).map(group => <PhaseGroup key={group[0].id} group={group} {...props} />)}
    </div>
  </section>;
}
