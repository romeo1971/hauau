import 'dart:async';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../services/embed_session.dart';
import '../services/feed_count_window.dart';
import '../services/localization_service.dart';

/// Read-only community controls for a public website embed.
class EmbedCommunity extends StatefulWidget {
  const EmbedCommunity({
    super.key,
    required this.avatarId,
    required this.heading,
    required this.bio,
    required this.timeline,
    required this.onPanel,
  });

  final String avatarId, heading, bio;
  final Widget? timeline;
  final ValueChanged<String?> onPanel;

  @protected
  Stream<int?> watchComments() =>
      feedSnapshots(
        EmbedSession.firestore.doc('avatars/$avatarId/community/feed'),
        null,
      ).map((doc) {
        final feed = doc.data();
        return feed?['visible'] == false
            ? null
            : (feed?['comments'] as num?)?.toInt() ?? 0;
      });

  @protected
  Future<Map> readComments(String? after) async {
    final result = await EmbedSession.functions
        .httpsCallable('getEmbedComments')
        .call({'avatarId': avatarId, 'after': ?after});
    return result.data as Map;
  }

  @override
  State<EmbedCommunity> createState() => _EmbedCommunityState();
}

class _EmbedCommunityState extends State<EmbedCommunity> {
  StreamSubscription<int?>? _feed;
  int? _count;
  int _revision = 0;
  final _items = <Map>[];
  String? _next, _panel;
  bool _feedFailed = false, _loading = false, _loaded = false, _failed = false;
  PageStorageBucket _position = PageStorageBucket();

  @override
  void initState() {
    super.initState();
    _watch();
  }

