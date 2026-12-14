import 'dart:convert';
import 'dart:developer';
import 'dart:io';

import 'package:fliwright_bridge/fliwright_bridge.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets(
      'observes interactions without changing the running Flutter scene',
      (tester) async {
    await tester.runAsync(FliwrightBridge.init);
    addTearDown(FliwrightBridge.reset);
    final scroll = ScrollController();
    final focus = FocusNode();
    final amount = ValueNotifier<int>(20);
    var callbacks = 0;
    void mutate() => callbacks++;
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(
        key: const ValueKey('assets'),
        body: Column(children: [
          ElevatedButton(
              key: const ValueKey('disabled'),
              onPressed: null,
              child: const Text('Disabled')),
          GestureDetector(
              key: const ValueKey('drag'),
              behavior: HitTestBehavior.opaque,
              onPanUpdate: (_) => mutate(),
              child: SizedBox(
                  width: 220,
                  height: 48,
                  child: Center(
                      child: GestureDetector(
                          key: const ValueKey('nested'),
                          onTap: mutate,
                          onLongPress: mutate,
                          child: const Text('Nested'))))),
          TextField(
              key: const ValueKey('readonly'),
              focusNode: focus,
              readOnly: true),
          SizedBox(
              width: 220,
              height: 48,
              child: Stack(fit: StackFit.expand, children: [
                GestureDetector(
                    key: const ValueKey('covered'),
                    behavior: HitTestBehavior.opaque,
                    onTap: mutate,
                    child: const SizedBox.expand()),
                const Positioned(
                    left: 50,
                    right: 50,
                    top: 0,
                    bottom: 0,
                    child: AbsorbPointer(child: ColoredBox(color: Colors.red))),
              ])),
          ValueListenableBuilder<int>(
              valueListenable: amount,
              builder: (_, value, __) => SizedBox(
                  width: 180,
                  child: TextButton(
                      key: const ValueKey('amount'),
                      onPressed: mutate,
                      child: Text('Balance $value')))),
          Slider(
              key: const ValueKey('slider'),
              min: 10,
              max: 20,
              value: 15,
              divisions: 5,
              onChanged: (_) => mutate()),
          const Switch(key: ValueKey('switch'), value: false, onChanged: null),
          SizedBox(
              height: 100,
              child: ListView.builder(
                  key: const ValueKey('feed'),
                  controller: scroll,
                  itemExtent: 48,
                  itemCount: 100,
                  itemBuilder: (_, index) => TextButton(
                      key: ValueKey('item-$index'),
                      onPressed: mutate,
                      child: Text('Row $index')))),
          CustomPaint(key: const ValueKey('canvas'), size: const Size(100, 36)),
        ]),
      ),
    ));
    focus.requestFocus();
    await tester.pumpAndSettle();
    final route =
        ModalRoute.of(tester.element(find.byKey(const ValueKey('assets'))));
    final offset = scroll.offset;
    final focused = FocusManager.instance.primaryFocus;
    Future<Map<String, dynamic>> observe() => FliwrightBridge.registry.invoke(
        'ext.fliwright.discover', {'mode': 'blackbox', 'protocolVersion': '1'});
    final first = await observe();
    final second = await observe();
    Map<String, dynamic> target(String key) => (first['views'] as List)
        .expand((view) => view['targets'] as List)
        .cast<Map<String, dynamic>>()
        .singleWhere((target) => target['key'] == key);
    List<dynamic> actions(String key) => target(key)['actions'] as List;
    expect(actions('disabled'), contains(containsPair('reason', 'disabled')));
    expect(actions('drag').map((action) => action['kind']), ['drag']);
    expect(actions('nested').map((action) => action['kind']),
        ['tap', 'long-press']);
    expect(actions('readonly'), contains(containsPair('reason', 'read-only')));
    expect(
        actions('covered'), contains(containsPair('availability', 'available')),
        reason: '${target('covered')}');
    expect(target('covered')['hitPoint'], isNotNull);
    expect(actions('feed').single['details']['directions'], ['down']);
    expect(actions('slider').single['details'],
        {'min': 10, 'max': 20, 'value': 15, 'divisions': 5});
    expect(actions('switch').single['reason'], 'disabled');
    final targets = (first['views'] as List).single['targets'] as List;
    for (final key in ['amount', 'switch', 'slider', 'readonly']) {
      expect(targets.where((item) => (item['identity'] as List).contains(key)),
          hasLength(1),
          reason: key);
    }
    expect(actions('canvas').single['availability'], 'unknown');
    expect(jsonEncode(first), isNot(contains('item-99')));
    expect(second['frameId'], isNot(first['frameId']));
    expect(second['views'], first['views']);

    final verifier = Platform.environment['FLIWRIGHT_DISCOVERY_VERIFY'];
    if (verifier != null) {
      await tester.runAsync(() async {
        final info = await Service.getInfo();
        expect(info.serverUri, isNotNull);
        final result =
            await Process.run('node', [verifier, '${info.serverUri}']);
        expect(result.exitCode, 0,
            reason: '${result.stdout}\n${result.stderr}');
      });
    }
    expect(callbacks, 0);
    expect(scroll.offset, offset);
    expect(FocusManager.instance.primaryFocus, same(focused));
    expect(ModalRoute.of(tester.element(find.byKey(const ValueKey('assets')))),
        same(route));
    amount.value = 45;
    await tester.pumpAndSettle();
    expect((await observe())['views'], first['views']);
    await tester.pumpWidget(const SizedBox());
    amount.dispose();
    scroll.dispose();
    focus.dispose();
  });

  testWidgets(
      'scopes buttons to named routes and preserves independent child gestures',
      (tester) async {
    await tester.runAsync(FliwrightBridge.init);
    addTearDown(FliwrightBridge.reset);
    await tester.pumpWidget(MaterialApp(
      initialRoute: '/wallet',
      routes: {
        '/wallet': (_) => Scaffold(
                body: Column(children: [
              TextButton(
                  key: const ValueKey('button'),
                  onPressed: () {},
                  child: GestureDetector(
                      onLongPress: () {}, child: const Text('Nested'))),
              IconButton(
                  key: const ValueKey(42),
                  onPressed: () {},
                  icon: const Icon(Icons.add)),
              IconButton(
                  key: const ValueKey('int:42'),
                  onPressed: () {},
                  icon: const Icon(Icons.remove)),
            ])),
        '/': (_) => const SizedBox(),
      },
    ));
    await tester.pumpAndSettle();
    final result = await FliwrightBridge.registry.invoke(
        'ext.fliwright.discover', {'mode': 'blackbox', 'protocolVersion': '1'});
    final targets = (result['views'] as List).single['targets'] as List;
    expect(targets, hasLength(4));
    expect(targets.map((item) => item['surface']).toSet(), {'/wallet'});
    expect(targets.map((item) => jsonEncode(item['identity'])).toSet(),
        hasLength(4));
    expect(targets.map((item) => item['actions'].single['kind']),
        ['tap', 'long-press', 'tap', 'tap']);
  });
}
