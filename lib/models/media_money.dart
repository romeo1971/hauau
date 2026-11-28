String mediaCurrencyCode(String? value) {
  final code = (value ?? '').trim().toUpperCase();
  return switch (code) {
    '' || '€' || 'EUR' => 'eur',
    r'$' || r'US$' || 'USD' => 'usd',
    '£' || 'GBP' => 'gbp',
    '¥' || 'JPY' => 'jpy',
    _ => code.toLowerCase(),
  };
}

String mediaCurrencySymbol(String? value) => switch (mediaCurrencyCode(value)) {
  'eur' => '€',
  'usd' => r'$',
  'gbp' => '£',
  'jpy' => '¥',
  final other => other.toUpperCase(),
};

int mediaPriceCents(num price) => (price * 100).round();

Map<String, dynamic> changedGlobalPriceFields(
  Map? previouslyShown, {
  required bool enabled,
  required double amount,
  required String currency,
}) => {
  if (enabled != (previouslyShown?['enabled'] == true)) 'enabled': enabled,
  if (amount != (previouslyShown?['price'] ?? 0)) 'price': amount,
  if (currency != mediaCurrencySymbol(previouslyShown?['currency'] as String?))
    'currency': currency,
};

/// Empty input and a lone decimal separator are the owner's zero-price shorthand.
double? parseMediaPrice(String text) {
  final normalized = text.trim().replaceAll(',', '.');
  if (normalized.isEmpty || normalized == '.') return 0.0;
  final amount = double.tryParse(normalized);
  if (amount == null || !amount.isFinite || amount < 0) return null;
  const maxSafeCents = 9007199254740991;
  return (amount * 100).roundToDouble() <= maxSafeCents ? amount : null;
}

bool mediaCardAvailable(num price, String? currency) {
  final cents = mediaPriceCents(price);
  return cents >= 200 &&
      (mediaCurrencyCode(currency) != 'jpy' || cents % 100 == 0);
}

int? readCreditPriceEurCents(Object? value) {
  if (value is! num ||
      !value.isFinite ||
      value <= 0 ||
      value > 9007199254740991 ||
      value != value.truncateToDouble()) {
    return null;
  }
  return value.toInt();
}

int? mediaPriceCredits(
  num price,
  String? currency, [
  int? creditPriceEurCents,
]) {
  if (price == 0) return 0;
  return readCreditPriceEurCents(creditPriceEurCents) ??
      (mediaCurrencyCode(currency) == 'eur' ? mediaPriceCents(price) : null);
}

int walletCredits(Map<String, dynamic> data, [String field = 'credits']) {
  final value = (data[field] as num?)?.toInt() ?? 0;
  if (data['walletVersion'] == 2) return value;
  return value * 10 + ((data['${field}Remainder'] as num?)?.toInt() ?? 0);
}
