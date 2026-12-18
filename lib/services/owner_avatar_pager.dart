import 'dart:async';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/foundation.dart';
import '../models/avatar_data.dart';
import '../web/web_helpers.dart' as web;
import 'owner_start_session.dart';
import 'owner_list_projection.dart';

typedef OwnerListRevision = ({int content, int size});

typedef OwnerAvatarPage = ({
  List<AvatarData> rows,
  int page,
  int? pages,
  bool hasNext,
  AvatarData? pending,
});

String _searchText(AvatarData a) => [
  a.firstName,
  a.nickname ?? '',
  a.lastName ?? '',
  a.city ?? '',
  a.postalCode ?? '',
  a.country ?? '',
].join(' ').toLowerCase();

typedef OwnerListCursor = ({Object? created, String id});

class OwnerListDocument {
  OwnerListDocument(this.avatar, this.created, {bool? ready})
    : ready = ready ?? !avatar.needsMediaSetup;
  final AvatarData avatar;
  final Object? created;
  final bool ready;
  OwnerListCursor get cursor => (created: created, id: avatar.id);

  factory OwnerListDocument.fromMap(
    Map<String, dynamic> map, {
    bool indexed = false,
  }) => OwnerListDocument(
    AvatarData.fromMap(map, confirmedOwnerRow: true),
    map['createdAt'],
    ready: indexed ? map['ready'] as bool : null,
  );
}

typedef _Selection = ({
  List<OwnerListDocument> rows,
  int page,
  int? pages,
  bool hasNext,
  OwnerListDocument? pending,
});
typedef _Boundary = ({int group, OwnerListCursor? after, String? pendingId});
typedef _Item = ({OwnerListDocument row, _Boundary boundary});
typedef OwnerListRead =
    Future<List<OwnerListDocument>> Function({
      required bool indexed,
      required bool unfinished,
      required String search,
      required OwnerListCursor? after,
      required int limit,
    });

class _Cancelled implements Exception {}

/// Firestore orders the source by creation time and document ID. A cursor
/// records that exact Firestore value, including legacy Timestamp precision.
class OwnerAvatarPager {
  OwnerAvatarPager({
    required this.head,
    required this.read,
    required this.count,
    required this.guide,
    required this.live,
    required this.current,
    this.revisions,
    this.advanceCoverage,
  });
  static const pageSize = 4;
  static const _window = pageSize + 1;
  static const _batch = 16;
  final Stream<List<OwnerListDocument>?> Function() head;
  final OwnerListRead read;
  final Future<int> Function(bool indexed) count;
  final Future<OwnerListDocument?> Function(String? id) guide;
  final Stream<List<OwnerListDocument>?> Function(List<String>) live;
  final bool Function() current;
  final Stream<OwnerListRevision> Function()? revisions;
  final Future<void> Function()? advanceCoverage;
  ({String term, int page})? _advanceAt;
  OwnerListRevision? _lastRevision;
  Future<int>? _total;
  final _starts = <int, _Boundary>{};
  ({String term, String? guide})? _position;
  List<_HeadKey> _headKeys = [];
  int _revision = 0;
  bool _closed = false;
  void invalidate({bool recount = true}) {
    _revision++;
    if (recount) _total = null;
    _starts.clear();
  }

  void dispose() {
    _closed = true;
    invalidate();
  }

  /// Before a create, an index miss is never proof that an old unfinished guide
  /// does not exist. Fall back to the authoritative, masked source windows.
  Future<AvatarData?> findPendingGuide(String? activeId) async {
    void check() {
      if (_closed || !current()) throw StateError('Owner session changed');
    }

    check();
    if (activeId != null) {
      final active = await guide(activeId);
      check();
      if (active != null) return active.avatar;
    }
    try {
      final indexed = await guide(null);
      check();
      if (indexed?.avatar.needsMediaSetup == true) {
        final coverage = await Future.wait([count(false), count(true)]);
        check();
        if (coverage[0] == coverage[1]) return indexed!.avatar;
      }
    } on FirebaseException catch (e) {
      if (e.code != 'permission-denied' && e.code != 'failed-precondition') {
        rethrow;
      }
    }
    OwnerListCursor? after;
    while (true) {
      final batch = await read(
        indexed: false,
        unfinished: true,
        search: '',
        after: after,
        limit: _batch,
      );
      check();
      for (final row in batch.where((r) => !r.ready)) {
        final full = await guide(row.avatar.id);
        check();
        if (full?.avatar.needsMediaSetup == true) return full!.avatar;
      }
      if (batch.length < _batch) return null;
      after = batch.last.cursor;
    }
  }

