import 'dart:async';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:math' as math;
import 'dart:ui' as ui;
import 'dart:ui_web' as ui_web;

import 'package:flutter/widgets.dart';
import 'package:web/web.dart' as web;

Widget profileClipSurface(String source, Widget player) => Stack(
  fit: StackFit.expand,
  children: [
    player,
    IgnorePointer(
      child: _ClipFrames(key: ValueKey(source), source: source),
    ),
  ],
);

/// Paint the editor player's decoded frames into the Flutter scene. Embedded
/// browsers can present the separate HTML video layer at a much lower cadence.
class _ClipFrames extends StatefulWidget {
  const _ClipFrames({required super.key, required this.source});
  final String source;

  @override
  State<_ClipFrames> createState() => _ClipFramesState();
}

class _ClipFramesState extends State<_ClipFrames> {
  web.HTMLVideoElement? _video;
  web.MutationObserver? _observer;
  int? _callback;
  ui.Image? _image;
  bool _copying = false;
  bool _framePending = false;
  StreamSubscription<web.Event>? _loaded;
  StreamSubscription<web.Event>? _seeked;
  StreamSubscription<web.Event>? _playing;

  @override
  void initState() {
    super.initState();
    // The plugin attaches its platform view after Flutter's first layout.
    _observer = web.MutationObserver((() => _attach()).toJS)
      ..observe(
        web.document.body!,
        web.MutationObserverInit(childList: true, subtree: true),
      );
    _attach();
  }

  void _attach() {
    if (!mounted || _video != null) return;
    final elements = web.document.querySelectorAll('video');
    for (var i = 0; i < elements.length; i++) {
      final video = elements.item(i) as web.HTMLVideoElement;
      if (video.hasAttribute('data-hauau-timeline')) continue;
      if (video.src != widget.source && video.currentSrc != widget.source) {
        continue;
      }
      _observer?.disconnect();
      _video = video;
      // The first upload has no inline profile player to stack WebKit's
      // Flutter layers. Mark only the video owned by this open editor.
      video.setAttribute('data-hauau-clip', '');
      // An HTML video can play a cross-origin URL while its pixels are
      // unavailable to CanvasKit. Uploading that bitmap can break the whole
      // Flutter scene at paint time, outside the async copy's try/catch.
      // Leave remote fallback playback to the browser.
      if (!widget.source.startsWith('blob:')) return;
      _seeked = video.onSeeked.listen((_) => _paintFrame());
      _playing = video.onPlaying.listen((_) => _scheduleFrame());
      if (ui_web.browser.isSafari && widget.source.contains('#hauau-poster-')) {
        // WebKit can report canplay on the detached plugin player but then
        // never finish a seek. Reopen only the in-memory blob in the visible
        // view. Preserve a restored guide position or an early slider move.
        _loaded = video.onLoadedData.listen((_) => _paintFrame());
        final position = video.currentTime;
        video.preload = 'auto';
        video.load();
        if (position > 0) video.currentTime = position;
      }
      _scheduleFrame();
      _paintFrame();
      return;
    }
  }

  late final _nextFrame = ((num _) {
    _callback = null;
    _paintFrame();
    _scheduleFrame();
  }).toJS;

  void _scheduleFrame() {
    final video = _video;
    if (video == null || _callback != null || !mounted) return;
    if (video.has('requestVideoFrameCallback')) {
      _callback = video.requestVideoFrameCallback(_nextFrame);
    } else if (!video.paused && !video.ended) {
      _callback = web.window.requestAnimationFrame(_nextFrame);
    }
  }

  Future<void> _paintFrame() async {
    final video = _video;
    if (_copying) {
      _framePending = true;
      return;
    }
    if (video == null ||
        video.seeking ||
        video.readyState < 2 ||
        video.videoWidth == 0) {
      return;
    }
    final position = video.currentTime;
    _copying = true;
    try {
      final scale = math.min(
        1.0,
        960 / math.max(video.videoWidth, video.videoHeight),
      );
      final bitmap = await web.window
          .createImageBitmap(
            video,
            web.ImageBitmapOptions(
              resizeWidth: math.max(1, (video.videoWidth * scale).round()),
              resizeHeight: math.max(1, (video.videoHeight * scale).round()),
            ),
          )
          .toDart;
      if (!mounted) {
        bitmap.close();
        return;
      }
      final frame = await ui_web.createImageFromImageBitmap(bitmap);
      if (!mounted ||
          video.seeking ||
          (video.paused && video.currentTime != position)) {
        frame.dispose();
        return;
      }
      final previous = _image;
      setState(() => _image = frame);
      previous?.dispose();
    } catch (_) {
      // If frame transfer is unavailable, leave the original player visible.
      if (mounted && _image != null) {
        final previous = _image;
        setState(() => _image = null);
        previous?.dispose();
      }
    } finally {
      _copying = false;
      if (_framePending && mounted) {
        _framePending = false;
        unawaited(_paintFrame());
      }
    }
  }

  @override
  void dispose() {
    _observer?.disconnect();
    _loaded?.cancel();
    _seeked?.cancel();
    _playing?.cancel();
    final video = _video;
    video?.removeAttribute('data-hauau-clip');
    final callback = _callback;
    if (callback != null && video != null) {
      if (video.has('requestVideoFrameCallback')) {
        video.cancelVideoFrameCallback(callback);
      } else {
        web.window.cancelAnimationFrame(callback);
      }
    }
    _image?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) =>
      RawImage(image: _image, fit: BoxFit.contain);
}
