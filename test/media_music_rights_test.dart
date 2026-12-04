import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:sunriza26/models/media_models.dart';
import 'package:sunriza26/services/localization_service.dart';
import 'package:sunriza26/widgets/media_music_rights.dart';

class Labels extends LocalizationService {
  Labels([this.strings = const {}]);
  final Map<String, dynamic> strings;
  @override
  String t(String key, {Map<String, String>? params}) =>
      strings[key] as String? ?? key;
}

void main() {
  testWidgets(
    'a legacy file requires a choice; errors retain inputs and a retry is submitted once',
    (tester) async {
      final requests = <Map<String, dynamic>>[];
      final completing = Completer<Map>();
      var failedOnce = false;
      Map? stored;
      Future<Map> request(Map<String, dynamic> data) async {
        requests.add(data);
        if (data['action'] == 'get') {
          return {
            'declaration': stored,
            'sourceVersion': 'v',
            'sourcePath': 'p',
            'sourceGeneration': '123',
          };
        }
        if (!failedOnce) {
          failedOnce = true;
          throw StateError('offline');
        }
        stored = {...data['declaration'] as Map, 'receiptId': 'r'};
        return completing.future;
      }

      final media = AvatarMedia.fromMap({
        'id': 'a',
        'avatarId': 'b',
        'type': 'audio',
        'url': 'audio.mp3',
      });
      await tester.pumpWidget(
        ChangeNotifierProvider<LocalizationService>.value(
          value: Labels(),
          child: MaterialApp(
            home: Scaffold(
              body: Builder(
                builder: (context) => TextButton(
                  onPressed: () => showMediaMusicRights(
                    context,
                    media,
                    'owner',
                    request: request,
                  ),
                  child: const Text('edit'),
                ),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('edit'));
      await tester.pumpAndSettle();
      FilledButton saveButton() =>
          tester.widget<FilledButton>(find.byType(FilledButton));
      expect(saveButton().onPressed, isNull);
      await tester.tap(find.byType(DropdownButton<String>));
      await tester.pumpAndSettle();
      await tester.tap(find.text('music.direct').last);
      await tester.pumpAndSettle();
      await tester.tap(find.text('music.world'));
      await tester.pumpAndSettle();
      await tester.tap(find.byType(FilledButton));
      await tester.pumpAndSettle();
      expect(find.text('avatars.details.saveFailed'), findsOneWidget);
      expect(
        tester.widget<FilterChip>(find.byType(FilterChip)).selected,
        isTrue,
      );
      await tester.tap(find.byType(FilledButton));
      await tester.pump();
      expect(saveButton().onPressed, isNull);
      expect(requests.last['declaration'], {
        'kind': 'direct',
        'territories': ['WORLD'],
      });
      expect(requests.last['sourceVersion'], 'v');
      expect(requests.last['sourcePath'], 'p');
      expect(requests.last['sourceGeneration'], '123');
      completing.complete({});
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsNothing);
      await tester.tap(find.text('edit'));
      await tester.pumpAndSettle();
      expect(
        tester.widget<FilterChip>(find.byType(FilterChip)).selected,
        isTrue,
      );
      expect(requests.where((r) => r['action'] == 'set').length, 2);
    },
  );
  testWidgets(
    'a saved GEMA declaration can be read and edited at phone width',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(340, 600));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final labels = Labels(
        jsonDecode(
              (await tester.runAsync(
                () => rootBundle.loadString('assets/lang/de.json'),
              ))!,
            )
            as Map<String, dynamic>,
      );
      final media = AvatarMedia.fromMap({
        'id': 'clip',
        'avatarId': 'artist',
        'type': 'video',
        'url': 'video.mp4',
      });
      Map? saved;
      await tester.pumpWidget(
        ChangeNotifierProvider<LocalizationService>.value(
          value: labels,
          child: MaterialApp(
            home: Scaffold(
              body: Builder(
                builder: (context) => TextButton(
                  onPressed: () => showMediaMusicRights(
                    context,
                    media,
                    'owner',
                    request: (data) async {
                      if (data['action'] == 'get') {
                        return {
                          'sourcePath': 'p',
                          'sourceVersion': 'v',
                          'sourceGeneration': '45',
                          'declaration': {
                            'kind': 'gemaFull',
                            'territories': ['DE'],
                            'usage': 'musicVideo',
                            'workCount': 1,
                            'workReference': 'G-28',
                            'durationMs': 123000,
                            'receiptId': 'old',
                          },
                        };
                      }
                      saved = data;
                      return {};
                    },
                  ),
                  child: const Text('edit'),
                ),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('edit'));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      expect(find.text('DE'), findsOneWidget);
      final seconds = find.widgetWithText(
        TextFormField,
        labels.t('music.duration'),
      );
      await tester.ensureVisible(seconds);
      await tester.enterText(seconds, '124,5');
      await tester.tap(find.byType(FilledButton));
      await tester.pumpAndSettle();
      expect(saved?['previousReceiptId'], 'old');
      expect(saved?['declaration']['durationMs'], 124500);
      expect(saved?['declaration']['territories'], ['DE']);
      expect(tester.takeException(), isNull);
    },
  );
}
