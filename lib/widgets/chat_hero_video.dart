import 'dart:async';
import 'package:flutter/material.dart';
import 'package:video_player/video_player.dart';

/// Plays the selected profile clip silently, without opening a live session.
class ChatHeroVideo extends StatefulWidget {
  final String url;
  final Widget fallback;
  const ChatHeroVideo({super.key, required this.url, required this.fallback});
  @override
  State<ChatHeroVideo> createState() => _ChatHeroVideoState();
}

class _ChatHeroVideoState extends State<ChatHeroVideo>
    with WidgetsBindingObserver {
  late final VideoPlayerController _video;
  bool _ready = false;
  bool _visible = true;
  bool _foreground = true;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _video = VideoPlayerController.networkUrl(Uri.parse(widget.url));
    unawaited(_load());
  }

  Future<void> _load() async {
    try {
      await _video.initialize();
      if (!mounted) return;
      await _video.setVolume(0);
      if (!mounted) return;
      await _video.setLooping(true);
      if (!mounted) return;
      setState(() => _ready = true);
      _sync();
    } catch (_) {
      /* Keep the profile photo if the clip is unavailable. */
    }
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
    if (!_ready) return;
    unawaited(
      (_visible && _foreground ? _video.play() : _video.pause()).catchError(
        (Object _) {},
      ),
    );
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _video.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (!_video.value.isInitialized || _video.value.hasError) {
      return widget.fallback;
    }
    final size = _video.value.size;
    return ClipRect(
      child: SizedBox.expand(
        child: FittedBox(
          fit: BoxFit.cover,
          child: SizedBox(
            width: size.width,
            height: size.height,
            child: VideoPlayer(_video),
          ),
        ),
      ),
    );
  }
}
