import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/services/feed_hero_lookahead.dart';

void main() {
  test('Home includes public non-favorites across the next directory page', () {
    final rows = [
      'current',
      'favorite',
      'public-b',
      'public-c',
      'public-d',
      'public-e',
      'public-f',
    ];
    expect(upcomingFeedHeroes(rows, 0), rows.sublist(1, 6));
    expect(upcomingFeedHeroes(rows, 1), rows.sublist(2));
    expect(upcomingFeedHeroes(rows, 5), ['public-f']);
    expect(upcomingFeedHeroes(rows, 6), isEmpty);
    expect(upcomingFeedHeroes(rows, -1), isEmpty);
  });

  test(
    'overlap reuses pending work and a mode or access change cancels stale work',
    () async {
      final window = FeedHeroWindow<(String, bool)>();
      final started = <(String, bool)>[],
          loaded = <(String, bool)>[],
          released = <(String, bool)>[];
      final gate = Completer<void>();
      Future<void> warm((String, bool) key, FeedHeroLease lease) async {
        started.add(key);
        await gate.future;
        if (!lease.active) return;
        loaded.add(key);
        lease.onRelease = () => released.add(key);
      }

      window.update([
        ('public', false),
        ('private', true),
        ('third', false),
      ], warm);
      window.update([('public', true), ('third', false)], warm);
      gate.complete();
      await Future<void>.delayed(Duration.zero);
      expect(started.where((key) => key.$1 == 'third').length, 1);
      expect(loaded, unorderedEquals([('public', true), ('third', false)]));
      window.clear();
      expect(released, unorderedEquals(loaded));
    },
  );
}
