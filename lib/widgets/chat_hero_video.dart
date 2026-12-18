import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:video_player/video_player.dart';
import 'package:provider/provider.dart';
import '../services/localization_service.dart';
import '../services/feed_hero_lookahead.dart';
import '../web/web_helpers.dart' as web;
import 'hero_sound_button.dart';

String? heroVideoSourceUrl(Object? source) {
  if (source is! String) return null;
  final url = source.trim();
  final uri = Uri.tryParse(url);
  if (uri == null ||
      !uri.hasAuthority ||
      uri.host.isEmpty ||
      !(uri.isScheme('https') || uri.isScheme('http')))
    return null;
  return url;
}

/// Keep the list visible while the selected card decodes its first picture.
Future<VoidCallback?> prepareListCardMedia(
  BuildContext context,
  String id, {
  String? video,
  ImageProvider? photo,
  String? scope,
}) async {
  if (video != null) {
    // A favorite detail has its own warmed decoder and publication listener.
    final release = scope == id
        ? null
        : web.prepareUpcomingVideo(id, video, inFeed: false);
    return web.waitForUpcomingVideo(id, video, release, scope: scope);
  }
  if (photo != null) {
    await precacheImage(
      photo,
      context,
      onError: (_, _) {},
    ).timeout(const Duration(seconds: 8), onTimeout: () {});
  }
  return null;
}

class HeroMediaToggle extends StatelessWidget {
  const HeroMediaToggle({
    super.key,
    required this.photos,
    required this.onPressed,
  });
  final bool photos;
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) => IconButton(
    color: Colors.white,
    tooltip: context.watch<LocalizationService>().t(
      photos ? 'gallery.menu.video' : 'campaignShop.photos',
    ),
    icon: Icon(photos ? Icons.videocam_outlined : Icons.photo_library_outlined),
    onPressed: onPressed,
  );
}

/// Scoped to one signed-in navigation session. Only idle clips are evictable.
/// Each platform view has one visible owner even while two routes overlap.
class HeroVideoCache {
  final _clips = <(String, String), _HeroClip>{};
  ({_ChatHeroVideoState viewer, Duration position})? _homeWheel;

  // Only the Flutter fallback already installed in this Home card can
  // preview here. Never acquire a second decoder for the same gesture.
  bool prepareHomeWheel(String avatar, String url, Object row) {
    final clip = _clips[(avatar, url)];
    final viewer = clip?.viewer;
    if (clip == null ||
        viewer is! _ChatHeroVideoState ||
        !viewer.mounted ||
        !identical(viewer._clip, clip) ||
        !identical(viewer.widget.homeWheelRow, row) ||
        !viewer._visible ||
        !viewer._foreground ||
        !viewer.widget.active ||
        !viewer.widget.modeReady ||
        !clip.initialized ||
        clip.failed) {
      return false;
    }
    final value = clip.controller.value;
    if (_homeWheel?.viewer != viewer) {
      cancelHomeWheel();
      _homeWheel = (viewer: viewer, position: value.position);
      viewer._sync();
      return false;
    }
    return value.isPlaying &&
        !value.isBuffering &&
        !value.hasError &&
        value.position != _homeWheel!.position;
  }

  void cancelHomeWheel() {
    final wheel = _homeWheel;
    if (wheel == null) return;
    _homeWheel = null;
    final viewer = wheel.viewer;
    final clip = viewer._clip;
    if (!viewer.mounted ||
        clip == null ||
        clip.viewer != viewer ||
        !viewer.widget.paused) {
      return;
    }
    viewer._sync();
    if (clip.controller.value.position != wheel.position) {
      unawaited(
        clip.controller.seekTo(wheel.position).catchError((Object _) {}),
      );
    }
  }

  bool isDisplayed(String avatar, String url) {
    final clip = _clips[(avatar, url)];
    return clip != null &&
        clip.viewer != null &&
        clip.initialized &&
        !clip.failed;
  }

  _HeroClip _clip(String avatar, String url) {
    final key = (avatar, url);
    final existing = _clips.remove(key);
    if (existing != null && !existing.failed) {
      return _clips[key] = existing;
    }
    existing?.evict();
    return _clips[key] = _HeroClip(url);
  }

  void prepare(String avatar, String url) {
    final key = (avatar, url);
    if (_clips.containsKey(key)) return;
    _clip(avatar, url);
    _trim();
  }

  _HeroClip _take(String avatar, String url, Object viewer) {
    final clip = _clip(avatar, url)..viewer = viewer;
    _trim();
    return clip;
  }

