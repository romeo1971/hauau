import 'dart:async';
import 'dart:convert';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import '../models/avatar_data.dart';
import '../web/web_helpers.dart' as web;
import 'owner_start_session.dart';
import 'feed_hero_lookahead.dart';

/// Buffered metadata belongs to the confirmed grant and to one Home view.
class PrivateHomeNeighbor {
  Set<String> _neighbors = {};
  String? _visible;
  final _galleries = <String, ({Object grant, Map<String, dynamic> data})>{};

  void select(
    Iterable<String> ids, {
    String? visible,
    Iterable<String> retain = const [],
  }) {
    _neighbors = ids.take(feedHeroLookahead).toSet();
    _visible = visible;
    _galleries.removeWhere(
      (id, _) =>
          id != visible && !_neighbors.contains(id) && !retain.contains(id),
    );
  }

  Map<String, dynamic>? gallery(String id, Object grant) {
    final entry = _galleries[id];
    return entry?.grant == grant ? entry?.data : null;
  }

  void _remember(String id, Object grant, Map<String, dynamic> data) {
    if (data['state'] == 'granted' &&
        (_neighbors.contains(id) || id == _visible)) {
      _galleries[id] = (grant: grant, data: data);
    }
  }

  static Future<Map<String, dynamic>> check(
    Iterable<PrivateHomeNeighbor> windows,
    String id,
    Object grant,
    bool Function() current,
    Future<Map<String, dynamic>> Function(bool statusOnly) open,
  ) async {
    final selected = windows
        .where(
          (window) => window._neighbors.contains(id) || window._visible == id,
        )
        .toList();
    final result = await open(selected.isEmpty);
    if (result['state'] == 'granted' && current()) {
      for (final window in selected) {
        if (windows.contains(window)) window._remember(id, grant, result);
      }
    }
    return result;
  }
}

/// Keeps the destination's already confirmed subscriptions alive while one
/// favorite detail route replaces the other. New routes use their own window.
class FavoriteGrantHandoff {
  FavoriteGrantHandoff(this.owner, this.target, Iterable<String> neighbors) {
    final ids = neighbors.take(feedHeroLookahead).toList();
    _window.select(ids, visible: target);
    for (final id in {target, ...ids}) {
      final proof = PrivateFavoriteAccess.confirmedGrant(owner, id);
      if (proof == null) continue;
      final gallery = PrivateFavoriteAccess.confirmedGallery(owner, id);
      _pins[id] = PrivateFavoriteAccess.watch(
        owner,
        id,
        neighbor: _window,
      ).listen((_) {});
      if (gallery != null) {
        PrivateFavoriteAccess.rememberGallery(owner, id, proof, gallery);
      }
    }
  }

  /// A list tap can precede the target's first access subscription. Pin the
  /// existing reader and its gallery until the destination owns the same grant.
  FavoriteGrantHandoff.forTap(this.owner, this.target) {
    final proof = PrivateFavoriteAccess.confirmedGrant(owner, target);
    final gallery = PrivateFavoriteAccess.confirmedGallery(owner, target);
    _window.select(const [], visible: target);
    _pins[target] =
        PrivateFavoriteAccess.watch(owner, target, neighbor: _window).listen((
          status,
        ) {
          if (status != null && !_tapStatus.isCompleted) {
            _tapStatus.complete(status);
          }
        });
    if (gallery != null && proof != null) {
      PrivateFavoriteAccess.rememberGallery(owner, target, proof, gallery);
    }
  }

  final _tapStatus = Completer<String?>();
  Future<String?> get tapStatus => _tapStatus.future;
  final OwnerLogin owner;
  final String target;
  final _window = PrivateHomeNeighbor();
  final _pins = <String, StreamSubscription<String?>>{};

  void release({bool transfer = false}) {
    if (!_tapStatus.isCompleted) _tapStatus.complete(null);
    for (final item in _pins.entries) {
      final proof = PrivateFavoriteAccess.confirmedGrant(owner, item.key);
      final gallery = proof == null ? null : _window.gallery(item.key, proof);
      if (transfer && gallery != null) {
        PrivateFavoriteAccess.rememberGallery(owner, item.key, proof, gallery);
      }
      unawaited(item.value.cancel());
    }
    _pins.clear();
  }
}

