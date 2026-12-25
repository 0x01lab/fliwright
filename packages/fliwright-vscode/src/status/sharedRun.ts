import { activeRun, type SharedRun } from '@fliwright/client';

export function sharedRunLabel(run: SharedRun) {
  const {passed = 0, failed = 0, skipped = 0, total = 0} = run;
  const counts = [failed && `${failed} failed`, skipped && `${skipped} skipped`].filter(Boolean);
  const text = activeRun(run) ? `Running ${passed + failed + skipped}/${total}`
    : run.state === 'completed' ? `${passed}/${total} passed`
    : run.state === 'failed' && failed ? `${failed} failed` : run.state;
  return [run.source ?? 'Fliwright', text, ...(run.state === 'completed' ? counts : [])].join(' · ');
}
