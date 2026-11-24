import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/widgets/expansion_tiles/live_avatar_tile.dart';

void main() {
  testWidgets(
    'two taps submit once and the button stays disabled until completion',
    (tester) async {
      var submissions = 0;
      final pending = Completer<void>();
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: LiveAvatarTile(
              heroImageUrl: 'fixture-image',
              heroAudioUrl: 'fixture-audio',
              costCredits: 25,
              onGenerate: (model) {
                submissions++;
                return pending.future;
              },
            ),
          ),
        ),
      );
      final button = find.byType(ElevatedButton);
      await tester.tap(button);
      await tester.tap(
        button,
      ); // Two pointer sequences before even the next frame.
      expect(submissions, 1);
      await tester.pump(const Duration(seconds: 1));
      expect(tester.widget<ElevatedButton>(button).onPressed, isNull);
      await tester.tap(button);
      expect(submissions, 1);
      pending.complete();
      await tester.pump();
      await tester.pump();
      expect(tester.widget<ElevatedButton>(button).onPressed, isNotNull);
      await tester.tap(button);
      expect(submissions, 2);
      await tester.pump(const Duration(seconds: 1));
    },
  );
}
