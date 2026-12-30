import 'dart:async';
import 'dart:convert';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart' show visibleForTesting;

import '../models/avatar_data.dart';
import 'embed_session.dart';
import 'owner_start_session.dart';
import '../web/web_helpers.dart' as web_helpers;

typedef PublicAvatarPage = ({List<AvatarData> items, String? next});
typedef FavoriteLabel = ({bool published, String name});

class PublicAvatarRevision {
  PublicAvatarRevision(Map<String, dynamic>? marker)
    : edition = (exists: marker != null, revision: _stamp(marker?['revision'])),
      previous = _stamp(marker?['previousRevision']),
      group =
          marker?['revision'] is Timestamp &&
              marker?['revision'] == marker?['profileRevision'] &&
              marker?['profileGroup'] is int
          ? marker!['profileGroup'] as int
          : null;

  final ({bool exists, String? revision}) edition;
  final String? previous;
  final int? group;

  static String? _stamp(Object? time) =>
      time is Timestamp ? '${time.seconds}:${time.nanoseconds}' : null;

  // Match profileGroup in publicAvatarDirectory.ts. A collision simply
  // rechecks both profiles. A gap or a global revision always rechecks.
  bool affects(PublicAvatarRevision? seen, Iterable<String> ids) {
    if (seen == null) return true;
    if (edition == seen.edition) return false;
    final target = group;
    if (target == null ||
        target < 0 ||
        target > 255 ||
        previous == null ||
        previous != seen.edition.revision) {
      return true;
    }
    return ids.any(
      (id) => id.codeUnits.fold<int>(0, (n, c) => (31 * n + c) & 255) == target,
    );
  }

  Map<String, AvatarData> unchangedFavorites(
    PublicAvatarRevision? seen,
    Iterable<AvatarData> rows,
    List<String> requested,
  ) => {
    if (edition.revision != null && seen != null)
      for (final row in rows)
        if (row.isPublic == true &&
            requested.contains(row.id) &&
            !affects(seen, [row.id]))
          row.id: row,
  };
}

class PrivateChatUnavailable implements Exception {
  const PrivateChatUnavailable();
}

class PrivateChatOffline implements Exception {
  const PrivateChatOffline();
}

/// Rechecks long subscriptions in intervals that also fit browser timers.
class PrivateChatExpiry {
  Timer? _timer;
  int? _until;

  void watch(int until, void Function() onExpire) {
    if (_until == until) return;
    cancel();
    _until = until;
    void schedule() {
      final remaining = until - DateTime.now().millisecondsSinceEpoch;
      if (remaining <= 0) {
        onExpire();
      } else {
        _timer = Timer(
          Duration(milliseconds: remaining.clamp(1, 1728000000)),
          schedule,
        );
      }
    }

    if (until > 0) _timer = Timer(Duration.zero, schedule);
  }

  void cancel() {
    _timer?.cancel();
    _until = null;
  }
}

/// Only a timestamp is kept across reloads. Public profiles always come from the server.
class PublicDirectoryEmptyHint {
  PublicDirectoryEmptyHint(this._read, this._write, {DateTime Function()? now})
    : _now = now ?? DateTime.now;

  final String? Function() _read;
  final void Function(String?) _write;
  final DateTime Function() _now;

  bool get hasConfirmedEmpty {
    final value = _read();
    if (value == null) return false;
    final stamp = int.tryParse(value);
    final age = stamp == null ? -1 : _now().millisecondsSinceEpoch - stamp;
    // This is only the last empty result in this browser tab. The first
    // subscription always checks the live directory, regardless of its age.
    if (age >= 0) return true;
    clear();
    return false;
  }

  void confirm() => _write(_now().millisecondsSinceEpoch.toString());
  void clear() => _write(null);
}

/// A server revision invalidates every page, including requests still in flight.
class _DirectoryHandoff implements Exception {}

class PublicAvatarPages {
  PublicAvatarPages(
    this._changes,
    this._readPage, {
    this.complete = false,
    this.oneRequestPerPage = false,
    this.emptyHint,
    this.startupPage,
    this.liveProfile,
    this.refreshLiveProfile,
  });

