import 'dart:async';
import 'dart:math' as math;
import 'dart:typed_data';
import 'package:flutter/widgets.dart';
import 'dart:html' as html;
// ignore: avoid_web_libraries_in_flutter
import 'dart:ui_web' as ui;

String? getSessionStorage(String key) {
  try {
    return html.window.sessionStorage[key];
  } catch (e) {
    // Fallback bei Browser-Einschränkungen (Private Mode, etc.)
    return null;
  }
}
void setSessionStorage(String key, String value) {
  try {
    html.window.sessionStorage[key] = value;
  } catch (_) {
    // Ignore
  }
}
void removeSessionStorage(String key) {
  try {
    html.window.sessionStorage.remove(key);
  } catch (_) {
    // Ignore
  }
}

Future<void> openNewTab(String url) async {
  try { html.window.open(url, '_blank'); } catch (_) {}
}

Future<void> navigateTo(String url) async {
  try { html.window.location.href = url; } catch (_) {}
}

Future<void> downloadUrlCompat(String url, {String? filename}) async {
  try {
    final req = await html.HttpRequest.request(
      url,
      method: 'GET',
      responseType: 'blob',
      requestHeaders: {'Accept': 'application/octet-stream'},
    );
    final blob = req.response as html.Blob;
    final objUrl = html.Url.createObjectUrlFromBlob(blob);
    final a = html.AnchorElement(href: objUrl)
      ..download = filename ?? 'download';
    html.document.body?.append(a);
    a.click();
    a.remove();
    html.Url.revokeObjectUrl(objUrl);
    return;
  } catch (_) {}

  try {
    final a = html.AnchorElement(href: url)
      ..target = '_blank'
      ..rel = 'noopener'
      ..download = filename ?? '';
    html.document.body?.append(a);
    a.click();
    a.remove();
  } catch (_) {
    try { html.window.location.href = url; } catch (_) {}
  }
}

Stream<html.MessageEvent> windowMessages() => html.window.onMessage;

void registerViewFactory(String viewType, dynamic Function(int) factory) {
  // ignore: undefined_prefixed_name
  ui.platformViewRegistry.registerViewFactory(viewType, factory);
}

dynamic createIFrame(String src) {
  final iframe = html.IFrameElement()
    ..src = src
    ..style.border = 'none'
    ..style.width = '100%'
    ..style.height = '100%';
  return iframe;
}

Widget buildIframeView(String viewType) => HtmlElementView(viewType: viewType);

/// Capture one small still for gallery videos without a usable stored poster.
Future<Uint8List?> readVideoPoster(String url) async {
  final video = html.VideoElement()
    ..crossOrigin = 'anonymous'
    ..muted = true
    ..preload = 'auto'
    ..setAttribute('playsinline', '');
  final firstFrame = Completer<void>();
  var ready = firstFrame;
  StreamSubscription<html.Event>? seeked;
  final data = video.onLoadedData.listen((_) {
    if (!firstFrame.isCompleted) firstFrame.complete();
  });
  final errors = video.onError.listen((_) {
    if (!ready.isCompleted) {
      ready.completeError(StateError('Video unavailable'));
    }
  });
  try {
    video.src = url;
    await ready.future.timeout(const Duration(seconds: 8));
    if (video.duration.isFinite && video.duration > 0) {
      ready = Completer<void>();
      seeked = video.onSeeked.listen((_) {
        if (!ready.isCompleted) ready.complete();
      });
      video.currentTime = math.min(2.0, video.duration / 2);
      await ready.future.timeout(const Duration(seconds: 8));
    }
    final width = video.videoWidth;
    final height = video.videoHeight;
    if (width == 0 || height == 0) return null;
    final scale = math.min(1.0, 480 / math.max(width, height));
    final canvas = html.CanvasElement(
      width: math.max(1, (width * scale).round()),
      height: math.max(1, (height * scale).round()),
    );
    canvas.context2D.drawImageScaled(
      video,
      0,
      0,
      canvas.width!,
      canvas.height!,
    );
    return Uri.parse(
      canvas.toDataUrl('image/jpeg', 0.85),
    ).data?.contentAsBytes();
  } catch (_) {
    return null;
  } finally {
    await data.cancel();
    await errors.cancel();
    await seeked?.cancel();
    video.removeAttribute('src');
    video.load();
  }
}

bool get isWeb => true;


