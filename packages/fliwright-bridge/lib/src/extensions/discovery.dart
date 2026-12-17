import 'dart:ui' as ui;

import 'package:flutter/gestures.dart'
    show TapGestureRecognizer, LongPressGestureRecognizer;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';

import '../discovery_hit_test.dart';
import '../extension_registry.dart';

part '../discovery_actions.dart';
part '../discovery_ownership.dart';

class DiscoveryExtension {
  static void register(ExtensionRegistry registry) {
    var sequence = 0;
    ({String id, Duration stamp, String viewId})? captured;
    Future<Map<String, dynamic>>? pinnedImage;
    registry.register('ext.fliwright.discover', (params) async {
      if (params['protocolVersion'] != '1') {
        return {'error': 'protocol-mismatch', 'protocolVersion': 1};
      }
      if (params['mode'] != 'blackbox') {
        return {'error': 'permission-denied', 'protocolVersion': 1};
      }
      final root = WidgetsBinding.instance.rootElement;
      if (root == null) {
        return {'error': 'view-unavailable', 'protocolVersion': 1};
      }
      final views = <int, Map<String, dynamic>>{};
      for (final renderView in RendererBinding.instance.renderViews) {
        final view = renderView.flutterView;
        final dispatcher = view.platformDispatcher;
        views[view.viewId] = {
          'viewId': '${view.viewId}',
          'viewport': _rect(Offset.zero & renderView.size),
          'environment': {
            'pixelRatio': view.devicePixelRatio,
            'textScale': dispatcher.textScaleFactor,
            'locale': dispatcher.locale.toLanguageTag(),
            'brightness': dispatcher.platformBrightness.name,
            'keyboardInset': view.viewInsets.bottom,
          },
          'targets': <Map<String, dynamic>>[],
        };
      }
      if (views.isEmpty) {
        return {'error': 'view-unavailable', 'protocolVersion': 1};
      }
      String? route;
      if (views.length == 1 &&
          registry.isRegistered('ext.fliwright.currentRoute')) {
        final current = await registry.invoke('ext.fliwright.currentRoute', {});
        if (current['name'] case final String name when name.isNotEmpty)
          route = name;
      }
      _walk(root, views, scope: const [], path: 'root', route: route);
      final frameId =
          'discovery-${DateTime.now().microsecondsSinceEpoch}-${++sequence}';
      captured = views.length == 1
          ? (
              id: frameId,
              stamp: WidgetsBinding.instance.currentSystemFrameTimeStamp,
              viewId: '${views.keys.single}'
            )
          : null;
      // Build the scene during discovery. An animation may advance while the
      // raster thread encodes this frame or before the host requests the PNG.
      pinnedImage = captured != null && params['captureScreenshot'] == 'true'
          ? registry.invoke('ext.fliwright.screenshot', {
              'waitForFrame': 'false'
            }).catchError((Object _) => <String, dynamic>{'success': false})
          : null;
      const buildId = String.fromEnvironment('FLIWRIGHT_BUILD_ID');
      return {
        'protocolVersion': 1,
        if (buildId.isNotEmpty) 'buildId': buildId,
        'frameId': frameId,
        'views': views.values.toList(),
      };
    });
    registry.register('ext.fliwright.discoveryScreenshot', (params) async {
      final frame = captured;
      bool isCurrent() =>
          frame != null &&
          captured == frame &&
          WidgetsBinding.instance.currentSystemFrameTimeStamp == frame.stamp &&
          RendererBinding.instance.renderViews.length == 1 &&
          '${RendererBinding.instance.renderViews.single.flutterView.viewId}' ==
              frame.viewId;
      final pending = pinnedImage;
      if (frame == null ||
          params['frameId'] != frame.id ||
          (pending == null && !isCurrent())) {
        return {'error': 'frame-unavailable'};
      }
      final image = await (pending ??
          registry
              .invoke('ext.fliwright.screenshot', {'waitForFrame': 'false'}));
      if (captured != frame || (pending == null && !isCurrent())) {
        return {'error': 'frame-unavailable'};
      }
      if (image['success'] != true) return {'error': 'capture-unavailable'};
      return {
        'frameId': frame.id,
        'viewId': frame.viewId,
        'png': image['screenshot']
      };
    });
  }

