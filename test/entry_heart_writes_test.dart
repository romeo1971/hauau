import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/services/entry_heart_writes.dart';

void main() {
  const member = (project: 'dev', uid: 'member', login: 1);
  const nextLogin = (project: 'dev', uid: 'member', login: 2);

  test(
    'an early entry-heart click and its handoff share one acknowledgement',
    () async {
      final hearts = EntryHeartWrites();
      final ack = Completer<void>();
      final writes = <bool>[], confirmed = <bool>[];
      Future<void> click(bool liked) => hearts.set(
        member,
        'avatar',
        liked,
        save: (target) {
          writes.add(target);
          return ack.future;
        },
        onConfirmed: confirmed.add,
      );
      final first = click(true);
      final replay = click(true);
      expect(identical(first, replay), isTrue);
      expect(hearts.pending(member, 'avatar'), isTrue);
      expect(hearts.pending(member, 'other-avatar'), isNull);
      expect(hearts.pending(nextLogin, 'avatar'), isNull);
      expect(writes, [true]);
      expect(confirmed, isEmpty);
      ack.complete();
      await replay;
      expect(confirmed, [true]);
      expect(hearts.pending(member, 'avatar'), isNull);
    },
  );

  test('a late acknowledgement cannot undo a newer confirmed change', () async {
    final hearts = EntryHeartWrites();
    final ack = Completer<void>();
    var displayed = false;
    final click = hearts.set(
      member,
      'a',
      true,
      save: (_) => ack.future,
      onConfirmed: (value) => displayed = value,
    );
    for (final value in [true, false]) {
      displayed = value;
      hearts.observe(member, 'a', value);
    }
    ack.complete();
    await click;
    expect(displayed, isFalse);
    expect(hearts.pending(member, 'a'), isNull);
  });

  test(
    'a failed click reports the real error, unlocks and allows retry',
    () async {
      final hearts = EntryHeartWrites();
      final failure = StateError('permission-denied');
      final confirmed = <bool>[];
      final ack = Completer<void>();
      final save = hearts.set(
        member,
        'a',
        false,
        save: (_) => ack.future,
        onConfirmed: confirmed.add,
      );
      expect(hearts.pending(member, 'a'), isFalse);
      final rejected = expectLater(save, throwsA(same(failure)));
      ack.completeError(failure);
      await rejected;
      expect(hearts.pending(member, 'a'), isNull);
      expect(confirmed, isEmpty);
      await hearts.set(
        member,
        'a',
        false,
        save: (_) async {},
        onConfirmed: confirmed.add,
      );
      expect(confirmed, [false]);
    },
  );
}
