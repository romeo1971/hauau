import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/models/transaction_model.dart' as app;

void main() {
  test('service refund records gross credits and the actual wallet change', () {
    for (final offset in [null, 0, 100, 250]) {
      for (final cents in [true, false]) {
        final row = app.Transaction.fromMap('refund', {
          'userId': 'local',
          'type': 'service_refund',
          'credits': cents ? 250 : 25,
          if (cents) 'creditUnit': 'cent',
          'debtOffsetCents': ?offset,
          'createdAt': Timestamp.fromMillisecondsSinceEpoch(1),
        });
        expect(row.credits, 250);
        expect(row.creditDelta, 250 - (offset ?? 0));
        expect(row.toMap()['debtOffsetCents'], offset);
        expect(row.toMap()['credits'], 250);
      }
    }
  });
  test(
    'transaction history preserves currencies and normalized JPY amounts',
    () {
      for (final entry in const {
        'EUR': '120.00 €',
        'usd': r'120.00 $',
        'chf': '120.00 CHF',
        'GBP': '120.00 GBP',
        '£': '120.00 GBP',
        'jpy': '120 JPY',
        '¥': '120 JPY',
        'cad': '120.00 CAD',
      }.entries) {
        final row = app.Transaction.fromMap('archive', {
          'userId': 'local',
          'type': 'media_purchase',
          'currency': entry.key,
          'amount': 12000,
          'createdAt': Timestamp.fromMillisecondsSinceEpoch(1),
        });
        expect(row.formattedAmount, entry.value);
        expect(row.toMap()['currency'], entry.key);
      }
    },
  );
  test(
    'transaction history keeps buyer, seller and duplicate payments distinct',
    () {
      const types = {
        'credit_earned': app.TransactionType.creditEarned,
        'media_direct_sale': app.TransactionType.mediaDirectSale,
        'media_connect_sale': app.TransactionType.mediaConnectSale,
        'media_direct_adjustment': app.TransactionType.mediaDirectAdjustment,
        'media_connect_adjustment': app.TransactionType.mediaConnectAdjustment,
        'credit_spent': app.TransactionType.creditSpent,
        'service_spent': app.TransactionType.creditSpent,
        'service_refund': app.TransactionType.creditEarned,
        'media_purchase': app.TransactionType.mediaPurchase,
        'media_purchase_refund': app.TransactionType.mediaPurchase,
        'media_purchase_duplicate': app.TransactionType.duplicateMediaPayment,
        'credit_purchase': app.TransactionType.creditPurchase,
      };
      final base = {
        'userId': 'local',
        'createdAt': Timestamp.fromMillisecondsSinceEpoch(1),
      };
      for (final status in ['refunded', 'refund_review']) {
        final row = app.Transaction.fromMap('package', {
          ...base,
          'type': 'credit_purchase',
          'status': 'completed',
          'packageRefundStatus': status,
          'invoiceNumber': 'original',
        });
        expect(row.hasPurchaseInvoice, isTrue);
        expect(row.status, status);
      }
      for (final entry in types.entries) {
        final row = app.Transaction.fromMap('sample', {
          ...base,
          'type': entry.key,
          if (entry.key.endsWith('_sale')) 'grossCents': 120,
          if (entry.key.endsWith('_adjustment')) 'sellerAdjustmentCents': -7,
          'credits': entry.key.startsWith('service_') ? 8 : 0,
          'creditUnit': 'cent',
        });
        if (entry.key.startsWith('service_')) {
          expect(row.creditDelta, entry.key == 'service_spent' ? -8 : 8);
        }
        if (entry.key.endsWith('_sale') || entry.key.endsWith('_adjustment')) {
          expect(row.creditDelta, isNull);
          expect(
            row.titleKey,
            entry.key.endsWith('_sale') ? 'wallet.gross' : 'wallet.adjustment',
          );
          expect(
            row.toMap()[entry.key.endsWith('_sale')
                ? 'grossCents'
                : 'sellerAdjustmentCents'],
            entry.key.endsWith('_sale') ? 120 : -7,
          );
        }
        expect(row.type, entry.value);
        expect(row.toMap()['type'], entry.key);
        expect(row.typeDescription, isNotEmpty);
      }
      expect(
        app.Transaction.fromMap('legacy', base).type,
        app.TransactionType.creditPurchase,
      );
    },
  );
}
