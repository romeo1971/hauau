import 'dart:async';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'owner_start_session.dart';
import 'private_favorite_access.dart';

typedef FeedCounts = ({int hearts, int? comments});
typedef _Key = ({String id, OwnerLogin? viewer, Object? grant});

/// Keep confirmed totals for the cards a Home swipe can reach. Overlapping
/// routes share the same watch during a favorite-to-favorite handoff.
class FeedCountWindow {
  final _held = <_Key>{};
  static final _live = <_Key, _CountWatch>{};

  static _Key? _key(String id, bool private) {
    final viewer = currentOwnerLogin();
    final grant = private && viewer != null
        ? PrivateFavoriteAccess.confirmedGrant(viewer, id)
        : null;
    if (private && grant == null) return null;
    return (id: id, viewer: viewer, grant: grant);
  }

  static FeedCounts? read(String id, {required bool private}) =>
      _live[_key(id, private)]?.counts;

  void update(Iterable<String> ids, {required bool Function(String) private}) {
    final wanted = {for (final id in ids) ?_key(id, private(id))};
    for (final key in _held.difference(wanted)) {
      _release(key);
    }
    for (final key in wanted.difference(_held)) {
      _held.add(key);
      _live.putIfAbsent(key, () => _CountWatch(key.id)).users++;
    }
  }

  void _release(_Key key) {
    _held.remove(key);
    final watch = _live[key]!;
    if (--watch.users == 0) {
      _live.remove(key);
      watch.subscription.cancel();
    }
  }

  void clear() {
    for (final key in _held.toList()) {
      _release(key);
    }
  }
}

class _CountWatch {
  _CountWatch(String id) {
    subscription = FirebaseFirestore.instance
        .doc('avatars/$id/community/feed')
        .snapshots(includeMetadataChanges: true)
        .listen((doc) {
          final data = doc.data();
          counts = doc.metadata.isFromCache || doc.metadata.hasPendingWrites
              ? null
              : (
                  hearts: (data?['hearts'] as num?)?.toInt() ?? 0,
                  comments: data?['visible'] == false
                      ? null
                      : (data?['comments'] as num?)?.toInt() ?? 0,
                );
        }, onError: (Object _) => counts = null);
  }

  late final StreamSubscription<DocumentSnapshot<Map<String, dynamic>>>
  subscription;
  FeedCounts? counts;
  int users = 0;
}
