import 'dart:async';
import 'dart:convert';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart' show ChangeNotifier;
import 'owner_start_session.dart';
import 'private_favorite_access.dart';
import '../web/web_helpers.dart' as web;

DocumentReference<Map<String, dynamic>> feedEntryHeart(String id, String uid) =>
    FirebaseFirestore.instance.doc(
      'avatars/$id/community/feed/viewers/$uid/hearts/entry',
    );

typedef FeedCounts = ({int hearts, int? comments});
typedef _Key = ({String id, OwnerLogin? viewer, Object? grant});
typedef _Snapshot = DocumentSnapshot<Map<String, dynamic>>;

// The preloaded window and the mounted card read the same two documents.
// Share only within a single viewer, avatar and grant, until the last reader leaves.
class _FeedDocument {
  final updates = StreamController<_Snapshot>.broadcast();
  _Snapshot? latest;
  StreamSubscription<_Snapshot>? source;
}

Stream<DocumentSnapshot<Map<String, dynamic>>> feedSnapshots(
  DocumentReference<Map<String, dynamic>> doc,
  ConfirmedFeedRail? rail,
) {
  Stream<_Snapshot> confirmed() => doc
      .snapshots(includeMetadataChanges: true)
      .where(
        (value) =>
            !value.metadata.isFromCache && !value.metadata.hasPendingWrites,
      );
  if (rail == null) return confirmed();
  return Stream.multi((sink) {
    final active = rail._documents.putIfAbsent(doc.path, _FeedDocument.new);
    active.source ??= confirmed().listen(
      (value) {
        active.latest = value;
        active.updates.add(value);
      },
      onError: (Object error, StackTrace stack) {
        active.latest = null;
        active.source = null;
        active.updates.addError(error, stack);
      },
      cancelOnError: true,
      onDone: active.updates.close,
    );
    final listener = active.updates.stream.listen(
      sink.addSync,
      onError: sink.addErrorSync,
      onDone: sink.closeSync,
    );
    if (active.latest case final value?) sink.add(value);
    sink.onCancel = () async {
      final cancel = listener.cancel();
      if (!active.updates.hasListener &&
          identical(rail._documents[doc.path], active)) {
        rail._documents.remove(doc.path);
        await active.source?.cancel();
        await active.updates.close();
      }
      await cancel;
    };
  }, isBroadcast: true);
}

class ConfirmedFeedRail extends ChangeNotifier {
  final _documents = <String, _FeedDocument>{};
  FeedCounts? counts;
  bool? _liked;
  bool? get liked => _liked;
  set liked(bool? value) {
    if (_liked == value) return;
    _liked = value;
    notifyListeners();
  }

  bool? favorite;
  int _holders = 0;

  void retain() => _holders++;

  void release() {
    assert(_holders > 0);
    _holders--;
    FeedCountWindow._trimRecent();
  }

  void acceptTotals(Map<String, dynamic>? data) {
    counts = (
      hearts: (data?['hearts'] as num?)?.toInt() ?? 0,
      comments: data?['visible'] == false
          ? null
          : (data?['comments'] as num?)?.toInt() ?? 0,
    );
  }
}

/// Keep confirmed totals for the cards a Home swipe can reach. Overlapping
/// routes share the same watch during a favorite-to-favorite handoff.
class FeedCountWindow {
  static const _recentLimit = 32;
  final _held = <_Key>{};
  static final _live = <_Key, _CountWatch>{};
  // Keep the last confirmed paint for visited cards after their watch leaves
  // the swipe window. Private values also belong to a specific access grant.
  static final _recent = <String, ({_Key key, ConfirmedFeedRail rail})>{};
  static OwnerLogin? _recentViewer;

  static bool _privateReaderBound = false;

  /// Read the already subscribed personal mark immediately before pagehide.
  /// Only the current private gallery and its matching grant may reuse it.
  static String _privateMarks(String account, String id, String version) {
    final owner = currentOwnerLogin();
    if (owner == null ||
        account !=
            jsonEncode({
              'project': owner.project,
              'uid': owner.uid,
              'login': owner.login,
            }) ||
        PrivateFavoriteAccess.confirmedGallery(owner, id)?['version'] !=
            version) {
      return '';
    }
    final key = _key(id, true);
    final watch = key == null ? null : _live[key];
    if (watch == null) return '';
    return jsonEncode({
      if (watch.heartConfirmed) 'liked': ?watch.rail.liked,
      if (watch.countsConfirmed) 'hearts': ?watch.rail.counts?.hearts,
      if (watch.countsConfirmed) 'count': ?watch.rail.counts?.comments,
    });
  }

  static _Key? _key(String id, bool private) {
    final viewer = currentOwnerLogin();
    if (_recentViewer != viewer) {
      _recent.clear();
      _recentViewer = viewer;
    }
    final grant = private && viewer != null
        ? PrivateFavoriteAccess.confirmedGrant(viewer, id)
        : null;
    if (private && grant == null) {
      _recent.remove(id);
      return null;
    }
    return (id: id, viewer: viewer, grant: grant);
  }

  static ConfirmedFeedRail _forKey(_Key key) {
    final previous = _recent.remove(key.id);
    final rail = previous?.key == key ? previous!.rail : ConfirmedFeedRail();
    _recent[key.id] = (key: key, rail: rail);
    _trimRecent(keep: key);
    return rail;
  }

