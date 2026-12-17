import 'dart:convert';
import 'dart:developer';
import 'dart:io';

import 'package:fliwright_bridge/fliwright_bridge.dart';
import 'package:fliwright_bridge/src/extensions/discovery.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

class _MenuPage extends StatelessWidget {
  @override
  Widget build(BuildContext context) => Scaffold(
      body: ListView(children: const [_MenuItem(key: Key('menu.help'))]));
}

class _MenuItem extends StatelessWidget {
  const _MenuItem({super.key});
  @override
  Widget build(BuildContext context) =>
      InkWell(onTap: () {}, child: const Text('Help'));
}

void main() {
  testWidgets('reports nested raw tap factories once and never dispatches them',
      (tester) async {
    final registry = ExtensionRegistry();
    DiscoveryExtension.register(registry);
    var taps = 0;
    await tester.pumpWidget(MaterialApp(
        home: GestureDetector(
      onTap: () => taps++,
      child: Center(
          child: RawGestureDetector(
        behavior: HitTestBehavior.opaque,
        gestures: {
          TapGestureRecognizer:
              GestureRecognizerFactoryWithHandlers<TapGestureRecognizer>(
                  TapGestureRecognizer.new,
                  (recognizer) => recognizer.onTap = () => taps++),
        },
        child: const SizedBox(width: 100, height: 50),
      )),
    )));
    final result = await registry.invoke(
        'ext.fliwright.discover', {'mode': 'blackbox', 'protocolVersion': '1'});
    final targets = result['views'].single['targets'] as List;
    expect(targets.map((item) => item['widgetType']),
        ['GestureDetector', 'RawGestureDetector']);
    expect(targets.last['hitPoint'], isNotNull);
    final action = targets.last['actions'].single;
    expect(action['kind'], 'tap');
    expect(action['availability'], 'unknown');
    expect(action['reason'], 'raw-gesture-only');
    expect(taps, 0);
  });

  testWidgets('identifies an embedded page and its keyed menu wrapper',
      (tester) async {
    final registry = ExtensionRegistry();
    DiscoveryExtension.register(registry);
    await tester.pumpWidget(MaterialApp(
      builder: (context, child) => Navigator(
          onGenerateRoute: (_) => MaterialPageRoute<void>(
              builder: (_) => PageView(children: [_MenuPage()]))),
    ));
    await tester.pumpAndSettle();
    final result = await registry.invoke(
        'ext.fliwright.discover', {'mode': 'blackbox', 'protocolVersion': '1'});
    final targets = result['views'].single['targets'] as List;
    final item = targets.singleWhere((item) => item['key'] == 'menu.help');
    expect(item['identity'], ['menu.help']);
    expect(item['identityKind'], 'key');
    expect(item['surface'], 'widget:_MenuPage');
  });

  testWidgets('pins a requested screenshot to its discovery frame',
      (tester) async {
    final registry = ExtensionRegistry();
    DiscoveryExtension.register(registry);
    var image = 'first';
    registry.register('ext.fliwright.screenshot', (params) async {
      expect(params['waitForFrame'], 'false');
      return {'success': true, 'screenshot': image};
    });
    await tester.pumpWidget(const MaterialApp(home: Scaffold()));
    const input = {
      'mode': 'blackbox',
      'protocolVersion': '1',
      'captureScreenshot': 'true',
    };
    final result = await registry.invoke('ext.fliwright.discover', input);
    image = 'second';
    await tester.pump(const Duration(milliseconds: 20));
    final request = {'frameId': result['frameId'] as String};
    Future<Map<String, dynamic>> capture() =>
        registry.invoke('ext.fliwright.discoveryScreenshot', request);
    expect((await capture())['png'], 'first');
    await registry.invoke('ext.fliwright.discover', input);
    expect((await capture())['error'], 'frame-unavailable');
  });

  testWidgets('inherits the named sheet route inside an anonymous navigator',
      (tester) async {
    await tester.runAsync(FliwrightBridge.init);
    addTearDown(FliwrightBridge.reset);
    await tester.pumpWidget(MaterialApp(
      onGenerateRoute: (_) => MaterialPageRoute<void>(
        settings: const RouteSettings(name: 'sheet'),
        builder: (_) => Navigator(
          onGenerateRoute: (_) => MaterialPageRoute<void>(
            builder: (_) => Scaffold(
              body: TextButton(
                key: const Key('close'),
                onPressed: () {},
                child: const Text('Close'),
              ),
            ),
          ),
        ),
      ),
    ));
    await tester.pumpAndSettle();
    final result = await FliwrightBridge.registry.invoke(
        'ext.fliwright.discover', {'mode': 'blackbox', 'protocolVersion': '1'});
    final targets = (result['views'] as List).single['targets'] as List;
    expect(targets.single['surface'], 'sheet');
  });

  testWidgets(
      'links keyed destinations to the active nested page without tapping',
      (tester) async {
    await tester.runAsync(FliwrightBridge.init);
    addTearDown(FliwrightBridge.reset);
    var taps = 0;
    await tester.pumpWidget(MaterialApp(
      onGenerateRoute: (_) => MaterialPageRoute<void>(
        builder: (_) => Scaffold(
          body: Navigator(
              onGenerateRoute: (_) => MaterialPageRoute<void>(
                    settings: const RouteSettings(name: '/home'),
                    builder: (_) => TextButton(
                        key: const Key('open'),
                        onPressed: () {},
                        child: const Text('Open')),
                  )),
          bottomNavigationBar: NavigationBar(
            onDestinationSelected: (_) => taps++,
            destinations: const [
              NavigationDestination(
                  key: Key('home'), icon: Icon(Icons.home), label: 'Home'),
              NavigationDestination(
                  key: Key('other'),
                  enabled: false,
                  icon: Icon(Icons.more),
                  label: 'Other'),
            ],
          ),
        ),
      ),
    ));
    await tester.pumpAndSettle();
    final result = await FliwrightBridge.registry.invoke(
        'ext.fliwright.discover', {'mode': 'blackbox', 'protocolVersion': '1'});
    const buildId = String.fromEnvironment('FLIWRIGHT_BUILD_ID');
    expect(result['buildId'], buildId.isEmpty ? isNull : equals(buildId));
    final targets = (result['views'] as List).single['targets'] as List;
    expect(targets.map((target) => target['key']), ['open', 'home', 'other']);
    expect(targets.map((target) => target['surface']).toSet(), {'/home'});
    expect(targets[1]['actions'].single['availability'], 'available');
    expect(targets[1]['actions'].single['details']['selected'], isTrue);
    expect(targets[2]['actions'].single['details']['selected'], isFalse);
    expect(targets[2]['actions'].single['reason'], 'disabled');
    expect(taps, 0);
  });

  testWidgets('Dio bridge discovery separates popup controls from the page',
      (tester) async {
    await tester.runAsync(FliwrightBridge.initForDioMock);
    addTearDown(FliwrightBridge.reset);
    await tester.pumpWidget(MaterialApp(
        home: Scaffold(
            body: TextButton(
                key: const ValueKey('page'),
                onPressed: () {},
                child: const Text('Page')))));
    showDialog<void>(
        context: tester.element(find.byKey(const ValueKey('page'))),
        builder: (context) => AlertDialog(actions: [
              TextButton(
                  key: const ValueKey('close'),
                  onPressed: () => Navigator.pop(context),
                  child: const Text('Close'))
            ]));
    await tester.pumpAndSettle();
    final result = await FliwrightBridge.registry.invoke(
        'ext.fliwright.discover', {'mode': 'blackbox', 'protocolVersion': '1'});
    final targets = result['views'].single['targets'] as List;
    expect(
        targets.singleWhere((item) => item['key'] == 'close')['popup'], true);
    expect(
        targets.singleWhere((item) => item['key'] == 'page')['popup'], isNull);
    expect(find.text('Close'), findsOneWidget);
  });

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
