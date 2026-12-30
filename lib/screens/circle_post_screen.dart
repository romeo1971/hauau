import 'dart:async';
import 'circle_comments.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import 'package:video_player/video_player.dart';
import '../services/circle_service.dart';
import '../services/localization_service.dart';
import '../services/public_avatar_service.dart' show PrivateChatExpiry;
import 'deferred_avatar_chat.dart';
import '../widgets/media/parental_advisory.dart';
import '../web/web_helpers.dart' as web;

class CirclePostScreen extends StatefulWidget {
  const CirclePostScreen({
    super.key,
    required this.service,
    required this.circle,
    this.postIndex,
    this.fixedPost = false,
  });
  final CircleService service;
  final CircleRow circle;
  final int? postIndex;
  final bool fixedPost;
  @override
  State<CirclePostScreen> createState() => _CirclePostScreenState();
}

class _CirclePostScreenState extends State<CirclePostScreen>
    with WidgetsBindingObserver {
  late final uid = widget.service.currentUid;
  late final String id = widget.circle['id'] as String;
  late final String revision = widget.circle['revision'] as String;
  CircleRow? post;
  CircleDiscussion? discussion;
  VideoPlayerController? player;
  StreamSubscription<String?>? access;
  String? session;
  int confirmed = 0, generation = 0;
  Timer? finalCheckpoint, unlockTimer;
  final _chatExpiry = PrivateChatExpiry();
  int _chatUntil = 0;
  bool get _chatAvailable => _chatUntil > DateTime.now().millisecondsSinceEpoch;
  bool unlocked = false, presenting = false;
  bool get staticPost =>
      post?['type'] == 'image' || post?['type'] == 'document';
  bool busy = false, syncing = false, redeemed = false;
  late int? requestedIndex = widget.postIndex;
  Object? error;
  bool get current =>
      mounted && uid != null && widget.service.currentUid == uid;
  Future<CircleRow> call(String action, [CircleRow fields = const {}]) =>
      widget.service.call(action, {
        'circleId': id,
        'revision': revision,
        if (post != null) 'index': post!['index'],
        ...fields,
      });

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    load();
  }

  @override
  void dispose() {
    _chatExpiry.cancel();
    discussion?.clear();
    final token = session, row = post, controller = player;
    if (current &&
        row?['replay'] == true &&
        controller != null &&
        controller.value.isInitialized) {
      widget.service.rememberReplay(
        id,
        revision,
        row!['version'],
        controller.value.isCompleted
            ? 0
            : controller.value.position.inMilliseconds,
      );
    }
    if (current && token != null && row != null && controller != null) {
      final end = row['duration'] as int;
      final position = controller.value.isCompleted
          ? end
          : controller.value.position.inMilliseconds.clamp(0, end);
      if (position > confirmed) {
        unawaited(
          call('progress', {
            'index': row['index'],
            'play': token,
            'position': position,
          }).then<void>((_) {}, onError: (Object _) {}),
        );
      }
    }
    finalCheckpoint?.cancel();
    unlockTimer?.cancel();
    generation++;
    WidgetsBinding.instance.removeObserver(this);
    access?.cancel();
    player?.removeListener(tick);
    player?.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed) {
      player?.pause();
      if (current) unawaited(sync(force: true));
    } else if (current &&
        post?['type'] == 'image' &&
        post?['readyAt'] == null) {
      setState(() {});
    }
  }

  void invalidate(Object failure) {
    _chatExpiry.cancel();
    _chatUntil = 0;
    discussion?.clear();
    discussion = null;
    widget.service.forgetPlayback();
    generation++;
    finalCheckpoint?.cancel();
    unlockTimer?.cancel();
    access?.cancel();
    access = null;
    final previous = player;
    previous?.removeListener(tick);
    previous?.dispose();
    if (mounted)
      setState(() {
        post = null;
        player = null;
        session = null;
        error = failure;
      });
  }

  Future<void> load() async {
    if (busy || !current) return;
    final loading = ++generation;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final requested = DateTime.now().millisecondsSinceEpoch;
      final result = await call('open', {
        if (requestedIndex != null) 'postIndex': requestedIndex,
      });
      if (!current || loading != generation) return;
      access ??= widget.service.memberRevisions(id, uid!).listen((
        activeRevision,
      ) {
        if (current && activeRevision != revision) {
          invalidate(StateError('Circle unavailable'));
        }
      }, onError: invalidate);
      final previous = player;
      final same =
          post?['index'] == result['index'] &&
          post?['version'] == result['version'] &&
          !(previous?.value.hasError ?? true);
      if (result['type'] == 'image' || result['type'] == 'document') {
        previous?.removeListener(tick);
        player = null;
        unawaited(previous?.dispose());
      } else if (!same || previous == null) {
        previous?.removeListener(tick);
        player = null;
        unawaited(previous?.dispose());
        final controller = VideoPlayerController.networkUrl(
          Uri.parse(result['url'] as String),
        );
        player = controller;
        await controller.initialize();
        if (!current || player != controller) return;
        final expected = result['duration'] as int;
        if ((controller.value.duration.inMilliseconds - expected).abs() >
            1000) {
          throw StateError('Media duration changed');
        }
        await controller.seekTo(
          Duration(
            milliseconds: result['replay'] == true
                ? widget.service.replayPosition(id, revision, result['version'])
                : result['next'] == result['total']
                ? expected
                : result['position'] as int,
          ),
        );
        if (!current || player != controller) return;
        controller.addListener(tick);
      }
      if (!current || loading != generation) return;
      if (post?['index'] != result['index'] ||
          post?['version'] != result['version']) {
        discussion?.clear();
        discussion = null;
      }
      final duration = result['privateChatForMs'];
      _chatUntil =
          result['chatReady'] == true && duration is int && duration > 0
          ? requested + duration
          : 0;
      _chatExpiry.watch(_chatAvailable ? _chatUntil : 0, () {
        if (!current || _chatAvailable) return;
        // A renewal may already have extended the term. The open call reuses
        // the confirmed media version and the current player.
        setState(() {
          _chatUntil = 0;
        });
        if (!busy) unawaited(load());
      });
      setState(() {
        redeemed = result['owned'] == true;
        post = result;
        presenting = false;
        unlocked = false;
        confirmed = result['position'] as int;
        session = null;
      });
      scheduleUnlock(result, result);
    } catch (e) {
      if (current && loading == generation) invalidate(e);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  void scheduleUnlock(CircleRow row, CircleRow state) {
    unlockTimer?.cancel();
    final at = state['readyAt'];
    if (at is! int) return;
    final delay = Duration(milliseconds: at - (state['serverNow'] as int));
    unlockTimer = Timer(delay.isNegative ? Duration.zero : delay, () {
      if (current && identical(post, row)) setState(() => unlocked = true);
    });
  }

  Future<void> present(CircleRow row, {bool document = false}) async {
    if (!current ||
        !identical(row, post) ||
        presenting ||
        !document && (row['next'] == row['total'] || row['replay'] == true))
      return;
    if (!document &&
        (row['readyAt'] != null ||
            error != null ||
            WidgetsBinding.instance.lifecycleState ==
                AppLifecycleState.hidden ||
            WidgetsBinding.instance.lifecycleState ==
                AppLifecycleState.paused ||
            ModalRoute.isCurrentOf(context) != true))
      return;
    presenting = true;
    try {
      if (document &&
          !await web.openEditorCheckout(() async => Uri.parse(row['url'])))
        return;
      if (!current ||
          !identical(row, post) ||
          row['readyAt'] != null ||
          row['replay'] == true ||
          row['next'] == row['total'])
        return;
      final state = await call('presented', {'version': row['version']});
      if (!current || !identical(row, post)) return;
      setState(() {
        row['readyAt'] = state['readyAt'];
        error = null;
      });
      scheduleUnlock(row, state);
    } catch (e) {
      if (current && identical(row, post)) setState(() => error = e);
    } finally {
      if (identical(row, post)) presenting = false;
    }
  }

  void tick() {
    final controller = player;
    if (current && controller != null && controller.value.hasError) {
      invalidate(
        StateError(controller.value.errorDescription ?? 'Playback unavailable'),
      );
      return;
    }
    if (!current ||
        controller == null ||
        session == null ||
        !controller.value.isInitialized)
      return;
    if (controller.value.isCompleted ||
        controller.value.position.inMilliseconds - confirmed >= 5000) {
      unawaited(sync(force: controller.value.isCompleted));
    }
  }

  Future<void> sync({bool force = false}) async {
    final controller = player, token = session, row = post;
    if (!current ||
        syncing ||
        controller == null ||
        token == null ||
        row == null)
      return;
    final duration = row['duration'] as int;
    final position = controller.value.isCompleted
        ? duration
        : controller.value.position.inMilliseconds.clamp(0, duration);
    if (position <= confirmed || (!force && position - confirmed < 5000))
      return;
    syncing = true;
    try {
      final result = await call('progress', {
        'play': token,
        'position': position,
      });
      if (!current || player != controller || token != session) return;
      setState(() => confirmed = result['position'] as int);
    } catch (e) {
      if (!current || player != controller) return;
      await controller.pause();
      if (current)
        setState(() {
          session = null;
          error = e;
        });
    } finally {
      syncing = false;
    }
    if (current &&
        session != null &&
        controller.value.isCompleted &&
        confirmed < duration &&
        controller == player &&
        token == session) {
      finalCheckpoint?.cancel();
      finalCheckpoint = Timer(
        const Duration(milliseconds: 500),
        () => unawaited(sync(force: true)),
      );
    }
  }

  Future<void> toggle() async {
    final controller = player;
    if (busy || controller == null || syncing) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      if (controller.value.isPlaying) {
        await controller.pause();
        await sync(force: true);
      } else if (post?['replay'] == true) {
        if (controller.value.isCompleted)
          await controller.seekTo(Duration.zero);
        if (current && controller == player) await controller.play();
      } else {
        final r = await call('start');
        if (!current || controller != player) return;
        session = r['play'] as String;
        confirmed = r['position'] as int;
        await controller.seekTo(Duration(milliseconds: confirmed));
        if (current && controller == player) await controller.play();
      }
    } catch (e) {
      if (current) setState(() => error = e);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> claim() async {
    if (busy || syncing) return;
    setState(() {
      busy = true;
      error = null;
      session = null;
    });
    final prior = post?['next'];
    Object? failure;
    try {
      await call('claim');
      if (!widget.fixedPost) requestedIndex = null;
    } catch (e) {
      failure = e;
    } finally {
      if (mounted) setState(() => busy = false);
    }
    // Reads the committed step even when the claim's response was lost.
    if (current) await load();
    if (current && post?['next'] == prior && failure != null) {
      setState(() => error = failure);
    }
  }

  Future<void> redeem() async {
    final offer = post;
    if (busy || offer == null || !current) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await widget.service.redeem(id, offer);
      if (current && post == offer) {
        setState(() => redeemed = true);
      }
    } catch (e) {
      if (current && post == offer) setState(() => error = e);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>(),
        row = post,
        controller = player;
    final replay = row?['replay'] == true;
    final done = row != null && (row['next'] == row['total'] || replay);
    final amount = NumberFormat.simpleCurrency(
      locale: loc.activeCode,
      name: 'EUR',
    ).format(0);
    return Scaffold(
      appBar: AppBar(
        title: Text(widget.circle['title'] as String),
        actions: [
          if (post != null && error == null)
            IconButton(
              icon: const Icon(Icons.chat_bubble_outline),
              tooltip: context.watch<LocalizationService>().t('feed.comments'),
              onPressed: () async {
                await player?.pause();
                if (!context.mounted || !current || post == null) return;
                final scope = {
                  'avatarId': widget.service.avatarId,
                  'circleId': id,
                  'revision': revision,
                  'index': post!['index'],
                };
                if (discussion?.active == false) discussion = null;
                final comments = discussion ??= CircleDiscussion(scope);
                await Navigator.push(
                  context,
                  MaterialPageRoute<void>(
                    builder: (_) => CircleComments(discussion: comments),
                  ),
                );
              },
            ),
        ],
      ),
      body: ListView(
        physics: widget.fixedPost ? const NeverScrollableScrollPhysics() : null,
        padding: const EdgeInsets.all(16),
        children: [
          if (row != null && (staticPost || controller != null)) ...[
            Text(
              '${(row['index'] as int) + 1}/${row['total']} · ${row['title']}',
              style: Theme.of(context).textTheme.titleLarge,
            ),
            if (row['explicitContent'] == true)
              const Align(
                alignment: AlignmentDirectional.centerStart,
                child: ParentalAdvisory(),
              ),
            if (row['caption'] != '')
              Text(
                row['caption'] as String,
                maxLines: widget.fixedPost ? 2 : null,
                overflow: widget.fixedPost ? TextOverflow.ellipsis : null,
              ),
            if (row['type'] == 'image')
              Image.network(
                row['url'],
                height: widget.fixedPost
                    ? MediaQuery.sizeOf(context).height * .48
                    : null,
                fit: BoxFit.contain,
                key: ValueKey(row['version']),
                frameBuilder: (context, child, frame, sync) {
                  if (frame != null || sync)
                    WidgetsBinding.instance.addPostFrameCallback(
                      (_) => present(row),
                    );
                  return child;
                },
                errorBuilder: (context, error, stack) => TextButton(
                  onPressed: busy ? null : load,
                  child: Text(loc.t('campaignShop.retryTranslation')),
                ),
              )
            else if (row['type'] == 'document')
              OutlinedButton.icon(
                onPressed: busy ? null : () => present(row, document: true),
                icon: const Icon(Icons.description),
                label: Text(loc.t('avatars.details.openTooltip')),
              )
            else if (row['type'] == 'video' && controller != null)
              ConstrainedBox(
                constraints: BoxConstraints(
                  maxHeight:
                      MediaQuery.sizeOf(context).height *
                      (widget.fixedPost ? 0.48 : 0.60),
                ),
                child: Center(
                  child: AspectRatio(
                    aspectRatio: controller.value.aspectRatio > 0
                        ? controller.value.aspectRatio
                        : 16 / 9,
                    child: VideoPlayer(controller),
                  ),
                ),
              )
            else
              const Icon(Icons.music_note, size: 64),
            if (!staticPost)
              LinearProgressIndicator(
                value: done ? 1 : confirmed / (row['duration'] as int),
              ),
            if (controller != null &&
                (replay || !done && confirmed < row['duration']))
              ValueListenableBuilder<VideoPlayerValue>(
                valueListenable: controller,
                builder: (_, v, _) => IconButton(
                  icon: Icon(v.isPlaying ? Icons.pause : Icons.play_arrow),
                  tooltip: loc.t('avatars.details.playTooltip'),
                  onPressed: busy ? null : toggle,
                ),
              ),
            if (staticPost && !done && !unlocked && row['readyAt'] != null)
              const LinearProgressIndicator(),
            if (!done && (staticPost ? unlocked : confirmed == row['duration']))
              FilledButton(
                onPressed: busy ? null : claim,
                child: Text(
                  row['points'] == 0
                      ? loc.t('avatars.setup.next')
                      : '${loc.t('circles.claim')} (+${row['points']})',
                ),
              ),
            if (done && _chatAvailable)
              FilledButton.icon(
                onPressed: busy
                    ? null
                    : () async {
                        if (busy || !_chatAvailable) return;
                        setState(() => busy = true);
                        try {
                          await controller?.pause();
                          if (context.mounted &&
                              current &&
                              post == row &&
                              _chatAvailable) {
                            await openCircleAvatarChat(
                              context,
                              widget.service.avatarId,
                              id,
                              revision,
                              row['total'] as int,
                              uid!,
                            );
                          }
                        } finally {
                          if (mounted) setState(() => busy = false);
                        }
                      },
                icon: const Icon(Icons.chat_bubble_outline),
                label: Text(loc.t('feed.private')),
              ),
            if (row['redeemPoints'] > 0)
              OutlinedButton(
                onPressed: busy
                    ? null
                    : redeemed
                    ? () => Navigator.pushNamed(context, '/moments')
                    : redeem,
                child: Text(
                  redeemed
                      ? loc.t('navigation.moments')
                      : '${loc.t('circles.redeem')} · ${row['redeemPoints']} ${loc.t('circles.credits')} · $amount',
                ),
              ),
          ],
          if (busy) const LinearProgressIndicator(),
          if (error != null) ...[
            Text('$error'),
            TextButton(
              onPressed: busy ? null : load,
              child: Text(loc.t('campaignShop.retryTranslation')),
            ),
          ],
        ],
      ),
    );
  }
}
