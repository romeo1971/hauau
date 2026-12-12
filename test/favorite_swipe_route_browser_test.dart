@TestOn('browser')
library;

import 'dart:js_interop';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/web/web_helpers.dart' as app;
import 'package:sunriza26/widgets/vertical_media_feed.dart';
import 'package:web/web.dart' as web;

void main() {
  for (final origin in ['private', 'public']) {
    final target = origin == 'private' ? 'public' : 'private';
    for (final withdrawn in [false, true]) {
      testWidgets(
        'committed $origin → $target survives losing its pager, access withdrawn=$withdrawn',
        (tester) async {
          final oldUrl = web.window.location.href;
          final history = web.window.history;
          final oldState = history.state;
          String path(String id) =>
              '/feed/$id?${id == 'private' ? 'view=owner&' : ''}from=favorites';
          history.replaceState(null, '', '#${path(origin)}');
          addTearDown(() => history.replaceState(oldState, '', oldUrl));
          final profileAvailable = ValueNotifier(true);
          addTearDown(profileAvailable.dispose);
          final navigated = <String>[];
          var granted = true;
          await tester.pumpWidget(
            MaterialApp(
              home: Builder(
                builder: (context) => ValueListenableBuilder<bool>(
                  valueListenable: profileAvailable,
                  builder: (_, available, _) {
                    if (!available) {
                      return const Text('previous profile disconnected');
                    }
                    return FavoriteMediaPages(
                      ids: const ['public', 'private'],
                      index: origin == 'private' ? 1 : 0,
                      portrait: (_) => null,
                      preview: (id) => Text('preview $id'),
                      onCommitted: (id) {
                        if (id == origin) return;
                        app.replaceFavoriteSwipeRoute(
                          path(id),
                          path(origin),
                          null,
                        );
                        // The owner reader reacted to the real hash checkpoint.
                        granted = !withdrawn;
                        profileAvailable.value = false;
                      },
                      onSelected: (id) {
                        if (!granted) return;
                        navigated.add(id);
                        Navigator.of(context).pushReplacement(
                          PageRouteBuilder<void>(
                            settings: RouteSettings(name: path(id)),
                            transitionDuration: Duration.zero,
                            pageBuilder: (_, _, _) => Text('foreground $id'),
                          ),
                        );
                      },
                      child: Text('foreground $origin'),
                    );
                  },
                ),
              ),
            ),
          );
          await tester.pumpAndSettle();
          await tester.sendEventToBinding(
            PointerScrollEvent(
              position: const Offset(300, 250),
              scrollDelta: Offset(0, origin == 'private' ? -450 : 450),
            ),
          );
          await tester.pump();
          await tester.pump(const Duration(milliseconds: 80));
          await tester.pump(const Duration(milliseconds: 25));
          await tester.pumpAndSettle();
          expect(navigated, withdrawn ? isEmpty : [target]);
          expect(
            find.text('foreground $target'),
            withdrawn ? findsNothing : findsOneWidget,
          );
        },
      );
    }
  }

  testWidgets(
    'a committed favorite owns the refresh URL before its glide ends',
    (tester) async {
      const origin = '/feed/private?view=owner&from=favorites';
      const next = '/feed/public?from=favorites';
      final history = web.window.history;
      final previousUrl = web.window.location.href;
      final previousState = history.state;
      history.replaceState('flutter-entry'.toJS, '', '#$origin');
      final entries = history.length;
      addTearDown(() => history.replaceState(previousState, '', previousUrl));
      final settled = <String>[];
      String? checkpoint;
      await tester.pumpWidget(
        MaterialApp(
          home: FavoriteMediaPages(
            ids: const ['public', 'private'],
            index: 1,
            portrait: (_) => null,
            preview: (id) => Text(id),
            onSelected: settled.add,
            onCommitted: (id) {
              final path = id == 'private' ? origin : next;
              if (app.replaceFavoriteSwipeRoute(path, origin, checkpoint)) {
                checkpoint = path;
              }
            },
            child: const Text('private'),
          ),
        ),
      );
      await tester.pumpAndSettle();
      // The neighbor can fill most of the view in a drag that is then withdrawn.
      final finger = await tester.startGesture(const Offset(300, 10));
      await finger.moveBy(const Offset(0, 450));
      await tester.pump();
      expect(web.window.location.hash, '#$origin');
      await finger.moveBy(const Offset(0, -450));
      await finger.up();
      await tester.pumpAndSettle();
      expect(web.window.location.hash, '#$origin');
      expect(settled, isEmpty);

      await tester.sendEventToBinding(
        const PointerScrollEvent(
          position: Offset(300, 250),
          scrollDelta: Offset(0, -450),
        ),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 80));
      expect(web.window.location.hash, '#$origin');
      await tester.pump(const Duration(milliseconds: 25));
      expect(web.window.location.hash, '#$next');
      expect(
        settled,
        isEmpty,
        reason: 'the full navigation still waits for the glide',
      );
      expect(history.length, entries);
      expect((history.state as JSString).toDart, 'flutter-entry');
      await tester.pumpAndSettle();
      expect(settled, ['public']);
      history.replaceState('external-entry'.toJS, '', '#/favorites');
      expect(app.replaceFavoriteSwipeRoute(origin, origin, checkpoint), false);
      expect(web.window.location.hash, '#/favorites');
    },
  );
}