/// One confirmed file within a live grant. Warming another gallery item
/// cannot consume it. A changed generation of this same key invalidates it.
class PrivateGalleryFileCheck {
  PrivateGalleryFileCheck(this._key, this._generation);
  final String _key, _generation;
  final _age = Stopwatch()..start();

  bool take(String key, String generation) {
    if (_key != key || !_age.isRunning) return false;
    _age.stop();
    return generation == _generation &&
        _age.elapsed < const Duration(seconds: 2);
  }
}

/// Shares a status check between Home and the favorites list for one login.
/// Only the normal avatar access check can confirm the current grant.
class PrivateFavoriteAccess {
  PrivateFavoriteAccess._(this.owner, this.id);
  final OwnerLogin owner;
  final String id;
  final _events = StreamController<String?>.broadcast();
  final _sources = <String, StreamSubscription>{};
  final _reconnect = <String, Timer>{};
  final _failedSources = <String>{};
  final _confirmed = <String, Object?>{};
  final _neighbors = <PrivateHomeNeighbor>{};
  String? _state;
  int _revision = 0;
  // Tab-local, unique across subscriptions as well as revisions.
  static int _nextMediaProof = 0;
  int _mediaProof = 0;
  Future<Map<String, dynamic>>? _openingGallery;
  PrivateGalleryFileCheck? _checkedFile;
  Timer? _retry;
  int _retrySeconds = 1;

  void _changed() {
    _revision++;
    _openingGallery = null;
    _mediaProof = ++_nextMediaProof;
    _checkedFile = null;
    for (final window in _neighbors) {
      window._galleries.remove(id);
    }
    _retry?.cancel();
    _retrySeconds = 1;
  }

  static final _active = <(OwnerLogin, String), PrivateFavoriteAccess>{};

  static Object? confirmedGrant(OwnerLogin owner, String id) {
    final entry = _active[(owner, id)];
    return entry != null && entry._state == 'granted'
        ? (entry, entry._revision)
        : null;
  }

  static String? sourceStamp(Object? value) => value is Timestamp
      ? '${value.seconds}.${value.nanoseconds}'
      : value?.toString();

  static String? ownerSourceStamp(OwnerLogin owner, String id) {
    final entry = _active[(owner, id)];
    if (confirmedGrant(owner, id) == null || currentOwnerLogin() != owner) {
      return null;
    }
    if (entry?._confirmed['accessState/current'] case (_, final source)) {
      return sourceStamp(source);
    }
    return null;
  }

  static bool? knownOwnedFavorite(
    OwnerLogin owner,
    String id, {
    bool? isPublic,
    String? rowOwner,
  }) {
    if (owner != currentOwnerLogin() ||
        id.isEmpty ||
        id.contains('/') ||
        isPublic == true) {
      return false;
    }
    if (rowOwner != null && rowOwner.isNotEmpty) return rowOwner == owner.uid;
    final grant = confirmedGallery(owner, id);
    if (grant?['isOwner'] case final bool known) return known;
    final publication = OwnerStartSession.forOwner(
      owner.uid,
    )?.listPublication(id);
    return publication == null ? null : !publication;
  }

  /// A favorite can be represented by its ID alone on a cold list or reload.
  /// Resolve only the tapped ID, using the same owner filter as Home.
  static Future<bool> isOwnedFavorite(
    OwnerLogin owner,
    String id, {
    bool? isPublic,
    String? rowOwner,
    void Function(AvatarData)? onConfirmedRow,
  }) async {
    final known = knownOwnedFavorite(
      owner,
      id,
      isPublic: isPublic,
      rowOwner: rowOwner,
    );
    if (known != null) return known;
    if (web.browserIsOffline) return false;
    try {
      final result = await FirebaseFirestore.instance
          .collection('avatars')
          .where('userId', isEqualTo: owner.uid)
          .where(FieldPath.documentId, isEqualTo: id)
          .limit(1)
          .get(const GetOptions(source: Source.server));
      final row = result.docs.singleOrNull?.data();
      if (currentOwnerLogin() != owner ||
          row == null ||
          row['userId'] != owner.uid ||
          row['isPublic'] == true ||
          row['deleting'] == true) {
        return false;
      }
      if (!result.metadata.isFromCache && !result.metadata.hasPendingWrites) {
        onConfirmedRow?.call(
          AvatarData.fromMap({...row, 'id': id}, confirmedOwnerRow: true),
        );
      }
      return true;
    } on FirebaseException {
      return false; // The destination still applies its normal avatar access check.
    }
  }

