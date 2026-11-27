import 'dart:async';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:video_player/video_player.dart';
import 'package:just_audio/just_audio.dart';
import '../../models/media_models.dart';
import '../../services/localization_service.dart';
import 'gallery_audio_controls.dart';

class AvatarSetupPreview extends StatelessWidget {
  const AvatarSetupPreview({
    super.key,
    required this.type,
    required this.url,
    this.poster,
    this.posterPreview,
    this.posterPosition,
    this.onVideoDuration,
    this.active = true,
  });
  final AvatarMediaType type;
  final String url;
  final String? poster;
  final Uint8List? posterPreview;
  final Duration? posterPosition;
  final ValueChanged<Duration>? onVideoDuration;
  final bool active;
  @override
  Widget build(BuildContext context) {
    if (type == AvatarMediaType.audio) {
      return _VoicePreview(url: url, active: active);
    }
    return AspectRatio(
      aspectRatio: 9 / 16,
      child: type == AvatarMediaType.image
          ? Image.network(
              url,
              fit: BoxFit.cover,
              errorBuilder: (_, _, _) =>
                  const Center(child: Icon(Icons.broken_image_outlined)),
            )
          : _VideoPreview(
              url: url,
              poster: poster,
              posterPreview: posterPreview,
              posterPosition: posterPosition,
              onDuration: onVideoDuration,
              active: active,
            ),
    );
  }
}

class _VideoPreview extends StatefulWidget {
  const _VideoPreview({
    required this.url,
    required this.poster,
    required this.posterPreview,
    required this.posterPosition,
    required this.onDuration,
    required this.active,
  });
  final String url;
  final String? poster;
  final Uint8List? posterPreview;
  final Duration? posterPosition;
  final ValueChanged<Duration>? onDuration;
  final bool active;
  Duration? get frameToPreview => posterPreview == null ? posterPosition : null;
  @override
  State<_VideoPreview> createState() => _VideoPreviewState();
}

class _VideoPreviewState extends State<_VideoPreview> {
  late final _player = VideoPlayerController.networkUrl(Uri.parse(widget.url));
  late final _ready = _player.initialize().then((_) {
    if (mounted) widget.onDuration?.call(_player.value.duration);
  });
  bool _showPoster = true;
  Duration? _playbackPosition;
  Duration? _displayedFrame;
  int _seekRequest = 0;

  @override
  void initState() {
    super.initState();
    if (widget.frameToPreview != null) unawaited(_syncPosterFrame());
  }