  bool Function(String)? _filterLiveHead;

  /// Switch the current listener's search synchronously when it contains
  /// every owner document. A full query window still uses server paging.
  bool refilterCompleteHead(String search) =>
      _filterLiveHead?.call(search.trim().toLowerCase()) ?? false;

  static OwnerAvatarPage _completePage(
    List<OwnerListDocument> head,
    String term,
    String? guideId,
  ) {
    final pending =
        head.where((r) => r.avatar.id == guideId).firstOrNull ??
        head.where((r) => !r.ready).firstOrNull;
    final matches = head.where(
      (r) => term.isEmpty || _searchText(r.avatar).contains(term),
    );
    final rows = [
      for (final r in matches)
        if (r.ready && r != pending) r.avatar,
      for (final r in matches)
        if (!r.ready && r != pending) r.avatar,
      if (pending != null && matches.contains(pending)) pending.avatar,
    ];
    return (
      rows: rows,
      page: 0,
      pages: rows.isEmpty ? 0 : 1,
      hasNext: false,
      pending: pending?.avatar,
    );
  }

  Stream<OwnerAvatarPage?> watch({
    required int page,
    String search = '',
    String? guideId,
  }) {
    var term = search.trim().toLowerCase();
    final position = (term: term, guide: guideId);
    if (_position != position) {
      invalidate(recount: false);
      _position = position;
    }
    late StreamController<OwnerAvatarPage?> controller;
    StreamSubscription<List<OwnerListDocument>?>? first, selected;
    List<OwnerListDocument>? latest;
    StreamSubscription<OwnerListRevision>? changes;
    var serial = 0;
    bool forceSource = false;
    bool active(int ticket) =>
        !_closed &&
        current() &&
        !controller.isClosed &&
        controller.hasListener &&
        serial == ticket;
    bool refilter(String next) {
      final rows = latest;
      if (rows == null || rows.length >= _window || !active(serial)) {
        return false;
      }
      serial++;
      term = next;
      page = 0;
      _position = (term: term, guide: guideId);
      invalidate(recount: false);
      controller.add(_completePage(rows, term, guideId));
      return true;
    }

    Future<void> update(List<OwnerListDocument>? rows) async {
      final ticket = ++serial;
      latest = rows;
      await selected?.cancel();
      if (!active(ticket)) return;
      if (rows == null) {
        invalidate();
        controller.add(null);
        return;
      }
      final keys = rows
          .map(
            (r) =>
                (r.cursor, !r.ready, term.isEmpty ? '' : _searchText(r.avatar)),
          )
          .toList();
      if (!listEquals(keys, _headKeys)) {
        invalidate(
          recount: !listEquals(
            keys.map((k) => k.$1.id).toList(),
            _headKeys.map((k) => k.$1.id).toList(),
          ),
        );
        _headKeys = keys;
      }
      if (rows.length < _window) {
        controller.add(_completePage(rows, term, guideId));
        return;
      }
      if (rows.length == _window && revisions != null) {
        changes ??= revisions!().listen(
          (number) {
            final old = _lastRevision;
            _lastRevision = number;
            if (old == null ||
                old == number ||
                latest == null ||
                !controller.hasListener) {
              return;
            }
            forceSource = false;
            invalidate(recount: old.size != number.size);
            unawaited(update(latest));
          },
          onError: (Object error, StackTrace stack) {
            if (controller.hasListener && current()) {
              controller.addError(error, stack);
            }
          },
        );
      }
      final revision = _revision;
      bool valid() => active(ticket) && revision == _revision;
      try {
        if (_total == null &&
            page == 0 &&
            term.isEmpty &&
            rows.length == _window &&
            (guideId == null || rows.any((r) => r.avatar.id == guideId))) {
          final pending =
              rows.where((r) => r.avatar.id == guideId).firstOrNull ??
              rows.where((r) => !r.ready).firstOrNull;
          final visible = rows
              .where((r) => r.ready && r != pending)
              .take(pageSize)
              .toList();
          if (visible.length == pageSize) {
            controller.add((
              rows: visible.map((r) => r.avatar).toList(),
              page: 0,
              pages: null,
              hasNext: true,
              pending: pending?.avatar,
            ));
          }
        }
        final result = await _page(
          rows,
          page,
          term,
          guideId,
          valid,
          allowIndex: !forceSource,
        );
        if (!valid()) return;
        final originals = {for (final doc in rows) doc.avatar.id: doc.avatar};
        final outside = {
          for (final doc in result.rows)
            if (!originals.containsKey(doc.avatar.id)) doc.avatar.id: doc,
        };
        final pending = result.pending;
        if (pending != null &&
            !originals.containsKey(pending.avatar.id) &&
            !outside.containsKey(pending.avatar.id)) {
          if (outside.length < pageSize) {
            outside[pending.avatar.id] = pending;
          } else {
            final full = await guide(pending.avatar.id);
            if (!valid()) return;
            if (full != null) originals[full.avatar.id] = full.avatar;
          }
        }
        void publish(Map<String, AvatarData> source) {
          controller.add((
            rows: [for (final doc in result.rows) source[doc.avatar.id]!],
            page: result.page,
            pages: result.pages,
            hasNext: result.hasNext,
            pending: source[pending?.avatar.id],
          ));
        }

        if (outside.isEmpty) {
          publish(originals);
          return;
        }
        selected = live(outside.keys.toList()).listen(
          (docs) {
            if (!active(ticket)) return;
            if (docs == null) {
              controller.add(null);
              return;
            }
            final full = {for (final d in docs) d.avatar.id: d};
            if (outside.entries.any((e) {
              final now = full[e.key], old = e.value;
              return now == null ||
                  now.ready != old.ready ||
                  now.created != old.created ||
                  (term.isNotEmpty &&
                      _searchText(now.avatar) != _searchText(old.avatar));
            })) {
              forceSource = true;
              invalidate();
              unawaited(update(latest));
            } else {
              publish({
                ...originals,
                for (final d in docs) d.avatar.id: d.avatar,
              });
            }
          },
          onError: (Object error, StackTrace stack) {
            if (active(ticket)) controller.addError(error, stack);
          },
        );
      } on _Cancelled {
        return;
      } catch (error, stack) {
        if (active(ticket)) controller.addError(error, stack);
      }
    }

    controller = StreamController<OwnerAvatarPage?>(
      sync: true,
      onListen: () {
        _filterLiveHead = refilter;
        first = head().listen(
          (docs) => unawaited(update(docs)),
          onError: (Object error, StackTrace stack) {
            serial++;
            latest = null;
            selected?.cancel();
            if (!controller.isClosed) controller.addError(error, stack);
          },
        );
      },
      onCancel: () async {
        serial++;
        latest = null;
        if (_filterLiveHead == refilter) _filterLiveHead = null;
        await first?.cancel();
        await changes?.cancel();
        await selected?.cancel();
      },
    );
    return controller.stream;
  }

