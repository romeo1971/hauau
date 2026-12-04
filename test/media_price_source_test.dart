import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/models/media_models.dart';

void main() {
  test('sale rights follow the current seller and persisted file receipt', () {
    final stored = {
      'rightsMode': 'paid',
      'rightsUid': 'seller',
      'rightsAt': Timestamp(1, 0),
      'rightsReceipt': 'receipt',
    };
    final media = AvatarMedia.fromMap(stored);
    expect(media.hasSaleRightsFor('seller'), isTrue);
    expect(media.hasSaleRightsFor('new-seller'), isFalse);
    expect(media.hasSaleRightsFor(null), isFalse);
    final reopened = AvatarMedia.fromMap(media.withCovers([]).toMap());
    expect(reopened.hasSaleRightsFor('seller'), isTrue);
    final suspended = AvatarMedia.fromMap({...stored, 'saleSuspended': true});
    expect(
      AvatarMedia.fromMap(suspended.toMap()).hasSaleRightsFor('seller'),
      isFalse,
    );
    expect(
      AvatarMedia.fromMap({
        ...stored,
        'rightsReceipt': null,
      }).hasSaleRightsFor('seller'),
      isFalse,
    );
  });

  test('one physical ID can represent different server-stamped media', () {
    final legacy = {
      'id': 'logical',
      'type': 'image',
      'createdAt': 5,
      'url': 'same',
    };
    AvatarMedia row(Timestamp? stamp) => AvatarMedia.fromMap({
      ...legacy,
      'mediaCreatedAt': ?stamp,
    }, documentId: 'same-slot');
    final a = row(Timestamp(1, 1000));
    final b = row(Timestamp(1, 2000));
    expect(a.isSamePriceSource(b), isFalse);
    expect(a.isSamePriceSource(row(null)), isFalse);
    expect(
      a.isSamePriceSource(
        AvatarMedia.fromMap(a.toMap(), documentId: 'same-slot'),
      ),
      isTrue,
    );
  });
  const individual = {'price': 2, 'currency': 'USD'};
  const global = {'price': 7, 'currency': 'EUR', 'enabled': true};
  final disabled = {...global, 'enabled': false};

  for (final type in AvatarMediaType.values) {
    test(
      '${type.name} retains the individual amount and currency when switching sources',
      () {
        final data = {'type': type.name, ...individual, 'useGlobalPrice': true};
        final active = AvatarMedia.fromMap(
          data,
          globalPricing: {type.name: global},
        );
        expect(active.price, 7);
        expect(active.currency, 'EUR');
        expect(active.resolvedPrice?.source, MediaPriceSource.global);
        final stored = active.toMap();
        expect(stored['price'], 2);
        expect(stored['currency'], 'USD');
        final inactive = AvatarMedia.fromMap(
          stored,
          globalPricing: {type.name: disabled},
        );
        expect(inactive.price, 2);
        expect(inactive.currency, 'USD');
        expect(inactive.resolvedPrice?.source, MediaPriceSource.individual);
        expect(inactive.resolvePrice(global), active.resolvedPrice);
      },
    );
  }

  test('legacy, equal and zero individual prices keep their source', () {
    for (final amount in [0, 2, 7]) {
      final media = AvatarMedia.fromMap({'type': 'audio', 'price': amount});
      expect(media.resolvePrice(global).source, MediaPriceSource.individual);
      expect(media.resolvePrice(disabled).amount, amount);
    }
  });

  test('an unpriced file inherits only an active standard', () {
    final media = AvatarMedia.fromMap({'type': 'audio'});
    expect(media.resolvePrice(global).amount, 7);
    expect(media.resolvePrice(disabled).source, MediaPriceSource.unset);
    expect(media.resolvePrice(null).source, MediaPriceSource.unset);
  });

  test('explicitly free files stay free with either selection', () {
    final media = AvatarMedia.fromMap({
      ...individual,
      'isFree': true,
      'useGlobalPrice': true,
    });
    expect(media.resolvePrice(global).source, MediaPriceSource.free);
    expect(media.resolvePrice(disabled).amount, 0);
  });
}
