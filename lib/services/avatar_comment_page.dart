import 'dart:async';
import 'dart:convert';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart' show mapEquals;

import '../web/web_helpers.dart' as web;
import 'comment_names.dart';
import 'comment_writes.dart';
import 'comment_authors.dart';
import 'owner_start_session.dart';

typedef _Snapshot = QuerySnapshot<Map<String, dynamic>>;
typedef CommentRows = Map<String, Map<String, dynamic>?>;
typedef _Scope = ({
  OwnerLogin owner,
  String avatar,
  String version,
  Object? grant,
});

/// One live query across a short swipe away and back. Only a server-confirmed
/// result can seed the next card. An error drops the last result immediately.
class _LivePage<T> {
  final _events = StreamController<T>.broadcast(sync: true);
  StreamSubscription<T>? _source;
  T? latest;

  StreamSubscription<T> listen(
    Stream<T> Function() source,
    bool Function(T) confirmed,
    void Function(T) accept,
    void Function(Object) fail,
    void Function() revoke,
  ) {
    final sub = _events.stream.listen(accept, onError: fail);
    _source ??= source().listen(
      (snap) {
        if (confirmed(snap)) latest = snap;
        _events.add(snap);
      },
      onError: (Object error) {
        latest = null;
        _source = null;
        _events.addError(error);
        if (error is FirebaseException && error.code == 'permission-denied') {
          revoke();
        }
      },
      cancelOnError: true,
    );
    if (latest case final snapshot?) accept(snapshot);
    return sub;
  }

  void reset() {
    _source?.cancel();
    _source = null;
    latest = null;
  }

  void close() {
    reset();
    scheduleMicrotask(_events.close);
  }
}

/// Keep recently opened discussions live through swipes, including moderation
/// and access changes. Only a live, authorized query can span a reload.
class AvatarCommentPage {
  AvatarCommentPage._(this._scope);
  final _Scope _scope;
  static const _keepLive = Duration(minutes: 2);
  static const _checkNamesAfter = Duration(minutes: 2);
  static const _maxRecent = 3;
  static const _storage = 'hauau.commentLabels.v1';
  static final _pages = <_Scope, AvatarCommentPage>{};
  static StreamSubscription<User?>? _account;
  final _rows = _LivePage<CommentRows?>();
  int _limit = 120;
  int get limit => _limit;
  final _hearts = _LivePage<_Snapshot>();
  int _readers = 0;
  Timer? _expiry;
  bool _opened = false;
  Map? view;
  final labels = <String, Map>{};
  final _retired = <String, String>{};
  // Pending sends belong to this discussion and grant until it is discarded.
  final submissions = CommentWrites();
  final authors = CommentAuthors();
  final _pending = <String, Future<void>>{};
  final _stamps = <String, int>{};
  final _created = <String, int>{};

  static AvatarCommentPage acquire({
    required OwnerLogin owner,
    required String avatar,
    required String version,
    required Object? grant,
  }) {
    _account ??= FirebaseAuth.instance.authStateChanges().listen((_) {
      final current = currentOwnerLogin();
      for (final page in _pages.values.toList()) {
        if (page._scope.owner != current) page.discard();
      }
      if (current == null ||
          FirebaseAuth.instance.currentUser?.isAnonymous == true) {
        web.removeSessionStorage(_storage);
      }
    });
    final scope = (
      owner: owner,
      avatar: avatar,
      version: version,
      grant: grant,
    );
    final page = _pages.remove(scope) ?? AvatarCommentPage._(scope);
    _pages[scope] = page;
    page._expiry?.cancel();
    page._readers++;
    return page;
  }

  bool get current =>
      _pages[_scope] == this && _scope.owner == currentOwnerLogin();

  void release() {
    if (--_readers != 0 || !current) return;
    if (!_opened && _rows.latest == null) return _close();
    _expiry = Timer(_keepLive, _close);
    final idle = _pages.values.where((page) => page._readers == 0).toList();
    while (idle.length > _maxRecent) {
      final oldest = idle.firstWhere(
        (p) => !p._opened,
        orElse: () => idle.first,
      );
      idle.remove(oldest);
      oldest._close();
    }
  }