  static void _walk(
    Element element,
    Map<int, Map<String, dynamic>> views, {
    required List<String> scope,
    required String path,
    required String? route,
    String? inheritedSurface,
    Widget? parent,
    Element? owner,
  }) {
    if (element.widget is Offstage && (element.widget as Offstage).offstage)
      return;
    final widget = element.widget;
    final key = _stableKey(widget.key);
    final semanticId =
        widget is Semantics ? widget.properties.identifier : null;
    final anchor = key ??
        (semanticId == null || semanticId.isEmpty
            ? null
            : 'semantics:$semanticId');
    final nextScope = anchor == null ? scope : [...scope, anchor];
    final surface = widget is Navigator
        ? null
        : widget is Scaffold
            ? (key == null
                ? _routeName(element) ??
                    inheritedSurface ??
                    route ??
                    _pageSurface(parent)
                : 'scaffold:$key')
            : inheritedSurface;
    final activeOwner =
        owner != null && _isContent(owner.widget, widget) ? null : owner;
    // GestureDetector itself builds a RawGestureDetector, even when the
    // former is already suppressed as part of a Material control.
    final suppressed = (widget is RawGestureDetector &&
            parent is GestureDetector) ||
        (activeOwner != null && _isImplementation(activeOwner.widget, widget));
    final actions = suppressed
        ? const <_Action>[]
        : _actions(element,
            semanticFallback: activeOwner == null || anchor != null);
    if (actions.isNotEmpty) {
      final render = element.findRenderObject();
      if (render is RenderBox && render.attached && render.hasSize) {
        final renderView = _rootView(render);
        final view = renderView?.flutterView;
        final info = view == null ? null : views[view.viewId];
        if (view != null && info != null && renderView != null) {
          final (bounds, visible) = _geometry(render, renderView, view);
          final point = discoveryHitPoint(render, renderView, visible);
          final ownerKey = activeOwner?.widget.key;
          final scrollKey =
              widget is Scrollable ? _nearestScrollViewKey(element) : null;
          // A keyed stateless menu item often builds its single InkWell
          // directly. Never inherit an arbitrary container or list key.
          final wrapperKey = parent is StatelessWidget &&
                  (activeOwner == null || activeOwner.widget is Scrollable) &&
                  (widget is InkResponse || widget is GestureDetector)
              ? _stableKey(parent.key)
              : null;
          final inheritedKey = scrollKey ?? wrapperKey;
          final stableKey = anchor ?? inheritedKey;
          final popup = ModalRoute.of(element) is PopupRoute;
          final identity = stableKey != null
              ? [
                  ...(anchor == null &&
                          inheritedKey != null &&
                          scope.lastOrNull == inheritedKey
                      ? scope.sublist(0, scope.length - 1)
                      : scope),
                  stableKey
                ]
              : [...scope, if (ownerKey != null) 'nested', path];
          (info['targets'] as List<Map<String, dynamic>>).add({
            if (popup) 'popup': true,
            'surface':
                surface ?? _routeName(element) ?? route ?? 'current-view',
            'identity': identity,
            'identityKind': stableKey == null ? 'structure' : 'key',
            if (key != null || inheritedKey != null) 'key': key ?? inheritedKey,
            'widgetType': widget.runtimeType.toString(),
            if (activeOwner?.widget is Scrollable ||
                _hasScrollAncestor(element))
              'inScrollView': true,
            if (bounds != null) 'bounds': _rect(bounds),
            if (visible != null && !visible.isEmpty)
              'visibleRegion': _rect(visible),
            if (point != null) 'hitPoint': {'x': point.dx, 'y': point.dy},
            'actions': actions
                .map((action) => _actionJson(action, visible, point))
                .toList(),
          });
        }
      }
    }
    final shellTargets =
        widget is Scaffold && surface == null && views.length == 1
            ? views.values.single['targets'] as List<Map<String, dynamic>>
            : null;
    final start = shellTargets?.length;
    final siblings = <Type, int>{};
    element.debugVisitOnstageChildren((child) {
      final type = child.widget.runtimeType;
      final ordinal =
          siblings.update(type, (value) => value + 1, ifAbsent: () => 0);
      _walk(child, views,
          scope: nextScope,
          path: '${anchor == null ? path : "key"}/$type:$ordinal',
          // A sheet may host its own anonymous Navigator. Retain the outer
          // route as a fallback while letting named children take precedence.
          route: widget is Navigator ? _routeName(element) ?? route : route,
          inheritedSurface: surface,
          parent: widget,
          owner: actions.isNotEmpty ? element : activeOwner);
    });
    // An unnamed shell can own the bar outside its nested Navigator. Scope
    // the inference to that scaffold, and keep ambiguous bars unassigned.
    if (shellTargets != null && start != null) {
      final targets =
          shellTargets.skip(start).where((target) => target['popup'] != true);
      final surfaces = {
        for (final target in targets)
          if (target['hitPoint'] != null && target['surface'] != 'current-view')
            target['surface']
      };
      if (surfaces.length != 1) return;
      for (final target in targets) {
        if (target['surface'] == 'current-view' &&
            target['widgetType'] == 'NavigationDestination') {
          target['surface'] = surfaces.single;
        }
      }
    }
  }

