import 'avatar_start_slot_web.dart';
import 'profile_clip_timeline_web.dart';
import 'package:video_trimmer/video_trimmer.dart' show Trimmer;
import 'dart:async';
import 'dart:convert';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:cloud_firestore/cloud_firestore.dart' as firestore;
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
import 'package:flutter/rendering.dart' show PlatformViewHitTestBehavior;
import 'package:web/web.dart' as web;
import 'dart:html' as html;
// ignore: avoid_web_libraries_in_flutter
import 'dart:ui_web' as ui;

export 'landing_video_web.dart' show GuestLanding, dismissLandingStart;
export 'avatar_toolbar_web.dart'
    show BrowserAvatarTools, hasBrowserAvatarToolbar;
export 'profile_clip_surface_web.dart' show profileClipSurface;
export 'profile_image_scroll_region_web.dart' show profileImageScrollRegion;
export 'guest_reload_video_web.dart'
    show
        favoritePhotoHandoff,
        favoriteSwipePreview,
        hasGuestReloadVideo,
        ownerListVideoSource,
        reloadHeroVideo,
        waitForUpcomingVideo;
export 'private_gallery_surface_web.dart';

@JS('hauauHeroSound.bind')
external JSFunction? _bindHeroSound(
  JSString id,
  JSFunction changed,
  JSObject? video,
  JSBoolean enabled,
);
@JS('hauauHeroSound.toggle')
external void _toggleHeroSound(JSString id, JSBoolean enabled);

VoidCallback? bindHeroSound(
  String id,
  ValueChanged<bool> changed,
  Object? video,
  bool enabled,
) {
  if (!globalContext.has('hauauHeroSound')) return null;
  final release = _bindHeroSound(
    id.toJS,
    ((JSBoolean audible) => changed(audible.toDart)).toJS,
    video as web.HTMLVideoElement?,
    enabled.toJS,
  );
  return release == null ? null : () => release.callAsFunction();
}

void toggleHeroSound(String id, bool enabled) =>
    _toggleHeroSound(id.toJS, enabled.toJS);

@JS('hauauPrivateGalleryFile')
external JSPromise<JSString> _privateGalleryFile(
  JSString scope,
  JSString key,
  JSString? generation,
  JSString? mime,
  JSUint8Array? bytes,
  JSBoolean existingOnly,
  JSBoolean previewOnly,
  JSBoolean preload,
);
@JS('hauauClearPrivateGallery')
external void _clearPrivateGallery(JSString scope);
@JS('hauauBindGalleryVideo')
external void _bindGalleryVideo(
  JSString key,
  JSString? url,
  JSString generation,
);
void bindPrivateGalleryVideo(String key, String? url, String generation) {
  if (globalContext.has('hauauBindGalleryVideo'))
    _bindGalleryVideo(key.toJS, url?.toJS, generation.toJS);
}

@JS('hauauVideoGeneration')
external JSPromise<JSString> _diskGeneration(JSString scope, JSString key);
@JS('hauauVideoRead')
external JSPromise<JSUint8Array?> _readVideo(
  JSString scope,
  JSString key,
  JSString generation,
  JSString mime,
  JSString secret,
);
@JS('hauauVideoWrite')
external JSPromise<JSAny?> _writeVideo(
  JSString scope,
  JSString key,
  JSString generation,
  JSString mime,
  JSString secret,
  JSUint8Array bytes,
  JSAny? retained,
  JSBoolean partial,
);

@JS('hauauVideoRetain')
external JSPromise<JSAny?> _retainVideo(
  JSString scope,
  JSString key,
  JSString generation,
  JSString mime,
  JSString secret,
  JSNumber length,
);

@JS('hauauTakeHomeDiskHint')
external JSString _takeHomeDiskHint(JSString viewer, JSString id);
bool get hasHomeDiskHint => globalContext.has('hauauTakeHomeDiskHint');
(String, String, String)? takeHomeDiskHint(String viewer, String id) {
  if (!globalContext.has('hauauTakeHomeDiskHint')) return null;
  final raw = _takeHomeDiskHint(viewer.toJS, id.toJS).toDart;
  if (raw.isEmpty) return null;
  final values = (jsonDecode(raw) as List).cast<String>();
  return (values[0], values[1], values[2]);
}

@JS('hauauTakeHomeMedia')
external JSPromise<JSAny?>? _takeHomeMedia(
  JSString scope,
  JSString key,
  JSString generation,
);

Future<Map<String, dynamic>?>? takeHomeMedia(
  String scope,
  String key,
  String generation,
) {
  if (!globalContext.has('hauauTakeHomeMedia')) return null;
  final request = _takeHomeMedia(scope.toJS, key.toJS, generation.toJS);
  return request?.toDart.then((value) {
    final data = value.dartify();
    return data is Map ? Map<String, dynamic>.from(data) : null;
  });
}

bool get hasVideoDisk => globalContext.has('hauauVideoGeneration');
Future<void> retainVideo(
  String scope,
  String key,
  String generation,
  String mime,
  String secret,
  int length,
) async {
  if (!globalContext.has('hauauVideoRetain')) return;
  await _retainVideo(
    scope.toJS,
    key.toJS,
    generation.toJS,
    mime.toJS,
    secret.toJS,
    length.toJS,
  ).toDart;
}

Future<String> videoGeneration(String scope, String key) async =>
    (await _diskGeneration(scope.toJS, key.toJS).toDart).toDart;
Future<Uint8List?> readVideo(
  String scope,
  String key,
  String generation,
  String mime,
  String secret,
) async => (await _readVideo(
  scope.toJS,
  key.toJS,
  generation.toJS,
  mime.toJS,
  secret.toJS,
).toDart)?.toDart;
Future<void> writeVideo(
  String scope,
  String key,
  String generation,
  String mime,
  String secret,
  Uint8List bytes, {
  bool partial = false,
}) async {
  await _writeVideo(
    scope.toJS,
    key.toJS,
    generation.toJS,
    mime.toJS,
    secret.toJS,
    bytes.toJS,
    null,
    partial.toJS,
  ).toDart;
}

@JS('hauauHomeVideo.prefixLength')
external JSNumber _homeVideoPrefix(
  JSUint8Array bytes,
  JSNumber total,
  JSNumber startMs,
);

int homeVideoPrefix(Uint8List bytes, int total, int startMs) =>
    globalContext.has('hauauHomeVideo')
    ? _homeVideoPrefix(bytes.toJS, total.toJS, startMs.toJS).toDartInt
    : 0;

Future<Map<String, dynamic>?> privateGalleryFile(
  String scope,
  String key, {
  bool existingOnly = false,
  bool previewOnly = false,
  bool preload = false,
  String? generation,
  String? mime,
  Uint8List? bytes,
}) async {
  if (!globalContext.has('hauauPrivateGalleryFile')) return null;
  final raw = (await _privateGalleryFile(
    scope.toJS,
    key.toJS,
    generation?.toJS,
    mime?.toJS,
    bytes?.toJS,
    existingOnly.toJS,
    previewOnly.toJS,
    preload.toJS,
  ).toDart).toDart;
  return raw.isEmpty ? null : jsonDecode(raw) as Map<String, dynamic>;
}

void clearPrivateGallery(String scope) {
  if (globalContext.has('hauauClearPrivateGallery'))
    _clearPrivateGallery(scope.toJS);
}

/// Gives the browser's native Copy command the text selected on Flutter's canvas.
class BrowserTextSelection {
  html.SpanElement? _span;

  void update(String? text) {
    if (text == null || text.isEmpty) {
      _span?.remove();
      _span = null;
      return;
    }
    final selection = html.window.getSelection();
    if (selection == null) return;
    final span = _span ??= html.SpanElement()
      ..setAttribute('aria-hidden', 'true')
      ..style.cssText =
          'position:fixed;left:0;top:0;width:1px;height:1px;overflow:hidden;'
          'opacity:0;pointer-events:none;white-space:pre;user-select:text;'
          '-webkit-user-select:text;';
    if (span.parent == null) html.document.body?.append(span);
    span.text = text;
    final range = html.Range()..selectNodeContents(span);
    selection
      ..removeAllRanges()
      ..addRange(range);
  }
}

@JS('hauauProfileCatalog')
external JSPromise<JSString?>? _profileCatalog(JSString url);

