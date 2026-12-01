import 'dart:async';
import 'package:flutter/material.dart';
import 'package:video_player/video_player.dart';
import 'package:provider/provider.dart';
import '../services/localization_service.dart';

class HeroMediaToggle extends StatelessWidget {
  const HeroMediaToggle({
    super.key,
    required this.photos,
    required this.saving,
    required this.onPressed,
  });
  final bool photos, saving;
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) => IconButton(
    color: Colors.white,
    tooltip: context.watch<LocalizationService>().t(
      photos ? 'gallery.menu.video' : 'campaignShop.photos',
    ),
    icon: saving
        ? const SizedBox.square(
            dimension: 20,
            child: CircularProgressIndicator(
              strokeWidth: 2,
              color: Colors.white,
            ),
          )
        : Icon(photos ? Icons.videocam_outlined : Icons.photo_library_outlined),
    onPressed: saving ? null : onPressed,
  );
}

class AvatarHeaderShade extends StatelessWidget {
  const AvatarHeaderShade({super.key});
  static const double height = 80;
  @override
  Widget build(BuildContext context) => const Positioned(
    top: 0,
    left: 0,
    right: 0,
    height: height,
    child: IgnorePointer(
      child: DecoratedBox(
        decoration: BoxDecoration(
          gradient: LinearGradient(
            begin: Alignment.topCenter,
            end: Alignment.bottomCenter,
            colors: [Color(0xEB000000), Color(0xC7000000), Colors.transparent],
            stops: [0, .5, 1],
          ),
        ),
      ),
    ),
  );
}

/// Plays the selected profile clip silently, without opening a live session.
class ChatHeroVideo extends StatefulWidget {
  final String url;
  final bool active;
  final Widget fallback;
  const ChatHeroVideo({
    super.key,
    required this.url,
    required this.active,
    required this.fallback,
  });
  @override
  State<ChatHeroVideo> createState() => _ChatHeroVideoState();
}

class _ChatHeroVideoState extends State<ChatHeroVideo>
    with WidgetsBindingObserver {
  VideoPlayerController? _video;
  bool _ready = false;
  bool _visible = true;
  bool _foreground = true;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    final state = WidgetsBinding.instance.lifecycleState;
    _foreground = state == null || state == AppLifecycleState.resumed;
  }

  Future<void> _load(VideoPlayerController video) async {
    try {
      await video.initialize();
      if (!mounted) return;
      await video.setVolume(0);
      if (!mounted) return;
      await video.setLooping(true);
      if (!mounted) return;
      setState(() => _ready = true);
      _sync();
    } catch (_) {
      /* Keep the profile photo if the clip is unavailable. */
    }
  }

  @override
  void didUpdateWidget(ChatHeroVideo oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.active != oldWidget.active) _sync();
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
    _foreground = state == AppLifecycleState.resumed;
    _sync();
  }

  void _sync() {
    final play = widget.active && _visible && _foreground;
    final video = _video;
    if (video == null) {
      if (play) {
        final controller = VideoPlayerController.networkUrl(
          Uri.parse(widget.url),
        );
        _video = controller;
        unawaited(_load(controller));
      }
      return;
    }
    if (!_ready || play == video.value.isPlaying) return;
    unawaited((play ? video.play() : video.pause()).catchError((Object _) {}));
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _video?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final video = _video;
    if (!widget.active || !_ready || video == null || video.value.hasError) {
      return widget.fallback;
    }
    final size = video.value.size;
    return ClipRect(
      child: SizedBox.expand(
        child: FittedBox(
          fit: BoxFit.cover,
          child: SizedBox(
            width: size.width,
            height: size.height,
            child: VideoPlayer(video),
          ),
        ),
      ),
    );
  }
}
