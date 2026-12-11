import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { ParityIssue, ParityReport } from '@fliwright/core';
import { ParityView } from '../../src/webview/viewer/components/ParityView.js';
import { RunStatusBar } from '../../src/webview/viewer/components/RunStatusBar.js';
import type { SerializableRun } from '../../src/webview/viewer/types.js';

const report: ParityReport = {
  schemaVersion: 1, attemptId: 'attempt-1', caseId: 'order', caseVersion: '1', status: 'MISMATCH',
  fixture: { id: 'guest', version: '1', flutterScenario: 'guest' },
  firstDifference: { checkpointId: 'calculation', fieldId: 'price' },
  targets: { reference: { kind: 'playwright' }, candidate: { kind: 'flutter' } },
  readiness: [{ role: 'reference', phase: 'initial', status: 'READY', attempts: 2,
    startedAt: 100, finishedAt: 200, observation: { ready: true, source: 'DOM' } }],
  cleanup: {},
  artifacts: [
    { role: 'reference', checkpointId: 'calculation', path: 'screens/web.png' },
    { role: 'candidate', checkpointId: 'calculation', path: 'screens/app.png' },
  ],
  checkpoints: [
    { checkpointId: 'earlier', inputs: {}, fields: [] },
    { checkpointId: 'calculation', inputs: {}, fields: [
      { fieldId: 'price', dependsOn: [], status: 'MISMATCH', comparison: 'MISMATCH', assertions: {}, normalized: {},
        observations: {
          reference: { raw: '3,000', source: 'DOM', observedAt: 200 },
          candidate: { raw: '3,001', source: 'Flutter', observedAt: 300 },
        } },
      { fieldId: 'amount', dependsOn: ['price'], status: 'INCONCLUSIVE', code: 'INPUT_MISMATCH',
        comparison: 'INCONCLUSIVE', assertions: {}, normalized: {}, observations: {} },
    ] },
  ],
};
const run: SerializableRun = {
  timeline: { version: 2, runId: 'run', testName: 'Order', mode: 'test', status: 'failed', startedAt: '', nodes: [] },
  logs: [], runId: 'run', screenshotBaseUrl: 'https://example.test/attempt', traceBaseUrl: '',
};

it('only offers Parity for an attempt with a report', () => {
  const toolbar = { generatingReport: false, onGenerateReport: vi.fn(), onModeChange: vi.fn(), mode: 'parity' as const };
  expect(renderToStaticMarkup(createElement(RunStatusBar, { ...toolbar, run }))).not.toContain('Run view');
  expect(renderToStaticMarkup(createElement(RunStatusBar, { ...toolbar, run: { ...run, parity: report } })))
    .toContain('Parity · MISMATCH');
});

it('starts at the first difference with paired images and preserves incomparable fields', () => {
  const html = renderToStaticMarkup(createElement(ParityView, { report, screenshotBaseUrl: run.screenshotBaseUrl }));
  for (const visible of [
    'calculation/price', 'screens/web.png', 'screens/app.png', 'Web · Reference', 'App · Candidate',
    'aria-label="Enlarge Web · Reference screenshot for calculation"',
    'aria-label="Enlarge App · Candidate screenshot for calculation"',
    '3,000', '3,001', 'INCONCLUSIVE', 'INPUT_MISMATCH', 'Readiness evidence', '2 probe(s)',
  ]) expect(html).toContain(visible);
});

it('surfaces a readiness failure even when the report has no checkpoints', () => {
  const failed: ParityReport = { ...report, status: 'ERROR', checkpoints: [], artifacts: [], firstDifference: undefined,
    targets: { reference: { kind: 'playwright', issue: { phase: 'readiness', status: 'ERROR', message: 'Chart did not load' } } } };
  const html = renderToStaticMarkup(createElement(ParityView, { report: failed, screenshotBaseUrl: run.screenshotBaseUrl }));
  expect(html).toContain('Chart did not load');
  expect(html).toContain('Screenshot unavailable');
  expect(html).not.toContain('<select');
  expect(html).not.toContain('aria-haspopup="dialog"');
});

it('shows the opening stage and request evidence next to the failed Web target', () => {
  const webIssue: ParityIssue = {
    phase: 'open', status: 'ERROR', message: 'Parity deadline expired after 30000ms',
    openDiagnostics: {
      stage: 'navigation', elapsedMs: 30_000, waitUntil: 'DOMContentLoaded', documentStatus: 200,
      requests: [
        { url: 'https://demo.example/assets/app.js', resourceType: 'script', status: 'pending', elapsedMs: 29_000 },
        { url: 'https://demo.example/chart.js', resourceType: 'script', status: 'http-error', httpStatus: 503, elapsedMs: 500 },
      ],
    },
  };
  const failed: ParityReport = { ...report, status: 'ERROR', checkpoints: [], artifacts: [], firstDifference: undefined,
    targets: { reference: { kind: 'playwright', issue: webIssue } } };
  const html = renderToStaticMarkup(createElement(ParityView, { report: failed, screenshotBaseUrl: run.screenshotBaseUrl }));
  for (const visible of ['Loading web page', 'DOMContentLoaded', 'Document HTTP 200', 'Pending', 'HTTP 503', '/assets/app.js']) {
    expect(html).toContain(visible);
  }
});
