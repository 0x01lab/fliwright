import 'dart:ui' as ui;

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
      return {
        'protocolVersion': 1,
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
      if (frame == null || params['frameId'] != frame.id || !isCurrent()) {
        return {'error': 'frame-unavailable'};
      }
      final image = await registry
          .invoke('ext.fliwright.screenshot', {'waitForFrame': 'false'});
      if (!isCurrent()) return {'error': 'frame-unavailable'};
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
                ? _routeName(element) ?? inheritedSurface ?? route
                : 'scaffold:$key')
            : inheritedSurface;
    final activeOwner =
        owner != null && _isContent(owner.widget, widget) ? null : owner;
    final suppressed =
        activeOwner != null && _isImplementation(activeOwner.widget, widget);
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
          final stableKey = anchor ?? scrollKey;
          final identity = stableKey != null
              ? [
                  ...(scrollKey != null && scope.lastOrNull == scrollKey
                      ? scope.sublist(0, scope.length - 1)
                      : scope),
                  stableKey
                ]
              : [...scope, if (ownerKey != null) 'nested', path];
          (info['targets'] as List<Map<String, dynamic>>).add({
            'surface':
                surface ?? _routeName(element) ?? route ?? 'current-view',
            'identity': identity,
            'identityKind': stableKey == null ? 'structure' : 'key',
            if (key != null || scrollKey != null) 'key': key ?? scrollKey,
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
    final siblings = <Type, int>{};
    element.debugVisitOnstageChildren((child) {
      final type = child.widget.runtimeType;
      final ordinal =
          siblings.update(type, (value) => value + 1, ifAbsent: () => 0);
      _walk(child, views,
          scope: nextScope,
          path: '${anchor == null ? path : "key"}/$type:$ordinal',
          route: route,
          inheritedSurface: surface,
          owner: actions.isNotEmpty ? element : activeOwner);
    });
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
