import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/models/transaction_model.dart' as app;

void main() {
  test(
    'transaction history keeps buyer, seller and duplicate payments distinct',
    () {
      const types = {
        'credit_earned': app.TransactionType.creditEarned,
        'credit_spent': app.TransactionType.creditSpent,
        'media_purchase': app.TransactionType.mediaPurchase,
        'media_purchase_duplicate': app.TransactionType.duplicateMediaPayment,
        'credit_purchase': app.TransactionType.creditPurchase,
      };
      final base = {
        'userId': 'local',
        'createdAt': Timestamp.fromMillisecondsSinceEpoch(1),
      };
      for (final entry in types.entries) {
        final row = app.Transaction.fromMap('sample', {
          ...base,
          'type': entry.key,
        });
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
