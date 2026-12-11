import { useState } from 'react';
import type { ParityIssue, ParityOpenDiagnostics, ParityReport, ParityStatus, TargetRole } from '@fliwright/core';
import { Badge } from '../../components/ui/badge.js';
import { ScreenshotPreview } from './ScreenshotPreview.js';

const ROLES = ['reference', 'candidate'] as const;
const LABEL: Record<TargetRole, string> = { reference: 'Web · Reference', candidate: 'App · Candidate' };
const VARIANT = { PASS: 'pass', MISMATCH: 'fail', ERROR: 'fail', INCONCLUSIVE: 'warn', CANCELLED: 'muted' } as const;
const OPEN_STAGE: Record<ParityOpenDiagnostics['stage'], string> = {
  'browser-launch': 'Starting browser',
  'browser-connect': 'Connecting to browser',
  'browser-context': 'Preparing browser page',
  navigation: 'Loading web page',
};

function Status({ status }: { status: ParityStatus }): JSX.Element {
  return <Badge variant={VARIANT[status]}>{status}</Badge>;
}

function valueText(value: unknown): string {
  if (value === undefined) return '—';
  return typeof value === 'string' && value !== '' ? value : JSON.stringify(value);
}

function TargetIssue({ issue }: { issue: ParityIssue }): JSX.Element {
  const diagnostics = issue.openDiagnostics;
  if (!diagnostics) return <p className="whitespace-pre-wrap break-words text-fail">
    {issue.phase}{issue.stepId ? ` · ${issue.stepId}` : ''} · {issue.message}
  </p>;

  const requests = Array.isArray(diagnostics.requests)
    ? diagnostics.requests.filter(request => request && typeof request.url === 'string') : [];
  const [message, ...details] = issue.message.split('\n');
  return (
    <div className="space-y-1">
      <p className="font-medium text-fail">{OPEN_STAGE[diagnostics.stage]} · {diagnostics.elapsedMs} ms</p>
      <p className="break-words text-fail">{message}</p>
      {diagnostics.waitUntil && <p className="text-muted-foreground">
        Page load event {diagnostics.waitUntil}
        {diagnostics.documentStatus !== undefined && ` · Document HTTP ${diagnostics.documentStatus}`}
      </p>}
      {requests.length > 0 && <details open>
        <summary className="cursor-pointer font-medium">Requests at failure</summary>
        <ul className="mt-1 space-y-2">
          {requests.map((request, index) => <li key={index}>
            <p className="break-all font-mono">{request.url}</p>
            <p className="text-muted-foreground">
              {request.status === 'pending' && 'Pending · '}
              {request.status === 'failed' && `${request.error || 'Request failed'} · `}
              {request.httpStatus !== undefined && `HTTP ${request.httpStatus} · `}
              {request.resourceType} · {request.elapsedMs} ms
            </p>
          </li>)}
        </ul>
      </details>}
      {details.length > 0 && <details className="text-muted-foreground">
        <summary className="cursor-pointer">Browser error details</summary>
        <pre className="whitespace-pre-wrap break-words">{details.join('\n').trim()}</pre>
      </details>}
    </div>
  );
}

