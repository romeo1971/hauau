import 'dart:async';
import 'dart:convert';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart' show kIsWeb, mapEquals, setEquals;
import '../models/avatar_data.dart';
import '../models/media_models.dart';
import '../models/profile_media.dart';
import 'gallery_session_cache.dart';
import 'gallery_storage.dart';
import 'avatar_info_draft.dart';
import 'playlist_cover_draft.dart';
import 'owner_start_session.dart';
import 'profile_media_update.dart';
import '../web/web_helpers.dart' as web;
import '../web/gallery_preview_store_stub.dart'
    if (dart.library.html) '../web/gallery_preview_store_web.dart'
    as preview_store;

typedef _Doc = DocumentSnapshot<Map<String, dynamic>>;
typedef _Rows = QuerySnapshot<Map<String, dynamic>>;

/// Hält besuchte Daten der eigenen Avatare im Speicher, unabhängig von der Route.
class AvatarSectionSession {
  static final _sessions = <String, AvatarSectionSession>{};
  static StreamSubscription<User?>? _authChanges;
  static OwnerLogin? _observedLogin;

  static void open(AvatarData avatar) {
    _openOwned(avatar.id, avatar.userId);
  }

  static GallerySessionCache _galleryCache(String id, User user) =>
      GallerySessionCache(
        FirebaseFirestore.instance.app.options.projectId,
        user.uid,
        id,
        user.metadata.lastSignInTime?.millisecondsSinceEpoch,
      );