  void _close() {
    if (_pages[_scope] != this) return;
    _pages.remove(_scope);
    _expiry?.cancel();
    _rows.close();
    _hearts.close();
    labels.clear();
    _retired.clear();
    submissions.clear();
    view = null;
  }

  void discard() {
    if (_pages[_scope] != this) return;
    _save(remove: true);
    _close();
  }

  StreamSubscription<QuerySnapshot<Map<String, dynamic>>> watchHearts(
    Query<Map<String, dynamic>> query,
    void Function(QuerySnapshot<Map<String, dynamic>>) accept,
    void Function(Object) fail,
  ) => _hearts.listen(
    () => query
        .snapshots(includeMetadataChanges: true)
        .where((snap) => !snap.metadata.isFromCache),
    (snap) => !snap.metadata.hasPendingWrites,
    accept,
    fail,
    discard,
  );

  StreamSubscription<CommentRows?> watchRows(
    Query<Map<String, dynamic>> query,
    void Function(CommentRows?) accept,
    void Function(Object) fail, {
    required int rowLimit,
  }) {
    if (rowLimit > _limit) {
      _limit = rowLimit;
      _rows.reset();
    }
    return _rows.listen(
      () => _read(query.limit(_limit + 1)),
      (rows) => rows == null || !rows.containsValue(null),
      accept,
      fail,
      discard,
    );
  }

  Stream<CommentRows?> _read(Query<Map<String, dynamic>> query) async* {
    final owner = _scope.owner;
    if (_canStore && _scope.grant == null && _limit == 120) {
      final live = web.watchHomeComments(
        jsonEncode({
          'project': owner.project,
          'uid': owner.uid,
          'login': owner.login,
        }),
        _scope.avatar,
        int.parse(_scope.version.substring('public:'.length)),
        _limit + 1,
      );
      if (live != null) {
        yield* live.map<CommentRows?>((event) {
          if (!current) return null;
          if (event == 'denied') {
            throw FirebaseException(
              plugin: 'cloud_firestore',
              code: 'permission-denied',
            );
          }
          if (event == 'pending' || event == 'fallback') return null;
          final entries = jsonDecode(event) as List;
          return {
            for (final row in entries)
              row[0] as String: row[1] as Map<String, dynamic>,
          };
        });
      }
    }
    if (!current) return;
    yield* query
        .snapshots(includeMetadataChanges: true)
        .where((snap) => !snap.metadata.isFromCache)
        .map(
          (snap) => {
            for (final doc in snap.docs)
              doc.id: doc.metadata.hasPendingWrites ? null : doc.data(),
          },
        );
  }

  // Never persist comment text, drafts, private galleries or access decisions.
  // Reuse public labels only for the same login, publication and confirmed row.
  String get _key => jsonEncode([
    _scope.owner.project,
    _scope.owner.uid,
    _scope.owner.login,
    _scope.avatar,
    _scope.version,
  ]);
  bool get _canStore =>
      _scope.owner.login != null && _scope.version.startsWith('public:');
  static int get _now => DateTime.now().millisecondsSinceEpoch;
  String get _session =>
      jsonEncode([_scope.owner.project, _scope.owner.uid, _scope.owner.login]);

  Map _saved() {
    if (!_canStore) return {};
    try {
      final saved = jsonDecode(web.getSessionStorage(_storage) ?? '{}') as Map;
      saved.removeWhere(
        (_, value) => value is! Map || value['session'] != _session,
      );
      return saved;
    } catch (_) {
      return {};
    }
  }

  bool get visited =>
      _opened || _rows.latest != null || _saved().containsKey(_key);

  void _save({bool remove = false}) {
    if (!_canStore || !current || (!remove && !_opened)) return;
    final saved = _saved()..remove(_key);
    if (!remove) {
      saved[_key] = {
        'session': _session,
        'labels': {
          for (final id in labels.keys.where(_created.containsKey).take(120))
            id: [_created[id], _stamps[id], labels[id]],
        },
      };
    }
    while (saved.length > _maxRecent) {
      saved.remove(saved.keys.first);
    }
    web.setSessionStorage(_storage, jsonEncode(saved));
  }

