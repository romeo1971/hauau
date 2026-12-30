import 'dart:async';
import 'dart:convert';
import 'community_surface_native.dart'
    if (dart.library.html) 'community_surface_web.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import 'package:share_plus/share_plus.dart';
import 'package:url_launcher/url_launcher.dart';

import '../services/localization_service.dart';
import '../services/feed_count_window.dart';
import '../services/comment_writes.dart';
import '../services/comment_names.dart';
import '../services/avatar_comment_page.dart';
import '../services/account_profile_documents.dart';
import '../services/entry_heart_writes.dart';
import '../services/ghost_avatar_share.dart';
import '../screens/auth_screen.dart' show AuthScreen;
import '../web/web_helpers.dart' as web;
import 'avatar_bookmark.dart';
import '../services/owner_start_session.dart';

typedef _Doc = DocumentReference<Map<String, dynamic>>;

_Doc _feed(String id) =>
    FirebaseFirestore.instance.doc('avatars/$id/community/feed');

Stream<T?> _confirmed<T>(
  Stream<T> source,
  SnapshotMetadata Function(T) metadata,
) => source.map((event) => metadata(event).isFromCache ? null : event);

Stream<DocumentSnapshot<Map<String, dynamic>>?> _document(_Doc doc) =>
    _confirmed(
      doc.snapshots(includeMetadataChanges: true),
      (value) => value.metadata,
    );

String _label(BuildContext context, String key) =>
    context.read<LocalizationService>().t(key);

Future<void> _write(String id, Map<String, Object> values) async {
  await FirebaseFunctions.instance.httpsCallable('avatarCommunity').call({
    'avatarId': id,
    ...values,
  });
}

void _error(BuildContext context, Object e) {
  ScaffoldMessenger.of(context).showSnackBar(
    SnackBar(
      content: Text(
        context.read<LocalizationService>().t(
          'avatars.details.errorGeneric',
          params: {'msg': e.toString()},
        ),
      ),
    ),
  );
}

class CommunityActions extends StatefulWidget {
  const CommunityActions({
    super.key,
    required this.avatarId,
    this.discussionScope = 'isolated',
    this.publicationEpoch,
    required this.heading,
    this.inSwipeFeed = false,
    required this.bio,
    required this.onPanel,
    required this.onComposerReturn,
    required this.timeline,
    this.whiteLabels,
    required this.favorite,
    required this.socialButton,
    required this.fanclubButton,
    required this.privateChat,
    this.privateVisitor = false,
    required this.openTimeline,
    required this.openFanclub,
  });
  final bool privateVisitor;
  static const double captionHeight = 78;
  final String avatarId, heading, bio;
  final String discussionScope;
  final int? publicationEpoch;
  final bool inSwipeFeed;
  final VoidCallback? openTimeline, openFanclub;
  final bool privateChat;
  final Widget? timeline, socialButton, fanclubButton;
  final Widget? whiteLabels;
  final AvatarFavoriteButton favorite;
  final ValueChanged<String?> onPanel;
  final VoidCallback? onComposerReturn;
  @override
  State<CommunityActions> createState() => _CommunityActionsState();
}

class _CommunityActionsState extends State<CommunityActions> {
  static String? _loadedDocument;
  static final _source = web
      .publicCommunityDocument()
      .then<String>(
        (html) =>
            html ??
            rootBundle.loadString('assets/community/avatar_panel_v3.html'),
      )
      .then((html) => _loadedDocument = html);
  late final _ref = _feed(widget.avatarId);
  final _viewer = FirebaseAuth.instance.currentUser;
  final _heartLogin = currentOwnerLogin();
  static final _entryHearts = EntryHeartWrites();
  StreamSubscription<DocumentSnapshot<Map<String, dynamic>>>? _summary, _heart;
  StreamSubscription<QuerySnapshot<Map<String, dynamic>>>? _markers;
  StreamSubscription<CommentRows?>? _comments;
  Map<String, dynamic>? _data;
  Map<String, Map<String, Object?>>? _rows;
  final _outsidePage = <String, Map<String, Object?>>{};
  final _outsideWatches = <String, StreamSubscription>{};
  final _discussion = CommentWrites();
  StreamSubscription<AccountProfileDocument>? _profile;
  String _commentName = '';
  AvatarCommentPage? _page;
  CommentWrites get _submissions => _page?.submissions ?? _discussion;
  Timer? _prepareTimer;
  final _nameFailures = <String>{};
  int _nameView = 0;
  Map? _commentView;
  int? _pendingCount;
  Set<String> _likes = {};
  int _discussionVersion = 0;
  bool? _liked;
  int _limit = 120, _queryVersion = 0;
  bool _more = false,
      _failed = false,
      _statsFailed = false,
      _open = false,
      _sharing = false;
  LocalHistoryEntry? _history;
  AppLifecycleListener? _composerReturn, _shareVisitLifecycle;
  AvatarShareLink? _outgoingLink;
  String? _incomingToken, _openedToken, _openingToken;
  Timer? _shareRetry;
  int _shareRetries = 0;
  String? _panel;
  bool get _expanded => _panel != null;
  final _writing = <String>{};

  bool get _signed => _viewer != null && !_viewer.isAnonymous;
  late final _rail = widget.inSwipeFeed
      ? FeedCountWindow.confirmed(
          widget.avatarId,
          private: widget.privateVisitor,
        )
      : null;
  bool get _current =>
      mounted &&
      currentOwnerLogin() == _heartLogin &&
      (_rail == null ||
          !widget.privateVisitor ||
          identical(
            _rail,
            FeedCountWindow.confirmed(widget.avatarId, private: true),
          ));
  bool get _visible => _data != null && _data!['visible'] != false;
  // The threads query itself enforces visibility AND membership. A live page
  // may be read before the counters arrive. Writes still need the summary.
  bool get _readable =>
      _visible ||
      (kIsWeb &&
          _data == null &&
          !widget.privateVisitor &&
          widget.publicationEpoch != null &&
          _rows != null &&
          _page?.current == true);
  @override
  void initState() {
    super.initState();
    _rail?.retain();
    _liked = _rail?.liked;
    _discussion.addListener(_writesChanged);
    _subscribe();
  }

