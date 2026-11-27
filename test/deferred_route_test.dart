import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/widgets/deferred_route.dart';

void main() {
  testWidgets('overlapping visits share code and keep their own arguments', (
    tester,
  ) async {
    final loaded = Completer<void>();
    var requests = 0;
    final route = DeferredRoute(() {
      requests++;
      return loaded.future;
    }, (context) => Text(ModalRoute.of(context)!.settings.arguments as String));
    final navigator = GlobalKey<NavigatorState>();
    await tester.pumpWidget(
      MaterialApp(
        navigatorKey: navigator,
        home: const SizedBox(),
        routes: {'/feature': route.build},
      ),
    );
    navigator.currentState!.pushNamed('/feature', arguments: 'first');
    await tester.pump();
    navigator.currentState!.pushNamed('/feature', arguments: 'second');
    await tester.pump();
    expect(requests, 1);
    loaded.complete();
    await tester.pumpAndSettle();
    expect(find.text('second'), findsOneWidget);
    navigator.currentState!.pop();
    await tester.pumpAndSettle();
    expect(find.text('first'), findsOneWidget);
    navigator.currentState!.pushNamed('/feature', arguments: 'third');
    await tester.pumpAndSettle();
    expect(find.text('third'), findsOneWidget);
    expect(requests, 1);
  });

  testWidgets('a failed download can be retried in the same view', (
    tester,
  ) async {
    var requests = 0;
    final route = DeferredRoute(() async {
      if (++requests == 1) throw StateError('simulated network failure');
    }, (_) => const Text('ready'));
    await tester.pumpWidget(MaterialApp(home: Builder(builder: route.build)));
    await tester.pumpAndSettle();
    await tester.tap(find.byIcon(Icons.refresh));
    await tester.pumpAndSettle();
    expect(requests, 2);
    expect(find.text('ready'), findsOneWidget);
  });
}