  // True when the revision document exists. Each later event invalidates all pages.
  final Stream<bool> Function() _changes;
  final Future<PublicAvatarPage> Function(String? after) _readPage;
  final bool complete;
  final bool oneRequestPerPage;
  final PublicDirectoryEmptyHint? emptyHint;
  final List<AvatarData>? Function()? startupPage;
  final Stream<AvatarData?>? Function()? liveProfile;
  final void Function()? refreshLiveProfile;
  StreamSubscription<AvatarData?>? _live;
  late final _results = StreamController<List<AvatarData>?>.broadcast(
    onListen: _listen,
    onCancel: _stop,
  );
  List<AvatarData>? _latest;
  ({Object error, StackTrace stack})? _lastError;
  late final Stream<List<AvatarData>?> results = Stream.multi((sink) {
    final alreadyWatching = _results.hasListener;
    final subscription = _results.stream.listen(
      sink.addSync,
      onError: sink.addErrorSync,
    );
    sink.onCancel = subscription.cancel;
    if (alreadyWatching) {
      final error = _lastError;
      if (error != null) {
        sink.addErrorSync(error.error, error.stack);
      } else {
        sink.addSync(_latest);
      }
    }
  }, isBroadcast: true);
  List<AvatarData>? get initialData => _subscription != null || _live != null
      ? _latest
      : startupPage?.call() ??
            (emptyHint?.hasConfirmedEmpty == true ? const [] : null);
  StreamSubscription<bool>? _subscription;
  final _items = <String, AvatarData>{};
  final _cursors = <String>{};
  int _subscriptionVersion = 0, _revision = 0;
  int _wantedPages = 1, _loadedPages = 0;
  String? _next;
  Completer<PublicAvatarPage?>? _stopRead;
  bool _busy = false;
  bool _refreshPending = false;

  void _listen() {
    final version = ++_subscriptionVersion;
    final stream = liveProfile?.call();
    if (stream != null) {
      _live = stream.listen(
        (profile) {
          if (version == _subscriptionVersion) {
            _lastError = null;
            _results.add(_latest = profile == null ? null : [profile]);
          }
        },
        onError: (Object error, StackTrace stack) {
          if (version == _subscriptionVersion) _fail(error, stack);
        },
        onDone: () {
          if (version != _subscriptionVersion) return;
          _live = null;
          _results.add(_latest = null);
          _listenDirectory(version);
        },
      );
      return;
    }
    _listenDirectory(version);
  }

  void _listenDirectory(int version) {
    var firstRevision = true;
    final restored = initialData;
    if (restored != null) _results.add(_latest = restored);
    _subscription = _changes().listen(
      (_) {
        if (version != _subscriptionVersion) return;
        _reset();
        if (!firstRevision) emptyHint?.clear();
        // The worker can confirm a different row between first paint and
        // subscription. Only its current grant may bridge the async read.
        final confirmed = firstRevision
            ? (startupPage == null ? restored : startupPage!())
            : null;
        _latest = confirmed;
        if (confirmed == null || !identical(confirmed, restored)) {
          _results.add(confirmed);
        }
        firstRevision = false;
        _requestPage();
      },
      onError: (Object error, StackTrace stack) {
        if (version != _subscriptionVersion) return;
        firstRevision = false;
        _reset();
        if (error is _DirectoryHandoff) {
          _results.add(null);
          return;
        }
        _fail(error, stack);
      },
    );
  }

  void _requestPage() {
    if (_busy) {
      _refreshPending = true;
    } else {
      unawaited(_load());
    }
  }

  void _reset() {
    ++_revision;
    _latest = null;
    _lastError = null;
    _refreshPending = false;
    _next = null;
    _loadedPages = 0;
    _items.clear();
    _cursors.clear();
  }

  void _fail(Object error, StackTrace stack) {
    _latest = null;
    _lastError = (error: error, stack: stack);
    emptyHint?.clear();
    _results.addError(error, stack);
  }

  void _stop() {
    ++_subscriptionVersion;
    // The transport can finish later. End its local timeout and release
    // the reader now so reopening does not wait on the previous visit.
    _stopRead?.complete(null);
    _stopRead = null;
    unawaited(_live?.cancel());
    _live = null;
    unawaited(_subscription?.cancel());
    _subscription = null;
    _wantedPages = 1;
    _reset();
  }

  void retry() {
    if (!_results.hasListener) return;
    _stop();
    _results.add(null);
    _listen();
  }

  void loadMore() {
    if (_busy || _next == null || !_results.hasListener) return;
    _wantedPages = _loadedPages + 1;
    unawaited(_load());
  }

  bool get hasMore => _next != null;
  bool get hasLoadedPage => _loadedPages > 0;

  /// Refresh a single open profile while keeping its confirmed view on screen.
  void refreshProfile() {
    if (_busy || !_results.hasListener) return;
    if (_live != null) {
      refreshLiveProfile?.call();
      return;
    }
    _reset();
    unawaited(_load());
  }

