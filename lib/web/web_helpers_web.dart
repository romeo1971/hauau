import 'dart:async';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'package:file_picker/file_picker.dart';
// The plugin exposes its bundled encoder here. Its default trim can expand
// a selection to surrounding keyframes.
// ignore: implementation_imports
import 'package:video_trimmer/src/web/mediabunny_source.dart'
    show mediabunnySource;
import 'dart:math' as math;
import 'dart:typed_data';
import 'package:flutter/widgets.dart';
import 'package:web/web.dart' as web;
import 'dart:html' as html;
// ignore: avoid_web_libraries_in_flutter
import 'dart:ui_web' as ui;

export 'profile_clip_surface_web.dart' show profileClipSurface;

void releaseVideoBlob(String url) => web.URL.revokeObjectURL(url);

@JS('hauauCutProfileVideo')
external JSPromise<JSUint8Array> _cutProfileVideo(
  String source,
  String url,
  int startMs,
  int endMs,
  JSFunction progress,
);

Future<Uint8List> cutProfileVideo(
  String url,
  int startMs,
  int endMs,
  ValueChanged<double> progress,
) async => (await _cutProfileVideo(
  mediabunnySource,
  url,
  startMs,
  endMs,
  ((num fraction) => progress(fraction.toDouble())).toJS,
).toDart).toDart;

/// The editor and thumbnail extractor seek independently within the same file.
class ProfileClipPreview {
  html.HttpRequest? _request;
  String? _source;
  Future<String>? _pending;
  String? _url;

  String? cached(String source) => source == _source ? _url : null;

  void retainOnly(String? source) {
    if (source != _source) dispose();
  }

  String remember(String source, Uint8List bytes, String mime) {
    final existing = cached(source);
    if (existing != null) return existing;
    dispose();
    _source = source;
    return _url = html.Url.createObjectUrlFromBlob(html.Blob([bytes], mime));
  }

  Future<String> prepare(String url, [ValueChanged<int>? progress]) {
    retainOnly(url);
    if (url.startsWith('blob:')) return Future.value(url);
    if (_url case final ready?) return Future.value(ready);
    _source = url;
    return _pending ??= _download(url, progress);
  }

  Future<String> _download(String url, ValueChanged<int>? progress) async {
    final request = _request = html.HttpRequest()
      ..open('GET', url)
      ..responseType = 'blob';
    final finished = request.onLoadEnd.first;
    final updates = request.onProgress.listen((event) {
      final total = event.total ?? 0;
      if (total > 0) {
        progress?.call(((event.loaded ?? 0) * 100 ~/ total).clamp(0, 100));
      }
    });
    try {
      request.send();
      await finished;
      if (_request != request ||
          request.status != 200 ||
          request.response is! html.Blob) {
        throw StateError('Video unavailable');
      }
      return _url = html.Url.createObjectUrlFromBlob(
        request.response as html.Blob,
      );
    } finally {
      if (identical(_request, request)) {
        _request = null;
        _pending = null;
      }
      await updates.cancel();
    }
  }

  void dispose() {
    _source = null;
    _pending = null;
    _request?.abort();
    _request = null;
    if (_url case final url?) {
      releaseVideoBlob(url);
      _url = null;
    }
  }
}

@JS('hauauDecodeProfileHeif')
external JSPromise<JSUint8Array> _decodeProfileHeif(
  JSUint8Array bytes,
  int maxEdge,
);

Future<Uint8List> decodeProfileHeif(Uint8List bytes, int maxEdge) async =>
    (await _decodeProfileHeif(bytes.toJS, maxEdge).toDart).toDart;

/// Use the browser's asynchronous image codec so the crop UI can keep painting.
Future<Uint8List?> cropProfileImage(Uint8List bytes, Rect rect) async {
  try {
    final bitmap = await web.window
        .createImageBitmap(
          web.Blob([bytes.toJS].toJS),
          rect.left.toInt().toJS,
          rect.top.toInt(),
          rect.width.toInt(),
          rect.height.toInt(),
        )
        .toDart;
    try {
      final canvas = web.HTMLCanvasElement()
        ..width = bitmap.width
        ..height = bitmap.height;
      (canvas.getContext('2d') as web.CanvasRenderingContext2D).drawImage(
        bitmap,
        0,
        0,
      );
      final encoded = Completer<web.Blob?>();
      canvas.toBlob(
        ((web.Blob? blob) => encoded.complete(blob)).toJS,
        bytes.first == 0x89 ? 'image/png' : 'image/jpeg',
        1.toJS,
      );
      final blob = await encoded.future;
      if (blob == null) return null;
      return (await blob.arrayBuffer().toDart).toDart.asUint8List();
    } finally {
      bitmap.close();
    }
  } catch (_) {
    // Browsers without native cropping use the crop editor's existing encoder.
    return null;
  }
}

