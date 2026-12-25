import 'dart:io';

import 'package:flutter/foundation.dart';

import 'extension_registry.dart';
import 'bridge_module.dart';
import 'extensions/app_instance.dart';
import 'extensions/capture_frame.dart';
import 'extensions/context.dart';
import 'extensions/dio_mock_extension.dart';
import 'extensions/discovery.dart';
import 'extensions/form_extract.dart';
import 'extensions/gesture.dart';
import 'extensions/hive_mock_rule_storage.dart';
import 'extensions/http_overrides.dart';
import 'extensions/inspect.dart';
import 'extensions/mock_rule_store.dart';
import 'extensions/mock_server.dart';
import 'extensions/query.dart';
import 'extensions/recording.dart';
import 'extensions/recording_binding.dart';
import 'extensions/riverpod.dart';
import 'extensions/router_navigate.dart';
import 'extensions/screenshot.dart';
import 'extensions/snap.dart';
import 'extensions/scroll_extension.dart';
import 'extensions/settle_extension.dart';
import 'extensions/source_map.dart';
import 'extensions/snapshot.dart';
import 'extensions/storage_reset.dart';
import 'extensions/test_bootstrap.dart';
import 'extensions/type_extension.dart';
import 'ref_registry.dart';

export 'extension_registry.dart';

class FliwrightBridge {
  static final ExtensionRegistry _registry = ExtensionRegistry();
  static ExtensionRegistry get registry => _registry;
  static bool _initialized = false;
  static final Map<String, FliwrightBridgeModule> _modules =
      <String, FliwrightBridgeModule>{};

  /// Router instance injected by the app (e.g. GoRouter).
  /// Accessed by [RouterNavigateExtension] to perform navigation.
  /// Uses `dynamic` to avoid a hard dependency on go_router.
  static dynamic _router;
  static dynamic get router => _router;

  static Future<void> reset() async {
    _registry.reset();
    _initialized = false;
    _router = null;
    await RecordingExtension.reset();
    await MockServerExtension.reset();
    RiverpodExtension.reset();
    DioMockExtension.reset();
    for (final module in _modules.values) {
      await module.reset();
    }
    _modules.clear();
    FliwrightAppInstance.reset();
    StorageResetExtension.reset();
    FliwrightTestBootstrap.reset();
    RefRegistry.disposeAll();
    FliwrightHttpOverrides.uninstall();
  }

  /// Initialize the Fliwright bridge and register all VM Service extensions.
  ///
  /// [router] is an optional router instance (e.g. `GoRouter`) that enables
  /// programmatic navigation via `ext.fliwright.navigate`. The bridge calls
  /// `router.push(path)` for normal navigation and `router.go(path)` for route
  /// stack resets via `dynamic` dispatch — no hard dependency on go_router is
  /// required.
  static Future<void> init({
    dynamic router,
    MockRuleStorage? mockStorage,
  }) async {
    if (_rejectReleaseMode()) return;
    _router = router;
    if (_initialized) return;
    _initialized = true;

    _registerPingAndHandshake();

    GestureExtension.register(_registry);
    InspectExtension.register(_registry);
    DiscoveryExtension.register(_registry);
    TypeExtension.register(_registry);
    ScrollExtension.register(_registry);
    SettleExtension.register(_registry);
    SnapshotExtension.register(_registry);
    ScreenshotExtension.register(_registry);
    SnapExtension.register(_registry);
    ContextExtension.register(_registry);
    CaptureFrameExtension.register(_registry);
    QueryExtension.register(_registry);
    SourceMapExtension.register(_registry);
    RecordingExtension.register(_registry);
    FormExtractExtension.register(_registry);
    FliwrightAppInstance.register(_registry);

    RiverpodExtension.register(_registry);
    RouterNavigateExtension.register(_registry);
    StorageResetExtension.register(_registry);
    FliwrightTestBootstrap.register(_registry);
    _registerModules();

    final mockRuleStore = MockRuleStore(
      storage: await _resolveMockStorage(mockStorage),
    );
    await mockRuleStore.loadFromStorage();
    MockServerExtension.register(_registry, store: mockRuleStore);
    await MockServerExtension.startServer();
    final port = MockServerExtension.serverPort;
    if (port != null) {
      FliwrightHttpOverrides.install(port: port);
    }
  }