  static AvatarSectionSession? forCurrentOwner(String id) {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null || id.isEmpty) return null;
    _openOwned(id, uid);
    return lookup(id);
  }

  static void _openOwned(String id, String owner) {
    final auth = FirebaseAuth.instance;
    if (auth.currentUser?.uid != owner || id.isEmpty) return;
    _observedLogin ??= currentOwnerLogin();
    _authChanges ??= auth.authStateChanges().listen((user) {
      final next = ownerLoginFor(user);
      final previous = _observedLogin;
      if (previous != null && previous != next) {
        unawaited(
          preview_store.clearScope([
            previous.project,
            previous.uid,
            'login:${previous.login}',
          ]),
        );
      }
      _observedLogin = next;
      for (final session in _sessions.values.toList()) {
        if (session._login != ownerLoginFor(user)) session._close();
      }
    });
    if (lookup(id) != null) return;
    _sessions[id]?._close();
    if (_sessions.length >= 4) {
      _sessions.values.first._close(keepStoredPreviews: true);
    }
    final session = AvatarSectionSession._(
      id,
      owner,
      _galleryCache(id, auth.currentUser!),
    );
    _sessions[id] = session;
    session._owner = session._ref
        .snapshots(includeMetadataChanges: true)
        .listen((doc) {
          if (doc.metadata.isFromCache || doc.metadata.hasPendingWrites) return;
          session._acceptOwner(doc);
        }, onError: (Object error) => session._close());
  }

  static AvatarSectionSession? lookup(String id) {
    final session = _sessions[id];
    if (session == null ||
        session._login != currentOwnerLogin() ||
        session._ref.firestore.app.options.projectId !=
            FirebaseFirestore.instance.app.options.projectId) {
      return null;
    }
    // Der zuletzt verwendete Avatar steht am Ende der Map.
    _sessions.remove(id);
    _sessions[id] = session;
    return session;
  }

  final OwnerLogin? _login = currentOwnerLogin();
  final String uid;
  final String avatarId;
  String _galleryTab = 'images';
  bool _galleryPortrait = true;
  String get galleryTab => _galleryTab;
  bool get galleryPortrait => _galleryPortrait;

  set galleryTab(String value) {
    _galleryTab = value;
    web.setSessionStorage(
      _galleryViewKey,
      jsonEncode([value, _galleryPortrait]),
    );
  }

  set galleryPortrait(bool value) {
    _galleryPortrait = value;
    web.setSessionStorage(_galleryViewKey, jsonEncode([_galleryTab, value]));
  }

  final imageAspectRatios = <String, double>{};
  final _playlistCovers = <String, PlaylistCoverDraft>{};
  PlaylistCoverDraft playlistCover(String id) =>
      _playlistCovers.putIfAbsent(id, PlaylistCoverDraft.new);
  final DocumentReference<Map<String, dynamic>> _ref;
  StreamSubscription<_Doc>? _owner;
  _Doc? _avatar;
  Completer<_Doc>? _confirmingOwner;
  final GallerySessionCache galleryCache;
  final profileDeletions = ProfileMediaDeletions();
  GalleryStorage? _galleryStorage;
  GalleryStorage get galleryStorage =>
      _galleryStorage ??= GalleryStorage(uid, avatarId);
  late final avatarInfo = AvatarInfoDraft(
    _ref,
    () => identical(lookup(avatarId), this) && hasLiveOwner,
  );
  Map<String, dynamic>? get gallerySettings =>
      hasLiveOwner ? avatarFields : null;
  final _closed = StreamController<void>.broadcast(sync: true);
  Stream<void> get closed => _closed.stream;
  final _galleryChanges = StreamController<AvatarMediaType>.broadcast();
  Stream<AvatarMediaType> get galleryChanges => _galleryChanges.stream;
  final _gallerySettingsChanges =
      StreamController<Map<String, dynamic>>.broadcast();
  Stream<Map<String, dynamic>> get gallerySettingsChanges =>
      _gallerySettingsChanges.stream;
  Map? _lastPricing;
  GalleryProfileMedia? _lastProfileMedia;

  void recordGalleryMedia(AvatarMediaType type, List<AvatarMedia> rows) {
    if (kIsWeb) galleryCache.saveMedia(type, rows);
    _galleryChanges.add(type);
  }

  void _acceptOwner(_Doc doc) {
    if (doc.data()?['userId'] != uid || doc.data()?['deleting'] == true) {
      _close();
      return;
    }
    _avatar = doc;
    if (!doc.metadata.isFromCache && !doc.metadata.hasPendingWrites) {
      final fields = doc.data()!;
      avatarInfo.accept(fields);
      final pricing = fields['globalPricing'] as Map?;
      final profile = ProfileMedia.gallerySelection(fields);
      if (!setEquals(_lastProfileMedia?.files, profile.files) ||
          _lastProfileMedia?.photo != profile.photo ||
          _lastProfileMedia?.video != profile.video ||
          AvatarMediaType.values.any(
            (type) => !mapEquals(
              _lastPricing?[type.name] as Map?,
              pricing?[type.name] as Map?,
            ),
          )) {
        _gallerySettingsChanges.add(fields);
      }
      _lastPricing = pricing;
      _lastProfileMedia = profile;
      _confirmingOwner?.complete(doc);
      _confirmingOwner = null;
      if (!kIsWeb) return;
      galleryCache.saveSettings(doc.data()!);
    }
  }

  final _queries = <String, _SectionQuery>{};
  final _values = <Object, (DateTime, Future<Object?>)>{};

  AvatarSectionSession._(this.avatarId, this.uid, this.galleryCache)
    : _ref = FirebaseFirestore.instance.collection('avatars').doc(avatarId) {
    final saved = web.getSessionStorage(_galleryViewKey);
    if (saved == null) return;
    try {
      final view = jsonDecode(saved);
      if (view is List &&
          view.length == 2 &&
          const {'images', 'videos', 'documents', 'audio'}.contains(view[0]) &&
          view[1] is bool) {
        _galleryTab = view[0] as String;
        _galleryPortrait = view[1] as bool;
      }
    } on FormatException {
      web.removeSessionStorage(_galleryViewKey);
    }
  }

  String get _galleryViewKey => 'gallery.view.${jsonEncode(_previewScope)}';
  static String _profileTabKeyFor(String id, OwnerLogin owner) =>
      'profile.tab.${jsonEncode([owner.project, owner.uid, 'login:${owner.login}', id])}';

  // Only restore the tab preference before the owner snapshot is confirmed.
  static String savedProfileMediaTab(String id) =>
      _readProfileTab(id, currentOwnerLogin());

  static String _readProfileTab(String id, OwnerLogin? owner) {
    return owner != null &&
            web.getSessionStorage(_profileTabKeyFor(id, owner)) == 'videos'
        ? 'videos'
        : 'images';
  }

  String get profileMediaTab => _readProfileTab(avatarId, _login);

  set profileMediaTab(String tab) {
    if (_login != null) {
      web.setSessionStorage(_profileTabKeyFor(avatarId, _login), tab);
    }
  }

  Map<String, dynamic>? get avatarFields => _avatar?.data();
  DocumentSnapshot<Map<String, dynamic>>? get confirmedAvatar =>
      hasLiveOwner && _ownsPreviews ? _avatar : null;
  bool get hasLiveOwner =>
      _avatar != null &&
      !_avatar!.metadata.isFromCache &&
      !_avatar!.metadata.hasPendingWrites;
  bool hasLiveRows(String path) => _queries[path]?.live == true;
  List<String> get _previewScope => [
    _ref.firestore.app.options.projectId,
    uid,
    'login:${_login?.login}',
    avatarId,
  ];
  bool get _ownsPreviews =>
      identical(lookup(avatarId), this) && _avatar?.data()?['userId'] == uid;

  Future<T?> preview<T extends Object>(
    List<String> source,
    Future<T?> Function() fetch, {
    // Media keys include the source revision. Only mutable, unversioned
    // results such as the number of audio covers need an explicit lifetime.
    Duration? maxAge,
  }) async {
    if (!kIsWeb) return fetch();
    if (!identical(lookup(avatarId), this)) return null;
    final key = [..._previewScope, ...source];
    if (!hasLiveOwner) await avatar(avatarId);
    if (!hasLiveOwner || !_ownsPreviews) return null;
    final stored = await preview_store.read(key, maxAge);
    if (!identical(lookup(avatarId), this)) return null;
    if (stored is T && _ownsPreviews) return stored;
    if (!_ownsPreviews) return null;
    final result = await fetch();
    if (!_ownsPreviews) return null;
    if (result != null) await preview_store.write(key, result);
    return result;
  }

  Future<void> storePreview(List<String> source, Object data) async {
    if (kIsWeb && _ownsPreviews) {
      await preview_store.write([..._previewScope, ...source], data);
    }
  }

  QuerySnapshot<Map<String, dynamic>>? loadedRows(String path) =>
      _queries[path]?._latest;

  void _close({bool keepStoredPreviews = false}) {
    if (_closed.isClosed) return;
    _confirmingOwner?.completeError(StateError('Gallery session closed'));
    _confirmingOwner = null;
    if (!keepStoredPreviews) galleryCache.clear();
    _closed.add(null);
    _galleryStorage?.dispose();
    avatarInfo.dispose();
    profileDeletions.close();
    for (final cover in _playlistCovers.values) {
      cover.dispose();
    }
    _playlistCovers.clear();
    unawaited(_closed.close());
    unawaited(_galleryChanges.close());
    unawaited(_gallerySettingsChanges.close());
    if (!keepStoredPreviews) {
      if (_login != null) {
        web.removeSessionStorage(_profileTabKeyFor(avatarId, _login));
      }
      unawaited(preview_store.clearScope(_previewScope));
    }
    if (identical(_sessions[avatarId], this)) _sessions.remove(avatarId);
    _owner?.cancel();
    _avatar = null;
    for (final query in _queries.values) {
      query.close();
    }
    _queries.clear();
    _values.clear();
    imageAspectRatios.clear();
  }

  static Future<DocumentSnapshot<Map<String, dynamic>>> avatar(
    String id, {
    bool fresh = false,
  }) {
    final session = lookup(id);
    final doc = session?._avatar;
    if (session != null && !session.hasLiveOwner) {
      // The live owner subscription is already checking this document.
      return (session._confirmingOwner ??= Completer<_Doc>()).future;
    }
    if (!fresh && doc != null) return Future.value(doc);
    return FirebaseFirestore.instance.collection('avatars').doc(id).get().then((
      snapshot,
    ) {
      if (session == null &&
          !snapshot.metadata.isFromCache &&
          !snapshot.metadata.hasPendingWrites) {
        final owner = snapshot.data()?['userId'];
        if (owner is String) {
          _openOwned(id, owner);
          final opened = lookup(id);
          if (opened?.uid == owner) opened?._acceptOwner(snapshot);
        }
      } else if (session != null &&
          identical(lookup(id), session) &&
          !snapshot.metadata.isFromCache &&
          !snapshot.metadata.hasPendingWrites) {
        session._acceptOwner(snapshot);
      }
      return snapshot;
    });
  }

  Future<QuerySnapshot<Map<String, dynamic>>> rows(
    String key,
    Query<Map<String, dynamic>> query, {
    bool fresh = false,
    void Function(QuerySnapshot<Map<String, dynamic>>)? onConfirmed,
  }) {
    if (!identical(lookup(avatarId), this)) return query.get();
    final entry = _queries.putIfAbsent(key, () => _SectionQuery(query));
    if (onConfirmed != null) {
      entry.onConfirmed = (rows) async {
        // On reload, the list and the ownership check can finish in either order.
        if (!hasLiveOwner) {
          try {
            await avatar(avatarId);
          } catch (_) {
            return;
          }
        }
        if (_ownsPreviews && identical(entry._latest, rows)) onConfirmed(rows);
      };
    }
    return entry.read(fresh: fresh);
  }

  /// Kurzlebige Ergebnisse ohne Firestore-Stream, etwa Fakten und Vorschauen.
  Future<T> value<T>(
    Object key,
    Future<T> Function() fetch, {
    bool fresh = false,
  }) {
    if (!identical(lookup(avatarId), this)) return fetch();
    final now = DateTime.now();
    final entry = _values[key];
    if (!fresh && entry != null && now.isBefore(entry.$1)) {
      return entry.$2 as Future<T>;
    }
    _values.removeWhere((_, value) => !now.isBefore(value.$1));
    final future = Future.sync(fetch);
    _values[key] = (now.add(const Duration(minutes: 2)), future);
    future.then<void>(
      (value) {
        if (value == null && identical(_values[key]?.$2, future)) {
          _values.remove(key);
        }
      },
      onError: (Object error, StackTrace stack) {
        if (identical(_values[key]?.$2, future)) _values.remove(key);
      },
    );
    return future;
  }

  void invalidateValue(Object key) => _values.remove(key);

  void invalidateValues() => _values.clear();
}