Future<String?> releaseLocaleCatalog(String path) async {
  final release = html.document.documentElement?.dataset['hauauRelease'];
  if (release == null || release.isEmpty) return null;
  final uri = Uri.parse(
    html.document.baseUri ?? Uri.base.toString(),
  ).resolve('assets/$path').replace(queryParameters: {'v': release});
  try {
    if (globalContext.has('hauauProfileCatalog')) {
      final pending = _profileCatalog(uri.toString().toJS);
      if (pending != null) return (await pending.toDart)?.toDart;
    }
    return await html.HttpRequest.getString(uri.toString());
  } on Object {
    return null;
  }
}

void closeLandingSignIn() {
  html.window.parent?.postMessage('landing-sign-in-close', Uri.base.origin);
}

void openOwnerMenuPage(Uri destination) {
  html.window.parent?.postMessage({
    'ownerMenuPage': destination.toString(),
  }, Uri.base.origin);
}

void replaceOwnerToolRoute(Uri page) {
  final params = Map.of(page.queryParameters)..remove('ui');
  final route = Uri(
    path: page.path,
    queryParameters: params.isEmpty ? null : params,
  );
  html.window.history.replaceState(html.window.history.state, '', '#$route');
}

/// The parent owns navigation. Only the two same-origin owner documents can
/// ask it to open the drawer or select another owner page.
class OwnerToolFrame extends StatefulWidget {
  const OwnerToolFrame({
    super.key,
    required this.page,
    required this.active,
    required this.interactive,
    required this.onHeaderReady,
    required this.onMenu,
    required this.onOpen,
    required this.onLocation,
    required this.onFileFaq,
    required this.onMediaUpload,
  });
  final Uri page;
  final bool active, interactive;
  final VoidCallback onMenu, onHeaderReady;
  final ValueChanged<Uri> onOpen, onLocation;
  final Future<void> Function(Map<String, String>) onFileFaq;
  final Future<List<Map<String, String>>> Function(Map<String, String>)
  onMediaUpload;
  @override
  State<OwnerToolFrame> createState() => _OwnerToolFrameState();
}

class _OwnerToolFrameState extends State<OwnerToolFrame> {
  html.IFrameElement? _frame;
  static const _ownerEvents = [
    'load',
    'hauau-owner-mounted',
    'hauau-owner-menu',
    'hauau-owner-open',
    'hauau-owner-location',
    'hauau-owner-file-faq',
    'hauau-owner-upload',
  ];

  bool _editingMedia = false;

  Future<void> _openMediaAction(String payload, {required bool upload}) async {
    if (_editingMedia ||
        !widget.active ||
        !widget.interactive ||
        widget.page.path != '/creator-landing.html') {
      return;
    }
    final dynamic input;
    try {
      input = jsonDecode(payload);
    } on FormatException {
      return;
    }
    if (input is! Map || !input.values.every((value) => value is String)) {
      return;
    }
    final item = Map<String, String>.from(input);
    final avatarId = item['avatarId'];
    if (item['uid'] == null ||
        avatarId == null ||
        avatarId.isEmpty ||
        avatarId.contains('/')) {
      return;
    }
    if (!upload &&
        (![
              'mediaId',
              'documentId',
              'mediaType',
              'name',
              'version',
            ].every(item.containsKey) ||
            !const {
              'image',
              'video',
              'audio',
              'document',
            }.contains(item['mediaType']))) {
      return;
    }
    _editingMedia = true;
    _sync();
    try {
      if (!upload) {
        await widget.onFileFaq(item);
        return;
      }
      final saved = await widget.onMediaUpload(item);
      if (saved.isNotEmpty &&
          mounted &&
          widget.page.path == '/creator-landing.html') {
        _frame?.contentWindow?.postMessage({
          'type': 'owner-media-return',
          'uid': item['uid'],
          'avatarId': avatarId,
          'items': saved,
        }, Uri.base.origin);
      }
    } finally {
      _editingMedia = false;
      if (mounted) _sync();
    }
  }

  void _onOwnerAction(html.Event event) {
    if (!mounted || event.currentTarget != _frame) return;
    if (event.type == 'hauau-owner-mounted' || event.type == 'load') {
      if (widget.active) widget.onHeaderReady();
      return;
    }
    if (event.type == 'hauau-owner-menu') {
      if (widget.active && widget.interactive) widget.onMenu();
      return;
    }
    if (event is! html.CustomEvent || event.detail is! String) return;
    if (event.type == 'hauau-owner-file-faq' ||
        event.type == 'hauau-owner-upload') {
      unawaited(
        _openMediaAction(
          event.detail as String,
          upload: event.type == 'hauau-owner-upload',
        ),
      );
      return;
    }
    final url = Uri.tryParse(event.detail as String);
    if (url == null ||
        url.scheme != Uri.base.scheme ||
        url.host != Uri.base.host ||
        url.port != Uri.base.port ||
        !const {
          '/promotion.html',
          '/creator-landing.html',
        }.contains(url.path) ||
        [
          'campaign',
          'template',
          'order',
          'purchases',
        ].any(url.queryParameters.containsKey)) {
      return;
    }
    if (event.type == 'hauau-owner-open' &&
        widget.active &&
        widget.interactive) {
      widget.onOpen(url);
    } else if (event.type == 'hauau-owner-location' &&
        url.path == widget.page.path) {
      widget.onLocation(url);
    }
  }

  void _sync() {
    final frame = _frame;
    if (frame == null) return;
    final enabled = widget.active && widget.interactive && !_editingMedia;
    frame.style.pointerEvents = enabled ? 'auto' : 'none';
    frame.style.visibility = widget.active ? 'visible' : 'hidden';
    if (enabled) {
      frame.attributes.remove('inert');
      frame.attributes.remove('aria-hidden');
      frame.attributes.remove('tabindex');
    } else {
      frame.setAttribute('inert', '');
      frame.setAttribute('aria-hidden', 'true');
      frame.tabIndex = -1;
    }
    final active = widget.active.toString();
    if (frame.getAttribute('data-hauau-owner-active') == active) return;
    frame.setAttribute('data-hauau-owner-active', active);
    if (widget.active) {
      frame.dispatchEvent(html.Event('hauau-owner-active'));
    } else {
      frame.contentWindow?.postMessage('owner-pause', Uri.base.origin);
    }
  }

