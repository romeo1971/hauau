import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:sunriza26/models/hauau_legal_text.dart';
import 'package:sunriza26/services/localization_service.dart';
import 'package:sunriza26/widgets/legal/legal_static_page.dart';
import 'package:sunriza26/widgets/legal/privacy.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final labels = LocalizationService();
  setUpAll(() => labels.useLanguageCode('fr'));
  tearDownAll(labels.dispose);

  test('Existing account notice survives reopening a saved legal text', () {
    final appended = HauauLegalText.withRetention('Notice', labels.t);
    expect(appended, contains(labels.t('privacy.retentionTitle')));
    expect(HauauLegalText.withRetention(appended, labels.t), appended);
  });

  for (final page in [const PrivacyWidget(), const PrivacyPage()]) {
    testWidgets('Privacy disclosure appears once in ${page.runtimeType}', (
      tester,
    ) async {
      if (page is PrivacyPage) {
        await tester.runAsync(() => rootBundle.loadString(page.assetPath));
      }
      await tester.pumpWidget(
        ChangeNotifierProvider.value(
          value: labels,
          child: MaterialApp(home: page),
        ),
      );
      if (page is PrivacyPage) {
        await tester.runAsync(() => Future<void>.delayed(Duration.zero));
      }
      await tester.pumpAndSettle();
      expect(find.text(labels.t('privacy')), findsOneWidget);
      final text = tester
          .widget<SelectableText>(find.byType(SelectableText))
          .data!;
      var index = text.indexOf('7. Empfänger');
      expect(index, isNonNegative);
      for (final key in HauauLegalText.retentionKeys) {
        final value = labels.t(key);
        expect(value, isNot(key));
        expect(value.allMatches(text), hasLength(1));
        expect(text.indexOf(value), greaterThan(index));
        index = text.indexOf(value);
      }
      expect(text.indexOf('8. Deine Rechte'), greaterThan(index));
      expect(text, isNot(contains('Kontolöschung und Aufbewahrung')));
      expect(text, isNot(contains('privacy.retention')));
    });
  }
}
