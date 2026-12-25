import React, { useLayoutEffect, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import type { BoardDepth, DailyRunActivity, TestColumn } from '../request-board.js';
import { runHistoryDestination } from './ProjectNavigation.js';
import { useResource } from './query.js';

const lanes = [
  ['passed', '通过'], ['failed', '失败'], ['running', '执行中'], ['pending', '排队中'], ['other', '其他'],
] as const satisfies readonly (readonly [TestColumn, string])[];

const activityTitle = '近一年任务提交';
const weekdays = [[1, '一'], [3, '三'], [5, '五']] as const;
const dayOffsets = new Map([['ArrowLeft', -7], ['ArrowRight', 7], ['ArrowUp', -1], ['ArrowDown', 1]]);
const activityLevels = ['0 项', '1 项', '2–3 项', '4–7 项', '8 项及以上'];

function taskCount(totals: BoardDepth) {
  return lanes.reduce((count, [lane]) => count + totals[lane], 0);
}

function statusSummary(totals: BoardDepth) {
  return lanes.filter(([lane]) => totals[lane] > 0).map(([lane, label]) => `${label} ${totals[lane]}`).join(' · ');
}

function Segments({ totals }: { totals: BoardDepth }) {
  return lanes.map(([lane]) => totals[lane] > 0 && <span key={lane} data-lane={lane} style={{ flexGrow: totals[lane] }} />);
}

function ActivityCalendar({ days }: { days: DailyRunActivity[] }) {
  const scrollArea = useRef<HTMLDivElement>(null);
  const [day, setDay] = useState<string>();
  const [hoveredDay, setHoveredDay] = useState<string>();
  const firstWeekday = new Date(days[0].day).getUTCDay();
  const weekCount = Math.ceil((firstWeekday + days.length) / 7);
  const selected = days.find(item => item.day === day)
    ?? days.filter(item => taskCount(item.totals) > 0).at(-1) ?? days[days.length - 1];
  const inspected = days.find(item => item.day === hoveredDay) ?? selected;
  const detail = statusSummary(inspected.totals);

  useLayoutEffect(() => {
    const area = scrollArea.current;
    if (area) area.scrollLeft = area.scrollWidth;
  }, []);

  return <>
    <div className="overview-activity-scroll" ref={scrollArea}>
      <div className="overview-activity-calendar" role="group" aria-label="任务提交日历，使用方向键浏览日期"
        style={{ gridTemplateColumns: `1.5em repeat(${weekCount}, minmax(var(--activity-cell-min), 1fr))` }}
        onPointerLeave={() => setHoveredDay(undefined)}>
        {weekdays.map(([weekday, label]) => <span className="overview-activity-weekday" key={weekday} aria-hidden="true"
          style={{ gridRow: weekday + 2 }}>{label}</span>)}
        {days.map((item, index) => {
          const slot = firstWeekday + index;
          const week = Math.floor(slot / 7);
          const weekday = slot % 7;
          const count = taskCount(item.totals);
          const level = count === 0 ? 0 : Math.min(4, 1 + Math.floor(Math.log2(count)));
          const current = item.day === selected.day;
          const label = count ? `，${statusSummary(item.totals)}` : '';
          const showMonth = index === 0 || item.day.endsWith('-01');
          const selectDay = () => {
            setDay(item.day);
            setHoveredDay(undefined);
          };
          return <React.Fragment key={item.day}>
            {showMonth && <span className="overview-activity-month" aria-hidden="true"
              style={{ gridColumn: `${week + 2} / span ${Math.min(3, weekCount - week)}`, justifySelf: week + 1 === weekCount ? 'end' : 'start' }}>
              {Number(item.day.slice(5, 7))}月
            </span>}
            <button type="button" className="overview-activity-day" data-date={item.day} data-level={level}
              tabIndex={current ? 0 : -1} aria-pressed={current}
              aria-label={`${item.day}，${count} 项任务${label}`}
              style={{ gridColumn: week + 2, gridRow: weekday + 2 }}
              onPointerEnter={event => { if (event.pointerType === 'mouse') setHoveredDay(item.day); }}
              onFocus={selectDay} onClick={selectDay}
              onKeyDown={event => {
                const offset = dayOffsets.get(event.key);
                if (offset === undefined) return;
                event.preventDefault();
                const next = days[index + offset];
                if (next) scrollArea.current?.querySelector<HTMLButtonElement>(`[data-date="${next.day}"]`)?.focus();
              }} />
          </React.Fragment>;
        })}
      </div>
    </div>
    <div className="overview-activity-footer">
      <p className="overview-chart-detail">{inspected.day} · {taskCount(inspected.totals)} 项{detail && ` · ${detail}`}</p>
      <div className="overview-activity-legend" role="img" aria-label={`提交量色阶，${activityLevels.join('、')}`}>
        <span>少</span>
        {activityLevels.map((label, level) => <span key={label} data-level={level} title={label} />)}
        <span>多</span>
      </div>
    </div>
  </>;
}

function RunActivity({ projectId }: { projectId?: string }) {
  const query = projectId ? `?${new URLSearchParams({ projectId })}` : '';
  const { data, error, reload } = useResource<DailyRunActivity[]>(`/api/overview/run-activity${query}`, 15000);
  return <section className="overview-chart" aria-label={activityTitle}>
    <div className="overview-chart-heading"><h2>{activityTitle}</h2><span>按 UTC 日期</span></div>
    {data?.length ? <ActivityCalendar days={data} /> : error ? <ChartMessage error={error} reload={reload} />
      : <p className="overview-chart-detail" role="status">正在加载任务趋势…</p>}
  </section>;
}

function RunStatus({ projectId }: { projectId?: string }) {
  const query = projectId ? `?${new URLSearchParams({ projectId })}` : '';
  const { data, error, reload } = useResource<BoardDepth>(`/api/board/totals${query}`, 3000);
  const total = data ? taskCount(data) : 0;
  return <section className="overview-chart" aria-label="累计任务状态">
    <div className="overview-chart-heading"><h2>任务状态</h2><span>{data ? `累计 ${total} 项` : '累计'}</span></div>
    {error && !data ? <ChartMessage error={error} reload={reload} /> : data ? <>
      <div className="overview-status-bar" aria-hidden="true"><Segments totals={data} /></div>
      <ul className="overview-status-legend">
        {lanes.map(([lane, label]) => <li key={lane}>
          <Link {...runHistoryDestination(projectId, { lane })} aria-label={`查看${label}任务，${data[lane]} 项`}>
            <span data-lane={lane} aria-hidden="true" />{label}<strong>{data[lane]}</strong>
          </Link>
        </li>)}
      </ul>
    </> : <p className="overview-chart-detail" role="status">正在加载任务状态…</p>}
  </section>;
}

function ChartMessage({ error, reload }: { error: string; reload: () => unknown }) {
  return <p className="overview-chart-detail" role="alert">{error} <button type="button" className="underline" onClick={() => void reload()}>重试</button></p>;
}

export function OverviewCharts({ projectId }: { projectId?: string }) {
  return <div className="overview-charts">
    <RunActivity key={projectId ?? 'team'} projectId={projectId} />
    <RunStatus projectId={projectId} />
  </div>;
}
