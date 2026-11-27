import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../services/localization_service.dart';

class ImmediateDeliveryConsent extends StatelessWidget {
  final bool accepted;
  final ValueChanged<bool>? onChanged;
  final bool privateSale;
  const ImmediateDeliveryConsent(
    this.accepted,
    this.onChanged, {
    this.privateSale = false,
    super.key,
  });
  @override
  Widget build(BuildContext context) => CheckboxListTile(
    controlAffinity: ListTileControlAffinity.leading,
    contentPadding: EdgeInsets.zero,
    value: accepted,
    onChanged: onChanged == null ? null : (value) => onChanged!(value == true),
    title: Text(
      context.watch<LocalizationService>().t(
        privateSale
            ? 'seller.privateDeliveryConsent'
            : 'media.immediateDelivery',
      ),
    ),
  );
}
