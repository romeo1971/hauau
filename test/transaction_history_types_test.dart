import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/models/transaction_model.dart' as app;

void main() {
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
          'credits': 0,
        });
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
