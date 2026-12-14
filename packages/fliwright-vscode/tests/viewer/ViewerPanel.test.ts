import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { env, Uri, window, workspace } from 'vscode';
import type { LoadedRun } from '../../src/runviewer/RunViewerService.js';
import { RunViewerService } from '../../src/runviewer/RunViewerService.js';
import { ViewerPanel } from '../../src/viewer/ViewerPanel.js';
import { TestReportService } from '../../src/testing/TestReportService.js';
import { LiveTestRun } from '../../src/runviewer/LiveTestRun.js';
import { RunArtifactStore, RunProgressJournal, RunSession, type TimelineData } from '@fliwright/core';
import type { ViewerInbound } from '../../src/webview/viewer/types.js';

function makeLoadedRun(overrides: Partial<LoadedRun> = {}): LoadedRun {
  return {
    timeline: {
      version: 1,
      runId: '2026-01-01T00-00-00',
      testName: 'login flow',
      mode: 'test',
      status: 'failed',
      startedAt: '2026-01-01T00:00:00Z',
      nodes: [
        { id: 'page-1', kind: 'page', title: 'Login', status: 'passed', startedAt: '2026-01-01T00:00:00Z' },
        { id: 'assertion-1', kind: 'assertion', title: 'sees dashboard', status: 'failed', startedAt: '2026-01-01T00:00:01Z' },
      ],
    },
    logs: [],
    runDir: Uri.file('/runs/2026-01-01T00-00-00'),
    ...overrides,
  };
}

/** Minimal RunViewerService fake — only loadRun is exercised by openForRun. */
function fakeService(loaded: LoadedRun | undefined): RunViewerService {
  return { loadRun: async () => loaded, getWorkspaceRoot: () => Uri.file('/workspace') } as unknown as RunViewerService;
}

