part of 'extensions/discovery.dart';

typedef _Action = ({
  String kind,
  String? reason,
  String evidence,
  Map<String, Object?>? details
});

List<_Action> _actions(Element element, {required bool semanticFallback}) {
  final widget = element.widget;
  final actions = <_Action>[];
  void add(String kind,
      {String? reason,
      String evidence = 'widget-binding',
      Map<String, Object?>? details}) {
    if (actions.any((action) => action.kind == kind)) return;
    actions.add(
        (kind: kind, reason: reason, evidence: evidence, details: details));
  }

  void tap(bool enabled) => add('tap', reason: enabled ? null : 'disabled');
  void toggle(bool enabled) =>
      add('toggle', reason: enabled ? null : 'disabled');
  void input(bool enabled, bool readOnly) => add('write',
      reason: !enabled
          ? 'disabled'
          : readOnly
              ? 'read-only'
              : null);
  if (widget is NavigationDestination) {
    final bar = element.findAncestorWidgetOfExactType<NavigationBar>();
    if (bar != null && bar.destinations.contains(widget)) {
      add('tap',
          reason: widget.enabled && bar.onDestinationSelected != null
              ? null
              : 'disabled',
          details: {
            'selected': identical(bar.destinations[bar.selectedIndex], widget)
          });
    }
  } else if (widget is ButtonStyleButton) {
    tap(widget.onPressed != null);
    if (widget.onLongPress != null) add('long-press');
  } else if (widget is IconButton) {
    tap(widget.onPressed != null);
  } else if (widget is FloatingActionButton) {
    tap(widget.onPressed != null);
  } else if (widget is Switch) {
    toggle(widget.onChanged != null);
  } else if (widget is Checkbox) {
    toggle(widget.onChanged != null);
  } else if (widget is Dismissible &&
      widget.direction != DismissDirection.none) {
    add('drag', details: {
      'axes': [
        widget.direction == DismissDirection.up ||
                widget.direction == DismissDirection.down ||
                widget.direction == DismissDirection.vertical
            ? 'vertical'
            : 'horizontal'
      ],
      'risk': 'dismiss',
    });
  } else if (widget is Slider) {
    add('adjust',
        reason: widget.onChanged == null || widget.min == widget.max
            ? 'disabled'
            : null,
        details: {
          'min': widget.min,
          'max': widget.max,
          'value': widget.value,
          if (widget.divisions != null) 'divisions': widget.divisions
        });
  } else if (widget is TextField) {
    input(widget.enabled != false, widget.readOnly);
  } else if (widget is EditableText) {
    input(true, widget.readOnly);
  } else if (widget is ListTile) {
    if (widget.onTap != null || !widget.enabled)
      tap(widget.enabled && widget.onTap != null);
    if (widget.onLongPress != null)
      add('long-press', reason: widget.enabled ? null : 'disabled');
  } else if (widget is InkResponse) {
    if (widget.onTap != null) add('tap');
    if (widget.onDoubleTap != null) add('double-tap');
    if (widget.onLongPress != null) add('long-press');
  } else if (widget is RawGestureDetector) {
    // Factories can install secondary-only callbacks. Never instantiate
    // recognizers or infer permission to dispatch from their type alone.
    if (widget.gestures.containsKey(TapGestureRecognizer)) {
      add('tap', reason: 'raw-gesture-only');
    }
    if (widget.gestures.containsKey(LongPressGestureRecognizer)) {
      add('long-press', reason: 'raw-gesture-only');
    }
  } else if (widget is GestureDetector) {
    if (widget.onTap != null ||
        widget.onTapDown != null ||
        widget.onTapUp != null) add('tap');
    if (widget.onDoubleTap != null) add('double-tap');
    if (widget.onLongPress != null ||
        widget.onLongPressStart != null ||
        widget.onLongPressEnd != null ||
        widget.onLongPressMoveUpdate != null ||
        widget.onLongPressUp != null) add('long-press');
    final horizontal = widget.onHorizontalDragStart != null ||
        widget.onHorizontalDragUpdate != null ||
        widget.onHorizontalDragEnd != null ||
        widget.onHorizontalDragDown != null;
    final vertical = widget.onVerticalDragStart != null ||
        widget.onVerticalDragUpdate != null ||
        widget.onVerticalDragEnd != null ||
        widget.onVerticalDragDown != null;
    final free = widget.onPanStart != null ||
        widget.onPanUpdate != null ||
        widget.onPanEnd != null ||
        widget.onPanDown != null;
    if (horizontal || vertical || free)
      add('drag', details: {
        'axes': [
          if (free || horizontal) 'horizontal',
          if (free || vertical) 'vertical'
        ]
      });
  } else if (widget is Scrollable &&
      element is StatefulElement &&
      element.state is ScrollableState) {
    final position = (element.state as ScrollableState).position;
    if (position.hasContentDimensions && position.hasPixels) {
      final scrollable = position.physics.shouldAcceptUserOffset(position);
      final directions = [
        if (scrollable && position.pixels > position.minScrollExtent)
          flipAxisDirection(widget.axisDirection).name,
        if (scrollable && position.pixels < position.maxScrollExtent)
          widget.axisDirection.name,
      ];
      add('scroll',
          reason: directions.isEmpty ? 'no-scroll-range' : null,
          details: {
            'axis': axisDirectionToAxis(widget.axisDirection).name,
            'offset': position.pixels,
            if (position.minScrollExtent.isFinite)
              'min': position.minScrollExtent,
            if (position.maxScrollExtent.isFinite)
              'max': position.maxScrollExtent,
            'directions': directions,
            'paging': _insidePageView(element),
          });
    }
  }
  if (semanticFallback && widget is Semantics) {
    final properties = widget.properties;
    if (properties.onTap != null) add('tap', evidence: 'semantics');
    if (properties.onLongPress != null)
      add('long-press', evidence: 'semantics');
    if (properties.onIncrease != null || properties.onDecrease != null)
      add('adjust', evidence: 'semantics');
    if (properties.onScrollUp != null ||
        properties.onScrollDown != null ||
        properties.onScrollLeft != null ||
        properties.onScrollRight != null) {
      add('scroll', evidence: 'semantics', details: {
        'directions': [
          if (properties.onScrollUp != null) 'up',
          if (properties.onScrollDown != null) 'down',
          if (properties.onScrollLeft != null) 'left',
          if (properties.onScrollRight != null) 'right',
        ]
      });
    }
  } else if (semanticFallback &&
      widget is CustomPaint &&
      DiscoveryExtension._stableKey(widget.key) != null) {
    final data = element.findRenderObject()?.debugSemantics?.getSemanticsData();
    if (data?.hasAction(SemanticsAction.tap) == true)
      add('tap', evidence: 'semantics');
    if (actions.isEmpty)
      add('unknown', reason: 'no-action-evidence', evidence: 'none');
  }
  return actions;
}

bool _insidePageView(Element element) {
  var paging = false;
  element.visitAncestorElements((ancestor) {
    if (ancestor.widget is! PageView && ancestor.widget is! Scrollable)
      return true;
    paging = ancestor.widget is PageView;
    return false;
  });
  return paging;
}

Map<String, dynamic> _actionJson(_Action action, Rect? visible, Offset? point) {
  final reason = action.reason ??
      (visible == null || visible.isEmpty
          ? 'outside-viewport'
          : point == null
              ? 'occluded-or-ambiguous'
              : null);
  return {
    'kind': action.kind,
    'evidence': action.evidence,
    'availability': action.kind == 'unknown' ||
            action.reason == 'raw-gesture-only' ||
            (action.evidence == 'semantics' && action.reason == null)
        ? 'unknown'
        : reason == null
            ? 'available'
            : 'blocked',
    if (reason != null || action.evidence == 'semantics')
      'reason': reason ?? 'semantic-action-only',
    if (action.details != null) 'details': action.details,
  };
}
