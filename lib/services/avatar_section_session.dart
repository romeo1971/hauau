import 'dart:async';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import '../models/avatar_data.dart';

typedef _Doc = DocumentSnapshot<Map<String, dynamic>>;
typedef _Rows = QuerySnapshot<Map<String, dynamic>>;

/// Hält besuchte Daten der eigenen Avatare im Speicher, unabhängig von der Route.
class AvatarSectionSession {
  static final _sessions = <String, AvatarSectionSession>{};
  static StreamSubscription<User?>? _authChanges;

  static void open(AvatarData avatar) {
    _openOwned(avatar.id, avatar.userId);
  }

  static void _openOwned(String id, String owner) {
    final auth = FirebaseAuth.instance;
    if (auth.currentUser?.uid != owner || id.isEmpty) return;
    _authChanges ??= auth.authStateChanges().listen((user) {
      for (final session in _sessions.values.toList()) {
        if (session.uid != user?.uid) session._close();
      }
    });
    if (lookup(id) != null) return;
    _sessions[id]?._close();
    if (_sessions.length >= 4) _sessions.values.first._close();
    final session = AvatarSectionSession._(id, owner);
    _sessions[id] = session;
    session._owner = session._ref
        .snapshots(includeMetadataChanges: true)
        .listen((doc) {
          if (doc.metadata.isFromCache && session._avatar == null) return;
          if (doc.data()?['userId'] != session.uid) {
            session._close();
          } else {
            session._avatar = doc;
          }
        }, onError: (Object error) => session._close());
  }

  static AvatarSectionSession? lookup(String id) {
    final session = _sessions[id];
    if (session == null ||
        session.uid != FirebaseAuth.instance.currentUser?.uid ||
        session._ref.firestore.app.options.projectId !=
            FirebaseFirestore.instance.app.options.projectId) {
      return null;
    }
    // Der zuletzt verwendete Avatar steht am Ende der Map.
    _sessions.remove(id);
    _sessions[id] = session;
    return session;
  }

  final String uid;
  final String avatarId;
  String galleryTab = 'images';
  bool galleryPortrait = true;
  final imageAspectRatios = <String, double>{};
  final DocumentReference<Map<String, dynamic>> _ref;
  StreamSubscription<_Doc>? _owner;
  _Doc? _avatar;
  final _queries = <String, _SectionQuery>{};
  final _values = <Object, (DateTime, Future<Object?>)>{};

  AvatarSectionSession._(this.avatarId, this.uid)
    : _ref = FirebaseFirestore.instance.collection('avatars').doc(avatarId);

  Map<String, dynamic>? get avatarFields => _avatar?.data();
  QuerySnapshot<Map<String, dynamic>>? loadedRows(String path) =>
      _queries[path]?._latest;

  void _close() {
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
    if (!fresh && doc != null) return Future.value(doc);
    return FirebaseFirestore.instance.collection('avatars').doc(id).get().then((
      snapshot,
    ) {
      if (session == null && !snapshot.metadata.isFromCache) {
        final owner = snapshot.data()?['userId'];
        if (owner is String) {
          _openOwned(id, owner);
          final opened = lookup(id);
          if (opened?.uid == owner) opened?._avatar = snapshot;
        }
      } else if (session != null && identical(lookup(id), session)) {
        if (snapshot.data()?['userId'] == session.uid) {
          session._avatar = snapshot;
        } else {
          session._close();
        }
      }
      return snapshot;
    });
  }

  Future<QuerySnapshot<Map<String, dynamic>>> rows(
    String key,
    Query<Map<String, dynamic>> query, {
    bool fresh = false,
  }) {
    if (!identical(lookup(avatarId), this)) return query.get();
    final entry = _queries.putIfAbsent(key, () => _SectionQuery(query));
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
  StreamSubscription<_Rows>? _changes;
  Future<_Rows>? _pending;
  _Rows? _latest;
  bool _closed = false;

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
            if (!_closed && !rows.metadata.isFromCache) _latest = rows;
          },
          onError: (Object error) {
            _latest = null;
            _changes?.cancel();
            _changes = null;
          },
        );
    try {
      final rows = await query.get();
      if (!_closed) _latest = rows;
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