  Future<_Selection> _page(
    List<OwnerListDocument> head,
    int requested,
    String term,
    String? guideId,
    bool Function() valid, {
    bool allowIndex = true,
  }) async {
    void check() {
      if (!valid()) throw _Cancelled();
    }

    bool matches(OwnerListDocument r) =>
        term.isEmpty || _searchText(r.avatar).contains(term);
    OwnerListDocument? pending = head
        .where((r) => r.avatar.id == guideId)
        .firstOrNull;
    if (guideId != null && pending == null) {
      pending = await guide(guideId);
      check();
    }
    pending ??= head.where((r) => !r.ready).firstOrNull;
    final request = _total ??= count(false);
    final int total;
    try {
      total = await request;
    } catch (_) {
      if (identical(_total, request)) _total = null;
      rethrow;
    }
    check();
    final knownPages = term.isEmpty ? (total / pageSize).ceil() : null;
    final target = knownPages == null
        ? requested.clamp(0, 0x7fffffff)
        : requested.clamp(0, knownPages > 0 ? knownPages - 1 : 0);
    // Four ordinary rows suffice for the common entry. An aggregate counts
    // index entries without transferring the owner's other documents.
    final firstReady = head
        .where(
          (r) => r.ready && r.avatar.id != pending?.avatar.id && matches(r),
        )
        .toList();
    if (target == 0 &&
        firstReady.length >= (term.isEmpty ? pageSize : _window)) {
      final rows = firstReady.take(pageSize).toList();
      _remember(1, (
        group: 0,
        after: rows.last.cursor,
        pendingId: pending?.avatar.id,
      ));
      return (
        rows: rows,
        page: 0,
        pages: knownPages,
        hasNext: knownPages == null || knownPages > 1,
        pending: pending,
      );
    }

    bool indexed = false;
    if (allowIndex) {
      try {
        final covered = await count(true);
        check();
        indexed = total > 0 && covered == total;
        final mark = (term: term, page: requested);
        if (covered >= 0 &&
            covered < total &&
            _advanceAt != mark &&
            advanceCoverage != null) {
          _advanceAt = mark;
          // This request still uses the source projection, independent of the
          // optional index and of the deployment version in this environment.
          unawaited(advanceCoverage!().onError((Object _, StackTrace _) {}));
        }
      } on FirebaseException catch (e) {
        if (e.code != 'failed-precondition') rethrow;
      }
      check();
    }
    if (indexed && pending == null) {
      try {
        final candidate = await guide(null);
        if (candidate?.ready == true) {
          indexed = false;
        } else {
          pending = candidate;
        }
      } on FirebaseException catch (e) {
        if (e.code != 'failed-precondition') rethrow;
        indexed = false;
      }
      check();
    }
    int start = 0;
    for (final page in _starts.keys) {
      if (page > start && page <= target) start = page;
    }
    final boundary = _starts[start] ?? (group: 0, after: null, pendingId: null);
    if (pending == null && boundary.pendingId != null) {
      pending = await guide(boundary.pendingId);
      check();
    }
    Stream<_Item> items() async* {
      final rememberDrafts =
          !indexed && boundary.group == 0 && boundary.after == null;
      final drafts = <_Item>[];
      bool moreDrafts = false;
      for (int group = boundary.group; group < 2; group++) {
        OwnerListCursor? cursor = group == boundary.group
            ? boundary.after
            : null;
        if (group == 1 && rememberDrafts) {
          for (final item in drafts) {
            yield item;
          }
          if (!moreDrafts) break;
          cursor = drafts.last.boundary.after;
        }
        while (true) {
          check();
          // The same server-confirmed head already has the first five rows.
          final useHead = !indexed && cursor == null;
          final batch = useHead
              ? head
              : await read(
                  indexed: indexed,
                  unfinished: group == 1,
                  search: term,
                  after: cursor,
                  limit: _batch,
                );
          check();
          for (final row in batch) {
            cursor = row.cursor;
            if (pending == null && !row.ready) pending = row;
            if (group == 0 &&
                rememberDrafts &&
                !row.ready &&
                row.avatar.id != pending?.avatar.id &&
                matches(row)) {
              if (drafts.length < _window) {
                drafts.add((
                  row: row,
                  boundary: (
                    group: 1,
                    after: cursor,
                    pendingId: pending?.avatar.id,
                  ),
                ));
              } else {
                moreDrafts = true;
              }
            }
            if (row.ready == (group == 0) &&
                row.avatar.id != pending?.avatar.id &&
                matches(row)) {
              yield (
                row: row,
                boundary: (
                  group: group,
                  after: cursor,
                  pendingId: pending?.avatar.id,
                ),
              );
            }
          }
          if (batch.length < (useHead ? _window : _batch)) break;
        }
      }
      final last = pending;
      if (boundary.group < 3 && last != null && matches(last)) {
        yield (
          row: last,
          boundary: (group: 3, after: null, pendingId: last.avatar.id),
        );
      }
    }

    List<OwnerListDocument> visible = [];
    var at = start;
    try {
      await for (final item in items()) {
        if (visible.length == pageSize) {
          if (at == target) {
            return (
              rows: visible,
              page: at,
              pages: knownPages,
              hasNext: true,
              pending: pending,
            );
          }
          visible = [];
          at++;
        }
        visible.add(item.row);
        if (visible.length == pageSize) {
          _remember(at + 1, item.boundary);
          if (at == target && knownPages != null) {
            return (
              rows: visible,
              page: at,
              pages: knownPages,
              hasNext: at + 1 < knownPages,
              pending: pending,
            );
          }
        }
      }
    } on FirebaseException catch (e) {
      if (!indexed || e.code != 'failed-precondition') rethrow;
      return _page(head, requested, term, guideId, valid, allowIndex: false);
    }
    if (visible.isEmpty && start > 0) {
      _starts.clear();
      return _page(head, start - 1, term, guideId, valid);
    }
    return (
      rows: visible,
      page: at,
      pages: visible.isEmpty ? 0 : at + 1,
      hasNext: false,
      pending: pending,
    );
  }

