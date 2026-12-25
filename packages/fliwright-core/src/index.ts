export type {
  ProviderInfo,
  WidgetInfo,
  KeyedAncestor,
  ResolvedSelector,
  RecordedTarget,
  RecordingSelectorCandidate,
  RecordingSelectorStability,
  WidgetSnapshot,
  AgentFindQuery,
  AgentSnapshotOptions,
  AgentSnapshotRef,
  AgentSnapshotResult,
  RefTarget,
  HealingResult,
  MockResponse,
  MockRouteResponse,
  MockRouteConfig,
  MockCall,
  WidgetMatch,
  TestResult,
  VMServiceEvent,
  ProtocolMessage,
  SelectorInput,
  IconSelector,
  SelectorQuery,
  MatchCriteria,
  FallbackCriteria,
  FilterCriteria,
  PositionFilter,
  SelectorAst,
  FailureContext,
  HealingReport,
  RawInputEvent,
  RecordingFrame,
  RecordingScreenshot,
  RecordedOperation,
  CodegenOptions,
  FormFieldMeta,
  FormControlType,
  FormFieldOption,
  SemanticType,
  FormFillResult,
  FormAnalyzeResult,
  FormHelperOptions,
  FormRuleAction,
  FormActionLocator,
  FormActionScriptContext,
  FormActionScript,
  FormRuleDataEntry,
  FormDataScenarioValue,
  FormDataScenario,
  FormSkill,
  FormRule,
  FormRulesFile,
  MockRuleBase,
  MockRule,
  MockRuleOverride,
  MockEndpointConfig,
  NormalizedMockEndpointConfig,
  MockIndex,
  MockRuleEntry,
  BridgeContext,
  SoftKeyboardState,
  SourceLocation,
  SourceMapNode,
  SourceMapOptions,
  SourceMapResult,
  BridgeQuery,
  BridgeQueryMatch,
  BridgeQueryResult,
  FrameCaptureResult,
} from './types.js';
export { ManagedAppLifecycle, prepareManagedAppAttempt, readManagedAppControl, MANAGED_APP_CONTROL_ENV } from './ManagedAppLifecycle.js';
export type { ManagedAppControl, ManagedAppAttemptRequest, ManagedAppLaunchEndpoint, ManagedAppAttemptEndpoint, ManagedAppLifecycleOptions, ManagedAppPreparationPhase, ManagedAppPhaseReporter } from './ManagedAppLifecycle.js';
export type {
  FliwrightFigmaBinding,
  FliwrightFlowDecisionRule,
  FliwrightFlowDocument,
  FliwrightFlowEdge,
  FliwrightFlowNode,
  FliwrightFlowNodeType,
  FliwrightFlowPosition,
  FliwrightFlowScreenshotRef,
  FliwrightFlowSource,
  FliwrightFlowSourceKind,
  FliwrightFlowViewport,
  RecordingToFlowInput,
  RecordingToFlowOptions,
  TimelineToFlowInput,
  TimelineToFlowOptions,
} from './flow/types.js';
export { buildFlowFromRecording } from './flow/RecordingFlowBuilder.js';
export { buildFlowFromTimeline } from './flow/TimelineFlowBuilder.js';
export {
  FLIWRIGHT_FLOWS_DIR,
  toProjectFlowDocument,
  flowFileName,
  flowFilePath,
  sanitizeFlowFileId,
} from './flow/FlowFile.js';
export { figmaBindingFromUrl, parseFigmaUrl } from './flow/FigmaBinding.js';
export type { ParsedFigmaUrl } from './flow/FigmaBinding.js';
export { buildFlowAgentSpec } from './flow/FlowAgentSpec.js';
export type { FlowAgentImplementationPlan, FlowAgentSpec, FlowAgentSpecNode } from './flow/FlowAgentSpec.js';
export { buildFlowReviewPlan } from './flow/FlowReviewPlan.js';
export type { FlowReviewPlan, FlowReviewPlanOptions, FlowReviewTarget } from './flow/FlowReviewPlan.js';
export { buildFlowReviewBundle } from './flow/FlowReviewBundle.js';
export type { FlowReviewBundle, FlowReviewBundleOptions, FlowReviewFigmaCaptureTask } from './flow/FlowReviewBundle.js';
export { captureFigmaReviewScreenshots, FigmaRestScreenshotProvider } from './flow/FigmaRestScreenshotProvider.js';
export type { FigmaRestScreenshotProviderOptions, FigmaScreenshotProvider } from './flow/FigmaRestScreenshotProvider.js';
export { buildFlowReviewReport } from './flow/FlowReviewReport.js';
export type {
  FlowReviewArtifactInput,
  FlowReviewComparisonInput,
  FlowReviewItemStatus,
  FlowReviewReport,
  FlowReviewReportInput,
  FlowReviewReportItem,
} from './flow/FlowReviewReport.js';
export {
  buildFlowVisualComparisons,
  compareDecodedPngs,
  compareFlowScreenshots,
} from './flow/FlowVisualDiff.js';
export type {
  DecodedPng,
  FlowVisualDiffInput,
  FlowVisualDiffOptions,
} from './flow/FlowVisualDiff.js';
export { generateFlowTestSkeleton } from './flow/FlowTestGenerator.js';
export type { FlowTestGeneratorOptions } from './flow/FlowTestGenerator.js';
export { applyFlowCleanPlan, buildFlowCleanPrompt, cleanFlowWithAi } from './flow/FlowCleaner.js';
export type {
  FlowCleanOptions,
  FlowCleanPlan,
  FlowCleanReason,
  FlowCleanResult,
  RawFlowCleanPlan,
} from './flow/FlowCleaner.js';
export { validateFlow } from './flow/FlowValidator.js';
export type {
  FlowValidationIssue,
  FlowValidationOptions,
  FlowValidationResult,
  FlowValidationSeverity,
} from './flow/FlowValidator.js';