describe('ViewerPanel', () => {
  it('opens the executed test when a focused canonical run finishes with skipped siblings', async () => {
    const root = mkdtempSync(join(tmpdir(), 'fliwright-viewer-focused-'));
    try {
      const runDir = join(root, 'run-focused');
      const tests = [
        { testId: 'executed', status: 'passed', time: '00:00:01', nodes: [{
          id: 'assertion-1', kind: 'assertion', title: 'visible', status: 'passed',
          startedAt: '2026-11-06T00:00:01Z',
        }] },
        { testId: 'filtered', status: 'skipped', time: '00:00:02', nodes: [] },
      ];
      const manifestTests = tests.map(test => {
        const resultPath = `tests/${test.testId}/attempts/attempt-0/result.json`;
        const attemptDir = join(runDir, resultPath, '..');
        mkdirSync(attemptDir, { recursive: true });
        writeFileSync(join(attemptDir, 'timeline.json'), JSON.stringify({
          version: 2, runId: 'run-focused', testName: test.testId, mode: 'test',
          status: test.status, startedAt: `2026-11-06T${test.time}Z`, nodes: test.nodes,
        }));
        return { testId: test.testId, attempts: [{ attemptId: 'attempt-0', resultPath }] };
      });
      writeFileSync(join(runDir, 'run.json'), JSON.stringify({
        schemaVersion: 1, runId: 'run-focused', status: 'passed', evidenceStatus: 'complete', tests: manifestTests,
      }));
      const service = new RunViewerService();
      vi.spyOn(service, 'getWorkspaceRoot').mockReturnValue(Uri.file('/workspace'));
      vi.spyOn(service, 'getRunsDir').mockResolvedValue(Uri.file(root));
      const panel = new ViewerPanel(Uri.file('/extension'), service);
      const open = vi.spyOn(panel, 'openForRun').mockResolvedValue();

      await panel.openLatest();

      const [directory, selection] = open.mock.calls[0];
      const loaded = await service.loadRun(directory, selection);
      expect(loaded?.timeline.testName).toBe('executed');
      expect(loaded?.timeline.status).toBe('passed');
      expect(loaded?.timeline.nodes).toHaveLength(1);
      expect((await service.listRuns(Uri.file(root))).some(run => run.status === 'skipped')).toBe(true);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('opens the latest failed attempt even when a newer test passed', async () => {
    const passed = { runDir: Uri.file('/runs/newer-pass'), status: 'passed', testId: 'pass', attemptId: 'a' };
    const failed = { runDir: Uri.file('/runs/older-failure'), status: 'failed', testId: 'fail', attemptId: 'b' };
    const service = { getWorkspaceRoot: () => Uri.file('/workspace'), getRunsDir: async () => '/runs',
      listRuns: async () => [passed, failed] } as unknown as RunViewerService;
    const panel = new ViewerPanel(Uri.file('/extension'), service);
    const open = vi.spyOn(panel, 'openForRun').mockResolvedValue();
    await panel.openLatest({ failedOnly: true });
    expect(open).toHaveBeenCalledWith(failed.runDir, failed);
  });

  function createPanel(loaded: LoadedRun | undefined = makeLoadedRun(), service = fakeService(loaded)): {
    panel: ViewerPanel;
    getHtml: () => string;
    getPostedMessages: () => unknown[];
    sendMessage: (msg: unknown) => void;
    close: () => void;
    restore: () => void;
  } {
    const postedMessages: unknown[] = [];
    const messageHandlers: Array<(msg: unknown) => void> = [];
    let onClose: (() => void) | undefined;
    let html = '';

    const mockWebviewPanel = {
      visible: true,
      webview: {
        cspSource: 'vscode-resource:',
        get html() { return html; },
        set html(value: string) { html = value; },
        asWebviewUri(uri: Uri) {
          return Uri.file(`/webview${uri.path}`);
        },
        postMessage(message: unknown) {
          postedMessages.push(message);
          return Promise.resolve(true);
        },
        onDidReceiveMessage(handler: (msg: unknown) => void) {
          messageHandlers.push(handler);
          return { dispose() {} };
        },
      },
      onDidDispose(handler: () => void) {
        onClose = handler;
        return { dispose() {} };
      },
      onDidChangeViewState() {
        return { dispose() {} };
      },
      reveal() {},
      dispose() { onClose?.(); },
    };

    const originalCreate = window.createWebviewPanel;
    (window as any).createWebviewPanel = vi.fn(() => mockWebviewPanel);

    return {
      panel: new ViewerPanel(Uri.file('/extension'), service),
      getHtml: () => html,
      getPostedMessages: () => postedMessages,
      sendMessage: (msg: unknown) => messageHandlers.forEach(h => h(msg)),
      close: () => mockWebviewPanel.dispose(),
      restore: () => { (window as any).createWebviewPanel = originalCreate; },
    };
  }

  it.each([
    { target: 'selected test case', pattern: '^shop Checkout / submit$' },
    { target: 'test file', pattern: undefined },
  ])('streams an attempt for a $target and replays it in the original panel', async ({ pattern }) => {
    const root = mkdtempSync(join(tmpdir(), 'fliwright-viewer-live-'));
    writeFileSync(join(root, 'example.test.ts'), '');
    const service = new RunViewerService();
    const { panel, getPostedMessages, sendMessage, close, restore } = createPanel(undefined, service);
    const controller = new AbortController();
    const run = new LiveTestRun(root, 'live', {
      workspace: Uri.file(root), file: Uri.file(join(root, 'example.test.ts')), name: 'Checkout / submit',
      pattern, recordingOff: false,
    }, controller);
    const status = () => (getPostedMessages() as ViewerInbound[]).filter(message => message.type === 'run').at(-1)?.run;
    const artifactStore = new RunArtifactStore({ runsRoot: root, runId: 'live' });
    const session = new RunSession({ runId: 'live', testId: 'opaque:task', attemptId: 'attempt-0', testName: 'Checkout / submit',
      testFile: 'example.test.ts', testPath: ['shop', 'Checkout / submit'] });
    const journal = new RunProgressJournal(artifactStore, 'opaque:task', 'attempt-0');
    const directory = artifactStore.attemptDir('opaque:task', 'attempt-0');
    const stamp = new Date().toISOString();
    const timeline: TimelineData = { version: 2, runId: 'live', mode: 'test', testName: 'Checkout / submit',
      status: 'running', startedAt: stamp, nodes: [{ id: 'a', kind: 'action', title: 'Tap submit', startedAt: stamp, status: 'running' }] };
    try {
      panel.startTestRun(run);
      const viewId = status()?.viewId;
      expect(status()?.live?.phase).toBe('starting');
      expect(window.createWebviewPanel).toHaveBeenCalledWith('fliwright.traceViewer', expect.stringContaining('Fliwright Run Viewer'),
        expect.objectContaining({ preserveFocus: true }), expect.any(Object));
      run.progress({ filePath: join(root, 'other.test.ts'), titlePath: ['shop', 'Checkout / submit'], status: 'running' });
      run.progress({ filePath: join(root, 'example.test.ts'), titlePath: ['shop', 'Skipped sibling'], status: 'skipped' });
      run.progress({ filePath: join(root, 'example.test.ts'), titlePath: ['shop', 'Checkout / submit'], status: 'running' });
      await artifactStore.writeAttemptResult('another-task', 'attempt-0', new RunSession({ runId: 'live', testId: 'another-task',
        attemptId: 'attempt-0', testName: 'Other test', testFile: 'example.test.ts', testPath: ['Other test'] }).snapshot());
      await artifactStore.writeAttemptResult('opaque:task', 'attempt-0', session.snapshot());
      await journal.append(session.snapshot(), timeline);
      mkdirSync(join(directory, 'logs'), { recursive: true });
      writeFileSync(join(directory, 'logs', 'events.jsonl'), `${JSON.stringify({ id: 'l1', message: 'Waiting for confirmation' })}\n{"unfinished":`);
      await vi.waitFor(() => expect(status()?.timeline.nodes[0]?.title).toBe('Tap submit'));
      expect(status()?.logs.map(log => log.message)).toEqual(['Waiting for confirmation']);
      expect(status()?.screenshotBaseUrl).toContain('/tests/opaque%3Atask/attempts/attempt-0');

      timeline.nodes[0].artifacts = [{ kind: 'screenshot', path: 'tap.png' }];
      writeFileSync(join(directory, 'tap.png'), 'fixture frame');
      await journal.append(session.snapshot(), timeline);
      await vi.waitFor(() => expect(status()?.timeline.nodes[0]?.artifacts?.[0]?.path).toBe('tap.png'));
      sendMessage({ type: 'stopRun', runId: 'stale' });
      expect(controller.signal.aborted).toBe(false);

      writeFileSync(join(directory, 'timeline.json'), JSON.stringify({ ...timeline, status: 'passed', endedAt: stamp,
        nodes: [{ ...timeline.nodes[0], status: 'passed', endedAt: stamp }] }));
      run.finish('passed');
      panel.completeTestRun(run);
      await vi.waitFor(() => expect(status()?.timeline.status).toBe('passed'));
      expect(status()?.live).toBeUndefined();
      expect(status()?.viewId).toBe(viewId);
      expect(status()?.timeline.nodes[0]?.id).toBe('a');
      expect(window.createWebviewPanel).toHaveBeenCalledTimes(1);
      close();
      panel.openTestRun(run);
      expect(status()?.timeline.status).toBe('passed');
    } finally { panel.dispose(); restore(); rmSync(root, { recursive: true, force: true }); }
  });

  it('keeps a focused run active when its panel closes and cancels only the current run', async () => {
    const root = mkdtempSync(join(tmpdir(), 'fliwright-viewer-cancel-'));
    const { panel, close, restore, sendMessage, getPostedMessages } = createPanel(undefined, new RunViewerService());
    const controller = new AbortController();
    const run = new LiveTestRun(root, 'cancel', { workspace: Uri.file(root), file: Uri.file(join(root, 'check.test.ts')),
      name: 'Check', pattern: '^Check$', recordingOff: true }, controller);
    try {
      panel.startTestRun(run);
      close();
      expect(controller.signal.aborted).toBe(false);
      await panel.openLatest();
      sendMessage({ type: 'stopRun', runId: 'cancel' });
      expect(controller.signal.aborted).toBe(true);
      run.finish('interrupted');
      panel.completeTestRun(run);
      await vi.waitFor(() => expect(getPostedMessages()).toContainEqual(expect.objectContaining({
        type: 'run', run: expect.objectContaining({ timeline: expect.objectContaining({ status: 'interrupted' }) }),
      })));
    } finally { panel.dispose(); restore(); rmSync(root, { recursive: true, force: true }); }
  });

  it('follows parallel cases, pins an earlier attempt and reopens that attempt from history', async () => {
    const root = mkdtempSync(join(tmpdir(), 'fliwright-workspace-viewer-'));
    const { panel, restore, close, sendMessage, getPostedMessages } = createPanel(undefined, new RunViewerService());
    const run = new LiveTestRun(root, 'parallel', { workspace: Uri.file(root), name: 'Workspace tests', recordingOff: false }, new AbortController());
    const store = new RunArtifactStore({ runsRoot: root, runId: run.runId });
    const shown = () => (getPostedMessages() as ViewerInbound[]).filter(message => message.type === 'run').at(-1)?.run;
    const progress = (id: string, status: 'queued' | 'running' | 'passed') => run.progress({
      taskId: id, filePath: `${id}.test.ts`, titlePath: ['suite /', 'same > name'], status,
    });
    const write = async (testId: string, attemptId: string, status: 'running' | 'failed' | 'passed') => {
      const session = new RunSession({ runId: run.runId, testId, attemptId, testName: 'same > name', testFile: `${testId}.test.ts`, testPath: ['suite /', 'same > name'] });
      const result = session.snapshot({ status, evidenceStatus: 'complete' });
      await store.writeAttemptResult(testId, attemptId, result);
      const stamp = new Date().toISOString();
      const timeline: TimelineData = { version: 2, mode: 'test', runId: run.runId, testName: testId, startedAt: stamp, status,
        nodes: [{ id: 'shared-node-id', title: `${testId} ${attemptId}`, kind: 'step', startedAt: stamp, status }] };
      const directory = store.attemptDir(testId, attemptId);
      writeFileSync(join(directory, 'timeline.json'), JSON.stringify(timeline));
    };
    try {
      panel.startTestRun(run);
      progress('a', 'queued');
      progress('b', 'queued');
      await vi.waitFor(() => expect(shown()?.cases?.tests.map(test => test.status)).toEqual(['queued', 'queued']));
      progress('a', 'running');
      await write('a', 'attempt-0', 'running');
      await vi.waitFor(() => expect(shown()?.cases?.selectedTestId).toBe('a'));
      progress('b', 'running');
      await write('b', 'attempt-0', 'running');
      await vi.waitFor(() => expect(shown()?.cases?.tests.map(test => test.status)).toEqual(['running', 'running']));
      expect(shown()?.cases?.selectedTestId).toBe('a');
      await write('a', 'attempt-0', 'failed');
      await write('a', 'attempt-1', 'running');
      await vi.waitFor(() => expect(shown()?.cases?.selectedAttemptId).toBe('attempt-1'));
      const viewId = shown()?.viewId;
      sendMessage({ type: 'selectTest', viewId, testId: 'a', attemptId: 'attempt-0' });
      await vi.waitFor(() => expect(shown()?.timeline.nodes[0]?.title).toBe('a attempt-0'));
      expect(shown()?.live).toBeUndefined();
      expect(shown()?.cases?.status).toBe('running');
      expect(shown()?.cases?.tests[0].status).toBe('running');
      await write('a', 'attempt-1', 'passed');
      progress('a', 'passed');
      await vi.waitFor(() => expect(shown()?.cases?.tests[0].status).toBe('passed'));
      expect(shown()?.cases?.selectedAttemptId).toBe('attempt-0');
      sendMessage({ type: 'followRun', viewId });
      await vi.waitFor(() => expect(shown()?.timeline.nodes[0]?.title).toBe('b attempt-0'));
      expect(shown()?.live).toBeDefined();
      await write('b', 'attempt-0', 'passed');
      progress('b', 'passed');
      // Final task status can differ from an earlier failed attempt.
      const old = join(store.attemptDir('a', 'attempt-0'), 'result.json');
      const result = JSON.parse(readFileSync(old, 'utf8'));
      writeFileSync(old, JSON.stringify({ ...result, testOutcome: 'passed', finalized: true }));
      await store.writeManifest({ schemaVersion: 1, runId: run.runId, status: 'passed', evidenceStatus: 'complete', tests: [
        { testId: 'a', attempts: ['attempt-0', 'attempt-1'].map(attemptId => ({ attemptId, resultPath: `tests/a/attempts/${attemptId}/result.json` })) },
        { testId: 'b', attempts: [{ attemptId: 'attempt-0', resultPath: 'tests/b/attempts/attempt-0/result.json' }] },
      ] });
      run.finish('passed');
      panel.completeTestRun(run);
      await vi.waitFor(() => expect(shown()?.cases?.status).toBe('passed'));
      close();
      await panel.openForRun(run.directory, { testId: 'a', attemptId: 'attempt-0' });
      await vi.waitFor(() => expect(shown()?.timeline.nodes[0]?.title).toBe('a attempt-0'));
      expect(shown()?.timeline.status).toBe('failed');
      expect(shown()?.cases?.tests).toHaveLength(2);
    } finally { panel.dispose(); restore(); rmSync(root, { recursive: true, force: true }); }
  });

  it('opens the selected attempt’s raw iOS Simulator log in the editor', async () => {
    const loaded = makeLoadedRun({ hasIosSimulatorLog: true });
    const { panel, sendMessage, restore, getPostedMessages } = createPanel(loaded);
    const doc = { getText: () => 'START Boot simulator' };
    const open = vi.spyOn(workspace, 'openTextDocument').mockResolvedValue(doc as never);
    const show = vi.spyOn(window, 'showTextDocument');
    try {
      await panel.openForRun(loaded.runDir);
      expect(getPostedMessages()).toContainEqual(expect.objectContaining({ type: 'run', run: expect.objectContaining({ hasIosSimulatorLog: true }) }));
      sendMessage({ type: 'openIosSimulatorLog', path: '/ignored/arbitrary-path' });
      await vi.waitFor(() => expect(show).toHaveBeenCalledWith(doc));
      expect(open).toHaveBeenCalledWith(Uri.joinPath(loaded.runDir, 'logs/ios-simulator.log'));
    } finally { open.mockRestore(); show.mockRestore(); restore(); }
  });

  it('creates a webview panel with scripting and run dir + extension roots', async () => {
    const loaded = makeLoadedRun();
    const { panel, restore } = createPanel(loaded);

    await panel.openForRun(loaded.runDir);

    expect(window.createWebviewPanel).toHaveBeenCalledWith(
      'fliwright.traceViewer',
      expect.stringContaining('login flow'),
      expect.anything(),
      {
        enableScripts: true,
        localResourceRoots: [loaded.runDir, Uri.file('/extension')],
      },
    );

    restore();
  });

  it('opens a user-selected portable run folder without searching workspace runs', async () => {
    const { panel, restore } = createPanel(makeLoadedRun());
    const originalDialog = (window as any).showOpenDialog;
    (window as any).showOpenDialog = vi.fn(async () => [Uri.file('/portable/moved-run')]);
    const open = vi.spyOn(panel, 'openRun').mockResolvedValue();
    try {
      await panel.openExportedRun();
      expect((window as any).showOpenDialog).toHaveBeenCalledWith(expect.objectContaining({ canSelectFolders: true, canSelectFiles: false }));
      expect(open).toHaveBeenCalledWith(Uri.file('/portable/moved-run'));
    } finally { (window as any).showOpenDialog = originalDialog; restore(); }
  });

  it('renders shell HTML loading the React bundle and CSS with a nonce CSP', async () => {
    const loaded = makeLoadedRun();
    const { panel, getHtml, restore } = createPanel(loaded);

    await panel.openForRun(loaded.runDir);

    const html = getHtml();
    expect(html).toContain('Content-Security-Policy');
    expect(html).toContain("img-src vscode-resource: data:");
    expect(html).toContain("style-src vscode-resource: 'unsafe-inline'");
    expect(html).toContain('nonce-');
    expect(html).toContain('dist/webview/viewerApp.js');
    expect(html).toContain('dist/webview/tailwind.css');
    expect(html).toContain('<div id="root"></div>');

    restore();
  });

  it('posts the serialized run to the webview on open', async () => {
    const loaded = makeLoadedRun();
    const { panel, getPostedMessages, restore } = createPanel(loaded);

    await panel.openForRun(loaded.runDir);

    const posted = getPostedMessages();
    expect(posted).toHaveLength(1);
    expect((posted[0] as any).type).toBe('run');
    expect((posted[0] as any).run.timeline.testName).toBe('login flow');
    expect((posted[0] as any).run.screenshotBaseUrl).toContain('/webview');
    expect((posted[0] as any).run.traceBaseUrl).toContain('/trace');

    restore();
  });

  it('reposts the run when the webview reports ready', async () => {
    const loaded = makeLoadedRun();
    const { panel, getPostedMessages, sendMessage, restore } = createPanel(loaded);

    await panel.openForRun(loaded.runDir);
    sendMessage({ type: 'ready' });

    expect(getPostedMessages()).toHaveLength(2);
    expect((getPostedMessages()[1] as any).type).toBe('run');

    restore();
  });

  it('generates a report for the displayed attempt and ignores duplicate requests while saving', async () => {
    const loaded = makeLoadedRun({ runDir: Uri.file('/runs/current/tests/task/attempts/retry-1') });
    const { panel, getPostedMessages, sendMessage, restore } = createPanel(loaded);
    let finish!: () => void;
    const generate = vi.spyOn(TestReportService.prototype, 'generateForRun')
      .mockImplementation(() => new Promise(resolve => { finish = () => resolve(undefined); }));
    try {
      await panel.openForRun(loaded.runDir);
      sendMessage({ type: 'generateReport', runId: 'untrusted-other-run' });
      sendMessage({ type: 'generateReport' });
      expect(generate).toHaveBeenCalledExactlyOnceWith(Uri.file('/workspace'), loaded.runDir);
      expect(getPostedMessages()).toContainEqual({ type: 'reportState', generating: true });
      sendMessage({ type: 'ready' });
      expect(getPostedMessages().at(-1)).toEqual({ type: 'reportState', generating: true });
      finish();
      await vi.waitFor(() => expect(getPostedMessages()).toContainEqual({ type: 'reportState', generating: false }));
    } finally { generate.mockRestore(); restore(); }
  });

  it('does not generate a report for a running viewer', async () => {
    const loaded = makeLoadedRun();
    loaded.timeline.status = 'running';
    const { panel, sendMessage, restore } = createPanel(loaded);
    const generate = vi.spyOn(TestReportService.prototype, 'generateForRun').mockResolvedValue(undefined);
    try {
      await panel.openForRun(loaded.runDir);
      sendMessage({ type: 'generateReport' });
      expect(generate).not.toHaveBeenCalled();
    } finally { generate.mockRestore(); restore(); }
  });

  it('writes Copy-prompt text to the clipboard', async () => {
    const loaded = makeLoadedRun();
    const { panel, sendMessage, restore } = createPanel(loaded);
    await panel.openForRun(loaded.runDir);

    const writeSpy = vi.fn(async () => undefined);
    const originalWrite = env.clipboard.writeText;
    env.clipboard.writeText = writeSpy;

    sendMessage({ type: 'copy', text: 'failure prompt block' });
    await Promise.resolve();

    expect(writeSpy).toHaveBeenCalledWith('failure prompt block');

    env.clipboard.writeText = originalWrite;
    restore();
  });

  it('handles openSource by opening the document', async () => {
    const loaded = makeLoadedRun();
    const { panel, sendMessage, restore } = createPanel(loaded);
    await panel.openForRun(loaded.runDir);

    const showSpy = vi.fn(async () => ({ selection: undefined, revealRange() {} }));
    const originalShow = window.showTextDocument;
    (window as any).showTextDocument = showSpy;

    sendMessage({ type: 'openSource', file: '/test/foo.ts', line: 10, column: 3 });
    await Promise.resolve();

    expect(showSpy).toHaveBeenCalled();

    (window as any).showTextDocument = originalShow;
    restore();
  });
});