@JS('hauauLoadPdfJs')
external JSPromise<JSAny?> _loadPdfJs();

Future<void> ensurePdfJs() async {
  await _loadPdfJs().toDart;
}

bool get hasAvatarListStart =>
    html.document.getElementById('avatar-list-start') != null;

Stream<bool> get browserConnectivity => Stream.multi((sink) {
  final offline = html.window.onOffline.listen((_) => sink.addSync(false));
  final online = html.window.onOnline.listen((_) => sink.addSync(true));
  sink.addSync(html.window.navigator.onLine != false);
  sink.onCancel = () async {
    await offline.cancel();
    await online.cancel();
  };
});

@JS('hauauRenderAvatarList')
external JSFunction? get _avatarListRenderer;

bool get usesHtmlAvatarList => _avatarListRenderer != null;

class BrowserAvatarList extends StatefulWidget {
  const BrowserAvatarList({
    super.key,
    required this.data,
    required this.onAction,
  });
  final Map<String, Object?> data;
  final void Function(String, String) onAction;

  @override
  State<BrowserAvatarList> createState() => _BrowserAvatarListState();
}

class _BrowserAvatarListState extends State<BrowserAvatarList> {
  web.HTMLElement? _target;
  late final JSFunction _action = ((String action, String value) {
    if (mounted) widget.onAction(action, value);
  }).toJS;

  void _render() {
    final target = _target;
    if (target != null && mounted) {
      _avatarListRenderer?.callAsFunction(
        null,
        target,
        widget.data.jsify(),
        _action,
      );
    }
  }

  @override
  void didUpdateWidget(BrowserAvatarList oldWidget) {
    super.didUpdateWidget(oldWidget);
    _render();
  }

  @override
  void dispose() {
    final target = _target;
    if (target != null) {
      target
          .getProperty<web.ResizeObserver?>('avatarObserver'.toJS)
          ?.disconnect();
      target.delete('onAvatarRender'.toJS);
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => HtmlElementView.fromTagName(
    tagName: 'div',
    onElementCreated: (element) {
      _target = element as web.HTMLElement;
      _render();
    },
  );
}

String? get avatarListStartGuide =>
    html.document.getElementById('avatar-list-start')?.dataset['openGuide'];

String? get avatarListStartAction =>
    html.document.getElementById('avatar-list-start')?.dataset['listAction'];

bool get hasHomeStart => html.document.getElementById('home-start') != null;

bool finishHomeStart() {
  final host = html.document.getElementById('home-start');
  final openMenu = host?.dataset['openMenu'] == 'true';
  host?.remove();
  return openMenu;
}

void recordStartupFirebaseApp() {
  html.document.documentElement?.dataset['hauauFirebaseReady'] = 'true';
  html.window.dispatchEvent(html.Event('hauau-firebase-ready'));
}

void recordStartupLocale(String locale) {
  setSessionStorage('hauau.avatarListLocale', locale);
  html.window.dispatchEvent(html.Event('hauau-start-locale-changed'));
}

void replaceHomeTabRoute(String path) {
  if (!const {
    '/home',
    '/avatar-list',
    '/favorites',
    '/moments',
  }.contains(path)) {
    return;
  }
  final location = html.window.location;
  final hash = location.hash;
  final queryStart = hash.indexOf('?');
  final query = queryStart < 0 ? '' : hash.substring(queryStart);
  final next = '#$path$query';
  if (next != hash) {
    html.window.history.replaceState(html.window.history.state, '', next);
  }
}

(String, bool) finishAvatarListStart({String? locale}) {
  final host = html.document.getElementById('avatar-list-start');
  final field = host?.querySelector('input') as html.InputElement?;
  final search = field?.value ?? '';
  final focused =
      field != null &&
      (field == html.document.activeElement ||
          field.dataset['restoreFocus'] == 'true');
  if (locale != null) setSessionStorage('hauau.avatarListLocale', locale);
  host?.remove();
  return (search, focused);
}

/// Keep the native input attached until the browser reports a choice or cancel.
Future<FilePickerResult?> pickGuideFile(
  FileType type, {
  List<String>? allowedExtensions,
}) async {
  final accept = switch (type) {
    FileType.image => 'image/*,.heic,.heif',
    FileType.video => 'video/*,.mp4,.mov,.m4v,.webm,.3gp',
    FileType.custom when allowedExtensions != null =>
      allowedExtensions.map((extension) => '.$extension').join(','),
    _ => throw ArgumentError.value(type),
  };
  final input = web.HTMLInputElement()
    ..type = 'file'
    ..accept = accept
    ..style.display = 'none';
  final selection = Completer<void>();
  void complete(web.Event _) {
    if (!selection.isCompleted) selection.complete();
  }

  final listener = complete.toJS;
  input.addEventListener('change', listener);
  input.addEventListener('cancel', listener);
  try {
    web.document.body!.appendChild(input);
    if (input.has('showPicker')) {
      input.showPicker();
    } else {
      input.click();
    }
    await selection.future;
    final file = input.files?.item(0);
    if (file == null) return null;
    // The editor checks the video size before it reads the stream.
    final video = type == FileType.video;
    return FilePickerResult([
      PlatformFile(
        name: file.name,
        size: file.size,
        bytes: video ? null : await _fileBytes(file),
        readStream: video ? Stream.value(file).asyncMap(_fileBytes) : null,
      ),
    ]);
  } finally {
    input.removeEventListener('change', listener);
    input.removeEventListener('cancel', listener);
    input.remove();
  }
}

Future<Uint8List> _fileBytes(web.File file) async =>
    (await file.arrayBuffer().toDart).toDart.asUint8List();

List<String> sessionKeys(String prefix) {
  try {
    return html.window.sessionStorage.keys
        .where((key) => key.startsWith(prefix))
        .toList();
  } catch (_) {
    return [];
  }
}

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
    if (key.startsWith('owner.start.') && hasAvatarListStart) {
      html.window.dispatchEvent(html.Event('hauau-owner-cache-changed'));
    }
  } catch (_) {
    // Ignore
  }
}

