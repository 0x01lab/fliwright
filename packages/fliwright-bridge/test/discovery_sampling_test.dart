import 'package:fliwright_bridge/src/discovery_hit_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('compares sampling budgets on real occluded Flutter targets',
      (tester) async {
    const targetSize = Size(100, 100);
    const obstacles = <List<Rect>>[
      [],
      [Rect.fromLTWH(40, 40, 20, 20)],
      [Rect.fromLTWH(10, 0, 90, 100)],
      [Rect.fromLTWH(10, 0, 90, 100), Rect.fromLTWH(0, 10, 10, 90)],
      [Rect.fromLTWH(0, 0, 100, 100)],
    ];
    await tester.pumpWidget(Directionality(
      textDirection: TextDirection.ltr,
      child: Align(
          alignment: Alignment.topLeft,
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              for (final (index, blockers) in obstacles.indexed)
                SizedBox.fromSize(
                    size: targetSize,
                    child: Stack(fit: StackFit.expand, children: [
                      Listener(
                          key: ValueKey(index),
                          behavior: HitTestBehavior.opaque,
                          child: const SizedBox.expand()),
                      for (final blocker in blockers)
                        Positioned.fromRect(
                            rect: blocker,
                            child: const AbsorbPointer(
                                child: ColoredBox(color: Colors.black))),
                    ])),
            ],
          )),
    ));
    final view = RendererBinding.instance.renderViews.single;
    final boxes = [
      for (final index in Iterable<int>.generate(obstacles.length))
        tester.renderObject<RenderBox>(find.byKey(ValueKey(index)))
    ];
    final regions = [
      for (final box in boxes)
        MatrixUtils.transformRect(
            box.getTransformTo(view.child), Offset.zero & box.size)
    ];
    const expected = [true, true, true, true, false];
    final benchmark = <String, Map<String, Object>>{};
    for (final budget in [1, 5, 9, discoveryHitSampleLimit]) {
      List<Offset?> sample() => [
            for (final (index, box) in boxes.indexed)
              discoveryHitPoint(box, view, regions[index], limit: budget)
          ];
      final points = sample();
      final found = points.map((point) => point != null).toList();
      final falsePositives = [
        for (final (index, hit) in found.indexed)
          if (hit && !expected[index]) index
      ];
      final falseNegatives = [
        for (final (index, hit) in found.indexed)
          if (!hit && expected[index]) index
      ];
      expect(falsePositives, isEmpty);
      expect(falseNegatives,
          switch (budget) { 1 => [1, 2, 3], 5 || 9 => [2, 3], _ => <int>[] });
      for (final (index, point) in points.indexed) {
        if (point == null) continue;
        final local = point - regions[index].topLeft;
        expect(obstacles[index].any((obstacle) => obstacle.contains(local)),
            isFalse);
      }
      for (var iteration = 0; iteration < 50; iteration++) {
        sample();
      }
      final measurements = <int>[];
      for (var batch = 0; batch < 7; batch++) {
        final clock = Stopwatch()..start();
        for (var iteration = 0; iteration < 200; iteration++) {
          sample();
        }
        measurements.add(clock.elapsedMicroseconds);
      }
      measurements.sort();
      benchmark['$budget'] = {
        'medianMicrosPerTarget':
            measurements[measurements.length ~/ 2] / (200 * boxes.length),
        'falsePositive': falsePositives.length,
        'falseNegative': falseNegatives.length,
      };
    }
    debugPrint(
        'Discovery sampling (Flutter render tree, 5 targets): $benchmark');
  });
}