  @override
  void didUpdateWidget(OwnerToolFrame oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.active != widget.active ||
        oldWidget.interactive != widget.interactive) {
      _sync();
    }
  }

  @override
  void dispose() {
    for (final type in _ownerEvents) {
      _frame?.removeEventListener(type, _onOwnerAction);
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => HtmlElementView.fromTagName(
    tagName: 'iframe',
    onElementCreated: (element) {
      final frame = element as html.IFrameElement;
      _frame = frame;
      for (final type in _ownerEvents) {
        frame.addEventListener(type, _onOwnerAction);
      }
      frame.setAttribute('data-hauau-owner-tool', '');
      if (['localhost', '127.0.0.1', '[::1]', '::1'].contains(Uri.base.host)) {
        final options = Firebase.app().options;
        frame.setAttribute(
          'data-hauau-firebase',
          jsonEncode({
            'projectId': options.projectId,
            'appId': options.appId,
            'apiKey': options.apiKey,
            'authDomain': options.authDomain,
            'storageBucket': options.storageBucket,
            'messagingSenderId': options.messagingSenderId,
          }),
        );
      }
      frame.style.border = '0';
      frame.style.width = '100%';
      frame.style.height = '100%';
      frame.title = 'hauau';
      final entry = widget.page.path == '/creator-landing.html'
          ? html.document
                .querySelector('meta[name="hauau-creator-version"]')
                ?.getAttribute('content')
          : null;
      frame.src = entry == null
          ? widget.page.toString()
          : widget.page
                .replace(
                  queryParameters: {
                    ...widget.page.queryParameters,
                    '_creatorEntry': entry,
                  },
                )
                .toString();
      _sync();
    },
  );
}

void notifyFileFaqChanged(
  String uid,
  String avatarId,
  Map<String, String> scope,
) {
  try {
    html.window.localStorage['hauau.fileFaq.changed'] = jsonEncode({
      'uid': uid,
      'avatarId': avatarId,
      ...scope,
      'time': DateTime.now().microsecondsSinceEpoch,
    });
  } catch (_) {
    // Storage is optional. A newly opened landing editor reads the file again.
  }
}

void releaseVideoBlob(String url) => web.URL.revokeObjectURL(url);

@JS('hauauCutProfileVideo')
external JSPromise<JSUint8Array> _cutProfileVideo(
  String source,
  String url,
  int startMs,
  int endMs,
  JSFunction progress,
  web.AbortSignal? signal,
);

Future<Uint8List> cutProfileVideo(
  String url,
  int startMs,
  int endMs,
  ValueChanged<double> progress, {
  Future<void>? abort,
}) async {
  final controller = abort == null ? null : web.AbortController();
  if (abort != null) unawaited(abort.then((_) => controller!.abort()));
  return (await _cutProfileVideo(
    mediabunnySource,
    url,
    startMs,
    endMs,
    ((num fraction) => progress(fraction.toDouble())).toJS,
    controller?.signal,
  ).toDart).toDart;
}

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

  void cancelPending(Future<String> request) {
    if (identical(request, _pending)) dispose();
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

@JS('hauauWatchPrivateChat')
external JSFunction? _watchPrivateChat(
  JSString project,
  JSString uid,
  JSNumber login,
  JSString id,
  JSFunction callback,
);
@JS('hauauRefreshPrivateChat')
external void _refreshPrivateChat(JSString id);
@JS('hauauReadPrivateHistory')
external JSPromise<JSString> _readPrivateHistory(
  JSString id,
  JSString uid,
  JSNumber login,
);
@JS('hauauFinishPrivateStart')
external JSString _finishPrivateStart(
  JSString id,
  JSString uid,
  JSNumber login,
);

@JS('hauauDismissPrivateStart')
external void _dismissPrivateStart();
@JS('hauauPrivateHeroFrame')
external void _privateHeroFrame(JSString id);
@JS('hauauPrivateHistoryFrame')
external void _privateHistoryFrame(JSString id);
void privateHistoryFrame(String id) {
  if (globalContext.has('hauauPrivateHistoryFrame'))
    _privateHistoryFrame(id.toJS);
}

@JS('hauauPrivateHero')
external void _privateHero(JSString id, JSString? photo, JSString? video);
@JS('hauauPrivateDraft')
external void _privateDraft(JSString id, JSString value);
@JS('hauauPrivatePhoto')
external JSString _privatePhoto(JSString id);
@JS('hauauPrivateVideoTime')
external JSNumber _privateVideoTime(JSString id, JSString url);
void privateHeroFrame(String id) {
  if (globalContext.has('hauauPrivateHeroFrame')) _privateHeroFrame(id.toJS);
}

void rememberPrivateHero(String id, String? photo, String? video) {
  if (globalContext.has('hauauPrivateHero'))
    _privateHero(id.toJS, photo?.toJS, video?.toJS);
}

void rememberPrivateDraft(String id, String value) {
  if (globalContext.has('hauauPrivateDraft'))
    _privateDraft(id.toJS, value.toJS);
}

String? privateReloadPhoto(String id) {
  if (!globalContext.has('hauauPrivatePhoto')) return null;
  final url = _privatePhoto(id.toJS).toDart;
  return url.isEmpty ? null : url;
}

Duration privateReloadVideoPosition(String id, String url) {
  if (!globalContext.has('hauauPrivateVideoTime')) return Duration.zero;
  return Duration(
    milliseconds: (_privateVideoTime(id.toJS, url.toJS).toDartDouble * 1000)
        .round(),
  );
}

void dismissPrivateStart() {
  if (globalContext.has('hauauDismissPrivateStart')) _dismissPrivateStart();
}

({String text, bool focused})? finishPrivateStart(
  String id,
  String uid,
  int login,
) {
  if (!globalContext.has('hauauFinishPrivateStart')) return null;
  final raw = _finishPrivateStart(id.toJS, uid.toJS, login.toJS).toDart;
  if (raw.isEmpty) return null;
  final draft = jsonDecode(raw) as Map;
  return (text: draft['text'] as String, focused: draft['focused'] == true);
}

void refreshPrivateChat(String id) {
  if (globalContext.has('hauauRefreshPrivateChat')) {
    _refreshPrivateChat(id.toJS);
  }
}

Future<List<Map<String, dynamic>>?> readPrivateHistory(
  String id,
  String uid,
  int login,
) async {
  if (!globalContext.has('hauauReadPrivateHistory')) return null;
  final raw = (await _readPrivateHistory(
    id.toJS,
    uid.toJS,
    login.toJS,
  ).toDart).toDart;
  return raw.isEmpty
      ? null
      : (jsonDecode(raw, reviver: _avatarField) as List)
            .cast<Map<String, dynamic>>();
}

Stream<Map<String, dynamic>?>? watchPrivateChat(
  String project,
  String uid,
  int login,
  String id,
) {
  if (!globalContext.has('hauauWatchPrivateChat')) return null;
  final result = StreamController<Map<String, dynamic>?>();
  void receive(JSString status, JSString json) {
    if (result.isClosed) return;
    switch (status.toDart) {
      case 'profile':
        result.add(jsonDecode(json.toDart) as Map<String, dynamic>);
      case 'pending':
        result.add(null);
      default:
        result.close(); // Runtime fallback uses the ordinary authorized reader.
    }
  }

  final stop = _watchPrivateChat(
    project.toJS,
    uid.toJS,
    login.toJS,
    id.toJS,
    receive.toJS,
  );
  if (stop == null) return null;
  result.onCancel = () => stop.callAsFunction();
  return result.stream;
}

bool get hasVisibleAvatarListStart =>
    html.document.getElementById('avatar-list-start')?.hidden == false;

@JS('hauauSubscribeAvatarRows')
external JSFunction? _subscribeAvatarRows(
  JSString project,
  JSString uid,
  JSNumber login,
  JSFunction callback,
  JSArray<JSString>? favoriteIds,
  JSBoolean ownerWindow,
  JSArray<JSString>? ownerPageIds,
);

@JS('hauauListenOwnerFeed')
external JSFunction? _listenOwnerFeed(
  JSString project,
  JSString uid,
  JSNumber login,
  JSString id,
  JSFunction callback,
);
@JS('hauauOwnerPhoto.restored')
external JSString _ownerPhoto(JSString id, JSArray<JSString> urls);
@JS('hauauOwnerPhoto.frame')
external void _ownerFrame(JSString id, JSString? url, JSFunction? onAction);
@JS('hauauOwnerPhoto.leave')
external void _leaveOwnerPhoto(JSString id);
@JS('hauauOwnerPhoto.preference')
external void _ownerMediaPreference(JSString id, JSBoolean? photos);
void ownerMediaPreference(String id, bool? photos) {
  if (globalContext.has('hauauOwnerPhoto')) {
    _ownerMediaPreference(id.toJS, photos?.toJS);
  }
}

void leaveOwnerPhoto(String id) {
  if (globalContext.has('hauauOwnerPhoto')) _leaveOwnerPhoto(id.toJS);
}

String? ownerReloadPhoto(String id, List<String> urls) {
  if (!globalContext.has('hauauOwnerPhoto')) return null;
  final url = _ownerPhoto(
    id.toJS,
    urls.map((url) => url.toJS).toList().toJS,
  ).toDart;
  return url.isEmpty ? null : url;
}

void ownerPhotoFrame(
  String id,
  String? url, [
  void Function(String)? onAction,
]) {
  if (globalContext.has('hauauOwnerPhoto')) {
    _ownerFrame(
      id.toJS,
      url?.toJS,
      onAction == null
          ? null
          : ((JSString action) => onAction(action.toDart)).toJS,
    );
  }
}

Object? _avatarField(Object? key, Object? value) {
  if (value is! Map || value[r'$hauau.firestore'] is! List) return value;
  final fields = value[r'$hauau.firestore'] as List;
  return switch (fields) {
    ['time', int seconds, int nanos] => firestore.Timestamp(seconds, nanos),
    ['geo', num lat, num lng] => firestore.GeoPoint(
      lat.toDouble(),
      lng.toDouble(),
    ),
    ['bytes', String encoded] => firestore.Blob(base64Decode(encoded)),
    ['ref', String path] => firestore.FirebaseFirestore.instance.doc(path),
    ['vector', List values] => firestore.VectorValue([
      for (final n in values) (n as num).toDouble(),
    ]),
    ['number', String number] => double.parse(number),
    ['map', List pairs] => <String, dynamic>{
      for (final pair in pairs) pair[0] as String: pair[1],
    },
    _ => throw const FormatException('Unsupported Firestore value'),
  };
}

/// Only verified server snapshots produce rows. A normally closed worker
/// stream hands ownership back to the standard FlutterFire listener.
Stream<List<Map<String, dynamic>>?>? subscribeAvatarRows(
  String project,
  String uid,
  int login, {
  String? privateFeedId,
  List<String>? favoriteIds,
  bool ownerWindow = false,
  List<String>? ownerPageIds,
}) {
  if (!globalContext.has(
    privateFeedId == null ? 'hauauSubscribeAvatarRows' : 'hauauListenOwnerFeed',
  )) {
    return null;
  }
  final controller = StreamController<List<Map<String, dynamic>>?>();
  void receive(JSString kind, JSString payload) {
    if (controller.isClosed) return;
    switch (kind.toDart) {
      case 'rows':
        try {
          final values =
              jsonDecode(payload.toDart, reviver: _avatarField) as List;
          controller.add(values.cast<Map<String, dynamic>>());
        } catch (error, stack) {
          controller.addError(error, stack);
          controller.close();
        }
      case 'pending':
        controller.add(null);
      case 'error':
        controller.addError(
          FirebaseException(plugin: 'cloud_firestore', code: payload.toDart),
        );
        controller.close();
      case 'fallback':
        controller.close();
    }
  }

  final stop = privateFeedId == null
      ? _subscribeAvatarRows(
          project.toJS,
          uid.toJS,
          login.toJS,
          receive.toJS,
          favoriteIds?.map((id) => id.toJS).toList().toJS,
          ownerWindow.toJS,
          ownerPageIds?.map((id) => id.toJS).toList().toJS,
        )
      : _listenOwnerFeed(
          project.toJS,
          uid.toJS,
          login.toJS,
          privateFeedId.toJS,
          receive.toJS,
        );
  if (stop == null) return null;
  controller.onCancel = () {
    stop.callAsFunction();
  };
  return controller.stream;
}

Stream<bool> get browserConnectivity => Stream.multi((sink) {
  final offline = html.window.onOffline.listen((_) => sink.addSync(false));
  final online = html.window.onOnline.listen((_) => sink.addSync(true));
  sink.addSync(html.window.navigator.onLine != false);
  sink.onCancel = () async {
    await offline.cancel();
    await online.cancel();
  };
});

@JS('hauauUpdateNavigation')
external JSFunction? get _updateNavigation;
@JS('hauauReleaseNavigation')
external JSFunction? get _releaseNavigation;

class BrowserNavigationBar extends StatefulWidget {
  const BrowserNavigationBar({
    super.key,
    required this.active,
    required this.selected,
    required this.direction,
    required this.labels,
    required this.onSelect,
  });
  final bool active;
  final int selected;
  final TextDirection direction;
  final Map<String, String> labels;
  final ValueChanged<int> onSelect;
  @override
  State<BrowserNavigationBar> createState() => _BrowserNavigationBarState();
}

class _BrowserNavigationBarState extends State<BrowserNavigationBar> {
  web.HTMLElement? _slot;
  late final JSFunction _select = ((int index) {
    if (mounted && widget.active && index >= 0 && index < 4) {
      widget.onSelect(index);
    }
  }).toJS;

  void _sync() {
    _updateNavigation?.callAsFunction(
      null,
      _select,
      _slot,
      {
        'active': widget.active,
        'selected': widget.selected,
        'labels': widget.labels,
        'direction': widget.direction.name,
      }.jsify(),
    );
  }

  @override
  void dispose() {
    _releaseNavigation?.callAsFunction(null, _select);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    _sync();
    return HtmlElementView.fromTagName(
      tagName: 'div',
      onElementCreated: (element) {
        _slot = element as web.HTMLElement;
        _slot!.style.width = '100%';
        _slot!.style.height = '100%';
        _sync();
      },
    );
  }
}

@JS('hauauHoldProfileStart')
external JSFunction? _holdProfileStart(JSString part);
VoidCallback? holdProfileStart(String part) {
  if (!globalContext.has('hauauHoldProfileStart')) return null;
  final ready = _holdProfileStart(part.toJS);
  return ready == null ? null : () => ready.callAsFunction();
}

@JS('hauauRenderProfilePart')
external JSFunction? get _renderProfilePart;
bool get usesBrowserProfile => _renderProfilePart != null;

class BrowserProfilePart extends StatefulWidget {
  const BrowserProfilePart({
    super.key,
    required this.part,
    required this.data,
    required this.initialHeight,
    this.onAction,
  });
  final String part;
  final Map<String, Object?> data;
  final double initialHeight;
  final VoidCallback? onAction;
  @override
  State<BrowserProfilePart> createState() => _BrowserProfilePartState();
}

class _BrowserProfilePartState extends State<BrowserProfilePart> {
  VoidCallback? _ready;
  @override
  void initState() {
    super.initState();
    _ready = holdProfileStart(widget.part);
  }

  web.HTMLElement? _slot;
  web.ResizeObserver? _observer;
  double? _height;
  bool _active = false;

  late final JSFunction _activate = ((JSAny? event) {
    if (mounted && _active) widget.onAction?.call();
  }).toJS;

  void _sync() {
    final slot = _slot;
    if (slot == null) return;
    slot.inert = !_active;
    _renderProfilePart?.callAsFunction(
      null,
      slot,
      widget.part.toJS,
      {...widget.data, 'direction': Directionality.of(context).name}.jsify(),
      _active && widget.onAction != null ? _activate : null,
    );
  }

  @override
  void dispose() {
    _observer?.disconnect();
    _ready?.call();
    _slot?.firstElementChild?.remove();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    _active =
        ModalRoute.isCurrentOf(context) != false &&
        TickerMode.valuesOf(context).enabled;
    _sync();
    return SizedBox(
      width: double.infinity,
      height: _height ?? widget.initialHeight,
      child: HtmlElementView.fromTagName(
        tagName: 'div',
        onElementCreated: (element) {
          if (!mounted) return;
          final slot = _slot = element as web.HTMLElement;
          slot.style.width = '100%';
          _sync();
          final content = slot.firstElementChild;
          if (content == null) {
            _ready?.call();
            _ready = null;
            return;
          }
          _observer = web.ResizeObserver(
            ((
                  JSArray<web.ResizeObserverEntry> entries,
                  web.ResizeObserver observer,
                ) {
                  if (!mounted || !slot.isConnected || slot.clientWidth == 0) {
                    return;
                  }
                  final height = content
                      .getBoundingClientRect()
                      .height
                      .toDouble();
                  if (height <= 0) return;
                  final ready = _ready;
                  _ready = null;
                  if (height != (_height ?? widget.initialHeight)) {
                    setState(() => _height = height);
                    if (ready != null) {
                      WidgetsBinding.instance.addPostFrameCallback(
                        (_) => ready(),
                      );
                    }
                  } else {
                    ready?.call();
                  }
                })
                .toJS,
          )..observe(content);
        },
      ),
    );
  }
}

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

  @override
  void initState() {
    super.initState();
    if (widget.data['previewOwner'] != null) _render();
  }

  void _render() {
    final target = _target;
    if (mounted && (target != null || widget.data['previewOwner'] != null)) {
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

@JS('hauauGuestMedia')
external void _guestMedia(
  JSString id,
  JSString? photo,
  JSString? video,
  JSBoolean photos,
  JSString? scope,
);
@JS('hauauGuestResume')
external JSString _guestResume(JSString id, JSString? scope);

@JS('hauauPrepareGuestPhoto')
external JSPromise<JSAny?> _prepareGuestPhoto(JSString id, JSString url);

Future<void> prepareGuestPhoto(String id, String url) async {
  if (globalContext.has('hauauPrepareGuestPhoto')) {
    await _prepareGuestPhoto(id.toJS, url.toJS).toDart;
  }
}

@JS('hauauPendingHomeMedia')
external void _pendingHomeMedia(
  JSString id,
  JSBoolean photos,
  JSString scope,
  JSBoolean settled,
);

@JS('hauauHomeVideoWindow')
external void _setHomeVideoWindow(
  JSString viewer,
  JSString current,
  JSArray<JSString> neighbors,
);
void setHomeVideoWindow(String viewer, String current, List<String> neighbors) {
  if (globalContext.has('hauauHomeVideoWindow')) {
    _setHomeVideoWindow(
      viewer.toJS,
      current.toJS,
      neighbors.map((id) => id.toJS).toList().toJS,
    );
  }
}

@JS('hauauMarkVisibleHomePage')
external void _markVisibleHomePage(JSString sessionKey, JSString publicId);
void markVisibleHomePage(String sessionKey, String publicId) {
  if (globalContext.has('hauauMarkVisibleHomePage')) {
    _markVisibleHomePage(sessionKey.toJS, publicId.toJS);
  }
}

@JS('hauauTakeGuestWheel')
external JSNumber _takeGuestWheel(JSString id, JSNumber epoch);
double takeGuestWheel(String id, int epoch) =>
    globalContext.has('hauauTakeGuestWheel')
    ? _takeGuestWheel(id.toJS, epoch.toJS).toDartDouble
    : 0;

@JS('hauauWheelVideoLoading')
external JSBoolean _wheelVideoLoading(JSString id, JSString? viewer);
bool wheelVideoLoading(String id, String? viewer) =>
    globalContext.has('hauauWheelVideoLoading') &&
    _wheelVideoLoading(id.toJS, viewer?.toJS).toDart;

@JS('hauauCancelGuestWheel')
external void _cancelGuestWheel();
bool get primesGuestWheelVideo => globalContext.has('hauauCancelGuestWheel');
void cancelGuestWheel() {
  if (primesGuestWheelVideo) _cancelGuestWheel();
}

@JS('hauauGuestWheelReady')
external JSBoolean? _guestWheelReady(
  JSString id,
  JSNumber epoch,
  JSString? url,
);
bool get checksGuestWheelFrame => globalContext.has('hauauGuestWheelReady');
bool? guestWheelReady(String id, int epoch, String? url) =>
    _guestWheelReady(id.toJS, epoch.toJS, url?.toJS)?.toDart;

@JS('hauauHomeWheelReady')
external JSBoolean? _homeWheelReady(
  JSString id,
  JSNumber epoch,
  JSString url,
  JSString viewer,
);
@JS('hauauCancelHomeWheel')
external void _cancelHomeWheel();
bool get checksHomeWheelFrame =>
    globalContext.has('hauauHomeWheelReady') &&
    globalContext.has('hauauCancelHomeWheel');
bool? homeWheelReady(String id, int epoch, String url, String viewer) =>
    _homeWheelReady(id.toJS, epoch.toJS, url.toJS, viewer.toJS)?.toDart;
void cancelHomeWheel() {
  if (checksHomeWheelFrame) _cancelHomeWheel();
}

@JS('hauauMarkVisibleGuestPage')
external void _markVisibleGuestPage(JSString id);
void markVisibleGuestPage(String id) {
  if (globalContext.has('hauauMarkVisibleGuestPage')) {
    _markVisibleGuestPage(id.toJS);
  }
}

@JS('hauauBindHomeReloadPage')
external JSFunction _bindHomeReloadPage(JSFunction read, JSFunction marks);

@JS('hauauBindPublicFavoriteMarks')
external JSFunction _bindPublicFavoriteMarks(JSFunction read);

VoidCallback? bindPublicFavoriteMarks(
  String Function(String id, int epoch, String login) read,
) {
  if (!globalContext.has('hauauBindPublicFavoriteMarks')) return null;
  final stop = _bindPublicFavoriteMarks(
    ((JSString id, JSNumber epoch, JSString login) => read(
      id.toDart,
      epoch.toDartInt,
      login.toDart,
    ).toJS).toJS,
  );
  return () => stop.callAsFunction();
}

VoidCallback? bindHomeReloadPage(
  String? Function(String login) read,
  String Function(String id, int epoch, String login) marks,
) {
  if (!globalContext.has('hauauBindHomeReloadPage')) return null;
  final stop = _bindHomeReloadPage(
    ((JSString login) => read(login.toDart)?.toJS).toJS,
    ((JSString id, JSNumber epoch, JSString login) => marks(
      id.toDart,
      epoch.toDartInt,
      login.toDart,
    ).toJS).toJS,
  );
  return () => stop.callAsFunction();
}

void pendingPublicFeedMedia(
  String id,
  bool photos, {
  required String scope,
  bool settled = false,
}) {
  if (globalContext.has('hauauPendingHomeMedia')) {
    _pendingHomeMedia(id.toJS, photos.toJS, scope.toJS, settled.toJS);
  }
}

void rememberGuestMedia(
  String id,
  String? photo,
  String? video,
  bool photos, {
  String? scope,
}) {
  if (globalContext.has('hauauGuestMedia')) {
    _guestMedia(id.toJS, photo?.toJS, video?.toJS, photos.toJS, scope?.toJS);
  }
}

Map<String, dynamic>? guestFeedResume(String id, {String? scope}) {
  if (!globalContext.has('hauauGuestResume')) return null;
  final raw = _guestResume(id.toJS, scope?.toJS).toDart;
  return raw.isEmpty ? null : jsonDecode(raw) as Map<String, dynamic>;
}

@JS('hauauHomeLoginForm')
external void _homeLoginForm(JSBoolean opened, JSBoolean signedIn);

void homeLoginForm({required bool opened, bool signedIn = false}) {
  if (globalContext.has('hauauHomeLoginForm')) {
    _homeLoginForm(opened.toJS, signedIn.toJS);
  }
}

@JS('hauauGuestWatch')
external JSFunction? _guestWatch(
  JSString project,
  JSFunction callback,
  JSString? avatar,
);
@JS('hauauGuestRead')
external JSPromise<JSString> _guestRead(JSString? after, JSString? avatar);
@JS('hauauGuestInitial')
external JSString _guestInitial(JSString? avatar);
@JS('hauauGuestSelected')
external JSString _guestSelected(JSString? avatar);
@JS('hauauGuestOpenShare')
external JSBoolean _openGuestShare(
  JSString id,
  JSString url,
  JSFunction returned,
);
bool openGuestShare(String id, Uri url, VoidCallback returned) =>
    globalContext.has('hauauGuestOpenShare') &&
    _openGuestShare(id.toJS, url.toString().toJS, returned.toJS).toDart;

void reattachComposerVideo(String avatarId, String? url) {
  if (url == null) return;
  for (final video
      in html.document
          .querySelectorAll('video')
          .whereType<html.VideoElement>()) {
    final owner = video.dataset['avatar'];
    if (owner != null && owner != avatarId) continue;
    if ((video.dataset['source'] ?? video.currentSrc) != url) continue;
    if (video.getBoundingClientRect().height <= 0) continue;
    // Reattach the buffered player while the share panel still holds it paused.
    // Closing the panel then resumes it through the normal playback owner.
    video.parent?.append(video);
    return;
  }
}

@JS('hauauGuestPoster')
external JSString _guestPoster(
  JSString url,
  JSBoolean portraitOnly,
  JSString? scope,
);
@JS('hauauPublicFavoritePortrait')
external JSString? _publicFavoritePortrait(JSString id, JSString url);
String? publicFavoritePortrait(String id, String url) =>
    globalContext.has('hauauPublicFavoritePortrait')
    ? _publicFavoritePortrait(id.toJS, url.toJS)?.toDart
    : null;
@JS('hauauGuestSelect')
external void _guestSelect(JSString id, JSString? scope);
@JS('hauauGuestClip')
external void _guestClip(JSString id, JSString url, JSString? scope);

String? guestFeedInitial([String? avatar]) =>
    globalContext.has('hauauGuestInitial')
    ? _guestInitial(avatar?.toJS).toDart
    : null;
String? guestFeedSelected([String? avatar]) =>
    globalContext.has('hauauGuestSelected')
    ? _guestSelected(avatar?.toJS).toDart
    : null;
String guestFeedPoster(
  String url, {
  bool portraitOnly = false,
  String? scope,
}) => globalContext.has('hauauGuestPoster')
    ? _guestPoster(url.toJS, portraitOnly.toJS, scope?.toJS).toDart
    : url;
void selectGuestFeedAvatar(String id, {String? scope}) {
  if (globalContext.has('hauauGuestSelect')) _guestSelect(id.toJS, scope?.toJS);
}

void rememberGuestClip(String id, String url, {String? scope}) {
  if (globalContext.has('hauauGuestClip')) {
    _guestClip(id.toJS, url.toJS, scope?.toJS);
  }
}

@JS('hauauWatchHomeComments')
external JSFunction? _watchHomeComments(
  JSString login,
  JSString id,
  JSNumber epoch,
  JSNumber limit,
  JSFunction emit,
);

Stream<String>? watchHomeComments(
  String login,
  String id,
  int epoch,
  int limit,
) {
  if (!globalContext.has('hauauWatchHomeComments')) return null;
  final events = StreamController<String>();
  final stop = _watchHomeComments(
    login.toJS,
    id.toJS,
    epoch.toJS,
    limit.toJS,
    ((JSString event) {
      if (events.isClosed) return;
      events.add(event.toDart);
      if (event.toDart == 'fallback') events.close();
    }).toJS,
  );
  if (stop == null) return null;
  events.onCancel = () => stop.callAsFunction();
  return events.stream;
}

Stream<bool>? watchGuestFeed(String project, [String? avatar]) {
  if (!globalContext.has('hauauGuestWatch')) return null;
  final events = StreamController<bool>();
  final stop = _guestWatch(
    project.toJS,
    ((JSString event) {
      if (event.toDart == 'fallback') {
        events.close();
      } else {
        events.add(true);
      }
    }).toJS,
    avatar?.toJS,
  );
  if (stop == null) {
    events.close();
    return null;
  }
  events.onCancel = () => stop.callAsFunction();
  return events.stream;
}

Future<Map<String, dynamic>> readGuestFeed(
  String? after, [
  String? avatar,
]) async =>
    jsonDecode((await _guestRead(after?.toJS, avatar?.toJS).toDart).toDart)
        as Map<String, dynamic>;

@JS('hauauCommunityDocument')
external JSPromise<JSString?> _communityDocument();
Future<String?> publicCommunityDocument() async =>
    globalContext.has('hauauCommunityDocument')
    ? (await _communityDocument().toDart)?.toDart
    : null;

void allowStartupFavoriteTaps(String id) {
  final data = html.document.documentElement?.dataset;
  if (data?['favoriteSwipeStart'] == id) data?['favoriteSwipeTaps'] = id;
}

bool hasStartupFavoriteSwipe(String id) =>
    html.document.documentElement?.dataset['favoriteSwipeStart'] == id;

bool get browserIsOffline => html.window.navigator.onLine == false;
bool get guestOpening =>
    html.document.querySelector(
      '#home-start[data-discovery][data-guest-opening]',
    ) !=
    null;
bool get hasHomeStart =>
    html.document.querySelector(
      '#home-start:not([data-owner-avatar],[data-gallery-avatar])',
    ) !=
    null;
String? get homeStartLogin =>
    html.document.getElementById('home-start')?.dataset['homeLogin'];

@JS('hauauBindHomeScroll')
external JSFunction _bindHomeScroll(
  web.HTMLElement host,
  JSFunction move,
  JSFunction release,
);

bool get supportsHomeScrollEnd => globalContext.has('hauauBindHomeScroll');

Widget homeScrollInput(
  ValueChanged<double> move,
  ValueChanged<bool?> release,
) => _HomeScrollInput(move, release);

class _HomeScrollInput extends StatefulWidget {
  const _HomeScrollInput(this.move, this.release);

  final ValueChanged<double> move;
  final ValueChanged<bool?> release;

  @override
  State<_HomeScrollInput> createState() => _HomeScrollInputState();
}

class _HomeScrollInputState extends State<_HomeScrollInput> {
  JSFunction? _detach;

  @override
  Widget build(BuildContext context) => HtmlElementView.fromTagName(
    tagName: 'div',
    isVisible: false,
    hitTestBehavior: PlatformViewHitTestBehavior.transparent,
    onElementCreated: (node) {
      if (!mounted) return;
      _detach?.callAsFunction();
      _detach = _bindHomeScroll(
        node as web.HTMLElement,
        ((JSNumber delta) {
          if (mounted) widget.move(delta.toDartDouble);
        }).toJS,
        ((JSBoolean? quick) {
          if (mounted) widget.release(quick?.toDart);
        }).toJS,
      );
    },
  );

  @override
  void dispose() {
    _detach?.callAsFunction();
    super.dispose();
  }
}

@JS('hauauAvatarWheelPhase')
external JSString _avatarWheelPhase(JSNumber time, [JSBoolean home]);
String homeInputPhase(Duration timeStamp) =>
    globalContext.has('hauauAvatarWheelPhase')
    ? _avatarWheelPhase(
        (timeStamp.inMicroseconds / 1000).toJS,
        true.toJS,
      ).toDart
    : '';
String avatarWheelPhase(Duration timeStamp) =>
    globalContext.has('hauauAvatarWheelPhase')
    ? _avatarWheelPhase((timeStamp.inMicroseconds / 1000).toJS).toDart
    : '';

@JS('hauauReadyHomeClip')
external JSString? _readyHomeClip(JSString id, JSNumber epoch);
String? readyHomeClip(String id, int epoch) =>
    globalContext.has('hauauReadyHomeClip')
    ? _readyHomeClip(id.toJS, epoch.toJS)?.toDart
    : null;

bool releaseStartupHomeSwipeCapture({bool wheelOnly = false}) {
  final data = html.document.documentElement?.dataset;
  // An older drag or an event between build and layout still belongs to HTML.
  if (wheelOnly && data?['homeSwipe'] != null) return false;
  data?.remove('homeSwipeStart');
  return true;
}

Stream<void> get startupHomeSwipes =>
    html.window.on['hauau-home-swipe'].map((_) {});
({String? avatar, List<int> steps})? takeStartupHomeSwipe({
  String? favoriteId,
  bool wheelOnly = false,
}) {
  final data = html.document.documentElement?.dataset;
  if (favoriteId != null && data?['favoriteSwipeStart'] == favoriteId) {
    data?.remove('favoriteSwipeStart');
    data?.remove('favoriteSwipeTaps');
  }
  final raw = data?['homeSwipe'];
  if (raw == null) return null;
  final value = jsonDecode(raw) as Map;
  if (value['favoriteId'] != favoriteId) return null;
  if (wheelOnly && value['hasDrag'] == true) return null;
  data?.remove('homeSwipe');
  final user = FirebaseAuth.instance.currentUser;
  if (user == null ||
      user.isAnonymous ||
      value['login'] !=
          jsonEncode({
            'project': FirebaseAuth.instance.app.options.projectId,
            'uid': user.uid,
            'login': user.metadata.lastSignInTime?.millisecondsSinceEpoch,
          })) {
    return null;
  }
  final steps = (value['steps'] as List? ?? [value['step']])
      .whereType<int>()
      .where((s) => s == 1 || s == -1)
      .toList();
  return (avatar: value['avatar'] as String?, steps: steps);
}

@JS('hauauTakeAvatarToolbarAction')
external JSString _takeAvatarToolbarAction(JSString id, JSBoolean mediaReady);

String takeAvatarToolbarAction(String id, bool mediaReady) =>
    globalContext.has('hauauTakeAvatarToolbarAction')
    ? _takeAvatarToolbarAction(id.toJS, mediaReady.toJS).toDart
    : '';

@JS('hauauGuestWaitForVideo')
external void _waitForGuestVideo(JSString url, JSFunction callback);
void onGuestVideoFrame(String url, void Function() callback) {
  if (globalContext.has('hauauGuestWaitForVideo')) {
    _waitForGuestVideo(url.toJS, callback.toJS);
  } else {
    callback();
  }
}

double get detailsStartScroll {
  final raw = html.document.getElementById('details-start')?.dataset['scroll'];
  return double.tryParse(raw ?? '') ?? 0;
}

String? detailsFrame(String revision) {
  final panel = html.document.getElementById('details-start');
  if (panel == null || panel.dataset['revision'] != revision) return null;
  final src = panel.querySelector('img')?.getAttribute('src');
  const prefix = 'data:image/png;base64,';
  if (src == null || !src.startsWith(prefix)) return null;
  return src.substring(prefix.length);
}

VoidCallback onDetailsLeave(VoidCallback save) {
  void leave(html.Event event) {
    if (event is html.PageTransitionEvent && event.persisted == true) return;
    save();
  }

  html.window.addEventListener('pagehide', leave);
  html.document
      .getElementById('details-start')
      ?.dispatchEvent(html.Event('details-ready'));
  return () => html.window.removeEventListener('pagehide', leave);
}

void finishDetailsStart({ValueChanged<String>? onTab}) {
  final panel = html.document.getElementById('details-start');
  if (panel == null) return;
  html.window.requestAnimationFrame((_) {
    html.window.requestAnimationFrame((_) {
      if (panel.isConnected != true) return;
      final tab = panel.dataset['tab'];
      panel.remove();
      if (tab == 'images' || tab == 'videos') onTab?.call(tab!);
    });
  });
}

bool get hasSectionStart =>
    html.document.getElementById('section-start') != null;
@JS('hauauFinishSection')
external void _finishSection(JSBoolean homeReady);
void finishSectionStart({bool homeReady = false}) {
  if (globalContext.has('hauauFinishSection')) {
    _finishSection(homeReady.toJS);
  } else if (!homeReady) {
    html.document.getElementById('section-start')?.remove();
  }
}

@JS('hauauFavoritePagePainted')
external void _favoritePagePainted(JSString rows);
void favoritePagePainted(Map<String, bool> rows) {
  if (globalContext.has('hauauFavoritePagePainted')) {
    _favoritePagePainted(jsonEncode(rows).toJS);
  }
}

String? takeStartupTab() =>
    html.document.documentElement?.dataset.remove('hauauNextTab');

bool finishHomeStart() {
  final host = html.document.getElementById('home-start');
  final openMenu = host?.dataset['openMenu'] == 'true';
  if (host != null) {
    final cover = web.document.getElementById('home-start');
    if (cover != null) handoffAvatarStart(cover);
    host.remove();
  }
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

bool replaceFavoriteSwipeRoute(String path, String origin, String? previous) {
  final hash = html.window.location.hash;
  if (hash != '#$origin' && (previous == null || hash != '#$previous')) {
    return false;
  }
  if (hash != '#$path') {
    html.window.history.replaceState(html.window.history.state, '', '#$path');
  }
  return true;
}

void replaceHomeTabRoute(String path) {
  if (!const {
    '/home',
    '/avatar-list',
    '/favorites',
    '/moments',
    '/my-profile',
  }.contains(path)) {
    return;
  }
  final location = html.window.location;
  final hash = location.hash;
  final queryStart = hash.indexOf('?');
  final ownerTool =
      hash.startsWith('#/creator-landing.html') ||
      hash.startsWith('#/promotion.html');
  final section =
      queryStart >= 0 &&
      const {
        '#/avatar-chat',
        '#/media-gallery',
        '#/bol',
        '#/avatar-review-facts',
        '#/avatar-details',
        '#/avatar-members',
        '#/avatar-reports',
      }.contains(hash.substring(0, queryStart));
  final listSelection =
      hash.startsWith('#/feed/') &&
      queryStart >= 0 &&
      (Uri.tryParse(hash.substring(1))?.queryParameters['from'] ==
              'favorites' ||
          Uri.tryParse(hash.substring(1))?.queryParameters['view'] == 'owner');
  final query = queryStart < 0 || ownerTool || section || listSelection
      ? ''
      : hash.substring(queryStart);
  final next = '#$path$query';
  if (next != hash) {
    html.window.history.replaceState(html.window.history.state, '', next);
  }
}

String? get avatarListStartSearch {
  final field =
      html.document.querySelector('#avatar-list-start input')
          as html.InputElement?;
  return field?.dataset['searchEdited'] == 'true' ? field?.value : null;
}

(String?, bool) finishAvatarListStart({
  String? locale,
  bool keepForReturn = false,
}) {
  final host = html.document.getElementById('avatar-list-start');
  final field = host?.querySelector('input') as html.InputElement?;
  final search = avatarListStartSearch;
  final focused =
      field != null &&
      (field == html.document.activeElement ||
          field.dataset['restoreFocus'] == 'true');
  if (locale != null) setSessionStorage('hauau.avatarListLocale', locale);
  if (keepForReturn) {
    host?.hidden = true;
  } else {
    host?.remove();
  }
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
  final keys = <String>{};
  try {
    keys.addAll(
      html.window.sessionStorage.keys.where((k) => k.startsWith(prefix)),
    );
  } catch (_) {}
  if (prefix.startsWith('owner.portrait.v1.')) {
    try {
      keys.addAll(
        html.window.localStorage.keys.where((k) => k.startsWith(prefix)),
      );
    } catch (_) {}
  }
  return keys.toList();
}

/// Decode the profile image once and keep only the pixels needed in the card.
Future<Uint8List?> readProfileThumbnail(String url) async {
  final image = html.ImageElement()..crossOrigin = 'anonymous';
  final ready = Completer<void>();
  final load = image.onLoad.listen((_) {
    if (!ready.isCompleted) ready.complete();
  });
  final error = image.onError.listen((_) {
    if (!ready.isCompleted) {
      ready.completeError(StateError('Portrait unavailable'));
    }
  });
  try {
    image.src = url;
    await ready.future.timeout(const Duration(seconds: 12));
    if (image.naturalWidth <= 0 || image.naturalHeight <= 0) return null;
    const w = 120, h = 214;
    final scale = math.max(w / image.naturalWidth, h / image.naturalHeight);
    final canvas = html.CanvasElement(width: w, height: h);
    final width = image.naturalWidth * scale,
        height = image.naturalHeight * scale;
    canvas.context2D.drawImageScaled(
      image,
      (w - width) / 2,
      (h - height) / 2,
      width,
      height,
    );
    return Uri.parse(
      canvas.toDataUrl('image/jpeg', 0.9),
    ).data?.contentAsBytes();
  } catch (_) {
    return null;
  } finally {
    await load.cancel();
    await error.cancel();
    image.removeAttribute('src');
  }
}

String? getSessionStorage(String key) {
  if (key.startsWith('owner.portrait.v1.')) {
    try {
      final saved = html.window.localStorage[key];
      if (saved != null) return saved;
    } catch (_) {}
  }
  try {
    return html.window.sessionStorage[key];
  } catch (e) {
    // Fallback bei Browser-Einschränkungen (Private Mode, etc.)
    return null;
  }
}

@JS('hauauBindProfileReload')
external void _bindProfileReload(
  JSString project,
  JSString uid,
  JSNumber login,
  JSFunction? current,
);

@JS('hauauBindFavoriteReload')
external JSFunction? _bindFavoriteReload(
  JSString project,
  JSString uid,
  JSNumber login,
  JSFunction? read,
  JSFunction? notify,
  JSBoolean returning,
);

@JS('hauauPreloadListPortrait')
external void _preloadListPortrait(
  JSString project,
  JSString uid,
  JSNumber login,
  JSString id,
  JSString url,
  JSString? ownerKey,
);

bool preloadListPortrait(
  String project,
  String uid,
  int login,
  String id,
  String url, {
  String? ownerKey,
}) {
  if (!globalContext.has('hauauPreloadListPortrait')) return false;
  _preloadListPortrait(
    project.toJS,
    uid.toJS,
    login.toJS,
    id.toJS,
    url.toJS,
    ownerKey?.toJS,
  );
  return true;
}

@JS('hauauShowFavoritePortrait')
external void _showFavoritePortrait(
  web.HTMLElement slot,
  JSString project,
  JSString uid,
  JSNumber login,
  JSString id,
  JSString url,
  JSString? ownerKey,
);

Widget? favoritePortrait(
  String project,
  String uid,
  int login,
  String id,
  String url, {
  String? ownerKey,
}) {
  if (!globalContext.has('hauauShowFavoritePortrait')) return null;
  return HtmlElementView.fromTagName(
    key: ValueKey((project, uid, login, id, url, ownerKey)),
    tagName: 'span',
    hitTestBehavior: PlatformViewHitTestBehavior.transparent,
    onElementCreated: (node) => _showFavoritePortrait(
      node as web.HTMLElement,
      project.toJS,
      uid.toJS,
      login.toJS,
      id.toJS,
      url.toJS,
      ownerKey?.toJS,
    ),
  );
}

@JS('hauauTakeFavoritePage')
external JSNumber _takeFavoritePage();
int? takeFavoritePage() {
  if (!globalContext.has('hauauTakeFavoritePage')) return null;
  final page = _takeFavoritePage().toDartInt;
  return page < 0 ? null : page;
}

Widget favoriteName(BuildContext context, String name, String id) {
  final size = MediaQuery.textScalerOf(context).scale(14);
  final direction = Directionality.of(context).name;
  return Semantics(
    label: name,
    child: SizedBox(
      height: size * (20 / 14),
      child: HtmlElementView.fromTagName(
        key: ValueKey((id, name, size, direction)),
        tagName: 'span',
        hitTestBehavior: PlatformViewHitTestBehavior.transparent,
        onElementCreated: (node) {
          final label = node as web.HTMLElement;
          label.className = 'hauau-favorite-name';
          label.setAttribute('data-favorite-name', id);
          label.dir = direction;
          label.style.fontSize = '${size}px';
          label.style.pointerEvents = 'none';
          label.setAttribute('aria-hidden', 'true');
          label.textContent = name;
        },
      ),
    ),
  );
}

VoidCallback? bindFavoriteReload(
  String project,
  String uid,
  int login,
  String Function() read, [
  VoidCallback? notify,
  bool returning = false,
]) {
  if (!globalContext.has('hauauBindFavoriteReload')) return null;
  final release = _bindFavoriteReload(
    project.toJS,
    uid.toJS,
    login.toJS,
    (() => read().toJS).toJS,
    notify?.toJS,
    returning.toJS,
  );
  return release == null ? null : () => release.callAsFunction();
}

@JS('hauauHoldFavoriteOwners')
external JSFunction? _holdFavoriteOwners(
  JSString project,
  JSString uid,
  JSNumber login,
  JSArray<JSString> visibleIds,
);
VoidCallback? holdFavoriteOwners(
  String project,
  String uid,
  int login,
  List<String> ids,
) {
  if (!globalContext.has('hauauHoldFavoriteOwners')) return null;
  final release = _holdFavoriteOwners(
    project.toJS,
    uid.toJS,
    login.toJS,
    ids.map((id) => id.toJS).toList().toJS,
  );
  return release == null ? null : () => release.callAsFunction();
}

@JS('hauauOwnedFavoriteRows')
external JSString _ownedFavoriteRows(
  JSString project,
  JSString uid,
  JSNumber login,
  JSString? feedId,
);
List<Map<String, dynamic>> ownedFavoriteRows(
  String project,
  String uid,
  int login, {
  String? feedId,
}) {
  if (!globalContext.has('hauauOwnedFavoriteRows')) return const [];
  final rows =
      jsonDecode(
            _ownedFavoriteRows(
              project.toJS,
              uid.toJS,
              login.toJS,
              feedId?.toJS,
            ).toDart,
          )
          as List;
  return rows.whereType<Map<String, dynamic>>().toList();
}

@JS('hauauFavoriteReload')
external JSString _favoriteReload(
  JSString project,
  JSString uid,
  JSNumber login,
);
Map<String, dynamic>? favoriteReload(String project, String uid, int login) {
  if (!globalContext.has('hauauFavoriteReload')) return null;
  final raw = _favoriteReload(project.toJS, uid.toJS, login.toJS).toDart;
  return raw.isEmpty ? null : jsonDecode(raw) as Map<String, dynamic>;
}

@JS('hauauTakeFavoriteOpen')
external JSString _takeFavoriteOpen();
String? takeFavoriteOpen() => globalContext.has('hauauTakeFavoriteOpen')
    ? _takeFavoriteOpen().toDart
    : null;

@JS('hauauFavoriteFeedRows')
external JSString _favoriteFeedRows(
  JSString project,
  JSString uid,
  JSNumber login,
  JSString revision,
  JSString ids,
);
Map<String, dynamic> favoriteFeedRows(
  String project,
  String uid,
  int login,
  String revision,
  List<String> ids,
) {
  if (ids.isEmpty || !globalContext.has('hauauFavoriteFeedRows')) return {};
  final raw = _favoriteFeedRows(
    project.toJS,
    uid.toJS,
    login.toJS,
    revision.toJS,
    jsonEncode(ids).toJS,
  ).toDart;
  if (raw.isEmpty) return {};
  return {
    for (final row
        in (jsonDecode(raw) as List).whereType<Map<String, dynamic>>())
      if (row['id'] is String && row['isPublic'] == true)
        row['id'] as String: row,
  };
}

@JS('hauauPrepareUpcomingVideo')
external JSFunction? _prepareUpcomingVideo(
  JSString id,
  JSString url,
  JSBoolean inFeed,
);
void Function()? prepareUpcomingVideo(
  String id,
  String url, {
  bool inFeed = true,
}) {
  if (!globalContext.has('hauauPrepareUpcomingVideo')) return null;
  final release = _prepareUpcomingVideo(id.toJS, url.toJS, inFeed.toJS);
  if (release == null) return null;
  return () => release.callAsFunction();
}

@JS('hauauCommitPublicFavoriteSwipe')
external void _commitPublicFavoriteSwipe(
  JSString id,
  JSString login,
  JSString values,
);
void commitPublicFavoriteSwipe(String id, String login, String values) {
  if (globalContext.has('hauauCommitPublicFavoriteSwipe')) {
    _commitPublicFavoriteSwipe(id.toJS, login.toJS, values.toJS);
  }
}

@JS('hauauWarmFavorite')
external void _warmFavorite(JSString id);
void warmFavorite(String id) {
  if (globalContext.has('hauauWarmFavorite')) _warmFavorite(id.toJS);
}

@JS('hauauWaitForFavoritePage')
external JSPromise<JSAny?> _waitForFavoritePage(JSString id);
Future<void> waitForFavoritePage(String id) async {
  if (globalContext.has('hauauWaitForFavoritePage')) {
    await _waitForFavoritePage(id.toJS).toDart;
  }
}

void bindProfileReload(
  String project,
  String uid,
  int login,
  bool Function()? current,
) {
  if (globalContext.has('hauauBindProfileReload')) {
    _bindProfileReload(project.toJS, uid.toJS, login.toJS, current?.toJS);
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
  if (key.startsWith('owner.portrait.v1.')) {
    try {
      html.window.localStorage.remove(key);
    } catch (_) {}
  }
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

void replaceWithAdminPage({
  required String language,
  bool verifyEmail = false,
}) {
  final section = Uri.base.queryParameters['adminSection'];
  final target = Uri(
    path: '/kampagnen-admin.html',
    queryParameters: {'lang': language, if (verifyEmail) 'verify': '1'},
    fragment: section,
  );
  html.window.location.replace(target.toString());
}

Future<void> navigateTo(String url) async {
  try {
    html.window.location.href = url;
  } catch (_) {}
}

VoidCallback onPremiumReturn(VoidCallback resume) {
  void show(html.Event event) {
    if (event is html.PageTransitionEvent && event.persisted == true) resume();
  }

  html.window.addEventListener('pageshow', show);
  return () => html.window.removeEventListener('pageshow', show);
}

void finishPremiumCancellation() {
  final history = web.window.history;
  history.replaceState(history.state, '', '${Uri.base.path}#/subscription');
  if (getSessionStorage('hauau.editorCheckout') == '1') {
    web.window.location.replace('/premium-checkout.html');
  }
}

Future<bool> openEditorCheckout(Future<Uri?> Function() request) async {
  final tab = web.window.open('about:blank', '_blank');
  if (tab == null) throw StateError('Checkout window unavailable');
  try {
    tab.opener = null;
    final uri = await request();
    if (uri != null && !tab.closed) {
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

Widget? profileClipFrames(Trimmer trimmer, int count) =>
    webKitFrames(trimmer, count, _encodeVideoPoster);

/// On the web seekTo completes when currentTime is assigned. Wait for the
/// decoder before requesting the next frame, so dragging cannot starve it.
Future<bool> waitForPosterFrame(String url, Duration position) async {
  for (final video
      in html.document
          .querySelectorAll('video')
          .reversed
          .whereType<html.VideoElement>()) {
    if (video.hasAttribute('data-hauau-timeline') ||
        (video.src != url && video.currentSrc != url)) {
      continue;
    }
    bool ready() =>
        !video.seeking &&
        video.readyState >= 2 &&
        (video.currentTime * 1000 - position.inMilliseconds).abs() <= 100;
    if (ready()) return true;
    final decoded = Completer<void>();
    void check(_) {
      if (!decoded.isCompleted && ready()) decoded.complete();
    }

    final seeked = video.onSeeked.listen(check);
    final loaded = video.onLoadedData.listen(check);
    try {
      check(null);
      await decoded.future.timeout(
        const Duration(seconds: 2),
        onTimeout: () {},
      );
      return ready();
    } finally {
      await seeked.cancel();
      await loaded.cancel();
    }
  }
  // The initial guide position may be set before the view is attached.
  return true;
}

/// Read the visible selection without opening or seeking another video.
Uint8List? currentVideoPoster(String url, Duration position) {
  try {
    final elements = html.document.querySelectorAll('video').reversed;
    for (final video in elements.whereType<html.VideoElement>()) {
      if (!video.hasAttribute('data-hauau-timeline') &&
          (video.src == url || video.currentSrc == url) &&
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
