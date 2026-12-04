import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:sunriza26/services/localization_service.dart';
import 'package:sunriza26/widgets/seller_disclosure.dart';
import 'package:sunriza26/widgets/immediate_delivery_consent.dart';

void main() {
  testWidgets(
    'private and commercial offers show the corresponding identity and delivery agreement',
    (tester) async {
      final loc = LocalizationService();
      await tester.runAsync(() => loc.useLanguageCode('de'));
      Future<void> show(Map<String, dynamic> party) => tester.pumpWidget(
        ChangeNotifierProvider.value(
          value: loc,
          child: MaterialApp(
            home: Scaffold(
              body: Column(
                children: [
                  SellerOfferDetails(party),
                  ImmediateDeliveryConsent(
                    false,
                    (_) {},
                    privateSale: party['kind'] == 'private',
                  ),
                ],
              ),
            ),
          ),
        ),
      );
      await show({
        'kind': 'private',
        'name': 'Eva',
        'email': 'privat@example.invalid',
      });
      expect(find.textContaining('Eva · Privatverkauf'), findsOneWidget);
      expect(find.textContaining('privat@example.invalid'), findsNothing);
      expect(find.text(loc.t('seller.privateConsumerNotice')), findsOneWidget);
      expect(find.text(loc.t('seller.privateDeliveryConsent')), findsOneWidget);
      await show({
        'kind': 'trader',
        'name': 'Demo Musik',
        'street': 'Ring 1',
        'postalCode': '53111',
        'city': 'Bonn',
        'country': 'DE',
        'phone': '+49000',
        'email': 'kontakt@example.invalid',
      });
      expect(
        find.textContaining('Demo Musik · Gewerblicher Verkauf'),
        findsOneWidget,
      );
      expect(find.textContaining('kontakt@example.invalid'), findsOneWidget);
      expect(find.text(loc.t('seller.privateConsumerNotice')), findsNothing);
      expect(find.text(loc.t('media.immediateDelivery')), findsOneWidget);
    },
  );
}
