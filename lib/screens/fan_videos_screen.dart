import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/material.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:image_picker/image_picker.dart';
import 'package:provider/provider.dart';
import 'package:video_player/video_player.dart';
import '../services/circle_service.dart';
import '../services/fan_video_service.dart';
import '../services/localization_service.dart';
import '../widgets/account_session_view.dart';
import '../widgets/media/timeline_preview_source.dart';
import '../widgets/vertical_media_feed.dart';
import '../widgets/circle_cover_image.dart';
import 'circle_post_screen.dart';
import '../helpers/fan_camera.dart'
    if (dart.library.html) '../helpers/fan_camera_web.dart';

Future<void> openReportedVideo(
  BuildContext context,
  String avatarId,
  String id,
) {
  final api = FanVideoService(avatarId);
  return Navigator.push<void>(
    context,
    MaterialPageRoute(
      builder: (_) => AccountSessionView(
        ownerAvatarId: avatarId,
        child: Scaffold(
          appBar: AppBar(),
          body: _FanClip(api: api, row: {'id': id}, cache: {}, positions: {}),
        ),
      ),
    ),
  );
}

class _FanPlayer extends StatefulWidget {
  const _FanPlayer({
    required this.api,
    required this.circles,
    required this.circle,
    required this.rows,
    required this.index,
    required this.cache,
    required this.positions,
    this.next,
  });
  final FanVideoService api;
  final CircleService circles;
  final CircleRow? circle;
  final _Rows rows;
  final int index;
  final Map<String, Uint8List> cache;
  final Map<String, Duration> positions;
  final Future<_Rows> Function()? next;
  @override
  State<_FanPlayer> createState() => _FanPlayerState();
}

class _FanPlayerState extends State<_FanPlayer> {
  late final List<CircleRow> rows = List.of(widget.rows);
  late int index = widget.index;
  late final pages = PageController(initialPage: index);
  bool loading = false, ended = false;
  Object? error;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => more());
  }

  Future<void> more() async {
    if (loading || ended || widget.next == null || index < rows.length - 2)
      return;
    loading = true;
    try {
      final extra = await widget.next!();
      if (mounted)
        setState(() {
          rows.addAll(extra);
          ended = extra.isEmpty;
          error = null;
        });
    } catch (e) {
      if (mounted) setState(() => error = e);
    } finally {
      loading = false;
    }
  }

  @override
  void dispose() {
    pages.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    backgroundColor: Colors.black,
    body: Stack(
      children: [
        VerticalMediaFeed(
          controller: pages,
          itemCount: rows.length,
          onPageChanged: (i) {
            setState(() => index = i);
            more();
          },
          itemBuilder: (_, i) {
            final r = rows[i];
            if (i != index) return const ColoredBox(color: Colors.black);
            if (r['original'] == true)
              return CirclePostScreen(
                service: widget.circles,
                circle: widget.circle!,
                postIndex: r['index'],
                fixedPost: true,
              );
            return _FanClip(
              key: ValueKey(r['id']),
              api: widget.api,
              row: r,
              cache: widget.cache,
              positions: widget.positions,
            );
          },
        ),
        if (rows[index]['original'] != true)
          const SafeArea(child: CloseButton(color: Colors.white)),
        if (error != null)
          Align(
            alignment: Alignment.bottomRight,
            child: IconButton(
              onPressed: more,
              icon: const Icon(Icons.refresh, color: Colors.white),
            ),
          ),
      ],
    ),
  );
}

class _FanClip extends StatefulWidget {
  const _FanClip({
    super.key,
    required this.api,
    required this.row,
    required this.cache,
    required this.positions,
  });
  final FanVideoService api;
  final CircleRow row;
  final Map<String, Uint8List> cache;
  final Map<String, Duration> positions;
  @override
  State<_FanClip> createState() => _FanClipState();
}

