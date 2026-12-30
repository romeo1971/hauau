import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/services/embed_session.dart';
import 'package:sunriza26/widgets/avatar_embed.dart';

void main() {
  const origin = 'https://example.test';

  test(
    'the preview, frame and deliberate sign-in exit keep the exact avatar',
    () {
      const id = 'a +b&=ç#';
      final preview = Uri.parse(avatarEmbedLink(origin, id));
      expect(preview.path, '/embed.html');
      expect(preview.queryParameters, {'avatarId': id});
      expect(preview.fragment, isEmpty);
      final frame = Uri.parse('$origin/embed.html#/embed?${preview.query}');
      expect(avatarEmbedId(frame), id);
      expect(avatarSignInTarget(frame), isNull);
      final exit = avatarSignInLink(origin, id);
      expect(exit.origin, origin);
      expect(avatarEmbedId(exit), isNull);
      expect(avatarSignInTarget(exit), id);
      expect(avatarSignInTarget(Uri.parse('$origin/#/feed/x')), isNull);
      expect(
        avatarSignInTarget(Uri.parse('$origin/#/feed/x%2Fy?signIn=1')),
        isNull,
      );
    },
  );

  test(
    'invalid embed links stay isolated and ordinary profiles are unchanged',
    () {
      for (final suffix in [
        '/#/embed',
        '/embed',
        '/#/embed?id=other',
        '/#/embed?avatarId=a&avatarId=b',
        '/#/embed/a/b',
        '/#/embed?avatarId=a%2Fb',
      ]) {
        expect(avatarEmbedId(Uri.parse('$origin$suffix')), '', reason: suffix);
      }
      expect(avatarEmbedId(Uri.parse('$origin/embed/a#/embed/b')), 'a');
      expect(avatarEmbedId(Uri.parse('$origin/?avatarId=a#/embed')), 'a');
      expect(avatarEmbedId(Uri.parse('$origin/#/home')), isNull);
      expect(avatarEmbedId(Uri.parse('$origin/#/feed/a')), isNull);
    },
  );

  testWidgets(
    'a frame preserves its card through blocked navigation, legal and back',
    (tester) async {
      final nav = GlobalKey<NavigatorState>();
      var mounts = 0;
      Widget avatar(BuildContext context) => _MountedCard(() => mounts++);
      await tester.pumpWidget(
        AvatarEmbed(
          avatarId: 'original',
          child: MaterialApp(
            navigatorKey: nav,
            onGenerateInitialRoutes: (_) => [
              MaterialPageRoute<void>(
                settings: const RouteSettings(name: '/embed?avatarId=original'),
                builder: avatar,
              ),
            ],
            onGenerateRoute: (settings) => avatarEmbedRoute(
              settings,
              avatar: avatar,
              legal: {'/legal-privacy': (_) => const Text('privacy')},
            ),
          ),
        ),
      );
      for (final path in [
        '/',
        '/home',
        '/avatar/other',
        '/feed/other',
        '/embed?avatarId=other',
        '/avatar-list',
        '/sign-in',
        '/explore',
        '/favorites',
        '/my-profile',
      ]) {
        final attempt = nav.currentState!.pushNamed<void>(path);
        await tester.pumpAndSettle();
        expect(find.text('original'), findsOneWidget, reason: path);
        expect(nav.currentState!.canPop(), isFalse, reason: path);
        expect(mounts, 1, reason: path);
        await attempt;
      }
      unawaited(nav.currentState!.pushNamed<void>('/legal-privacy'));
      await tester.pumpAndSettle();
      expect(find.text('privacy'), findsOneWidget);
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      expect(find.text('original'), findsOneWidget);
      expect(mounts, 1);
      expect(await nav.currentState!.maybePop(), isFalse);
      expect(find.text('original'), findsOneWidget);
      unawaited(
        nav.currentState!.pushNamedAndRemoveUntil<void>('/home', (_) => false),
      );
      await tester.pumpAndSettle();
      expect(find.text('original'), findsOneWidget);
      expect(nav.currentState!.canPop(), isFalse);
    },
  );
}

class _MountedCard extends StatefulWidget {
  const _MountedCard(this.onMount);
  final VoidCallback onMount;

  @override
  State<_MountedCard> createState() => _MountedCardState();
}

class _MountedCardState extends State<_MountedCard> {
  @override
  void initState() {
    super.initState();
    widget.onMount();
  }

  @override
  Widget build(BuildContext context) => Text(AvatarEmbed.of(context)!);
}
