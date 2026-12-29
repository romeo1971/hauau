import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../models/media_models.dart';
import '../models/media_money.dart';
import '../services/localization_service.dart';

// Keep in sync with mediaMinimumFeeCents in functions/src/marketWallet.ts.
// The server still calculates the actual fee once per seller and basket.
const minimumCreditCommission = 7;

int? effectiveMediaCredits(AvatarMedia media, Map? standard) {
  final price = media.resolvePrice(standard);
  return mediaPriceCredits(
    price.amount,
    price.currency,
    media.creditPriceEurCents,
  );
}

bool creditSaleLosesMoney(int? credits) =>
    credits != null && credits > 0 && credits < minimumCreditCommission;

Future<bool> confirmCreditLoss(
  BuildContext context,
  Iterable<int?> prices,
) async {
  final losses =
      prices.whereType<int>().where(creditSaleLosesMoney).toSet().toList()
        ..sort();
  if (losses.isEmpty) return true;
  final loc = context.read<LocalizationService>();
  return await showDialog<bool>(
        context: context,
        builder: (dialog) => AlertDialog(
          scrollable: true,
          title: Text(loc.t('gallery.price.lossTitle')),
          content: Text(
            [
              loc.t(
                'gallery.price.lossMinimum',
                params: {'minimum': '$minimumCreditCommission'},
              ),
              for (final credits in losses)
                loc.t(
                  'gallery.price.lossAmount',
                  params: {
                    'price': '$credits',
                    'loss': '${minimumCreditCommission - credits}',
                  },
                ),
              loc.t('gallery.price.lossBalance'),
            ].join('\n\n'),
          ),
          actions: [
            TextButton(
              autofocus: true,
              onPressed: () => Navigator.pop(dialog, false),
              child: Text(loc.t('buttons.cancel')),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(dialog, true),
              child: Text(loc.t('gallery.price.acceptLoss')),
            ),
          ],
        ),
      ) ??
      false;
}
