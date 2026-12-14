import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import * as vscode from 'vscode';
import {
  parseTimelineData, recoverRunProgress, RunArtifactStore,
  type FliwrightLogEvent, type ReadEventsResult, type RunManifest, type RunSessionResult, type TimelineData,
} from '@fliwright/core';
import type { TestProgress } from '@fliwright/cli/run';
import { relPathOf } from '../testing/relPath.js';
import type { LiveRunState, RunCases, ViewerCase } from '../webview/viewer/types.js';
import type { LoadedRun, RunSelection, RunViewerService } from './RunViewerService.js';

const MAX_JOURNAL_BYTES = 8 * 1024 * 1024;
const MAX_LOG_BYTES = 512 * 1024;

type TerminalStatus = Exclude<TimelineData['status'], 'running'>;
type CaseRecord = Omit<ViewerCase, 'attempts'> & { attempts: Map<string, AttemptRecord> };
interface AttemptRecord {
  id: string;
  directory?: vscode.Uri;
  status: TimelineData['status'];
  lastProgressAt?: number;
  executionFacts?: string;
}
interface TestRunTarget {
  workspace?: vscode.Uri;
  file?: vscode.Uri;
  name: string;
  pattern?: string;
  recordingOff: boolean;
}

export interface LiveRunSnapshot extends LoadedRun {
  live?: LiveRunState;
  cases?: RunCases;
  executionMessage?: string;
  logsTruncated?: boolean;
}

/** Tracks a test run independently of the currently displayed attempt. */
export class LiveTestRun {
  readonly directory: vscode.Uri;
  readonly startedAt = new Date().toISOString();
  private readonly testFile?: string;
  private readonly pattern?: RegExp;
  private readonly files = new Map<string, { stamp: string; value: unknown }>();
  private readonly artifactStore: RunArtifactStore;
  private readonly cases = new Map<string, CaseRecord>();
  private selected?: string;
  private selectedAttempt?: string;
  private following = true;
  private outcome?: { status: TerminalStatus; error?: string; endedAt: string };
  private latest?: LiveRunSnapshot;
  private summaries?: RunCases;
  private readonly emptyLogs: FliwrightLogEvent[] = [];
  private empty?: TimelineData;
  private manifest?: RunManifest;
  private reportAvailable = false;

  constructor(runsRoot: string, readonly runId: string, private readonly target: TestRunTarget,
    private readonly abortController: AbortController, directory?: vscode.Uri) {
    this.artifactStore = new RunArtifactStore({ runsRoot, runId });
    this.directory = directory ?? vscode.Uri.file(this.artifactStore.runDir);
    if (target.file && target.workspace) this.testFile = relPathOf(target.workspace, target.file);
    if (target.pattern) this.pattern = new RegExp(target.pattern);
  }

  static fromManifest(directory: vscode.Uri, manifest: RunManifest, selection: RunSelection): LiveTestRun {
    const run = new LiveTestRun('', manifest.runId, { name: 'Test run', recordingOff: false }, new AbortController(), directory);
    run.manifest = manifest;
    run.reportAvailable = manifest.status !== 'running';
    run.finish(manifest.status === 'running' ? 'interrupted' : manifest.status, manifest.runnerErrors?.[0]?.message);
    run.selected = selection.testId;
    run.selectedAttempt = selection.attemptId;
    run.following = !selection.testId;
    return run;
  }

  get active(): boolean { return !this.outcome; }

  initialSnapshot(): LiveRunSnapshot {
    return this.latest ??= {
      timeline: this.emptyTimeline(this.target.name, this.outcome?.status ?? 'running'), logs: this.emptyLogs, runDir: this.directory,
      live: this.active ? { phase: 'starting', recordingOff: this.target.recordingOff } : undefined,
      cases: { name: this.target.name, status: this.outcome?.status ?? 'running', showList: !this.target.file,
        stopping: false, following: this.following, tests: [] },
    };
  }

