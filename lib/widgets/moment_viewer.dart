import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:video_player/video_player.dart';
import 'package:flutter/services.dart';
import 'package:just_audio/just_audio.dart';
import '../models/moment.dart';
import '../services/localization_service.dart';
import '../theme/app_theme.dart';

class MomentViewer extends StatefulWidget {
  final List<Moment> moments;
  final int initialIndex;
  final AudioPlayer Function()? createAudioPlayer;

  const MomentViewer({
    super.key,
    required this.moments,
    required this.initialIndex,
    this.createAudioPlayer,
  });

  @override
  State<MomentViewer> createState() => _MomentViewerState();
}

class _MomentViewerState extends State<MomentViewer> {
  late final PageController _pageController;
  final _positions = <int, Duration>{};
  int _index = 0;

  @override
  void initState() {
    super.initState();
    _index = widget.initialIndex.clamp(0, widget.moments.length - 1);
    _pageController = PageController(initialPage: _index);
  }

  @override
  void dispose() {
    _pageController.dispose();
    super.dispose();
  }

  void _next() {
    if (_index + 1 < widget.moments.length) {
      _pageController.nextPage(
        duration: const Duration(milliseconds: 200),
        curve: Curves.easeOut,
      );
    }
  }

  void _prev() {
    if (_index - 1 >= 0) {
      _pageController.previousPage(
        duration: const Duration(milliseconds: 200),
        curve: Curves.easeOut,
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.black,
      body: Shortcuts(
        shortcuts: <LogicalKeySet, Intent>{
          LogicalKeySet(LogicalKeyboardKey.arrowRight): const NextFocusIntent(),
          LogicalKeySet(LogicalKeyboardKey.arrowLeft):
              const PreviousFocusIntent(),
        },
        child: Actions(
          actions: <Type, Action<Intent>>{
            NextFocusIntent: CallbackAction<Intent>(
              onInvoke: (_) {
                _next();
                return null;
              },
            ),
            PreviousFocusIntent: CallbackAction<Intent>(
              onInvoke: (_) {
                _prev();
                return null;
              },
            ),
          },
          child: Stack(
            children: [
              PageView.builder(
                controller: _pageController,
                onPageChanged: (i) => setState(() => _index = i),
                itemCount: widget.moments.length,
                itemBuilder: (context, i) {
                  final m = widget.moments[i];
                  final url = (m.storedUrl.isNotEmpty)
                      ? m.storedUrl
                      : m.originalUrl;
                  switch (m.type) {
                    case 'image':
                      return Center(
                        child: InteractiveViewer(
                          minScale: 0.5,
                          maxScale: 3.0,
                          child: Image.network(url, fit: BoxFit.contain),
                        ),
                      );
                    case 'video':
                      return _MomentVideo(
                        key: ValueKey((m.libraryKey, url)),
                        url: url,
                        active: i == _index,
                        position: _positions[i],
                        save: (value) => _positions[i] = value,
                      );
                    case 'audio':
                      return _MomentAudio(
                        key: ValueKey((m.libraryKey, url)),
                        url: url,
                        title: m.originalFileName ?? 'Audio',
                        active: i == _index,
                        position: _positions[i],
                        save: (value) => _positions[i] = value,
                        create: widget.createAudioPlayer,
                      );
                    case 'document':
                    default:
                      return _MomentDocument(
                        url: url,
                        filename: m.originalFileName,
                      );
                  }
                },
              ),
              // Top bar
              SafeArea(
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 8,
                  ),
                  child: Row(
                    children: [
                      IconButton(
                        icon: const Icon(Icons.close, color: Colors.white),
                        onPressed: () => Navigator.pop(context),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          (widget.moments[_index].originalFileName ?? '')
                                  .isNotEmpty
                              ? widget.moments[_index].originalFileName!
                              : widget.moments[_index].storedUrl
                                    .split('/')
                                    .last,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(color: Colors.white70),
                        ),
                      ),
                      const SizedBox(width: 8),
                      IconButton(
                        icon: const Icon(
                          Icons.chevron_left,
                          color: Colors.white70,
                        ),
                        onPressed: _prev,
                      ),
                      IconButton(
                        icon: const Icon(
                          Icons.chevron_right,
                          color: Colors.white70,
                        ),
                        onPressed: _next,
                      ),
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _PlaybackError extends StatelessWidget {
  const _PlaybackError(this.retry);
  final VoidCallback retry;
  @override
  Widget build(BuildContext context) {
    final labels = context.watch<LocalizationService>();
    return Center(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            labels.t('moments.playbackFailed'),
            style: const TextStyle(color: Colors.white),
          ),
          TextButton.icon(
            onPressed: retry,
            icon: const Icon(Icons.refresh),
            label: Text(labels.t('creatorLanding.retry')),
          ),
        ],
      ),
    );
  }
}

class _MomentVideo extends StatefulWidget {
  final String url;
  final bool active;
  final Duration? position;
  final ValueChanged<Duration> save;
  const _MomentVideo({
    super.key,
    required this.url,
    required this.active,
    required this.position,
    required this.save,
  });

  @override
  State<_MomentVideo> createState() => _MomentVideoState();
}

class _MomentVideoState extends State<_MomentVideo> {
  VideoPlayerController? _controller;
  bool _ready = false;
  bool _failed = false;
  late Duration? _position = widget.position;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  Future<void> _load() async {
    VideoPlayerController? next;
    try {
      next = VideoPlayerController.networkUrl(Uri.parse(widget.url));
      _controller = next;
      await next.initialize().timeout(const Duration(seconds: 15));
      if (!mounted || next != _controller) return;
      await next.setLooping(true);
      if (!mounted || next != _controller) return;
      if (_position != null) await next.seekTo(_position!);
      if (!mounted || next != _controller) return;
      if (next.value.hasError) throw StateError('video');
      next.addListener(_observe);
      setState(() => _ready = true);
    } catch (_) {
      if (mounted && next == _controller) _fail();
    }
  }

  void _observe() {
    final value = _controller?.value;
    if (value == null) return;
    if (value.hasError) {
      _fail();
      return;
    }
    _position = value.position;
  }

  void _release() {
    final player = _controller;
    _controller = null;
    player?.removeListener(_observe);
    unawaited(player?.dispose().catchError((Object _) {}));
  }

  void _fail() {
    _release();
    setState(() {
      _failed = true;
      _ready = false;
    });
  }

  Future<void> _toggle() async {
    final player = _controller;
    if (!widget.active || player == null) return;
    try {
      if (player.value.isPlaying) {
        await player.pause();
      } else {
        await player.play();
      }
    } catch (_) {
      if (mounted && player == _controller) _fail();
    }
  }

  @override
  void didUpdateWidget(_MomentVideo oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.active && !widget.active && _ready) {
      unawaited(_controller?.pause().catchError((Object _) {}));
    }
  }

  @override
  void dispose() {
    if (_position != null) widget.save(_position!);
    _release();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (_failed) {
      return _PlaybackError(() {
        if (!_failed) return;
        setState(() => _failed = false);
        unawaited(_load());
      });
    }
    final controller = _controller;
    return Center(
      child: _ready && controller != null
          ? AspectRatio(
              aspectRatio: controller.value.aspectRatio,
              child: Stack(
                alignment: Alignment.bottomCenter,
                children: [
                  VideoPlayer(controller),
                  Positioned.fill(
                    child: _ControlsOverlay(
                      controller: controller,
                      toggle: _toggle,
                    ),
                  ),
                  VideoProgressIndicator(controller, allowScrubbing: true),
                ],
              ),
            )
          : const CircularProgressIndicator(),
    );
  }
}

class _ControlsOverlay extends StatelessWidget {
  final VideoPlayerController controller;
  final VoidCallback toggle;
  const _ControlsOverlay({required this.controller, required this.toggle});

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: toggle,
      child: ValueListenableBuilder<VideoPlayerValue>(
        valueListenable: controller,
        builder: (context, value, child) => AnimatedSwitcher(
          duration: const Duration(milliseconds: 200),
          child: value.isPlaying
              ? const SizedBox.shrink()
              : const Center(
                  child: Icon(
                    Icons.play_arrow,
                    color: Colors.white70,
                    size: 64,
                  ),
                ),
        ),
      ),
    );
  }
}

class _MomentAudio extends StatefulWidget {
  final String url;
  final String title;
  final bool active;
  final Duration? position;
  final ValueChanged<Duration> save;
  final AudioPlayer Function()? create;
  const _MomentAudio({
    super.key,
    required this.url,
    required this.title,
    required this.active,
    required this.position,
    required this.save,
    required this.create,
  });

  @override
  State<_MomentAudio> createState() => _MomentAudioState();
}

class _MomentAudioState extends State<_MomentAudio> {
  AudioPlayer? _audio;
  StreamSubscription<PlayerException>? _errors;
  bool _ready = false;
  bool _failed = false;
  late Duration? _position = widget.position;
  Duration _duration = Duration.zero;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  Future<void> _load() async {
    AudioPlayer? next;
    try {
      final player = next = widget.create?.call() ?? AudioPlayer();
      _audio = player;
      _errors = player.errorStream.listen((_) {
        if (mounted && player == _audio) _fail();
      });
      await player
          .setUrl(widget.url, initialPosition: _position)
          .timeout(const Duration(seconds: 15));
      if (!mounted || player != _audio) return;
      _duration = player.duration ?? Duration.zero;
      setState(() => _ready = true);
    } catch (_) {
      if (mounted && next == _audio) _fail();
    }
  }

  void _release() {
    final player = _audio;
    _audio = null;
    unawaited(_errors?.cancel());
    _errors = null;
    if (_ready && player != null) _position = player.position;
    unawaited(player?.dispose().catchError((Object _) {}));
  }

  void _fail() {
    _release();
    setState(() {
      _ready = false;
      _failed = true;
    });
  }

  Future<void> _control(AudioPlayer player, [int? delta]) async {
    if (player != _audio || !widget.active) return;
    try {
      if (delta != null) {
        final target = player.position + Duration(seconds: delta);
        await player.seek(
          target.isNegative
              ? Duration.zero
              : (_duration > Duration.zero && target > _duration
                    ? _duration
                    : target),
        );
      } else if (player.playing) {
        await player.pause();
      } else {
        await player.play();
      }
    } catch (_) {
      if (mounted && player == _audio) _fail();
    }
  }

  @override
  void didUpdateWidget(_MomentAudio oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.active && !widget.active && _ready) {
      unawaited(_audio?.pause().catchError((Object _) {}));
    }
  }

  @override
  void dispose() {
    _release();
    if (_position != null) widget.save(_position!);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (_failed) {
      return _PlaybackError(() {
        if (!_failed) return;
        setState(() => _failed = false);
        unawaited(_load());
      });
    }
    final player = _audio;
    if (!_ready || player == null) {
      return const Center(child: CircularProgressIndicator());
    }
    return Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 720),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                widget.title,
                style: const TextStyle(color: Colors.white, fontSize: 16),
              ),
              const SizedBox(height: 16),
              // Waveform + Controls
              StreamBuilder<Duration>(
                stream: player.positionStream,
                builder: (context, snap) {
                  final pos = snap.data ?? Duration.zero;
                  final dur = _duration.inMilliseconds > 0
                      ? _duration
                      : (player.duration ?? Duration.zero);
                  final progress = (dur.inMilliseconds > 0)
                      ? (pos.inMilliseconds / dur.inMilliseconds).clamp(
                          0.0,
                          1.0,
                        )
                      : 0.0;
                  return Column(
                    children: [
                      SizedBox(
                        height: 120,
                        child: CustomPaint(
                          painter: _WaveformPainter(progress: progress),
                          size: const Size(double.infinity, double.infinity),
                        ),
                      ),
                      const SizedBox(height: 12),
                      Row(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          IconButton(
                            icon: const Icon(
                              Icons.replay_10,
                              color: Colors.white70,
                            ),
                            onPressed: () => _control(player, -10),
                          ),
                          IconButton(
                            icon: Icon(
                              player.playing
                                  ? Icons.pause_circle_filled
                                  : Icons.play_circle_fill,
                              color: AppColors.lightBlue,
                              size: 48,
                            ),
                            onPressed: () => _control(player),
                          ),
                          IconButton(
                            icon: const Icon(
                              Icons.forward_10,
                              color: Colors.white70,
                            ),
                            onPressed: () => _control(player, 10),
                          ),
                        ],
                      ),
                    ],
                  );
                },
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _WaveformPainter extends CustomPainter {
  final double progress; // 0..1
  _WaveformPainter({required this.progress});

  @override
  void paint(Canvas canvas, Size size) {
    final bgPaint = Paint()
      ..color = Colors.white24
      ..strokeWidth = 2.0
      ..strokeCap = StrokeCap.round;

    final grad = const LinearGradient(
      colors: [Color(0xFFE91E63), AppColors.lightBlue, Color(0xFF00E5FF)],
    );
    final shader = grad.createShader(
      Rect.fromLTWH(0, 0, size.width, size.height),
    );
    final fgPaint = Paint()
      ..shader = shader
      ..strokeWidth = 2.0
      ..strokeCap = StrokeCap.round;

    final barWidth = 3.0;
    final spacing = 3.0;
    final totalBars = (size.width / (barWidth + spacing)).floor();
    final maxBar = size.height * 0.9;
    final minBar = size.height * 0.1;
    final rand = math.Random(12345);

    for (int i = 0; i < totalBars; i++) {
      final x = i * (barWidth + spacing) + barWidth / 2;
      final rnd = 0.2 + rand.nextDouble() * 0.8;
      final h = minBar + rnd * (maxBar - minBar);
      final y1 = (size.height - h) / 2;
      final y2 = y1 + h;
      final isProgress = (i / totalBars) <= progress;
      canvas.drawLine(
        Offset(x, y1),
        Offset(x, y2),
        isProgress ? fgPaint : bgPaint,
      );
    }
  }

  @override
  bool shouldRepaint(covariant _WaveformPainter old) =>
      old.progress != progress;
}

class _MomentDocument extends StatelessWidget {
  final String url;
  final String? filename;
  const _MomentDocument({required this.url, this.filename});

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Icon(Icons.description, size: 72, color: Colors.white70),
          const SizedBox(height: 12),
          Text(
            filename ?? 'Dokument',
            style: const TextStyle(color: Colors.white70),
          ),
          const SizedBox(height: 12),
          ElevatedButton.icon(
            onPressed: () async {
              final uri = Uri.parse(url);
              if (await canLaunchUrl(uri)) {
                await launchUrl(
                  uri,
                  mode: LaunchMode.externalApplication,
                  webOnlyWindowName: '_blank',
                );
              }
            },
            icon: const Icon(Icons.open_in_new),
            label: const Text('Öffnen'),
          ),
        ],
      ),
    );
  }
}
