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

void _login(BuildContext context) {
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
    required this.heading,
    required this.bio,
    required this.onPanel,
    required this.onComposerReturn,
    required this.timeline,
    required this.favorite,
    required this.socialButton,
    required this.fanclubButton,
    required this.privateChat,
    required this.openTimeline,
    required this.openFanclub,
  });
  static const double captionHeight = 78;
  final String avatarId, heading, bio;
  final VoidCallback openTimeline, openFanclub;
  final bool privateChat;
  final Widget timeline, socialButton, fanclubButton;
  final AvatarFavoriteButton favorite;
  final ValueChanged<bool> onPanel;
  final VoidCallback onComposerReturn;
  @override
  State<CommunityActions> createState() => _CommunityActionsState();
}

class _CommunityActionsState extends State<CommunityActions> {
  static final _source = rootBundle.loadString(
    'assets/community/avatar_panel_v3.html',
  );
  late final _ref = _feed(widget.avatarId);
  final _viewer = FirebaseAuth.instance.currentUser;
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
  AppLifecycleListener? _composerReturn;
  String? _panel;
  bool get _expanded => _panel != null;
  final _writing = <String>{};

  bool get _signed => _viewer != null && !_viewer.isAnonymous;
  bool get _current =>
      mounted && FirebaseAuth.instance.currentUser?.uid == _viewer?.uid;
  bool get _visible => _data != null && _data!['visible'] != false;
  @override
  void initState() {
    super.initState();
    _subscribe();
  }

