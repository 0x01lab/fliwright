import { setupServer } from './session/ServerStartup.js';
import { showExploreTasks } from './session/ExploreTasks.js';
import * as fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { configureDevelopmentCLI, serverEntry as resolveServerEntry, restartServer, uniqueSession } from '@fliwright/client';
import { followActivity } from './session/SharedActivity.js';
import { sharedRunLabel } from './status/sharedRun.js';
import type { FliwrightFlowDocument, FormAnalyzeResult, FormFillResult, RecordingCheckpointCandidate } from '@fliwright/core';

import { projectJob, projectOperation } from './session/ProjectJob.js';
import { TestCatalogCollector } from './testing/TestCatalogCollector.js';
import {
  resolveFliwrightRuntimeRoot,
  buildFlowReviewBundle,
  buildFlowReviewPlan,

  mockRuleController,
  sanitizeFlowFileId,
  prepareRecordingCheckpoints,
  confirmRecordingCheckpoint,
} from '@fliwright/core';
import { getWorkspaceRoot, loadConfig, platformRunStrategy, loadWorkspaceConfig, resolveWorkspacePath } from './config.js';
import { invalidateWorkspaceProjectConfig, loadWorkspaceProjectConfig } from './WorkspaceProjectConfig.js';
import { registerSupportSettingsView, showMissingSupportSetting } from './support/SupportSettingsView.js';
import { FlowFileService } from './flows/FlowFileService.js';
import { formRuleSnippetForField, formRulesFileName, FormHelperService, formatFormFillDebug, dataSetLabels } from './form/FormHelperService.js';
import { FormRuleService } from './form/FormRuleService.js';
import { RecorderService, recordingEditorViewType, resolveRecordingTestName } from './recording/RecorderService.js';
import { recordAfterPassingTest } from './recording/recordAfterTest.js';
import { FliwrightCodeLensProvider } from './runner/FliwrightCodeLensProvider.js';
import { TestDiscoveryService } from './runner/TestDiscoveryService.js';
import { ProjectTestRunner } from './runner/ProjectTestRunner.js';
import { ScriptDiscoveryService } from './scripts/ScriptDiscoveryService.js';
import { ScriptRunner } from './scripts/ScriptRunner.js';
import { ScreenshotPreviewPanel, ScreenshotService } from './screenshot/ScreenshotService.js';
import { FliwrightSession } from './session/FliwrightSession.js';
import { VmServiceDebugOutput } from './session/VmServiceDiscovery.js';
import { VmServiceConnectionController } from './session/VmServiceConnectionController.js';
import { MockConfigService } from './sandbox/MockConfigService.js';
import { clearFlutterMockRoutes, formatMockRuleDebug, SandboxService } from './sandbox/SandboxService.js';
import { WebSocketMockConfigService } from './websocket/WebSocketMockConfigService.js';
import { WebSocketMockService } from './websocket/WebSocketMockService.js';
import { STATE_PROVIDER_DOCUMENT_SCHEME, StateProviderDocumentProvider } from './state/StateProviderDocumentProvider.js';
import { StateInjectionService } from './state/StateInjectionService.js';
import { StatusBarService } from './status/StatusBarService.js';
import type { FailureTreeEntry, FlowFileEntry, FormAnalyzeFieldEntry, FormRulesEntry, FormRulesFile, InvalidFileEntry, MockEndpointEntry, MockRuleEntry, RunResult, ScriptFileEntry, StateProviderEntry, WebSocketMockCallEntry, WebSocketMockProfileEntry, WebSocketMockPushEntry } from './types.js';
import { DevicesTreeProvider } from './views/DevicesTreeProvider.js';
import { FlowsTreeProvider } from './views/FlowsTreeProvider.js';
import { FormDataTreeProvider } from './views/FormDataTreeProvider.js';
import { MockApiTreeProvider, mockFileNameFromInput, toggleActiveMockRules } from './views/MockApiTreeProvider.js';
import { WebSocketMockTreeProvider } from './views/WebSocketMockTreeProvider.js';
import { MockApiSearchController } from './views/MockApiSearchController.js';
import { ScriptsTreeProvider } from './views/ScriptsTreeProvider.js';
import { StateTreeProvider } from './views/StateTreeProvider.js';
import { TestsTreeProvider } from './views/TestsTreeProvider.js';
import { watchTestCollection } from './testing/TestCollectionWatcher.js';
import { TestStatusStore } from './testing/TestStatusStore.js';
import { TestReportService } from './testing/TestReportService.js';
import type { TestTreeNode } from './testing/types.js';
import { relPathOf } from './testing/relPath.js';
import { RunArtifactStore } from './testing/RunArtifactStore.js';
import { FailurePanel } from './webview/FailurePanel.js';
import { EditorBridge } from './editor/EditorBridge.js';
import { TestEditorProvider } from './editor/TestEditorProvider.js';
import { setEditorOutput } from './editor/TestEditorPanel.js';
import { RecordingPanel } from './webview/RecordingPanel.js';
import { ViewerPanel } from './viewer/ViewerPanel.js';
import { LiveTestRun } from './runviewer/LiveTestRun.js';
import { RunViewerService } from './runviewer/RunViewerService.js';
import { ServerTddLoopStatusSource } from './tddloop/ServerTddLoopStatusSource.js';
import { TddLoopController } from './tddloop/index.js';
import { TraceStore } from '@fliwright/core';

let output: vscode.OutputChannel;
let disposeTestRuns: (() => Promise<void>) | undefined;
const CONNECTION_HEALTH_CHECK_INTERVAL_MS = 5000;