  void _confirmHeart(bool liked) {
    _entryHearts.observe(_heartLogin, widget.avatarId, liked);
    _liked = liked;
    _rail?.liked = liked;
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final location = Uri.tryParse(ModalRoute.settingsOf(context)?.name ?? '');
    final token = switch (location?.pathSegments) {
      ['feed', final id]
          when id == widget.avatarId &&
              ModalRoute.isCurrentOf(context) != false =>
        location?.queryParameters['share'],
      _ => null,
    };
    if (token == _incomingToken) return;
    _incomingToken = token;
    _shareRetry?.cancel();
    _shareVisitLifecycle?.dispose();
    _shareVisitLifecycle = null;
    _shareRetries = 0;
    if (token == null || !GhostAvatarShare.tokenFormat.hasMatch(token)) return;
    _shareVisitLifecycle = AppLifecycleListener(onResume: _recordShareVisit);
    WidgetsBinding.instance.addPostFrameCallback((_) => _recordShareVisit());
  }

  Future<void> _recordShareVisit() async {
    if (!_current) return;
    final token = _incomingToken;
    bool visible() =>
        _current &&
        token == _incomingToken &&
        !widget.privateChat &&
        WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed &&
        ModalRoute.isCurrentOf(context) != false;
    if (token == null ||
        token == _openedToken ||
        token == _openingToken ||
        !visible()) {
      return;
    }
    _openingToken = token;
    try {
      await GhostAvatarShare.open(
        widget.avatarId,
        _signed ? _viewer!.uid : null,
        token,
        visible,
      );
      _openedToken = token;
    } on FirebaseFunctionsException catch (error) {
      if (visible() &&
          const {
            'unavailable',
            'deadline-exceeded',
            'internal',
            'aborted',
          }.contains(error.code) &&
          _shareRetries < 3) {
        _shareRetry?.cancel();
        _shareRetry = Timer(
          Duration(seconds: 2 << _shareRetries++),
          _recordShareVisit,
        );
      }
    } catch (_) {
      // A browser without persistent storage can still view the public avatar.
    } finally {
      if (_openingToken == token) _openingToken = null;
    }
  }

  bool get _shareReady => _panel == 'share' && _outgoingLink != null;

  Future<void> _openSharePanel() async {
    if (_expanded || !_current || ModalRoute.isCurrentOf(context) == false) {
      return;
    }
    _outgoingLink = null;
    _showPanel('share');
    if (_panel != 'share' || _shareReady || !_writing.add('shareLink')) return;
    final id = widget.avatarId;
    try {
      final link = await GhostAvatarShare.link(
        id,
        _signed ? _viewer!.uid : null,
      );
      if (_current && widget.avatarId == id) {
        setState(() => _outgoingLink = link);
      }
    } catch (_) {
      if (_current && widget.avatarId == id && _panel == 'share') {
        _history?.remove();
        rethrow;
      }
    } finally {
      _writing.remove('shareLink');
    }
  }

  void _subscribe() {
    if (!_signed && (widget.privateChat || widget.privateVisitor)) return;
    // On reload, start a previously opened thread alongside the counters.
    // The thread query checks membership separately from the public summary.
    if (_signed &&
        _heartLogin != null &&
        !widget.privateChat &&
        _acquirePage().visited) {
      _readRows();
    }
    _summary?.cancel();
    _heart?.cancel();
    _summary = feedSnapshots(_ref, _rail).listen(
      (doc) {
        if (!_current) return;
        final composeWasClosed = _data?['compose'] == false;
        setState(() {
          _statsFailed = false;
          _data = doc.data() ?? {};
          _rail?.acceptTotals(_data);
          if ((_data?['comments'] ?? 0) >= (_pendingCount ?? 0)) {
            _pendingCount = null;
          }
        });
        if (!_signed) return;
        if (_panel != 'caption' && (_data == null || !_visible && _open)) {
          _history?.remove();
        }
        if (!_visible && _page != null) _stopDiscussion();
        if (_open &&
            _visible &&
            composeWasClosed &&
            _data?['compose'] != false) {
          unawaited(_loadAuthors());
        }
        if (_visible && !widget.privateChat) _prepareComments();
      },
      onError: (Object error) {
        if (!_current) return;
        setState(() {
          if (error is FirebaseException && error.code == 'permission-denied') {
            _data = null;
            _rail?.counts = null;
          }
          _statsFailed = _data == null && _rail?.counts == null;
        });
        if (!_signed) return;
        _stopDiscussion();
        if (_panel != 'caption') _history?.remove();
      },
    );
    if (_signed) {
      _heart =
          feedSnapshots(
            feedEntryHeart(widget.avatarId, _viewer!.uid),
            _rail,
          ).listen(
            (doc) {
              if (!_current) return;
              setState(() => _confirmHeart(doc.exists));
            },
            onError: (Object error) {
              if (_current) {
                setState(() {
                  if (error is FirebaseException &&
                      error.code == 'permission-denied') {
                    _liked = null;
                    _rail?.liked = null;
                  }
                  if (_liked == null) _statsFailed = true;
                });
              }
            },
          );
    }
  }

  AvatarCommentPage _acquirePage() {
    final attach = _page == null;
    final page = _page ??= AvatarCommentPage.acquire(
      owner: _heartLogin!,
      avatar: widget.avatarId,
      version: widget.discussionScope,
      grant: widget.privateVisitor ? _rail : null,
    );
    if (attach) page.submissions.addListener(_writesChanged);
    _commentView ??= page.view;
    return page;
  }

  void _prepareComments() {
    if (_comments != null || _prepareTimer != null || _heartLogin == null) {
      return;
    }
    final count = _data?['comments'] as int? ?? 0;
    if (count == 0) return;
    final page = _acquirePage();
    if (count <= 12) {
      // Don't start a full page of reads while swiping past a busy discussion.
      _prepareTimer = Timer(const Duration(milliseconds: 180), () {
        _prepareTimer = null;
        if (_current &&
            page.current &&
            _visible &&
            _comments == null &&
            !widget.privateChat &&
            (_data?['comments'] ?? 0) > 0 &&
            (_data?['comments'] ?? 0) <= 12) {
          _readRows();
        }
      });
    }
  }