  void _trim() {
    final idle = _clips.keys
        .where((key) => _clips[key]!.viewer == null)
        .toList();
    // Before the first viewer mounts, the selected clip is still idle.
    final limit = idle.length == _clips.length
        ? feedHeroCardCount
        : feedHeroLookahead;
    for (final key in idle.take(
      idle.length > limit ? idle.length - limit : 0,
    )) {
      _clips.remove(key)!.evict();
    }
  }

  void clear() {
    for (final clip in _clips.values) {
      clip.evict();
    }
    _clips.clear();
  }
}

class _HeroClip {
  _HeroClip(String url)
    : controller = VideoPlayerController.networkUrl(Uri.parse(url)) {
    ready = _prepare();
  }
  final VideoPlayerController controller;
  late final Future<void> ready;
  Object? viewer;
  bool initialized = false, failed = false, evicted = false, disposed = false;

  Future<void> _prepare() async {
    try {
      await controller.initialize();
      if (disposed) return;
      await controller.setVolume(0);
      if (disposed) return;
      await controller.setLooping(true);
      initialized = !disposed;
    } catch (_) {
      failed = true;
    }
  }

  void evict() {
    evicted = true;
    if (viewer == null && !disposed) {
      disposed = true;
      unawaited(controller.dispose());
    }
  }
}

class HeroMediaPosition {
  HeroMediaPosition({this.videos});
  final HeroVideoCache? videos;
  String? photoUrl;
  String? _url;
  Duration _position = Duration.zero;
  Duration forUrl(String url) => _url == url ? _position : Duration.zero;
  void remember(String url, Duration position) {
    _url = url;
    _position = position;
  }
}

/// Plays the selected profile clip muted by default, without opening a live session.
class ChatHeroVideo extends StatefulWidget {
  final String url;
  final Object? homeWheelRow;
  final ValueChanged<bool>? onPlayableChanged;
  final bool active;
  final bool paused;
  final Widget fallback;
  final HeroMediaPosition? resume;
  final String avatarId;
  final HeroVideoCache? videos;
  final bool modeReady;
  const ChatHeroVideo({
    super.key,
    required this.url,
    this.homeWheelRow,
    required this.active,
    this.paused = false,
    required this.fallback,
    this.onPlayableChanged,
    this.resume,
    this.avatarId = '',
    this.videos,
    this.modeReady = true,
  });
  @override
  State<ChatHeroVideo> createState() => _ChatHeroVideoState();
}

