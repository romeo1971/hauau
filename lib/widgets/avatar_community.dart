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

Future<void> _login(BuildContext context, {bool forHeart = false}) async {
  if (forHeart) {
    if (ModalRoute.isCurrentOf(context) == false) return;
    await Navigator.of(
      context,
    ).pushNamed('/sign-in', arguments: AuthScreen.votePrompt);
    return;
  }
  ScaffoldMessenger.of(context).showSnackBar(
    SnackBar(
      content: Text(_label(context, 'campaign.signIn')),
      action: SnackBarAction(
        label: _label(context, 'campaignShop.signIn'),
        onPressed: () => Navigator.of(context).pushNamed('/sign-in'),
      ),
    ),
  );
}

class CommunityActions extends StatefulWidget {
  const CommunityActions({
    super.key,
    required this.avatarId,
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
  final int? publicationEpoch;
  final bool inSwipeFeed;
  final VoidCallback? openTimeline, openFanclub;
  final bool privateChat;
  final Widget? timeline, socialButton, fanclubButton;
  final Widget? whiteLabels;
  final AvatarFavoriteButton favorite;
  final ValueChanged<bool> onPanel;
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
  StreamSubscription<QuerySnapshot<Map<String, dynamic>>>? _comments, _markers;
  Map<String, dynamic>? _data;
  List<Map<String, Object?>>? _rows;
  List<String> _likes = [];
  bool? _liked;
  int _limit = 120, _queryVersion = 0;
  bool _more = false,
      _failed = false,
      _statsFailed = false,
      _open = false,
      _sharing = false;
  LocalHistoryEntry? _history;
  AppLifecycleListener? _composerReturn, _shareVisitLifecycle;
  String? _outgoingToken, _incomingToken, _openedToken, _openingToken;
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
  @override
  void initState() {
    super.initState();
    _rail?.retain();
    _liked = _rail?.liked;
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

  Future<void> _openSharePanel() async {
    if (_expanded ||
        widget.privateChat ||
        (_signed && _data == null) ||
        !_writing.add('shareLink')) {
      return;
    }
    try {
      if (_signed) {
        _outgoingToken ??= await GhostAvatarShare.link(
          widget.avatarId,
          _viewer!.uid,
        );
      }
      if (mounted && _current && ModalRoute.isCurrentOf(context) != false) {
        _showPanel('share');
      }
    } finally {
      _writing.remove('shareLink');
    }
  }

  void _subscribe() {
    if (!_signed && (widget.privateChat || widget.privateVisitor)) return;
    _summary?.cancel();
    _heart?.cancel();
    _summary = _ref
        .snapshots(includeMetadataChanges: true)
        .listen(
          (doc) {
            if (!_current ||
                doc.metadata.isFromCache ||
                doc.metadata.hasPendingWrites) {
              return;
            }
            setState(() {
              _statsFailed = false;
              _data = doc.data() ?? {};
              _rail?.acceptTotals(_data);
            });
            if (!_signed) return;
            if (_panel != 'caption' && (_data == null || !_visible && _open)) {
              _history?.remove();
            }
            if (!_visible && _comments != null) _stopDiscussion();
          },
          onError: (Object error) {
            if (!_current) return;
            setState(() {
              if (error is FirebaseException &&
                  error.code == 'permission-denied') {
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
      _heart = feedEntryHeart(widget.avatarId, _viewer!.uid)
          .snapshots(includeMetadataChanges: true)
          .listen(
            (doc) {
              if (!_current ||
                  doc.metadata.isFromCache ||
                  doc.metadata.hasPendingWrites) {
                return;
              }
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

  void _readRows() {
    final generation = ++_queryVersion;
    _comments?.cancel();
    _comments = _ref
        .collection('threads')
        .orderBy('createdAt')
        .limit(_limit + 1)
        .snapshots(includeMetadataChanges: true)
        .listen(
          (snap) {
            if (!_current || generation != _queryVersion) return;
            setState(() {
              _failed = false;
              _more = !snap.metadata.isFromCache && snap.size > _limit;
              _rows = snap.metadata.isFromCache
                  ? null
                  : snap.docs.take(_limit).map((doc) {
                      final d = doc.data();
                      return <String, Object?>{
                        'id': doc.id,
                        'data': {
                          'displayName': d['displayName'],
                          'comment': d['comment'],
                          'replyToName': d['replyToName'],
                          'parentCommentId': d['parentCommentId'],
                          'hearts': d['hearts'] ?? 0,
                          'createdAt': (d['createdAt'] as Timestamp?)
                              ?.millisecondsSinceEpoch,
                        },
                      };
                    }).toList();
            });
          },
          onError: (Object _) {
            if (_current && generation == _queryVersion) {
              setState(() {
                _failed = true;
                _rows = null;
              });
            }
          },
        );
  }

  void _showPanel(String panel) {
    if (_history != null ||
        widget.privateChat ||
        (panel == 'caption' ? widget.bio.isEmpty : _signed && _data == null) ||
        (panel == 'comments' && (!_signed || !_visible))) {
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
        widget.onPanel(false);
        if (!_visible) _stopDiscussion();
        setState(() {
          _open = false;
          _panel = null;
        });
      },
    );
    ModalRoute.of(context)?.addLocalHistoryEntry(_history!);
    widget.onPanel(true);
    setState(() {
      _panel = panel;
      _open = panel == 'comments';
    });
    if (!_open) return;
    if (_comments == null) _readRows();
    if (_signed && _markers == null) {
      _markers = _ref
          .collection('viewers')
          .doc(_viewer!.uid)
          .collection('hearts')
          .snapshots(includeMetadataChanges: true)
          .listen(
            (snap) {
              if (_current) {
                setState(
                  () => _likes = snap.metadata.isFromCache
                      ? []
                      : snap.docs.map((d) => d.id).toList(),
                );
              }
            },
            onError: (Object _) {
              if (_current) setState(() => _likes = []);
            },
          );
    }
  }

  void _stopDiscussion() {
    ++_queryVersion;
    _comments?.cancel();
    _comments = null;
    _markers?.cancel();
    _markers = null;
    _likes = [];
    _rows = null;
    _limit = 120;
    _more = false;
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
    _stopDiscussion();
    final history = _history;
    if (history != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) => history.remove());
    }
    super.dispose();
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
          if (!_signed) await _login(context, forHeart: m['reason'] == 'heart');
        case 'open':
          if (widget.privateChat) break;
          if (_signed) {
            _showPanel('comments');
          } else {
            _login(context);
          }
        case 'close':
          _history?.remove();
        case 'share':
          await _openSharePanel();
        case 'systemShare':
          if (_panel == 'share') await _share(context);
        case 'copyLink':
          if (_panel == 'share') {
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
          if (_panel == 'share') {
            final text = '${widget.heading}\n$_shareUrl';
            final link = switch (m['target']) {
              'whatsapp' => Uri.parse(
                'https://wa.me/?text=${Uri.encodeComponent(text)}',
              ),
              'messages' => Uri.parse('sms:?body=${Uri.encodeComponent(text)}'),
              'mail' => Uri.parse(
                'mailto:?subject=${Uri.encodeComponent(widget.heading)}&body=${Uri.encodeComponent(text)}',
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
          _showPanel('caption');
        case 'more':
          if (_open && _visible && _more) {
            _limit += 120;
            _more = false;
            _readRows();
          }
        case 'retry':
          if (_open && _visible) _readRows();
        case 'report':
          if (!_signed || !_open || !_visible)
            throw StateError('Discussion closed');
          await FirebaseFunctions.instance
              .httpsCallable('moderateAvatar')
              .call({
                'avatarId': widget.avatarId,
                'kind': 'text',
                'id': m['row'],
                'action': 'report',
              });
          if (mounted && _current)
            ScaffoldMessenger.of(context).showSnackBar(
              SnackBar(content: Text(_label(context, 'access.reportSent'))),
            );
        case 'heart':
        case 'comment':
          if (!_signed) throw StateError('Sign in');
          final isHeart = m['action'] == 'heart';
          final row = isHeart ? m['row'] as String : m['root'] as String;
          if (isHeart && row == 'entry') {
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
          final key = isHeart ? 'heart/$row' : 'compose';
          if (!_writing.add(key)) throw StateError('Pending');
          try {
            if (isHeart) {
              await _write(widget.avatarId, {
                'action': 'heart',
                'liked': m['liked'] as bool,
                if (row != 'entry') 'rootId': row,
              });
            } else {
              await _write(widget.avatarId, {
                'action': 'comment',
                'text': m['text'] as String,
                'requestId': m['requestId'] as String,
                if (row.isNotEmpty) 'rootId': row,
                if ((m['replyTo'] as String).isNotEmpty)
                  'replyTo': m['replyTo'] as String,
              });
            }
          } finally {
            _writing.remove(key);
          }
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
    return GhostAvatarShare.url(
      origin,
      widget.avatarId,
      _signed ? _outgoingToken : null,
    );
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
      'commentEmojiLabel': 'Emoji',
      'commentEmojiAllLabel': 'Emoji',
      'common.close': mat.closeButtonTooltip,
      'commentSubmit': loc.t('feed.write'),
      'commentsTitle': loc.t('feed.comments'),
      'commentsLoading': loc.t('campaignAdmin.previewLoading'),
      'commentAnonymous': loc.t('feed.member'),
      'commentReplyAction': loc.t('feed.reply'),
      'reportComment': loc.t('access.report'),
      'likeListing': loc.t('feed.heart'),
      'unlikeListing': loc.t('feed.heart'),
      'commentsEmpty': loc.t('sharedMoments.empty'),
      'commentRepliesShow': "${loc.t('feed.replies')} ({n})",
      'commentRepliesHide': loc.t('feed.hide'),
      'commentSending': loc.t('feed.sending'),
      'commentSent': loc.t('feed.sent'),
      'commentRequired': loc.t('feed.write'),
      'commentSendError': loc.t('campaignLook.designWaiting'),
      'shareListing': loc.t('campaignShop.share'),
      'favorite': loc.t('navigation.favorites'),
      'more': mat.nextPageTooltip,
      'retry': loc.t('creatorLanding.retry'),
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
      'privateVisitor': widget.privateVisitor,
      if (widget.publicationEpoch != null)
        'publicationEpoch': widget.publicationEpoch,
      'previewOnly': _data == null,
      'panel': _panel,
      'bio': widget.bio,
      'compactType': MediaQuery.sizeOf(context).width > 600,
      'open': _open,
      'privateChat': widget.privateChat,
      'visible': _data == null || _visible,
      'signedIn': _signed,
      'compose': _data?['compose'] != false,
      'heading': widget.heading,
      'initial': _viewer?.displayName ?? '',
      'hearts': _data == null ? null : (_data!['hearts'] ?? 0),
      'count': _data == null ? null : (_data!['comments'] ?? 0),
      if (swipeCounts != null)
        'swipeCounts': {
          'hearts': swipeCounts.hearts,
          'comments': swipeCounts.comments,
        },
      'liked': _liked == true,
      'favoriteStart': cssColor(favoriteColors.first),
      'favoriteEnd': cssColor(favoriteColors.last),
      'rows': _rows,
      'likes': _likes,
      'more': _more,
      'readError': _failed,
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
                'compactType': MediaQuery.sizeOf(context).width > 600,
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
                                return CommunitySurface(
                                  key: kIsWeb ? ValueKey(_expanded) : null,
                                  htmlSource: html ?? '',
                                  railAvatar: widget.privateChat
                                      ? null
                                      : widget.avatarId,
                                  railLogin: railLogin,
                                  state: jsonEncode({
                                    ...state,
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
  late final _stream = _document(_feed(widget.avatarId));
  bool _busy = false;
  Future<void> _change(String setting, bool value) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await _write(widget.avatarId, {
        'action': 'settings',
        'setting': setting,
        'value': value,
      });
    } catch (e) {
      if (mounted) _error(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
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
              Text(
                loc.t(
                  'avatars.details.errorGeneric',
                  params: {'msg': snap.error.toString()},
                ),
              )
            else if (snap.data == null)
              const CircularProgressIndicator()
            else
              for (final (field, label) in [
                ('visible', 'feed.show'),
                ('compose', 'feed.write'),
              ])
                SwitchListTile(
                  title: Text(loc.t(label)),
                  value: snap.data!.data()?[field] != false,
                  onChanged: _busy ? null : (v) => _change(field, v),
                ),
          ],
        ),
      );
    },
  );
}
