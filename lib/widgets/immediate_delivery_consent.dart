import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../services/localization_service.dart';

class ImmediateDeliveryConsent extends StatelessWidget {
  final bool accepted;
  final ValueChanged<bool>? onChanged;
  final bool privateSale;
  final bool cart;
  const ImmediateDeliveryConsent(
    this.accepted,
    this.onChanged, {
    this.privateSale = false,
    this.cart = false,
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
        cart
            ? 'campaignShop.deliveryConsent'
            : privateSale
            ? 'seller.privateDeliveryConsent'
            : 'media.immediateDelivery',
      ),
    ),
  );
}