class _ChatHeroVideoState extends State<ChatHeroVideo>
    with WidgetsBindingObserver {
  _HeroClip? _clip;
  final _localCache = HeroVideoCache();
  HeroVideoCache _cacheFor(ChatHeroVideo view) =>
      view.videos ?? view.resume?.videos ?? _localCache;
  bool _visible = false;
  bool _foreground = true;
  bool _reportedPlaying = false;
  bool? _reportedPlayable;
  bool _retriedAttachment = false;

  bool get _wantsPlayback =>
      _visible &&
      _foreground &&
      widget.active &&
      widget.modeReady &&
      (!widget.paused || _cacheFor(widget)._homeWheel?.viewer == this);

  bool _canPlayIn(AppLifecycleState? state) =>
      state == null ||
      state == AppLifecycleState.resumed ||
      (kIsWeb && state == AppLifecycleState.inactive);

  void _reportPlayable(_HeroClip clip) {
    if (!clip.initialized && !clip.failed) return;
    final playable = clip.initialized && !clip.controller.value.hasError;
    if (_reportedPlayable == playable) return;
    _reportedPlayable = playable;
    // A cached player can already be ready during the parent's build.
    scheduleMicrotask(() {
      if (!mounted ||
          _clip != clip ||
          clip.viewer != this ||
          _reportedPlayable != playable) {
        return;
      }
      widget.onPlayableChanged?.call(playable);
      if (!playable) setState(() {});
    });
  }

  void _onPlaybackChanged() {
    final clip = _clip;
    if (clip == null || clip.viewer != this) return;
    _reportPlayable(clip);
    final value = clip.controller.value;
    final interrupted = _reportedPlaying && !value.isPlaying;
    _reportedPlaying = value.isPlaying;
    if (!interrupted ||
        !_wantsPlayback ||
        _retriedAttachment ||
        value.hasError ||
        value.isCompleted) {
      return;
    }
    // Moving a web video into its new platform view can asynchronously pause
    // it after play() succeeded. Resume once after the new view is attached.
    _retriedAttachment = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted &&
          identical(_clip, clip) &&
          clip.viewer == this &&
          _wantsPlayback) {
        _sync();
      }
    });
    WidgetsBinding.instance.scheduleFrame();
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    final state = WidgetsBinding.instance.lifecycleState;
    _foreground = _canPlayIn(state);
  }

  void _release(ChatHeroVideo previous) {
    final cache = _cacheFor(previous);
    if (cache._homeWheel?.viewer == this) cache._homeWheel = null;
    final clip = _clip;
    _clip = null;
    _reportedPlayable = null;
    if (clip == null) return;
    clip.controller.removeListener(_onPlaybackChanged);
    if (clip.viewer != this) return;
    clip.viewer = null;
    if (clip.initialized) {
      previous.resume?.remember(previous.url, clip.controller.value.position);
      if (clip.controller.value.isPlaying) {
        unawaited(clip.controller.pause().catchError((Object _) {}));
      }
    }
    if (clip.evicted) clip.evict();
    _cacheFor(previous)._trim();
  }

  Future<void> _whenReady(_HeroClip clip, {bool restoreUpdated = false}) async {
    await clip.ready;
    if (!mounted || clip.viewer != this || _clip != clip) return;
    if (clip.initialized &&
        (restoreUpdated || clip.controller.value.position == Duration.zero)) {
      final position =
          widget.resume?.forUrl(widget.url) ??
          web.privateReloadVideoPosition(widget.avatarId, widget.url);
      if (position > Duration.zero &&
          position < clip.controller.value.duration) {
        try {
          await clip.controller.seekTo(position);
        } catch (_) {
          // Some streams only support playback from the current position.
        }
      }
    }
    if (!mounted || clip.viewer != this || _clip != clip) return;
    setState(() {});
    _sync();
  }

  @override
  void didUpdateWidget(ChatHeroVideo oldWidget) {
    super.didUpdateWidget(oldWidget);
    final cache = _cacheFor(oldWidget);
    final preview = cache._homeWheel?.viewer == this;
    if (preview && !identical(oldWidget.homeWheelRow, widget.homeWheelRow)) {
      cache._homeWheel = null;
    }
    if (widget.active != oldWidget.active ||
        widget.paused != oldWidget.paused) {
      _retriedAttachment = false;
    }
    if (oldWidget.url != widget.url ||
        oldWidget.avatarId != widget.avatarId ||
        _cacheFor(oldWidget) != _cacheFor(widget)) {
      _release(oldWidget);
    } else if (_clip case final clip?
        when !preview &&
            clip.initialized &&
            oldWidget.resume != widget.resume &&
            (widget.resume?.forUrl(widget.url) ?? Duration.zero) >
                Duration.zero) {
      unawaited(_whenReady(clip, restoreUpdated: true));
      return;
    }
    _sync();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _visible =
        TickerMode.valuesOf(context).enabled &&
        (ModalRoute.isCurrentOf(context) ?? true);
    _sync();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (!_foreground && _canPlayIn(state)) _retriedAttachment = false;
    _foreground = _canPlayIn(state);
    // Keep an attached browser video on a backgrounded tab and resume on focus.
    setState(_sync);
  }

  void _sync() {
    if (!_visible) {
      _release(widget);
      return;
    }
    var clip = _clip;
    if (clip == null) {
      if (!_foreground) return;
      clip = _cacheFor(widget)._take(widget.avatarId, widget.url, this);
      _clip = clip;
      _retriedAttachment = false;
      _reportedPlaying = clip.controller.value.isPlaying;
      clip.controller.addListener(_onPlaybackChanged);
      final restorePrepared =
          clip.initialized &&
          clip.controller.value.position == Duration.zero &&
          (widget.resume?.forUrl(widget.url) ?? Duration.zero) > Duration.zero;
      if (!clip.initialized || restorePrepared) {
        unawaited(_whenReady(clip));
        return;
      }
    }
    if (clip.viewer != this) return;
    _reportPlayable(clip);
    if (!clip.initialized || clip.controller.value.hasError) return;
    final video = clip.controller;
    final play = _wantsPlayback;
    if (play != video.value.isPlaying) {
      unawaited(
        (play ? video.play() : video.pause()).catchError((Object _) {}),
      );
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _release(widget);
    _localCache.clear();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final clip = _clip;
    final video = clip?.controller;
    final playable =
        clip?.viewer == this &&
        clip?.initialized == true &&
        video != null &&
        !video.value.hasError;
    return Stack(
      fit: StackFit.expand,
      children: [
        if (playable)
          ClipRect(
            child: FittedBox(
              fit: BoxFit.cover,
              child: SizedBox(
                width: video.value.size.width,
                height: video.value.size.height,
                child: VideoPlayer(video),
              ),
            ),
          ),
        Offstage(
          key: const ValueKey('hero-photo'),
          offstage: playable && widget.modeReady && widget.active,
          child: SizedBox.expand(child: widget.fallback),
        ),
        if (playable && _wantsPlayback && !widget.paused)
          HeroSoundButton.player(video),
      ],
    );
  }
}