export async function activate(context: vscode.ExtensionContext) {
  output = vscode.window.createOutputChannel('Fliwright');
  context.subscriptions.push(output);
  context.subscriptions.push(registerSupportSettingsView(context.extensionUri));
  setEditorOutput(output);

  const mockService = new MockConfigService();
  const websocketMockConfigService = new WebSocketMockConfigService();
  const formService = new FormRuleService();
  configureDevelopmentCLI(context.extensionMode === vscode.ExtensionMode.Development || context.extensionMode === vscode.ExtensionMode.Test
    ? path.resolve(context.extensionPath, '../fliwright-cli/dist/index.js') : undefined);
  try { resolveServerEntry(); }
  catch (error) {
    void vscode.window.showErrorMessage(messageOf(error));
    return;
  }
  const session = new FliwrightSession({ get entry() { return resolveServerEntry(); } });
  const sandboxService = new SandboxService();
  const websocketMockService = new WebSocketMockService();
  const formHelperService = new FormHelperService();
  formHelperService.setDebugLogger((message) => output.appendLine(message));
  const testDiscoveryService = new TestDiscoveryService();
  const scriptDiscoveryService = new ScriptDiscoveryService();
  const runner = new ProjectTestRunner();
  const scriptRunner = new ScriptRunner();
  const screenshotService = new ScreenshotService();
  const screenshotTarget = () => {
    if (!session.sessionId || !vscode.workspace.isTrusted) throw new Error('Connect to the app in a trusted workspace first.');
    return { cwd: requireWorkspaceRoot().fsPath, sessionId: session.sessionId, entry: resolveServerEntry() };
  };
  const screenshotPreviewPanel = new ScreenshotPreviewPanel();
  const flowFileService = new FlowFileService();
  const recorderService = new RecorderService();
  context.subscriptions.push(recorderService);
  const stateService = new StateInjectionService();
  const stateProviderDocuments = new StateProviderDocumentProvider();
  const devicesTree = new DevicesTreeProvider();
  const mockTree = new MockApiTreeProvider(mockService);
  await vscode.commands.executeCommand('setContext', 'fliwright.mockApis.activeOnly', mockTree.activeOnly);
  const mockApiSearch = new MockApiSearchController(mockTree);
  context.subscriptions.push(
    mockApiSearch,
    vscode.commands.registerCommand('fliwright.exploreTasks', () => showExploreTasks(getWorkspaceRoot()?.fsPath)),
    vscode.commands.registerCommand('fliwright.searchMockApis', () => mockApiSearch.show()),
    vscode.commands.registerCommand('fliwright.clearMockApiSearch', () => mockApiSearch.clear()),
    vscode.commands.registerCommand('fliwright.toggleActiveMockRules', async () => {
      await runCommand('Filter Active Mock Rules', () => toggleActiveMockRules(
        mockTree,
        () => requestMockStateSync('active-only filter enabled'),
      ));
    }),
  );
  const websocketMockTree = new WebSocketMockTreeProvider(websocketMockConfigService);
  const formTree = new FormDataTreeProvider(formService);
  const runArtifactStore = new RunArtifactStore();
  // Resolve runsRoot from fliwright.config.ts (default: ~/.fliwright/<project-path>/runs).
  // Best-effort: if the workspace root is unavailable or mkdir fails, fall back to
  // undefined so run recording is skipped (the tests tree still works against an
  // empty in-memory store). The store is always constructed so TestsTreeProvider
  // gets its second arg (loadIndex tolerates a missing index.json).
  let runsRoot: string | undefined;
  const statusStore = new TestStatusStore(() => runsRoot ?? '');
  const testCatalog = new TestCatalogCollector();
  const testsTree = new TestsTreeProvider(testDiscoveryService, statusStore, testCatalog,
    message => output.appendLine(`[Fliwright] ${message}`));
  context.subscriptions.push(testsTree, watchTestCollection(testsTree, () => runsRoot));
  const initializeRunsRoot = async () => {
    const workspaceRoot = getWorkspaceRoot();
    if (!workspaceRoot) return;
    try {
      runsRoot = await runArtifactStore.ensureRunsDir(workspaceRoot);
    } catch (err) {
      output.appendLine(`[Fliwright] Failed to ensure runs root: ${err instanceof Error ? err.message : String(err)}`);
      runsRoot = undefined;
    }
  };
  if (vscode.workspace.isTrusted) await initializeRunsRoot();
  context.subscriptions.push(vscode.workspace.onDidGrantWorkspaceTrust(() => { void initializeRunsRoot(); }));
  const scriptsTree = new ScriptsTreeProvider(scriptDiscoveryService);
  const flowsTree = new FlowsTreeProvider();
  const stateTree = new StateTreeProvider();
  const statusBar = new StatusBarService();
  const failurePanel = new FailurePanel(context.extensionUri);
  const recordingPanel = new RecordingPanel(context.extensionUri, {
    onClose: () => {
      if (recorderService.getSession().status === 'recording') {
        session.setConnectedIdle();
        updateRecordingViews(recorderService.reset());
      }
    },
    onSetFrameIncluded: async (frameId, included) => {
      try {
        const recording = await recorderService.setFrameIncluded(frameId, included, getWorkspaceRoot());
        updateRecordingViews(recording);
        flowsTree.refresh();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        output.appendLine(`Failed to update recorded frame: ${message}`);
        vscode.window.showWarningMessage(message);
      }
    },
    onUpdateFlow: async (flow) => {
      try {
        const recording = await recorderService.updateFlow(flow, getWorkspaceRoot());
        updateRecordingViews(recording);
        flowsTree.refresh();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        output.appendLine(`Failed to update recording flow: ${message}`);
        vscode.window.showWarningMessage(message);
      }
    },
    onCleanFlow: async (options) => {
      try {
        const result = await recorderService.cleanFlow(options, getWorkspaceRoot());
        if (result.applied) {
          updateRecordingViews(recorderService.getSession());
          flowsTree.refresh();
        }
        return result;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        output.appendLine(`Failed to clean recording flow: ${message}`);
        vscode.window.showWarningMessage(message);
        throw error;
      }
    },
    onReviewRecordingCheckpoints: async (checkpoints: RecordingCheckpointCandidate[]) => {
      try {
        const root = requireWorkspaceRoot();
        const current = recorderService.getSession();
        let scenarioName = current.generationOptions?.scenarioName;
        if (!scenarioName) {
          const project = await loadWorkspaceProjectConfig(root);
          scenarioName = await vscode.window.showQuickPick(Object.keys(project.scenarios ?? {}), {
            title: 'Choose the deterministic scenario for this test',
          });
        }
        if (!scenarioName) return;
        const reviewed = await recorderService.reviewAutomation(root, {
          ...current.generationOptions,
          mode: 'test',
          scenarioName,
          checkpoints,
        });
        updateRecordingViews(reviewed);
        recordingPanel.open(reviewed);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        output.appendLine(`Failed to review recording checkpoints: ${message}`);
        vscode.window.showWarningMessage(message);
      }
    },
  });
  const viewerPanel = new ViewerPanel(context.extensionUri);
  const runViewerService = new RunViewerService();
  void updateRecordingContext(recorderService.getSession());

  context.subscriptions.push(session);
  context.subscriptions.push(viewerPanel);
  context.subscriptions.push(screenshotPreviewPanel);
  context.subscriptions.push(statusBar);
  context.subscriptions.push(
    stateProviderDocuments,
    vscode.workspace.registerTextDocumentContentProvider(STATE_PROVIDER_DOCUMENT_SCHEME, stateProviderDocuments),
  );
  context.subscriptions.push(session.onDidChangeState((state) => {
    devicesTree.setState(state);
    statusBar.setConnectionState(state);
    void vscode.commands.executeCommand('setContext', 'fliwright.connected', isActiveSessionState(state.status));
  }));

  const debugOutputs = new Map<string, VmServiceDebugOutput>();
  const connectionController = new VmServiceConnectionController(
    async (options) => {
      try {
        return await discoverAndConnect(options);
      } catch (error) {
        await session.disconnect();
        mockTree.setAppliedRules([]);
        throw error;
      }
    },
    (error) => output.appendLine(`Automatic VM Service discovery failed: ${messageOf(error)}`),
  );
  let healthCheckTimer: ReturnType<typeof setInterval> | undefined;
  let healthCheckInFlight = false;
  let mockSyncInFlight: Promise<void> | undefined;
  let mockSyncQueued = false;
  let websocketMockSupported: boolean | undefined;
  const stateProviderWatches = new Map<string, () => void>();

  let pendingDebugTarget: VmServiceDebugOutput | undefined;
  const rememberDebugMessage = (debugOutput: VmServiceDebugOutput, message: unknown) => {
    const latestUrl = debugOutput.accept(message);
    if (!latestUrl) return;

    if (!loadConfig().autoDiscoverVmService || !vscode.workspace.isTrusted) return;
    pendingDebugTarget = debugOutput;
    scheduleAutoConnect('Flutter debug output', 100, {
      forceReconnect: true,
    });
  };

  const scheduleAutoConnect = (reason: string, delayMs = 0, options: { forceReconnect?: boolean } = {}) => {
    if (!loadConfig().autoDiscoverVmService) return;
    connectionController.schedule({ reason, interactive: false, forceReconnect: options.forceReconnect }, delayMs);
  };

  const stopHealthCheck = () => {
    if (!healthCheckTimer) return;
    clearInterval(healthCheckTimer);
    healthCheckTimer = undefined;
  };

  const startHealthCheck = () => {
    stopHealthCheck();
    healthCheckTimer = setInterval(() => {
      if (healthCheckInFlight) return;
      if (!isActiveSessionState(session.state.status)) {
        stopHealthCheck();
        return;
      }

      healthCheckInFlight = true;
      void connectionController.run(async () => {
        if (!isActiveSessionState(session.state.status)) return;
        const healthy = await session.verifyConnection();
        if (healthy) return;

        const message = 'VM Service connection lost. Searching for a new Flutter VM Service...';
        output.appendLine(message);
        clearStateProviderWatches();
        mockTree.setAppliedRules([]);
        websocketMockSupported = undefined;
        websocketMockTree.setSupported(undefined);
        await session.markConnectionLost(message);
        scheduleAutoConnect('VM Service connection lost', 100, { forceReconnect: true });
      }).catch((error) => {
        output.appendLine(`VM Service health check failed: ${messageOf(error)}`);
      }).finally(() => {
        healthCheckInFlight = false;
      });
    }, CONNECTION_HEALTH_CHECK_INTERVAL_MS);
  };

  const requestMockStateSync = async (reason: string): Promise<void> => {
    if (mockSyncInFlight) {
      mockSyncQueued = true;
      output.appendLine(`Mock state refresh queued (${reason}); another refresh is running.`);
      await mockSyncInFlight;
      return;
    }

    mockSyncInFlight = (async () => {
      do {
        mockSyncQueued = false;
        if (!isActiveSessionState(session.state.status)) {
          output.appendLine(
            `Mock state refresh skipped (${reason}): VM Service is not connected `
            + `(status=${session.state.status}).`,
          );
          mockTree.setAppliedRules([]);
          return;
        }

        if (!mockTree.currentResult) {
          output.appendLine(`Mock state refresh (${reason}): loading workspace mock configs.`);
          await mockTree.refresh();
        }
        const discovery = mockTree.currentResult;
        if (!discovery) {
          output.appendLine(`Mock state refresh skipped (${reason}): no workspace mock discovery result.`);
          return;
        }

        try {
          await waitForFlutterMockExtension(session.connectedSession, reason);
        } catch (error) {
          output.appendLine(
            `Mock state refresh skipped (${reason}): `
            + `${error instanceof Error ? error.message : String(error)}`,
          );
          return;
        }

        // Purely reactive: read the unified store and reflect it. Never apply,
        // prune, or clear on connect — the store owns the truth.
        const activeRules = await sandboxService.getActiveRules(session.connectedSession);
        output.appendLine(
          `[MockStateSync] reactive read (${reason}): ${activeRules.length} active route(s) in store.`,
        );
        mockTree.setAppliedRules(activeRules);
      } while (mockSyncQueued);
    })().finally(() => {
      mockSyncInFlight = undefined;
    });

    await mockSyncInFlight;
  };

  const requestWebSocketMockStateSync = async (reason: string): Promise<void> => {
    if (!isActiveSessionState(session.state.status)) {
      websocketMockSupported = undefined;
      websocketMockTree.setSupported(undefined);
      return;
    }

    const driver = session.connectedSession;
    websocketMockSupported = await websocketMockService.isSupported(driver);
    websocketMockTree.setSupported(websocketMockSupported);
    if (!websocketMockSupported) {
      output.appendLine(`WebSocket mock unavailable (${reason}): app did not register websocketMock.`);
      return;
    }

    await websocketMockTree.refresh();
    const [rules, calls] = await Promise.all([
      websocketMockService.getActiveRules(driver),
      websocketMockService.getCalls(driver),
    ]);
    websocketMockTree.setRuntimeState(rules, calls);
  };

  context.subscriptions.push(
    vscode.debug.registerDebugAdapterTrackerFactory('*', {
      createDebugAdapterTracker(debugSession) {
        if (!/flutter|dart/i.test(`${debugSession.type} ${debugSession.name}`)) return undefined;
        if (debugSession.workspaceFolder && debugSession.workspaceFolder.uri.fsPath !== getWorkspaceRoot()?.fsPath) return undefined;
        const configuredDeviceId: unknown = debugSession.configuration.deviceId;
        const debugOutput = new VmServiceDebugOutput(typeof configuredDeviceId === 'string' ? configuredDeviceId.trim() || undefined : undefined);
        debugOutputs.set(debugSession.id, debugOutput);
        return {
          onDidSendMessage(message: unknown) {
            rememberDebugMessage(debugOutput, message);
          },
        };
      },
    }),
    vscode.debug.onDidStartDebugSession((debugSession) => {
      if (/flutter|dart/i.test(`${debugSession.type} ${debugSession.name}`)) {
        scheduleAutoConnect('Flutter debug session', 500);
      }
    }),
    vscode.debug.onDidTerminateDebugSession((debugSession) => {
      const output = debugOutputs.get(debugSession.id);
      if (output === pendingDebugTarget) pendingDebugTarget = undefined;
      output?.clear();
      debugOutputs.delete(debugSession.id);
    }),
    {
      dispose() {
        connectionController.dispose();
        stopHealthCheck();
        clearStateProviderWatches();
      },
    },
  );

  registerTreeDataProvider(context, 'fliwright.devices', devicesTree, output);
  registerTreeDataProvider(context, 'fliwright.mockApis', mockTree, output);
  registerTreeDataProvider(context, 'fliwright.websocketMocks', websocketMockTree, output);
  registerTreeDataProvider(context, 'fliwright.formData', formTree, output);
  registerTreeDataProvider(context, 'fliwright.flows', flowsTree, output);
  registerTreeDataProvider(context, 'fliwright.scripts', scriptsTree, output);
  registerTreeDataProvider(context, 'fliwright.tests', testsTree, output);
  registerTreeDataProvider(context, 'fliwright.state', stateTree, output);

  context.subscriptions.push(
    vscode.languages.registerCodeLensProvider(
      [{ language: 'typescript', scheme: 'file' }, { language: 'typescriptreact', scheme: 'file' }],
      new FliwrightCodeLensProvider(),
    ),
  );

  // ── Visual Test Editor ──────────────────────────────
  const editorProvider = new TestEditorProvider(context.extensionUri);
  const editorBridge = new EditorBridge();

  registerTestEditorProvider(context, editorProvider, output);

  context.subscriptions.push(
    vscode.commands.registerCommand('fliwright.openVisualEditor', async (uri?: vscode.Uri) => {
      output.appendLine('[FliwrightEditor] openVisualEditor command called, uri: ' + (uri?.fsPath ?? 'none'));
      if (!uri) {
        const active = vscode.window.activeTextEditor;
        output.appendLine('[FliwrightEditor] activeTextEditor: ' + (active ? active.document.uri.fsPath : 'none'));
        if (active) {
          uri = active.document.uri;
        }
      }
      if (!uri) {
        // Fallback: pick from visible editors
        const visible = vscode.window.visibleTextEditors;
        output.appendLine('[FliwrightEditor] visible editors: ' + visible.map(e => e.document.uri.fsPath).join(', '));
        const testEditor = visible.find(e => e.document.uri.fsPath.endsWith('.test.ts') || e.document.uri.fsPath.endsWith('.spec.ts'));
        if (testEditor) {
          uri = testEditor.document.uri;
        }
      }
      if (!uri) {
        // Last fallback: file picker
        const picked = await vscode.window.showOpenDialog({
          canSelectFiles: true,
          canSelectFolders: false,
          canSelectMany: false,
          filters: { 'Test Files': ['ts'] },
          title: 'Select a test file to open in Visual Editor',
        });
        if (picked && picked.length > 0) {
          uri = picked[0];
        }
      }
      if (uri) {
        output.appendLine('[FliwrightEditor] Opening: ' + uri.fsPath);
        await vscode.commands.executeCommand('vscode.openWith', uri, 'fliwright.testEditor');
      } else {
        output.appendLine('[FliwrightEditor] No URI found, aborting.');
      }
    }),
  );

  // The shared server can publish a previous run before activation finishes.
  let runningPromise: Promise<void> | undefined;
  let finishingRunMessage: string | undefined;
  let runningAbortController: AbortController | undefined;
  disposeTestRuns = async () => {
    runningAbortController?.abort();
    await runningPromise;
  };

  let detachedSession: string | undefined;
  let attaching = false;
  let lastActivity: string | undefined;
  let disposed = false;
  const trustedRoot = () => vscode.workspace.isTrusted ? getWorkspaceRoot()?.fsPath : undefined;
  context.subscriptions.push({ dispose() { disposed = true; } }, followActivity(resolveServerEntry, trustedRoot, view => {
    const latest = view.runs[0];
    if (latest && !runningPromise && session.state.status !== 'running') {
      const revision = `${latest.taskId}/${latest.seq}/${latest.state}`;
      if (lastActivity !== revision) {
        lastActivity = revision;
        statusBar.setSharedRun(latest);
        viewerPanel.setActivity([sharedRunLabel(latest), latest.title, latest.taskId.slice(0, 7)].filter(Boolean).join(' · '));
      }
    }
    const target = uniqueSession(view.sessions);
    if (!target || attaching || session.sessionId || detachedSession === target.sessionId || !loadConfig().autoDiscoverVmService) return;
    const root = trustedRoot();
    attaching = true;
    void connectionController.run(async () => {
      if (disposed || !root || trustedRoot() !== root || session.sessionId || runningPromise || pendingDebugTarget ||
          detachedSession === target.sessionId || !loadConfig().autoDiscoverVmService) return;
      connectionController.cancelScheduled();
      const state = await session.connect(undefined, undefined, target.sessionId);
      if (disposed) await session.disconnect(false);
      else if (state.status === 'connected') await onConnected(false);
    }).catch(error => output.appendLine(messageOf(error))).finally(() => { attaching = false; });
  }, (runId, created, results) => {
    const root = getWorkspaceRoot();
    if (!root || !runsRoot || !vscode.workspace.isTrusted) return;
    statusStore.observeReport(runId, created, root, results);
    void testsTree.refreshStatuses().catch(error => output.appendLine(messageOf(error)));
    if (!runningPromise && /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(runId)) {
      void viewerPanel.followReport(vscode.Uri.file(path.join(runsRoot, runId))).catch(error => output.appendLine(messageOf(error)));
    }
  }, error => output.appendLine(`Shared activity: ${messageOf(error)}`)));


  const tddLoopSource = new ServerTddLoopStatusSource(getWorkspaceRoot()?.fsPath,
    resolveServerEntry,()=>vscode.workspace.isTrusted);
  const tddLoopController = new TddLoopController(tddLoopSource, context.extensionUri);
  context.subscriptions.push(tddLoopController);
  for (const disposable of tddLoopController.registerCommands()) {
    context.subscriptions.push(disposable);
  }

  context.subscriptions.push(
    vscode.commands.registerCommand('fliwright.reloadMocks', async () => {
      await runCommand('Reload Mock Configs', async () => {
        await mockTree.refresh();
        await requestMockStateSync('mock configs reloaded');
      });
    }),
    vscode.commands.registerCommand('fliwright.reloadFormRules', async () => {
      await runCommand('Reload Form Rules', async () => {
        await formTree.refresh();
      });
    }),
    vscode.commands.registerCommand('fliwright.reloadScripts', async () => {
      await runCommand('Reload Scripts', async () => {
        scriptsTree.refresh();
      });
    }),
    vscode.commands.registerCommand('fliwright.connect', async () => {
      await runCommand('Connect to VM Service', async () => {
        const url = await vscode.window.showInputBox({
          title: 'Connect to VM Service',
          prompt: 'VM Service WebSocket URL. Leave blank to use settings, FLIWRIGHT_VM_URL, or discovery.',
          value: loadConfig().vmServiceUrl ?? '',
          placeHolder: 'ws://127.0.0.1:8181/ws',
        });
        if (url === undefined) return;
        connectionController.cancelScheduled();
        await connectionController.run(async () => {
          const state = await session.connect(url.trim() || process.env.FLIWRIGHT_VM_URL);
          if (state.status === 'connected') {
            await onConnected(true);
          } else if (state.status === 'error') {
            throw new Error(state.message);
          }
        });
      });
    }),
    vscode.commands.registerCommand('fliwright.restartServer', async () => {
      await runCommand('Restart Fliwright Server', async () => {
        if (!vscode.workspace.isTrusted) throw new Error('Open a trusted workspace to restart Fliwright Server.');
        await connectionController.run(async () => {
          const busy = 'Fliwright Server is busy. Wait for active tasks and recordings to finish before restarting.';
          if (session.state.status === 'recording' || session.state.status === 'running') throw new Error(busy);
          const selected = session.sessionId;
          const instance = await restartServer(resolveServerEntry()).catch(error => {
            if (error.code === 'SERVER_BUSY') throw new Error(busy);
            if (error.code === 'SERVER_DOWNGRADE') throw new Error('A newer Fliwright Server is running. Update the extension before restarting it.');
            throw error;
          });
          output.appendLine(`Restarted Fliwright Server ${instance}`);
          connectionController.cancelScheduled();
          stopHealthCheck();
          clearStateProviderWatches();
          testsTree.refresh();
          if (selected) {
            const state = await session.connect(undefined, undefined, selected);
            if (state.status !== 'connected') throw new Error('Server restarted. Could not reconnect to the selected app.');
            await onConnected(false);
          } else {
            scheduleAutoConnect('Server restarted');
          }
          void vscode.window.showInformationMessage('Fliwright Server restarted.');
        });
      });
    }),
    vscode.commands.registerCommand('fliwright.disconnect', async () => {
      await runCommand('Disconnect VM Service', async () => {
        detachedSession = session.sessionId;
        connectionController.cancelScheduled();
        await connectionController.run(async () => {
          stopHealthCheck();
          clearStateProviderWatches();
          mockTree.setAppliedRules([]);
          websocketMockSupported = undefined;
          websocketMockTree.setSupported(undefined);
          await session.disconnect();
        });
        vscode.window.showInformationMessage('Disconnected from VM Service');
      });
    }),
    vscode.commands.registerCommand('fliwright.discoverVmService', async () => {
      await runCommand('Discover VM Service', async () => {
        const connected = await connectionController.discover({ reason: 'Manual scan', interactive: true, forceReconnect: true });
        if (!connected) {
          vscode.window.showWarningMessage('No local Flutter VM Service found.');
        }
      });
    }),
    vscode.commands.registerCommand('fliwright.agentWorkflow', async () => {
      await runCommand('Agent CLI Workflow', async () => {
        const document = await vscode.workspace.openTextDocument({
          language: 'markdown',
          content: agentWorkflowInstructions(),
        });
        await vscode.window.showTextDocument(document);
      });
    }),
    vscode.commands.registerCommand('fliwright.takeScreenshot', async () => {
      await runCommand('Take App Screenshot', async () => {
        const preview = await screenshotService.capture(screenshotTarget());
        screenshotPreviewPanel.show(preview);
      });
    }),
    vscode.commands.registerCommand('fliwright.takeLongScreenshot', async () => {
      await runCommand('Take Long App Screenshot', async () => {
        const preview = await withWindowProgress('Capturing long screenshot…', () =>
          screenshotService.capture(screenshotTarget(), { fullPage: true }));
        screenshotPreviewPanel.show(preview);
      });
    }),
    vscode.commands.registerCommand('fliwright.createMockConfig', async () => {
      await runCommand('Create Mock Config', async () => {
        const root = requireWorkspaceRoot();
        const input = await vscode.window.showInputBox({
          title: 'Create Mock Config',
          prompt: 'File name under .fliwright/mocks/api',
          value: 'example-api.json',
        });
        if (input === undefined) return;
        const uri = await mockService.createTemplate(root, mockFileNameFromInput(input));
        await vscode.window.showTextDocument(uri);
        await mockTree.refresh();
      });
    }),
    vscode.commands.registerCommand('fliwright.createWebSocketMockProfile', async () => {
      await runCommand('Create WebSocket Mock Profile', async () => {
        const root = requireWorkspaceRoot();
        const input = await vscode.window.showInputBox({
          title: 'Create WebSocket Mock Profile',
          prompt: 'File name under .fliwright/mocks/websocket',
          value: 'example-websocket.json',
        });
        if (input === undefined) return;
        const uri = await websocketMockConfigService.createTemplate(root, input);
        await vscode.window.showTextDocument(uri);
        await websocketMockTree.refresh();
      });
    }),
    vscode.commands.registerCommand('fliwright.createWebSocketMockProfileFromCall', async (node?: WebSocketMockCallEntry) => {
      await runCommand('Create WebSocket Mock Profile From Call', async () => {
        if (!node || node.kind !== 'websocketCall') throw new Error('Select a WebSocket call with a topic or channel.');
        const root = requireWorkspaceRoot();
        const input = await vscode.window.showInputBox({
          title: 'Create WebSocket Mock Profile From Call',
          prompt: 'File name under .fliwright/mocks/websocket',
          value: `${node.connection}-${node.channel ?? 'message'}.json`.replace(/[^A-Za-z0-9.-]+/g, '-'),
        });
        if (input === undefined) return;
        const uri = await websocketMockConfigService.createProfileFromCall(root, input, node);
        await vscode.window.showTextDocument(uri);
        await websocketMockTree.refresh();
      });
    }),
    vscode.commands.registerCommand('fliwright.createFormRules', async () => {
      await runCommand('Create Form Rules', async () => {
        const root = requireWorkspaceRoot();
        const input = await vscode.window.showInputBox({
          title: 'Create Form Rules',
          prompt: 'File name under .fliwright/forms',
          value: 'form-rules.json',
        });
        if (input === undefined) return;
        const uri = await formService.createTemplate(root, input);
        await vscode.window.showTextDocument(uri);
        await formTree.refresh();
      });
    }),
    vscode.commands.registerCommand('fliwright.openMockConfig', async (node?: MockEndpointEntry | MockRuleEntry | InvalidFileEntry) => {
      await openUriFromNode(node);
    }),
    vscode.commands.registerCommand('fliwright.openWebSocketMockProfile', async (node?: WebSocketMockProfileEntry | InvalidFileEntry) => {
      await openUriFromNode(node);
    }),
    vscode.commands.registerCommand('fliwright.inspectWebSocketMockCall', async (node?: WebSocketMockCallEntry) => {
      if (!node || node.kind !== 'websocketCall') return;
      const document = await vscode.workspace.openTextDocument({
        language: 'json',
        content: `${JSON.stringify({
          connection: node.connection,
          channel: node.channel,
          direction: node.direction,
          mockPayload: node.mockPayload,
          payload: node.payload,
        }, null, 2)}\n`,
      });
      await vscode.window.showTextDocument(document, { preview: true });
    }),
    vscode.commands.registerCommand('fliwright.reloadWebSocketMocks', async () => {
      await runCommand('Reload WebSocket Mock Profiles', async () => {
        await requestWebSocketMockStateSync('profiles reloaded');
      });
    }),
    vscode.commands.registerCommand('fliwright.applyWebSocketMockProfile', async (node?: WebSocketMockProfileEntry) => {
      await runCommand('Apply WebSocket Mock Profile', async () => {
        if (!node || node.kind !== 'websocketProfile') throw new Error('Select a WebSocket mock profile to apply.');
        ensureWebSocketMockSupported();
        await websocketMockService.applyProfile(session.connectedSession, node);
        await requestWebSocketMockStateSync(`profile ${node.profile.name} applied`);
        vscode.window.showInformationMessage(`Applied WebSocket profile: ${node.profile.name}`);
      });
    }),
    vscode.commands.registerCommand('fliwright.clearWebSocketMockRules', async () => {
      await runCommand('Clear WebSocket Mock Rules', async () => {
        ensureWebSocketMockSupported();
        await websocketMockService.clearRules(session.connectedSession);
        await requestWebSocketMockStateSync('rules cleared');
      });
    }),
    vscode.commands.registerCommand('fliwright.sendWebSocketMockPush', async (node?: WebSocketMockPushEntry) => {
      await runCommand('Send WebSocket Mock Push', async () => {
        if (!node || node.kind !== 'websocketPush') throw new Error('Select a WebSocket push template to send.');
        ensureWebSocketMockSupported();
        const result = await websocketMockService.sendPush(session.connectedSession, node.push);
        await requestWebSocketMockStateSync(`push ${node.push.name} sent`);
        const summary = `WebSocket push ${node.push.name}: ${result.deliveredSessions}/${result.matchedSessions} session(s) delivered.`;
        output.appendLine(summary);
        if (result.deliveredSessions === 0) {
          vscode.window.showWarningMessage(`${summary} Inspect Live calls for the delivery reason.`);
        } else {
          vscode.window.showInformationMessage(summary);
        }
      });
    }),
    vscode.commands.registerCommand('fliwright.refreshWebSocketMockCalls', async () => {
      await runCommand('Refresh WebSocket Mock Calls', async () => {
        ensureWebSocketMockSupported();
        await requestWebSocketMockStateSync('calls refreshed');
      });
    }),
    vscode.commands.registerCommand('fliwright.clearWebSocketMockCalls', async () => {
      await runCommand('Clear WebSocket Mock Calls', async () => {
        ensureWebSocketMockSupported();
        await websocketMockService.clearCalls(session.connectedSession);
        await requestWebSocketMockStateSync('calls cleared');
      });
    }),
    vscode.commands.registerCommand('fliwright.openFormRules', async (node?: FormRulesEntry | InvalidFileEntry) => {
      await openUriFromNode(node);
    }),
    vscode.commands.registerCommand('fliwright.openScript', async (node?: ScriptFileEntry) => {
      await openUriFromNode(node);
    }),
    vscode.commands.registerCommand('fliwright.copyMockEndpoint', async (node?: MockEndpointEntry) => {
      if (!node || node.kind !== 'endpoint') return;
      await vscode.env.clipboard.writeText(node.endpointFile.endpoint);
      vscode.window.showInformationMessage(`Copied ${node.endpointFile.endpoint}`);
    }),
    vscode.commands.registerCommand('fliwright.copyMockRuleJson', async (node?: MockRuleEntry) => {
      if (!node || node.kind !== 'rule') return;
      await vscode.env.clipboard.writeText(JSON.stringify(node.rule, null, 2));
      vscode.window.showInformationMessage(`Copied rule ${node.rule.name}`);
    }),
    vscode.commands.registerCommand('fliwright.applyMockRule', async (node?: MockRuleEntry) => {
      await runCommand('Apply Mock Rule', async () => {
        if (!node || node.kind !== 'rule') throw new Error('Select a mock rule to apply.');
        output.appendLine(`Applying mock ${formatMockRuleDebug(node)}`);
        const applied = await sandboxService.applyRule(session.connectedSession, node);
        mockTree.setAppliedRules([
          ...(await sandboxService.getActiveRules(session.connectedSession)),
          applied,
        ]);
        output.appendLine(`Applied mock ${applied.method} ${applied.endpoint} -> ${applied.ruleName}`);
        await appendMockControllerDebug('Flutter mock routes after apply:');
        vscode.window.showInformationMessage(`Applied ${applied.method} ${applied.endpoint} -> ${applied.ruleName}`);
      });
    }),
    vscode.commands.registerCommand('fliwright.stopMockRule', async (node?: MockRuleEntry) => {
      await runCommand('Stop Mock Rule', async () => {
        if (!node || node.kind !== 'rule') throw new Error('Select an active mock rule to stop.');
        const stopped = await sandboxService.stopRule(session.connectedSession, node);
        mockTree.setAppliedRules(await sandboxService.getActiveRules(session.connectedSession));
        if (!stopped) {
          mockTree.removeAppliedRule(node);
          output.appendLine(`Skipped stopping inactive mock ${formatMockRuleDebug(node)}`);
          await appendMockControllerDebug('Flutter mock routes remain:');
          vscode.window.showWarningMessage(`Mock rule is not active: ${node.method} ${node.endpoint} -> ${node.rule.name}`);
          return;
        }
        output.appendLine(`Stopped mock ${node.method} ${node.endpoint} -> ${node.rule.name}`);
        await appendMockControllerDebug('Flutter mock routes after stop:');
        vscode.window.showInformationMessage(`Stopped ${node.method} ${node.endpoint} -> ${node.rule.name}`);
      });
    }),
    vscode.commands.registerCommand('fliwright.applyDefaultMocks', async () => {
      await runCommand('Apply Default Mocks', async () => {
        if (!mockTree.currentResult) await mockTree.refresh();
        const discovery = mockTree.currentResult;
        if (!discovery) throw new Error('Open a workspace to use Fliwright.');
        for (const endpoint of discovery.endpoints) {
          const rule = endpoint.defaultRule
            ? endpoint.endpointFile.rules.find((candidate) => candidate.name === endpoint.defaultRule) ?? endpoint.endpointFile.rules[0]
            : endpoint.endpointFile.rules[0];
          if (rule) {
            output.appendLine(`Applying default mock ${formatMockRuleDebug({
              kind: 'rule',
              uri: endpoint.uri,
              endpoint: endpoint.endpointFile.endpoint,
              method: endpoint.endpointFile.method,
              rule,
              isDefault: true,
            })}`);
          }
        }
        const result = await sandboxService.applyDefaultMocks(session.connectedSession, discovery);
        mockTree.setAppliedRules([
          ...(await sandboxService.getActiveRules(session.connectedSession)),
          ...result.applied,
        ]);
        output.appendLine(`Applied ${result.applied.length} default mock route(s), skipped ${result.skipped}.`);
        await appendMockControllerDebug('Flutter mock routes after apply-default:');
        vscode.window.showInformationMessage(`Applied ${result.applied.length} default mock route(s).`);
      });
    }),
    vscode.commands.registerCommand('fliwright.stopSandbox', async () => {
      await runCommand('Stop All Mock Routes', async () => {
        const driver = session.connectedSession;
        const count = await sandboxService.clear(driver);
        mockTree.setAppliedRules(await sandboxService.getActiveRules(driver));

        // Hard-clear fallback: verify the Flutter store is actually empty —
        // including the Dio interceptor's store (covers store-identity split) —
        // retry once if not, and never report success silently. This is the
        // user-facing guarantee that "Stop All" leaves nothing mocking even if
        // auto-clear/reconcile has a hole.
        const remainingRoutes = (state?: FlutterMockDebugState) =>
          (state?.routes?.length ?? 0) + (state?.interceptorState?.routes?.length ?? 0);

        let state = await readFlutterMockDebugState(driver);
        if (remainingRoutes(state) > 0) {
          output.appendLine(
            `[MockStateSync] Flutter store still had ${remainingRoutes(state)} route(s) after clear; retrying clearRoutes().`,
          );
          try {
            await clearFlutterMockRoutes(driver);
          } catch (error) {
            output.appendLine(
              `[MockStateSync] Retry clearRoutes() failed: ${error instanceof Error ? error.message : String(error)}`,
            );
          }
          state = await readFlutterMockDebugState(driver);
        }
        const remaining = remainingRoutes(state);
        output.appendLine(
          `[MockStateSync] stop-all result: tracked=${count} remaining=${remaining} `
          + `storeId=#${state?.storeId ?? 'unknown'} sharedStore=${state?.interceptorState?.sharedStore === true}`,
        );
        await appendMockControllerDebug('Flutter mock routes after clear:');
        if (remaining > 0) {
          output.appendLine(
            `[MockStateSync] WARNING: Flutter 端仍有 ${remaining} 条路由未清除。${formatFlutterMockDebugState(state).join(' | ')}`,
          );
          vscode.window.showWarningMessage(
            `Flutter 端仍有 ${remaining} 条 mock 路由未清除（store=#${state?.storeId ?? 'unknown'}）。请检查 Dio 拦截器与扩展是否共享同一 store。`,
          );
          return;
        }
        output.appendLine(`Stopped all mock routes (${count} tracked route(s)); Flutter store cleared.`);
        vscode.window.showInformationMessage('已清空 Flutter 端全部 mock 配置（store routes=0）。');
      });
    }),
    vscode.commands.registerCommand('fliwright.analyzeForm', async (node?: FormRulesEntry) => {
      await runCommand('Analyze Current Form', async () => {
        const root = requireWorkspaceRoot();
        const resolvedNode = formRulesNode(node);
        const dataIndex = await pickDataIndex(resolvedNode);
        const result = await withWindowProgress('Fliwright: analyzing current form fields...', () => (
          formHelperService.analyze(session.connectedSession, root, resolvedNode, dataIndex)
        ));
        formTree.setLastSummary(formHelperService.getLastSummary());
        formTree.setLastAnalyze(formHelperService.getLastAnalyze());
        await showFormPreview(formHelperService, result, 'Analyze Current Form');
        output.appendLine(`Analyzed ${result.fields.length} form field(s) with ${formRulesFileName(resolvedNode)}${dataIndexLabel(dataIndex)}.`);
        vscode.window.showInformationMessage(`Analyzed ${result.fields.length} form field(s).`);
      });
    }),
    vscode.commands.registerCommand('fliwright.insertFormFieldSelector', async (node?: FormAnalyzeFieldEntry) => {
      await runCommand('Insert Form Field Selector', async () => {
        if (!node || node.kind !== 'formAnalyzeField') throw new Error('Select a form field from Last Analyze.');
        await insertFormFieldRuleAtCursor(node);
      });
    }),
    vscode.commands.registerCommand('fliwright.addAnalyzedFieldToFormRules', async (node?: FormAnalyzeFieldEntry) => {
      await runCommand('Add Analyzed Field to Form Rules', async () => {
        if (!node || node.kind !== 'formAnalyzeField') throw new Error('Select a form field from Last Analyze.');
        const uri = await pickOrCreateFormRulesFile(formService, [node.field]);
        if (!uri) return;
        const added = await formService.appendAnalyzeFields(uri, [node.field], requireWorkspaceRoot());
        await formTree.refresh();
        await vscode.window.showTextDocument(uri, { preview: false });
        vscode.window.showInformationMessage(added > 0 ? `Added 1 form rule to ${path.basename(uri.fsPath)}.` : 'That field already has a matching rule.');
      });
    }),
    vscode.commands.registerCommand('fliwright.createFormRulesFromLastAnalyze', async () => {
      await runCommand('Create Form Rules From Last Analyze', async () => {
        const root = requireWorkspaceRoot();
        const result = formHelperService.getLastAnalyze();
        if (!result || result.fields.length === 0) throw new Error('Run Analyze Current Form before creating rules.');
        const picked = await pickAnalyzeFields(formHelperService, result, 'Create Form Rules From Last Analyze');
        if (!picked) return;
        const input = await vscode.window.showInputBox({
          title: 'Create Form Rules From Last Analyze',
          prompt: 'File name under .fliwright/forms',
          value: 'form-analyzed-rules.json',
        });
        if (input === undefined) return;
        const uri = await formService.createFromAnalyzeFields(root, input, picked);
        await formTree.refresh();
        await vscode.window.showTextDocument(uri, { preview: false });
        vscode.window.showInformationMessage(`Created ${path.basename(uri.fsPath)} with ${picked.length} form rule(s).`);
      });
    }),
    vscode.commands.registerCommand('fliwright.appendLastAnalyzeToFormRules', async (node?: FormRulesEntry) => {
      await runCommand('Append Last Analyze to Form Rules', async () => {
        const result = formHelperService.getLastAnalyze();
        if (!result || result.fields.length === 0) throw new Error('Run Analyze Current Form before appending rules.');
        const picked = await pickAnalyzeFields(formHelperService, result, 'Append Last Analyze to Form Rules');
        if (!picked) return;
        const uri = formRulesNode(node)?.uri ?? await pickFormRulesFileUri(formService);
        if (!uri) return;
        const added = await formService.appendAnalyzeFields(uri, picked, requireWorkspaceRoot());
        await formTree.refresh();
        await vscode.window.showTextDocument(uri, { preview: false });
        vscode.window.showInformationMessage(`Added ${added} form rule(s) to ${path.basename(uri.fsPath)}.`);
      });
    }),
    vscode.commands.registerCommand('fliwright.fillForm', async () => {
      await fillFormWithRules(undefined);
    }),
    vscode.commands.registerCommand('fliwright.fillFormWithRules', async (node?: FormRulesEntry) => {
      await fillFormWithRules(formRulesNode(node));
    }),
    vscode.commands.registerCommand('fliwright.runCurrentTest', async (node?: unknown) => {
      // Accept the new Tests panel nodes (TestFileNode / TestCaseNode, typed as
      // `unknown` because the legacy tree entries still feed this command).
      // Use the discovered full-name pattern rather than decoding the node id:
      // test titles may contain slashes and regular-expression characters.
      const n = node as { kind?: string; label?: string; uri?: vscode.Uri; fileUri?: vscode.Uri; testNamePattern?: string } | undefined;
      await runTests(n, { testNamePattern: n?.kind === 'testCase' ? n.testNamePattern : undefined, showLive: true });
    }),
    vscode.commands.registerCommand('fliwright.runWorkspaceTests', async () => {
      await runTests(undefined, { workspace: true });
    }),
    vscode.commands.registerCommand('fliwright.openTestSource', async (node?: TestTreeNode) => {
      const uri = node?.kind === 'testFile' ? node.uri
        : node?.kind === 'testCase' ? node.fileUri : undefined;
      if (!uri) return;
      await vscode.window.showTextDocument(uri, { preview: false });
    }),
    vscode.commands.registerCommand('fliwright.refreshTestFile', async (node?: unknown) => {
      const n = node as { kind?: string; uri?: vscode.Uri; fileUri?: vscode.Uri } | undefined;
      const uri = n?.uri ?? n?.fileUri;
      if (!uri) {
        void vscode.window.showInformationMessage('Select a test file to refresh.');
        return;
      }
      await testsTree.refreshFile(uri);
    }),
    vscode.commands.registerCommand('fliwright.stopTests', async () => {
      if (!runningAbortController || runningAbortController.signal.aborted) {
        void vscode.window.showInformationMessage('No Fliwright test run is in progress.');
        return;
      }
      runningAbortController.abort();
      output.appendLine('Stopping Fliwright test run...');
    }),
    vscode.commands.registerCommand('fliwright.runScript', async (node?: ScriptFileEntry) => {
      await runScript(node);
    }),
    vscode.commands.registerCommand('fliwright.openFailure', async (node?: FailureTreeEntry) => {
      const failure = node?.kind === 'failure' ? node.failure : undefined;
      if (!failure) {
        await viewerPanel.openLatest({ failedOnly: true });
        return;
      }

      // Open visual editor if source file is available, otherwise fall back to FailurePanel
      if (failure.source?.file) {
        const uri = vscode.Uri.file(failure.source.file);
        await vscode.commands.executeCommand('vscode.openWith', uri, 'fliwright.testEditor');
      } else {
        failurePanel.open(failure);
      }
    }),
    vscode.commands.registerCommand('fliwright.openTraceViewer', async () => {
      await viewerPanel.openWithPicker();
    }),
    vscode.commands.registerCommand('fliwright.showLastTrace', async () => {
      await viewerPanel.openLatest();
    }),
    vscode.commands.registerCommand('fliwright.openRunViewer', async () => {
      await viewerPanel.openWithPicker();
    }),
    vscode.commands.registerCommand('fliwright.openExportedRun', async () => {
      await viewerPanel.openExportedRun();
    }),
    vscode.commands.registerCommand('fliwright.showLastRun', async () => {
      await viewerPanel.openLatest();
    }),
    vscode.commands.registerCommand('fliwright.viewTestRun', async (node?: any) => {
      const root = requireWorkspaceRoot();
      const runsDir = await runViewerService.getRunsDir(root);
      if (!runsDir || !node?.id) { vscode.window.showInformationMessage('No run recorded for this test yet.'); return; }
      // Index-first: index.json (maintained by TestStatusStore.recordRun) knows
      // the exact latest runId for each node id; the scan is only a fallback
      // when the indexed run dir has been pruned (or there's no index entry).
      const index = await statusStore.loadIndex();
      const loaded = await runViewerService.findLatestRunForTestIndexed(runsDir, node.id, index);
      if (!loaded) { vscode.window.showInformationMessage('No run recorded for this test yet.'); return; }
      await viewerPanel.openRun(loaded.parentRunDir ?? loaded.runDir, loaded.selection);
    }),
    vscode.commands.registerCommand('fliwright.generateTestReport', async (node?: TestTreeNode) => {
      if (node?.kind !== 'testCase') {
        await vscode.window.showInformationMessage('Right-click a test case in Fliwright Tests to generate its report.');
        return;
      }
      const root = vscode.workspace.getWorkspaceFolder(node.fileUri)?.uri ?? requireWorkspaceRoot();
      await new TestReportService().generateForTest(root, node);
    }),
    vscode.commands.registerCommand('fliwright.viewScriptRun', async (node?: any) => {
      const root = requireWorkspaceRoot();
      const runsDir = await runViewerService.getRunsDir(root);
      if (!runsDir || !node?.uri) { vscode.window.showInformationMessage('No run recorded for this script yet.'); return; }
      const loaded = await runViewerService.findLatestRunForScript(runsDir, relPathOf(root, node.uri));
      if (!loaded) { vscode.window.showInformationMessage('No run recorded for this script yet.'); return; }
      await viewerPanel.openRun(loaded.runDir);
    }),
    vscode.commands.registerCommand('fliwright.refreshTests', () => {
      const root = getWorkspaceRoot();
      if (root) invalidateWorkspaceProjectConfig(root);
      // Cancel outstanding collections and rediscover on the next expansion.
      testsTree.refresh();
    }),
    vscode.commands.registerCommand('fliwright.refreshFlows', () => {
      flowsTree.refresh();
    }),
    vscode.commands.registerCommand('fliwright.createFlow', async () => {
      await runCommand('Create Flow', async () => {
        const root = requireWorkspaceRoot();
        const title = await vscode.window.showInputBox({
          title: 'Create Fliwright Flow',
          prompt: 'Flow title',
          value: 'New business flow',
        });
        if (title === undefined) return;
        const trimmedTitle = title.trim();
        if (!trimmedTitle) throw new Error('Flow title is required.');

        const created = await flowFileService.create(root, { title: trimmedTitle });
        flowsTree.refresh();
        const loaded = recorderService.loadFlow(created.flow, created.uri);
        updateRecordingViews(loaded, { openTargetEditor: false });
        recordingPanel.open(loaded);
        vscode.window.showInformationMessage(`Created flow: ${created.uri.fsPath}`);
      });
    }),
    vscode.commands.registerCommand('fliwright.recordAfterTest', async (node: { uri?: vscode.Uri }) => {
      await recordAfterPassingTest(() => runTests(node, { recordAfter: true }), async () => vscode.commands.executeCommand('fliwright.startRecording'));
    }),
    vscode.commands.registerCommand('fliwright.startRecording', async () => {
      await runCommand('Start Recording', async () => {
        const testName = await resolveRecordingTestName(recorderService.getSession());
        if (!testName) return;

        try {
          session.setRecording();
          const pendingRecording = {
            status: 'recording' as const,
            startedAt: Date.now(),
            rawEventCount: 0,
            operationCount: 0,
            frames: [],
            testName,
          };
          updateRecordingViews(pendingRecording);
          recordingPanel.open(pendingRecording);
          output.appendLine(`[debug] session state: ${session.state.status}`);
          output.appendLine(`[debug] calling recorderService.start()...`);
          if (!session.sessionId || !vscode.workspace.isTrusted) throw new Error('Connect to the app in a trusted workspace first.');
          const recording = await recorderService.start({ cwd: requireWorkspaceRoot().fsPath, sessionId: session.sessionId,
            entry: resolveServerEntry() }, {
            testName,
            onDidChange: updateRecordingViews,
          });
          output.appendLine(`[debug] start returned: status=${recording.status} rawEvents=${recording.rawEventCount} operations=${recording.operationCount}`);
          updateRecordingViews(recording);
          recordingPanel.open(recording);
          vscode.window.showInformationMessage('Fliwright recording started.');
        } catch (error) {
          output.appendLine(`[debug] start FAILED: ${error instanceof Error ? error.message : String(error)}`);
          session.setConnectedIdle();
          updateRecordingViews(recorderService.reset());
          throw error;
        }
      });
    }),
    vscode.commands.registerCommand('fliwright.stopRecording', async () => {
      await runCommand('Stop Recording', async () => {
        try {
          output.appendLine(`[debug] calling recorderService.stop()...`);
          const recording = await recorderService.stop(vscode.window.activeTextEditor?.document.uri, {}, getWorkspaceRoot());
          output.appendLine(`[debug] stop returned: status=${recording.status} rawEvents=${recording.rawEventCount} operations=${recording.operationCount}`);
          updateRecordingViews(recording);
          flowsTree.refresh();
          // Open visual editor if target file is available, otherwise fall back to RecordingPanel
          if (recording.targetFile) {
            const uri = vscode.Uri.file(recording.targetFile);
            await vscode.commands.executeCommand('vscode.openWith', uri, recordingEditorViewType(recording.targetFile));
          } else {
            recordingPanel.open(recording);
          }
          session.setConnectedIdle();
          output.appendLine(`Recorded ${recording.operationCount} operation(s).`);
          vscode.window.showInformationMessage(`Recorded ${recording.operationCount} operation(s).`, 'Review Recording').then((selection) => {
            if (selection === 'Review Recording') recordingPanel.open(recorderService.getSession());
          });
        } catch (error) {
          output.appendLine(`[debug] stop FAILED: ${error instanceof Error ? error.message : String(error)}`);
          session.setConnectedIdle();
          updateRecordingViews(recorderService.reset());
          throw error;
        }
      });
    }),
    vscode.commands.registerCommand('fliwright.confirmRecordingCheckpoints', async () => {
      await runCommand('Confirm Recording Checkpoints', async () => {
        const root = requireWorkspaceRoot();
        const chosen = await vscode.window.showOpenDialog({ title: 'Open observed recording checkpoints',
          canSelectMany: false, filters: { 'Recording checkpoints': ['json'] },
        });
        if (!chosen?.[0]) return;
        const input = JSON.parse(fs.readFileSync(chosen[0].fsPath, 'utf8'));
        const current = recorderService.getSession();
        const prepared = prepareRecordingCheckpoints(Array.isArray(input) ? input : input.assertions, current.operationCount);
        if (prepared.issues.length) throw new Error(prepared.issues.join('; '));
        if (prepared.candidates.length === 0) throw new Error('No observed checkpoints found.');
        const confirmed = await vscode.window.showQuickPick(prepared.candidates.map((candidate) => ({
          label: candidate.id, description: `${candidate.matcher} ${JSON.stringify(candidate.expected) ?? ''}`,
          detail: `${candidate.source}: ${JSON.stringify(candidate.query)}${candidate.reason ? ' — ' + candidate.reason : ''}`, candidate,
        })), { title: 'Confirm checkpoints against the recorded evidence', canPickMany: true });
        if (!confirmed) return;
        const project = await loadWorkspaceProjectConfig(root);
        const scenarioName = await vscode.window.showQuickPick(Object.keys(project.scenarios ?? {}), {
          title: 'Choose the deterministic scenario for this test',
        });
        if (!scenarioName) return;
        const ids = new Set(confirmed.map((item) => item.candidate.id));
        const reviewed = await recorderService.reviewAutomation(root, { mode: 'test', scenarioName,
          checkpoints: prepared.candidates.map((candidate) => confirmRecordingCheckpoint(candidate, {
            id: candidate.id, confirmed: ids.has(candidate.id),
          })),
        });
        updateRecordingViews(reviewed);
        recordingPanel.open(reviewed);
      });
    }),
    vscode.commands.registerCommand('fliwright.verifyRecording', async () => {
      await runCommand('Verify Recording Replay', async () => {
        if (!session.sessionId) throw new Error('Connect to the app before replay verification.');
        const verified = await recorderService.verifyRecording(requireWorkspaceRoot(), session.sessionId);
        updateRecordingViews(verified);
        recordingPanel.open(verified);
      });
    }),
    vscode.commands.registerCommand('fliwright.importDartVerification', async () => {
      await runCommand('Import Dart Verification', async () => {
        const chosen = await vscode.window.showOpenDialog({ title: 'Import Dart Compilation and Replay Evidence',
          canSelectMany: false, filters: { 'Dart verification': ['json'] },
        });
        if (!chosen?.[0]) return;
        const reviewed = await recorderService.importDartVerification(requireWorkspaceRoot(), chosen[0]);
        updateRecordingViews(reviewed);
        recordingPanel.open(reviewed);
      });
    }),
    vscode.commands.registerCommand('fliwright.insertRecordedTest', async () => {
      await runCommand('Insert Recorded Test', async () => {
        const root = requireWorkspaceRoot();
        const target = await vscode.window.showQuickPick([
          { label: 'Save as New Automation File', action: 'save' as const },
          { label: 'Insert at Active Editor Cursor', action: 'insert' as const },
        ], {
          title: 'Save Recorded Automation',
          placeHolder: 'Choose where to put the generated automation',
        });
        if (!target) return;

        if (target.action === 'insert') {
          const uri = await recorderService.insertGeneratedCode();
          updateRecordingViews(recorderService.getSession());
          flowsTree.refresh();
          vscode.window.showInformationMessage(`Inserted recorded test into ${uri.fsPath}`);
          return;
        }

        const uri = await vscode.window.showSaveDialog(await recorderService.getGeneratedCodeSaveOptions(root));
        if (!uri) return;

        const saved = await recorderService.saveGeneratedCode(root, uri);
        updateRecordingViews(recorderService.getSession());
        flowsTree.refresh();
        vscode.window.showInformationMessage(`Saved recorded test to ${saved.fsPath}`);
      });
    }),
    vscode.commands.registerCommand('fliwright.openRecording', async () => {
      await runCommand('Open Saved Recording', async () => {
        const root = requireWorkspaceRoot();
        const entry = resolveServerEntry();
        const recordings = await recorderService.availableRecordings(root, entry);
        if (recordings.length === 0) {
          vscode.window.showInformationMessage('No saved Fliwright recordings found.');
          return;
        }
        const selected = await vscode.window.showQuickPick(recordings, {
          title: 'Open Saved Fliwright Recording',
          placeHolder: 'Choose a persisted recording session',
        });
        if (!selected) return;

        const loaded = 'taskId' in selected
          ? await recorderService.openShared(root, entry, selected.taskId, updateRecordingViews)
          : await recorderService.loadPersistedRecording(selected.recordingDir, vscode.workspace.isTrusted ? { cwd: root.fsPath, entry } : undefined);
        updateRecordingViews(loaded);
        recordingPanel.open(loaded);
      });
    }),
    vscode.commands.registerCommand('fliwright.openFlow', async (node?: FlowFileEntry) => {
      await runCommand('Open Flow', async () => {
        if (!node || node.kind !== 'flowFile') throw new Error('Select a flow to open.');
        const flow = await readFlowDocument(node.uri);
        const loaded = recorderService.loadFlow(flow, node.uri);
        updateRecordingViews(loaded, { openTargetEditor: false });
        recordingPanel.open(loaded);
      });
    }),
    vscode.commands.registerCommand('fliwright.openFlowJson', async (node?: FlowFileEntry) => {
      await openUriFromNode(node);
    }),
    vscode.commands.registerCommand('fliwright.cleanFlowFile', async (node?: FlowFileEntry) => {
      await runCommand('Clean Flow with AI', async () => {
        if (!node || node.kind !== 'flowFile') throw new Error('Select a flow to clean.');
        const root = requireWorkspaceRoot();
        const confirmed = await vscode.window.showWarningMessage(
          `Clean "${node.label}" with AI and update the flow file?`,
          { modal: true },
          'Clean Flow',
        );
        if (confirmed !== 'Clean Flow') return;

        const flow = await readFlowDocument(node.uri);
        const loaded = recorderService.loadFlow(flow, node.uri);
        updateRecordingViews(loaded, { openTargetEditor: false });
        const result = await recorderService.cleanFlow({ apply: true }, root);
        flowsTree.refresh();
        updateRecordingViews(recorderService.getSession(), { openTargetEditor: false });
        recordingPanel.open(recorderService.getSession());
        vscode.window.showInformationMessage(
          `Cleaned ${result.plan.removedNodeIds.length} node(s) from ${node.label}.`,
        );
      });
    }),
    vscode.commands.registerCommand('fliwright.generateFlowTest', async (node?: FlowFileEntry) => {
      await runCommand('Generate Test from Flow', async () => {
        if (!node || node.kind !== 'flowFile') throw new Error('Select a flow to generate.');
        const root = requireWorkspaceRoot();
        const flow = await readFlowDocument(node.uri);
        const config = await loadWorkspaceConfig(root);
        const defaultUri = vscode.Uri.joinPath(resolveWorkspacePath(root, config.paths.tests), `${sanitizeFlowFileId(flow.title ?? flow.id)}.test.ts`);
        const uri = await vscode.window.showSaveDialog({
          title: 'Generate Test from Flow',
          defaultUri,
          filters: { 'TypeScript Test': ['ts'] },
        });
        if (!uri) return;

        await projectJob(root.fsPath, 'flow.generate-test', {path: node.uri.fsPath, outputFile: uri.fsPath,
          resetToHomeBeforeEach:true, homeRoute:'/', useFlowSteps:true});
        await vscode.window.showTextDocument(uri);
        vscode.window.showInformationMessage(`Generated flow test: ${uri.fsPath}`);
      });
    }),
    vscode.commands.registerCommand('fliwright.createFlowReviewPlan', async (node?: FlowFileEntry) => {
      await runCommand('Create UI Review Plan', async () => {
        if (!node || node.kind !== 'flowFile') throw new Error('Select a flow to review.');
        const root = requireWorkspaceRoot();
        const flow = await readFlowDocument(node.uri);
        const {reviewPlan} = await projectOperation<{reviewPlan: ReturnType<typeof buildFlowReviewPlan>}>(
          root.fsPath,'flow.review-plan',{path:node.uri.fsPath});
        const defaultUri = resolveWorkspacePath(root, path.join(resolveFliwrightRuntimeRoot({ projectRoot: root.fsPath }), 'reviews', `${sanitizeFlowFileId(flow.id)}-review-plan.json`));
        const uri = await vscode.window.showSaveDialog({
          title: 'Create UI Review Plan',
          defaultUri,
          filters: { JSON: ['json'] },
        });
        if (!uri) return;

        await vscode.workspace.fs.createDirectory(vscode.Uri.file(path.dirname(uri.fsPath)));
        await vscode.workspace.fs.writeFile(uri, Buffer.from(`${JSON.stringify(reviewPlan, null, 2)}\n`, 'utf8'));
        await vscode.window.showTextDocument(uri);
        vscode.window.showInformationMessage(
          `Created UI review plan with ${reviewPlan.targets.length} target(s).`,
        );
      });
    }),
    vscode.commands.registerCommand('fliwright.createFlowReviewBundle', async (node?: FlowFileEntry) => {
      await runCommand('Create UI Review Bundle', async () => {
        if (!node || node.kind !== 'flowFile') throw new Error('Select a flow to review.');
        const root = requireWorkspaceRoot();
        const flow = await readFlowDocument(node.uri);
        const bundleOutputDir = path.join(resolveFliwrightRuntimeRoot({ projectRoot: root.fsPath }), 'reviews', sanitizeFlowFileId(flow.id));
        const defaultUri = resolveWorkspacePath(root, path.join(resolveFliwrightRuntimeRoot({ projectRoot: root.fsPath }), 'reviews', `${sanitizeFlowFileId(flow.id)}-review-bundle.json`));
        const uri = await vscode.window.showSaveDialog({
          title: 'Create UI Review Bundle',
          defaultUri,
          filters: { JSON: ['json'] },
        });
        if (!uri) return;

        const {bundle} = await projectOperation<{bundle: ReturnType<typeof buildFlowReviewBundle>}>(
          root.fsPath,'flow.review-bundle',{path:node.uri.fsPath,outputDir:bundleOutputDir,outputPath:uri.fsPath});
        await vscode.window.showTextDocument(uri);
        vscode.window.showInformationMessage(
          `Created UI review bundle with ${bundle.figmaMcp.tasks.length} Figma capture task(s).`,
        );
      });
    }),
    vscode.commands.registerCommand('fliwright.refreshStateProviders', async () => {
      await runCommand('Refresh State Providers', async () => {
        const providers = await stateService.listProviders(session.connectedSession);
        if (providers.length === 0) {
          const status = await stateService.status(session.connectedSession).catch(() => undefined);
          const message = stateProvidersEmptyMessage(status);
          stateTree.setMessage(message);
          output.appendLine(`State providers empty: ${message}`);
          if (status) output.appendLine(`Riverpod status: ${JSON.stringify(status)}`);
          vscode.window.showInformationMessage(`Loaded 0 provider(s): ${message}`);
          return;
        } else {
          stateTree.setProviders(markActiveWatches(providers));
        }
        vscode.window.showInformationMessage(`Loaded ${providers.length} provider(s).`);
      });
    }),
    vscode.commands.registerCommand('fliwright.readStateProvider', async (node?: StateProviderEntry) => {
      await runCommand('Read State Provider', async () => {
        if (!node || node.kind !== 'stateProvider') throw new Error('Select a state provider to read.');
        const value = await stateService.read(session.connectedSession, node.key);
        const provider = { ...node, value, watching: stateProviderWatches.has(node.key) };
        stateTree.updateProvider(provider);
        output.appendLine(`${node.key}: ${JSON.stringify(value)}`);
        await openStateProviderDocument(stateProviderDocuments, provider, value);
        vscode.window.showInformationMessage(`Opened ${node.key} value.`);
      });
    }),
    vscode.commands.registerCommand('fliwright.overrideStateProvider', async (node?: StateProviderEntry) => {
      await runCommand('Override State Provider', async () => {
        if (!node || node.kind !== 'stateProvider') throw new Error('Select a state provider to override.');
        const raw = await vscode.window.showInputBox({
          title: 'Override State Provider',
          prompt: `JSON value for ${node.key}`,
          value: JSON.stringify(node.value ?? null),
        });
        if (raw === undefined) return;
        const parsed = JSON.parse(raw);
        const overrideResult = await stateService.override(session.connectedSession, node.key, parsed);
        const providers = await stateService.listProviders(session.connectedSession).catch(() => [{ ...node, value: parsed }]);
        stateTree.setProviders(markActiveWatches(providers));
        if (!overrideResult.overridden) {
          vscode.window.showWarningMessage(overrideResult.message ?? `Provider is not registered as overridable: ${node.key}`);
          return;
        }
        vscode.window.showInformationMessage(`Overrode ${node.key}.`);
      });
    }),
    vscode.commands.registerCommand('fliwright.watchStateProvider', async (node?: StateProviderEntry) => {
      await runCommand('Watch State Provider', async () => {
        if (!node || node.kind !== 'stateProvider') throw new Error('Select a state provider to watch.');
        if (stateProviderWatches.has(node.key)) {
          vscode.window.showInformationMessage(`Already watching ${node.key}.`);
          return;
        }
        const unsubscribe = await stateService.watch(session.connectedSession, node.key, (oldValue, newValue) => {
          output.appendLine(`${node.key}: ${JSON.stringify(oldValue)} -> ${JSON.stringify(newValue)}`);
          const provider = {
            ...node,
            value: newValue,
            watching: true,
          };
          stateTree.updateProvider(provider);
          void openStateProviderDocument(stateProviderDocuments, provider, newValue, { preserveFocus: true });
        });
        stateProviderWatches.set(node.key, unsubscribe);
        stateTree.updateProvider({ ...node, watching: true });
        vscode.window.showInformationMessage(`Watching ${node.key}.`);
      });
    }),
    vscode.commands.registerCommand('fliwright.unwatchStateProvider', async (node?: StateProviderEntry) => {
      await runCommand('Unwatch State Provider', async () => {
        if (!node || node.kind !== 'stateProvider') throw new Error('Select a state provider to unwatch.');
        const unsubscribe = stateProviderWatches.get(node.key);
        if (!unsubscribe) {
          vscode.window.showInformationMessage(`Not watching ${node.key}.`);
          return;
        }
        unsubscribe();
        stateProviderWatches.delete(node.key);
        stateTree.updateProvider({ ...node, watching: false });
        vscode.window.showInformationMessage(`Stopped watching ${node.key}.`);
      });
    }),
    vscode.commands.registerCommand('fliwright.copyStateProviderValue', async (node?: StateProviderEntry) => {
      await runCommand('Copy State Provider Value', async () => {
        if (!node || node.kind !== 'stateProvider') throw new Error('Select a state provider to copy.');
        const value = node.value === undefined
          ? await stateService.read(session.connectedSession, node.key)
          : node.value;
        await vscode.env.clipboard.writeText(formatStateValue(value));
        stateTree.updateProvider({ ...node, value, watching: stateProviderWatches.has(node.key) });
        vscode.window.showInformationMessage(`Copied ${node.key}.`);
      });
    }),
    vscode.commands.registerCommand('fliwright.openRiverpodSetupHelp', async () => {
      await runCommand('Open Riverpod Setup Help', async () => {
        const document = await vscode.workspace.openTextDocument({
          language: 'markdown',
          content: riverpodSetupInstructions(),
        });
        await vscode.window.showTextDocument(document);
      });
    }),
  );

  let starting: Promise<void> | undefined;
  const start = (manual = false) => {
    if (!starting) starting = (async () => {
      if (!vscode.workspace.isTrusted) {
        if (manual) void vscode.window.showWarningMessage('Trust this workspace before starting Fliwright Server.');
        return;
      }
      if (!await setupServer(output, manual) || disposed) return;
      scheduleAutoConnect('Server ready', 500);
      await Promise.all([mockTree.refresh(), formTree.refresh(), Promise.resolve(scriptsTree.refresh())]);
      testsTree.refresh();
    })().catch(error => output.appendLine(messageOf(error))).finally(() => { starting = undefined; });
    return starting;
  };
  context.subscriptions.push(vscode.commands.registerCommand('fliwright.setupServer', () => start(true)),
    vscode.commands.registerCommand('fliwright.checkServerVersion', () => start(true)),
    vscode.workspace.onDidGrantWorkspaceTrust(() => { void start(); }));
  void start();
  output.appendLine('Fliwright extension activated.');

  async function fillFormWithRules(node?: FormRulesEntry): Promise<void> {
    await runCommand('Fill Current Form', async () => {
      const root = requireWorkspaceRoot();
      const dataIndex = await pickDataIndex(node);
      if (loadConfig().formPreviewBeforeFill) {
        const analysis = await withWindowProgress('Fliwright: analyzing current form fields...', () => (
          formHelperService.analyze(session.connectedSession, root, node, dataIndex)
        ));
        formTree.setLastSummary(formHelperService.getLastSummary());
        formTree.setLastAnalyze(formHelperService.getLastAnalyze());
        const selectedHints = await showFormPreview(formHelperService, analysis, 'Fill Current Form', true);
        if (!selectedHints) return;
        const result = await withWindowProgress('Fliwright: filling selected form fields...', () => (
          formHelperService.fillSelected(session.connectedSession, root, selectedHints, node, dataIndex)
        ));
        formTree.setLastSummary(formHelperService.getLastSummary());
        formTree.setLastAnalyze(formHelperService.getLastAnalyze());
        output.appendLine(`Filled selected form fields with ${formRulesFileName(node)}${dataIndexLabel(dataIndex)}: ${result.filled} filled, ${result.skipped} skipped, ${result.errors.length} errors.`);
        appendFormFillDebug(result);
        vscode.window.showInformationMessage(`Filled ${result.filled} field(s), skipped ${result.skipped}, errors ${result.errors.length}.`);
        return;
      }
      const result = await withWindowProgress('Fliwright: filling current form...', () => (
        formHelperService.fill(session.connectedSession, root, node, dataIndex)
      ));
      formTree.setLastSummary(formHelperService.getLastSummary());
      formTree.setLastAnalyze(formHelperService.getLastAnalyze());
      output.appendLine(`Filled form with ${formRulesFileName(node)}${dataIndexLabel(dataIndex)}: ${result.filled} filled, ${result.skipped} skipped, ${result.errors.length} errors.`);
      appendFormFillDebug(result);
      vscode.window.showInformationMessage(`Filled ${result.filled} field(s), skipped ${result.skipped}, errors ${result.errors.length}.`);
    });
  }

  async function pickDataIndex(node?: FormRulesEntry): Promise<number | undefined> {
    const rules = resolveRules(node);
    if (!rules) return undefined;
    const sets = dataSetLabels(rules);
    if (sets.length <= 1) return undefined;
    const picked = await vscode.window.showQuickPick(
      sets.map(s => ({ label: s.label, description: s.description, index: s.index })),
      { placeHolder: 'Select a data set for form filling' },
    );
    output.appendLine(`[debug] pickDataIndex: selected index=${picked?.index}, total sets=${sets.length}`);
    return picked?.index;
  }

  function resolveRules(node?: FormRulesEntry): FormRulesFile | undefined {
    if (node?.rulesFile.rules) return node.rulesFile;
    const config = loadConfig();
    const root = getWorkspaceRoot();
    if (config.formRulesFile && root) {
      const filePath = resolveWorkspacePath(root, config.formRulesFile).fsPath;
      try {
        const raw = fs.readFileSync(filePath, 'utf-8');
        const data = JSON.parse(raw);
        if (data.rules) return data as FormRulesFile;
      } catch { /* ignore */ }
    }
    return undefined;
  }

  function dataIndexLabel(dataIndex?: number): string {
    return dataIndex !== undefined ? ` [data set ${dataIndex + 1}]` : '';
  }

  function updateRecordingViews(
    recording: ReturnType<RecorderService['getSession']>,
    options: { openTargetEditor?: boolean } = {},
  ): void {
    statusBar.setRecording(recording);
    recordingPanel.update(recording);
    void updateRecordingContext(recording);

    // When recording completes, open visual editor instead of RecordingPanel
    if (options.openTargetEditor !== false && recording.status === 'preview' && recording.targetFile) {
      const uri = vscode.Uri.file(recording.targetFile);
      void vscode.commands.executeCommand('vscode.openWith', uri, recordingEditorViewType(recording.targetFile));
    }
  }

  async function updateRecordingContext(recording: ReturnType<RecorderService['getSession']>): Promise<void> {
    await Promise.all([
      vscode.commands.executeCommand('setContext', 'fliwright.recording.isRecording', recording.status === 'recording'),
      vscode.commands.executeCommand('setContext', 'fliwright.recording.hasPreview', recording.status === 'preview' && Boolean(recording.generatedCode)),
    ]);
  }

  async function discoverAndConnect(options: { reason: string; interactive: boolean; forceReconnect?: boolean }): Promise<boolean> {
    if (isActiveSessionState(session.state.status) && !options.forceReconnect) {
      return true;
    }

    if (options.forceReconnect) {
      stopHealthCheck();
      clearStateProviderWatches();
      mockTree.setAppliedRules([]);
      await session.disconnect(false);
    }

    session.setScanning(options.reason, options.forceReconnect);
    const configured = loadConfig().vmServiceUrl || process.env.FLIWRIGHT_VM_URL;
    const debuggerOutput = pendingDebugTarget ?? (!configured && debugOutputs.size === 1 ? debugOutputs.values().next().value : undefined);
    const hint = debuggerOutput?.target;
    pendingDebugTarget = undefined;
    const state = await session.connect(hint?.url ?? configured, hint?.deviceId,
      undefined, !options.interactive && !hint);
    if (state.status === 'connected') {
      await onConnected(options.interactive);
      return true;
    }
    if (state.status === 'error' && state.message !== 'SESSION_UNAVAILABLE') {
      if (options.interactive) throw new Error(state.message);
      output.appendLine(`Session discovery failed: ${state.message}`);
    }
    await session.disconnect();
    return false;
  }

  async function onConnected(notify: boolean): Promise<void> {
    detachedSession = undefined;
    startHealthCheck();
    await appendMockStartupDebug();
    await configureMocksAfterConnect();
    output.appendLine(`Connected to Fliwright session ${session.sessionId}.`);
    if (notify) {
      vscode.window.showInformationMessage('Connected to Flutter.');
    }
  }

  async function configureMocksAfterConnect(): Promise<void> {
    if (!mockTree.currentResult) await mockTree.refresh();
    await requestMockStateSync('VM Service connected');
    await requestWebSocketMockStateSync('VM Service connected');
  }

  function ensureWebSocketMockSupported(): void {
    if (!websocketMockSupported) {
      throw new Error('The connected app has not registered the WebSocket mock bridge module.');
    }
  }

  async function appendMockStartupDebug(): Promise<void> {
    try {
      await appendMockControllerDebug('Flutter cached mock routes on startup:');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      output.appendLine(`Flutter cached mock routes on startup: unavailable (${message})`);
    }
  }

  async function appendMockControllerDebug(title = 'Flutter mock routes:'): Promise<void> {
    const [routes, state] = await Promise.all([
      session.connectedSession.mock.listFlutterRoutes(),
      readFlutterMockDebugState(session.connectedSession),
    ]);
    if (routes.length === 0) {
      output.appendLine(`${title} (none)`);
    } else {
      output.appendLine(`${title} (${routes.length}):`);
      for (const route of routes) {
        output.appendLine(`  ${formatFlutterMockRoute(route)}`);
      }
    }
    for (const line of formatFlutterMockDebugState(state)) {
      output.appendLine(`  ${line}`);
    }
  }

  /**
   * Run tests for a node (file/case), the active editor, or the whole workspace.
   *
   * `opts.workspace` runs the whole workspace; `opts.testNamePattern` is a vitest
   * `-t` pattern (used when a single testCase node is invoked). On completion the
   * result is recorded via `TestStatusStore.recordRun` (so the Tests panel picks
   * up statuses) and the tests tree is refreshed.
   */
  async function runTests(
    node: { uri?: vscode.Uri; fileUri?: vscode.Uri; label?: string } | undefined,
    opts: { workspace?: boolean; testNamePattern?: string; showLive?: boolean; recordAfter?: boolean } = {},
  ): Promise<RunResult | undefined> {
    if (runningPromise) {
      void vscode.window.showWarningMessage(finishingRunMessage ?? 'A Fliwright run is already in progress.');
      return;
    }
    let completed: RunResult | undefined;
    runningPromise = (async () => {
      const commandLabel = opts.workspace ? 'Run Workspace Tests' : 'Run Test';
      await runCommand(commandLabel, async () => {
        const root = requireWorkspaceRoot();
        const file = opts.workspace
          ? undefined
          : node?.uri ?? node?.fileUri ?? vscode.window.activeTextEditor?.document.uri;
        const relPath = file ? relPathOf(root, file) : undefined;
        const testId = (node as { kind?: string; id?: string } | undefined)?.kind === 'testCase'
          ? (node as { id?: string }).id
          : undefined;
        const failureContextDir = resolveWorkspacePath(root, loadConfig().failureContextDir);

        runsRoot = await runArtifactStore.ensureRunsDir(root);
        const recordingMode = (await loadWorkspaceConfig(root)).recording.mode;
        const sessionId = session.sessionId;
        const deviceId = session.deviceId;
        const abortController = new AbortController();
        runningAbortController = abortController;
        let strategy: import('./runner/TestRunner.js').TestRunStrategy;
        try {
          const selection = opts.recordAfter ? undefined : await testCatalog.runSelection(root.fsPath,
            { testPattern: relPath, testName: opts.testNamePattern }, abortController.signal);
          if (opts.recordAfter) strategy = { start: 'attach', finish: 'keep-alive' };
          else if (selection?.runnable) strategy = await platformRunStrategy(root, selection.platform, sessionId, abortController.signal, deviceId);
          else strategy = { start: 'fixture' };
          if (strategy.start === 'attach') await session.ensureTestAppReady();
          abortController.signal.throwIfAborted();
        } catch (error) {
          runningAbortController = undefined;
          throw error;
        }
        const runId = `${runArtifactStore.generateBaseRunId()}-${randomUUID()}`;
        const liveRun = opts.workspace || file && opts.showLive ? new LiveTestRun(runsRoot, runId, {
          workspace: root, file, name: file ? node?.label ?? path.basename(file.fsPath) : 'Workspace tests',
          pattern: opts.testNamePattern, recordingOff: recordingMode === 'off',
        }, abortController) : undefined;

        let retainedSessionId: string | undefined;
        viewerPanel.setActivity(undefined);
        const previousSessionState = session.setRunning(opts.workspace ? 'workspace tests' : file?.fsPath ?? 'tests');
        let result: RunResult;
        let hasSimulatorDiagnostics = false;
        testsTree.setRunning(opts.workspace ? { workspace: true } : relPath ? { relPath, testId } : {});
        try {
          if (liveRun) {
            try { viewerPanel.startTestRun(liveRun); }
            catch (error) { output.appendLine(`Could not open Run Viewer: ${messageOf(error)}`); }
          }
          result = await withWindowProgress(`Fliwright: ${opts.workspace ? 'running workspace tests' : 'running tests'}...`, progressView => (
            runner.run({
              workspaceRoot: root,
              testFile: file,
              testNamePattern: opts.testNamePattern,
              runsRoot,
              runId,
              sessionId: strategy?.start === 'attach' ? sessionId : undefined,
              strategy,
              onRetainedApp: app => {
                retainedSessionId = app.sessionId;
              },
              failureContextDir,
              signal: abortController.signal,
              onHomeReset: () => {
                finishingRunMessage = 'Fliwright is resetting the app to its home screen after the previous run.';
                progressView.report({ message: 'Returning to the home screen…' });
              },
              onTestProgress: progress => {
                testsTree.updateTestProgress(progress);
                liveRun?.progress(progress);
              },
              onDiagnosticProgress: ({ testName, attemptId, message }) => {
                hasSimulatorDiagnostics = true;
                output.appendLine(`[iOS Simulator] ${testName} (${attemptId}) ${message}`);
                if (message.startsWith('START ')) progressView.report({ message: message.slice('START '.length) });
              },
            })
          ));
          if (liveRun) {
            const skipped = result.results.length > 0 && result.results.every(test => test.status === 'skipped');
            const status = result.status === 'interrupted' || abortController.signal.aborted && !result.passed ? 'interrupted'
              : !result.passed ? 'failed' : skipped ? 'skipped' : 'passed';
            liveRun.finish(status, runErrors(result).find(Boolean));
          }
        } catch (error) {
          liveRun?.finish(abortController.signal.aborted ? 'interrupted' : 'failed', messageOf(error));
          throw error;
        } finally {
          if (liveRun) viewerPanel.completeTestRun(liveRun);
          if (runningAbortController === abortController) {
            runningAbortController = undefined;
          }
          testsTree.setRunning(undefined, abortController.signal.aborted ? 'interrupted' : 'failed');
          try {
            const retained = strategy.start === 'build-install' ? retainedSessionId : undefined;
            if (retained) {
              finishingRunMessage = 'Fliwright is waiting for the app connection after the previous run.';
              await connectionController.run(async () => {
                const state = await session.connect(undefined, undefined, retained);
                if (state.status !== 'connected') throw new Error(state.status === 'error' ? state.message : 'VM Service connection could not be established.');
                await onConnected(false);
              });
            }
          } catch (error) {
            const message = `Fliwright could not finish the test app workflow. ${messageOf(error)}`;
            output.appendLine(message);
            void vscode.window.showWarningMessage(message);
          } finally {
            session.finishRunning(previousSessionState);
          }
        }

        if (result.homeReset?.status === 'failed') {
          const paused = result.homeReset.code === 'APP_DEBUGGER_PAUSED';
          if (paused) session.notePausedApp(strategy.start === 'attach' ? sessionId : retainedSessionId);
          const message = paused ? 'Flutter is paused in the debugger. Choose Continue (F5), then retry the test.'
            : 'Fliwright could not return home. ' + result.homeReset.message;
          output.appendLine(message);
          void vscode.window.showWarningMessage(message);
        }
        finishingRunMessage = 'Fliwright is saving the previous test results.';
        // Record the run into the per-project status store so the Tests panel
        // can join statuses onto tree nodes by id. Workspace runs use each
        // Vitest assertion's filePath; the fallback relPath is only for older
        // reporter payloads that do not include per-file metadata.
        if (runsRoot) {
          try {
            await runArtifactStore.recordTestRun(root, result, relPath ?? 'tests', {
              baseRunId: result.runId ?? runId,
              ranAt: Date.now(),
            });
          } catch (err) {
            output.appendLine(`[Fliwright] Failed to record run status: ${err instanceof Error ? err.message : String(err)}`);
          }
        }

        statusBar.setRunResult(result);
        completed = result;
        await testsTree.refreshStatuses();
        output.appendLine(`Run complete: ${result.passedTests}/${result.totalTests} passed, ${result.failedTests} failed.`);

        // Trace artifacts are now stored inside each run directory. Retention
        // should prune whole runs, not trace data independently.

        if (result.failedTests > 0) {
          const actions = recordingMode !== 'off' || hasSimulatorDiagnostics ? ['View Trace', 'Open Failure'] : ['Open Failure'];
          const notification = showMissingSupportSetting(runErrors(result), ...actions)
            ?? vscode.window.showErrorMessage(`Fliwright tests failed: ${result.failedTests}`, ...actions);
          notification.then(async (selection) => {
            if (liveRun && (selection === 'View Trace' || selection === 'Open Failure')) {
              viewerPanel.openTestRun(liveRun);
            } else if (selection === 'View Trace') {
              await viewerPanel.openLatest();
            } else if (selection === 'Open Failure') {
              await viewerPanel.openLatest({ failedOnly: true });
            }
          });
        } else {
          const actions = recordingMode !== 'off' || hasSimulatorDiagnostics ? ['View Trace'] : [];
          vscode.window.showInformationMessage(`Fliwright tests passed: ${result.passedTests}/${result.totalTests}`, ...actions).then(async (selection) => {
            if (selection === 'View Trace') {
              if (liveRun) viewerPanel.openTestRun(liveRun);
              else await viewerPanel.openLatest();
            }
          });
        }
      });
    })().finally(() => {
      finishingRunMessage = undefined;
      runningPromise = undefined;
    });
    await runningPromise;
    return completed;
  }

  async function runScript(node?: ScriptFileEntry): Promise<void> {
    await runCommand('Run Script', async () => {
      const root = requireWorkspaceRoot();
      const script = node ?? await pickScript(root);
      if (!script) return;

      if (!isActiveSessionState(session.state.status)) {
        const connected = await connectionController.discover({ reason: 'Run script', interactive: true });
        if (!connected) {
          throw new Error('Connect to a Flutter VM Service before running a script.');
        }
      }

      const runId = runArtifactStore.generateBaseRunId();
      output.show(true);
      runsRoot = await runArtifactStore.ensureRunsDir(root);
      output.appendLine(`Running script: ${script.uri.fsPath}`);
      output.appendLine(`Session: ${session.sessionId ?? '(none)'}`);
      let result: RunResult;
      try {
        result = await scriptRunner.run({
          workspaceRoot: root,
          script,
          sessionId: session.sessionId,
          runsRoot,
          runId,
          onOutput: appendScriptOutput,
        });
      } finally {
        if (isActiveSessionState(session.state.status)) {
          await requestMockStateSync('script run finished');
        }
      }

      statusBar.setRunResult(result);
      scriptsTree.refresh();
      output.appendLine(`Script complete: ${result.passed ? 'passed' : 'failed'} in ${result.duration}ms.`);
      if (result.passed) {
        vscode.window.showInformationMessage(`Fliwright script passed: ${script.label}`);
      } else {
        void (showMissingSupportSetting(runErrors(result)) ?? vscode.window.showErrorMessage(`Fliwright script failed: ${script.label}`));
      }
    });
  }

  async function pickScript(root: vscode.Uri): Promise<ScriptFileEntry | undefined> {
    const config = await loadWorkspaceConfig(root);
    const scripts = await scriptDiscoveryService.discover(root);
    if (scripts.length === 0) {
      vscode.window.showInformationMessage(`No Fliwright scripts found matching ${config.scriptGlob}.`);
      return undefined;
    }
    const picked = await vscode.window.showQuickPick(scripts.map((script) => ({
      label: script.label,
      description: script.description,
      detail: script.uri.fsPath,
      script,
    })), {
      title: 'Run Fliwright Script',
      placeHolder: `Select a script matching ${config.scriptGlob}`,
    });
    return picked?.script;
  }

  function appendScriptOutput(text: string, stream: 'stdout' | 'stderr'): void {
    for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
      if (line.length === 0) continue;
      output.appendLine(`[script ${stream}] ${line}`);
    }
  }

  function markActiveWatches(providers: StateProviderEntry[]): StateProviderEntry[] {
    return providers.map((provider) => ({
      ...provider,
      watching: provider.watching || stateProviderWatches.has(provider.key),
    }));
  }

  function clearStateProviderWatches(): void {
    if (stateProviderWatches.size === 0) return;
    for (const unsubscribe of stateProviderWatches.values()) {
      try {
        unsubscribe();
      } catch (error) {
        output.appendLine(`Failed to unwatch state provider: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    stateProviderWatches.clear();
    stateTree.setProviders(stateTree.getProviders().map((provider) => ({
      ...provider,
      watching: false,
    })));
  }
  return { collectTests: testCatalog.collect.bind(testCatalog) };
}

function stateProvidersEmptyMessage(status?: { observerInstalled: boolean; containerReady: boolean; providerCount: number }): string {
  if (!status) return 'No state providers found';
  if (!status.observerInstalled) return 'Riverpod observer is not installed';
  if (status.providerCount === 0) return 'No Riverpod providers observed yet';
  if (!status.containerReady) return 'Riverpod container is not marked ready';
  return 'No state providers found';
}

function agentWorkflowInstructions(): string {
  return `# Fliwright Skill + CLI Workflow

Install @fliwright/cli in the target project and use the bundled fliwright-cli-workflows Skill.

- Discover commands: fliwright schema --json
- Check environment: fliwright doctor --strict --json
- Inspect UI: fliwright app snapshot --json
- Capture diagnostics: fliwright app debug-snapshot --json
- Save screenshot: fliwright app screenshot --json
- Run tests: fliwright run --test .fliwright/tests/example.test.ts --scenario ready --json
- Read failures: fliwright artifacts failures --json

For persistent TDD, open a connection with fliwright session open --json and pass its sessionId with --session.
Close the session when finished. VS Code's TDD panel observes the CLI-owned status file.
`;
}

function riverpodSetupInstructions(): string {
  return `# Fliwright Riverpod Setup

Use the Riverpod observer adapter in your debug or test entrypoint:

\`\`\`dart
import 'package:fliwright_bridge/fliwright_bridge.dart';
import 'package:fliwright_bridge_riverpod/fliwright_bridge_riverpod.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

void main() {
  FliwrightBridge.init();

  runApp(ProviderScope(
    observers: kDebugMode ? const [FliwrightRiverpodObserver()] : const [],
    child: const MyApp(),
  ));
}
\`\`\`

For writable providers, register an explicit debug write handler:

\`\`\`dart
registerFliwrightWritableProvider(
  'counterProvider',
  (value) {
    final next = value as int;
    ref.read(counterProvider.notifier).state = next;
    return next;
  },
);
\`\`\`

Observer-only providers support list, read, and watch. Override requires a writable provider registration.
`;
}

export async function deactivate(): Promise<void> {
  try { await disposeTestRuns?.(); }
  finally { output?.dispose(); }
}

async function openUriFromNode(node?: { uri?: vscode.Uri }): Promise<void> {
  if (!node?.uri) return;
  await vscode.window.showTextDocument(node.uri);
}

async function readFlowDocument(uri: vscode.Uri): Promise<FliwrightFlowDocument> {
  const {flow} = await projectOperation<{flow: FliwrightFlowDocument}>(requireWorkspaceRoot().fsPath, 'flow.get', {path:uri.fsPath});
  if (
    flow.version !== 1
    || typeof flow.id !== 'string'
    || !Array.isArray(flow.nodes)
    || !Array.isArray(flow.edges)
  ) {
    throw new Error(`Invalid Fliwright flow file: ${uri.fsPath}`);
  }
  return flow as FliwrightFlowDocument;
}

function formRulesNode(node?: FormRulesEntry): FormRulesEntry | undefined {
  return node?.kind === 'formRulesFile' ? node : undefined;
}

async function pickOrCreateFormRulesFile(
  service: FormRuleService,
  fields: FormAnalyzeResult['fields'],
): Promise<vscode.Uri | undefined> {
  const root = requireWorkspaceRoot();
  const discovery = await service.discover(root);
  const createItem = {
    label: 'Create new rules file',
    description: '.fliwright/forms/*.json',
    action: 'create' as const,
  };
  const picked = await vscode.window.showQuickPick([
    ...discovery.files.map((entry) => ({
      label: path.basename(entry.uri.fsPath),
      description: `${entry.rulesFile.rules.length} rules`,
      action: 'append' as const,
      uri: entry.uri,
    })),
    createItem,
  ], {
    title: 'Add Analyzed Field to Form Rules',
    placeHolder: 'Choose a rules file or create a new one',
  });
  if (!picked) return undefined;
  if (picked.action === 'append') return picked.uri;

  const input = await vscode.window.showInputBox({
    title: 'Create Form Rules',
    prompt: 'File name under .fliwright/forms',
    value: fields.length === 1 ? `${safeFormRuleFileName(fields[0])}.json` : 'form-analyzed-rules.json',
  });
  if (input === undefined) return undefined;
  return service.createFromAnalyzeFields(root, input, []);
}

async function pickFormRulesFileUri(service: FormRuleService): Promise<vscode.Uri | undefined> {
  const root = requireWorkspaceRoot();
  const discovery = await service.discover(root);
  if (discovery.files.length === 0) return undefined;
  if (discovery.files.length === 1) return discovery.files[0]!.uri;

  const picked = await vscode.window.showQuickPick(
    discovery.files.map((entry) => ({
      label: path.basename(entry.uri.fsPath),
      description: `${entry.rulesFile.rules.length} rules`,
      uri: entry.uri,
    })),
    {
      title: 'Select Form Rules File',
      placeHolder: 'Choose a .fliwright/forms/*.json file to append rules',
    },
  );
  return picked?.uri;
}

async function pickAnalyzeFields(
  service: FormHelperService,
  result: FormAnalyzeResult,
  title: string,
): Promise<FormAnalyzeResult['fields'] | undefined> {
  const preview = service.previewFields(result);
  const items = preview.map((field, index) => ({
    label: field.label,
    description: field.semanticType,
    detail: field.generatedValue,
    index,
    picked: true,
  }));
  const picked = await vscode.window.showQuickPick(items, {
    title,
    placeHolder: 'Select analyzed fields to write as rules',
    canPickMany: true,
  });
  if (!picked) return undefined;
  if (picked.length === 0) return undefined;
  return picked.map((item) => result.fields[item.index]!).filter(Boolean);
}

function safeFormRuleFileName(field: FormAnalyzeResult['fields'][number]): string {
  const label = field.name ?? field.semanticsId ?? field.key ?? field.label ?? field.hintText ?? 'form-field';
  return `form-${label.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'field'}-rules`;
}

async function insertFormFieldRuleAtCursor(node: FormAnalyzeFieldEntry): Promise<void> {
  const active = vscode.window.activeTextEditor;
  if (!active) throw new Error('Open a form rules JSON file and place the cursor where the selector should be inserted.');

  const snippet = JSON.stringify(formRuleSnippetForField(node.field), null, 2);
  const selection = active.selection;
  await active.edit((builder) => {
    builder.insert(selection.active, snippet);
  });
  vscode.window.showInformationMessage(`Inserted selector ${node.field.selector}`);
}

async function showFormPreview(
  service: FormHelperService,
  result: FormAnalyzeResult,
  title: string,
  canPickMany = false,
): Promise<string[] | undefined> {
  const preview = service.previewFields(result);
  if (preview.length === 0) {
    vscode.window.showInformationMessage('No fillable form fields found on the current screen.');
    return undefined;
  }

  const items = preview.map((field) => ({
    label: field.label,
    description: field.semanticType,
    detail: field.generatedValue,
    hint: field.hint,
    picked: true,
  }));
  const selection = await vscode.window.showQuickPick(items, {
    title,
    placeHolder: canPickMany
      ? 'Select fields to fill. Generated values are shown below each field.'
      : 'Generated values preview. Press Enter to close.',
    canPickMany,
  });
  if (!selection) return undefined;
  return Array.isArray(selection)
    ? selection.map((item) => item.hint)
    : [selection.hint];
}

function requireWorkspaceRoot(): vscode.Uri {
  const root = getWorkspaceRoot();
  if (!root) {
    throw new Error('Open a workspace to use Fliwright.');
  }
  return root;
}

function appendFormFillDebug(result: FormFillResult): void {
  for (const line of formatFormFillDebug(result)) output.appendLine(line);
}

function formatStateValue(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
}

async function openStateProviderDocument(
  providerDocuments: StateProviderDocumentProvider,
  provider: StateProviderEntry,
  value: unknown,
  options: { preserveFocus?: boolean } = {},
): Promise<void> {
  const uri = providerDocuments.update({
    provider,
    value,
    readAt: new Date().toISOString(),
  });
  const document = await vscode.workspace.openTextDocument(uri);
  await vscode.window.showTextDocument(document, {
    preview: false,
    preserveFocus: options.preserveFocus ?? false,
    viewColumn: vscode.ViewColumn.Beside,
  });
}

function runErrors(result: RunResult): Array<string | undefined> {
  return [
    ...result.results.map(test => test.error),
    ...(result.runnerErrors ?? []).map(error => error.message),
  ];
}

async function runCommand(label: string, action: () => Promise<void>): Promise<void> {
  try {
    output.appendLine(`[${new Date().toISOString()}] ${label}`);
    await action();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    output.appendLine(message);
    const notification = showMissingSupportSetting([error], 'Open Output') ?? vscode.window.showErrorMessage(message, 'Open Output');
    notification.then((selection) => {
      if (selection === 'Open Output') output.show();
    });
  }
}

function isActiveSessionState(status: string): boolean {
  return status === 'connected' || status === 'recording' || status === 'running';
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function logMockRouteSample(label: string, routes: Array<{ method: string; endpoint: string; ruleName: string }>): void {
  if (routes.length === 0) {
    output.appendLine(`[MockStateSync] ${label}: (none)`);
    return;
  }
  output.appendLine(
    `[MockStateSync] ${label}: `
    + routes.slice(0, 10).map((route) => `${route.method.toUpperCase()} ${route.endpoint} -> ${route.ruleName}`).join(' | ')
    + (routes.length > 10 ? ` | ... +${routes.length - 10} more` : ''),
  );
}

function logFlutterRouteSample(label: string, routes: Array<{ id?: string; method?: string; path: string }>): void {
  if (routes.length === 0) {
    output.appendLine(`[MockStateSync] ${label}: (none)`);
    return;
  }
  output.appendLine(
    `[MockStateSync] ${label}: `
    + routes.slice(0, 10).map((route) => formatFlutterMockRoute(route)).join(' | ')
    + (routes.length > 10 ? ` | ... +${routes.length - 10} more` : ''),
  );
}

interface FlutterMockDebugState {
  mode?: string;
  serverPort?: number | null;
  interceptorInjected?: boolean;
  interceptors?: number;
  passthrough?: boolean;
  storeId?: number;
  routes?: Array<{ id?: string; method?: string; path?: string; status?: number }>;
  interceptorState?: {
    storeId?: number;
    sharedStore?: boolean;
    passthrough?: boolean;
    routes?: Array<{ id?: string; method?: string; path?: string; status?: number }>;
    calls?: number;
  };
  calls?: number;
}

async function waitForFlutterMockExtension(
  driver: { mockDebug(): Promise<unknown> },
  reason: string,
): Promise<void> {
  // The bridge re-registers the mock VM-service extensions asynchronously
  // during (hot-)restart. A single probe races that re-registration and, on
  // failure, aborts the whole reconcile — leaving Hive-resurrected routes
  // active while VSCode shows no applied rules. Poll until the extension
  // responds (or the deadline elapses) before proceeding.
  const maxAttempts = 25; // ~5s at 200ms intervals
  const intervalMs = 200;
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      await driver.mockDebug();
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  }
  const message = lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(`Flutter mock extension is not ready for mock sync after ~5s (${reason}): ${message}`);
}

async function readFlutterMockDebugState(
  driver: { mockDebug(): Promise<unknown> },
): Promise<FlutterMockDebugState | undefined> {
  try {
    return unwrapExtensionPayload<FlutterMockDebugState>(
      await driver.mockDebug(),
    );
  } catch {
    return undefined;
  }
}

function formatFlutterMockDebugState(state: FlutterMockDebugState | undefined): string[] {
  if (!state) return ['debugState: unavailable'];
  const lines = [
    `debugState: mode=${state.mode ?? 'unknown'} store=#${state.storeId ?? 'unknown'} `
    + `routes=${state.routes?.length ?? 0} passthrough=${state.passthrough ?? 'unknown'} calls=${state.calls ?? 0}`,
  ];
  if (state.mode === 'http') {
    lines.push(`http: serverPort=${state.serverPort ?? 'none'}`);
  }
  if (state.mode === 'dio') {
    lines.push(
      `dio: interceptorInjected=${state.interceptorInjected === true} `
      + `interceptors=${state.interceptors ?? (state.interceptorState ? 1 : 0)}`,
    );
    const interceptor = state.interceptorState;
    if (interceptor) {
      lines.push(
        `dio.interceptor: store=#${interceptor.storeId ?? 'unknown'} `
        + `sharedStore=${interceptor.sharedStore === true} routes=${interceptor.routes?.length ?? 0} `
        + `passthrough=${interceptor.passthrough ?? 'unknown'} calls=${interceptor.calls ?? 0}`,
      );
      for (const route of interceptor.routes ?? []) {
        lines.push(`  ${formatFlutterMockRoute(route)}`);
      }
    }
  }
  return lines;
}

function formatFlutterMockRoute(route: { id?: string; method?: string; path?: string }): string {
  const method = (route.method ?? '*').toUpperCase();
  const label = `${method} ${route.path ?? '(unknown)'}`;
  const parsed = parseFlutterMockRouteId(route.id);
  if (parsed) {
    return `${label} -> ${parsed.ruleName} id=${route.id}`;
  }
  return route.id ? `${label} id=${route.id}` : label;
}

function parseFlutterMockRouteId(id: string | undefined): { method: string; endpoint: string; ruleName: string } | undefined {
  return mockRuleController.parseRouteId(id);
}

function unwrapExtensionPayload<T>(value: unknown): T {
  if (value && typeof value === 'object' && 'result' in value) {
    const result = (value as { result?: unknown }).result;
    if (typeof result === 'string') {
      try {
        return unwrapExtensionPayload<T>(JSON.parse(result));
      } catch {
        return value as T;
      }
    }
    if (result && typeof result === 'object') {
      return unwrapExtensionPayload<T>(result);
    }
  }
  if (value && typeof value === 'object' && 'response' in value) {
    const response = (value as { response?: unknown }).response;
    if (typeof response === 'string') {
      try {
        return unwrapExtensionPayload<T>(JSON.parse(response));
      } catch {
        return value as T;
      }
    }
    if (response && typeof response === 'object') {
      return response as T;
    }
  }
  return value as T;
}

async function withWindowProgress<T>(title: string, task: (progress: vscode.Progress<{ message?: string }>) => Promise<T>): Promise<T> {
  return vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Window,
      title,
    },
    task,
  );
}

export function registerTestEditorProvider(
  context: Pick<vscode.ExtensionContext, 'subscriptions'>,
  provider: vscode.CustomEditorProvider<vscode.CustomDocument>,
  outputChannel: Pick<vscode.OutputChannel, 'appendLine'>,
): void {
  outputChannel.appendLine('[FliwrightEditor] Registering custom editor provider...');
  try {
    context.subscriptions.push(
      vscode.window.registerCustomEditorProvider(
        'fliwright.testEditor',
        provider,
        { supportsMultipleEditorsPerDocument: false },
      ),
    );
  } catch (error) {
    if (isCustomEditorAlreadyRegisteredError(error)) {
      outputChannel.appendLine(
        '[FliwrightEditor] Custom editor provider already registered; '
        + 'continuing activation with the existing provider.',
      );
      return;
    }
    throw error;
  }
  outputChannel.appendLine('[FliwrightEditor] Custom editor provider registered.');
}

export function registerTreeDataProvider<T>(
  context: Pick<vscode.ExtensionContext, 'subscriptions'>,
  viewId: string,
  provider: vscode.TreeDataProvider<T>,
  outputChannel: Pick<vscode.OutputChannel, 'appendLine'>,
): void {
  try {
    context.subscriptions.push(vscode.window.registerTreeDataProvider(viewId, provider));
  } catch (error) {
    if (isViewAlreadyRegisteredError(error, viewId)) {
      outputChannel.appendLine(
        `[Fliwright] View provider ${viewId} already registered; continuing activation with the existing provider.`,
      );
      return;
    }
    throw error;
  }
}

function isCustomEditorAlreadyRegisteredError(error: unknown): boolean {
  return error instanceof Error
    && /Provider for viewType:fliwright\.testEditor already registered/i.test(error.message);
}

function isViewAlreadyRegisteredError(error: unknown, viewId: string): boolean {
  return error instanceof Error
    && error.message.includes(`Cannot register multiple views with same id \`${viewId}\``);
}