  Map<String, Object?> _row(Map<String, dynamic> data) => {
    if (data['authorDeleted'] == true) ...{
      'authorDeleted': true,
      'displayName': data['displayName'] as String? ?? '',
      'adminNote': data['adminNote'],
    },
    'comment': data['comment'],
    'parentCommentId': data['parentCommentId'],
    'hearts': data['hearts'] ?? 0,
    'createdAt': switch (data['createdAt']) {
      Timestamp stamp => stamp.millisecondsSinceEpoch,
      int ms => ms,
      _ => null,
    },
  };

  void _watchCommentName() {
    if (_profile != null || !_signed) return;
    final accounts = AccountProfileDocuments.instance;
    final uid = _viewer!.uid;
    final version = _discussionVersion;
    _commentName = accounts.commentName(uid);
    void refresh() {
      if (!_current || version != _discussionVersion) return;
      final name = accounts.commentName(uid);
      if (_commentName != name) setState(() => _commentName = name);
    }

    _profile = accounts
        .watch(uid)
        .listen((_) => refresh(), onError: (Object _) => refresh());
  }

  String? _author(String id) {
    final label = _page?.labels[id];
    final row = _confirmedRow(id);
    if (row?['authorDeleted'] == true) return row!['displayName'] as String;
    if (label?['authorDeleted'] == true) {
      return label!['displayName'] as String? ?? '';
    }
    if (label?['mine'] == true &&
        AccountProfileDocuments.instance.confirmed(_viewer!.uid) != null) {
      return _commentName;
    }
    return label?['displayName'] as String?;
  }

  Map<String, Object?> _presentRow(String id, Map<String, Object?> data) {
    final label = _page?.labels[id];
    final author = _author(id);
    final target = label?['replyToId'] as String?;
    final targetRow = target == null ? null : _confirmedRow(target);
    final deletedTarget =
        targetRow?['authorDeleted'] == true || label?['replyToDeleted'] == true;
    return {
      ...data,
      if (label?['authorDeleted'] == true) 'authorDeleted': true,
      'displayName': author,
      if (author == null || data['parentCommentId'] != null && label == null)
        'namePending': !_nameFailures.contains(id),
      if (deletedTarget) 'replyToDeleted': true,
      if (data['parentCommentId'] != null)
        'replyToName': targetRow?['authorDeleted'] == true
            ? targetRow!['displayName']
            : !deletedTarget &&
                  label?['mentionsMe'] == true &&
                  AccountProfileDocuments.instance.confirmed(_viewer!.uid) !=
                      null
            ? _commentName
            : label?['replyToName'],
    };
  }

  void _confirmLocal(String id) {
    final local = _submissions.comments.remove(id);
    if (local != null) {
      _page!.confirmLocal(id, _confirmedRow(id)?['createdAt'] as int?, {
        'mine': true,
        'displayName': local.name,
        'replyToId': local.replyTo ?? local.root,
        'replyToName': local.replyName,
      });
    }
  }

  Future<void> _visibleComments(Map message) async {
    if (!_current ||
        !_signed ||
        !_open ||
        !_readable ||
        message['version'] != _discussionVersion ||
        message['viewId'] != _nameView) {
      return;
    }
    await _resolveNames((message['ids'] as List).whereType<String>());
  }

  void _prepareNames() {
    // The panel renders roots newest first. Replies are looked up when expanded.
    final rows = _rows;
    if (rows == null) return;
    unawaited(
      _resolveNames(
        rows.keys
            .toList()
            .reversed
            .where((id) => rows[id]!['parentCommentId'] == null)
            .take(8),
      ),
    );
  }

  Future<void> _resolveNames(Iterable<String> requested) async {
    final page = _page;
    if (page == null || !page.current) return;
    bool current() => _current && page == _page && page.current;
    final ids = requested
        .where((id) {
          final row = _confirmedRow(id);
          return row != null &&
              !page.fresh(id) &&
              (row['authorDeleted'] != true || row['parentCommentId'] != null);
        })
        .toSet()
        .take(120)
        .toList();
    if (ids.isEmpty) return;
    // Older nested replies included the target only in a digest.
    // Supply sibling IDs as hints, without looking up their profiles.
    final parents = ids
        .map((id) => _confirmedRow(id)?['parentCommentId'])
        .whereType<String>()
        .toSet();
    final hints = parents.isEmpty
        ? const <String>[]
        : [
            for (final row in [...?_rows?.entries, ..._outsidePage.entries])
              if (parents.contains(row.value['parentCommentId']) &&
                  !ids.contains(row.key))
                row.key,
          ];
    try {
      await page.resolve(ids, hints);
      if (!current()) return;
      setState(() {
        _nameFailures.removeAll(ids);
        _nameFailures.addAll(ids.where((id) => page.labels[id] == null));
      });
    } catch (error) {
      if (!current()) return;
      if (error is FirebaseFunctionsException &&
          (error.code == 'permission-denied' ||
              error.code == 'unauthenticated')) {
        _stopDiscussion();
        if (_open) _history?.remove();
        return;
      }
      // Keep confirmed labels. A name lookup cannot invalidate the thread.
      setState(() => _nameFailures.addAll(ids));
      if (kDebugMode && error is FirebaseFunctionsException) {
        debugPrint('visibleNames: ${error.code}');
      }
    }
  }

  void _writesChanged() {
    if (!_current) return;
    _watchOutsidePage();
    setState(() {});
  }

