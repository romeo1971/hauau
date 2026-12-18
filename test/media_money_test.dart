@TestOn('vm')
library;

import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/models/media_money.dart';

void main() {
  test(
    'an open global price form cannot overwrite untouched sibling fields',
    () {
      const shown = {'price': 2, 'currency': 'USD', 'enabled': true};
      final current = {...shown, 'currency': 'EUR', 'enabled': false};
      final amountOnly = changedGlobalPriceFields(
        shown,
        enabled: true,
        amount: 0,
        currency: r'$',
      );
      expect(
        {...current, ...amountOnly},
        {'price': 0, 'currency': 'EUR', 'enabled': false},
      );
      expect(
        changedGlobalPriceFields(
          shown,
          enabled: false,
          amount: 2,
          currency: r'$',
        ),
        {'enabled': false},
      );
      expect(
        changedGlobalPriceFields(
          shown,
          enabled: true,
          amount: 2,
          currency: '€',
        ),
        {'currency': '€'},
      );
      expect(
        changedGlobalPriceFields(
          null,
          enabled: false,
          amount: 0,
          currency: '€',
        ),
        isEmpty,
      );
    },
  );
  test(
    'global and individual fields accept the same zero forms and bounds',
    () {
      for (final zero in ['', ',', '.', '0', '0,00']) {
        expect(parseMediaPrice(zero), 0);
      }
      expect(parseMediaPrice('1,75'), 1.75);
      for (final invalid in ['-1', 'NaN', 'Infinity', '90071992547410']) {
        expect(parseMediaPrice(invalid), isNull);
      }
    },
  );
  test('Media prices follow the shared credit and currency examples', () {
    final cases =
        jsonDecode(File('test/media_money_cases.json').readAsStringSync())
            as List;
    for (final row in cases) {
      expect(
        mediaPriceCredits(
          row['amount'],
          row['input'],
          row['creditPriceEurCents'],
        ),
        row['credits'],
      );
      expect(mediaCurrencyCode(row['input']), row['code']);
      expect(mediaCurrencySymbol(row['input']), row['symbol']);
    }
    expect(mediaCardAvailable(1.99, 'EUR'), isFalse);
    expect(mediaCardAvailable(.50, 'EUR', campaign: true), isTrue);
    expect(mediaCardAvailable(.49, 'EUR', campaign: true), isFalse);
    expect(mediaCardAvailable(.50, 'USD', campaign: true), isFalse);
    expect(mediaCardAvailable(1.44, 'EUR', licensedMusic: true), isTrue);
    expect(mediaCardAvailable(0.50, 'EUR', licensedMusic: true), isTrue);
    expect(mediaCardAvailable(0.49, 'EUR', licensedMusic: true), isFalse);
    expect(mediaCardAvailable(1.44, 'USD', licensedMusic: true), isFalse);
    expect(mediaCardAvailable(2, 'USD'), isTrue);
    expect(mediaCardAvailable(2.55, '¥'), isFalse);
    expect(mediaCardAvailable(3, 'JPY'), isFalse);
    expect(mediaCardAvailable(10, 'CHF'), isFalse);
    expect(mediaPriceCredits(0, 'JPY'), isNull);
    expect(mediaPriceCredits(0, null), 0);
  });
  test('an old standard can be disabled or migrated independently', () {
    expect(validGlobalPriceChange({}, 'GBP'), isTrue);
    expect(validGlobalPriceChange({'enabled': false}, 'GBP'), isTrue);
    expect(
      validGlobalPriceChange({'enabled': false, 'price': 3}, 'GBP'),
      isFalse,
    );
    expect(validGlobalPriceChange({'enabled': true}, 'GBP'), isFalse);
    expect(validGlobalPriceChange({'price': 1}, 'GBP'), isFalse);
    expect(
      validGlobalPriceChange({'price': 1, 'currency': r'$'}, r'$'),
      isTrue,
    );
  });
}