  /// Initialize the bridge for apps that use Dio with HTTPS APIs.
  ///
  /// Registers all extensions **except** the `HttpOverrides`-based mock server,
  /// which cannot intercept `https://` traffic. Instead, [DioMockExtension] is
  /// registered to expose mock route management via VM Service extensions.
  ///
  /// The host app must:
  /// 1. Create a [FliwrightDioMockInterceptor] and insert it into every Dio
  ///    instance's interceptor chain that the test should observe.
  /// 2. Call [DioMockExtension.setInterceptor] with that instance.
  ///
  /// No HTTP server is started and no `HttpOverrides` are installed.
  static Future<void> initForDioMock({
    dynamic router,
    MockRuleStorage? mockStorage,
  }) async {
    if (_rejectReleaseMode()) return;
    _router = router;
    if (_initialized) return;
    _initialized = true;

    _registerPingAndHandshake();

    GestureExtension.register(_registry);
    InspectExtension.register(_registry);
    DiscoveryExtension.register(_registry);
    TypeExtension.register(_registry);
    ScrollExtension.register(_registry);
    SettleExtension.register(_registry);
    SnapshotExtension.register(_registry);
    ScreenshotExtension.register(_registry);
    SnapExtension.register(_registry);
    ContextExtension.register(_registry);
    CaptureFrameExtension.register(_registry);
    QueryExtension.register(_registry);
    SourceMapExtension.register(_registry);
    RecordingExtension.register(_registry);
    FormExtractExtension.register(_registry);
    FliwrightAppInstance.register(_registry);

    RiverpodExtension.register(_registry);
    RouterNavigateExtension.register(_registry);
    StorageResetExtension.register(_registry);
    FliwrightTestBootstrap.register(_registry);
    _registerModules();

    final mockRuleStore = MockRuleStore(
      storage: await _resolveMockStorage(mockStorage),
    );
    await mockRuleStore.loadFromStorage();
    // Dio mock — no HttpServer, no HttpOverrides.
    DioMockExtension.register(_registry, store: mockRuleStore);
  }

  /// Registers an optional, application-owned bridge module.
  ///
  /// Configure modules before initialization so startup order and handshake
  /// discovery remain deterministic. A module registered later is installed
  /// immediately when the bridge is already initialized.
  static void registerModule(FliwrightBridgeModule module) {
    if (_modules.containsKey(module.id)) {
      throw StateError('Bridge module "${module.id}" is already registered.');
    }
    _modules[module.id] = module;
    if (_initialized && module.isAvailable) {
      module.register(_registry);
    }
  }

  static void _registerModules() {
    for (final module in _modules.values) {
      if (module.isAvailable) {
        module.register(_registry);
      }
    }
  }

  static void _registerPingAndHandshake() {
    _registry.register('ext.fliwright.ping', (params) async {
      return {'status': 'ok', 'timestamp': DateTime.now().toIso8601String()};
    });

    _registry.register('ext.fliwright.handshake', (params) async {
      final clientVersion = int.tryParse(params['protocolVersion'] ?? '0') ?? 0;
      return {
        'status': 'ok',
        'protocolVersion': 2,
        'clientVersion': clientVersion,
        'compatible': clientVersion <= 2,
        'initialized': _initialized,
        'debugMode': kDebugMode,
        'profileMode': kProfileMode,
        'releaseMode': kReleaseMode,
        'dartSdkVersion': dartSdkVersion,
        'bridgeCapabilities': {
          'recordingPointerEvents': true,
          'recordingTextInput': true,
          'recordingProtocolVersion': 2,
          'recordingBeforeDispatchTarget':
              FliwrightRecordingBinding.isInstalled,
          'recordingFocusedInputController': true,
          'screenshotWaitForFrame': true,
          'rootRenderViewScreenshot': true,
          'fullPageScreenshot': true,
          'recordingScreenshotSampler': true,
          'timelineContext': true,
          'captureFrame': true,
          'query': true,
          'sourceMap': true,
          'assertionDiagnostics': true,
          'normalizedActionErrors': true,
          'normalizedMockCalls': true,
          'normalizedProviderState': true,
          'appInstance': true,
          'appCapabilities': true,
          'storageReset': true,
          'keyboardState': true,
          'keyboardDismiss': true,
          'testBootstrap': true,
          'modules': _modules.values
              .where((module) => module.isAvailable)
              .map((module) => module.describe())
              .toList(),
        },
      };
    });
  }

  static bool _rejectReleaseMode() {
    if (!kReleaseMode) return false;
    debugPrint(
      '[fliwright] FliwrightBridge is disabled in release mode. '
      'Guard setup with kReleaseMode so release builds can tree-shake it.',
    );
    return true;
  }

  static Future<MockRuleStorage?> _resolveMockStorage(
    MockRuleStorage? storage,
  ) async {
    if (storage != null) return storage;
    // flutter_test has no path-provider application directory. Avoid starting
    // Hive's plugin-backed initialization there; callers can still inject a
    // deterministic MockRuleStorage explicitly when persistence is under test.
    if (Platform.environment.containsKey('FLUTTER_TEST')) return null;
    try {
      return await HiveMockRuleStorage.open();
    } catch (error) {
      debugPrint(
        '[fliwright] Mock rule persistence unavailable; '
        'cached mock routes will not be restored: $error',
      );
      return null;
    }
  }

  /// The Dart SDK version string reported by [Platform.version].
  /// Serves as a proxy for the Flutter SDK version in handshake responses.
  static String get dartSdkVersion {
    try {
      return Platform.version;
    } catch (_) {
      return 'unknown';
    }
  }
}