  Future<void> _load() async {
    final version = _revision;
    _busy = true;
    try {
      do {
        final stopped = _stopRead = Completer<PublicAvatarPage?>();
        final page = await Future.any<PublicAvatarPage?>([
          _readPage(_next),
          stopped.future,
        ]).timeout(const Duration(seconds: 30));
        if (page == null || version != _revision) return;
        final previousSize = _items.length;
        for (final item in page.items) {
          _items[item.id] = item;
        }
        _next = page.next;
        if (_next case final cursor?) {
          if (!_cursors.add(cursor)) {
            throw StateError('Repeated directory cursor');
          }
        }
        // A whole server page can consist of avatars pending deletion.
        if (oneRequestPerPage ||
            _items.length > previousSize ||
            _next == null) {
          ++_loadedPages;
        }
      } while (!oneRequestPerPage &&
          _next != null &&
          (complete || _loadedPages < _wantedPages));
      if (_items.isEmpty && _next == null) {
        emptyHint?.confirm();
      } else {
        emptyHint?.clear();
      }
      _results.add(_latest = List.unmodifiable(_items.values));
    } catch (error, stack) {
      if (version == _revision) {
        if (_items.isNotEmpty && _next != null && error is TimeoutException) {
          _wantedPages = _loadedPages;
          _results.add(_latest = List.unmodifiable(_items.values));
          return;
        }
        _next = null;
        _fail(error, stack);
      }
    } finally {
      _stopRead = null;
      _busy = false;
      if (_refreshPending && _results.hasListener) {
        _refreshPending = false;
        unawaited(_load());
      }
    }
  }
}

/// Resolves the video of one directory row and publication. Rebuilds share a
/// failed request until the viewer returns to the card or explicitly retries.
class PublicFeedClip {
  Future<String?>? _request;
  Future<String?>? get request => _request;
  String? _source;
  String? get source => _source;
  bool _failed = false;
  bool get failed => _failed;

  Future<String?> resolve(Future<String?> Function() load) {
    final previous = _request;
    if (previous != null) return previous;
    late final Future<String?> pending;
    pending = Future.sync(load).then(
      (url) {
        if (identical(_request, pending)) _source = url;
        return _source;
      },
      onError: (Object error, StackTrace stack) {
        if (!identical(_request, pending)) return _source;
        _failed = true;
        Error.throwWithStackTrace(error, stack);
      },
    );
    return _request = pending;
  }

  void remember(String url) {
    if (_source == url) return;
    _source = url;
    _failed = false;
    _request = Future.value(url);
  }

  void retryFailure() {
    if (!_failed) return;
    _failed = false;
    _request = null;
  }
}

class PublicAvatarService {
  static AvatarData _feedCard(Map<String, dynamic> row) {
    if (row.remove('feedVideoUrl') case final String url) {
      row['training'] = {'heroVideoUrl': url};
    }
    return AvatarData.fromMap(row);
  }

  // The host and the feed share this stream. Expiry suspends the entire
  // frame even when a nested route is covering the avatar.
  static PublicAvatarPages embedded(String id) => PublicAvatarPages(
    () => const Stream.empty(),
    (_) async => (items: <AvatarData>[], next: null),
    liveProfile: () => watchPublicProfile(
      _validId(id) ? _privateRevisions(id) : Stream.value(false),
      () async {
        if (!_validId(id)) return null;
        final row = (await _readPage(id: id, embed: true)).items.firstOrNull;
        return row?['id'] == id && row?['isPublic'] == true ? row : null;
      },
      playback: true,
    ).map((row) => row == null ? null : _feedCard(row)),
  );

  /// On a private deep link the authorized playback response also contains the
  /// public card and hero. Keep it within this visit and sign-in session.
  static PublicAvatarPages privateEntry(String id) {
    final auth = FirebaseAuth.instance;
    final user = auth.currentUser;
    final login = user?.metadata.lastSignInTime;
    bool sameLogin() =>
        user != null &&
        auth.currentUser?.uid == user.uid &&
        auth.currentUser?.metadata.lastSignInTime == login;
    return PublicAvatarPages(
      () => _privateRevisions(id),
      (_) async {
        if (!_validId(id) || !sameLogin()) {
          return (items: <AvatarData>[], next: null);
        }
        var page = await _readPage(id: id, playback: true);
        if (page.items.isEmpty && sameLogin()) {
          // A public avatar can still be visited after its chat offer expires.
          page = await _readPage(id: id);
        }
        return (
          items: sameLogin()
              ? page.items.map(AvatarData.fromMap).toList()
              : <AvatarData>[],
          next: null,
        );
      },
      liveProfile: () {
        if (!_validId(id) ||
            user == null ||
            user.isAnonymous ||
            login == null ||
            !sameLogin()) {
          return null;
        }
        return web_helpers
            .watchPrivateChat(
              auth.app.options.projectId,
              user.uid,
              login.millisecondsSinceEpoch,
              id,
            )
            ?.map(
              (raw) => raw == null || !sameLogin()
                  ? null
                  : AvatarData.fromMap(_normalizeProfile(raw)),
            );
      },
      refreshLiveProfile: () => web_helpers.refreshPrivateChat(id),
    );
  }

