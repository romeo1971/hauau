import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/services/favorite_access_window.dart';

void main() {
  test('long denied runs advance both ways with bounded live readers', () {
    final order = [
      'left',
      for (var i = 0; i < 80; i++) 'before$i',
      'current',
      for (var i = 0; i < 120; i++) 'after$i',
      'right',
    ];
    final fixture = _Visit(order, {
      'left': 'granted',
      'current': 'granted',
      'right': 'granted',
    });
    final first = fixture.select('current');
    expect(first.reachable, ['current']);
    expect(first.reachesStart, isFalse);
    final ready = fixture.settle('current');
    expect(ready.reachable, ['left', 'current', 'right']);
    expect(ready.reachesStart, isTrue);
    expect(fixture.peak, lessThanOrEqualTo(2 * favoriteAccessLookahead + 1));
    expect(fixture.live.keys, unorderedEquals(['left', 'current', 'right']));

    fixture.states['before50'] = 'granted';
    fixture.live['current'] = 'blocked';
    fixture.states['current'] = 'blocked';
    final reverse = fixture.select('right');
    expect(reverse.reachable, ['right']);
    expect(reverse.reachesStart, isFalse);
    final returned = fixture.settle('right');
    expect(returned.reachable, ['left', 'before50', 'right']);
    expect(returned.reachable, isNot(contains('current')));
    expect(fixture.reads['before50'], 2);
  });

  test('a distant old grant does not authorize the return swipe', () {
    final order = [for (var i = 0; i < 40; i++) 'avatar$i'];
    final fixture = _Visit(order, {for (final id in order) id: 'granted'});
    expect(fixture.settle('avatar0').reachable, order.take(6));
    fixture.settle('avatar22');
    expect(fixture.live.containsKey('avatar2'), isFalse);
    fixture.states['avatar2'] = 'password';
    final initial = fixture.select('avatar0');
    expect(initial.reachable, ['avatar0']);
    expect(fixture.settle('avatar0').reachable, [
      'avatar0',
      'avatar1',
      'avatar3',
      'avatar4',
      'avatar5',
      'avatar6',
    ]);
    expect(fixture.reads['avatar2'], 2);
    fixture.live['avatar1'] = null; // Existing grant was just invalidated.
    final pending = fixture.select('avatar0');
    expect(pending.reachable, ['avatar0']);
    fixture.live['avatar1'] = 'blocked';
    expect(fixture.select('avatar0').reachable, isNot(contains('avatar1')));
  });

  test('three favorites stay live in both directions and react to grants', () {
    final fixture = _Visit(
      ['a', 'b', 'c'],
      {'a': 'public', 'b': 'password', 'c': 'granted'},
    );
    expect(fixture.settle('a').reachable, ['a', 'c']);
    expect(fixture.live.keys, unorderedEquals(['a', 'b', 'c']));
    fixture.states['b'] = 'granted';
    fixture.live['b'] = 'granted';
    expect(fixture.select('c').reachable, ['a', 'b', 'c']);
    expect(fixture.select('b').reachable, ['a', 'b', 'c']);
    fixture.live['c'] = 'blocked';
    expect(fixture.select('b').reachable, ['a', 'b']);
    expect(fixture.reads.values, everyElement(1));
  });

  test(
    'Home joins its directory prefix only after confirming the path back',
    () {
      const prefix = {'public', 'owned'};
      final order = [
        'owned',
        for (var i = 0; i < 14; i++) 'locked$i',
        'ok',
        'last',
      ];
      final fixture = _Visit(order, {'ok': 'granted', 'last': 'granted'});
      final fromPublic = fixture.settle('public', prefix: prefix);
      expect(fromPublic.reachable, ['ok', 'last']);
      expect(fromPublic.reachesStart, isTrue);
      expect(fixture.reads['owned'], isNull);
      final back = fixture.select('ok', prefix: prefix);
      expect(back.reachesStart, isFalse);
      expect(fixture.settle('ok', prefix: prefix).reachesStart, isTrue);
      fixture.window.clear(); // Same card on a later Home tab visit.
      fixture.states['locked10'] = 'granted';
      expect(fixture.settle('ok', prefix: prefix).reachable, [
        'locked10',
        'ok',
        'last',
      ]);
      expect(fixture.peak, lessThanOrEqualTo(2 * favoriteAccessLookahead + 1));
    },
  );

  test('unresolved checks preserve order and a failing reader can recover', () {
    final order = ['a', 'unknown', 'b', 'c', 'd', 'e', 'f'];
    final fixture = _Visit(order, {
      'a': 'public',
      'unknown': 'error',
      'b': 'granted',
    });
    fixture.select('a');
    fixture.live['b'] = 'granted';
    expect(fixture.select('a').reachable, ['a']);
    expect(fixture.settle('a').reachable, ['a', 'b']);
    expect(fixture.live, contains('unknown'));
    fixture.live['unknown'] = 'granted';
    expect(fixture.select('a').reachable, ['a', 'unknown', 'b']);
  });
}

class _Visit {
  _Visit(this.order, this.states);
  final List<String> order;
  final Map<String, String> states;
  final window = FavoriteAccessWindow();
  final live = <String, String?>{};
  final reads = <String, int>{};
  int peak = 0;

  FavoriteAccessSlice select(String origin, {Set<String> prefix = const {}}) {
    final slice = window.select(
      order,
      origin,
      (id) => live[id],
      prefix: prefix,
    );
    final wanted = slice.watch.toSet();
    live.removeWhere((id, _) => !wanted.contains(id));
    for (final id in wanted) {
      if (live.containsKey(id)) continue;
      reads.update(id, (n) => n + 1, ifAbsent: () => 1);
      live[id] = null;
    }
    if (live.length > peak) peak = live.length;
    return slice;
  }

  FavoriteAccessSlice settle(String origin, {Set<String> prefix = const {}}) {
    for (var i = 0; i <= order.length + 1; i++) {
      final slice = select(origin, prefix: prefix);
      if (!live.containsValue(null)) return slice;
      live.updateAll((id, value) => value ?? states[id] ?? 'blocked');
    }
    throw StateError('The access window did not settle');
  }
}
