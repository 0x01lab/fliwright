---
package: "fliwright_bridge"
path: "packages/fliwright-bridge"
source_fingerprint: "bee3f3fe59e183667bf721d96a918d448167b5d94ced0490f242036d7b5eeca8"
generated: true
---

# Bridge Capabilities

## Responsibility

Run inside Flutter applications and expose ext.fliwright.* VM-service methods for inspection, control, capture, recording, and mocks.

## Boundary

### May Depend On

- None

### Must Not Own

- `TypeScript orchestration`
- `CLI or MCP transport`
- `editor UX`

## Owned Capabilities

- `Flutter app instrumentation`
- `VM service extensions`

## VM Service Methods

- `ext.fliwright.action`
- `ext.fliwright.app.capabilities`
- `ext.fliwright.app.info`
- `ext.fliwright.app.invoke`
- `ext.fliwright.app.snapshot`
- `ext.fliwright.captureFrame`
- `ext.fliwright.click`
- `ext.fliwright.context`
- `ext.fliwright.currentRoute`
- `ext.fliwright.discover`
- `ext.fliwright.discoveryScreenshot`
- `ext.fliwright.dragFrom`
- `ext.fliwright.extractForm`
- `ext.fliwright.gesture`
- `ext.fliwright.goBack`
- `ext.fliwright.hitTest`
- `ext.fliwright.hover`
- `ext.fliwright.inspect`
- `ext.fliwright.mock.addRoute`
- `ext.fliwright.mock.clearCalls`
- `ext.fliwright.mock.clearForeignRoutes`
- `ext.fliwright.mock.clearRoutes`
- `ext.fliwright.mock.debugState`
- `ext.fliwright.mock.getCalls`
- `ext.fliwright.mock.listRoutes`
- `ext.fliwright.mock.removeRoute`
- `ext.fliwright.mock.setPassthrough`
- `ext.fliwright.mock.testRequest`
- `ext.fliwright.navigate`
- `ext.fliwright.query`
- `ext.fliwright.resetRouteStack`
- `ext.fliwright.resolve`
- `ext.fliwright.riverpod.list`
- `ext.fliwright.riverpod.override`
- `ext.fliwright.riverpod.read`
- `ext.fliwright.riverpod.status`
- `ext.fliwright.riverpod.unwatch`
- `ext.fliwright.riverpod.watch`
- `ext.fliwright.screenshot`
- `ext.fliwright.scrollIntoView`
- `ext.fliwright.settle`
- `ext.fliwright.snap`
- `ext.fliwright.snapshot`
- `ext.fliwright.sourceMap`
- `ext.fliwright.startRecording`
- `ext.fliwright.stopRecording`
- `ext.fliwright.storage.reset`
- `ext.fliwright.testBootstrap.release`
- `ext.fliwright.testBootstrap.status`
- `ext.fliwright.type`
- `ext.fliwright.websocket.clearCalls`
- `ext.fliwright.websocket.clearRules`
- `ext.fliwright.websocket.getCalls`
- `ext.fliwright.websocket.getRules`
- `ext.fliwright.websocket.push`
- `ext.fliwright.websocket.setRules`

## Bridge Extension Modules

- `app_instance`
- `capture_frame`
- `context`
- `diagnostics`
- `dio_mock_extension`
- `dio_mock_interceptor`
- `discovery`
- `form_extract`
- `gesture`
- `hive_mock_rule_storage`
- `http_overrides`
- `inspect`
- `mock_extension_helpers`
- `mock_rule_store`
- `mock_server`
- `query`
- `recording`
- `recording_binding`
- `recording_input`
- `recording_target`
- `riverpod`
- `router_navigate`
- `screenshot`
- `scroll_extension`
- `settle_extension`
- `snap`
- `snapshot`
- `source_map`
- `storage_reset`
- `test_bootstrap`
- `type_extension`
- `websocket_mock`

## Dart Library Entrypoints

- `packages/fliwright-bridge/lib/fliwright_bridge.dart`

## Public Dart Classes