Future<void> openNewTab(String url) async {
  try {
    html.window.open(url, '_blank');
  } catch (_) {}
}

void replaceWithAdminPage() =>
    html.window.location.replace('/kampagnen-admin.html');

Future<void> navigateTo(String url) async {
  try {
    html.window.location.href = url;
  } catch (_) {}
}

Future<bool> openAfterApproval(Uri uri, Future<bool> Function() approve) async {
  // Open an empty tab during the click, while the browser allows pop-ups.
  final tab = web.window.open('about:blank', '_blank');
  if (tab == null) return false;
  try {
    tab.opener = null;
    if (await approve() && !tab.closed) {
      tab.location.replace(uri.toString());
      return true;
    }
  } catch (_) {
    tab.close();
    rethrow;
  }
  tab.close();
  return false;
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
    try {
      html.window.location.href = url;
    } catch (_) {}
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

/// Read the visible selection without opening or seeking another video.
Uint8List? currentVideoPoster(String url, Duration position) {
  try {
    final elements = html.document.querySelectorAll('video').reversed;
    for (final video in elements.whereType<html.VideoElement>()) {
      if ((video.src == url || video.currentSrc == url) &&
          video.readyState >= 2 &&
          !video.seeking &&
          (video.currentTime * 1000 - position.inMilliseconds).abs() <= 100) {
        return _encodeVideoPoster(video, 960);
      }
    }
  } catch (_) {
    // A cross-origin video may be playable but unavailable to a canvas.
  }
  return null;
}

Uint8List? _encodeVideoPoster(html.VideoElement video, int maxEdge) {
  final width = video.videoWidth;
  final height = video.videoHeight;
  if (width == 0 || height == 0) return null;
  final scale = math.min(1.0, maxEdge / math.max(width, height));
  final canvas = html.CanvasElement(
    width: math.max(1, (width * scale).round()),
    height: math.max(1, (height * scale).round()),
  );
  canvas.context2D.drawImageScaled(video, 0, 0, canvas.width!, canvas.height!);
  return Uri.parse(canvas.toDataUrl('image/jpeg', 0.85)).data?.contentAsBytes();
}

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
    return _encodeVideoPoster(video, 480);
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