  static Future<({List<Map<String, dynamic>> items, String? next})> _readPage({
    String? id,
    String? slug,
    String? after,
    String? search,
    String? discoverFrom,
    bool embed = false,
    bool playback = false,
    bool feedVideo = false,
    bool favorite = false,
    bool memberHome = false,
  }) async {
    if (EmbedSession.active && (!embed || id != EmbedSession.avatarId)) {
      return (items: <Map<String, dynamic>>[], next: null);
    }
    final call = EmbedSession.functions.httpsCallable('getPublicAvatars');
    final avatars = <Map<String, dynamic>>[];
    final requestedAt = DateTime.now().millisecondsSinceEpoch;
    final result = await call.call({
      'id': ?id,
      'slug': ?slug,
      'after': ?after,
      'search': ?search,
      'discoverFrom': ?discoverFrom,
      if (embed) 'embed': true,
      if (playback) 'playback': true,
      if (feedVideo) 'feedVideo': true,
      if (favorite) 'favorite': true,
      if (memberHome) 'memberHome': true,
    });
    final page = Map<String, dynamic>.from(result.data as Map);
    for (final row in page['items'] as List) {
      final profile = _normalizeProfile(Map<String, dynamic>.from(row as Map));
      if (profile.remove('privateChatForMs') case final int duration
          when duration > 0) {
        profile['privateChatUntilMs'] = requestedAt + duration;
      }
      avatars.add(profile);
    }
    return (items: avatars, next: page['next'] as String?);
  }

  static Map<String, dynamic> _normalizeProfile(Map<String, dynamic> profile) {
    if (profile.remove('heroImageDurations') case final Map durations) {
      profile['imageTimeline'] = {
        'durations': Map<String, dynamic>.from(durations),
      };
    }
    if (profile.remove('playback') case final Map settings) {
      // Existing rendering takes these fields from AvatarData. The server
      // returns only the options for this authenticated chat.
      profile['dynamics'] = {
        'basic': Map<String, dynamic>.from(settings['video'] as Map),
      };
      profile['liveAvatar'] = {'agentId': settings['agentId']};
      profile['training'] = {
        'heroVideoUrl': settings['heroVideoUrl'],
        'dynamicsEnabled': settings['dynamicsEnabled'],
        'lipsyncEnabled': settings['lipsyncEnabled'],
        'voiceCloneChatEnabled': settings['voiceEnabled'],
        if (settings['voiceId'] != null)
          'voice': {'elevenVoiceId': settings['voiceId']},
      };
    }
    return profile;
  }

  static Stream<DocumentSnapshot<Map<String, dynamic>>> get _changes =>
      EmbedSession.firestore
          .doc('publicAvatarDirectory/changes')
          .snapshots(includeMetadataChanges: true)
          .where((snapshot) => !snapshot.metadata.isFromCache);

  static Stream<bool> _revisions() => _changes
      .map((snapshot) => (snapshot.exists, snapshot.data()?['revision']))
      .distinct()
      .map((revision) => revision.$1);

  static Stream<PublicAvatarRevision> _profileChanges(Iterable<String> ids) {
    PublicAvatarRevision? seen;
    return favoriteRevisions.where((event) {
      final changed = event.affects(seen, ids);
      seen = event;
      return changed;
    });
  }

  static Stream<bool> _profileRevisions(String id) =>
      _profileChanges([id]).map((event) => event.edition.exists);

  static Stream<bool> _privateRevisions(String id) => Stream.multi((sink) {
    StreamSubscription<bool>? revisions;
    var generation = 0;
    final connectivity = web_helpers.browserConnectivity.distinct().listen((
      online,
    ) {
      final current = ++generation;
      unawaited(revisions?.cancel());
      if (!online) {
        sink.addError(const PrivateChatOffline());
        return;
      }
      revisions = _profileRevisions(id).listen(
        (value) {
          if (generation == current) sink.add(value);
        },
        onError: (Object error, StackTrace stack) {
          if (generation == current) sink.addError(error, stack);
        },
      );
    });
    sink.onCancel = () async {
      generation++;
      await connectivity.cancel();
      await revisions?.cancel();
    };
  });

