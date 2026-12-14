import { Button } from '../../components/ui/button.js';
import type { SerializableRun } from '../types.js';
import { activeStep, useLiveClock } from '../live.js';
import { durationLabel } from '../timeScale.js';

const STALL_MS = 5_000;

export function LiveStatusStrip({ run, following, onFollow, onLogs, onSource }: {
  run: SerializableRun;
  following: boolean;
  onFollow: () => void;
  onLogs: () => void;
  onSource: (file: string, line: number, column?: number) => void;
}): JSX.Element {
  const { live, timeline } = run;
  const test = run.cases?.tests.find(test => test.id === run.cases?.selectedTestId);
  const runActive = run.cases?.status === 'running';
  const now = useLiveClock(!!live);
  const step = activeStep(timeline.nodes);
  const idle = now !== undefined && live?.lastProgressAt !== undefined ? Math.max(0, now - live.lastProgressAt) : undefined;
  const stalled = live?.phase === 'running' && !!step && idle !== undefined && idle >= STALL_MS;
  const elapsed = step && now !== undefined ? now - Date.parse(step.startedAt) : NaN;
  const stepDuration = Number.isFinite(elapsed) ? Math.max(0, elapsed) : undefined;
  const source = step?.codeRef;
  const lastLog = stalled ? [...run.logs].reverse().find(log => log.timelineNodeId === step?.id) ?? run.logs.at(-1) : undefined;
  const status = live?.phase === 'starting' ? 'Preparing test…' : live?.phase === 'stopping' ? 'Stopping test…'
    : live?.phase === 'finishing' ? 'Finalizing evidence…' : stalled ? 'Possibly stalled' : live ? 'Current step'
      : test?.status === 'queued' ? 'Waiting to run' : test?.status === 'skipped' ? 'Test skipped' : runActive ? 'Viewing test evidence' : 'Run finished';
  const detail = live?.recordingOff ? 'Recording is off' : live?.phase === 'running' ? step?.title ?? 'Waiting for a recorded step' : run.executionMessage;

  return <div className={`flex min-h-8 shrink-0 items-center gap-2 border-b border-border px-3 text-[11px] ${stalled ? 'bg-warn/10' : 'bg-card'}`} data-ui="run-progress">
    <span className={`shrink-0 font-medium ${stalled ? 'text-warn' : ''}`} role="status">{status}</span>
    {run.cases?.showList && test && <span className="min-w-0 truncate text-muted-foreground" title={test.name}>{test.name}</span>}
    {detail && <span className="min-w-0 truncate" title={detail}>{detail}</span>}
    {live?.phase === 'running' && step && <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
      {durationLabel(stepDuration)}{idle !== undefined && ` · ${durationLabel(idle)} since progress`}
    </span>}
    {lastLog && <span className="min-w-0 truncate text-muted-foreground" title={lastLog.message}>{lastLog.message}</span>}
    <div className="ml-auto flex shrink-0 gap-1">
      <Button variant="ghost" size="sm" className="h-6" onClick={onLogs}>Logs</Button>
      {live && source && <Button variant="ghost" size="sm" className="h-6"
        onClick={() => onSource(source.file, source.line, source.column)}>Source</Button>}
      {live && !following && <Button variant="secondary" size="sm" className="h-6" onClick={onFollow}>Follow live</Button>}
    </div>
  </div>;
}