  progress(event: TestProgress): void {
    if (!this.active || this.abortController.signal.aborted) return;
    const file = this.target.workspace && isAbsolute(event.filePath)
      ? relPathOf(this.target.workspace, { fsPath: event.filePath }) : event.filePath.replaceAll('\\', '/');
    if (!this.matches(file, event.titlePath)) return;
    const test = this.caseFor(event.taskId, file, event.titlePath);
    if (event.attemptId) {
      const attempt = test.attempts.get(event.attemptId);
      if (!attempt?.directory) {
        test.attempts.set(event.attemptId, { id: event.attemptId, status: event.status === 'queued' ? 'running' : event.status,
          lastProgressAt: Date.now() });
      }
      if (event.status === 'running') test.lastProgressAt = Date.now();
      return;
    }
    if (event.status === 'queued' && test.status !== 'queued') return;
    if (test.status !== event.status) test.lastProgressAt = Date.now();
    test.status = event.status;
    test.durationMs = event.durationMs;
    test.error = event.error;
  }

  select(testId: string, attemptId?: string): boolean {
    const test = this.cases.get(testId);
    if (!test || (attemptId && !test.attempts.has(attemptId))) return false;
    this.selected = testId;
    this.selectedAttempt = attemptId;
    this.following = false;
    return true;
  }

  follow(): void {
    const current = this.selected ? this.cases.get(this.selected) : undefined;
    if (!this.following || current?.status !== 'running') this.selected = undefined;
    this.selectedAttempt = undefined;
    this.following = true;
  }

  stop(): void {
    if (this.active) this.abortController.abort();
  }

  finish(status: TerminalStatus, error?: string): void {
    this.outcome ??= { status, error, endedAt: new Date().toISOString() };
  }

  /** Discover small attempt headers for the list and load full evidence only for the selected attempt. */
  async read(service: RunViewerService): Promise<LiveRunSnapshot> {
    const outcome = this.outcome;
    if (!outcome || !this.summaries || this.summaries.status === 'running') {
      await this.discoverAttempts(outcome);
      if (outcome && !this.manifest) {
        const manifest = await service.loadManifest(this.directory);
        this.reportAvailable = !!manifest && manifest.status !== 'running';
      }
    }
    const test = this.chooseCase();
    const attempt = test && (this.selectedAttempt ? test.attempts.get(this.selectedAttempt) : latestAttempt(test));
    const evidence = attempt?.directory && test ? await this.loadEvidence(service, test, attempt, attempt.directory, outcome) : undefined;
    const status = attempt?.status ?? test?.status ?? outcome?.status ?? 'running';
    const live = !outcome && (!test || status === 'running')
      ? { phase: this.abortController.signal.aborted ? 'stopping' as const : !test ? 'starting' as const
          : test.status === 'running' || test.status === 'queued' ? 'running' as const : 'finishing' as const,
        lastProgressAt: attempt?.lastProgressAt ?? test?.lastProgressAt, recordingOff: this.target.recordingOff }
      : undefined;
    const cases: RunCases = {
      name: this.target.name, status: outcome?.status ?? 'running', stopping: !outcome && this.abortController.signal.aborted,
      reportAvailable: this.reportAvailable,
      showList: !this.target.file || this.cases.size > 1 || (test?.attempts.size ?? 0) > 1,
      following: this.following, selectedTestId: test?.id, selectedAttemptId: attempt?.id,
      tests: [...this.cases.values()].map(({ attempts, ...row }) => ({ ...row,
        attempts: [...attempts.values()].sort(compareAttempts).map(({ id, status: attemptStatus }) => ({ id, status: attemptStatus })),
      })),
    };
    if (JSON.stringify(cases) !== JSON.stringify(this.summaries)) this.summaries = cases;
    const candidate: LiveRunSnapshot = {
      ...evidence,
      timeline: evidence?.timeline ?? this.emptyTimeline(test?.name ?? this.target.name, status === 'queued' ? 'running' : status),
      logs: evidence?.logs ?? this.emptyLogs, runDir: attempt?.directory ?? this.directory,
      cases: this.summaries, live, executionMessage: test?.error ?? outcome?.error,
    };
    const previous = this.latest;
    if (previous && previous.timeline === candidate.timeline && previous.logs === candidate.logs && previous.cases === candidate.cases
      && previous.runDir.toString() === candidate.runDir.toString() && previous.logsTruncated === candidate.logsTruncated
      && previous.trace === candidate.trace && previous.parity === candidate.parity && previous.hasIosSimulatorLog === candidate.hasIosSimulatorLog
      && previous.live?.phase === live?.phase && previous.live?.lastProgressAt === live?.lastProgressAt
      && previous.executionMessage === candidate.executionMessage) return previous;
    return this.latest = candidate;
  }