  void _subscribe() {
    if (!_signed) return;
    _summary?.cancel();
    _heart?.cancel();
    _summary = _ref
        .snapshots(includeMetadataChanges: true)
        .listen(
          (doc) {
            if (!_current) return;
            setState(() {
              _statsFailed = false;
              _data = doc.metadata.isFromCache ? null : doc.data() ?? {};
            });
            if (_panel != 'caption' && (_data == null || !_visible && _open)) {
              _history?.remove();
            }
            if (!_visible && _comments != null) _stopDiscussion();
          },
          onError: (Object _) {
            if (!_current) return;
            setState(() {
              _data = null;
              _statsFailed = true;
            });
            _stopDiscussion();
            if (_panel != 'caption') _history?.remove();
          },
        );
    if (_signed) {
      _heart = _ref
          .collection('viewers')
          .doc(_viewer!.uid)
          .collection('hearts')
          .doc('entry')
          .snapshots(includeMetadataChanges: true)
          .listen(
            (doc) {
              if (_current) {
                setState(
                  () => _liked = doc.metadata.isFromCache ? null : doc.exists,
                );
              }
            },
            onError: (Object _) {
              if (_current) {
                setState(() {
                  _liked = null;
                  _statsFailed = true;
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
        (panel == 'comments' && !_visible)) {
      return;
    }
    _history = LocalHistoryEntry(
      onRemove: () {
        _history = null;
        final returningFromComposer = _composerReturn != null;
        _composerReturn?.dispose();
        _composerReturn = null;
        if (!mounted) return;
        if (returningFromComposer && _current) widget.onComposerReturn();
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
    try {
      final m = jsonDecode(raw) as Map;
      request = m['request'] as int;
      if (!_current) throw StateError('Session ended');
      switch (m['action']) {
        case 'timeline':
          if (!_expanded && !widget.privateChat) widget.openTimeline();
        case 'fanclub':
          if (!_expanded && !widget.privateChat) widget.openFanclub();
        case 'ready':
          break;
        case 'favorite':
          if (!_expanded && widget.favorite.enabled) {
            await widget.favorite.onPressed();
          }
        case 'login':
          _login(context);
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
          if (!_signed || _data != null) _showPanel('share');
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
        case 'heart':
        case 'comment':
          if (!_signed || _data == null) throw StateError('Sign in');
          final isHeart = m['action'] == 'heart';
          final row = isHeart ? m['row'] as String : m['root'] as String;
          if ((!isHeart || row != 'entry') && (!_open || !_visible)) {
            throw StateError('Discussion closed');
          }
          if (isHeart && row == 'entry' && _liked == null) {
            throw StateError('Loading');
          }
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
      if (mounted && _current) _error(context, e);
      return jsonEncode({'request': request, 'error': 'unavailable'});
    }
  }

  String get _shareUrl {
    final project = FirebaseFirestore.instance.app.options.projectId;
    final origin = kIsWeb ? Uri.base.origin : 'https://$project.web.app';
    final route = Uri(pathSegments: ['', 'feed', widget.avatarId]);
    return Uri.parse(
      origin,
    ).replace(path: '/', fragment: route.toString()).toString();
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
    String cssColor(Color color) =>
        '#${color.toARGB32().toRadixString(16).padLeft(8, '0').substring(2)}';
    final state = {
      'ready': !_signed || _data != null,
      'panel': _panel,
      'bio': widget.bio,
      'compactType': MediaQuery.sizeOf(context).width > 600,
      'open': _open,
      'privateChat': widget.privateChat,
      'visible': _visible,
      'signedIn': _signed,
      'compose': _data?['compose'] != false,
      'heading': widget.heading,
      'initial': _viewer?.displayName ?? '',
      'hearts': _data?['hearts'] ?? 0,
      'count': _data?['comments'] ?? 0,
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
      builder: (context, snap) {
        final html = snap.data;
        return Stack(
          children: [
            if (html != null && widget.bio.isNotEmpty && !widget.privateChat)
              PositionedDirectional(
                start: 0,
                end: 60,
                bottom: 0,
                height: CommunityActions.captionHeight,
                child: Offstage(
                  offstage: _expanded,
                  child: CommunitySurface(
                    htmlSource: html,
                    captionAvatar: widget.avatarId,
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
                ),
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
                  if (!_expanded) widget.timeline,
                  if (!_expanded && !widget.privateChat) widget.socialButton,
                  Flexible(
                    key: const ValueKey('community-panel'),
                    fit: _expanded ? FlexFit.tight : FlexFit.loose,
                    child: SizedBox(
                      width: double.infinity,
                      height: _expanded
                          ? null
                          : !_signed
                          ? 52
                          : widget.privateChat
                          ? 86
                          : 178,
                      child: (_statsFailed || html == null) && !_expanded
                          ? Column(
                              children: [
                                if (_statsFailed)
                                  IconButton(
                                    icon: const Icon(Icons.refresh),
                                    tooltip: mat.refreshIndicatorSemanticLabel,
                                    onPressed: _subscribe,
                                  ),
                                if (_signed) widget.favorite,
                              ],
                            )
                          : html == null
                          ? null
                          : ListenableBuilder(
                              listenable: widget.favorite.favorites,
                              builder: (_, _) => CommunitySurface(
                                htmlSource: html,
                                railAvatar: widget.privateChat
                                    ? null
                                    : widget.avatarId,
                                railLogin: railLogin,
                                state: jsonEncode({
                                  ...state,
                                  'favoriteSelected': widget.favorite.favorites
                                      .selected(widget.avatarId),
                                  'favoriteSaving': widget.favorite.favorites
                                      .saving(widget.avatarId),
                                  'favoriteEnabled': widget.favorite.enabled,
                                  'heartConfirmed': _liked != null,
                                  'railConfirmed':
                                      !_signed ||
                                      (_liked != null &&
                                          _data != null &&
                                          widget.favorite.favorites.ready &&
                                          !widget.favorite.favorites.saving(
                                            widget.avatarId,
                                          )),
                                }),
                                onMessage: _message,
                              ),
                            ),
                    ),
                  ),
                  if (!_expanded && widget.privateChat) widget.socialButton,
                  if (!_expanded && !widget.privateChat)
                    const SizedBox(height: 10),
                  if (!_expanded) widget.fanclubButton,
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