  static int? mediaProof(OwnerLogin owner, String id) {
    final entry = _active[(owner, id)];
    return entry != null &&
            entry._state == 'granted' &&
            currentOwnerLogin() == owner &&
            !web.browserIsOffline
        ? entry._mediaProof
        : null;
  }

  static bool takeFileCheck(
    OwnerLogin owner,
    String id,
    Object? grant,
    String key,
    String generation,
  ) {
    final entry = _active[(owner, id)];
    if (entry == null ||
        grant == null ||
        confirmedGrant(owner, id) != grant ||
        currentOwnerLogin() != owner) {
      return false;
    }
    return entry._checkedFile?.take(key, generation) == true;
  }

  static Map<String, dynamic>? confirmedGallery(OwnerLogin owner, String id) {
    final entry = _active[(owner, id)];
    final grant = confirmedGrant(owner, id);
    if (entry == null || grant == null || currentOwnerLogin() != owner) {
      return null;
    }
    for (final window in entry._neighbors) {
      final gallery = window.gallery(id, grant);
      if (gallery != null) return gallery;
    }
    return null;
  }

  /// A preview and its foreground card can request the same JPEG-bearing
  /// gallery in one frame. Only share a read within one live grant.
  static Future<Map<String, dynamic>> openGallery(
    OwnerLogin owner,
    String id,
    Object? grant,
    Future<Map<String, dynamic>> Function() open,
  ) async {
    final entry = _active[(owner, id)];
    if (entry == null ||
        grant == null ||
        grant != confirmedGrant(owner, id) ||
        currentOwnerLogin() != owner ||
        web.browserIsOffline) {
      return open();
    }
    final cached = confirmedGallery(owner, id);
    if (cached != null) return cached;
    final pending = entry._openingGallery ??= open();
    try {
      final gallery = await pending;
      if (currentOwnerLogin() != owner ||
          confirmedGrant(owner, id) != grant ||
          web.browserIsOffline) {
        throw StateError('Gallery grant changed');
      }
      rememberGallery(owner, id, grant, gallery);
      return gallery;
    } finally {
      if (identical(entry._openingGallery, pending))
        entry._openingGallery = null;
    }
  }

  static void rememberGallery(
    OwnerLogin owner,
    String id,
    Object? grant,
    Map<String, dynamic> data,
  ) {
    final entry = _active[(owner, id)];
    if (entry == null ||
        grant == null ||
        confirmedGrant(owner, id) != grant ||
        currentOwnerLogin() != owner) {
      return;
    }
    for (final window in entry._neighbors) {
      window._remember(id, grant, data);
    }
  }

  static Stream<String?> watch(
    OwnerLogin owner,
    String id, {
    PrivateHomeNeighbor? neighbor,
  }) => Stream.multi((sink) {
    final key = (owner, id);
    final entry = _active.putIfAbsent(
      key,
      () => PrivateFavoriteAccess._(owner, id),
    );
    final listener = entry._events.stream.listen(sink.addSync);
    if (neighbor != null) entry._neighbors.add(neighbor);
    sink.addSync(entry._state);
    if (entry._sources.isEmpty) entry._start();
    sink.onCancel = () async {
      if (neighbor != null) {
        entry._neighbors.remove(neighbor);
        neighbor._galleries.remove(id);
      }
      await listener.cancel();
      if (entry._events.hasListener || !identical(_active[key], entry)) return;
      _active.remove(key);
      entry._changed();
      for (final timer in entry._reconnect.values) {
        timer.cancel();
      }
      for (final sub in entry._sources.values) {
        await sub.cancel();
      }
      await entry._events.close();
    };
  });

  void _emit(String? value) {
    if (_state == value || _events.isClosed) return;
    _state = value;
    _events.add(value);
  }

  void _start() {
    for (final path in ['accessState/current', 'avatarMembers/${owner.uid}']) {
      _listen(path, 1);
    }
  }