  // The feed pages from the oldest thread. New comments beyond the loaded
  // page must still follow moderation without downloading all older pages.
  void _watchOutsidePage() {
    if (!_more) return;
    final version = _discussionVersion;
    for (final item in _submissions.comments.values) {
      final id = item.id;
      if (item.status != CommentStatus.sent ||
          _outsideWatches.containsKey(id)) {
        continue;
      }
      bool current() =>
          _current &&
          version == _discussionVersion &&
          _outsideWatches.containsKey(id);
      void remove() {
        if (!current()) return;
        setState(() {
          _outsideWatches.remove(id)?.cancel();
          _outsidePage.remove(id);
          _submissions.comments.remove(id);
        });
      }

      _outsideWatches[id] = _document(_ref.collection('threads').doc(id))
          .listen((doc) {
            if (!current() || doc == null || doc.metadata.hasPendingWrites) {
              return;
            }
            final data = doc.data();
            if (data == null) return remove();
            setState(() {
              _outsidePage[id] = _row(data);
              _confirmLocal(id);
            });
          }, onError: (Object _) => remove());
    }
  }

  void _readRows({int attempt = 0}) {
    final page = _acquirePage();
    final generation = ++_queryVersion;
    _comments?.cancel();
    var failures = attempt;
    final query = _ref.collection('threads').orderBy('createdAt');
    void accept(CommentRows? rows) {
      if (!_current || generation != _queryVersion) return;
      if (rows == null) {
        if (_rows != null) setState(() => _rows = null);
        return;
      }
      setState(() {
        failures = 0;
        _failed = false;
        _limit = page.limit;
        _more = rows.length > _limit;
        // Keep the last confirmed count only for the affected row.
        // Other hearts and moderation updates can arrive independently.
        _rows = {
          for (final entry in rows.entries.take(_limit))
            entry.key: ?(entry.value == null
                ? _confirmedRow(entry.key)
                : _row(entry.value!)),
        };
        for (final id in _rows!.keys) {
          _confirmLocal(id);
          _outsideWatches.remove(id)?.cancel();
          _outsidePage.remove(id);
        }
        page.acceptRows({..._rows!, ..._outsidePage});
        _watchOutsidePage();
      });
      _prepareNames();
    }

    void fail(Object e) {
      if (_current && generation == _queryVersion) {
        _comments?.cancel();
        _comments = null;
        if (e is FirebaseException && e.code == 'permission-denied') {
          _stopDiscussion();
          if (_open) _history?.remove();
          return;
        }
        final delay = commentReadDelay(e, failures);
        if (delay == null) {
          setState(() => _failed = true);
          return;
        }
        Future<void>.delayed(delay, () {
          if (_current && generation == _queryVersion && _open && _visible) {
            _readRows(attempt: failures + 1);
          }
        });
      }
    }

    _comments = page.watchRows(query, accept, fail, rowLimit: _limit);
  }

  Future<void> _login({bool forHeart = false}) =>
      AuthScreen.showAvatarSignIn(context, forHeart: forHeart);

  void _showPanel(String panel) {
    if (_history != null ||
        widget.privateChat ||
        (panel == 'caption' && widget.bio.isEmpty) ||
        (panel == 'share' && _signed && _data == null) ||
        (panel == 'comments' && (!_signed || !_readable))) {
      return;
    }
    _history = LocalHistoryEntry(
      onRemove: () {
        _history = null;
        final returningFromComposer = _composerReturn != null;
        _composerReturn?.dispose();
        _composerReturn = null;
        if (!mounted) return;
        if (returningFromComposer && _current) widget.onComposerReturn?.call();
        widget.onPanel(null);
        if (!_readable) _stopDiscussion();
        setState(() {
          _open = false;
          _panel = null;
        });
      },
    );
    ModalRoute.of(context)?.addLocalHistoryEntry(_history!);
    widget.onPanel(panel);
    setState(() {
      _panel = panel;
      _open = panel == 'comments';
    });
    if (!_open) return;
    ++_nameView;
    _prepareTimer?.cancel();
    _prepareTimer = null;
    _acquirePage().markOpened();
    if (_data?['compose'] != false) unawaited(_loadAuthors());
    _watchCommentName();
    _watchMarkers();
    if (_comments == null) _readRows();
    if (_rows != null) _prepareNames();
  }

  Future<void> _loadAuthors() async {
    final page = _page;
    if (page == null || !page.current) return;
    await page.authors.load({'avatarId': widget.avatarId});
    if (_current && page == _page && page.current) setState(() {});
  }

  void _watchMarkers() {
    if (_signed && _markers == null) {
      final version = _discussionVersion;
      _markers = _page!.watchHearts(
        _ref.collection('viewers').doc(_viewer!.uid).collection('hearts'),
        (snap) {
          if (_current &&
              version == _discussionVersion &&
              !snap.metadata.isFromCache) {
            setState(() {
              _likes = {
                for (final doc in snap.docs)
                  if (!doc.metadata.hasPendingWrites || _likes.contains(doc.id))
                    doc.id,
              };
              _discussion.observeLikes(_likes);
            });
          }
        },
        (Object error) {
          if (_current && version == _discussionVersion) {
            if (error is FirebaseException &&
                error.code == 'permission-denied') {
              _stopDiscussion();
              if (_open) _history?.remove();
              return;
            }
            setState(() => _likes = {});
          }
        },
      );
    }
  }

  void _stopDiscussion({bool leaving = false}) {
    ++_discussionVersion;
    _prepareTimer?.cancel();
    _prepareTimer = null;
    _profile?.cancel();
    _profile = null;
    _commentName = '';
    ++_nameView;
    _nameFailures.clear();
    _page?.submissions.removeListener(_writesChanged);
    if (leaving) {
      _page?.view = _commentView;
      _page?.release();
    } else {
      _page?.discard();
    }
    _page = null;
    _discussion.clear();
    _commentView = null;
    _pendingCount = null;
    for (final watch in _outsideWatches.values) {
      watch.cancel();
    }
    _outsideWatches.clear();
    _outsidePage.clear();
    ++_queryVersion;
    _comments?.cancel();
    _comments = null;
    _markers?.cancel();
    _markers = null;
    _likes = {};
    _rows = null;
    _limit = 120;
    _more = false;
    _failed = false;
  }

