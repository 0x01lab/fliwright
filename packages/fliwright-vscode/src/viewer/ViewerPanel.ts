import { IOS_SIMULATOR_LOG_PATH } from '@fliwright/core';
// packages/fliwright-vscode/src/viewer/ViewerPanel.ts
import * as vscode from 'vscode';
import { RunViewerService, type LoadedRun, type RunSelection } from '../runviewer/RunViewerService.js';
import { LiveTestRun, type LiveRunSnapshot } from '../runviewer/LiveTestRun.js';
import type { SerializableRun, ViewerInbound, ViewerOutbound } from '../webview/viewer/types.js';
import { TIMELINE_TRACE_DIR } from './timelineConstants.js';
import { TestReportService } from '../testing/TestReportService.js';

/** Maximum log events posted to the webview in one shot (keeps postMessage snappy). */
const LOG_CAP = 2000;
const LIVE_REFRESH_MS = 400;

/**
 * Single, reusable viewer WebviewPanel that unifies the old inline-HTML Trace
 * Viewer and Run Viewer. Backed by {@link RunViewerService} (timeline + logs +
 * trace) and rendered by the bundled React app at `dist/webview/viewerApp.js`.
 *
 * Mirrors the recording-canvas host pattern (nonce CSP, `ready` handshake,
 * postMessage protocol) and the Run Viewer's data-loading entry points
 * (`openWithPicker`/`openLatest`/`openForRun`/`openRun`).
 */
export class ViewerPanel {
  private panel: vscode.WebviewPanel | undefined;
  /** The directory containing the displayed attempt's evidence. */
  private runDir: vscode.Uri | undefined;
  private resourceRoot?: vscode.Uri;
  private lastRun: SerializableRun | undefined;
  private activeTest?: LiveTestRun;
  private lastTest?: LiveTestRun;
  private displayedTest?: LiveTestRun;
  private postedSnapshot?: LiveRunSnapshot;
  private poll?: ReturnType<typeof setTimeout>;
  private readonly reading = new Set<LiveTestRun>();
  private navigation = 0;
  private selectionRevision = 0;
  private readonly service: RunViewerService;
  private readonly reports = new TestReportService();
  private generatingReport = false;
  private activity?: string;
  private followingLatest = false;

  /** Refresh an existing live viewer without moving focus or replacing a picked history item. */
  async followReport(directory: vscode.Uri): Promise<void> {
    const panel = this.panel;
    const navigation = this.navigation;
    if (!panel || !this.followingLatest || this.activeTest || this.displayedTest?.directory.toString() === directory.toString()) return;
    const manifest = await this.service.loadManifest(directory);
    if (!manifest || manifest.status === 'running' || navigation !== this.navigation || panel !== this.panel || !this.followingLatest) return;
    const run = LiveTestRun.fromManifest(directory, manifest, {});
    this.clearLiveView();
    this.displayedTest = run;
    this.publishTestRun(run, run.initialSnapshot());
    await this.refreshTestRun();
  }

  setActivity(label?: string): void {
    this.activity = label;
    void this.panel?.webview.postMessage({ type: 'activity', label });
  }

  constructor(
    private readonly extensionUri: vscode.Uri,
    service?: RunViewerService,
  ) {
    this.service = service ?? new RunViewerService();
  }

  /** Prompt the user to pick a run (newest-first), then open it. */
  async openWithPicker(): Promise<void> {
    const root = this.service.getWorkspaceRoot();
    if (!root) {
      vscode.window.showWarningMessage('No workspace folder open.');
      return;
    }
    const runsDir = await this.service.getRunsDir(root);
    if (!runsDir) {
      vscode.window.showWarningMessage('No run data found in the configured runs directory for this workspace.');
      return;
    }
    const runs = await this.service.listRuns(runsDir);
    if (runs.length === 0) {
      vscode.window.showWarningMessage('No run evidence found in the configured runs directory for this workspace.');
      return;
    }

    const items = runs.map(r => ({
      label: `${statusIcon(r.status)} ${r.testName}`,
      description: `${stampLabel(r.runId)} · ${r.mode}`,
      detail: `${r.status} · ${r.nodeCount} node(s)${r.endedAt ? ' · ' + r.runId : ''}`,
      runDir: r.runDir,
      selection: { testId: r.testId, attemptId: r.attemptId },
    }));
    const picked = await vscode.window.showQuickPick(items, {
      placeHolder: 'Select a run to view',
      matchOnDescription: true,
      matchOnDetail: true,
    });
    if (!picked) return;
    await this.openForRun(picked.runDir, picked.selection);
  }

