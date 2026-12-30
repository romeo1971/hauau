import 'dart:async';
import 'package:flutter/material.dart';
import 'package:video_player/video_player.dart';
import '../../theme/app_theme.dart';

typedef _Progress = ({int seconds, int duration, bool playing});

class PlaylistAudio {
  PlaylistAudio({this.canPlay});

  final bool Function(String url)? canPlay;
  final _progress = <String, ValueNotifier<_Progress>>{};
  final _positions = <String, Duration>{};
  VideoPlayerController? _controller;
  String? _url;
  int _request = 0;
  bool _disposed = false;
  Future<void> _pending = Future.value();

  void pause() {
    ++_request;
    unawaited(_controller?.pause());
  }

  void recheckAccess() {
    final current = _url;
    if (current != null && canPlay?.call(current) == false) {
      ++_request;
      unawaited(_release());
      _positions.remove(current);
    }
  }

  ValueNotifier<_Progress> _track(String url) => _progress.putIfAbsent(
    url,
    () => ValueNotifier((seconds: 0, duration: 0, playing: false)),
  );

  void _update() {
    final c = _controller;
    final url = _url;
    if (_disposed || c == null || url == null || !c.value.isInitialized) return;
    final v = c.value;
    _positions[url] = v.position;
    _track(url).value = (
      seconds: v.position.inSeconds,
      duration: v.duration.inSeconds,
      playing: v.isPlaying,
    );
  }

  Future<void> _release() async {
    final c = _controller;
    final url = _url;
    if (c == null || url == null) return;
    c.removeListener(_update);
    if (!_disposed) {
      final state = _track(url);
      state.value = (
        seconds: state.value.seconds,
        duration: state.value.duration,
        playing: false,
      );
    }
    _controller = null;
    _url = null;
    await c.dispose();
  }

  Future<void> _select(String url, {bool restart = false, bool pause = false}) {
    final request = ++_request;
    final operation = _pending.then((_) async {
      if (_disposed || request != _request) return;
      if (pause) {
        if (_url == url) await _controller?.pause();
        return;
      }
      if (canPlay?.call(url) == false) return;
      if (_url != url) {
        await _release();
        if (_disposed || request != _request || canPlay?.call(url) == false) {
          return;
        }
        final resume = _positions[url] ?? Duration.zero;
        final c = VideoPlayerController.networkUrl(Uri.parse(url));
        _url = url;
        _controller = c;
        try {
          await c.initialize();
          if (_disposed || !identical(c, _controller)) return;
          if (!restart && resume > Duration.zero && resume < c.value.duration) {
            await c.seekTo(resume);
          }
          if (_disposed || !identical(c, _controller)) return;
          c.addListener(_update);
          _update();
        } catch (_) {
          await _release();
          rethrow;
        }
      }
      if (_disposed || request != _request) return;
      if (restart) await _controller!.seekTo(Duration.zero);
      if (!_disposed && request == _request && canPlay?.call(url) != false) {
        await _controller!.play();
      }
    });
    _pending = operation.catchError((Object _) {});
    return operation;
  }

  void dispose() {
    _disposed = true;
    unawaited(_release());
    for (final state in _progress.values) {
      state.dispose();
    }
    _progress.clear();
  }
}

class PlaylistAudioTime extends StatelessWidget {
  const PlaylistAudioTime(this.audio, this.url, {super.key});
  final PlaylistAudio audio;
  final String url;

  String _time(int seconds) =>
      '${(seconds ~/ 60).toString().padLeft(2, '0')}:${(seconds % 60).toString().padLeft(2, '0')}';

  @override
  Widget build(BuildContext context) => ValueListenableBuilder(
    valueListenable: audio._track(url),
    builder: (_, value, _) => Text(
      '${_time(value.seconds)} / ${_time(value.duration)}',
      textAlign: TextAlign.center,
      style: const TextStyle(color: Colors.white60, fontSize: 12),
    ),
  );
}

class PlaylistAudioControls extends StatelessWidget {
  const PlaylistAudioControls(this.audio, this.url, {super.key});
  final PlaylistAudio audio;
  final String url;

  @override
  Widget build(BuildContext context) => ValueListenableBuilder(
    valueListenable: audio._track(url),
    builder: (_, value, replay) => Row(
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        if (value.playing)
          IconButton(
            icon: const Icon(Icons.pause, size: 18),
            color: Colors.white70,
            onPressed: () => audio._select(url, pause: true),
            tooltip: 'Pause',
          )
        else
          Tooltip(
            message: 'Abspielen',
            child: InkWell(
              onTap: () => audio._select(url),
              borderRadius: BorderRadius.circular(20),
              child: Container(
                width: 28,
                height: 28,
                decoration: const BoxDecoration(
                  shape: BoxShape.circle,
                  gradient: LinearGradient(
                    begin: Alignment.topLeft,
                    end: Alignment.bottomRight,
                    colors: [
                      Color(0xFFE91E63),
                      AppColors.lightBlue,
                      Color(0xFF00E5FF),
                    ],
                    stops: [0, 0.6, 1],
                  ),
                ),
                child: const Center(
                  child: Icon(Icons.play_arrow, size: 16, color: Colors.white),
                ),
              ),
            ),
          ),
        replay!,
      ],
    ),
    child: IconButton(
      icon: const Icon(Icons.replay, size: 18),
      color: Colors.white54,
      onPressed: () => audio._select(url, restart: true),
      tooltip: 'Neu starten',
    ),
  );
}
