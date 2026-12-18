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

bool supportedMediaCurrency(String? currency) =>
    const {'eur', 'usd'}.contains(mediaCurrencyCode(currency));

bool validGlobalPriceChange(Map<String, dynamic> change, String currency) =>
    supportedMediaCurrency(currency) ||
    change.isEmpty ||
    (change.length == 1 && change['enabled'] == false);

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

bool requiresLicensedCardPayment(Map<String, dynamic>? occurrence) =>
    occurrence?['licensedDownload'] == true ||
    occurrence?['musicTdmReserved'] == true;

bool mediaCardAvailable(
  num price,
  String? currency, {
  bool licensedMusic = false,
  bool campaign = false,
}) {
  final cents = mediaPriceCents(price);
  final minimum =
      (licensedMusic || campaign) && mediaCurrencyCode(currency) == 'eur'
      ? 50
      : 200;
  return supportedMediaCurrency(currency) && cents >= minimum;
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
  if (!supportedMediaCurrency(currency)) return null;
  if (price == 0) return 0;
  return readCreditPriceEurCents(creditPriceEurCents) ??
      (mediaCurrencyCode(currency) == 'eur' ? mediaPriceCents(price) : null);
}

int walletCredits(Map<String, dynamic> data, [String field = 'credits']) {
  final value = (data[field] as num?)?.toInt() ?? 0;
  if (data['walletVersion'] == 2) return value;
  return value * 10 + ((data['${field}Remainder'] as num?)?.toInt() ?? 0);
}