  /** Open the most recent executed attempt; filtered tests have no replay data. */
  async openLatest(options: { failedOnly?: boolean } = {}): Promise<void> {
    if (!options.failedOnly && this.activeTest?.active) {
      this.openTestRun(this.activeTest);
      return;
    }
    const root = this.service.getWorkspaceRoot();
    if (!root) {
      vscode.window.showWarningMessage('No workspace folder open.');
      return;
    }
    const runsDir = await this.service.getRunsDir(root);
    if (!runsDir) {
      vscode.window.showWarningMessage('No run data found in the configured runs directory for this workspace.');
      return;
    }
    const allRuns = await this.service.listRuns(runsDir);
    const runs = allRuns.filter(run => options.failedOnly
      ? run.status === 'failed' || run.status === 'interrupted'
      : run.status !== 'skipped');
    const lastTest = this.lastTest;
    if (!options.failedOnly && lastTest && (!runs.length || lastTest.directory.toString() === runs[0].runDir.toString()
      || lastTest.startedAt > runs[0].startedAt)) {
      this.openTestRun(lastTest);
      return;
    }
    if (runs.length === 0) {
      vscode.window.showWarningMessage(options.failedOnly ? 'No failed or interrupted runs found for this workspace.'
        : 'No executed runs found for this workspace. Skipped tests have no replay data.');
      return;
    }
    await this.openForRun(runs[0].runDir, runs[0]);
  }

  /** Load and display a specific run directory. */
  async openForRun(runDir: vscode.Uri, selection: RunSelection = {}): Promise<void> {
    this.followingLatest = false;
    if (this.activeTest?.active && this.activeTest.directory.toString() === runDir.toString()) {
      this.openTestRun(this.activeTest);
      return;
    }
    const navigation = ++this.navigation;
    const manifest = await this.service.loadManifest?.(runDir);
    if (navigation !== this.navigation) return;
    if (manifest && (manifest.tests.length > 1 || manifest.tests.some(test => test.attempts.length > 1))) {
      this.openTestRun(LiveTestRun.fromManifest(runDir, manifest, selection));
      return;
    }
    const loaded = await this.service.loadRun(runDir, selection);
    if (navigation !== this.navigation) return;
    if (!loaded) {
      vscode.window.showWarningMessage('Could not read evidence for this run.');
      return;
    }
    this.clearLiveView();
    const panel = this.ensurePanel(loaded.runDir, loaded.timeline.testName);
    this.publish(loaded, loaded.runDir);
    panel.reveal(vscode.ViewColumn.Beside);
  }

  /** Alias of {@link openForRun}; intent-revealing entry for view-button handlers. */
  async openRun(runDir: vscode.Uri, selection: RunSelection = {}): Promise<void> {
    await this.openForRun(runDir, selection);
  }

  /** Open a portable export independently of the current workspace's runs root. */
  async openExportedRun(): Promise<void> {
    const selected = await vscode.window.showOpenDialog({
      title: 'Open Exported Fliwright Run', canSelectFolders: true, canSelectFiles: false, canSelectMany: false,
    });
    if (selected?.[0]) await this.openRun(selected[0]);
  }

  startTestRun(run: LiveTestRun): void {
    this.followingLatest = true;
    this.activeTest = run;
    this.lastTest = run;
    this.openTestRun(run, true);
  }

  openTestRun(run: LiveTestRun, preserveFocus = false): void {
    ++this.navigation;
    if (run !== this.displayedTest) this.clearLiveView();
    this.displayedTest = run;
    const snapshot = run.initialSnapshot();
    const panel = this.ensurePanel(run.directory, snapshot.timeline.testName, preserveFocus);
    this.publishTestRun(run, snapshot);
    panel.reveal(vscode.ViewColumn.Beside, preserveFocus);
    void this.refreshTestRun();
  }

  completeTestRun(run: LiveTestRun): void {
    if (this.activeTest === run) this.activeTest = undefined;
    if (this.displayedTest === run) void this.refreshTestRun();
  }

  dispose(): void {
    ++this.navigation;
    this.clearLiveView();
    this.activeTest = undefined;
    this.lastTest = undefined;
    this.panel?.dispose();
  }

  private ensurePanel(root: vscode.Uri, testName: string, preserveFocus = false): vscode.WebviewPanel {
    if (!this.panel) {
      const panel = vscode.window.createWebviewPanel(
        'fliwright.traceViewer',
        `Fliwright Run Viewer: ${testName}`,
        preserveFocus ? { viewColumn: vscode.ViewColumn.Beside, preserveFocus } : vscode.ViewColumn.Beside,
        {
          enableScripts: true,
          localResourceRoots: [root, this.extensionUri],
        },
      );
      this.panel = panel;
      this.resourceRoot = root;
      panel.onDidDispose(() => {
        if (this.panel !== panel) return;
        this.clearLiveView();
        this.followingLatest = false;
        this.panel = undefined;
        this.resourceRoot = undefined;
        this.runDir = undefined;
        this.lastRun = undefined;
      });
      panel.onDidChangeViewState(({ webviewPanel }) => {
        if (webviewPanel.visible) void this.refreshTestRun();
        else clearTimeout(this.poll);
      });
      panel.webview.onDidReceiveMessage((msg: ViewerOutbound) => {
        if (this.panel === panel) void this.handleMessage(msg);
      });
      panel.webview.html = this.renderHtml(panel.webview);
    }
    return this.panel;
  }

