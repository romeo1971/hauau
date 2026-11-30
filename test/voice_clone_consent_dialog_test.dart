import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:sunriza26/services/localization_service.dart';
import 'package:sunriza26/widgets/legal/privacy.dart';
import 'package:sunriza26/widgets/voice_clone_consent_dialog.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final loc = LocalizationService();
  setUpAll(() => loc.useLanguageCode('de'));
  testWidgets(
    'a clone costs 10 credits and requires fresh consent for each order',
    (tester) async {
      bool? result;
      await tester.pumpWidget(
        ChangeNotifierProvider.value(
          value: loc,
          child: MaterialApp(
            routes: {'/legal-privacy': (_) => const PrivacyWidget()},
            home: Scaffold(
              body: Builder(
                builder: (ctx) => TextButton(
                  onPressed: () async {
                    result = await showDialog<bool>(
                      context: ctx,
                      builder: (_) => const VoiceCloneConsentDialog(
                        sampleName: 'Stimmprobe.m4a',
                      ),
                    );
                  },
                  child: const Text('Öffnen'),
                ),
              ),
            ),
          ),
        ),
      );
      Future<void> tap(String text) async {
        await tester.tap(find.text(text));
        await tester.pumpAndSettle();
      }

      FilledButton button() =>
          tester.widget<FilledButton>(find.byType(FilledButton));
      await tap('Öffnen');
      expect(find.text('Stimmprobe.m4a'), findsOneWidget);
      expect(find.text('10 Credits'), findsOneWidget);
      expect(
        find.textContaining('ausschließlich meine eigene Stimme'),
        findsOneWidget,
      );
      expect(button().onPressed, isNull);
      await tester.tap(find.byType(Checkbox));
      await tester.pumpAndSettle();
      await tap('Datenschutz');
      await tester.pageBack();
      await tester.pumpAndSettle();
      expect(button().onPressed, isNotNull);
      await tap('Abbrechen');
      expect(result, isFalse);
      await tap('Öffnen');
      expect(button().onPressed, isNull);
      await tester.tap(find.byType(Checkbox));
      await tester.pumpAndSettle();
      await tester.tap(find.byType(FilledButton));
      await tester.pumpAndSettle();
      expect(result, isTrue);
    },
  );
}