export type { FliwrightPlugin, PluginContext } from './interfaces/Plugin.js';
export type { StateAdapter } from './interfaces/StateAdapter.js';
export type { MockAdapter } from './interfaces/MockAdapter.js';
export type { FinderStrategy } from './interfaces/FinderStrategy.js';
export type { HealingStrategy } from './interfaces/HealingStrategy.js';

export { PluginRegistry } from './PluginRegistry.js';
export { Protocol } from './Protocol.js';
export { VMServiceConnector, setConnectorDebugLog } from './VMServiceConnector.js';
export { AppInstance } from './AppInstance.js';
export { BiometricTestController } from './BiometricTestController.js';
export type { BiometricChallengeResult, BiometricTestApp, BiometricTestStatus, BiometricTestOptions, BiometricWaitOptions } from './BiometricTestController.js';
export type {
  AppCapabilityDescriptor,
  AppCapabilityProxy,
  AppEnvironment,
  AppInfo,
  AppSnapshot,
  AuthCapability,
  AuthStatus,
  SeedLoggedInInput,
} from './AppInstance.js';
export { fingerprintScenario, ScenarioCoordinator, ScenarioPreparationError, ScenarioResolutionError, ScenarioResolver } from './Scenario.js';
export { prepareScenarioDevice, validateScenarioDevicePreparation, ScenarioDeviceCapabilityError } from './ScenarioDevicePreparation.js';
export type { ScenarioDevicePreparation, ScenarioDeviceReport } from './ScenarioDevicePreparation.js';
export type {
  ResolvedScenario,
  ScenarioApplicationReport,
  ScenarioAppLayer,
  ScenarioAuthLayer,
  ScenarioCameraSource,
  ScenarioDeviceLayer,
  ScenarioDriver,
  ScenarioExecutionMode,
  ScenarioLayer,
  ScenarioMocksLayer,
  ScenarioNavigationLayer,
  ScenarioReadyCheck,
  ScenarioStartupIsolation,
  ScenarioStateLayer,
  ScenarioStorageLayer,
  TestScenario,
  VirtualUser,
} from './Scenario.js';
export { CameraTestController } from './CameraTestController.js';
export type { CameraTestApp, CameraTestResult, CameraTestStatus, CameraTestControllerOptions } from './CameraTestController.js';
export { DesignQaClient } from './DesignQaClient.js';
export type {
  DesignQaCaptureCommandResult,
  DesignQaCaptureResult,
  DesignQaControllerState,
  DesignQaDiagnosticsOptions,
  DesignQaDiagnosticsResult,
  DesignQaExtensionResult,
  DesignQaPairOptions,
  DesignQaPairResult,
  DesignQaPairingInfo,
  DesignQaPeerServerInfo,
  DesignQaSnapshot,
} from './DesignQaClient.js';
export { FliwrightDriver } from './Driver.js';
export type { DriverOptions } from './Driver.js';
export { RunSession, getCurrentOperationId } from './RunSession.js';
export { parseScreenshotInteraction, type ScreenshotInteraction } from './timeline/ScreenshotInteraction.js';
export type {
  EvidenceRequest,
  EvidenceResult,
  OperationDescriptor,
  OperationKind,
  OperationOutcome,
  RunSessionOperation,
  RunSessionOptions,
  RunSessionResult,
  RunnerOutcome,
} from './RunSession.js';
export {
  clearRunSessionRegistry,
  getRunSession,
  registerRunSession,
  unregisterRunSession,
} from './RunSessionRegistry.js';
export { EvidenceCapture } from './EvidenceCapture.js';
export type {
  EvidenceCaptureOptions,
  EvidenceCaptureResult,
  EvidenceCaptureSources,
  EvidenceChannel,
  EvidenceChannelResult,
  EvidenceChannelStatus,
} from './EvidenceCapture.js';
export { EndpointLeaseManager, normalizeEndpoint, type EndpointLeaseManagerOptions, type EndpointLease } from './EndpointLease.js';
export { RunArtifactStore } from './RunArtifactStore.js';
export type { ReadEventsResult, RunArtifactStoreOptions } from './RunArtifactStore.js';
export { RunProgressJournal, recoverRunProgress } from './RunProgressJournal.js';
export { restoreRunAttempts } from './RunAttemptRecovery.js';
export type { RecoverableRunAttempt } from './RunAttemptRecovery.js';
export type { RunProgressEvent, RecoveredRunProgress } from './RunProgressJournal.js';
export {
  evidenceStatusSchema,
  recordingEventEnvelopeSchema,
  recordedTargetSchema,
  recordingSelectorCandidateSchema,
  recordingHandshakeSchema,
  recordingStartResponseSchema,
  recordingStopResponseSchema,
  runManifestSchema,
  runStatusSchema,
} from './RunContracts.js';
export type { EvidenceStatus, RecordingEventEnvelope, RunError, RunManifest, RunStatus } from './RunContracts.js';
export {
  DEFAULT_FLIWRIGHT_CONFIG,
  fliwrightConfigSchema,
  mergeFliwrightConfig,
  readFliwrightEnvironment,
  writeFliwrightConfigSnapshot,
} from './RecordingConfig.js';
export type {
  FliwrightPathsConfig,
  FliwrightProjectConfig,
  FliwrightRecordingConfig,
  RecordingMode,
  ResolvedFliwrightConfig,
} from './RecordingConfig.js';
export { WebSocketMockManager } from './WebSocketMockManager.js';
export type {
  WebSocketMockCall,
  WebSocketMockPush,
  WebSocketMockPushResult,
  WebSocketMockRule,
  WebSocketMockRulePush,
} from './WebSocketMockManager.js';
export {
  FLIWRIGHT_WORKSPACE_CONFIG_PATH,
  clearWorkspaceVmServiceUrl,
  readWorkspaceConfig,
  readWorkspaceConfigSync,
  workspaceConfigPath,
  writeWorkspaceConfig,
  writeWorkspaceVmServiceUrl,
} from './WorkspaceConfig.js';
export type { FliwrightWorkspaceConfig } from './WorkspaceConfig.js';
export {
  VmServiceEndpointResolver,
  VmServiceUnavailableError,
  WorkspaceEndpointOwner,
  explicitEndpointSource,
  normalizeVmServiceUrl,
  verifyVmServiceEndpoint,
  waitForVmServiceEndpoint,
  workspaceEndpointSource,
} from './VmServiceEndpoint.js';
export type {
  VmServiceAcquisitionRequest,
  VmServiceEndpoint,
  VmServiceEndpointHealth,
  VmServiceEndpointKind,
  VmServiceEndpointLease,
  VmServiceEndpointScope,
  VmServiceEndpointSource,
  VmServiceEndpointVerifier,
  VmServiceEndpointResolverOptions,
  WorkspaceEndpointOwnerLease,
  WorkspaceEndpointOwnerOptions,
} from './VmServiceEndpoint.js';