  static final _directories = <String, PublicAvatarPages>{};

  static PublicAvatarPages discovery({String? id, bool memberHome = false}) {
    final db = FirebaseFirestore.instance;
    final scope = memberHome ? '/home' : id;
    final start = !memberHome && id == null
        ? db.collection('avatars').doc().id
        : null;
    var browser = false;
    Stream<bool> serverRevisions() =>
        !memberHome && id != null ? _profileRevisions(id) : _revisions();
    Stream<bool> changes() async* {
      final stream = web_helpers.watchGuestFeed(
        db.app.options.projectId,
        scope,
      );
      browser = stream != null;
      if (stream != null) {
        yield* stream;
        browser = false;
        // Revoke the worker's page immediately. Wait for one authoritative
        // directory event before loading, even when the SDK is reconnecting.
        yield* Stream<bool>.error(_DirectoryHandoff());
        var waiting = true;
        yield* serverRevisions()
            .map((value) {
              waiting = false;
              return value;
            })
            .timeout(
              const Duration(seconds: 9),
              onTimeout: (sink) {
                if (waiting) {
                  waiting = false;
                  sink.addError(const PrivateChatOffline());
                }
              },
            );
        return;
      }
      yield* serverRevisions();
    }

    List<AvatarData> browserCards(Map<String, dynamic> page) => [
      for (final row in page['items'] as List)
        if (start == null || row['isPublic'] == true)
          _feedCard(_normalizeProfile(Map<String, dynamic>.from(row as Map))),
    ];
    return PublicAvatarPages(
      changes,
      (after) async {
        if (browser) {
          final page = await web_helpers.readGuestFeed(after, scope);
          return (items: browserCards(page), next: page['next'] as String?);
        }
        final page = await _readPage(
          id: id,
          discoverFrom: start,
          after: after,
          memberHome: memberHome,
        );
        final cards = [
          for (final row in page.items)
            if (start == null || row['isPublic'] == true) _feedCard(row),
        ];
        if (start != null) cards.shuffle();
        return (items: cards, next: page.next);
      },
      startupPage: () {
        final raw = web_helpers.guestFeedInitial(scope);
        return raw == null || raw.isEmpty
            ? null
            : browserCards(jsonDecode(raw) as Map<String, dynamic>);
      },
      emptyHint: memberHome ? _emptyHint(db.app.options.projectId) : null,
    );
  }

  static PublicAvatarPages pages({String? id, bool complete = false}) {
    if (id == null && !complete) {
      final project = FirebaseFirestore.instance.app.options.projectId;
      return _directories.putIfAbsent(
        project,
        () => _pages(emptyHint: _emptyHint(project)),
      );
    }
    return _pages(id: id, complete: complete);
  }

  static PublicAvatarPages _pages({
    String? id,
    String? search,
    bool complete = false,
    PublicDirectoryEmptyHint? emptyHint,
  }) => PublicAvatarPages(
    search == null
        ? (id == null ? _revisions : () => _profileRevisions(id))
        : () => Future<void>.delayed(
            const Duration(milliseconds: 250),
          ).asStream().asyncExpand((_) => _revisions()),
    (after) async {
      if (id != null && !_validId(id)) {
        return (items: <AvatarData>[], next: null);
      }
      final page = await _readPage(id: id, after: after, search: search);
      return (
        items: page.items.map(AvatarData.fromMap).toList(),
        next: page.next,
      );
    },
    complete: complete,
    oneRequestPerPage: search != null,
    emptyHint: emptyHint,
  );

  static PublicAvatarPages searchNames(String term) => _pages(search: term);

  static PublicDirectoryEmptyHint _emptyHint(String project) {
    final key = 'hauau.publicDirectory.empty.v1.$project';
    return PublicDirectoryEmptyHint(
      () => web_helpers.getSessionStorage(key),
      (value) => value == null
          ? web_helpers.removeSessionStorage(key)
          : web_helpers.setSessionStorage(key, value),
    );
  }

  static final _pendingFavorites =
      <(OwnerLogin?, String?, String), Future<Map<String, dynamic>?>>{};

  static Future<Map<String, dynamic>?> _favoriteProfile(
    OwnerLogin? owner,
    String? revision,
    String id,
  ) {
    final key = (owner, revision, id);
    return _pendingFavorites.putIfAbsent(
      key,
      () => _readPage(id: id, favorite: true)
          .then((page) => page.items.firstOrNull)
          .whenComplete(() {
            _pendingFavorites.remove(key);
          }),
    );
  }