  private chooseCase(): CaseRecord | undefined {
    const current = this.selected ? this.cases.get(this.selected) ?? [...this.cases.values()].find(test =>
      `${test.file}::${test.titlePath.join('/')}` === this.selected) : undefined;
    if (current && (!this.following || current.status === 'running')) return current;
    const newestActive = [...this.cases.values()].filter(test => test.status === 'running').sort((a, b) =>
      (b.lastProgressAt ?? 0) - (a.lastProgressAt ?? 0) || a.id.localeCompare(b.id))[0];
    const next = newestActive ?? current ?? [...this.cases.values()].find(test => test.status !== 'skipped') ?? this.cases.values().next().value;
    this.selected = next?.id;
    return next;
  }

  private emptyTimeline(name: string, status: TimelineData['status']): TimelineData {
    if (this.empty?.testName !== name || this.empty.status !== status) {
      this.empty = { version: 2, mode: 'test', runId: this.runId, testName: name, nodes: [], status, startedAt: this.startedAt };
    }
    return this.empty;
  }

  private caseFor(taskId: string | undefined, file: string, titles: string[]): CaseRecord {
    const sourceKey = JSON.stringify([file, titles]);
    const id = taskId ?? sourceKey;
    const existing = this.cases.get(id) ?? (taskId === undefined ? [...this.cases.values()].find(test =>
      test.file === file && JSON.stringify(test.titlePath) === JSON.stringify(titles)) : undefined);
    if (existing) return existing;
    const provisional = this.cases.get(sourceKey);
    const row: CaseRecord = provisional ?? { id, name: titles.at(-1) ?? file, file, titlePath: titles, status: 'queued', attempts: new Map() };
    if (provisional) {
      this.cases.delete(sourceKey);
      if (this.selected === sourceKey) this.selected = id;
      row.id = id;
    }
    this.cases.set(id, row);
    return row;
  }

  private matches(file: string, titles: string[]): boolean {
    return (!this.testFile || this.testFile === file) && (!this.pattern || this.pattern.test(titles.join(' ')));
  }

  private async discoverAttempts(outcome: LiveTestRun['outcome']): Promise<void> {
    if (this.manifest) {
      for (const test of this.manifest.tests) {
        for (const attempt of test.attempts) {
          const relative = attempt.resultPath.split('/');
          if (relative.some(part => !part || part === '.' || part === '..' || part.includes('\\')) || relative.at(-1) !== 'result.json') continue;
          await this.readAttempt(vscode.Uri.joinPath(this.directory, ...relative.slice(0, -1)), attempt.attemptId, outcome, test.testId);
        }
      }
    } else {
      const tests = vscode.Uri.joinPath(this.directory, 'tests');
      for (const key of await directories(tests)) {
        const attempts = vscode.Uri.joinPath(tests, key, 'attempts');
        for (const id of await directories(attempts)) {
          await this.readAttempt(vscode.Uri.joinPath(attempts, id), id, outcome);
        }
      }
    }
    if (outcome) for (const test of this.cases.values()) {
      if (test.status === 'queued') test.status = 'skipped';
      if (test.status === 'running') test.status = outcome.status === 'passed' && !this.pattern && this.cases.size > 1
        ? 'interrupted' : outcome.status;
      for (const attempt of test.attempts.values()) {
        if (attempt.status === 'running') attempt.status = 'interrupted';
      }
    }
  }

