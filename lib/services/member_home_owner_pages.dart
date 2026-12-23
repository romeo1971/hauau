import 'dart:async';
import 'dart:convert';
import 'dart:math';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/foundation.dart';
import '../models/avatar_data.dart';
import '../web/web_helpers.dart' as web;
import 'owner_start_session.dart';
import 'feed_hero_lookahead.dart';

typedef HomeOwnerPage = ({Map<String, String?> privatePortraits, String? next});

/// One permutation for the visible feed, pending grants and preloading.
/// A row joining later cannot change the relative order of existing rows.
class MemberHomeOrder {
  MemberHomeOrder({Random? random})
    : _seed = (random ?? Random()).nextInt(1 << 30);

  final int _seed;
  final _visited = <String, int>{};

  // On a slow grant or a subsequent directory page, keep new rows ahead
  // of the user instead of inserting them behind the completed swipe.
  void reached(List<AvatarData> rows, int index) {
    if (index < 0 ||
        index >= rows.length ||
        _visited.containsKey(rows[index].id)) {
      return;
    }
    // The usual forward step adds just one ID. Stop at the known prefix.
    final start = index > 0 && _visited.containsKey(rows[index - 1].id)
        ? index
        : 0;
    for (final row in rows.getRange(start, index + 1)) {
      _visited.putIfAbsent(row.id, () => _visited.length);
    }
  }

  int _compare(String a, String b) {
    final left = _visited[a], right = _visited[b];
    if (left != null || right != null) {
      return (left ?? _visited.length).compareTo(right ?? _visited.length);
    }
    final order = Object.hash(_seed, a).compareTo(Object.hash(_seed, b));
    return order == 0 ? a.compareTo(b) : order;
  }

  List<T> arrange<T>(Iterable<T> rows, String Function(T) id) =>
      rows.toList()..sort((a, b) => _compare(id(a), id(b)));
}

/// Only a hint to start the two live listeners. This never admits a card.
String? privateHomeNeighborHint(String? raw, OwnerLogin owner) {
  if (raw == null || owner.login == null) return null;
  try {
    final marker = jsonDecode(raw);
    if (marker is! Map ||
        marker['scope'] is! String ||
        marker['key'] is! String ||
        marker['generation'] is! String) {
      return null;
    }
    final scope = jsonDecode(marker['scope'] as String);
    if (scope
        case [
          final project,
          final uid,
          final login,
          final String id,
          final String version,
        ]
        when project == owner.project &&
            uid == owner.uid &&
            login == owner.login &&
            id.isNotEmpty &&
            !id.contains('/') &&
            version.isNotEmpty) {
      return id;
    }
  } on FormatException {
    // Let the owner's regular page provide the candidates.
  }
  return null;
}

/// Keep the first owner page live and seek both ways from the current avatar.
class MemberHomeOwnerPages extends ChangeNotifier {
  MemberHomeOwnerPages(this.read);
  Stream<HomeOwnerPage?> Function(String)? _readSelection;
  static const pageSize = 5;
  final Stream<HomeOwnerPage?> Function(String? anchor, bool before) read;
  final _first = _OwnerRange();
  _OwnerWindow? _visible, _loading;
  StreamSubscription<HomeOwnerPage?>? _exact;
  HomeOwnerPage? _exactPage;
  bool _checkingExact = false;
  List<String> privateIds = const [];
  String? portrait(String id) {
    for (final page in [
      _exactPage,
      _visible?.after.page,
      _visible?.before.page,
      _first.page,
    ]) {
      if (page != null && page.privatePortraits.containsKey(id)) {
        return page.privatePortraits[id];
      }
    }
    return null;
  }

  bool get waiting => _checkingExact || !_first.resolved || _loading != null;
  bool get awaitingFirstPage => !_first.resolved;

  /// On reload the entry becomes page zero. The first other ID in the
  /// merged order can still be awaiting access, even with two public cards.
  bool firstStepPending({
    required String entry,
    required List<AvatarData> directory,
    required Iterable<String> favorites,
    required bool Function(String) watching,
    required Map<String, String?> access,
    MemberHomeOrder? order,
  }) {
    if (!_first.resolved) return true;
    final ids = _memberHomeIds(directory, privateIds, favorites);
    for (final id in order?.arrange(ids, (id) => id) ?? ids) {
      if (id == entry) continue;
      // Public rows have no private access subscription. Skip denied or
      // failed candidates, and never wait for checks beyond the next card.
      if (!watching(id) || access[id] == 'granted') return false;
      if (access[id] == null) return true;
    }
    return false;
  }