  void _listen(String path, int retrySeconds) {
    final ref = FirebaseFirestore.instance.doc('avatars/$id/$path');
    bool active() =>
        identical(_active[(owner, id)], this) && currentOwnerLogin() == owner;
    _sources[path] = ref
        .snapshots(includeMetadataChanges: true)
        .listen(
          (doc) {
            if (!active()) return;
            if (doc.metadata.isFromCache || doc.metadata.hasPendingWrites) {
              _invalidate(path);
              return;
            }
            retrySeconds = 1;
            _failedSources.remove(path);
            final data = doc.data();
            // Starring can create a follow-only member with blocked: false.
            // Removing it leaves the same unblocked access as a missing row.
            final Object signature = path.startsWith('accessState/')
                ? (data?['revision'], data?['sourceRevision'])
                : (
                    data?['joined'],
                    data?['version'],
                    data?['blocked'] ?? false,
                  );
            if (_confirmed[path] == signature) return;
            _confirmed[path] = signature;
            _changed();
            _emit(_failedSources.isEmpty ? null : 'error');
            if (_confirmed.length == 2) unawaited(_resolve(_revision));
          },
          onError: (Object error) {
            if (!active()) return;
            _failedSources.add(path);
            _invalidate(path);
            if (error is FirebaseException && _transient(error.code)) {
              _reconnect[path] = Timer(Duration(seconds: retrySeconds), () {
                _reconnect.remove(path);
                if (active() && _events.hasListener)
                  _listen(path, (retrySeconds * 2).clamp(1, 30));
              });
            }
          },
          cancelOnError: true,
        );
  }

  static bool _transient(String code) =>
      const {'unavailable', 'deadline-exceeded', 'internal'}.contains(code);

  void _retryLater(void Function() retry) {
    _retry?.cancel();
    _retry = Timer(Duration(seconds: _retrySeconds), () {
      if (_events.hasListener && currentOwnerLogin() == owner) retry();
    });
    _retrySeconds = (_retrySeconds * 2).clamp(1, 30);
  }

  void _invalidate(String path) {
    _confirmed.remove(path);
    _changed();
    _emit(_failedSources.isEmpty ? null : 'error');
  }

  Future<void> _resolve(int revision) async {
    if (currentOwnerLogin() != owner) return;
    try {
      PrivateGalleryFileCheck? checkedFile;
      final response = await PrivateHomeNeighbor.check(
        _neighbors,
        id,
        (this, revision),
        () => revision == _revision && currentOwnerLogin() == owner,
        (statusOnly) async {
          if (_confirmed['accessState/current'] case (
            final version,
            final source,
          ) when !statusOnly) {
            final stamp = sourceStamp(source) ?? '';
            final gallery = await web.takePrivateHomeNeighbor(
              jsonEncode({
                'project': owner.project,
                'uid': owner.uid,
                'login': owner.login,
              }),
              id,
              version?.toString() ?? 'initial',
              stamp,
            );
            if (revision != _revision || currentOwnerLogin() != owner) {
              return {};
            }
            if (gallery != null &&
                gallery['state'] == 'granted' &&
                gallery['confirmedKey'] is String &&
                gallery['generation'] is String) {
              checkedFile = PrivateGalleryFileCheck(
                gallery['confirmedKey'] as String,
                gallery['generation'] as String,
              );
              return gallery;
            }
          }
          final result = await FirebaseFunctions.instance
              .httpsCallable('avatarAccess')
              .call({
                'avatarId': id,
                'action': 'open',
                if (statusOnly) 'statusOnly': true,
              });
          return Map<String, dynamic>.from(result.data);
        },
      );
      if (revision == _revision && currentOwnerLogin() == owner) {
        _retrySeconds = 1;
        _checkedFile = checkedFile;
        _emit(response['state'] as String?);
      }
    } on FirebaseFunctionsException catch (error) {
      if (revision != _revision || currentOwnerLogin() != owner) return;
      _emit('error');
      if (_transient(error.code)) {
        _retryLater(() {
          if (revision == _revision) unawaited(_resolve(revision));
        });
      }
    } catch (_) {
      if (revision == _revision) _emit('error');
    }
  }
}
