import 'dart:async';

import 'package:flutter/material.dart';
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