class _FanClipState extends State<_FanClip> with WidgetsBindingObserver {
  bool reporting = false;
  Future<void> report() async {
    if (reporting || !widget.api.current) return;
    setState(() => reporting = true);
    try {
      await FirebaseFunctions.instance.httpsCallable('moderateAvatar').call({
        'avatarId': widget.api.avatar,
        'id': id,
        'kind': 'video',
        'action': 'report',
      });
      if (mounted)
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              context.read<LocalizationService>().t('access.reportSent'),
            ),
          ),
        );
    } catch (e) {
      if (mounted)
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(e.toString())));
    } finally {
      if (mounted) setState(() => reporting = false);
    }
  }

  VideoPlayerController? player;
  TimelinePreviewSource? source;
  StreamSubscription<DocumentSnapshot>? access;
  bool failed = false, revoked = false;
  String get id => widget.row['id'];
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    open();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed) player?.pause();
  }

  Future<void> open() async {
    try {
      var bytes = widget.cache[id];
      if (bytes != null) {
        await widget.api.call('read', {'id': id, 'validateOnly': true});
      } else {
        bytes = await widget.api.video(id);
      }
      if (!mounted || revoked || !widget.api.current) return;
      widget.cache.remove(id);
      while (widget.cache.isNotEmpty &&
          widget.cache.values.fold<int>(bytes.length, (n, b) => n + b.length) >
              16 * 1024 * 1024) {
        widget.cache.remove(widget.cache.keys.first);
      }
      if (bytes.length <= 16 * 1024 * 1024) widget.cache[id] = bytes;
      final s = await TimelinePreviewSource.open(
        'data:video/mp4;base64,${base64Encode(bytes)}',
      );
      if (!mounted || revoked) {
        await s.dispose();
        return;
      }
      source = s;
      final p = player = s.video();
      await p.initialize();
      if (!mounted || revoked) return;
      access = FirebaseFirestore.instance
          .doc('avatars/${widget.api.avatar}/fanVideos/$id/access/state')
          .snapshots()
          .listen((snap) {
            if (!snap.metadata.isFromCache && !snap.exists) invalidate();
          }, onError: (_) => invalidate());
      final position = widget.positions[id];
      if (position != null && position < p.value.duration)
        await p.seekTo(position);
      if (!mounted || revoked) return;
      setState(() {});
      await p.play();
    } catch (_) {
      if (mounted) {
        widget.cache.remove(id);
        setState(() => failed = true);
      }
    }
  }

  void invalidate() {
    if (!mounted || revoked) return;
    player?.pause();
    widget.cache.remove(id);
    widget.positions.remove(id);
    setState(() => revoked = true);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    access?.cancel();
    final p = player, s = source;
    if (!revoked && p != null && p.value.isInitialized)
      widget.positions[id] = p.value.position;
    unawaited(
      (p?.dispose() ?? Future<void>.value()).whenComplete(() => s?.dispose()),
    );
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final p = player;
    if (revoked || failed)
      return const Center(child: Icon(Icons.lock_outline, color: Colors.white));
    return Center(
      child: AspectRatio(
        aspectRatio: 9 / 16,
        child: Stack(
          fit: StackFit.expand,
          children: [
            if (p != null && p.value.isInitialized)
              FittedBox(
                fit: BoxFit.contain,
                child: SizedBox(
                  width: p.value.size.width,
                  height: p.value.size.height,
                  child: VideoPlayer(p),
                ),
              )
            else if (widget.row['thumb'] != null)
              Image.memory(
                base64Decode(widget.row['thumb']),
                fit: BoxFit.contain,
              ),
            if (p != null && p.value.isInitialized)
              Center(
                child: ValueListenableBuilder(
                  valueListenable: p,
                  builder: (_, value, _) => IconButton(
                    color: Colors.white,
                    icon: Icon(
                      value.isPlaying ? Icons.pause : Icons.play_arrow,
                    ),
                    onPressed: () => value.isPlaying ? p.pause() : p.play(),
                  ),
                ),
              )
            else
              const Center(child: CircularProgressIndicator()),
            if (widget.row['state'] == 'approved')
              Positioned(
                right: 8,
                bottom: 8,
                child: IconButton(
                  tooltip: context.watch<LocalizationService>().t(
                    'access.report',
                  ),
                  color: Colors.white,
                  icon: const Icon(Icons.flag_outlined),
                  onPressed: reporting ? null : report,
                ),
              ),
          ],
        ),
      ),
    );
  }
}