  static Stream<PublicAvatarRevision> get favoriteRevisions =>
      Stream.multi((sink) {
        // Flutter can mount the returning list before disposing its old
        // listener. Each subscriber needs the current snapshot in that frame.
        final subscription = _changes
            .map((doc) => PublicAvatarRevision(doc.data()))
            .distinct((a, b) => a.edition == b.edition)
            .listen(
              sink.addSync,
              onError: sink.addErrorSync,
              onDone: sink.closeSync,
            );
        sink.onCancel = subscription.cancel;
      });

  static PublicAvatarPages favorites(
    Iterable<String> ids, {
    ({bool exists, String? revision})? directory,
    bool Function()? stillCurrent,
    Map<String, AvatarData> unchanged = const {},
    String? priorRevision,
  }) {
    final owner = currentOwnerLogin();
    final session = owner == null
        ? null
        : OwnerStartSession.forOwner(owner.uid);
    String? revision = directory?.revision;
    String? restoredRevision;
    Map<String, dynamic> cachedRows(String version) {
      if (session == null || !session.isCurrent) return {};
      final cached = session.favoriteProfiles(version);
      if (restoredRevision == version) return cached;
      restoredRevision = version;
      final retained = <String, dynamic>{};
      if (priorRevision != null &&
          priorRevision != version &&
          unchanged.isNotEmpty) {
        final previous = session.favoriteProfiles(priorRevision);
        for (final id in unchanged.keys) {
          final row = previous[id];
          if (!cached.containsKey(id) &&
              row is Map &&
              row['id'] == id &&
              row['isPublic'] == true) {
            retained[id] = row;
          }
        }
      }
      final missing = ids
          .where((id) => !cached.containsKey(id) && !unchanged.containsKey(id))
          .toList();
      final found = web_helpers.favoriteFeedRows(
        session.owner.project,
        session.owner.uid,
        session.owner.login!,
        version,
        missing,
      );
      retained.addAll(found);
      if (retained.isNotEmpty && (stillCurrent?.call() ?? true)) {
        session.rememberFavoriteProfiles(version, retained);
      }
      return {...cached, ...retained};
    }

    return PublicAvatarPages(
      () => directory != null
          ? Stream.value(directory.exists)
          : _profileChanges(ids).map((entry) {
              revision = entry.edition.revision;
              return entry.edition.exists;
            }),
      (_) async {
        final version = revision;
        final cached = version == null
            ? <String, dynamic>{}
            : cachedRows(version);
        final confirmed = <String, dynamic>{};
        final items = await favoriteProfiles(ids, (id) async {
          final saved = cached[id];
          if (saved is Map && saved['id'] == id && saved['isPublic'] == true) {
            return Map<String, dynamic>.from(saved);
          }
          final row = await _favoriteProfile(owner, version, id);
          if (row != null && row['isPublic'] == true) {
            confirmed[id] = Map<String, dynamic>.of(row)
              ..remove('privateChatUntilMs');
          }
          return row;
        }, unchanged: unchanged);
        if (currentOwnerLogin() != owner) {
          return (items: <AvatarData>[], next: null);
        }
        if (version != null &&
            revision == version &&
            confirmed.isNotEmpty &&
            (stillCurrent?.call() ?? true)) {
          session?.rememberFavoriteProfiles(version, confirmed);
        }
        return (items: items, next: null);
      },
      startupPage: () {
        if (revision == null ||
            currentOwnerLogin() != owner ||
            (stillCurrent?.call() == false)) {
          return null;
        }
        final cached = cachedRows(revision!);
        final rows = <AvatarData>[
          for (final id in orderedFavoriteIds(ids))
            if (unchanged[id] case final row?)
              row
            else if (cached[id] case final Map<String, dynamic> row
                when row['id'] == id && row['isPublic'] == true)
              AvatarData.fromMap(row),
        ];
        return rows.isEmpty ? null : rows;
      },
    );
  }

  static const favoritePageSize = 10;