- `ActionabilityException`
- `CaptureFrameExtension`
- `ClickIndicator`
- `ContextExtension`
- `DebugValueEncoder`
- `DioMockExtension`
- `DiscoveryExtension`
- `ExtensionRegistry`
- `ExtractedSemantics`
- `FliwrightAppCapability`
- `FliwrightAppInstance`
- `FliwrightAuthCapability`
- `FliwrightBiometricTestCapability`
- `FliwrightBridge`
- `FliwrightCameraTestCapability`
- `FliwrightDioMockInterceptor`
- `FliwrightFormControl`
- `FliwrightFormOption`
- `FliwrightHttpOverrides`
- `FliwrightRecordingBinding`
- `FliwrightTestBootstrap`
- `FocusedTextInputSubscription`
- `FormExtractExtension`
- `GestureExtension`
- `HiveMockRuleStorage`
- `InspectExtension`
- `MockCallRecord`
- `MockRoute`
- `MockRuleStore`
- `MockServerExtension`
- `ObservedRiverpodProvider`
- `ParsedSelector`
- `ParsedSelectorAst`
- `QueryExtension`
- `QueryRef`
- `RecordingExtension`
- `RecordingTargetCapture`
- `RefEntry`
- `RefRegistry`
- `RiverpodExtension`
- `RouterNavigateExtension`
- `ScreenshotExtension`
- `ScrollExtension`
- `SelectorBudgetExceeded`
- `SelectorEvaluationBudget`
- `SelectorTreeEvaluator`
- `SemanticsCompat`
- `SettleExtension`
- `SnapExtension`
- `SnapshotExtension`
- `SoftKeyboard`
- `SoftKeyboardState`
- `SourceMapExtension`
- `StorageResetExtension`
- `TypeExtension`
- `WebSocketMockBridgeModule`
- `WebSocketMockCall`
- `WebSocketMockPush`
- `WebSocketMockPushResult`
- `WebSocketMockRule`

## Source Anchors

- `packages/fliwright-bridge/lib/fliwright_bridge.dart`
- `packages/fliwright-bridge/lib/src/actionability_gate.dart`
- `packages/fliwright-bridge/lib/src/bridge.dart`
- `packages/fliwright-bridge/lib/src/bridge_module.dart`
- `packages/fliwright-bridge/lib/src/click_indicator.dart`
- `packages/fliwright-bridge/lib/src/debug_value_encoder.dart`
- `packages/fliwright-bridge/lib/src/discovery_actions.dart`
- `packages/fliwright-bridge/lib/src/discovery_hit_test.dart`
- `packages/fliwright-bridge/lib/src/discovery_ownership.dart`
- `packages/fliwright-bridge/lib/src/extension_registry.dart`
- `packages/fliwright-bridge/lib/src/extensions/app_instance.dart`
- `packages/fliwright-bridge/lib/src/extensions/capture_frame.dart`
- `packages/fliwright-bridge/lib/src/extensions/context.dart`
- `packages/fliwright-bridge/lib/src/extensions/diagnostics.dart`
- `packages/fliwright-bridge/lib/src/extensions/dio_mock_extension.dart`
- `packages/fliwright-bridge/lib/src/extensions/dio_mock_interceptor.dart`
- `packages/fliwright-bridge/lib/src/extensions/discovery.dart`
- `packages/fliwright-bridge/lib/src/extensions/form_extract.dart`
- `packages/fliwright-bridge/lib/src/extensions/gesture.dart`
- `packages/fliwright-bridge/lib/src/extensions/hive_mock_rule_storage.dart`
- `packages/fliwright-bridge/lib/src/extensions/http_overrides.dart`
- `packages/fliwright-bridge/lib/src/extensions/inspect.dart`
- `packages/fliwright-bridge/lib/src/extensions/mock_extension_helpers.dart`
- `packages/fliwright-bridge/lib/src/extensions/mock_rule_store.dart`
- `packages/fliwright-bridge/lib/src/extensions/mock_server.dart`
- `packages/fliwright-bridge/lib/src/extensions/query.dart`
- `packages/fliwright-bridge/lib/src/extensions/recording.dart`
- `packages/fliwright-bridge/lib/src/extensions/recording_binding.dart`
- `packages/fliwright-bridge/lib/src/extensions/recording_input.dart`
- `packages/fliwright-bridge/lib/src/extensions/recording_target.dart`
- `packages/fliwright-bridge/lib/src/extensions/riverpod.dart`
- `packages/fliwright-bridge/lib/src/extensions/router_navigate.dart`
- `packages/fliwright-bridge/lib/src/extensions/screenshot.dart`
- `packages/fliwright-bridge/lib/src/extensions/scroll_extension.dart`
- `packages/fliwright-bridge/lib/src/extensions/settle_extension.dart`
- `packages/fliwright-bridge/lib/src/extensions/snap.dart`
- `packages/fliwright-bridge/lib/src/extensions/snapshot.dart`
- `packages/fliwright-bridge/lib/src/extensions/source_map.dart`
- `packages/fliwright-bridge/lib/src/extensions/storage_reset.dart`
- `packages/fliwright-bridge/lib/src/extensions/test_bootstrap.dart`
- `packages/fliwright-bridge/lib/src/extensions/type_extension.dart`
- `packages/fliwright-bridge/lib/src/extensions/websocket_mock.dart`
- `packages/fliwright-bridge/lib/src/form_control.dart`
- `packages/fliwright-bridge/lib/src/ref_registry.dart`
- `packages/fliwright-bridge/lib/src/selector_tree_evaluator.dart`
- `packages/fliwright-bridge/lib/src/semantics_compat.dart`
- `packages/fliwright-bridge/lib/src/soft_keyboard.dart`
- `packages/fliwright-bridge/lib/src/testing/biometric_test.dart`
- `packages/fliwright-bridge/lib/src/testing/camera_test.dart`