  static String? _pageSurface(Widget? parent) {
    if (parent == null) return null;
    final type = parent.runtimeType.toString();
    return type.endsWith('Page') || type.endsWith('Screen')
        ? 'widget:$type'
        : null;
  }

  static String? _routeName(Element element) {
    final name = ModalRoute.settingsOf(element)?.name;
    return name == null || name.isEmpty ? null : name;
  }

  static String? _stableKey(Key? key) => switch (key) {
        ValueKey<String>(:final value) when value.isNotEmpty =>
          value.startsWith('int:') ||
                  value.startsWith('semantics:') ||
                  value.startsWith('string:')
              ? 'string:$value'
              : value,
        ValueKey<int>(:final value) => 'int:$value',
        _ => null,
      };

  static String? _nearestScrollViewKey(Element element) {
    String? key;
    element.visitAncestorElements((ancestor) {
      if (ancestor.widget is! ScrollView) return true;
      key = _stableKey(ancestor.widget.key);
      return false;
    });
    return key;
  }

  static bool _hasScrollAncestor(Element element) {
    var found = false;
    element.visitAncestorElements((ancestor) {
      found = ancestor.widget is Scrollable;
      return !found;
    });
    return found;
  }

  static RenderView? _rootView(RenderObject render) {
    RenderObject? current = render;
    while (current != null && current is! RenderView) {
      current = current.parent;
    }
    return current as RenderView?;
  }

  static (Rect?, Rect?) _geometry(
      RenderBox render, RenderView root, ui.FlutterView view) {
    final logicalRoot = root.child;
    if (logicalRoot == null) return (null, null);
    final bounds = MatrixUtils.transformRect(
        render.getTransformTo(logicalRoot), Offset.zero & render.size);
    if (!bounds.isFinite) return (null, null);
    final size = root.size;
    var visible = bounds.intersect(Offset.zero &
        Size(size.width,
            size.height - view.viewInsets.bottom / view.devicePixelRatio));
    RenderObject child = render;
    for (var parent = child.parent;
        parent != null && parent != root;
        parent = child.parent) {
      final clip = parent.describeApproximatePaintClip(child);
      if (clip != null)
        visible = visible.intersect(MatrixUtils.transformRect(
            parent.getTransformTo(logicalRoot), clip));
      child = parent;
    }
    return (bounds, visible.isFinite ? visible : null);
  }

  static Map<String, double> _rect(Rect rect) => {
        'x': rect.left,
        'y': rect.top,
        'width': rect.width,
        'height': rect.height
      };
}