typedef _Rows = List<CircleRow>;

class _Page {
  final rows = <CircleRow>[];
  String? after;
  bool busy = false;
  Object? error;
  String? feed;
  int sequence = 0;
}

class FanVideosView extends StatefulWidget {
  const FanVideosView({
    super.key,
    required this.avatarId,
    this.manage = false,
    this.circle,
    this.post,
    this.visit,
  });
  final String avatarId;
  final bool manage;
  final CircleRow? circle, post;
  final FanClubVisit? visit;
  @override
  State<FanVideosView> createState() => _FanVideosViewState();
}

// Owned by an open avatar sheet, including its detail routes, for one login.
class FanClubVisit {
  final media = <String, Uint8List>{}, positions = <String, Duration>{};
  final _pages = <String, _Page>{};
  _Page page(String key) {
    final previous = _pages.remove(key);
    // An in-flight page belongs to the route that started the request.
    final result = previous == null || previous.busy ? _Page() : previous;
    if (_pages.length >= 8) _pages.remove(_pages.keys.first);
    return _pages[key] = result;
  }
}

class _FanVideosViewState extends State<FanVideosView> {
  late final api = FanVideoService(widget.avatarId),
      circles = CircleService(widget.avatarId);
  late final visit = widget.visit ?? FanClubVisit();
  late final videos = visit.page(
    '${api.uid}/${widget.avatarId}/${widget.circle?['id']}/${widget.circle?['revision']}/${widget.post?['index']}',
  );
  final posts = _Page(), mine = _Page(), approved = _Page();
  Map<String, Uint8List> get media => visit.media;
  Map<String, Duration> get positions => visit.positions;
  StreamSubscription<DocumentSnapshot>? changes;
  bool refreshAfterLoad = false;
  bool submitting = false;
  final deciding = <String>{};
  FanVideoSubmission? submission;
  String? submissionMessage;
  CircleRow get target => widget.circle == null
      ? {}
      : {
          'circleId': widget.circle!['id'],
          'index': widget.post!['index'],
          'revision': widget.circle!['revision'],
        };
  String t(String s) => context.read<LocalizationService>().t(s);
  bool get current => mounted && api.current;
  @override
  void initState() {
    super.initState();
    if (!api.current) return;
    if (videos.feed == null) {
      load(videos);
    } else {
      watchFeed();
    }
    if (widget.manage) {
      load(approved);
    } else {
      if (widget.post == null) {
        load(posts);
        load(mine);
      }
    }
  }

  @override
  void dispose() {
    changes?.cancel();
    super.dispose();
  }

  void watchFeed() {
    if (changes != null || videos.feed == null) return;
    changes = FirebaseFirestore.instance
        .doc('avatars/${widget.avatarId}/fanFeeds/${videos.feed}')
        .snapshots(includeMetadataChanges: true)
        .listen(
          (doc) {
            if (!current || doc.metadata.isFromCache) return;
            final seq = (doc.data()?['sequence'] as int?) ?? 0;
            if (seq != videos.sequence) {
              if (videos.busy) {
                refreshAfterLoad = true;
              } else {
                load(videos, reset: true);
              }
            }
          },
          onError: (Object error) {
            if (!current) return;
            setState(() {
              videos.rows.clear();
              videos.feed = null;
              videos.error = error;
              media.clear();
            });
            changes?.cancel();
            changes = null;
          },
        );
  }

