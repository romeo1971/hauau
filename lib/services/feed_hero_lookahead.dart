import 'dart:async';

/// Already built cards and non-Home lists keep their existing retention bound.
const feedHeroCardCount = 5;
const feedHeroLookahead = feedHeroCardCount - 1;
const homeVideoAhead = 2;

/// On a return glide the same neighbor stays visible until the settled
/// page fills the viewport. Beyond that pair follow the new gesture.
int homeSwipePreviewPage(double page, double previous, int? settled) {
  final from = settled != null && (page - settled).abs() < 1
      ? settled
      : previous;
  return page > from ? page.ceil() : page.floor();
}

Iterable<T> upcomingFeedHeroes<T>(List<T> rows, int selected) =>
    selected < 0 || selected >= rows.length
    ? Iterable<T>.empty()
    : rows.skip(selected + 1).take(feedHeroLookahead);

/// Use the unused fifth slot for a quick two-card return. Near the end
/// keep earlier cards in the remaining slots. Never start a download here.
int firstRetainedHomePage(int selected, int count) => (selected - 2).clamp(
  0,
  count > feedHeroCardCount ? count - feedHeroCardCount : 0,
);

/// Only retain existing leases behind the immediate neighbor.
Iterable<T> homeRetained<T>(List<T> rows, int selected) sync* {
  if (selected < 2 || selected >= rows.length) return;
  final first = firstRetainedHomePage(selected, rows.length);
  for (var i = selected - 2; i >= first; i--) {
    yield rows[i];
  }
}

/// Select the actual positions before filtering by media type.
Iterable<T> homeFeedNeighbors<T>(
  List<T> rows,
  int selected, {
  bool preferPrevious = false,
}) sync* {
  if (selected < 0 || selected >= rows.length) return;
  if (preferPrevious) {
    // Choose positions before filtering by visibility or type. Never fill
    // a missing predecessor with a third forward request (or vice versa).
    if (selected + 1 < rows.length) yield rows[selected + 1];
    if (selected > 0) yield rows[selected - 1];
    if (selected + homeVideoAhead < rows.length) {
      yield rows[selected + homeVideoAhead];
    }
    return;
  }
  var remaining = feedHeroLookahead;
  var previous = selected - 1;
  for (final next in upcomingFeedHeroes(rows, selected)) {
    yield next;
    if (--remaining == 0) return;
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

  void update(
    Iterable<K> keys,
    Future<void> Function(K, FeedHeroLease) load, {
    bool Function(K)? canStart,
    Iterable<K>? retain,
  }) {
    final wanted = keys.take(feedHeroCardCount).toSet();
    if (retain != null) {
      for (final key in retain) {
        if (wanted.length >= feedHeroCardCount) break;
        if (_active.containsKey(key)) wanted.add(key);
      }
    }
    for (final key
        in _active.keys.where((key) => !wanted.contains(key)).toList()) {
      _active.remove(key)!.release();
    }
    for (final key in wanted) {
      // Distance limits new work. A still valid key in the bounded window
      // must survive a second step and the immediate return journey.
      if (_active.containsKey(key) || canStart?.call(key) == false) continue;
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