export { Page } from './Page.js';
export type {
  NavigationWaitUntil,
  PageNavigationOptions,
  PageViewport,
  PullToRefreshOptions,
  PullToRefreshResult,
  ResetToHomeOptions,
} from './Page.js';
export { SelectController, builtInSelectRecipes } from './SelectRecipes.js';
export type { SelectRecipe, SelectRecipeContext, SelectRecipeUseOptions } from './SelectRecipes.js';
export { Locator } from './Locator.js';
export { Selector } from './Selector.js';
export { Assertion, AssertionError, createExpect } from './Assertion.js';
export type { AssertionOptions, AssertionTimelineOptions } from './Assertion.js';
export { FailureCollector } from './FailureCollector.js';
export { TraceCollector, isActionMethod, TraceStore } from './TraceCollector.js';
export { DiscoveryTask, discoveryArtifactRef, observationScreenshotStatus, projectObservedTransitions } from './DiscoveryContracts.js';
export type {
  ActionAvailability, ActionSpec, BranchCandidate, DiscoveryActionKind, DiscoveryArtifactRef, DiscoveryCapability,
  DiscoveryCatalog, DiscoveryMode, DiscoveryObservation, DiscoveryTaskError, DiscoveryTaskRequest, DiscoveryTaskResult,
  DiscoveryTaskSnapshot, DiscoveryTaskState, DiscoveryTrace, InteractionAttempt, InteractionTarget, ObservationContext,
  ObservationFrame, ObservedTransition, TargetObservation,
} from './DiscoveryContracts.js';
export { appMapContextKey, appMapEntityRevision, appMapRevision, serializeAppMap, updateAppMapEvidence } from './LivingAppMap.js';
export type {
  AppMap, AppMapContext, AppMapEntity, AppMapEvidence, AppMapEvidenceContext, AppMapEvidenceRecord, AppMapLifecycle,
  AppMapSurface, AppMapVersion,
} from './LivingAppMap.js';
export { DiscoveryOverlay } from './DiscoveryOverlay.js';
export { runAppMap } from './AppMapRuntime.js';
export { dispatchDiscoveryAction, replayDiscoveryStep } from './DiscoveryReplay.js';
export { RobotExplorer } from './RobotExplorer.js';
export { safeNavigationBlocks, restrictedNavigation } from './SafeNavigation.js';
export { createSourcePlan, readSourcePlan, sourceReviewSchema, type SourceReview, type SourcePlan, type PlanScenario } from './SourcePlan.js';
export { reviewExploration, extendExplorationPath } from './ExplorationReview.js';
export { reviewVision } from './ExplorationVision.js';
export { sourceExcerpts } from './SourcePlan.js';
export { currentSourceRevision } from './SourceAnalysis.js';
export { explorationHandoff } from './ExplorationHandoff.js';
export { projectSourcePlan, type PlanRun } from './SourcePlanRun.js';
export type { RobotDevice } from './RobotExplorer.js';
export type { RobotOptions } from './RobotQueue.js';
export { robotDirectory } from './RobotEvidence.js';
export type { AppMapRequest } from './AppMapRuntime.js';
export { captureDiscoveryScreenshot, discoverInteractions, DiscoveryProtocolError } from './DiscoverInteractions.js';
export type { DiscoveredAction, DiscoveredTarget, InteractionDiscovery } from './DiscoverInteractions.js';
export { sourceImpact } from './SourceImpact.js';
export { associateSource, indexDiscoverySource, SourceAnalysisError } from './SourceAnalysis.js';
export type { SourceAssociation, SourceCandidate, SourceIndex } from './SourceAnalysis.js';
export { discoveryModeAllowed, readDiscoveryWorkspace, saveDiscovery } from './DiscoveryStore.js';
export type { DiscoveryAccess, DiscoveryWorkspace, SavedDiscovery } from './DiscoveryStore.js';
export type {
  AppMapChange, AppMapFileDiff, AppMapView, DiscoveryOverlaySnapshot, OverlayApplied, OverlayBlockReason, OverlayEntry, OverlayPreview,
} from './DiscoveryOverlay.js';
export type { TraceStep, TraceMeta, TraceData, TraceMode } from './TraceCollector.js';
export {
  FLIWRIGHT_RUNS_ROOT_ENV,
  ensureFliwrightRunsRoot,
  legacyProjectRunsRoot,
  projectRunsRoot,
  projectRunsRootCandidates,
  resolveFliwrightRuntimeRoot,
  withRuntimeRoot,
  resolveFliwrightPath,
  FLIWRIGHT_RUNTIME_ROOT_ENV,
  resolveFliwrightRunsRoot,
  resolveFliwrightCacheRoot,
  resolveFliwrightProjectRoot,
  sanitizeProjectPathName,
} from './runArtifacts.js';
export type {
  EnsureFliwrightRunsRootOptions,
  ProjectRunsRootResult,
  ResolveFliwrightRunsRootOptions,
} from './runArtifacts.js';
export { EventAggregator } from './EventAggregator.js';
export {
  CompactLogFormatter,
  ConsoleLogSink,
  FileLogSink,
  JsonLogFormatter,
  JsonlLogSink,
  MemoryLogSink,
  MultiLogSink,
  PrettyLogFormatter,
  StructuredLogger,
  createNoopLogger,
  normalizeLogError,
} from './logging.js';
export type {
  FliwrightLogError,
  FliwrightLogEvent,
  FliwrightLogInput,
  FliwrightLogKind,
  FliwrightLogLevel,
  FliwrightLogMode,
  FliwrightLogStatus,
  FliwrightLogger,
  FliwrightLoggerOptions,
  LogFormatter,
  LogSink,
  PrettyLogFormatterOptions,
} from './logging.js';
export { CodeGenerator } from './CodeGenerator.js';
export { MockManager } from './MockManager.js';
export { MockRuleStore, normalizeMockEndpointConfig } from './MockRuleStore.js';
export { ToolMockServer } from './ToolMockServer.js';
export type { ToolMockRequest, ToolMockResult, ToolMockServerOptions } from './ToolMockServer.js';
export { RecorderController } from './RecorderController.js';
export { captureRecording, openRecordingCapture } from './RecordingCapture.js';
export { generateRecordingAutomation } from './RecordingAutomation.js';
export type { GenerateRecordingAutomationOptions, RecordingAutomationResult } from './RecordingAutomation.js';
export type {
  RecordingCaptureRecorder, RecordingCaptureResource, RecordingCaptureOptions, RecordingCaptureResult,
} from './RecordingCapture.js';
export type { RecorderStartOptions, RecordingCaptureStatus, RecordingResult } from './RecorderController.js';
export type { RecordingEventCacheStats } from './RecordingEventStore.js';
export { copyRecordingArtifacts, resolveRecordingArtifact } from './RecordingArtifacts.js';
export type { RecordingBinaryCacheStats } from './RecordingArtifacts.js';
export { parseRecordingManifest } from './RecordingManifest.js';
export type { RecordingManifest } from './RecordingManifest.js';
export { assessRecordingReadiness, applyDartVerification, invalidateStaleRecordingVerification, parseDartVerificationEvidence } from './RecordingReadiness.js';
export type {
  AssessRecordingReadinessOptions,
  AutomationKind,
  DartVerificationEvidence,
  RecordingLanguage,
  RecordingReadiness,
  RecordingReadinessResult,
  RecordingVerificationInputs,
} from './RecordingReadiness.js';
export {
  createRecordingCheckpointCandidate,
  confirmRecordingCheckpoint,
  countConfirmedRecordingCheckpoints,
  recordingCheckpointSchema,
  prepareRecordingCheckpoints,
} from './RecordingCheckpoints.js';
export type {
  RecordingCheckpointCandidate,
  RecordingCheckpointConfirmation,
  RecordingCheckpointEvidence,
  PreparedRecordingCheckpoints,
} from './RecordingCheckpoints.js';
export { SnapshotStore } from './SnapshotStore.js';
export { SelfHealingEngine } from './SelfHealingEngine.js';
export { MultiDimensionalHealingStrategy, ngramSimilarity } from './strategies/MultiDimensionalHealingStrategy.js';
export { FormHelper } from './FormHelper.js';
export { builtInFormActionScripts } from './FormActionScripts.js';
export { SemanticInferrer } from './SemanticInferrer.js';
export { FakerGenerator } from './FakerGenerator.js';
export { SkillRegistry } from './SkillRegistry.js';
export { JsonRuleLoader } from './JsonRuleLoader.js';
export { SelectorResolver, buildBaseSelector } from './SelectorResolver.js';
export { serializeSelectorQuery } from './SelectorSerializer.js';
export { RecordedSelectorResolver } from './RecordedSelectorResolver.js';
export {
  selectorQuerySchema,
  matchCriteriaSchema,
  filterCriteriaSchema,
  fallbackCriteriaSchema,
  positionFilterSchema,
  validateSelectorQuery,
  parseSelectorJson,
} from './wire-protocol.js';
export { DartCodeGenerator } from './DartCodeGenerator.js';
export type { DartCodeGenerationResult } from './DartCodeGenerator.js';
export { AssertionSuggester } from './AssertionSuggester.js';
export type { AssertionSuggestion } from './AssertionSuggester.js';
export type {
  AiResponseFormat,
  AiProviderName,
  AiCacheMode,
  JsonSchemaType,
  JsonSchema,
  AiImageInput,
  AiFileInput,
  AiRequest,
  AiGenerateRequest,
  AiVisionOptions,
  AiVisibleOptions,
  AiInspectRequest,
  AiClassifyRequest,
  AiResponse,
  AiAdapterResponse,
  AiInvocationContext,
  AiAdapter,
  AiRuntimeContext,
  AiCallContext,
  AiRuntimeConfig,
  AiCliAdapterOptions,
  AiArtifactMeta,
} from './ai/types.js';
export {
  AiInvocationError,
  AiDisabledError,
  AiTimeoutError,
  AiParseError,
  AiSchemaValidationError,
  AiAssertionError,
} from './ai/errors.js';
export { validateJsonSchema } from './ai/AiSchemaValidator.js';
export { AiArtifactStore } from './ai/AiArtifactStore.js';
export type { AiArtifactPathInput } from './ai/AiArtifactStore.js';
export { MockAiAdapter } from './ai/adapters/MockAiAdapter.js';
export type { MockAiAdapterHandler, MockAiAdapterItem } from './ai/adapters/MockAiAdapter.js';
export { AiRuntime } from './ai/AiRuntime.js';
export { CliJsonAdapter } from './ai/adapters/CliJsonAdapter.js';
export { ClaudeCliAdapter } from './ai/adapters/ClaudeCliAdapter.js';
export { CodexCliAdapter } from './ai/adapters/CodexCliAdapter.js';
export { resolveAiConfig } from './ai/config.js';
export { ai, configureAi } from './ai/capability.js';