  Future<void> load(_Page page, {bool reset = false}) async {
    if (page.busy || !current) return;
    setState(() {
      page.busy = true;
      page.error = null;
    });
    try {
      final cursor = {if (!reset && page.after != null) 'after': page.after};
      final row = page == posts
          ? await circles.call('fanList', cursor)
          : await api.call(
              widget.manage
                  ? 'review'
                  : page == mine
                  ? 'mine'
                  : 'feed',
              {...cursor, ...target, if (page == approved) 'approved': true},
            );
      if (!current) return;
      setState(() {
        if (reset) page.rows.clear();
        page.rows.addAll(
          (row['items'] as List).map((r) => CircleRow.from(r as Map)),
        );
        page.after = row['after'];
        if (row['feed'] is String) {
          page.feed = row['feed'];
          page.sequence = row['sequence'];
          watchFeed();
        }
      });
    } catch (e) {
      if (current)
        setState(() {
          page.error = e;
          if (reset) page.rows.clear();
        });
    } finally {
      page.busy = false;
      if (mounted) {
        setState(() {});
        if (page == videos && refreshAfterLoad) {
          refreshAfterLoad = false;
          load(page, reset: true);
        }
      }
    }
  }

  Widget footer(_Page page) => page.busy
      ? const LinearProgressIndicator()
      : page.after != null || page.error != null
      ? TextButton.icon(
          onPressed: () => load(page),
          icon: Icon(page.error == null ? Icons.expand_more : Icons.refresh),
          label: Text(
            t(page.error == null ? 'timelineAd.more' : 'creatorLanding.retry'),
          ),
        )
      : const SizedBox.shrink();
  Future<void> submit() async {
    if (submitting || !current) return;
    setState(() {
      submitting = true;
      submissionMessage = null;
    });
    try {
      if (submission == null) {
        final config = await api.call('limits');
        if (!current) return;
        final source = await showModalBottomSheet<ImageSource>(
          context: context,
          builder: (ctx) => SafeArea(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text('${t('gallery.menu.video')} · ≤ ${config['seconds']} s'),
                for (final s in ImageSource.values)
                  ListTile(
                    leading: Icon(
                      s == ImageSource.camera
                          ? Icons.videocam
                          : Icons.video_library,
                    ),
                    title: Text(t('gallery.source.${s.name}')),
                    onTap: () => Navigator.pop(ctx, s),
                  ),
              ],
            ),
          ),
        );
        if (source == null || !current) return;
        final limit = Duration(seconds: config['seconds']);
        final file = source == ImageSource.camera
            ? await captureFanVideo(context, limit)
            : await ImagePicker().pickVideo(source: source, maxDuration: limit);
        if (file == null || !current) return;
        submission = FanVideoSubmission(file);
      }
      await submission!.send(api, target);
      if (!current) return;
      submission = null;
      setState(() => submissionMessage = t('facts.status.pending'));
      if (widget.post == null) await load(mine, reset: true);
    } catch (e) {
      if (current)
        setState(
          () => submissionMessage = e is FirebaseException
              ? e.message ?? e.code
              : e.toString(),
        );
    } finally {
      if (mounted) setState(() => submitting = false);
    }
  }

  Future<void> decide(CircleRow row, String action) async {
    final id = row['id'] as String;
    if (!deciding.add(id)) return;
    setState(() {});
    final label = t(
      action == 'approve'
          ? 'fan.accept'
          : action == 'reject'
          ? 'fan.reject'
          : 'campaignShop.remove',
    );
    try {
      if (action != 'approve') {
        final yes = await showDialog<bool>(
          context: context,
          builder: (ctx) => AlertDialog(
            title: Text('$label?'),
            content: Text(row['name']),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx, false),
                child: Text(t('buttons.cancel')),
              ),
              FilledButton(
                onPressed: () => Navigator.pop(ctx, true),
                child: Text(label),
              ),
            ],
          ),
        );
        if (yes != true || !current) return;
      }
      await api.call(action, {'id': id});
      if (!current) return;
      setState(() {
        videos.rows.removeWhere((r) => r['id'] == id);
        approved.rows.removeWhere((r) => r['id'] == id);
        if (action == 'approve')
          approved.rows.insert(0, {...row, 'state': 'approved'});
        else
          media.remove(id);
      });
    } catch (e) {
      if (current)
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => deciding.remove(id));
    }
  }

  Future<void> player(_Rows rows, int index, {bool more = false}) async {
    final uid = api.uid;
    await Navigator.push(
      context,
      MaterialPageRoute<void>(
        builder: (_) => AccountSessionView(
          child: Builder(
            builder: (_) {
              if (!api.current || api.uid != uid)
                return const Scaffold(body: Center(child: Icon(Icons.lock)));
              return _FanPlayer(
                api: api,
                circles: circles,
                circle: widget.circle,
                rows: rows,
                index: index,
                cache: media,
                positions: positions,
                next: !more
                    ? null
                    : () async {
                        if (videos.after == null) return [];
                        final start = videos.rows.length;
                        await load(videos);
                        if (videos.error != null) throw videos.error!;
                        return videos.rows.skip(start).toList();
                      },
              );
            },
          ),
        ),
      ),
    );
  }

  Future<void> detail(CircleRow circle, CircleRow post) async {
    await Navigator.push(
      context,
      MaterialPageRoute<void>(
        builder: (_) => AccountSessionView(
          child: Builder(
            builder: (_) => !api.current
                ? const Scaffold(body: Center(child: Icon(Icons.lock_outline)))
                : Scaffold(
                    appBar: AppBar(title: Text(post['title'])),
                    body: SingleChildScrollView(
                      padding: const EdgeInsetsDirectional.fromSTEB(
                        8,
                        4,
                        8,
                        16,
                      ),
                      child: FanVideosView(
                        avatarId: widget.avatarId,
                        circle: circle,
                        post: post,
                        visit: visit,
                      ),
                    ),
                  ),
          ),
        ),
      ),
    );
    if (current) {
      try {
        final latest = await circles.call('fanDetail', {
          'circleId': circle['id'],
          'revision': circle['revision'],
          'knownCovers': [
            for (final p in circle['posts'])
              if (p['cover'] != null && p['coverVersion'] != null)
                p['coverVersion'],
          ],
        });
        if (current)
          setState(() {
            final prior = {
              for (final p in circle['posts'])
                if (p['coverVersion'] != null) p['coverVersion']: p['cover'],
            };
            for (final p in latest['posts']) {
              p['cover'] ??= prior[p['coverVersion']];
            }
            circle.addAll(latest);
          });
      } catch (_) {
        if (current) setState(() => posts.rows.remove(circle));
      }
    }
  }

  Widget grid(List<Widget> children) => GridView.extent(
    padding: EdgeInsets.zero,
    shrinkWrap: true,
    physics: const NeverScrollableScrollPhysics(),
    maxCrossAxisExtent: 100,
    crossAxisSpacing: 3,
    mainAxisSpacing: 3,
    childAspectRatio: 9 / 16,
    children: children,
  );
  Widget tile(
    CircleRow row,
    String label,
    VoidCallback? tap, {
    IconData icon = Icons.play_circle_outline,
  }) {
    final cover = row['cover'] as String?, thumb = row['thumb'] as String?;
    return Material(
      color: Theme.of(context).colorScheme.surfaceContainerHighest,
      borderRadius: BorderRadius.circular(4),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: tap,
        child: Stack(
          fit: StackFit.expand,
          children: [
            if (thumb != null)
              Image.memory(base64Decode(thumb), fit: BoxFit.cover)
            else if (cover != null)
              Image(
                image: circleCoverImage(cover),
                fit: BoxFit.cover,
                errorBuilder: (_, _, _) => const SizedBox.shrink(),
              ),
            Center(
              child: Icon(
                icon,
                size: 19,
                shadows: const [Shadow(color: Colors.black54, blurRadius: 4)],
              ),
            ),
            Align(
              alignment: Alignment.bottomCenter,
              child: Container(
                width: double.infinity,
                decoration: const BoxDecoration(
                  gradient: LinearGradient(
                    begin: Alignment.topCenter,
                    end: Alignment.bottomCenter,
                    colors: [Colors.transparent, Colors.black87],
                  ),
                ),
                padding: const EdgeInsetsDirectional.fromSTEB(5, 8, 4, 4),
                child: Text(
                  label,
                  maxLines: 3,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 11,
                    height: 1.15,
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  String duration(CircleRow r) {
    final seconds = ((r['duration'] as int) / 1000).ceil();
    return '${seconds ~/ 60}:${(seconds % 60).toString().padLeft(2, '0')}';
  }

  Widget heading(String label) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 12),
    child: Text(label, style: Theme.of(context).textTheme.titleMedium),
  );
  Widget moderation(_Page page) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      for (final general in [true, false]) ...[
        if (page.rows.any((r) => (r['circleId'] == null) == general))
          heading(t(general ? 'fan.avatar' : 'circles.posts')),
        for (final r in page.rows.where(
          (r) => (r['circleId'] == null) == general,
        ))
          Row(
            children: [
              SizedBox(
                width: 64,
                height: 64 * 16 / 9,
                child: tile(r, duration(r), () => player([r], 0)),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(r['name']),
                    Text(r['title'] ?? t('fan.avatar')),
                    Wrap(
                      children: [
                        if (page == videos)
                          TextButton(
                            onPressed: deciding.contains(r['id'])
                                ? null
                                : () => decide(r, 'approve'),
                            child: Text(t('fan.accept')),
                          ),
                        TextButton(
                          onPressed: deciding.contains(r['id'])
                              ? null
                              : () => decide(
                                  r,
                                  page == approved ? 'remove' : 'reject',
                                ),
                          child: Text(
                            t(
                              page == approved
                                  ? 'campaignShop.remove'
                                  : 'fan.reject',
                            ),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ],
          ),
      ],
      footer(page),
    ],
  );
  @override
  Widget build(BuildContext context) {
    context.watch<LocalizationService>();
    if (!api.current) return const SizedBox.shrink();
    if (widget.manage)
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          heading(t('facts.status.pending')),
          moderation(videos),
          heading(t('facts.status.approved')),
          moderation(approved),
        ],
      );
    final post = widget.post;
    final entries = [
      if (post != null) {...post, 'original': true},
      ...videos.rows,
    ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (post == null) heading(t('fan.avatar')),
        grid([
          for (var i = 0; i < entries.length; i++)
            tile(
              entries[i],
              entries[i]['original'] == true
                  ? t('fan.original')
                  : duration(entries[i]),
              () => player(entries, i, more: true),
            ),
          tile({}, t('fan.add'), submitting ? null : submit, icon: Icons.add),
        ]),
        footer(videos),
        if (submitting) const LinearProgressIndicator(),
        if (submissionMessage != null)
          Semantics(liveRegion: true, child: Text(submissionMessage!)),
        if (submission != null && !submitting)
          TextButton(
            onPressed: () => setState(() {
              submission = null;
              submissionMessage = null;
            }),
            child: Text(t('buttons.cancel')),
          ),
        if (post == null) ...[
          heading(t('circles.posts')),
          grid([
            for (final circle in posts.rows)
              for (final p in (circle['posts'] as List).map(
                (x) => CircleRow.from(x as Map),
              ))
                tile(
                  p,
                  "${p['title']}\n${t('feed.comments')} · ${p['count']}",
                  () => detail(circle, p),
                ),
          ]),
          footer(posts),
          for (final r in mine.rows.where((r) => r['state'] != 'uploading'))
            ListTile(
              title: Text(r['title'] ?? t('fan.avatar')),
              trailing: Text(
                t(switch (r['state']) {
                  'pending' => 'facts.status.pending',
                  'approved' => 'facts.status.approved',
                  'expired' => 'creatorAd.expired',
                  'removed' => 'timeline.unavailable',
                  _ => 'facts.status.rejected',
                }),
              ),
            ),
          footer(mine),
        ],
      ],
    );
  }
}
