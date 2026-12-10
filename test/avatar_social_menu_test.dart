import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/widgets/avatar_social/avatar_social_menu.dart';
import 'package:sunriza26/widgets/avatar_social/social_dialog.dart';

void main() {
  testWidgets('a social post closes back to its overview exactly once', (
    tester,
  ) async {
    late VoidCallback closePost;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () => showSocialOverview(
                context,
                SocialPostGrid(
                  urls: const ['first', 'second'],
                  tile: (url) => TextButton(
                    onPressed: () => showSocialWebView(
                      context,
                      showCloseButton: true,
                      builder: (_, close) {
                        closePost = close;
                        return ColoredBox(
                          color: Colors.black,
                          child: Center(child: Text(url)),
                        );
                      },
                    ),
                    child: Text(url),
                  ),
                ),
              ),
              child: const Text('Open overview'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('Open overview'));
    await tester.pumpAndSettle();
    expect(tester.getTopLeft(find.byType(GridView)).dy, 56);
    expect(tester.getBottomLeft(find.byType(GridView)).dy, 536);
    await tester.tap(find.text('second'));
    await tester.pumpAndSettle();
    await tester.tap(find.byIcon(Icons.close).last);
    closePost();
    await tester.pumpAndSettle();
    expect(find.byType(GridView), findsOneWidget);
    await tester.tap(find.text('first'));
    await tester.pumpAndSettle();
    await tester.tapAt(const Offset(20, 20));
    await tester.pumpAndSettle();
    expect(find.byType(GridView), findsOneWidget);
    await tester.tap(find.text('first'));
    await tester.pumpAndSettle();
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    closePost();
    await tester.pumpAndSettle();
    expect(find.byType(GridView), findsOneWidget);
    await tester.tap(find.byIcon(Icons.close));
    await tester.pumpAndSettle();
    expect(find.text('Open overview'), findsOneWidget);
    expect(find.byType(GridView), findsNothing);
  });

  testWidgets(
    'the social menu follows the visible avatar and reuses its subscription on return',
    (tester) async {
      final first = StreamController<List<String>>.broadcast();
      final second = StreamController<List<String>>.broadcast();
      final visits = <String>[];
      Stream<List<String>> providers(String id) {
        visits.add(id);
        return id == 'first' ? first.stream : second.stream;
      }

      Future<void> open(String id) => tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: AvatarSocialMenu(
              avatarId: id,
              height: 48,
              onOpenEmbed: (_) {},
              watchProviders: providers,
            ),
          ),
        ),
      );
      Future<void> showMenu() async {
        await tester.tap(find.byType(ElevatedButton));
        await tester.pumpAndSettle();
      }

      await open('first');
      first.add(['Instagram', 'TikTok']);
      await tester.pumpAndSettle();
      await showMenu();
      expect(find.text('Instagram'), findsOneWidget);
      first.add(['TikTok']);
      await tester.pumpAndSettle();
      expect(find.text('Instagram'), findsNothing);
      expect(find.text('TikTok'), findsOneWidget);
      await tester.tapAt(const Offset(20, 20));
      await tester.pumpAndSettle();
      await showMenu();
      expect(find.text('TikTok'), findsOneWidget);
      expect(visits, ['first']);
      await tester.tapAt(const Offset(20, 20));
      await tester.pumpAndSettle();
      await open('second');
      expect(first.hasListener, isFalse);
      second.add(['LinkedIn']);
      await tester.pumpAndSettle();
      await showMenu();
      expect(find.text('LinkedIn'), findsOneWidget);
      expect(find.text('TikTok'), findsNothing);
      expect(visits, ['first', 'second']);
      await tester.pumpWidget(const SizedBox.shrink());
      expect(second.hasListener, isFalse);
      await first.close();
      await second.close();
    },
  );
}