  factory MemberHomeOwnerPages.forLogin(OwnerLogin owner, {String? restored}) {
    final collection = FirebaseFirestore.instance
        .collection('avatars')
        .where('userId', isEqualTo: owner.uid);
    Stream<HomeOwnerPage?> confirmed(
      Query<Map<String, dynamic>> query,
      int limit, {
      bool before = false,
    }) {
      final limited = before ? query.limitToLast(limit) : query.limit(limit);
      return limited.snapshots(includeMetadataChanges: true).map((snapshot) {
        if (currentOwnerLogin() != owner ||
            snapshot.metadata.isFromCache ||
            snapshot.metadata.hasPendingWrites) {
          return null;
        }
        final docs = snapshot.docs;
        return (
          privatePortraits: {
            for (final doc in docs)
              if (doc.data()['userId'] == owner.uid &&
                  doc.data()['isPublic'] != true &&
                  doc.data()['deleting'] != true)
                doc.id: _portrait(doc.data()),
          },
          next: docs.length == limit
              ? (before ? docs.first.id : docs.last.id)
              : null,
        );
      });
    }

    final pages = MemberHomeOwnerPages((anchor, before) {
      var query = collection.orderBy(FieldPath.documentId);
      if (anchor != null) {
        query = before ? query.endBefore([anchor]) : query.startAt([anchor]);
      }
      return confirmed(query, pageSize, before: before);
    });
    pages._readSelection = (id) =>
        confirmed(collection.where(FieldPath.documentId, isEqualTo: id), 1);
    if (restored != null) {
      pages.selectOwned(
        restored,
        onUpdate: (page) {
          if (!web.isRestoringPrivateHome(restored) ||
              currentOwnerLogin() != owner) {
            return;
          }
          web.restorePrivateHomePortrait(
            owner.project,
            owner.uid,
            owner.login,
            restored,
            OwnerAvatarRow.photoRevision(
              restored,
              page?.privatePortraits[restored],
            ),
            pending: page == null,
          );
        },
      );
    }
    return pages;
  }

  static String? _portrait(Map<String, dynamic> data) {
    final photo = data['avatarImageUrl'];
    if (photo is String && photo.isNotEmpty) return photo;
    final images = data['imageUrls'];
    return images is List
        ? images.whereType<String>().where((url) => url.isNotEmpty).firstOrNull
        : null;
  }

  void selectOwned(String id, {void Function(HomeOwnerPage?)? onUpdate}) {
    final read = _readSelection;
    if (read == null ||
        id.isEmpty ||
        id.contains('/') ||
        privateIds.contains(id)) {
      return;
    }
    watchSelection(read(id), onUpdate: onUpdate);
  }

  void watchSelection(
    Stream<HomeOwnerPage?> selection, {
    void Function(HomeOwnerPage?)? onUpdate,
  }) {
    unawaited(_exact?.cancel());
    _exactPage = null;
    _checkingExact = true;
    void update(HomeOwnerPage? page) {
      _checkingExact = page == null;
      _exactPage = page;
      onUpdate?.call(page);
      _publish();
    }

    _exact = selection.listen(
      update,
      onError: (Object _) => update((privatePortraits: const {}, next: null)),
    );
  }

  void start() => _first.watch(read(null, false), _publish);

  void prepare(
    String? selected, {
    required String? publicEnd,
    required int lookahead,
  }) {
    final first = _first.page;
    if (first == null || first.next == null || _loading != null) return;
    final visible = _visible;
    final id = selected ?? (visible?.after.page ?? first).next;
    if (id == null || visible?.anchor == id) return;
    final after = visible == null ? first : visible.after.page;
    final lower = visible?.before.page?.next;
    final upper = after?.next;
    final nearLower = lower != null && id.compareTo(lower) <= 0;
    final needAhead =
        upper != null &&
        (id.compareTo(upper) >= 0 ||
            ((publicEnd == null || publicEnd.compareTo(upper) > 0) &&
                after!.privatePortraits.keys
                        .where((candidate) => candidate.compareTo(id) > 0)
                        .take(lookahead)
                        .length <
                    lookahead));
    if (!nearLower && !needAhead) return;
    // When the selected public card precedes the whole first owner page,
    // starting there would read that very page again and stall at its end.
    final anchor = visible == null && upper != null && id.compareTo(upper) < 0
        ? upper
        : id;
    // Key the window by the selection, even when its query cursor advances.
    final window = _loading = _OwnerWindow(id);
    void update() {
      if (identical(_loading, window) &&
          window.before.resolved &&
          window.after.resolved) {
        _visible?.dispose();
        _visible = window;
        _loading = null;
      }
      _publish();
    }

    window.before.watch(read(anchor, true), update);
    window.after.watch(read(anchor, false), update);
  }

