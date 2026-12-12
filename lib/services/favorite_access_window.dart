import 'package:flutter/foundation.dart' show listEquals, setEquals;

const favoriteAccessLookahead = 5;

/// Cursors apply only to this visit and order. They remember how far a run of
/// denied entries was checked. All positive decisions come from live readers.
class FavoriteAccessWindow {
  List<String> _favorites = const [];
  Set<String> _prefix = const {};
  List<String> _order = const [];
  String? _selection, _origin;
  final _before = _Direction(-1);
  final _after = _Direction(1);

  int get additionalCount => _order.length;

  List<String> _additional(List<String> favorites) => {
    for (final id in favorites)
      if (id.isNotEmpty && !id.contains('/') && !_prefix.contains(id)) id,
  }.toList();

  // Stars on directory and owner rows change the rail, not the swipe order.
  bool sameOrder(List<String> favorites) =>
      listEquals(_favorites, favorites) ||
      listEquals(_order, _additional(favorites));

  void clear() {
    _favorites = const [];
    _prefix = const {};
    _order = const [];
    _selection = null;
    _origin = null;
    _before.start(-1);
    _after.start(0);
  }

  /// A null origin places Home just before the account's private favorites.
  FavoriteAccessSlice select(
    List<String> favorites,
    String? selected,
    String? Function(String) state, {
    Set<String> prefix = const {},
  }) {
    var changed = !setEquals(_prefix, prefix);
    if (changed || !listEquals(_favorites, favorites)) {
      _prefix = prefix;
      _favorites = favorites;
      final next = _additional(favorites);
      changed = changed || !listEquals(_order, next);
      _order = next;
    }
    final short = _order.length <= favoriteAccessLookahead + 1;
    if (changed || short || selected != _selection) {
      _selection = selected;
      final index = selected == null || prefix.contains(selected)
          ? -1
          : _order.indexOf(selected);
      _origin = index < 0 ? null : selected;
      _before.start(index - 1);
      _after.start(index + 1);
    }
    _before.advance(_order, state);
    _after.advance(_order, state);
    final before = _before.ids.where((id) => state(id) != 'error');
    final after = _after.ids.where((id) => state(id) != 'error');
    final preceding = before.takeWhile((id) => _allowed(state(id)));
    final following = after.takeWhile((id) => _allowed(state(id)));
    final candidates = [...before.toList().reversed, ?_origin, ...after];
    return FavoriteAccessSlice(
      candidates: candidates,
      // Small catalogs keep every current decision live, including an entry
      // waiting for its owner to change the password or grant membership.
      watch: short ? _order : [..._before.ids, ?_origin, ..._after.ids],
      reachable: [...preceding.toList().reversed, ?_origin, ...following],
      reachesStart: _before.next < 0 && preceding.length == before.length,
    );
  }

  static bool _allowed(String? state) =>
      state == 'granted' || state == 'public';
}

class FavoriteAccessSlice {
  const FavoriteAccessSlice({
    required this.candidates,
    required this.watch,
    required this.reachable,
    required this.reachesStart,
  });
  final List<String> candidates, watch;

  /// Neighbors on either side require current access. The origin keeps its
  /// position even when its own access gate is showing a password prompt.
  final List<String> reachable;
  final bool reachesStart;
}

class _Direction {
  _Direction(this.step);
  final int step;
  int next = 0;
  final ids = <String>[];

  void start(int at) {
    ids.clear();
    next = at;
  }

  void advance(List<String> order, String? Function(String) state) {
    // Keep the nearest failed check subscribed for its existing reconnect /
    // callable retry. The other slots can still find the next accessible card.
    var keepingError = false;
    bool denied(String id) {
      final value = state(id);
      if (value == 'error') {
        if (keepingError) return true;
        keepingError = true;
        return false;
      }
      return value != null && !FavoriteAccessWindow._allowed(value);
    }

    ids.removeWhere(denied);
    while (ids.length < favoriteAccessLookahead &&
        next >= 0 &&
        next < order.length) {
      final id = order[next];
      next += step;
      if (!denied(id)) ids.add(id);
    }
  }
}
