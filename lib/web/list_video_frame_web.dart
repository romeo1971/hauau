import 'dart:async';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'package:web/web.dart' as web;

/// Prime the selected decoder while the source list still owns the screen.
Future<bool> waitForListVideoFrame(
  web.HTMLVideoElement video, {
  bool Function()? current,
}) async {
  if (current?.call() == false) return false;
  final ready = Completer<bool>();
  final pausedBefore = video.paused, mutedBefore = video.muted;
  final parentBefore = video.parentNode, nextBefore = video.nextSibling;
  web.HTMLDivElement? stage;
  int? callback;
  StreamSubscription<web.Event>? progress;
  void presented() {
    if (!ready.isCompleted) {
      ready.complete(
        current?.call() != false && !video.seeking && video.videoWidth > 0,
      );
    }
  }

  try {
    if (!video.isConnected && web.document.body != null) {
      stage = web.HTMLDivElement()
        ..setAttribute('aria-hidden', 'true')
        ..style.cssText =
            'position:fixed;left:0;top:0;width:2px;height:2px;overflow:hidden;opacity:0;pointer-events:none';
      web.document.body!.appendChild(stage);
      stage.appendChild(video);
    }
    if (pausedBefore) {
      video.muted = true;
      await video.play().toDart.timeout(const Duration(seconds: 8));
    }
    // HAVE_CURRENT_DATA alone is insufficient in the embedded browser: a
    // parked QuickTime decoder can still draw black until it presents a frame.
    if (video.has('requestVideoFrameCallback')) {
      callback = video.requestVideoFrameCallback(
        ((num _, JSObject _) => presented()).toJS,
      );
    } else {
      progress = video.onTimeUpdate.listen((_) => presented());
    }
    return await ready.future.timeout(
      const Duration(seconds: 8),
      onTimeout: () => false,
    );
  } finally {
    if (callback != null) video.cancelVideoFrameCallback(callback);
    await progress?.cancel();
    final retained = video.parentNode == (stage ?? parentBefore);
    if (pausedBefore) {
      if (retained) video.pause();
      video.muted = mutedBefore;
    }
    if (stage != null) {
      if (retained && parentBefore != null) {
        parentBefore.insertBefore(
          video,
          nextBefore?.parentNode == parentBefore ? nextBefore : null,
        );
      } else if (retained) {
        video.remove();
      }
      stage.remove();
      if (retained && !pausedBefore && video.paused) {
        unawaited(
          video.play().toDart.then<void>((_) {}, onError: (Object _) {}),
        );
      }
    }
  }
}