  void _publish() {
    privateIds = {
      ...?_exactPage?.privatePortraits.keys,
      ...?_first.page?.privatePortraits.keys,
      ...?_visible?.before.page?.privatePortraits.keys,
      ...?_visible?.after.page?.privatePortraits.keys,
    }.toList()..sort();
    notifyListeners();
  }

  @override
  void dispose() {
    unawaited(_exact?.cancel());
    _first.dispose();
    _visible?.dispose();
    _loading?.dispose();
    super.dispose();
  }
}

class _OwnerRange {
  StreamSubscription<HomeOwnerPage?>? subscription;
  HomeOwnerPage? page;
  bool resolved = false;
  void watch(Stream<HomeOwnerPage?> source, VoidCallback changed) {
    void update(HomeOwnerPage? value, {bool failed = false}) {
      page = value;
      resolved = value != null || failed;
      changed();
    }

    subscription = source.listen(
      update,
      onError: (Object _) => update(null, failed: true),
    );
  }

  void dispose() => unawaited(subscription?.cancel());
}

class _OwnerWindow {
  _OwnerWindow(this.anchor);
  final String anchor;
  final before = _OwnerRange(), after = _OwnerRange();
  void dispose() {
    before.dispose();
    after.dispose();
  }
}

/// Public pages arrive in document-ID order. Insert the owner's eligible
/// private rows into that same order, then retain the account's favorite order.
List<AvatarData> memberHomeCards(
  List<AvatarData> directory,
  Iterable<String> owned,
  Iterable<String> favoriteIds,
  Map<String, AvatarData> granted,
) {
  if (granted.isEmpty) return directory;
  // A passwordless directory reference has no caption. Once authorized,
  // use the actual gallery profile for that same ID.
  final byId = {
    ...granted,
    for (final row in directory)
      if (row.isPublic == true || !granted.containsKey(row.id)) row.id: row,
  };
  return [
    for (final id in _memberHomeIds(
      directory,
      owned.where(granted.containsKey),
      favoriteIds.where(granted.containsKey),
    ))
      byId[id]!,
  ];
}

Iterable<String> _memberHomeIds(
  List<AvatarData> directory,
  Iterable<String> owned,
  Iterable<String> favorites,
) sync* {
  final seen = <String>{};
  final it = owned.iterator;
  var hasOwner = it.moveNext();
  for (final row in directory) {
    while (hasOwner && it.current.compareTo(row.id) < 0) {
      if (seen.add(it.current)) yield it.current;
      hasOwner = it.moveNext();
    }
    if (seen.add(row.id)) yield row.id;
  }
  while (hasOwner) {
    if (seen.add(it.current)) yield it.current;
    hasOwner = it.moveNext();
  }
  for (final id in favorites) {
    if (seen.add(id)) yield id;
  }
}

/// Put the entry card at page zero without changing the order of the rest.
/// Only reorder rows already present in this access-checked window.
List<T> homeEntryFirst<T>(List<T> rows, String? entry, String Function(T) id) {
  if (entry == null || rows.length < 2) return rows;
  final index = rows.indexWhere((row) => id(row) == entry);
  if (index <= 0) return rows;
  return [rows[index], ...rows.take(index), ...rows.skip(index + 1)];
}

/// Ask for gallery metadata only in the same swipe slots used by media warmup.
/// Pending IDs establish order only. The visible deck still requires grants.
Iterable<String> memberHomeNeighborIds(
  List<AvatarData> directory,
  Iterable<String> owned,
  Iterable<String> favorites,
  String? selected, {
  bool preferPrevious = false,
  String? entry,
  MemberHomeOrder? order,
}) {
  final origin = selected ?? directory.firstOrNull?.id;
  final nearby = <String>[];
  var index = -1;
  final ids = _memberHomeIds(directory, owned, favorites);
  final planned = order?.arrange(ids, (id) => id) ?? ids;
  final ordered = entry == null
      ? planned
      : homeEntryFirst(planned.toList(), entry, (id) => id);
  for (final id in ordered) {
    if (index < 0 && (id == origin || origin == null)) index = nearby.length;
    nearby.add(id);
    if (index >= 0 && nearby.length - index > feedHeroLookahead) break;
    if (index < 0 && nearby.length > feedHeroLookahead) nearby.removeAt(0);
  }
  return homeFeedNeighbors(nearby, index, preferPrevious: preferPrevious);
}
