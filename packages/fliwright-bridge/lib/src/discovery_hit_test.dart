import 'package:flutter/rendering.dart';

const discoveryHitSampleLimit = 17;

const _fractions = [
  (.5, .5),
  (.18, .5),
  (.82, .5),
  (.5, .18),
  (.5, .82),
  (.18, .18),
  (.82, .18),
  (.18, .82),
  (.82, .82),
  (.06, .5),
  (.94, .5),
  (.5, .06),
  (.5, .94),
  (.06, .06),
  (.94, .06),
  (.06, .94),
  (.94, .94),
];

Offset? discoveryHitPoint(RenderBox render, RenderView view, Rect? visible,
    {int limit = discoveryHitSampleLimit}) {
  if (visible == null || visible.isEmpty) return null;
  for (final (x, y) in _fractions.take(limit)) {
    final point = Offset(
        visible.left + visible.width * x, visible.top + visible.height * y);
    final outcome = HitTestResult();
    view.hitTest(outcome, position: point);
    for (final entry in outcome.path) {
      final target = entry.target;
      if (target is! RenderObject) continue;
      for (RenderObject? current = target;
          current != null;
          current = current.parent) {
        if (identical(current, render)) return point;
      }
    }
  }
  return null;
}