  @override
  void didUpdateWidget(EmbedCommunity oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.avatarId == oldWidget.avatarId) return;
    _releasePanel(oldWidget.onPanel);
    _count = null;
    _reset();
    _watch();
  }

  void _watch() {
    _feed?.cancel();
    _feedFailed = false;
    _feed = widget.watchComments().distinct().listen(
      _updateCount,
      onError: (Object error) {
        _feedFailed =
            error is! FirebaseException || error.code != 'permission-denied';
        _updateCount(null);
      },
      cancelOnError: true,
    );
  }

  void _reset() {
    _revision++;
    _loaded = _loading = _failed = false;
    _items.clear();
    _next = null;
    _position = PageStorageBucket();
  }

  void _updateCount(int? count) {
    setState(() {
      _count = count;
      _reset();
    });
    if (_panel == 'comments') {
      if (count == null) {
        _close();
      } else {
        _load();
      }
    }
  }

  Future<void> _load() async {
    if (_count == null || _loading || (_loaded && _next == null)) return;
    final revision = _revision;
    setState(() {
      _loading = true;
      _failed = false;
    });
    try {
      final page = await widget.readComments(_next);
      if (!mounted || revision != _revision) return;
      final items = List<Map>.from(page['items'] as List);
      final next = page['next'] as String?;
      setState(() {
        _items.addAll(items);
        _next = next;
        _loaded = true;
        _loading = false;
      });
    } catch (error) {
      if (!mounted || revision != _revision) return;
      if (error is FirebaseFunctionsException &&
          error.code == 'permission-denied') {
        _updateCount(null);
        return;
      }
      setState(() {
        // A removed pagination cursor requires a fresh first page.
        if (error is FirebaseFunctionsException &&
            error.code == 'failed-precondition') {
          _reset();
        }
        _loading = false;
        _failed = true;
      });
    }
  }

  void _open(String panel) {
    if (_panel != null || (panel == 'comments' && _count == null)) return;
    setState(() => _panel = panel);
    widget.onPanel(panel);
    if (panel == 'comments' && !_loaded) _load();
  }

  void _close() {
    if (_panel == null) return;
    setState(() => _panel = null);
    widget.onPanel(null);
  }

  // A new publication replaces this keyed widget while the same player may
  // remain mounted. Release the old panel's pause after the parent rebuilds.
  void _releasePanel(ValueChanged<String?> onPanel) {
    if (_panel == null) return;
    _panel = null;
    WidgetsBinding.instance.addPostFrameCallback((_) => onPanel(null));
  }

  @override
  void dispose() {
    _feed?.cancel();
    _releasePanel(widget.onPanel);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    if (_panel != null) {
      return PopScope(
        canPop: false,
        onPopInvokedWithResult: (didPop, _) {
          if (!didPop) _close();
        },
        child: _sheet(loc),
      );
    }
    return Stack(
      children: [
        PositionedDirectional(
          start: 16,
          end: 60,
          bottom: 12,
          child: GestureDetector(
            onTap: widget.bio.isEmpty ? null : () => _open('caption'),
            child: _caption(),
          ),
        ),
        if (widget.timeline != null)
          PositionedDirectional(
            end: 8,
            bottom: 140,
            child: SizedBox.square(dimension: 48, child: widget.timeline),
          ),
        if (_count != null || _feedFailed)
          PositionedDirectional(
            end: 8,
            bottom: 78,
            child: IconButton(
              padding: EdgeInsets.zero,
              constraints: const BoxConstraints.tightFor(width: 48, height: 56),
              color: Colors.white,
              tooltip: loc.t(_feedFailed ? 'offer.retry' : 'feed.show'),
              onPressed: _feedFailed
                  ? () => setState(_watch)
                  : () => _open('comments'),
              icon: _feedFailed
                  ? const Icon(Icons.refresh)
                  : Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Icon(
                          Icons.chat_bubble_outline,
                          shadows: [Shadow(blurRadius: 4)],
                        ),
                        Flexible(
                          child: FittedBox(
                            fit: BoxFit.scaleDown,
                            child: Text(
                              '$_count',
                              style: const TextStyle(
                                fontSize: 12,
                                color: Colors.white,
                                shadows: [Shadow(blurRadius: 4)],
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
            ),
          ),
      ],
    );
  }

  Widget _caption() {
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (widget.heading.isNotEmpty)
          Text(
            widget.heading,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(
              color: Colors.white,
              fontSize: 12,
              fontWeight: FontWeight.w700,
              shadows: [Shadow(blurRadius: 8)],
            ),
          ),
        if (widget.bio.isNotEmpty)
          Text(
            widget.bio,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(
              color: Color(0xD6FFFFFF),
              fontSize: 12,
              height: 1.4,
              shadows: [Shadow(blurRadius: 3)],
            ),
          ),
      ],
    );
  }

  Widget _sheet(LocalizationService loc) {
    final comments = _panel == 'comments';
    return Stack(
      children: [
        ModalBarrier(
          color: Colors.black38,
          onDismiss: _close,
          semanticsLabel: MaterialLocalizations.of(
            context,
          ).modalBarrierDismissLabel,
        ),
        Align(
          alignment: Alignment.bottomCenter,
          child: FractionallySizedBox(
            widthFactor: 1,
            heightFactor: comments ? .86 : .60,
            child: Material(
              color: Colors.white,
              borderRadius: const BorderRadius.vertical(
                top: Radius.circular(14),
              ),
              clipBehavior: Clip.antiAlias,
              textStyle: const TextStyle(
                color: Color(0xFF0A0A0A),
                fontSize: 14,
                height: 1.35,
              ),
              child: Column(
                children: [
                  Row(
                    children: [
                      const SizedBox(width: 48),
                      Expanded(
                        child: Text(
                          comments ? loc.t('feed.comments') : widget.heading,
                          textAlign: TextAlign.center,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontSize: 16,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                      CloseButton(color: Colors.black, onPressed: _close),
                    ],
                  ),
                  const Divider(height: 1, color: Colors.black12),
                  Expanded(
                    child: comments
                        ? _comments(loc)
                        : SingleChildScrollView(
                            padding: const EdgeInsets.all(16),
                            child: Text(widget.bio),
                          ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ],
    );
  }

  Widget _comments(LocalizationService loc) {
    final empty = _items.isEmpty;
    return PageStorage(
      bucket: _position,
      child: ListView.builder(
        key: const PageStorageKey('comments'),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
        itemCount:
            _items.length +
            (empty || _loading || _failed || _next != null ? 1 : 0),
        itemBuilder: (_, i) {
          if (i < _items.length) return _comment(loc, _items[i]);
          if (_loading) return const Center(child: CircularProgressIndicator());
          if (_failed || _next != null) {
            return Center(
              child: TextButton(
                onPressed: _load,
                child: Text(loc.t(_failed ? 'offer.retry' : 'timelineAd.more')),
              ),
            );
          }
          return Center(child: Text(loc.t('sharedMoments.empty')));
        },
      ),
    );
  }

  Widget _comment(LocalizationService loc, Map item) {
    String name(String field, String deleted) {
      final label = (item[field] as String?)?.trim() ?? '';
      if (item[deleted] != true) {
        return label.isEmpty ? loc.t('feed.member') : label;
      }
      final suffix = loc.t('feed.deletedUser');
      return label.isEmpty ? suffix : '$label · $suffix';
    }

    final reply = item['parentCommentId'] != null;
    final created = item['createdAt'];
    return Padding(
      padding: EdgeInsetsDirectional.only(
        start: reply ? 32 : 0,
        top: 10,
        bottom: 4,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            name('displayName', 'authorDeleted'),
            style: const TextStyle(fontWeight: FontWeight.w600),
          ),
          Text.rich(
            TextSpan(
              children: [
                if (reply)
                  TextSpan(
                    text: '@${name('replyToName', 'replyToDeleted')} ',
                    style: const TextStyle(color: Color(0xff285990)),
                  ),
                TextSpan(text: item['comment'] as String),
              ],
            ),
          ),
          if (created is int)
            Text(
              MaterialLocalizations.of(
                context,
              ).formatShortDate(DateTime.fromMillisecondsSinceEpoch(created)),
              style: const TextStyle(fontSize: 11, color: Colors.black54),
            ),
        ],
      ),
    );
  }
}