  private async readAttempt(directory: vscode.Uri, id: string, outcome: LiveTestRun['outcome'], expectedTestId?: string): Promise<void> {
    const result = (await this.readCached(vscode.Uri.joinPath(directory, 'result.json'), MAX_JOURNAL_BYTES,
      bytes => JSON.parse(bytes.toString('utf8')) as Partial<RunSessionResult>))?.value;
    if (!result && expectedTestId) {
      const test = this.caseFor(expectedTestId, '', [expectedTestId]);
      test.status = outcome?.status ?? 'interrupted';
      test.attempts.set(id, { id, directory, status: test.status });
      return;
    }
    if (!result || result.runId !== this.runId || result.attemptId !== id || typeof result.testId !== 'string' || !result.testId) return;
    if (expectedTestId ? result.testId !== expectedTestId
      : vscode.Uri.file(this.artifactStore.attemptDir(result.testId, id)).toString() !== directory.toString()) return;
    const existing = this.cases.get(result.testId);
    const file = existing?.file ?? (typeof result.testFile === 'string' ? result.testFile : '');
    const titles = existing?.titlePath ?? (Array.isArray(result.testPath) && result.testPath.every(title => typeof title === 'string')
      ? result.testPath : [typeof result.testName === 'string' ? result.testName : result.testId]);
    if (!this.matches(file, titles)) return;
    const test = this.caseFor(result.testId, file, titles);
    const status = result.attemptOutcome ?? result.status ?? 'running';
    const attempt = test.attempts.get(id) ?? { id, directory, status, lastProgressAt: Date.now() };
    if (attempt.status !== status) attempt.lastProgressAt = Date.now();
    attempt.status = status;
    attempt.directory = directory;
    test.attempts.set(id, attempt);
    if (test.status === 'queued' && status === 'running') test.status = 'running';
    if (latestAttempt(test)?.id === id && (outcome || result.finalized)) {
      const finalStatus = result.testOutcome ?? status;
      if (finalStatus !== 'running') test.status = finalStatus;
    }
  }