  /// Only requested by an explicit multi-page selection. The result is a
  /// display index, never a source of profiles, permissions or reload rows.
  static Future<Map<String, FavoriteLabel>> favoriteLabels(
    List<String> ids, {
    required OwnerLogin owner,
    required bool Function() stillCurrent,
  }) async {
    final result = <String, FavoriteLabel>{};
    final missing = ids.where(_validId).toSet().toList();
    bool current() => stillCurrent() && currentOwnerLogin() == owner;
    const batchSize = 50;
    for (var start = 0; start < missing.length; start += batchSize) {
      if (!current()) return const {};
      final batch = missing.skip(start).take(batchSize).toList();
      try {
        final response = await FirebaseFunctions.instance
            .httpsCallable('getPublicAvatars')
            .call({'favorite': true, 'id': batch});
        if (!current()) return const {};
        for (final item in (response.data as Map)['labels'] as List) {
          final row = item as Map;
          final id = row['id'] as String;
          if (!batch.contains(id)) continue;
          result[id] = (
            published: row['isPublic'] as bool,
            name: row['name'] as String,
          );
        }
      } on FirebaseFunctionsException catch (error) {
        // An older deployment only accepts a single id. Reuse its bounded
        // favorite lookup during rollout, never fall back on access errors.
        if (error.code != 'invalid-argument') rethrow;
        for (
          var offset = start;
          offset < missing.length;
          offset += favoritePageSize
        ) {
          if (!current()) return const {};
          final rows = await favoriteProfiles(
            missing.skip(offset),
            (id) => _favoriteProfile(owner, null, id),
          );
          if (!current()) return const {};
          for (final row in rows) {
            if (row.isPublic case final bool published) {
              result[row.id] = (published: published, name: row.displayName);
            }
          }
        }
        break;
      }
    }
    return result;
  }

  static List<String> orderedFavoriteIds(Iterable<String> favorites) {
    final ids = favorites
        .take(favoritePageSize)
        .where(_validId)
        .toSet()
        .toList();
    // Firestore document ID ordering compares UTF-8, including non-BMP IDs.
    ids.sort((a, b) {
      final left = a.runes.iterator, right = b.runes.iterator;
      while (left.moveNext()) {
        if (!right.moveNext()) return 1;
        final order = left.current.compareTo(right.current);
        if (order != 0) return order;
      }
      return right.moveNext() ? -1 : 0;
    });
    return ids;
  }

  static Future<List<AvatarData>> favoriteProfiles(
    Iterable<String> favorites,
    Future<Map<String, dynamic>?> Function(String id) lookup, {
    Map<String, AvatarData> unchanged = const {},
  }) async {
    final ids = orderedFavoriteIds(favorites);
    final rows = await Future.wait(
      ids.map((id) async {
        if (unchanged[id] case final row?
            when row.id == id && row.isPublic == true) {
          return row;
        }
        final data = await lookup(id);
        return data == null ? null : AvatarData.fromMap(data);
      }),
    );
    return rows.whereType<AvatarData>().toList();
  }

  static bool _validId(String id) =>
      id.isNotEmpty && id.length <= 1500 && !id.contains('/');

  static Future<AvatarData?> publicHero(String id) async {
    final row = (await _readPage(id: id)).items.firstOrNull;
    return row?['isPublic'] == true ? AvatarData.fromMap(row!) : null;
  }

  static Future<String?> feedVideo(String id) async {
    final row = (await _readPage(id: id, feedVideo: true)).items.firstOrNull;
    return row?['feedVideoUrl'] as String?;
  }

  static Future<String?> resolveSlug(String slug) async {
    final reply = await FirebaseFunctions.instance
        .httpsCallable('avatarAccess')
        .call({'action': 'resolveSlug', 'slug': slug});
    return reply.data['id'] as String?;
  }

