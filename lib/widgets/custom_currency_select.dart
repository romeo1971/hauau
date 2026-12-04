import 'package:flutter/material.dart';
import '../models/media_money.dart';

/// CustomCurrencySelect - Mini Dropdown für Währungsauswahl
class CustomCurrencySelect extends StatelessWidget {
  final String value;
  final void Function(String?) onChanged;

  const CustomCurrencySelect({
    super.key,
    required this.value,
    required this.onChanged,
  });

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: value.length > 1 ? 64 : 36,
      height: 28,
      child: Align(
        alignment: Alignment.center,
        child: DropdownButtonHideUnderline(
          child: DropdownButton<String>(
            isExpanded: true,
            value: supportedMediaCurrency(value)
                ? mediaCurrencySymbol(value)
                : null,
            hint: Text(value),
            items: const [
              DropdownMenuItem(value: '€', child: Text('€')),
              DropdownMenuItem(value: r'$', child: Text(r'$')),
            ],
            onChanged: onChanged,
            style: const TextStyle(
              color: Colors.white,
              fontSize: 14,
              fontWeight: FontWeight.normal,
              height: 1.0,
              letterSpacing: 0,
            ),
            dropdownColor: const Color(0xFF2A2A2A),
            icon: const Icon(
              Icons.arrow_drop_down,
              size: 14,
              color: Colors.white70,
            ),
            isDense: true,
            alignment: Alignment.center,
          ),
        ),
      ),
    );
  }
}
