import React, { useMemo, useState, type ReactNode } from 'react';
import { Camera, Clock3, GitCommitHorizontal, Smartphone, Timer, FileCode2 } from 'lucide-react';
import { groupReportSteps, recordedTitle, reportImageTitle } from '@fliwright/cli/report-sheet';
import type { ReportView } from './api-contracts.js';
import { CloudDialog } from './components/ui/dialog.js';
import { ReportBadge, ReportSheet, reportStatus, type ReportRow } from './ReportSheet.js';
import { Screenshot } from './Screenshot.js';
import { attemptTimeline, durationLabel, durationMs, orderedSteps, replayScreenshots, type ReplayScreenshot } from './replay-model.js';

type Attempt = ReportView['tests'][number];
type Image = ReplayScreenshot & { title: string };
type Playback = (attempt: Attempt) => ReactNode;

function describeAttempt(report: ReportView, attempt: Attempt) {
  const { base, nodes } = attemptTimeline(report, attempt);
  const images = new Map<string, Image>();
  const steps = orderedSteps(nodes).map(({ node, depth }) => ({
    ...node, depth, title: recordedTitle(node), screenshots: replayScreenshots(node, base, report.files),
  }));
  const { groups, other } = groupReportSteps(steps);
  function describeRow({ step, children }: typeof groups[number], index: number, additionalRecords = false) {
    const title = additionalRecords ? undefined : step.title;
    const unique = new Map([step, ...children].flatMap(item => item.screenshots.map(image => [image.path, image] as const)));
    const screenshots = [...unique.values()].map((image, i) => {
      const captioned = { ...image, title: reportImageTitle(title, index + 1, i, unique.size) };
      if (!images.has(image.path)) images.set(image.path, captioned);
      return captioned;
    });
    return { step, children: children.map(child => ({ ...child,
      screenshots: child.screenshots.map(image => images.get(image.path)!),
    })), screenshots };
  }
  const records = other.map(step => ({ step, children: [] }));
  const rows = (groups.length ? groups : records).map((row, i) => describeRow(row, i));
  const additional = groups.length ? records.map((row, i) => describeRow(row, i, true)) : [];
  const { startedAt, endedAt } = attempt.timeline;
  const elapsed = Date.parse(endedAt) - Date.parse(startedAt);
  const duration = Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : undefined;
  const status = reportStatus(attempt.result.attemptOutcome ?? attempt.result.status ?? attempt.timeline.status);
  return { attempt, status, duration, steps, rows, additional, images: [...images.values()] };
}

type AttemptDetail = ReturnType<typeof describeAttempt>;

function groupTests(report: ReportView) {
  const groups = new Map<string, AttemptDetail[]>();
  for (const attempt of report.tests) {
    const entries = groups.get(attempt.testId) ?? [];
    entries.push(describeAttempt(report, attempt));
    groups.set(attempt.testId, entries);
  }
  // A partial publication can contain a manifest entry without an attempt.
  for (const { testId } of report.manifest.tests) {
    if (!groups.has(testId)) groups.set(testId, []);
  }
  return groups;
}