  static void _trimRecent({_Key? keep}) {
    final excess = _recent.length - _recentLimit;
    if (excess <= 0) return;
    final expired = _recent.values
        .where(
          (entry) =>
              entry.key != keep &&
              entry.rail._holders == 0 &&
              !_live.containsKey(entry.key),
        )
        .take(excess)
        .map((entry) => entry.key.id)
        .toList();
    for (final id in expired) {
      _recent.remove(id);
    }
  }

  static ConfirmedFeedRail? confirmed(String id, {required bool private}) {
    final key = _key(id, private);
    return key == null ? null : _forKey(key);
  }

  ({int? hearts, int? comments, bool? liked})? livePublicMarks(String id) {
    final key = _key(id, false);
    final watch = _held.contains(key) ? _live[key] : null;
    if (watch == null) return null;
    return (
      hearts: watch.countsConfirmed ? watch.rail.counts?.hearts : null,
      comments: watch.countsConfirmed ? watch.rail.counts?.comments : null,
      liked: watch.heartConfirmed ? watch.rail.liked : null,
    );
  }

  void update(Iterable<String> ids, {required bool? Function(String) private}) {
    final wanted = {
      for (final id in ids)
        if (private(id) case final isPrivate?) ?_key(id, isPrivate),
    };
    if (!_privateReaderBound && wanted.any((key) => key.grant != null)) {
      web.bindPrivateFeedMarks(_privateMarks);
      _privateReaderBound = true;
    }
    for (final key in _held.difference(wanted)) {
      _release(key);
    }
    for (final key in wanted.difference(_held)) {
      _held.add(key);
      _live.putIfAbsent(key, () => _CountWatch(key, _forKey(key))).users++;
    }
  }

  void _release(_Key key) {
    _held.remove(key);
    final watch = _live[key]!;
    if (--watch.users == 0) {
      _live.remove(key);
      watch.dispose();
      _trimRecent();
    }
  }

  void clear() {
    for (final key in _held.toList()) {
      _release(key);
    }
  }
}

/// Keep the current list page's marks ready for its detail route. Private marks
/// are keyed by the same live access revision that the destination will read.
class AvatarPageFeedCounts {
  final _counts = FeedCountWindow();
  final _access = <String, StreamSubscription<String?>>{};
  Map<String, bool> _private = {};
  OwnerLogin? _owner;

  void updateOwnerPage(OwnerLogin owner, List<OwnerAvatarRow> page) =>
      _update(owner, {
        for (final card in page)
          if (card.source?.userId == owner.uid &&
              card.source?.ownerFeedSource?.deleting == false &&
              (card.isPublic || !card.needsMediaSetup))
            card.id: !card.isPublic,
      });

  void updatePrivateFavorites(OwnerLogin owner, Iterable<String> ids) =>
      _update(owner, {for (final id in ids) id: true});

  void _update(OwnerLogin owner, Map<String, bool> rows) {
    if (owner != currentOwnerLogin()) {
      clear();
      return;
    }
    if (_owner != owner) clear();
    _owner = owner;
    _private = rows;
    for (final id
        in _access.keys.where((id) => _private[id] != true).toList()) {
      _access.remove(id)?.cancel();
    }
    void refresh() {
      if (_owner == owner && currentOwnerLogin() == owner) {
        _counts.update(_private.keys, private: (id) => _private[id]!);
      }
    }

    for (final entry in _private.entries.where((e) => e.value)) {
      _access.putIfAbsent(
        entry.key,
        () => PrivateFavoriteAccess.watch(
          owner,
          entry.key,
        ).listen((_) => refresh()),
      );
    }
    refresh();
  }

  void clear() {
    _owner = null;
    _private = {};
    for (final subscription in _access.values) {
      subscription.cancel();
    }
    _access.clear();
    _counts.clear();
  }
}

class _CountWatch {
  bool heartConfirmed = false, countsConfirmed = false;
  final ConfirmedFeedRail rail;
  _CountWatch(_Key key, this.rail) {
    final id = key.id;
    subscription =
        feedSnapshots(
          FirebaseFirestore.instance.doc('avatars/$id/community/feed'),
          rail,
        ).listen(
          (doc) {
            countsConfirmed = true;
            rail.acceptTotals(doc.data());
          },
          onError: (Object error) {
            countsConfirmed = false;
            if (error is FirebaseException &&
                error.code == 'permission-denied') {
              rail.counts = null;
            }
          },
        );
    final viewer = key.viewer;
    if (viewer != null &&
        FirebaseAuth.instance.currentUser?.isAnonymous == false) {
      heart = feedSnapshots(feedEntryHeart(id, viewer.uid), rail).listen(
        (doc) {
          heartConfirmed = true;
          rail.liked = doc.exists;
        },
        onError: (Object error) {
          heartConfirmed = false;
          if (error is FirebaseException && error.code == 'permission-denied') {
            rail.liked = null;
          }
        },
      );
    }
  }

  void dispose() {
    subscription.cancel();
    heart?.cancel();
  }

  StreamSubscription<DocumentSnapshot<Map<String, dynamic>>>? heart;
  late final StreamSubscription<DocumentSnapshot<Map<String, dynamic>>>
  subscription;
  int users = 0;
}
