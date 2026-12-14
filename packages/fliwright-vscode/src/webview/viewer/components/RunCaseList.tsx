import type { RunCases, ViewerCase, ViewerCaseStatus } from '../types.js';
import { Button } from '../../components/ui/button.js';
import { durationLabel } from '../timeScale.js';

const glyph: Record<ViewerCaseStatus, string> = {
  running: '◐', queued: '○', passed: '✓', failed: '×', skipped: '–', interrupted: '■',
};
const color: Partial<Record<ViewerCaseStatus, string>> = { running: 'text-info', passed: 'text-pass', failed: 'text-fail' };
const groups = [
  { name: 'Running', match: (test: ViewerCase) => test.status === 'running' },
  { name: 'Completed', match: (test: ViewerCase) => test.status !== 'running' && test.status !== 'queued' },
  { name: 'Queued', match: (test: ViewerCase) => test.status === 'queued' },
];

export function RunCaseList({ run, onSelect, onFollow }: {
  run: RunCases;
  onSelect: (testId: string, attemptId?: string) => void;
  onFollow: () => void;
}): JSX.Element {
  return <section aria-label="Test cases" className="flex h-full min-h-0 flex-col border-b border-border bg-card">
    <div className="flex items-center justify-between px-2 py-1 text-xs font-medium">
      <span>Tests · {run.tests.length}</span>
      {run.status === 'running' && <Button variant="ghost" size="sm" className="h-6" aria-pressed={run.following} onClick={onFollow}>
        {run.following ? 'Following' : 'Back to live'}
      </Button>}
    </div>
    <div className="min-h-0 flex-1 overflow-auto px-1 pb-1" tabIndex={0} aria-label="Test cases and attempts">
      {!run.tests.length && <p className="px-2 py-1 text-xs text-muted-foreground">
        {run.status === 'running' ? 'Discovering tests…' : 'No test cases recorded.'}
      </p>}
      {groups.map(({ name, match }) => {
        const tests = run.tests.filter(match).sort((a, b) => name === 'Running'
          ? (b.lastProgressAt ?? 0) - (a.lastProgressAt ?? 0) || a.id.localeCompare(b.id)
          : a.file.localeCompare(b.file) || a.name.localeCompare(b.name));
        return tests.length > 0 && <div key={name} role="group" aria-label={name}>
          <div className="px-2 pt-1 text-[10px] text-muted-foreground">{name} · {tests.length}</div>
          {tests.map(test => {
            const selected = run.selectedTestId === test.id;
            return <div key={test.id}>
              <button type="button" className="flex w-full min-w-0 items-center gap-1.5 rounded px-2 py-1 text-left text-xs hover:bg-accent aria-pressed:bg-accent focus-visible:outline focus-visible:outline-ring"
                aria-pressed={selected} aria-label={`${test.name}, ${test.status}`} title={`${test.file}\n${test.titlePath.join(' › ')}`} onClick={() => onSelect(test.id)}>
                <span aria-hidden="true" className={color[test.status]}>{glyph[test.status]}</span>
                <span className="min-w-0 flex-1 truncate">{test.name}</span>
                {test.durationMs !== undefined && <span className="shrink-0 font-mono text-[10px] text-muted-foreground">{durationLabel(test.durationMs)}</span>}
              </button>
              {test.attempts.length > 1 && test.attempts.map(attempt => <button type="button" key={attempt.id}
                className="flex w-full items-center gap-1.5 rounded py-0.5 pl-6 pr-2 text-left text-[11px] text-muted-foreground hover:bg-accent aria-pressed:bg-accent focus-visible:outline focus-visible:outline-ring"
                aria-pressed={selected && run.selectedAttemptId === attempt.id} aria-label={`${test.name}, ${attempt.id}, ${attempt.status}`}
                onClick={() => onSelect(test.id, attempt.id)}>
                <span aria-hidden="true" className={color[attempt.status]}>{glyph[attempt.status]}</span>{attempt.id} · {attempt.status}
              </button>)}
            </div>;
          })}
        </div>;
      })}
    </div>
  </section>;
}