  @override
  void dispose() {
    _rail?.release();
    _shareRetry?.cancel();
    _shareVisitLifecycle?.dispose();
    _composerReturn?.dispose();
    _composerReturn = null;
    _summary?.cancel();
    _heart?.cancel();
    _stopDiscussion(leaving: true);
    _discussion.dispose();
    final history = _history;
    if (history != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) => history.remove());
    }
    super.dispose();
  }

  Map<String, Object?>? _confirmedRow(String id) =>
      _rows?[id] ?? _outsidePage[id];

  Future<void> _saveCommentHeart(String row, bool liked) async {
    final uid = _viewer!.uid;
    final version = _discussionVersion;
    final avatar = widget.avatarId;
    final marker = _ref
        .collection('viewers')
        .doc(uid)
        .collection('hearts')
        .doc(row);
    final batch = _ref.firestore.batch();
    if (liked) {
      batch.set(marker, {'uid': uid, 'liked': true});
    } else {
      batch.delete(marker);
    }
    // Both changes must pass the rules together. Never recreate a removed row.
    batch.update(_ref.collection('threads').doc(row), {
      'hearts': FieldValue.increment(liked ? 1 : -1),
    });
    try {
      await batch.commit();
    } on FirebaseException catch (error) {
      // Older deployed rules reject the entire batch. Only on a definitive
      // denial can the existing idempotent callable recheck access safely.
      if (error.code != 'permission-denied' ||
          !_current ||
          version != _discussionVersion ||
          avatar != widget.avatarId ||
          !_visible) {
        rethrow;
      }
      await _write(avatar, {'action': 'heart', 'liked': liked, 'rootId': row});
    }
  }

  Future<void> _submitComment(Map message) async {
    if (_page?.current != true) throw StateError('Discussion closed');
    final id = message['requestId'] as String;
    if (_confirmedRow(id) != null) return;
    final existing = _submissions.comments[id];
    if (message['action'] == 'retryComment'
        ? existing?.status != CommentStatus.failed
        : existing != null) {
      return;
    }
    final root = message['root'] as String? ?? '';
    final reply = message['replyTo'] as String? ?? '';
    final target =
        existing?.replyTo ??
        existing?.root ??
        (reply.isNotEmpty ? reply : root);
    if (target.isNotEmpty && _confirmedRow(target)?['authorDeleted'] == true) {
      throw StateError('Comment unavailable');
    }
    final authors = _page!.authors;
    final chosen = message['authorAvatarId'] as String?;
    if (existing == null &&
        (authors.items == null ||
            (authors.items!.isNotEmpty &&
                !authors.items!.any((item) => item['id'] == chosen)))) {
      throw StateError('Author unavailable');
    }
    if (existing == null) authors.selected = chosen;
    final comment =
        existing ??
        LocalComment(
          id: id,
          text: message['text'] as String,
          authorAvatarId: chosen,
          name: _commentName,
          root: root.isEmpty ? null : root,
          replyTo: reply.isEmpty ? null : reply,
          replyName: reply.isEmpty
              ? null
              : _submissions.comments[reply]?.name ?? _author(reply),
        );
    final avatar = widget.avatarId;
    // Keep provisional counts out of the confirmed rail and startup caches.
    _pendingCount = (_pendingCount ?? _data?['comments'] as int? ?? 0) + 1;
    await _submissions.send(comment, (data) => _write(avatar, data));
    if (_current &&
        _submissions.comments[id] == comment &&
        comment.status == CommentStatus.failed &&
        _pendingCount != null) {
      setState(() {
        final count = _pendingCount! - 1;
        _pendingCount = count > (_data?['comments'] ?? 0) ? count : null;
      });
    }
  }

  Future<String> _message(String raw) async {
    int? request;
    var reportError = true;
    final rail = _rail;
    rail?.retain();
    try {
      final m = jsonDecode(raw) as Map;
      request = m['request'] as int;
      if (!_current) throw StateError('Session ended');
      switch (m['action']) {
        case 'timeline':
          if (!_expanded && !widget.privateChat) widget.openTimeline?.call();
        case 'fanclub':
          if (!_expanded && !widget.privateChat) widget.openFanclub?.call();
        case 'ready':
          break;
        case 'favorite':
          if (!_expanded && widget.favorite.enabled) {
            await widget.favorite.onPressed();
          }
        case 'login':
          if (!_signed) await _login(forHeart: m['reason'] == 'heart');
        case 'open':
          if (widget.privateChat) break;
          if (_signed) {
            _showPanel('comments');
          } else {
            await _login();
          }
        case 'visibleComments':
          reportError = false;
          await _visibleComments(m);
          return '';
        case 'commentView':
          if (_open && _readable && _comments != null) {
            _commentView = m['view'] as Map?;
          }
          return '';
        case 'close':
          if (_open && _readable) _commentView = m['view'] as Map?;
          _history?.remove();
        case 'share':
          await _openSharePanel();
        case 'systemShare':
          if (_shareReady) await _share(context);
        case 'copyLink':
          if (_shareReady) {
            await Clipboard.setData(ClipboardData(text: _shareUrl));
            if (mounted) {
              ScaffoldMessenger.of(context).showSnackBar(
                SnackBar(
                  content: Text(_label(context, 'creatorLanding.copied')),
                ),
              );
            }
          }
        case 'shareTarget':
          if (_shareReady) {
            final title = _outgoingLink!.isPublic ? widget.heading : 'hauau';
            final text = '$title\n$_shareUrl';
            final link = switch (m['target']) {
              'whatsapp' => Uri.parse(
                'https://wa.me/?text=${Uri.encodeComponent(text)}',
              ),
              'messages' => Uri.parse('sms:?body=${Uri.encodeComponent(text)}'),
              'mail' => Uri.parse(
                'mailto:?subject=${Uri.encodeComponent(title)}&body=${Uri.encodeComponent(text)}',
              ),
              _ => null,
            };
            if (link != null && !_sharing) {
              _sharing = true;
              final panel = _history;
              final composer =
                  kIsWeb && (link.scheme == 'sms' || link.scheme == 'mailto');
              _composerReturn?.dispose();
              _composerReturn = null;
              try {
                if (!_signed &&
                    m['target'] == 'whatsapp' &&
                    web.openGuestShare(widget.avatarId, link, () {
                      if (_current && _history == panel) panel?.remove();
                    })) {
                  // Leave the paused hero visible behind WhatsApp. The history
                  // entry releases playback when this avatar becomes active again.
                  if (_current && _history == panel) {
                    setState(() => _panel = null);
                  }
                  break;
                }
                if (composer) {
                  _composerReturn = AppLifecycleListener(
                    onResume: () {
                      if (_current && _history == panel) panel?.remove();
                    },
                  );
                }
                final opened = await launchUrl(
                  link,
                  mode: LaunchMode.externalApplication,
                  webOnlyWindowName: composer ? '_self' : null,
                );
                if (_current && _history == panel) {
                  if (opened) {
                    // A protocol launch returns while the composer is still
                    // open. The existing panel holds the playback position.
                    if (!composer) panel?.remove();
                  } else {
                    _composerReturn?.dispose();
                    _composerReturn = null;
                    await _copyLink(_shareUrl);
                  }
                }
              } catch (_) {
                _composerReturn?.dispose();
                _composerReturn = null;
                rethrow;
              } finally {
                _sharing = false;
              }
            }
          }
        case 'caption':
          // Ignore delayed browser events once the sign-in form is open.
          if (kIsWeb && !_signed && ModalRoute.of(context)?.isCurrent != true) {
            break;
          }
          _showPanel('caption');
        case 'more':
          if (_open && _visible && _more) {
            _limit += 120;
            _more = false;
            _readRows();
          }
        case 'report':
          if (!_signed || !_open || !_visible) {
            throw StateError('Discussion closed');
          }
          final id = m['row'] as String;
          await _discussion.report(id, () async {
            await FirebaseFunctions.instance
                .httpsCallable('moderateAvatar')
                .call({
                  'avatarId': widget.avatarId,
                  'kind': 'text',
                  'id': id,
                  'action': 'report',
                });
          });
        case 'retryAuthors':
          if (_open && _signed && _readable) await _loadAuthors();
        case 'comment':
        case 'retryComment':
          if (!_signed || !_open || !_visible || _data?['compose'] == false) {
            throw StateError('Discussion closed');
          }
          await _submitComment(m);
        case 'heart':
          if (!_signed) throw StateError('Sign in');
          final row = m['row'] as String;
          if (row == 'entry') {
            final viewer = _heartLogin;
            if (viewer == null || viewer != currentOwnerLogin()) {
              throw StateError('Session ended');
            }
            final id = widget.avatarId;
            reportError = _entryHearts.pending(viewer, id) == null;
            await _entryHearts.set(
              viewer,
              id,
              m['liked'] as bool,
              save: (liked) => _write(id, {'action': 'heart', 'liked': liked}),
              onConfirmed: (liked) {
                if (_current && widget.avatarId == id) {
                  setState(() => _confirmHeart(liked));
                } else if (viewer == currentOwnerLogin()) {
                  // A swipe can dispose the sender before the server replies.
                  // This record belongs to the access grant at click time.
                  rail?.liked = liked;
                }
              },
            );
            break;
          }
          if (!_open || !_visible) throw StateError('Discussion closed');
          final comment = _confirmedRow(row);
          if (!RegExp(r'^[A-Za-z0-9]{20}$').hasMatch(row) ||
              (comment == null &&
                  _submissions.comments[row]?.status != CommentStatus.sent)) {
            throw StateError('Comment unavailable');
          }
          final liked = m['liked'] as bool;
          await _discussion.heart(
            row,
            liked,
            comment?['hearts'] as int? ?? 0,
            () => _saveCommentHeart(row, liked),
          );
      }
      return jsonEncode({'request': request});
    } catch (e) {
      if (reportError && mounted && _current) _error(context, e);
      return jsonEncode({'request': request, 'error': 'unavailable'});
    } finally {
      rail?.release();
    }
  }

  String get _shareUrl {
    final project = FirebaseFirestore.instance.app.options.projectId;
    final origin = kIsWeb ? Uri.base.origin : 'https://$project.web.app';
    return GhostAvatarShare.previewUrl(origin, widget.avatarId, _outgoingLink!);
  }

  Future<void> _share(BuildContext anchor) async {
    if (_sharing) return;
    setState(() => _sharing = true);
    final url = _shareUrl;
    final box = anchor.findRenderObject() as RenderBox;
    try {
      final result = await SharePlus.instance.share(
        ShareParams(
          text: url,
          sharePositionOrigin: box.localToGlobal(Offset.zero) & box.size,
        ),
      );
      if (result.status != ShareResultStatus.unavailable || !mounted) return;
      await _copyLink(url);
    } catch (_) {
      if (mounted) await _copyLink(url);
    } finally {
      if (mounted) setState(() => _sharing = false);
    }
  }

  Future<void> _copyLink(String url) async {
    if (!mounted) return;
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(_label(ctx, 'campaignShop.share')),
        content: SelectableText(url),
        actions: [
          TextButton.icon(
            icon: const Icon(Icons.copy),
            label: Text(_label(ctx, 'creatorLanding.copy')),
            onPressed: () async {
              try {
                await Clipboard.setData(ClipboardData(text: url));
                if (ctx.mounted) Navigator.pop(ctx);
                if (mounted) {
                  ScaffoldMessenger.of(context).showSnackBar(
                    SnackBar(
                      content: Text(_label(context, 'creatorLanding.copied')),
                    ),
                  );
                }
              } catch (e) {
                if (ctx.mounted) _error(ctx, e);
              }
            },
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    if (!_current) return const SizedBox.shrink();
    final loc = context.watch<LocalizationService>(),
        mat = MaterialLocalizations.of(context);
    final labels = <String, String>{
      'commentTextPlaceholderFor': "${loc.t('feed.write')} · {name}",
      'commentTextPlaceholder': loc.t('feed.write'),
      'commentEmojiAllLabel': 'Emoji',
      'common.close': mat.closeButtonTooltip,
      'commentSubmit': loc.t('feed.write'),
      'commentsTitle': loc.t('feed.comments'),
      'commentsLoading': loc.t('creatorAd.loading'),
      'commentAnonymous': loc.t('feed.member'),
      'commentDeletedUser': loc.t('feed.deletedUser'),
      'commentAdminNote': loc.t('feed.adminNote'),
      'commentChooseAvatar': loc.t('feed.chooseAvatar'),
      'commentReplyAction': loc.t('feed.reply'),
      'reportComment': loc.t('access.report'),
      'reportSent': loc.t('access.reportSent'),
      'tryAgain': loc.t('campaignShop.retryTranslation'),
      'likeListing': loc.t('feed.heart'),
      'unlikeListing': loc.t('feed.heart'),
      'commentsEmpty': loc.t('sharedMoments.empty'),
      'commentRepliesShow': "${loc.t('feed.replies')} ({n})",
      'commentRepliesHide': loc.t('feed.hide'),
      'commentSending': loc.t('feed.sending'),
      'commentSent': loc.t('feed.sent'),
      'commentRequired': loc.t('feed.write'),
      'commentSendError': loc.t('avatars.details.saveFailed'),
      'shareListing': loc.t('campaignShop.share'),
      'favorite': loc.t('navigation.favorites'),
      'more': mat.nextPageTooltip,
      'commentsUnavailable': loc.t('access.unavailable'),
      'copy': loc.t('creatorLanding.copy'),
      'mail': loc.t('campaignShop.email'),
      'captionMore': mat.moreButtonTooltip,
    };
    final owner = currentOwnerLogin();
    final railLogin = owner == null || owner.login == null
        ? ''
        : jsonEncode({
            'project': owner.project,
            'uid': owner.uid,
            'login': owner.login,
          });
    final favoriteColors = AvatarFavoriteButton.gradientOf(context).colors;
    final swipeCounts = _data == null && !widget.privateChat
        ? _rail?.counts
        : null;
    String cssColor(Color color) =>
        '#${color.toARGB32().toRadixString(16).padLeft(8, '0').substring(2)}';
    final state = {
      'ready': !_signed || _data != null,
      'commentsReady': _signed && _readable,
      'preparedComments': kIsWeb && _open && _rows != null,
      if (kIsWeb && widget.inSwipeFeed && !_signed)
        'loginPromptReady': loc.hasLoaded(loc.activeCode),
      'privateVisitor': widget.privateVisitor,
      if (widget.publicationEpoch != null)
        'publicationEpoch': widget.publicationEpoch,
      'previewOnly': _data == null,
      'panel': _panel,
      'sharePending': _panel == 'share' && !_shareReady,
      'bio': widget.bio,
      'open': _open,
      'privateChat': widget.privateChat,
      'visible': _data == null || _visible,
      'signedIn': _signed,
      'compose': _data != null && _data?['compose'] != false,
      'heading': widget.heading,
      'initial': _commentName,
      'hearts': _data == null ? null : (_data!['hearts'] ?? 0),
      'count': _data == null ? null : (_data!['comments'] ?? 0),
      'pendingCount': ?_pendingCount,
      if (swipeCounts != null)
        'swipeCounts': {
          'hearts': swipeCounts.hearts,
          'comments': swipeCounts.comments,
        },
      'liked': _liked == true,
      'favoriteStart': cssColor(favoriteColors.first),
      'favoriteEnd': cssColor(favoriteColors.last),
      'readError': _failed,
      if (_open) ...{
        'authorChoices': _page?.authors.items,
        'authorsFailed': _page?.authors.failed == true,
        'selectedAuthor': _page?.authors.selected,
        'discussionVersion': _discussionVersion,
        'nameView': _nameView,
        'view': _commentView,
        'rows': _rows == null
            ? (_visible && (_data!['comments'] ?? 0) == 0 ? const [] : null)
            : [
                for (final row in [..._rows!.entries, ..._outsidePage.entries])
                  {'id': row.key, 'data': _presentRow(row.key, row.value)},
              ],
        'local': [
          for (final item in _submissions.comments.values)
            {
              'id': item.id,
              'data': {
                'displayName': _commentName,
                'comment': item.text,
                'replyToName':
                    item.replyTo != null && _confirmedRow(item.replyTo!) != null
                    ? _author(item.replyTo!)
                    : item.replyName,
                'parentCommentId': item.root,
                'createdAt': item.createdAt,
                'status': item.status.name,
              },
            },
        ],
        'reports': _discussion.reports.map(
          (id, status) => MapEntry(id, status.name),
        ),
        'commentHearts': {
          for (final entry in _discussion.hearts.entries)
            entry.key: {
              'liked': entry.value.liked,
              'count': entry.value.count,
              'saving': !entry.value.saved,
            },
        },
        'likes': _likes.toList(),
        'more': _more,
      },
      'labels': labels,
      'lang': loc.activeCode,
      'rtl': Directionality.of(context) == TextDirection.rtl,
    };
    return FutureBuilder(
      future: _source,
      initialData: _loadedDocument,
      builder: (context, snap) {
        final html = snap.data;
        final homeCaption = supportsHomeCaption;
        Widget caption() {
          if (widget.heading.isEmpty &&
              widget.bio.isEmpty &&
              !widget.privateVisitor) {
            return const SizedBox.shrink();
          }
          return Offstage(
            offstage: _expanded,
            child: CommunitySurface(
              htmlSource: html ?? '',
              homeCaption: homeCaption,
              captionAvatar: widget.avatarId,
              railLogin: railLogin,
              state: jsonEncode({
                'captionOnly': true,
                'heading': widget.heading,
                'bio': widget.bio,
                'lang': loc.activeCode,
                'rtl': Directionality.of(context) == TextDirection.rtl,
                'labels': {'captionMore': mat.moreButtonTooltip},
              }),
              onMessage: _message,
            ),
          );
        }

        return Stack(
          children: [
            if ((homeCaption || html != null) && !widget.privateChat)
              PositionedDirectional(
                start: 0,
                end: 60,
                bottom: 0,
                height: CommunityActions.captionHeight,
                child: caption(),
              ),
            PositionedDirectional(
              key: const ValueKey('avatar-action-rail'),
              top: _expanded ? 0 : null,
              start: _expanded ? 0 : null,
              end: _expanded ? 0 : 8,
              bottom: _expanded
                  ? 0
                  : widget.privateChat
                  ? 60
                  : CommunityActions.captionHeight,
              width: _expanded ? null : 48,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (!_expanded && widget.whiteLabels != null)
                    SizedBox.square(dimension: 48, child: widget.whiteLabels),
                  if (!_expanded && widget.timeline != null)
                    SizedBox.square(dimension: 48, child: widget.timeline),
                  if (!_expanded &&
                      !widget.privateChat &&
                      widget.socialButton != null)
                    SizedBox(height: 40, child: widget.socialButton),
                  Flexible(
                    key: const ValueKey('community-panel'),
                    fit: _expanded ? FlexFit.tight : FlexFit.loose,
                    child: SizedBox(
                      width: double.infinity,
                      height: _expanded
                          ? null
                          : widget.privateChat
                          ? 86
                          : 178,
                      child: _statsFailed && _signed && !_expanded
                          ? Column(
                              children: [
                                SizedBox(height: widget.privateChat ? 6 : 7),
                                SizedBox(
                                  height: 45,
                                  child: IconButton(
                                    icon: const Icon(Icons.refresh),
                                    tooltip: mat.refreshIndicatorSemanticLabel,
                                    onPressed: _subscribe,
                                  ),
                                ),
                                SizedBox(height: widget.privateChat ? 2 : 7),
                                if (_signed)
                                  SizedBox(height: 30, child: widget.favorite),
                              ],
                            )
                          : html == null &&
                                (_expanded ||
                                    widget.privateChat ||
                                    !supportsHomeCaption)
                          ? null
                          : ListenableBuilder(
                              listenable: Listenable.merge([
                                widget.favorite.favorites,
                                _entryHearts,
                                _rail,
                              ]),
                              builder: (_, _) {
                                final favorites = widget.favorite.favorites;
                                final star = favorites.selection(
                                  widget.avatarId,
                                  previousCard: _current
                                      ? _rail?.favorite
                                      : null,
                                );
                                if (star.confirmed) {
                                  _rail?.favorite = star.selected;
                                }
                                final confirmedHeart = _current
                                    ? (_rail == null ? _liked : _rail.liked)
                                    : null;
                                Widget panel([
                                  Size? bounds,
                                ]) => CommunitySurface(
                                  key: kIsWeb ? ValueKey(_expanded) : null,
                                  htmlSource: html ?? '',
                                  railAvatar: widget.privateChat
                                      ? null
                                      : widget.avatarId,
                                  railLogin: railLogin,
                                  state: jsonEncode({
                                    ...state,
                                    if (bounds != null)
                                      'commentBounds': [
                                        bounds.width,
                                        bounds.height,
                                      ],
                                    'liked': confirmedHeart == true,
                                    'pendingHeart': _entryHearts.pending(
                                      _heartLogin,
                                      widget.avatarId,
                                    ),
                                    'favoriteSelected': ?star.selected,
                                    'favoriteSaving': star.saving,
                                    'favoriteEnabled': widget.favorite.enabled,
                                    'favoriteConfirmed': star.confirmed,
                                    'heartConfirmed': confirmedHeart != null,
                                    'railConfirmed':
                                        !_signed ||
                                        (confirmedHeart != null &&
                                            _data != null &&
                                            star.confirmed),
                                  }),
                                  onMessage: _message,
                                );
                                if (kIsWeb && _open) {
                                  return LayoutBuilder(
                                    builder: (_, box) => panel(box.biggest),
                                  );
                                }
                                return panel();
                              },
                            ),
                    ),
                  ),
                  if (!_expanded && widget.privateChat)
                    SizedBox(height: 40, child: widget.socialButton),
                  if (!_expanded && !widget.privateChat)
                    const SizedBox(height: 10),
                  if (!_expanded && widget.fanclubButton != null)
                    SizedBox.square(dimension: 48, child: widget.fanclubButton),
                ],
              ),
            ),
          ],
        );
      },
    );
  }
}