export function ParityView({ report, screenshotBaseUrl }: {
  report: ParityReport;
  screenshotBaseUrl: string;
}): JSX.Element {
  const [selected, select] = useState<string>();
  const [preview, setPreview] = useState<{ src: string; title: string }>();
  const issueStep = ROLES.map(role => report.targets[role]?.issue?.stepId).find(id => id !== undefined);
  const initial = report.firstDifference?.checkpointId ?? issueStep;
  const checkpoint = report.checkpoints.find(item => item.checkpointId === (selected ?? initial))
    ?? report.checkpoints.find(item => item.fields.some(field => field.status !== 'PASS'))
    ?? report.checkpoints[0];
  const readiness = report.readiness.filter(entry => entry.phase === 'initial'
    || entry.stepId === checkpoint?.checkpointId || entry.status !== 'READY');

  return (
    <section aria-label="Parity comparison" className="min-h-0 flex-1 overflow-auto bg-background p-4 text-[12px]">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Status status={report.status} />
        <span className="font-mono text-muted-foreground">{report.attemptId}</span>
        {report.firstDifference && <span>First difference <code>{report.firstDifference.checkpointId}/{report.firstDifference.fieldId}</code></span>}
        {checkpoint && <label className="ml-auto flex items-center gap-2">
          Checkpoint
          <select value={checkpoint.checkpointId} onChange={event => select(event.target.value)}
            className="rounded border border-border bg-card px-2 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {report.checkpoints.map(item => <option key={item.checkpointId}>{item.checkpointId}</option>)}
          </select>
        </label>}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {ROLES.map(role => {
          const target = report.targets[role];
          const issue = target?.issue;
          const cleanup = report.cleanup[role];
          const screenshot = report.artifacts.find(artifact => artifact.role === role && artifact.checkpointId === checkpoint?.checkpointId);
          const image = screenshot && `${screenshotBaseUrl.replace(/\/+$/, '')}/${screenshot.path.split('/').map(encodeURIComponent).join('/')}`;
          const imageTitle = `${LABEL[role]} screenshot for ${checkpoint?.checkpointId}`;
          return <figure key={role} className="min-w-0 overflow-hidden rounded-md border border-border bg-card">
            <figcaption className="space-y-1 px-3 py-2">
              <h3 className="text-[13px] font-semibold">{LABEL[role]}</h3>
              {target?.build && <p className="break-all text-muted-foreground">{target.build}</p>}
              {issue && <TargetIssue issue={issue} />}
              {cleanup?.status === 'ERROR' && <p className="break-words text-fail">Cleanup · {cleanup.message}</p>}
            </figcaption>
            {image
              ? <button type="button" aria-label={`Enlarge ${imageTitle}`} aria-haspopup="dialog"
                onClick={() => setPreview({ src: image, title: imageTitle })}
                className="block h-64 w-full cursor-zoom-in border-t border-border bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                <img src={image} alt={imageTitle} className="h-full w-full object-contain" />
              </button>
              : <p className="px-3 pb-2 text-muted-foreground">Screenshot unavailable</p>}
          </figure>;
        })}
      </div>

      {checkpoint && <div className="mt-4 overflow-x-auto">
        <table className="w-full table-fixed text-left">
          <thead className="text-muted-foreground">
            <tr><th className="w-1/5 p-2">Field</th><th className="p-2">Web</th><th className="p-2">App</th><th className="w-1/4 p-2">Result</th></tr>
          </thead>
          <tbody>
            {checkpoint.fields.map(field => <tr key={field.fieldId} className="border-t border-border align-top">
              <th scope="row" className="break-words p-2 font-mono font-medium">{field.fieldId}</th>
              {ROLES.map(role => {
                const observation = field.observations[role];
                const normalized = field.normalized[role];
                return <td key={role} className="break-words p-2">
                  <code>{valueText(observation?.raw)}</code>
                  {normalized !== undefined && normalized !== observation?.raw && <p className="mt-1 text-muted-foreground">Normalized <code>{valueText(normalized)}</code></p>}
                  {observation && <details className="mt-1 text-muted-foreground">
                    <summary className="cursor-pointer">Observation</summary>
                    <p className="break-all">{observation.source}</p>
                    {observation.locator && <p className="break-all font-mono">{observation.locator}</p>}
                    <p>{new Date(observation.observedAt).toLocaleString()}</p>
                  </details>}
                  {field.errors?.[role] && <p className="mt-1 text-fail">{field.errors[role]}</p>}
                </td>;
              })}
              <td className="p-2"><Status status={field.status} />
                {field.code && <p className="mt-1 break-words font-mono text-muted-foreground">{field.code}</p>}
              </td>
            </tr>)}
          </tbody>
        </table>
        {ROLES.some(role => checkpoint.inputs[role]) && <details className="border-t border-border px-2 py-2">
          <summary className="cursor-pointer font-medium">Observed inputs</summary>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">{ROLES.map(role => <div key={role} className="min-w-0">
            <p className="text-muted-foreground">{LABEL[role]}</p>
            <pre className="whitespace-pre-wrap break-all">{JSON.stringify(checkpoint.inputs[role], null, 2) ?? '—'}</pre>
          </div>)}</div>
        </details>}
      </div>}

      {readiness.length > 0 && <details className="mt-3 rounded-md border border-border px-3 py-2">
        <summary className="cursor-pointer font-medium">Readiness evidence</summary>
        <ul className="mt-2 space-y-2">
          {readiness.map((entry, index) => <li key={index} className="break-all">
            <p>{LABEL[entry.role]} · {entry.phase}{entry.stepId ? ` / ${entry.stepId}` : ''} · {entry.status}</p>
            <p className="text-muted-foreground">{entry.attempts} probe(s) · {entry.finishedAt - entry.startedAt} ms · {new Date(entry.finishedAt).toLocaleString()}</p>
            {entry.observation && <pre className="whitespace-pre-wrap text-muted-foreground">{JSON.stringify(entry.observation, null, 2)}</pre>}
          </li>)}
        </ul>
      </details>}
      {preview && <ScreenshotPreview {...preview} onClose={() => setPreview(undefined)} />}
    </section>
  );
}
