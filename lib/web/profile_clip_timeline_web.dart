import 'dart:async';
import 'dart:html' as html;
import 'dart:typed_data';
import 'dart:ui_web' as ui;

import 'package:flutter/widgets.dart';
import 'package:video_trimmer/video_trimmer.dart' show Trimmer;

// WebKit needs a mounted decoder. Gestures and selection stay in the shared
// profile clip dialog, independent of how the thumbnails were obtained.
Widget? webKitFrames(
  Trimmer trimmer,
  int count,
  Uint8List? Function(html.VideoElement, int) encode,
) => ui.browser.isSafari ? _InlineFrames(trimmer, count, encode) : null;

class _InlineFrames extends StatefulWidget {
  const _InlineFrames(this.trimmer, this.count, this.encode);
  final Trimmer trimmer;
  final int count;
  final Uint8List? Function(html.VideoElement, int) encode;

  @override
  State<_InlineFrames> createState() => _InlineFramesState();
}

class _InlineFramesState extends State<_InlineFrames> {
  late final player = widget.trimmer.videoPlayerController!;
  late final duration = (player.value.duration.inMicroseconds / 1000)
      .ceilToDouble();
  late final frames = List<Uint8List?>.filled(widget.count, null);
  final decoder = html.VideoElement();

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      unawaited(_readFrames());
      for (final element
          in html.document
              .querySelectorAll('video')
              .whereType<html.VideoElement>()) {
        if (element == decoder ||
            element.src != player.dataSource ||
            element.readyState < 2) {
          continue;
        }
        try {
          final index =
              (player.value.position.inMilliseconds / duration * frames.length)
                  .floor()
                  .clamp(0, frames.length - 1);
          final frame = widget.encode(element, 160);
          if (frame != null) setState(() => frames[index] = frame);
        } catch (_) {
          // A frame might not have been presented yet.
        }
        break;
      }
    });
  }

  Future<void> _readFrames() async {
    // WebKit can defer loadeddata for detached videos. Attach a muted inline
    // element, then seek on metadata, independently of the visible player.
    decoder
      ..muted = true
      ..preload = 'auto'
      ..setAttribute('playsinline', '')
      ..setAttribute('data-hauau-timeline', '')
      ..setAttribute('aria-hidden', 'true')
      ..style.cssText =
          'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
    html.document.body!.append(decoder);
    try {
      final ready = decoder.onLoadedMetadata.first;
      decoder.src = player.dataSource;
      decoder.load();
      await ready.timeout(const Duration(seconds: 5));
      // WebKit can signal the first seek before its video layer has drawn
      // any pixels. Sample the first slot again once decoding is warm.
      for (var sample = 0; mounted && sample <= frames.length; ++sample) {
        final i = sample % frames.length;
        final done = decoder.onSeeked.first;
        decoder.currentTime = decoder.duration * (i + 0.5) / frames.length;
        try {
          await done.timeout(const Duration(seconds: 2));
          await html.window.animationFrame;
          if (!mounted) return;
          if (decoder.readyState < 2 || decoder.seeking) continue;
          final frame = widget.encode(decoder, 160);
          if (frame != null) setState(() => frames[i] = frame);
        } on TimeoutException {
          // A slow frame must not prevent the remaining samples.
          continue;
        }
      }
    } catch (_) {
      // The visible player can still supply a frame if the second decoder fails.
    } finally {
      _releaseDecoder();
    }
  }

  void _releaseDecoder() {
    if (decoder.parent == null) return;
    decoder.removeAttribute('src');
    decoder.load();
    decoder.remove();
  }

  @override
  void dispose() {
    _releaseDecoder();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final fallback = frames.whereType<Uint8List>().firstOrNull;
    return Row(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final frame in frames)
          Expanded(
            child: (frame ?? fallback) == null
                ? const SizedBox.shrink()
                : Image.memory(
                    frame ?? fallback!,
                    fit: BoxFit.cover,
                    gaplessPlayback: true,
                  ),
          ),
      ],
    );
  }
}
