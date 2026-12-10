import 'dart:async';

/// The visible card already owns its medium. Reserve the following five slots
/// in the order in which the user can actually swipe.
const feedHeroLookahead = 5;

Iterable<T> upcomingFeedHeroes<T>(List<T> rows, int selected) =>
    selected < 0 || selected >= rows.length
    ? Iterable<T>.empty()
    : rows.skip(selected + 1).take(feedHeroLookahead);

/// A changed source, viewer, or choice is a new key. Late metadata responses
/// must consult their lease before starting a media request.
class FeedHeroWindow<K> {
  final _active = <K, FeedHeroLease>{};

  void update(Iterable<K> keys, Future<void> Function(K, FeedHeroLease) load) {
    final wanted = keys.take(feedHeroLookahead).toSet();
    for (final key
        in _active.keys.where((key) => !wanted.contains(key)).toList()) {
      _active.remove(key)!.release();
    }
    for (final key in wanted) {
      if (_active.containsKey(key)) continue;
      final lease = _active[key] = FeedHeroLease();
      // Warming is optional. The foreground loader retains its normal retry path.
      unawaited(load(key, lease).catchError((Object _) {}));
    }
  }

  void clear() {
    for (final lease in _active.values) {
      lease.release();
    }
    _active.clear();
  }
}

class FeedHeroLease {
  bool active = true;
  void Function()? onRelease;
  void release() {
    active = false;
    onRelease?.call();
    onRelease = null;
  }
}
