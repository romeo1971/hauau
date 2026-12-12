import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:sunriza26/services/localization_service.dart';
import 'package:sunriza26/widgets/avatar_bookmark.dart';

void main() {
  testWidgets(
    'a tap fills the outlined star with the app gradient immediately',
    (tester) async {
      final favorites = AvatarFavorites()..accept({});
      final saved = Completer<void>();
      var writes = 0;
      await tester.pumpWidget(
        ChangeNotifierProvider(
          create: (_) => LocalizationService(),
          child: MaterialApp(
            home: Scaffold(
              body: AvatarFavoriteButton(
                id: 'a',
                signedIn: true,
                favorites: favorites,
                onPressed: () => favorites.toggle('a', (selected) {
                  expect(selected, isTrue);
                  writes++;
                  return saved.future;
                }),
              ),
            ),
          ),
        ),
      );
      expect(
        tester.widget<Icon>(find.byIcon(Icons.star_border)).color,
        Colors.white,
      );
      await tester.tap(find.byType(IconButton));
      await tester.pump();
      expect(
        find.ancestor(
          of: find.byIcon(Icons.star),
          matching: find.byType(ShaderMask),
        ),
        findsOneWidget,
      );
      expect(
        tester.widget<IconButton>(find.byType(IconButton)).onPressed,
        isNull,
      );
      expect(writes, 1);
      saved.complete();
      await tester.pump();
      expect(find.byIcon(Icons.star), findsOneWidget);
      expect(
        tester.widget<IconButton>(find.byType(IconButton)).onPressed,
        isNotNull,
      );
    },
  );

  testWidgets(
    'reload paints the last favorite for this sign-in and waits for a live profile before changing it',
    (tester) async {
      final favorites = AvatarFavorites()..reset(previous: ['a']);
      addTearDown(favorites.dispose);
      var writes = 0;
      await tester.pumpWidget(
        ChangeNotifierProvider(
          create: (_) => LocalizationService(),
          child: MaterialApp(
            home: AvatarFavoriteButton(
              id: 'a',
              favorites: favorites,
              signedIn: true,
              onPressed: () => favorites.toggle('a', (_) async => writes++),
            ),
          ),
        ),
      );
      expect(find.byIcon(Icons.star), findsOneWidget);
      expect(
        tester.widget<IconButton>(find.byType(IconButton)).onPressed,
        isNull,
      );
      await favorites.toggle('a', (_) async => writes++);
      expect(writes, 0);

      favorites.accept({}); // Removed from another tab before the reload.
      await tester.pump();
      expect(find.byIcon(Icons.star_border), findsOneWidget);
      expect(
        tester.widget<IconButton>(find.byType(IconButton)).onPressed,
        isNotNull,
      );
      favorites.reset(previous: ['a']);
      favorites.reset(); // Logout or a different login with no snapshot.
      await tester.pump();
      expect(find.byIcon(Icons.star_border), findsOneWidget);
      expect(favorites.ready, isFalse);
    },
  );

  test(
    'one selection keeps pending, profile, login preview, and older card in order',
    () async {
      final favorites = AvatarFavorites();
      addTearDown(favorites.dispose);
      AvatarFavoriteSelection star({bool? older}) =>
          favorites.selection('a', previousCard: older);
      expect(star(), (selected: null, confirmed: false, saving: false));
      expect(star(older: true), (
        selected: true,
        confirmed: false,
        saving: false,
      ));
      favorites.reset(previous: []);
      expect(star(older: true), (
        selected: false,
        confirmed: false,
        saving: false,
      ));
      favorites.accept({'a'});
      expect(star(older: false), (
        selected: true,
        confirmed: true,
        saving: false,
      ));
      final saved = Completer<void>();
      final remove = favorites.toggle('a', (_) => saved.future);
      expect(star(older: true), (
        selected: false,
        confirmed: false,
        saving: true,
      ));
      favorites.accept({});
      expect(star(older: true), (
        selected: false,
        confirmed: false,
        saving: true,
      ));
      saved.complete();
      await remove;
      expect(star(older: true), (
        selected: false,
        confirmed: true,
        saving: false,
      ));
      favorites.reset();
      expect(star(), (selected: null, confirmed: false, saving: false));
    },
  );

  test('a rejected write rolls back and a later tap can save', () async {
    final favorites = AvatarFavorites()..accept({'a'});
    final saved = Completer<void>();
    final first = favorites.toggle('a', (_) => saved.future);
    expect(favorites.selected('a'), isFalse);
    await favorites.toggle('a', (_) => throw StateError('duplicate'));
    saved.completeError(StateError('rejected'));
    await expectLater(first, throwsStateError);
    expect(favorites.selected('a'), isTrue);
    await favorites.toggle('a', (_) async {});
    expect(favorites.selected('a'), isFalse);
  });

  test(
    'late completions preserve newer snapshots and the next account',
    () async {
      final favorites = AvatarFavorites()..accept({});
      final saved = Completer<void>();
      final first = favorites.toggle('a', (_) => saved.future);
      favorites
        ..accept({'a'})
        ..accept({});
      saved.complete();
      await first;
      expect(favorites.selected('a'), isFalse);
      final old = Completer<void>();
      final second = favorites.toggle('a', (_) => old.future);
      favorites
        ..reset()
        ..accept({});
      old.complete();
      await second;
      expect(favorites.selected('a'), isFalse);
    },
  );
}
