import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:intl/intl.dart' show NumberFormat;
import '../models/media_money.dart';

import '../services/localization_service.dart';

String localizedMediaAmount(
  num amount,
  String? currency,
  LocalizationService loc,
) => NumberFormat.currency(
  locale: NumberFormat.localeExists(loc.activeCode) ? loc.activeCode : 'en',
  symbol: mediaCurrencySymbol(currency),
  decimalDigits: 2,
).format(amount);

String mediaPriceAmountText(double amount, String symbol) =>
    '$symbol${amount.toStringAsFixed(2).replaceAll('.', ',')}';

/// The two-track example uses the illustrative German standard EEA card rate.
/// Settlement uses the actual fee from Stripe's balance transaction.
class SellerFeeExample extends StatelessWidget {
  const SellerFeeExample({super.key});

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    final locale = NumberFormat.localeExists(loc.activeCode)
        ? loc.activeCode
        : 'en';
    final number = NumberFormat('0.####', locale);
    String eur(num amount, int digits) => NumberFormat.currency(
      locale: locale,
      symbol: '€',
      decimalDigits: digits,
    ).format(amount);

    const grossCents = 238;
    const commissionCents = 24;
    const licenceCents = 21;
    const variableBasisPoints = 150;
    const fixedCents = 25;
    const exactFee =
        (grossCents * variableBasisPoints + fixedCents * 10000) / 1000000;
    final stripeCents = (exactFee * 100).round();
    final netCents = grossCents - commissionCents - licenceCents - stripeCents;
    const detail = TextStyle(fontSize: 10, height: 1.4, color: Colors.white70);
    return ExpansionTile(
      tilePadding: EdgeInsets.zero,
      childrenPadding: const EdgeInsets.only(bottom: 8),
      expandedCrossAxisAlignment: CrossAxisAlignment.stretch,
      dense: true,
      visualDensity: VisualDensity.compact,
      minTileHeight: 40,
      shape: const Border(),
      collapsedShape: const Border(),
      title: Text(
        loc.t('wallet.feeDetails'),
        style: const TextStyle(
          fontSize: 10,
          color: Color(0xFFBDBDBD),
          fontWeight: FontWeight.normal,
        ),
      ),
      subtitle: Text(loc.t('seller.internationalCardFees'), style: detail),
      children: [
        Text(loc.t('seller.feeExample').replaceAll(' · ', '\n'), style: detail),
        const SizedBox(height: 6),
        Text(loc.t('seller.singleCardExample'), style: detail),
        Text(
          'Stripe · ${number.format(variableBasisPoints / 100)} % × ${eur(grossCents / 100, 2)} + ${eur(fixedCents / 100, 2)} = ${eur(exactFee, 4)} → ${eur(stripeCents / 100, 2)}',
          style: detail,
        ),
        const Divider(),
        Text(
          '${loc.t('wallet.net')} · ${eur(netCents / 100, 2)}',
          style: const TextStyle(fontSize: 11, fontWeight: FontWeight.normal),
        ),
      ],
    );
  }
}

class MediaPriceAmount extends StatelessWidget {
  const MediaPriceAmount({
    super.key,
    required this.amount,
    required this.symbol,
    required this.isGlobal,
  });

  final double amount;
  final String symbol;
  final bool isGlobal;

  @override
  Widget build(BuildContext context) {
    final price = Text(
      mediaPriceAmountText(amount, symbol),
      style: const TextStyle(
        color: Colors.white,
        fontSize: 13,
        fontWeight: FontWeight.w600,
      ),
    );
    if (!isGlobal) return price;

    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        price,
        Text(
          context.watch<LocalizationService>().t('gallery.price.global'),
          style: const TextStyle(color: Colors.white70, fontSize: 8, height: 1),
        ),
      ],
    );
  }
}