export type {
  AgentPolicy,
  AgentVisibleFailure,
  CodeRef,
  TimelineArtifactRef,
  TimelineData,
  TimelineNode,
  TimelineNodeKind,
  TimelineNodeStartOptions,
  TimelineNodeStatus,
  TimelineRecorderOptions,
  TimelineRunMode,
  TimelineRunStatus,
} from './timeline/types.js';
export { TimelineRecorder } from './timeline/TimelineRecorder.js';
export { TimelineArtifactStore } from './timeline/TimelineArtifactStore.js';
export type { TimelineArtifactStoreOptions } from './timeline/TimelineArtifactStore.js';
export { parseTimelineData, summarizeTimeline } from './timeline/TimelineReader.js';
export type { TimelineSummary } from './timeline/TimelineReader.js';
export {
  DevAssistTraceStore,
  buildChangeSetSnapshot,
  redactDevAssistTrace,
  stableJsonStringify,
} from './devassist/DevAssistTrace.js';
export type {
  ChangeSetFile,
  ChangeSetFileStatus,
  ChangeSetInputFile,
  ChangeSetSnapshot,
  DevAssistCycleTrace,
  DevAssistInference,
  DevAssistTrace,
  DevAssistTraceStoreOptions,
  GeneratedTestCandidateMetadata,
  InferenceEvidence,
} from './devassist/DevAssistTrace.js';
export {
  TIMELINE_ARTIFACT_KIND_AI,
  TIMELINE_ARTIFACT_KIND_DIAGNOSTICS,
  TIMELINE_ARTIFACT_KIND_LOG,
  TIMELINE_ARTIFACT_KIND_SCREENSHOT,
  TIMELINE_ARTIFACT_KIND_SNAPSHOT,
  TIMELINE_ARTIFACT_KIND_TRACE,
  TIMELINE_ARTIFACTS_DIR,
  TIMELINE_DIAGNOSTICS_DIR,
  TIMELINE_FILE_NAME,
  TIMELINE_LOG_EVENTS_FILE,
  TIMELINE_LOGS_DIR,
  TIMELINE_SCREENSHOTS_DIR,
  TIMELINE_SNAPSHOTS_DIR,
  TIMELINE_TRACE_DIR,
  TIMELINE_TRACE_FILE,
} from './timeline/constants.js';
export { FlowRuntime, createAgentFailure, wrapAgentError } from './timeline/FlowRuntime.js';
export type { FlowFrameOptions, FlowManualOptions, FlowRuntimeOptions } from './timeline/FlowRuntime.js';
export { FliwrightAgentError } from './agent/FliwrightAgentError.js';
export { AgentRuntime } from './agent/AgentRuntime.js';
export type { AgentRuntimeOptions } from './agent/AgentRuntime.js';
export { PassiveAgent } from './agent/PassiveAgent.js';
export type { AgentDiagnosis, PassiveAgentContext, PassiveAgentOptions } from './agent/PassiveAgent.js';
export { AgentRepair } from './agent/AgentRepair.js';
export type { AgentRepairOptions, RepairProposal, RepairResult, SafeRepairAction } from './agent/AgentRepair.js';
export { AssertRuntime } from './assertions/AssertRuntime.js';
export type {
  AssertRuntimeOptions,
  AssertionMetadata,
  RuntimeAssertionOptions,
} from './assertions/types.js';
export { MockRuntime, matchesCall } from './mocks/MockRuntime.js';
export { resolveMockRuleSet } from './mocks/MockRuleSet.js';
export type { MockRuleSource, MockRuleSelection, MockRuleSet, MockRuleProvenance, MockRuleSetReport, ResolvedMockRuleSet } from './mocks/MockRuleSet.js';
export { FliwrightMockService, mock } from './mocks/MockService.js';
export {
  MockRuleController,
  mockRuleController,
  mockRuleRouteId,
} from './mocks/MockRuleController.js';
export type {
  FlutterMockRouteTarget,
  FlutterMockRouteSummary,
  MockRuleRouteResponse,
  ParsedMockRuleRouteId,
} from './mocks/MockRuleController.js';
export type { FliwrightMockServiceOptions } from './mocks/MockService.js';
export type {
  ApiResponse,
  ApiResponseAssertion,
  ApiResponseVerifier,
  ActivateMockRule,
  ActivateMockRulesOptions,
  MockBackend,
  MockTimelineMetadata,
  NormalizedMockCall,
  NormalizedRequestMatcher,
  TimelineMockResponse,
  WaitForMockCallOptions,
} from './mocks/types.js';

