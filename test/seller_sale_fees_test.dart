import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import 'package:sunriza26/models/earnings_model.dart';
import 'package:sunriza26/screens/seller_sales_screen.dart';
import 'package:sunriza26/services/localization_service.dart';

void main() {
  testWidgets(
    'sale shows the charged cents and discloses each rounding amount on demand, including after a refund',
    (tester) async {
      final locale = LocalizationService();
      await tester.runAsync(() => locale.useLanguageCode('de'));
      final euro = NumberFormat.simpleCurrency(locale: 'de', name: 'EUR');
      final fixture = <String, dynamic>{
        'sellerId': 'artist',
        'buyerId': 'buyer',
        'avatarId': 'avatar',
        'mediaId': 'track',
        'amount': 1.44,
        'sellerEarnings': 0.85,
        'platformFee': 0.15,
        'stripeFeeCents': 31,
        'licenseReserveCents': 13,
        'commissionExactMicros': 144000,
        'licenseLiabilityMicros': 124025,
        'licenseRoundingMicros': 5975,
        'commissionRoundingMicros': 6000,
        'roundingRevenueMicros': 11975,
        'payoutMethod': 'stripe_direct',
        'createdAt': Timestamp(1000, 0),
      };
      Future<void> show() => tester.pumpWidget(
        ChangeNotifierProvider.value(
          value: locale,
          child: MaterialApp(
            home: Scaffold(
              body: ListView(
                children: [
                  SellerSaleCard(
                    sale: Sale.fromMap('sale', fixture),
                    avatarName: 'Artist',
                  ),
                ],
              ),
            ),
          ),
        ),
      );
      void checkRow(String label, String amount) {
        final row = find
            .ancestor(of: find.text(label), matching: find.byType(Row))
            .first;
        expect(
          find.descendant(of: row, matching: find.text(amount)),
          findsOneWidget,
        );
      }

      await show();
      checkRow('hauau', euro.format(-0.15));
      checkRow(locale.t('wallet.musicLicenseRounded'), euro.format(-0.13));
      checkRow(locale.t('wallet.processingFee'), euro.format(-0.31));
      checkRow(locale.t('wallet.net'), euro.format(0.85));
      expect(find.text('GEMA'), findsNothing);
      await tester.tap(find.text(locale.t('wallet.feeDetails')));
      await tester.pumpAndSettle();
      expect(find.textContaining('0,144'), findsOneWidget);
      expect(find.textContaining('0,124025'), findsOneWidget);
      expect(find.text('GEMA'), findsOneWidget);
      fixture['licenseSocieties'] = ['ASCAP', 'AKM'];
      await show();
      await tester.pumpAndSettle();
      expect(find.text('ASCAP, AKM'), findsOneWidget);
      expect(find.text('GEMA'), findsNothing);
      expect(find.textContaining('0,006'), findsOneWidget);
      expect(find.textContaining('0,005975'), findsOneWidget);
      await tester.tap(find.text(locale.t('wallet.feeDetails')));
      await tester.pumpAndSettle();
      fixture.addAll({
        'reversedGrossCents': 144,
        'adjustedPlatformFeeCents': 0,
        'adjustedCommissionExactMicros': 0,
        'adjustedCommissionRoundingMicros': 0,
        'adjustedLicenseReserveCents': 13,
        'sellerEarnings': -0.44,
      });
      await show();
      await tester.pumpAndSettle();
      checkRow('hauau', euro.format(0));
      checkRow(locale.t('wallet.reversal'), euro.format(-1.44));
      checkRow(locale.t('wallet.musicLicenseRounded'), euro.format(-0.13));
      checkRow(locale.t('wallet.net'), euro.format(-0.44));
      fixture.addAll({
        'payoutMethod': 'stripe_connect',
        'transferStatus': 'pending',
        'availableAt': DateTime(2026, 12, 19, 12).millisecondsSinceEpoch,
        'merchantTaxCents': 64,
        'transferredCents': 0,
        'sellerEarnings': 2.65,
        'reversedGrossCents': 0,
      });
      await show();
      await tester.pumpAndSettle();
      checkRow(locale.t('wallet.net'), euro.format(2.65));
      checkRow(locale.t('wallet.sent'), euro.format(0));
      checkRow(locale.t('wallet.merchantVat'), euro.format(-0.64));
      expect(find.textContaining('19.12.2026 12:00'), findsOneWidget);
    },
  );
}