/// Ein Listener pro tatsächlich besuchter Abfrage. Schreibvorgänge und
/// Löschungen aktualisieren auch den Stand einer gerade geschlossenen Ansicht.
class _SectionQuery {
  final Query<Map<String, dynamic>> query;
  void Function(_Rows)? onConfirmed;
  StreamSubscription<_Rows>? _changes;
  Future<_Rows>? _pending;
  _Rows? _latest;
  bool _closed = false;
  bool live = false;

  _SectionQuery(this.query);

  Future<_Rows> read({required bool fresh}) {
    final pending = _pending;
    if (pending != null) return pending;
    final latest = _latest;
    if (!fresh && latest != null) return Future.value(latest);
    return _pending = _fetch().whenComplete(() => _pending = null);
  }

  Future<_Rows> _fetch() async {
    // Beide Leser teilen sich im Firestore-SDK denselben aktiven Query-Target.
    _changes ??= query
        .snapshots(includeMetadataChanges: true)
        .listen(
          (rows) {
            live =
                !_closed &&
                !rows.metadata.isFromCache &&
                !rows.metadata.hasPendingWrites;
            if (!_closed && !rows.metadata.isFromCache) {
              _latest = rows;
              if (!rows.metadata.hasPendingWrites) onConfirmed?.call(rows);
            }
          },
          onError: (Object error) {
            live = false;
            _latest = null;
            _changes?.cancel();
            _changes = null;
          },
        );
    try {
      final rows = await query.get();
      if (!_closed && !live) _latest = rows;
      return rows;
    } catch (_) {
      _latest = null;
      rethrow;
    }
  }

  void close() {
    _closed = true;
    _changes?.cancel();
    _latest = null;
  }
}