  private async loadEvidence(service: RunViewerService, test: CaseRecord, attempt: AttemptRecord, directory: vscode.Uri,
    outcome: LiveTestRun['outcome']): Promise<LiveRunSnapshot> {
    const { id, status } = attempt;
    const [journal, log] = await Promise.all([
      this.readCached(vscode.Uri.joinPath(directory, 'events.jsonl'), MAX_JOURNAL_BYTES,
        bytes => recoverRunProgress(parseJournal(bytes), { runId: this.runId, testId: test.id, attemptId: id })),
      this.readCached(vscode.Uri.joinPath(directory, 'logs', 'events.jsonl'), MAX_LOG_BYTES, parseLog, true),
    ]);
    const logs = log?.value ?? this.emptyLogs;
    const terminal = !!outcome || status !== 'running';
    if (outcome && this.latest?.runDir.toString() === directory.toString() && this.latest.timeline.status === status
      && this.latest.logs === logs && this.latest.cases?.status === outcome.status) return this.latest;
    const saved = terminal ? await service.loadRun(directory, {}, { logs }) : undefined;
    if (outcome && (status === 'interrupted' || this.manifest && !test.file) && saved && saved.timeline.status !== 'running') {
      attempt.status = saved.timeline.status;
      if (latestAttempt(test) === attempt && !test.file) {
        test.name = saved.timeline.testName;
        test.status = saved.timeline.status;
      }
    }
    const recorded = (saved?.timeline.status !== 'running' ? saved?.timeline : undefined) ?? journal?.value.timeline ?? saved?.timeline
      ?? (await this.readCached(vscode.Uri.joinPath(directory, 'timeline.json'), MAX_JOURNAL_BYTES,
        bytes => parseTimelineData(bytes.toString('utf8'))))?.value;
    let timeline = recorded ?? this.emptyTimeline(test.name, attempt.status);
    if (terminal && timeline.status !== attempt.status) timeline = { ...timeline, status: attempt.status, endedAt: timeline.endedAt ?? outcome?.endedAt,
      nodes: timeline.nodes.map(node => node.status === 'running' ? { ...node, status: 'interrupted' } : node) };
    if (!terminal && recorded) {
      const facts = JSON.stringify(recorded.nodes.map(node => [node.id, node.status, node.startedAt, node.endedAt]));
      if (facts !== attempt.executionFacts) {
        attempt.lastProgressAt = Date.now();
        test.lastProgressAt = attempt.lastProgressAt;
        attempt.executionFacts = facts;
      }
    }
    return { ...saved, timeline, logs, runDir: directory, logsTruncated: log?.truncated };
  }
  private async readCached<T>(uri: vscode.Uri, limit: number, parse: (bytes: Buffer, truncated: boolean) => T,
    tail = false): Promise<{ value: T; truncated: boolean } | undefined> {
    const key = uri.toString();
    try {
      const stat = await vscode.workspace.fs.stat(uri);
      const truncated = stat.size > limit;
      if (truncated && (!tail || uri.scheme !== 'file')) return;
      const stamp = `${stat.mtime}:${stat.size}`;
      const cached = this.files.get(key);
      if (cached?.stamp === stamp) return { value: cached.value as T, truncated };
      let bytes: Buffer;
      if (uri.scheme === 'file') {
        const file = await open(uri.fsPath, 'r');
        try {
          const length = Math.min(limit, stat.size);
          bytes = Buffer.alloc(length);
          const { bytesRead } = await file.read(bytes, 0, length, stat.size - length);
          bytes = bytes.subarray(0, bytesRead);
        } finally { await file.close(); }
      } else {
        bytes = Buffer.from(await vscode.workspace.fs.readFile(uri));
        if (bytes.length > limit) return;
      }
      const value = parse(bytes, truncated);
      this.files.set(key, { stamp, value });
      return { value, truncated };
    } catch { return; }
  }
}

async function directories(root: vscode.Uri): Promise<string[]> {
  const entries = await Promise.resolve(vscode.workspace.fs.readDirectory(root)).catch(() => []);
  return entries.filter(([, type]) => type === vscode.FileType.Directory).map(([name]) => name);
}

function parseJournal(bytes: Buffer): ReadEventsResult {
  const lines = bytes.toString('utf8').split('\n');
  const incompleteTrailingLine = lines.pop() !== '';
  const events: unknown[] = [];
  const corruptLines: number[] = [];
  for (const [index, line] of lines.entries()) {
    if (!line) continue;
    try { events.push(JSON.parse(line)); } catch { corruptLines.push(index + 1); }
  }
  return { events, incompleteTrailingLine, corruptLines };
}

function parseLog(bytes: Buffer, truncated: boolean): FliwrightLogEvent[] {
  const lines = bytes.toString('utf8').split('\n');
  lines.pop();
  if (truncated) lines.shift();
  return lines.flatMap(line => {
    try {
      const log = JSON.parse(line) as FliwrightLogEvent;
      return log && typeof log.id === 'string' && typeof log.message === 'string' ? [log] : [];
    } catch { return []; }
  });
}

function compareAttempts(a: AttemptRecord, b: AttemptRecord): number {
  return a.id.localeCompare(b.id, undefined, { numeric: true });
}

function latestAttempt(test: CaseRecord): AttemptRecord | undefined {
  return [...test.attempts.values()].sort(compareAttempts).at(-1);
}
