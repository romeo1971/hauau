import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/services/gravity_chat_ad.dart';
import 'package:sunriza26/widgets/chat_ad_banner.dart';

void main() {
  test(
    'Gravity ignores old tracking links and accepts only a direct test destination',
    () {
      final old = {
        'headline': 'Test',
        'clickUrl': 'https://tracking.invalid/click',
        'impressionUrl': 'https://tracking.invalid/imp',
      };
      for (final target in [
        null,
        'javascript:void(0)',
        'https://site.invalid/?visitor=x',
      ]) {
        final preview = GravityChatAdTurn.preview({
          ...old,
          'destination': target,
        });
        expect(preview['headline'], 'Test');
        expect(preview.containsKey('clickUrl'), isFalse);
        expect(preview.containsKey('impressionUrl'), isFalse);
      }
      final current = GravityChatAdTurn.preview({
        ...old,
        'destination': 'https://site.invalid/product',
      });
      expect(current['clickUrl'], 'https://site.invalid/product');
    },
  );

  testWidgets(
    'only completed turns reserve, and only painted current ads are observed',
    (tester) async {
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      final bids = <String, Completer<Map<String, dynamic>>>{};
      final seen = <String>[];
      Future<Map<String, dynamic>> fixture(Map<String, dynamic> args) async {
        final turn = args['turnId'] as String;
        if (args['action'] == 'displayed') {
          seen.add(turn);
          return {};
        }
        expect(bids.containsKey(turn), false);
        final result = Completer<Map<String, dynamic>>();
        bids[turn] = result;
        return result.future;
      }

      Future<void> show(String? turn, {bool hidden = false}) =>
          tester.pumpWidget(
            MaterialApp(
              home: Scaffold(
                body: Column(
                  children: [
                    const Expanded(child: Text('Struppis Antwort')),
                    const TextField(),
                    Offstage(
                      offstage: hidden,
                      child: ChatAdBanner(
                        avatarId: 'fixture',
                        turnId: turn,
                        adLabel: 'Werbung',
                        call: fixture,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          );
      Map<String, dynamic> creative(String title) => {
        'ticket': title,
        'creative': {
          'headline': title,
          'label': 'Ad',
          'description': '',
          'cta': 'Mehr',
          'clickUrl': 'https://example.invalid/',
        },
      };
      await show(null);
      final inputBefore = tester.getRect(find.byType(TextField));
      expect(find.text('Werbung'), findsNothing);
      expect(tester.getSize(find.byType(ChatAdBanner)).height, 0);
      expect(find.byType(InkWell), findsNothing);
      expect(bids, isEmpty);
      await show('first');
      expect(find.text('Struppis Antwort'), findsOneWidget);
      expect(seen, isEmpty);
      await show('second', hidden: true);
      bids['first']!.complete(creative('Old'));
      bids['second']!.complete(creative('Current'));
      await tester.pumpAndSettle();
      expect(seen, isEmpty);
      await show('second');
      await tester.pumpAndSettle();
      expect(find.text('Old'), findsNothing);
      expect(find.text('Current'), findsOneWidget);
      expect(
        tester.getRect(find.text('Werbung')).top,
        greaterThanOrEqualTo(tester.getRect(find.byType(TextField)).bottom),
      );
      expect(seen, ['second']);
      expect(tester.getSize(find.byType(ChatAdBanner)).height, 28);
      expect(
        tester.getRect(find.byType(TextField)).bottom,
        inputBefore.bottom - 28,
      );
      await show('second');
      expect(seen, ['second']);
      await show('third');
      bids['third']!.complete({});
      await tester.pumpAndSettle();
      expect(find.text('Current'), findsNothing);
      expect(find.text('Werbung'), findsNothing);
      expect(tester.getSize(find.byType(ChatAdBanner)).height, 0);
      expect(find.byType(InkWell), findsNothing);
      expect(tester.getRect(find.byType(TextField)), inputBefore);
      expect(seen, ['second']);
      expect(bids.keys, ['first', 'second', 'third']);
    },
  );
}