  private clearLiveView(): void {
    clearTimeout(this.poll);
    this.displayedTest = undefined;
    this.postedSnapshot = undefined;
  }

  private async refreshTestRun(): Promise<void> {
    const run = this.displayedTest;
    if (!run || !this.panel?.visible || this.reading.has(run)) return;
    const panel = this.panel;
    const revision = this.selectionRevision;
    clearTimeout(this.poll);
    this.reading.add(run);
    try {
      const snapshot = await run.read(this.service);
      if (this.panel === panel && this.displayedTest === run && revision === this.selectionRevision
        && (run.active || snapshot.cases?.status !== 'running' && !snapshot.live)) {
        this.publishTestRun(run, snapshot);
      }
    } finally {
      this.reading.delete(run);
      // Read again after runner finalization if the previous read was already in flight.
      if (this.panel === panel && panel.visible && this.displayedTest === run && (run.active || revision !== this.selectionRevision
        || this.postedSnapshot?.cases?.status === 'running' || this.postedSnapshot?.live)) {
        this.poll = setTimeout(() => { void this.refreshTestRun(); }, run.active && revision === this.selectionRevision ? LIVE_REFRESH_MS : 0);
      } else if (this.panel !== panel && this.displayedTest === run) {
        void this.refreshTestRun();
      }
    }
  }

  private publishTestRun(run: LiveTestRun, snapshot: LiveRunSnapshot): void {
    if (this.postedSnapshot === snapshot) return;
    this.postedSnapshot = snapshot;
    this.publish(snapshot, run.directory, run.directory.toString());
  }

  private publish(loaded: LiveRunSnapshot, root: vscode.Uri, viewId?: string): void {
    if (!this.panel) return;
    if (this.resourceRoot?.toString() !== root.toString()) {
      this.panel.webview.options = { ...this.panel.webview.options, localResourceRoots: [root, this.extensionUri] };
      this.resourceRoot = root;
    }
    this.runDir = loaded.runDir;
    this.panel.title = `Fliwright Run Viewer: ${loaded.timeline.testName}`;
    this.lastRun = this.toSerializableRun(loaded, this.panel.webview);
    this.lastRun.viewId = viewId;
    this.postRun();
  }

  private postRun(): void {
    if (!this.panel || !this.lastRun) return;
    const message: ViewerInbound = { type: 'run', run: this.lastRun };
    void this.panel.webview.postMessage?.(message);
    if (this.generatingReport) this.postReportState();
  }

  private async handleMessage(msg: ViewerOutbound): Promise<void> {
    if (msg.type === 'ready') {
      if (this.activity) this.setActivity(this.activity);
      this.postRun();
      return;
    }
    if (msg.type === 'stopRun') {
      const run = this.displayedTest;
      if (run?.runId === msg.runId && run === this.activeTest) {
        run.stop();
        void this.refreshTestRun();
      }
      return;
    }
    if (msg.type === 'selectTest' || msg.type === 'followRun') {
      const run = this.displayedTest;
      if (!run || run.directory.toString() !== msg.viewId) return;
      if (msg.type === 'selectTest' && !run.select(msg.testId, msg.attemptId)) return;
      if (msg.type === 'followRun') run.follow();
      ++this.selectionRevision;
      void this.refreshTestRun();
      return;
    }
    if (msg.type === 'copy') {
      try {
        await vscode.env.clipboard.writeText(msg.text);
      } catch {
        /* clipboard may be unavailable in some hosts */
      }
      return;
    }
    if (msg.type === 'openIosSimulatorLog') {
      if (!this.runDir || !this.lastRun?.hasIosSimulatorLog) return;
      try {
        const document = await vscode.workspace.openTextDocument(vscode.Uri.joinPath(this.runDir, IOS_SIMULATOR_LOG_PATH));
        await vscode.window.showTextDocument(document);
      } catch {
        void vscode.window.showWarningMessage('Could not open the iOS Simulator log for this attempt.');
      }
      return;
    }
    if (msg.type === 'openSource') {
      await this.openSource(msg.file, msg.line, msg.column);
      return;
    }
    if (msg.type === 'requestSnapshot') {
      await this.handleRequestSnapshot(msg.path, msg.evidenceId);
      return;
    }
    if (msg.type === 'generateReport') {
      if (!this.runDir || this.generatingReport || (this.lastRun?.cases?.status ?? this.lastRun?.timeline.status) === 'running'
        || this.lastRun?.cases && !this.lastRun.cases.reportAvailable) return;
      const directory = this.displayedTest?.directory ?? this.runDir;
      this.generatingReport = true;
      this.postReportState();
      try {
        await this.reports.generateForRun(this.service.getWorkspaceRoot(), directory);
      } finally {
        this.generatingReport = false;
        this.postReportState();
      }
    }
  }

