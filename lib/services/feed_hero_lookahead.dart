import 'dart:async';

/// The current card and the next reachable cards share one five-card window.
const feedHeroCardCount = 5;
const feedHeroLookahead = feedHeroCardCount - 1;

Iterable<T> upcomingFeedHeroes<T>(List<T> rows, int selected) =>
    selected < 0 || selected >= rows.length
    ? Iterable<T>.empty()
    : rows.skip(selected + 1).take(feedHeroLookahead);

/// Keep all neighbours of a short Home feed warm in both swipe directions.
Iterable<T> homeFeedNeighbors<T>(
  List<T> rows,
  int selected, {
  bool preferPrevious = false,
}) sync* {
  if (selected < 0 || selected >= rows.length) return;
  var remaining = feedHeroLookahead;
  var previous = selected - 1;
  for (final next in upcomingFeedHeroes(rows, selected)) {
    yield next;
    if (--remaining == 0) return;
    // Match the HTML players on Mac Safari. PageView can mount the
    // previous card even when four more cards follow the current one.
    if (preferPrevious && previous == selected - 1 && previous >= 0) {
      yield rows[previous--];
      if (--remaining == 0) return;
    }
  }
  while (previous >= 0 && remaining-- > 0) {
    yield rows[previous--];
  }
}

int privateFeedMediaIndex(
  List media,
  String? saved, {
  bool? photos,
  bool home = false,
}) {
  final index = media.indexWhere((item) => item['key'] == saved);
  if (index >= 0 &&
      (photos == null ||
          media[index]['type'] == (photos ? 'image' : 'video'))) {
    return index;
  }
  if (photos != null || home) {
    final type = photos == true ? 'image' : 'video';
    final matching = media.indexWhere((item) => item['type'] == type);
    if (matching >= 0) return matching;
  }
  return index < 0 ? 0 : index;
}

/// A playing clock can advance while Safari still paints the first frame.
/// Only presentation timestamps from this same gallery slot count.
class PrivateSwipeFrames {
  PrivateSwipeFrames(this.slot, this._last);
  final Object slot;
  double _last;
  bool _moving = false;

  bool readyIn(Object? current) => _moving && identical(current, slot);

  void presented(Object? current, double mediaTime, {double? loopDuration}) {
    if (!identical(current, slot) || !mediaTime.isFinite) return;
    if (mediaTime > _last) {
      _moving = true;
    } else if (loopDuration != null &&
        _last > loopDuration / 2 &&
        mediaTime < loopDuration / 2) {
      _last = mediaTime;
    }
  }
}

/// A changed source, viewer, or choice is a new key. Late metadata responses
/// must consult their lease before starting a media request.
class FeedHeroWindow<K> {
  final _active = <K, FeedHeroLease>{};

  void update(Iterable<K> keys, Future<void> Function(K, FeedHeroLease) load) {
    final wanted = keys.take(feedHeroCardCount).toSet();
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

  // A missing browser lease can mean that Home is still confirming the row.
  // Don't open a second network player for a speculative Safari neighbour.
  void prepareVideo({
    required void Function()? releaseBrowserVideo,
    required bool browserOwnsLookahead,
    required bool selected,
    required void Function() prepareFallback,
  }) {
    if (releaseBrowserVideo != null) {
      onRelease = releaseBrowserVideo;
    } else if (selected || !browserOwnsLookahead) {
      prepareFallback();
    }
  }

  void release() {
    active = false;
    onRelease?.call();
    onRelease = null;
  }
}
