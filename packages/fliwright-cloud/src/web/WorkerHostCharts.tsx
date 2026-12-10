import React, { useEffect, useState } from 'react';
import { Area, AreaChart, Pie, PieChart, Tooltip, XAxis, YAxis } from 'recharts';
import type { WorkerStatusResponse } from '../catalog-scan-status.js';
import { ChartContainer } from './components/ui/chart.js';

export const workerChartColors = {
  healthy: 'var(--pass)',
  neutral: 'var(--muted-foreground)',
  active: 'var(--chart-2)',
  warning: 'var(--warn)',
  failed: 'var(--destructive)',
};

type StatusSegment = { label: string; count: number; color: string };
const shareFormat = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 });

export function WorkerStatusChart({ title, segments, empty }: {
  title: string;
  segments?: StatusSegment[];
  empty: string;
}) {
  const total = segments?.reduce((sum, segment) => sum + segment.count, 0) ?? 0;
  const slices = segments?.filter(segment => segment.count > 0)
    .map(({ label, count, color }) => ({ label, count, fill: color }));

  return <figure className="grid min-w-0 content-start gap-2">
    <figcaption className="font-medium">{title}</figcaption>
    {segments && total > 0 ? <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div className="relative size-24 shrink-0">
        <ChartContainer className="size-full" aria-hidden="true">
          <PieChart accessibilityLayer={false}>
            <Pie data={slices} nameKey="label" dataKey="count" innerRadius="62%" outerRadius="100%"
              startAngle={90} endAngle={-270} stroke="none" isAnimationActive={false} />
          </PieChart>
        </ChartContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-[10px] text-muted-foreground">总数</span>
          <strong className="text-sm leading-tight font-semibold tabular-nums">{total}</strong>
        </div>
      </div>
      <ul className="grid min-w-28 max-w-52 flex-1 gap-1.5 text-muted-foreground">
        {segments.map(({ label, count, color }) => <li key={label} className="flex items-center gap-1.5 tabular-nums">
          <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />
          <span>{label}</span>
          <span className="ml-auto shrink-0 whitespace-nowrap"><strong className="font-medium text-foreground">{count}</strong> <span className="inline-block min-w-[4ch] text-right">{shareFormat.format(count / total)}</span></span>
        </li>)}
      </ul>
    </div> : <p className="text-muted-foreground">{empty}</p>}
  </figure>;
}

type Service = NonNullable<WorkerStatusResponse['service']>;
type ProcessSample = { at: number; memory: number; latency: number };

function ProcessMetric({ label, unit, color, metric, samples }: {
  label: string;
  unit: string;
  color: string;
  metric: 'memory' | 'latency';
  samples: ProcessSample[];
}) {
  const latest = samples.at(-1)!;
  const format = (value: number) => value.toFixed(metric === 'memory' ? 1 : 0);
  return <div className="grid min-w-0 content-start gap-1.5 rounded-md bg-muted/45 p-2.5">
    <span className="text-muted-foreground">{label}</span>
    <strong className="text-base font-semibold tabular-nums">{format(latest[metric])} <span className="text-xs font-medium text-muted-foreground">{unit}</span></strong>
    {samples.length > 1 && <ChartContainer className="h-12" role="group" aria-label={`${label}最近 ${samples.length} 次上报趋势`}>
      <AreaChart data={samples} margin={{ top: 3, right: 3, bottom: 3, left: 3 }}>
        <XAxis dataKey="at" type="number" domain={['dataMin', 'dataMax']} hide />
        <YAxis type="number" domain={[0, 'auto']} hide />
        <Area dataKey={metric} name={label} stroke={color} fill={color} fillOpacity={0.16} strokeWidth={1.5} activeDot={{ r: 3 }} isAnimationActive={false} />
        <Tooltip cursor={{ stroke: 'var(--border)' }}
          labelFormatter={at => new Date(Number(at)).toLocaleTimeString('zh-CN')}
          formatter={value => `${format(Number(value))} ${unit}`}
          contentStyle={{ background: 'var(--popover)', color: 'var(--popover-foreground)', border: '1px solid var(--border)', borderRadius: 6 }} />
      </AreaChart>
    </ChartContainer>}
  </div>;
}

export function WorkerProcessCharts({ service }: { service: Service & { process: NonNullable<Service['process']> } }) {
  const { receivedAt, process: { rssBytes, eventLoopLagMs } } = service;
  const memory = rssBytes / 1024 ** 2;
  const [history, setHistory] = useState<ProcessSample[]>([]);
  useEffect(() => {
    setHistory(previous => {
      const latest = previous.at(-1);
      if (latest && receivedAt <= latest.at) return previous;
      return [...previous.slice(-29), { at: receivedAt, memory, latency: eventLoopLagMs }];
    });
  }, [receivedAt, memory, eventLoopLagMs]);
  const samples = history.length ? history : [{ at: receivedAt, memory, latency: eventLoopLagMs }];
  return <div className="grid min-w-0 grid-cols-2 gap-2">
    <ProcessMetric label="进程内存" unit="MiB" metric="memory" color="var(--chart-1)" samples={samples} />
    <ProcessMetric label="事件循环延迟" unit="ms" metric="latency" color="var(--chart-2)" samples={samples} />
  </div>;
}