class CommunitySettings extends StatefulWidget {
  const CommunitySettings({super.key, required this.avatarId});
  final String avatarId;
  @override
  State<CommunitySettings> createState() => _CommunitySettingsState();
}

class _CommunitySettingsState extends State<CommunitySettings> {
  final _pending = <String, ({bool value, Object token})>{};
  late final _stream = _document(_feed(widget.avatarId)).map((doc) {
    if (doc != null) {
      _pending.removeWhere(
        (key, target) => (doc.data()?[key] != false) == target.value,
      );
    }
    return doc;
  });
  Future<void> _change(String setting, bool value) async {
    if (_pending.containsKey(setting)) return;
    final change = (value: value, token: Object());
    setState(() => _pending[setting] = change);
    try {
      await _write(widget.avatarId, {
        'action': 'settings',
        'setting': setting,
        'value': value,
      });
    } catch (e) {
      if (mounted && _pending[setting] == change) {
        setState(() => _pending.remove(setting));
        _error(context, e);
      }
    }
  }

  @override
  Widget build(BuildContext context) => StreamBuilder(
    stream: _stream,
    builder: (ctx, snap) {
      final loc = context.watch<LocalizationService>();
      return SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              title: Text(loc.t('feed.comments')),
              trailing: CloseButton(onPressed: () => Navigator.pop(context)),
            ),
            if (snap.hasError)
              Text(loc.t('access.unavailable'))
            else if (snap.data == null)
              const CircularProgressIndicator()
            else
              for (final (field, label) in [
                ('visible', 'feed.show'),
                ('compose', 'feed.write'),
              ])
                SwitchListTile(
                  title: Text(loc.t(label)),
                  value:
                      _pending[field]?.value ??
                      (snap.data!.data()?[field] != false),
                  onChanged: _pending.containsKey(field)
                      ? null
                      : (v) => _change(field, v),
                ),
          ],
        ),
      );
    },
  );
}