  @override
  void didUpdateWidget(_VideoPreview oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!widget.active && oldWidget.active && _player.value.isPlaying) {
      unawaited(_player.pause());
    }
    if (widget.poster != oldWidget.poster ||
        widget.posterPreview != oldWidget.posterPreview ||
        widget.posterPosition != oldWidget.posterPosition) {
      _showPoster = true;
    }
    if (widget.frameToPreview != oldWidget.frameToPreview) {
      unawaited(_syncPosterFrame());
    }
  }

  Future<void> _syncPosterFrame() async {
    final request = ++_seekRequest;
    final frame = widget.frameToPreview;
    _displayedFrame = null;
    if (frame == null && _playbackPosition == null) return;
    try {
      await _ready;
      if (!mounted || request != _seekRequest) return;
      _playbackPosition ??= _player.value.position;
      if (_player.value.isPlaying) await _player.pause();
      if (!mounted || request != _seekRequest) return;
      await _player.seekTo(frame ?? _playbackPosition!);
      if (!mounted || request != _seekRequest) return;
      if (frame == null) _playbackPosition = null;
      setState(() => _displayedFrame = frame);
    } catch (_) {
      // Keep the stored poster visible when the platform cannot seek.
    }
  }

  Future<void> _togglePlayback() async {
    if (_player.value.isPlaying) {
      await _player.pause();
      return;
    }
    final request = ++_seekRequest;
    final position = _playbackPosition;
    if (position != null || _player.value.isCompleted) {
      await _player.seekTo(position ?? Duration.zero);
    }
    if (!mounted || !widget.active || request != _seekRequest) return;
    setState(() {
      _showPoster = false;
      _playbackPosition = null;
      _displayedFrame = null;
    });
    await _player.play();
  }

  @override
  void dispose() {
    _player.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => FutureBuilder<void>(
    future: _ready,
    builder: (context, snapshot) {
      final loc = context.read<LocalizationService>();
      return ValueListenableBuilder<VideoPlayerValue>(
        valueListenable: _player,
        builder: (context, value, _) {
          final failed = snapshot.hasError || value.hasError;
          final ready = value.isInitialized && !failed;
          final bytes = widget.posterPreview;
          final url = widget.poster;
          final ImageProvider? poster = bytes != null
              ? MemoryImage(bytes)
              : url != null
              ? NetworkImage(url)
              : null;
          return Stack(
            fit: StackFit.expand,
            children: [
              if (ready)
                ClipRect(
                  child: FittedBox(
                    fit: BoxFit.cover,
                    child: SizedBox(
                      width: value.size.width,
                      height: value.size.height,
                      child: VideoPlayer(_player),
                    ),
                  ),
                ),
              if (poster != null &&
                  !value.isPlaying &&
                  (_showPoster ||
                      value.isCompleted ||
                      value.position == Duration.zero) &&
                  (_displayedFrame == null || !ready))
                IgnorePointer(
                  key: const ValueKey('poster'),
                  child: Image(
                    image: poster,
                    fit: BoxFit.cover,
                    gaplessPlayback: true,
                    errorBuilder: (_, _, _) => const SizedBox.shrink(),
                  ),
                ),
              if (failed)
                Center(child: Text(loc.t('avatars.details.videoLoadFailed')))
              else if (!ready)
                const Center(child: CircularProgressIndicator())
              else ...[
                Center(
                  child: IconButton.filledTonal(
                    iconSize: 36,
                    icon: Icon(
                      value.isPlaying ? Icons.pause : Icons.play_arrow,
                    ),
                    tooltip: loc.t('avatars.setup.playPause'),
                    onPressed: widget.active ? _togglePlayback : null,
                  ),
                ),
                Align(
                  alignment: Alignment.bottomCenter,
                  child: Listener(
                    onPointerDown: (_) {
                      ++_seekRequest;
                      setState(() {
                        _showPoster = false;
                        _playbackPosition = null;
                        _displayedFrame = null;
                      });
                    },
                    child: VideoProgressIndicator(
                      _player,
                      allowScrubbing: true,
                    ),
                  ),
                ),
              ],
            ],
          );
        },
      );
    },
  );
}

class _VoicePreview extends StatefulWidget {
  const _VoicePreview({required this.url, required this.active});
  final String url;
  final bool active;
  @override
  State<_VoicePreview> createState() => _VoicePreviewState();
}

class _VoicePreviewState extends State<_VoicePreview> {
  final _player = AudioPlayer();
  late final _ready = _player.setUrl(widget.url);
  @override
  void didUpdateWidget(_VoicePreview oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.active && !widget.active && _player.playing) {
      unawaited(_player.pause());
    }
  }

  @override
  void dispose() {
    _player.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => FutureBuilder<Duration?>(
    future: _ready,
    builder: (context, snapshot) {
      final loc = context.read<LocalizationService>();
      if (snapshot.hasError) {
        return Text(loc.t('avatars.details.audioLoadFailed'));
      }
      if (snapshot.connectionState != ConnectionState.done) {
        return const CircularProgressIndicator();
      }
      return Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          StreamBuilder<PlayerState>(
            stream: _player.playerStateStream,
            builder: (context, state) {
              final ended =
                  state.data?.processingState == ProcessingState.completed;
              final playing = state.data?.playing == true && !ended;
              return IconButton.filledTonal(
                iconSize: 52,
                icon: Icon(playing ? Icons.pause : Icons.play_arrow),
                tooltip: loc.t('avatars.setup.playPause'),
                onPressed: !widget.active
                    ? null
                    : () async {
                        if (playing) {
                          await _player.pause();
                          return;
                        }
                        if (ended) await _player.seek(Duration.zero);
                        if (mounted && widget.active) await _player.play();
                      },
              );
            },
          ),
          const SizedBox(height: 12),
          StreamBuilder<Duration>(
            stream: _player.positionStream,
            builder: (context, time) => GalleryAudioTime(
              elapsed: time.data ?? Duration.zero,
              total: snapshot.data ?? Duration.zero,
            ),
          ),
        ],
      );
    },
  );
}