  static Future<Map<String, dynamic>?> _owned(String id) async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return null;
    // Rules only allow the owner this read. Always ask the server before using private data.
    try {
      final doc = await FirebaseFirestore.instance
          .collection('avatars')
          .doc(id)
          .get(const GetOptions(source: Source.server));
      if (FirebaseAuth.instance.currentUser?.uid == uid &&
          doc.data()?['userId'] == uid) {
        return {...doc.data()!, 'id': doc.id};
      }
    } on FirebaseException catch (error) {
      if (error.code != 'permission-denied') rethrow;
    }
    return null;
  }

  static Future<Map<String, dynamic>?> readable(
    String id, {
    bool playback = false,
  }) async {
    final owned = await _owned(id);
    if (owned != null) return owned;
    if (playback && FirebaseAuth.instance.currentUser?.isAnonymous != false) {
      return null;
    }
    return (await _readPage(id: id, playback: playback)).items.firstOrNull;
  }

  static Stream<Map<String, dynamic>?> watchReadable(
    String id, {
    bool playback = false,
    bool publicOnly = false,
  }) {
    final auth = FirebaseAuth.instance;
    return forViewer(
      auth.authStateChanges().map((user) => user?.uid),
      () => auth.currentUser?.uid,
      (uid) => _watchForAccount(id, uid, playback, publicOnly),
    );
  }

  @visibleForTesting
  static Stream<Map<String, dynamic>?> forViewer(
    Stream<String?> accountChanges,
    String? Function() currentUid,
    Stream<Map<String, dynamic>?> Function(String?) openProfile,
  ) => Stream.multi((sink) {
    StreamSubscription<Map<String, dynamic>?>? profile;
    var generation = 0;
    final accounts = accountChanges.listen(
      (uid) {
        if (uid != currentUid()) return;
        final version = ++generation;
        profile?.cancel();
        if (version > 1) sink.addSync(null);
        bool current() => version == generation && currentUid() == uid;
        profile = openProfile(uid).listen(
          (row) {
            if (current()) sink.addSync(row);
          },
          onError: (Object error, StackTrace stack) {
            if (current()) sink.addErrorSync(error, stack);
          },
        );
      },
      onError: (Object error, StackTrace stack) {
        ++generation;
        unawaited(profile?.cancel());
        sink.addErrorSync(error, stack);
      },
    );
    sink.onCancel = () async {
      ++generation;
      await accounts.cancel();
      await profile?.cancel();
    };
  });

  static Stream<Map<String, dynamic>?> _watchForAccount(
    String id,
    String? uid,
    bool playback,
    bool publicOnly,
  ) async* {
    if (!publicOnly && uid != null) {
      var showedOwner = false;
      final ref = FirebaseFirestore.instance.collection('avatars').doc(id);
      try {
        await for (final doc in ref.snapshots(includeMetadataChanges: true)) {
          if (FirebaseAuth.instance.currentUser?.uid != uid) return;
          if (doc.metadata.isFromCache || doc.metadata.hasPendingWrites) {
            continue;
          }
          final data = doc.data();
          if (data == null || data['userId'] != uid) break;
          showedOwner = true;
          yield {...data, 'id': doc.id};
        }
      } on FirebaseException catch (error) {
        if (error.code != 'permission-denied') rethrow;
      }
      if (showedOwner) yield null;
    }
    if (playback &&
        (uid == null ||
            FirebaseAuth.instance.currentUser?.isAnonymous != false)) {
      throw const PrivateChatUnavailable();
    }
    yield* watchPublicProfile(
      _profileRevisions(id),
      () async =>
          (await _readPage(id: id, playback: playback)).items.firstOrNull,
      playback: playback,
    );
  }

  @visibleForTesting
  static Stream<Map<String, dynamic>?> watchPublicProfile(
    Stream<bool> revisions,
    Future<Map<String, dynamic>?> Function() read, {
    bool playback = false,
  }) => Stream.multi((sink) {
    final expiry = PrivateChatExpiry();
    var version = 0;
    var reading = false;
    var needsRead = false;
    var visible = false;
    var ended = false;
    late void Function() invalidate;
    Future<void> refresh() async {
      if (reading) return;
      reading = true;
      while (needsRead) {
        needsRead = false;
        final requested = version;
        try {
          final row = await read();
          if (requested != version) continue;
          if (playback) {
            final until = row?['privateChatUntilMs'] as int? ?? 0;
            if (until <= DateTime.now().millisecondsSinceEpoch) {
              throw const PrivateChatUnavailable();
            }
            if (!ended) expiry.watch(until, invalidate);
          }
          visible = row != null;
          sink.addSync(row);
        } catch (error, stack) {
          if (requested != version) continue;
          expiry.cancel();
          if (visible) {
            visible = false;
            sink.addSync(null);
          }
          sink.addErrorSync(error, stack);
        }
      }
      reading = false;
      if (ended) sink.closeSync();
    }

    invalidate = () {
      expiry.cancel();
      ++version;
      needsRead = true;
      if (visible) {
        visible = false;
        sink.addSync(null);
      }
      unawaited(refresh());
    };
    final subscription = revisions.listen(
      (_) {
        // A directory-wide revision may belong to another avatar. Keep the
        // current playback grant and its original deadline during the check.
        if (!playback || !visible) {
          invalidate();
          return;
        }
        ++version;
        needsRead = true;
        unawaited(refresh());
      },
      onError: (Object error, StackTrace stack) {
        expiry.cancel();
        ++version;
        needsRead = false;
        visible = false;
        sink.addErrorSync(error, stack);
      },
      onDone: () {
        expiry.cancel();
        ended = true;
        if (!reading) sink.closeSync();
      },
    );
    sink.onCancel = () {
      expiry.cancel();
      ++version;
      needsRead = false;
      return subscription.cancel();
    };
  });
}