  private postReportState(): void {
    const message: ViewerInbound = { type: 'reportState', generating: this.generatingReport };
    void this.panel?.webview.postMessage(message);
  }

  /** Read a snapshot artifact (relative to the run dir) and post its parsed JSON back. */
  private async handleRequestSnapshot(path: string, evidenceId: string): Promise<void> {
    const panel = this.panel;
    const directory = this.runDir;
    if (!panel || !directory || evidenceId !== this.lastRun?.screenshotBaseUrl) return;
    let data: unknown = null;
    try {
      const uri = vscode.Uri.joinPath(directory, path);
      const buf = await vscode.workspace.fs.readFile(uri);
      data = JSON.parse(Buffer.from(buf).toString('utf8'));
    } catch {
      data = null;
    }
    if (this.panel === panel && this.runDir === directory) void panel.webview.postMessage({ type: 'snapshot', path, evidenceId, data });
  }

  private async openSource(file: string, line?: number, column?: number): Promise<void> {
    try {
      const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
      const editor = await vscode.window.showTextDocument(doc);
      const posLine = Math.max((line ?? 1) - 1, 0);
      const posCol = Math.max((column ?? 1) - 1, 0);
      const position = new vscode.Position(posLine, posCol);
      editor.selection = new vscode.Selection(position, position);
      editor.revealRange(new vscode.Range(position, position));
    } catch {
      vscode.window.showWarningMessage(`Could not open source: ${file}`);
    }
  }

  private toSerializableRun(loaded: LiveRunSnapshot, webview: vscode.Webview): SerializableRun {
    const total = loaded.logs.length;
    const logs = total > LOG_CAP ? loaded.logs.slice(total - LOG_CAP) : loaded.logs;
    const run: SerializableRun = {
      timeline: loaded.timeline,
      logs,
      runId: loaded.timeline.runId,
      screenshotBaseUrl: webview.asWebviewUri(loaded.runDir).toString(),
      traceBaseUrl: webview.asWebviewUri(vscode.Uri.joinPath(loaded.runDir, TIMELINE_TRACE_DIR)).toString(),
    };
    if (loaded.trace) run.trace = loaded.trace;
    if (loaded.live) run.live = loaded.live;
    if (loaded.cases) run.cases = loaded.cases;
    if (loaded.executionMessage) run.executionMessage = loaded.executionMessage;
    if (loaded.parity) run.parity = loaded.parity;
    if (loaded.hasIosSimulatorLog) run.hasIosSimulatorLog = true;
    if (total > LOG_CAP || loaded.logsTruncated) {
      run.logsTruncated = true;
      if (!loaded.logsTruncated) run.logsTotal = total;
    }
    return run;
  }

  private renderHtml(webview: vscode.Webview): string {
    const nonce = getNonce();
    const scriptUri = resourceUri(webview, this.extensionUri, 'dist/webview/viewerApp.js');
    const styleUri = resourceUri(webview, this.extensionUri, 'dist/webview/tailwind.css');
    const cspSource = webview.cspSource ?? 'vscode-resource:';

    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${cspSource} data:; style-src ${cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link nonce="${nonce}" rel="stylesheet" href="${styleUri}">
  <title>Fliwright Run Viewer</title>
</head>
<body>
  <div id="root"></div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}

function resourceUri(webview: vscode.Webview, extensionUri: vscode.Uri, relativePath: string): string {
  if (typeof webview.asWebviewUri !== 'function') return relativePath;
  return webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, ...relativePath.split('/'))).toString();
}

function statusIcon(status: string): string {
  if (status === 'passed') return '✓';
  if (status === 'failed') return '✗';
  if (status === 'running') return '◐';
  return '○';
}

/** Turn a runId like "2026-06-21T08-54-47-auto-login-fill" into "2026-06-21 08:54:47". */
function stampLabel(runId: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})/.exec(runId);
  if (!m) return runId;
  return `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]}`;
}

function getNonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let result = '';
  for (let i = 0; i < 32; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}