export { projectRunTrace } from './RunTraceProjection.js';
export * from './native/index.js';

export { buildTimelineTimeAxis, timelineNodeAtTime, timelineDurationMs, orderedTimelineNodes } from './timeline/TimelineTimeAxis.js';
export type { TimelineTimeAxis, TimelineTimeEntry, TimedTimelineNode } from './timeline/TimelineTimeAxis.js';
export { defineSupportSettings, loadSupportSettings, readSupportSettings, saveSupportSettings,
  SupportSettingsError, MissingSupportSettingError, missingSupportSettingMessage } from './SupportSettings.js';
export type { SupportSettingField, SupportSettingsDefinition, SupportSettingValue, SupportSettingsValues,
  SupportSettingsProjectOptions, SupportSettingsSnapshot } from './SupportSettings.js';
export { IOS_SIMULATOR_LOG_PATH, FLIWRIGHT_TEST_PROGRESS_FILE, type TestDiagnosticProgress } from './RunDiagnostics.js';

export type {
  TargetRole, TargetAdapter, TargetSession, ParityTargetContract, ParityStatus, ParityValue, ParityJson,
  ParityCallContext, ParityObservation, InputEvidence, ParityFixture, ParityRule, ParityField, ParityStep,
  ParityCase, ParityIssue, ParityFieldResult, ParityReport, ParityReadiness, ParityReadinessResult,
  ParityOpenContext, ParityOpenDiagnostics, ParityRequestDiagnostic,
} from './parity/contracts.js';
export { defineParityCase, compileParityCase, validateParityBindings, type CompiledParityCase } from './parity/compile.js';
export { runParity, createParityReport, type RunParityOptions } from './parity/run.js';
