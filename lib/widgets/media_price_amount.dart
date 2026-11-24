import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../services/localization_service.dart';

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
      '$symbol${amount.toStringAsFixed(2).replaceAll('.', ',')}',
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
