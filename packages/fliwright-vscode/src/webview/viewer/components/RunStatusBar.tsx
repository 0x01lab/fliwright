// packages/fliwright-vscode/src/webview/viewer/components/RunStatusBar.tsx
import type { SerializableRun, ViewerMode } from '../types.js';
import { Badge } from '../../components/ui/badge.js';
import { BrandMark } from '../../components/BrandMark.js';
import { Button } from '../../components/ui/button.js';
import { FileText } from 'lucide-react';

function statusGlyph(status: string): string {
  if (status === 'passed') return '✓';
  if (status === 'failed') return '✗';
  if (status === 'running') return '◐';
  return '○';
}

function durationOf(startedAt?: string, endedAt?: string): string {
  if (!startedAt) return '';
  const start = Date.parse(startedAt);
  if (!start) return '';
  const end = endedAt ? Date.parse(endedAt) : NaN;
  if (!end) return '';
  const ms = end - start;
  if (!isFinite(ms) || ms < 0) return '';
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function stampLabel(startedAt?: string): string {
  return startedAt ? String(startedAt).replace('T', ' ').replace(/\..*/, '') : '';
}

const STATUS_VARIANT: Record<string, 'pass' | 'fail' | 'info'> = {
  passed: 'pass',
  failed: 'fail',
  running: 'info',
};

export function RunStatusBar({ run, onGenerateReport, generatingReport, mode, onModeChange, onStop }: {
  run: SerializableRun; onGenerateReport: () => void; generatingReport: boolean;
  onStop?: () => void;
  mode?: ViewerMode; onModeChange?: (mode: ViewerMode) => void;
}): JSX.Element {
  const tl = run.timeline;
  const status = run.cases?.status ?? tl.status;
  const active = status === 'running';
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  for (const n of run.cases?.tests ?? tl.nodes) {
    if (n.status === 'passed') passed++;
    else if (n.status === 'failed') failed++;
    else if (n.status === 'skipped') skipped++;
  }
  const dur = durationOf(tl.startedAt, tl.endedAt);

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border bg-card px-2 py-1">
      <BrandMark className="size-5" />
      <Badge variant={STATUS_VARIANT[status] ?? 'secondary'} className="normal-case">
        {active ? '◐ LIVE' : `${statusGlyph(status)} ${status}`}
      </Badge>
      <span className="min-w-0 truncate text-[13px] font-semibold">{run.cases?.name ?? tl.testName}</span>
      <span className="whitespace-nowrap text-[11px] text-muted-foreground">
        {tl.mode}
        {tl.startedAt ? ` · ${stampLabel(tl.startedAt)}` : ''}
        {dur ? ` · ${dur}` : ''}
      </span>
      {run.parity && onModeChange && <div role="group" aria-label="Run view" className="flex shrink-0 gap-1">
        <Button size="sm" variant={mode === 'trace' ? 'secondary' : 'ghost'} aria-pressed={mode === 'trace'}
          onClick={() => onModeChange('trace')}>Trace</Button>
        <Button size="sm" variant={mode === 'parity' ? 'secondary' : 'ghost'} aria-pressed={mode === 'parity'}
          onClick={() => onModeChange('parity')}>Parity · {run.parity.status}</Button>
      </div>}
      <span className="ml-auto flex shrink-0 gap-2.5 text-[11px]">
        <span className="text-pass">{passed} passed</span>
        <span className="text-fail">{failed} failed</span>
        <span className="text-muted-foreground">{skipped} skipped</span>
        {run.cases && active && <span className="text-muted-foreground">{run.cases.tests.filter(test => test.status === 'running').length} running</span>}
      </span>
      {(run.cases ? active : !!run.live) ? <Button variant="secondary" size="sm" className="shrink-0 text-fail" onClick={onStop}
        disabled={run.cases?.stopping || run.live?.phase === 'stopping'}>Stop run</Button> : <Button variant="secondary" size="sm" className="shrink-0" onClick={onGenerateReport}
        disabled={generatingReport || active || !!run.cases && !run.cases.reportAvailable}
        title="Generate an HTML report for all tests in this run">
        <FileText aria-hidden="true" />
        {generatingReport ? 'Generating…' : 'Generate Report'}
      </Button>}
    </div>
  );
}
