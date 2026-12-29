import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:sunriza26/screens/language_screen.dart';
import 'package:sunriza26/services/language_service.dart';
import 'package:sunriza26/services/localization_service.dart';

class _DelayedLanguage extends ChangeNotifier implements LanguageService {
  @override
  String? accountUid = 'fixture';
  @override
  String? languageCode = 'en';
  final writes = <String>[];
  final confirmation = Completer<void>();
  @override
  Future<void> setLanguage(String code, {VoidCallback? onSaveError}) {
    writes.add(code);
    languageCode = code;
    return confirmation.future;
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

void main() {
  testWidgets(
    'a partial catalog retries only English and preserves translated entries',
    (tester) async {
      final messenger = tester.binding.defaultBinaryMessenger;
      final loc = LocalizationService();
      final reads = <String>[];
      var online = false;
      messenger.setMockMessageHandler('flutter/assets', (message) async {
        final path = utf8.decode(
          message!.buffer.asUint8List(
            message.offsetInBytes,
            message.lengthInBytes,
          ),
        );
        reads.add(path);
        final data = path.endsWith('fr.json')
            ? '{"greeting":"Bonjour"}'
            : online
            ? '{"greeting":"Hello","payment.history":"Transactions"}'
            : '{}';
        return ByteData.sublistView(utf8.encode(data));
      });
      addTearDown(() {
        loc.dispose();
        messenger.setMockMessageHandler('flutter/assets', null);
        rootBundle.evict('assets/lang/en.json');
        rootBundle.evict('assets/lang/fr.json');
      });
      var changes = 0;
      loc.addListener(() => changes++);
      await loc.useLanguageCode('fr');
      expect(loc.hasLoaded('fr'), isTrue);
      expect(loc.t('greeting'), 'Bonjour');
      expect(loc.t('payment.history'), 'payment.history');
      await tester.pump(const Duration(seconds: 1));
      expect(changes, 1);
      online = true;
      await tester.pump(const Duration(seconds: 2));
      expect(loc.activeCode, 'fr');
      expect(loc.t('greeting'), 'Bonjour');
      expect(loc.t('payment.history'), 'Transactions');
      expect(changes, 2);
      await tester.pump(const Duration(seconds: 8));
      expect(reads.where((e) => e.endsWith('fr.json')), hasLength(1));
      expect(reads.where((e) => e.endsWith('en.json')), hasLength(3));
    },
  );
  testWidgets('a new selection supersedes a pending German retry', (
    tester,
  ) async {
    final messenger = tester.binding.defaultBinaryMessenger;
    final loc = LocalizationService();
    var reads = 0;
    messenger.setMockMessageHandler('flutter/assets', (message) async {
      final path = utf8.decode(
        message!.buffer.asUint8List(
          message.offsetInBytes,
          message.lengthInBytes,
        ),
      );
      if (path.endsWith('de.json')) reads++;
      return ByteData.sublistView(
        utf8.encode(path.endsWith('de.json') ? '{}' : '{"label":"English"}'),
      );
    });
    addTearDown(() {
      loc.dispose();
      messenger.setMockMessageHandler('flutter/assets', null);
      rootBundle.evict('assets/lang/en.json');
      rootBundle.evict('assets/lang/de.json');
    });
    await loc.useLanguageCode('en');
    var changes = 0;
    loc.addListener(() => changes++);
    await loc.useLanguageCode('de');
    expect(changes, 1);
    expect(loc.canDisplay('de'), isTrue);
    expect(loc.hasLoaded('de'), isFalse);
    await loc.useLanguageCode('en');
    await tester.pump(const Duration(seconds: 3));
    expect(loc.canDisplay('de'), isFalse);
    expect(loc.requestedCode, 'en');
    expect(reads, 1);
  });
  testWidgets(
    'English fallback retries German without persisting an incorrect language',
    (tester) async {
      final messenger = tester.binding.defaultBinaryMessenger;
      final loc = LocalizationService();
      var germanAvailable = false;
      final reads = <String>[];
      messenger.setMockMessageHandler('flutter/assets', (message) async {
        final path = utf8.decode(
          message!.buffer.asUint8List(
            message.offsetInBytes,
            message.lengthInBytes,
          ),
        );
        reads.add(path);
        final data = path.endsWith('en.json')
            ? '{"payment.history":"Transactions"}'
            : germanAvailable
            ? '{"payment.history":"Transaktionen"}'
            : '{}';
        return ByteData.sublistView(utf8.encode(data));
      });
      addTearDown(() {
        loc.dispose();
        messenger.setMockMessageHandler('flutter/assets', null);
        rootBundle.evict('assets/lang/en.json');
        rootBundle.evict('assets/lang/de.json');
      });
      await loc.useLanguageCode('de');
      expect(loc.requestedCode, 'de');
      expect(loc.activeCode, 'en');
      expect(loc.hasLoaded('de'), isFalse);
      expect(loc.canDisplay('de'), isTrue);
      expect(loc.t('payment.history'), 'Transactions');
      await tester.pump(const Duration(seconds: 1));
      expect(loc.canDisplay('de'), isTrue);
      germanAvailable = true;
      await tester.pump(const Duration(seconds: 2));
      expect(loc.hasLoaded('de'), isTrue);
      expect(loc.t('payment.history'), 'Transaktionen');
      await tester.pump(const Duration(seconds: 10));
      expect(reads.where((e) => e.endsWith('en.json')), hasLength(1));
      expect(reads.where((e) => e.endsWith('de.json')), hasLength(3));
    },
  );
  testWidgets(
    'catalog failure retries the selected language without restarting',
    (tester) async {
      final messenger = tester.binding.defaultBinaryMessenger;
      final loc = LocalizationService();
      var online = false;
      messenger.setMockMessageHandler('flutter/assets', (message) async {
        final path = utf8.decode(
          message!.buffer.asUint8List(
            message.offsetInBytes,
            message.lengthInBytes,
          ),
        );
        final values = !online
            ? '{}'
            : path.endsWith('en.json')
            ? '{"buttons.cancel":"Cancel"}'
            : '{"avatars.introTitle":"Bonjour"}';
        return ByteData.sublistView(utf8.encode(values));
      });
      addTearDown(() {
        loc.dispose();
        messenger.setMockMessageHandler('flutter/assets', null);
        rootBundle.evict('assets/lang/en.json');
        rootBundle.evict('assets/lang/fr.json');
      });
      await loc.useLanguageCode('fr');
      expect(loc.hasLoaded('fr'), isFalse);
      online = true;
      await tester.pump(const Duration(seconds: 1));
      expect(loc.hasLoaded('fr'), isTrue);
      expect(loc.t('avatars.introTitle'), 'Bonjour');
      expect(loc.t('buttons.cancel'), 'Cancel');
    },
  );

  for (final exit in ['button', 'system', 'account changed']) {
    testWidgets('language selection on return via $exit', (tester) async {
      final languages = _DelayedLanguage();
      await tester.pumpWidget(
        MultiProvider(
          providers: [
            ChangeNotifierProvider<LanguageService>.value(value: languages),
            ChangeNotifierProvider(create: (_) => LocalizationService()),
          ],
          child: MaterialApp(
            home: Builder(
              builder: (context) => Scaffold(
                body: TextButton(
                  onPressed: () => Navigator.of(context).push(
                    MaterialPageRoute<void>(
                      builder: (_) => const LanguageScreen(),
                    ),
                  ),
                  child: const Text('Open'),
                ),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('Open'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('العربية').first);
      await tester.pumpAndSettle();
      if (exit == 'account changed') languages.accountUid = 'another';
      if (exit == 'button') {
        await tester.tap(find.byIcon(Icons.arrow_back));
      } else {
        await tester.binding.handlePopRoute();
      }
      await tester.pumpAndSettle();
      expect(find.text('Open'), findsOneWidget);
      expect(languages.confirmation.isCompleted, isFalse);
      expect(languages.writes, exit == 'account changed' ? isEmpty : ['ar']);
      languages.confirmation.complete();
    });
  }
}