function Evidence({ detail, fileUrl }: { detail: AttemptDetail; fileUrl: (path: string) => string }) {
  const { steps, rows, additional, images, attempt } = detail;
  const [preview, setPreview] = useState<Image>();
  const failure = steps.slice().reverse().find(node => node.error?.message)?.error;
  const runnerError = attempt.result.runnerErrors?.[0]?.message;
  const message = failure?.message ?? (typeof runnerError === 'string' ? runnerError : undefined);
  function screenshotButton(items: Image[], number: string) {
    return items.length ? <button type="button" aria-label={`查看第 ${number} 步截图`} onClick={() => setPreview(items[0])}>
      <Camera aria-hidden="true" />{items.length}
    </button> : '—';
  }
  function source(node: typeof steps[number]) {
    return <>{node.route && <code>{node.route}</code>}
      {node.codeRef && <code>{node.codeRef.file}:{node.codeRef.line}</code>}</>;
  }
  function table(items: typeof rows, label: string) {
    return <table aria-label={label}>
      <thead><tr><th>#</th><th>{label}</th><th>耗时</th><th>结果</th><th>截图</th></tr></thead>
      <tbody>{items.map(({ step, children, screenshots }, index) => <tr key={step.id}>
        <td>{index + 1}</td>
        <td style={{ paddingInlineStart: 10 + Math.min(step.depth, 6) * 12 }}>
          {children.length || step.route || step.codeRef ? <details className="report-step">
            <summary>{step.title}</summary>
            {source(step)}
            {children.map((child, i) => <div key={child.id} className="report-operation"
              style={{ paddingInlineStart: Math.min(6, child.depth - step.depth) * 10 }}>
              <div>{child.title}{source(child)}</div>
              <span>{durationLabel(durationMs(child))}</span>
              <ReportBadge status={reportStatus(child.status)} />
              {screenshotButton(child.screenshots, `${index + 1}.${i + 1}`)}
            </div>)}
          </details> : step.title}
        </td>
        <td>{durationLabel(durationMs(step))}</td>
        <td><ReportBadge status={reportStatus(step.status)} /></td>
        <td>{screenshotButton(screenshots, String(index + 1))}</td>
      </tr>)}</tbody>
    </table>;
  }
  return <div className="report-evidence">
    <div className="report-log">
      {message && <div className="report-failure">
        <strong>{failure?.title || '失败原因'}</strong>
        <pre>{message}</pre>
        {failure && 'expected' in failure && <div>预期值　{JSON.stringify(failure.expected)}</div>}
        {failure && 'actual' in failure && <div>实际值　{JSON.stringify(failure.actual)}</div>}
      </div>}
      <div className="report-steps">
        {rows.length ? table(rows, '执行步骤') : <p className="text-muted-foreground">本次执行没有记录步骤。</p>}
        {additional.length > 0 && <details className="report-other"
          open={additional.some(({ step }) => step.status === 'failed' || step.status === 'interrupted')}>
          <summary>其他执行记录 · {additional.length}</summary>
          {table(additional, '其他执行记录')}
        </details>}
      </div>
      {attempt.result.testFile && <div className="report-source"><FileCode2 /><code>{String(attempt.result.testFile)}</code></div>}
    </div>
    {images.length > 0 && <section className="report-images" aria-label="操作截图">
      {images.map(image => <button type="button" key={image.path} onClick={() => setPreview(image)} title={image.title}>
        <img loading="lazy" src={fileUrl(image.path)} alt={`放大截图 ${image.title}`} />
        <span>{image.title}</span>
      </button>)}
    </section>}
    {preview && <CloudDialog title={preview.title} onClose={() => setPreview(undefined)} wide>
      <div className="flex h-[72dvh] justify-center p-3">
        <Screenshot url={fileUrl(preview.path)} title={preview.title} overlay={preview.overlay} />
      </div>
    </CloudDialog>}
  </div>;
}

export function AttemptEvidence({ report, attempt, fileUrl }: {
  report: ReportView; attempt: Attempt; fileUrl: (path: string) => string;
}) {
  return <Evidence detail={describeAttempt(report, attempt)} fileUrl={fileUrl} />;
}

export function ExecutionReport({ report, project, suite, commit, device, startedAt, endedAt, fileUrl, playback }: {
  report: ReportView; project?: string; suite?: string; commit?: string; device?: string;
  startedAt?: number; endedAt?: number; fileUrl: (path: string) => string; playback: Playback;
}) {
  const groups = useMemo(() => groupTests(report), [report]);
  const rows: ReportRow[] = Array.from(groups, ([id, attempts]) => {
    const latest = attempts.at(-1);
    const result = latest?.attempt.result;
    const status = reportStatus(result?.testOutcome ?? latest?.status);
    const count = attempts.reduce((sum, item) => sum + item.images.length, 0);
    const path = Array.isArray(result?.testPath) ? result.testPath.slice(0, -1).join(' / ') : '';
    return {
      id, status, title: String(result?.testName || id), context: path,
      facts: <span className="report-facts">
        {result?.expectedFailure && <span>预期失败</span>}
        {attempts.length > 1 && <span>{attempts.length} 次执行</span>}
        <span title="截图数"><Camera aria-hidden="true" />{count}</span>
        <span title="最后一次执行耗时">{durationLabel(latest?.duration)}</span>
      </span>,
      action: latest?.steps.length ? playback(latest.attempt) : <span className="report-no-replay">无回放</span>,
      detail: () => latest ? <>
        {attempts.slice().reverse().map((detail, index) => <div key={detail.attempt.attemptId} className="grid min-w-0 gap-2">
          {(attempts.length > 1 || status !== detail.status) && <div className="flex flex-wrap items-center gap-3">
            第 {attempts.length - index} 次执行 <ReportBadge status={detail.status} /> {durationLabel(detail.duration)}
            {index > 0 && detail.steps.length > 0 && playback(detail.attempt)}
          </div>}
          <Evidence detail={detail} fileUrl={fileUrl} />
        </div>)}
      </> : <p>未记录执行尝试。</p>,
    };
  });
  const start = startedAt ?? Date.parse(report.tests[0]?.timeline.startedAt);
  const end = endedAt ?? Date.parse(report.tests.at(-1)?.timeline.endedAt);
  const title = groups.size ? [project, suite].filter(Boolean).join(' · ') : '';
  return <ReportSheet kind="自动化测试报告" unit="用例" title={title || report.manifest.runId}
    verdict={<ReportBadge status={report.manifest.status} />} rows={rows}
    metadata={<>
      {commit && <code title={commit}><GitCommitHorizontal />{commit.slice(0, 10)}</code>}
      {device && <span><Smartphone />{device}</span>}
      {Number.isFinite(start) && <span><Clock3 />{new Date(start).toLocaleString('zh-CN')}</span>}
      {end >= start && <span><Timer />{durationLabel(end - start)}</span>}
    </>} />;
}