  void markOpened() {
    if (_opened) return;
    _opened = true;
    if (_created.isNotEmpty) _save();
  }

  // Only called when the matching server row has superseded a local write.
  void confirmLocal(String id, int? createdAt, Map name) {
    labels[id] = _currentLabel(id, name);
    if (createdAt == null) return;
    _created[id] = createdAt;
    _stamps[id] = _now;
    _save();
  }

  // A stale profile lookup must never replace a confirmed deletion snapshot
  // or make a retired author appear to be the signed-in user.
  Map _currentLabel(String id, Map label) {
    final deleted = _retired[id];
    final mentioned = _retired[label['replyToId']];
    if (deleted == null && mentioned == null) return label;
    final result = Map.of(label);
    if (deleted != null) {
      result.remove('mine');
      result['authorDeleted'] = true;
      result['displayName'] = deleted;
    }
    if (mentioned != null) {
      result.remove('mentionsMe');
      result['replyToDeleted'] = true;
      result['replyToName'] = mentioned;
    }
    return mapEquals(result, label) ? label : result;
  }

  void acceptRows(Map<String, Map<String, Object?>> rows) {
    final stored = _created.isEmpty ? _saved()[_key] : null;
    final saved = stored is Map ? stored['labels'] : null;
    for (final entry in rows.entries) {
      if (entry.value['authorDeleted'] == true) {
        _retired[entry.key] = entry.value['displayName'] as String? ?? '';
      }
    }
    var changed = false;
    for (final id in _created.keys.toList()) {
      if (rows[id]?['createdAt'] != _created[id]) {
        _created.remove(id);
        if (labels.remove(id) != null) changed = true;
        _stamps.remove(id);
      }
    }
    for (final entry in rows.entries) {
      final id = entry.key, created = entry.value['createdAt'];
      if (created is! int) continue;
      _created[id] = created;
      final item = saved is Map ? saved[id] : null;
      if (item is List &&
          item.length == 3 &&
          item[0] == created &&
          item[1] is int &&
          item[1] <= _now &&
          item[2] is Map &&
          item[2]['displayName'] is String &&
          (item[2]['replyToName'] == null ||
              item[2]['replyToName'] is String) &&
          (entry.value['parentCommentId'] == null ||
              item[2]['replyToId'] is String)) {
        labels[id] = item[2] as Map;
        _stamps[id] = item[1] as int;
      }
      final label = labels[id];
      if (label != null) {
        final clean = _currentLabel(id, label);
        if (!identical(clean, label)) {
          labels[id] = clean;
          changed = true;
        }
      }
    }
    if (changed) _save();
  }

  // The open panel watches the signed-in profile itself. During startup its
  // first snapshot can still be in flight. Only other authors need a lookup.
  bool fresh(String id) {
    final label = labels[id];
    if (label == null) return false;
    if (label['mine'] == true &&
        (label['replyToName'] == null || label['mentionsMe'] == true)) {
      return true;
    }
    final stamp = _stamps[id];
    return stamp != null && _now - stamp < _checkNamesAfter.inMilliseconds;
  }

  Future<void> resolve(
    Iterable<String> visible,
    List<String> candidates,
  ) async {
    final missing = <String>[];
    final work = <Future<void>>{};
    for (final id in visible) {
      if (fresh(id)) continue;
      if (_pending[id] case final task?) {
        work.add(task);
      } else {
        missing.add(id);
      }
    }
    if (missing.isNotEmpty) {
      final versions = {for (final id in missing) id: _created[id]};
      bool valid(String id) => current && _created[id] == versions[id];
      final task =
          visibleCommentNames(
                {'avatarId': _scope.avatar},
                missing,
                isVisible: valid,
                candidates: candidates,
              )
              .then((names) {
                for (final id in missing) {
                  if (valid(id) && names[id] is Map) {
                    labels[id] = _currentLabel(id, names[id] as Map);
                    _stamps[id] = _now;
                  }
                }
                _save();
              })
              .whenComplete(() => missing.forEach(_pending.remove));
      for (final id in missing) {
        _pending[id] = task;
      }
      work.add(task);
    }
    await Future.wait(work);
  }
}
