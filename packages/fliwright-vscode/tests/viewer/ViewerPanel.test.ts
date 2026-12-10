import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { env, Uri, window, workspace } from 'vscode';
import type { LoadedRun } from '../../src/runviewer/RunViewerService.js';
import { RunViewerService } from '../../src/runviewer/RunViewerService.js';
import { ViewerPanel } from '../../src/viewer/ViewerPanel.js';
import { TestReportService } from '../../src/testing/TestReportService.js';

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

  function createPanel(loaded: LoadedRun | undefined = makeLoadedRun()): {
    panel: ViewerPanel;
    getHtml: () => string;
    getPostedMessages: () => unknown[];
    sendMessage: (msg: unknown) => void;
    restore: () => void;
  } {
    const postedMessages: unknown[] = [];
    const messageHandlers: Array<(msg: unknown) => void> = [];
    let html = '';

    const mockWebviewPanel = {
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
      onDidDispose() {
        return { dispose() {} };
      },
      reveal() {},
      dispose() {},
    };

    const originalCreate = window.createWebviewPanel;
    (window as any).createWebviewPanel = vi.fn(() => mockWebviewPanel);

    return {
      panel: new ViewerPanel(Uri.file('/extension'), fakeService(loaded)),
      getHtml: () => html,
      getPostedMessages: () => postedMessages,
      sendMessage: (msg: unknown) => messageHandlers.forEach(h => h(msg)),
      restore: () => { (window as any).createWebviewPanel = originalCreate; },
    };
  }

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