  void _remember(int page, _Boundary start) {
    _starts.remove(page);
    _starts[page] = start;
    if (_starts.length > 32) _starts.remove(_starts.keys.first);
  }
}

typedef _HeadKey = (OwnerListCursor, bool, String);

OwnerAvatarPager firestoreOwnerAvatarPager(
  FirebaseFirestore store,
  OwnerLogin owner,
) {
  final projection = OwnerListProjection(store, owner);
  final meta = store.collection('ownerAvatarLists').doc(owner.uid);
  final cards = meta.collection('cards');
  final base = store
      .collection('avatars')
      .where('userId', isEqualTo: owner.uid);
  bool current() => owner == currentOwnerLogin();
  Query<Map<String, dynamic>> ordered(Query<Map<String, dynamic>> query) =>
      query
          .orderBy('createdAt', descending: true)
          .orderBy(FieldPath.documentId, descending: true);
  const server = GetOptions(source: Source.server);
  List<OwnerListDocument> parse(
    Iterable<Map<String, dynamic>> maps, {
    bool indexed = false,
  }) => [
    for (final m in maps)
      if (m['userId'] == owner.uid)
        OwnerListDocument.fromMap(m, indexed: indexed),
  ];
  List<OwnerListDocument> docs(QuerySnapshot<Map<String, dynamic>> snap) =>
      parse(snap.docs.map((d) => {...d.data(), 'id': d.id}));

  Stream<List<OwnerListDocument>?> listen(List<String>? ids) {
    Stream<List<OwnerListDocument>?> documents() async* {
      if (!current()) return;
      if (kIsWeb && owner.login != null) {
        final shared = web.subscribeAvatarRows(
          owner.project,
          owner.uid,
          owner.login!,
          ownerWindow: ids == null,
          ownerPageIds: ids,
        );
        if (shared != null) {
          // Forward cancellation even when the owner list is quiet. Only a
          // normal worker fallback may continue with a Firestore query.
          var failed = false;
          yield* shared
              .takeWhile((_) => current())
              .map((rows) => rows == null ? null : parse(rows))
              .handleError((Object error, StackTrace stack) {
                failed = true;
                Error.throwWithStackTrace(error, stack);
              });
          if (failed || !current()) return;
        }
      }
      final query = ids == null
          ? ordered(base).limit(OwnerAvatarPager._window)
          : base.where(FieldPath.documentId, whereIn: ids).limit(ids.length);
      yield* query
          .snapshots(includeMetadataChanges: true)
          .takeWhile((_) => current())
          .map(
            (event) =>
                event.metadata.isFromCache || event.metadata.hasPendingWrites
                ? null
                : docs(event),
          );
    }

    return kIsWeb
        ? watchOnlineOwnerList(web.browserConnectivity, documents)
        : documents();
  }

  Stream<OwnerListRevision> revisions() => meta
      .snapshots(includeMetadataChanges: true)
      .takeWhile((_) => current())
      .where(
        (snapshot) =>
            !snapshot.metadata.isFromCache &&
            !snapshot.metadata.hasPendingWrites,
      )
      .map(
        (snapshot) => (
          content: snapshot.data()?['revision'] as int? ?? 0,
          size: snapshot.data()?['sizeRevision'] as int? ?? 0,
        ),
      )
      // Older rules can lack the optional index. Full rows still require
      // authorization through their own bounded owner query.
      .handleError(
        (Object _) {},
        test: (e) => e is FirebaseException && e.code == 'permission-denied',
      );

  return OwnerAvatarPager(
    revisions: revisions,
    advanceCoverage: () async {
      if (current()) {
        await FirebaseFunctions.instanceFor(
          app: store.app,
        ).httpsCallable('prepareOwnerAvatarList').call();
      }
    },
    head: () => listen(null),
    live: listen,
    current: current,
    count: (indexed) async {
      if (indexed) {
        try {
          if ((await meta.get(server)).data()?['complete'] != true) return 0;
          return (await cards.count().get()).count ?? 0;
        } on FirebaseException catch (e) {
          if (e.code == 'permission-denied') return -1;
          rethrow;
        }
      }
      return (await ordered(base).count().get()).count ?? 0;
    },
    guide: (id) async {
      if (id == null) {
        final hits = await ordered(
          cards.where('ready', isEqualTo: false),
        ).limit(1).get(server);
        id = hits.docs.firstOrNull?.id;
        if (id == null) return null;
      }
      return docs(
        await base
            .where(FieldPath.documentId, isEqualTo: id)
            .limit(1)
            .get(server),
      ).firstOrNull;
    },
    read:
        ({
          required indexed,
          required unfinished,
          required search,
          required after,
          required limit,
        }) async {
          if (!indexed) {
            return parse(
              await projection.read(
                search: search.isNotEmpty,
                limit: limit,
                created: after?.created,
                id: after?.id,
              ),
            );
          }
          var query = cards.where('ready', isEqualTo: !unfinished);
          if (search.isNotEmpty) {
            final gram = String.fromCharCodes(search.runes.take(3));
            query = query.where(
              'terms',
              arrayContainsAny: [gram, '<overflow>'],
            );
          }
          query = ordered(query);
          if (after != null) {
            query = query.startAfter([after.created, after.id]);
          }
          return parse(
            (await query.limit(limit).get(server)).docs.map(
              (d) => {...d.data(), 'id': d.id, 'userId': owner.uid},
            ),
            indexed: true,
          );
        },
  );
}
