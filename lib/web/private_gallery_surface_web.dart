import 'dart:async';
import 'dart:convert';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart' show PlatformViewHitTestBehavior;
import 'package:provider/provider.dart';
import 'package:web/web.dart' as dom;
import '../services/feed_hero_lookahead.dart' show PrivateSwipeFrames;
import '../services/localization_service.dart';
import 'avatar_start_slot_web.dart';
import 'list_video_frame_web.dart';

@JS('hauauPrivateGalleryStart.mount')
external JSFunction _mount(
  JSObject slot,
  JSString scope,
  JSString key,
  JSString version,
  JSString url,
  JSBoolean video,
  JSAny labels,
  JSFunction onAction,
  JSFunction onError,
  JSFunction? onFrame,
  JSObject? preview,
  JSBoolean covered,
  JSBoolean active,
  JSNumber? proof,
  JSFunction? claimPreview,
  JSBoolean homeSlot,
  JSString? poster,
);
@JS('hauauPrivateGalleryStart.takeNeighbor')
external JSPromise<JSString> _takeNeighbor(
  JSString viewer,
  JSString id,
  JSString version,
  JSString source,
);

Future<Map<String, dynamic>?> takePrivateHomeNeighbor(
  String viewer,
  String id,
  String version,
  String source,
) async {
  final start = globalContext.getProperty<JSObject?>(
    'hauauPrivateGalleryStart'.toJS,
  );
  if (start == null || !start.has('takeNeighbor')) return null;
  final raw = (await _takeNeighbor(
    viewer.toJS,
    id.toJS,
    version.toJS,
    source.toJS,
  ).toDart).toDart;
  return raw.isEmpty ? null : jsonDecode(raw) as Map<String, dynamic>;
}

void bindPrivateFeedMarks(
  String Function(String account, String id, String version) read,
) {
  globalContext['hauauReadPrivateFeedMarks'] =
      ((JSString account, JSString id, JSString version) => read(
        account.toDart,
        id.toDart,
        version.toDart,
      ).toJS).toJS;
}

@JS('hauauPrivateGalleryStart.selectHomePreview')
external void _selectHomePreview(JSAny data, dom.HTMLElement element);

@JS('hauauPrivateGalleryStart.portraitRevision')
external JSString? _privatePortraitRevision(
  JSString scope,
  JSString source,
  JSString cover,
);

String? privatePortraitRevision(String scope, String source, String cover) {
  final start = globalContext.getProperty<JSObject?>(
    'hauauPrivateGalleryStart'.toJS,
  );
  if (start == null || !start.has('portraitRevision')) return null;
  return _privatePortraitRevision(scope.toJS, source.toJS, cover.toJS)?.toDart;
}

@JS('hauauPrivateGalleryStart.rememberPortrait')
external JSBoolean _rememberPortrait(
  JSString scope,
  JSString source,
  JSString cover,
  JSString revision,
);
@JS('hauauPrivateGalleryStart.rememberOwner')
external void _rememberOwner(JSString scope);

void rememberPrivateOwner(String scope) {
  final start = globalContext.getProperty<JSObject?>(
    'hauauPrivateGalleryStart'.toJS,
  );
  if (start != null && start.has('rememberOwner')) _rememberOwner(scope.toJS);
}

bool rememberPrivatePortrait(
  String scope,
  String source,
  String cover,
  String revision,
) {
  final start = globalContext.getProperty<JSObject?>(
    'hauauPrivateGalleryStart'.toJS,
  );
  return start != null &&
      start.has('rememberPortrait') &&
      _rememberPortrait(
        scope.toJS,
        source.toJS,
        cover.toJS,
        revision.toJS,
      ).toDart;
}

@JS('hauauPrivateGalleryStart.ownerHomePortrait')
external void _ownerHomePortrait(
  JSString viewer,
  JSString id,
  JSString? revision,
  JSBoolean pending,
);
void restorePrivateHomePortrait(
  String project,
  String uid,
  int? login,
  String id,
  String? revision, {
  required bool pending,
}) {
  final start = globalContext.getProperty<JSObject?>(
    'hauauPrivateGalleryStart'.toJS,
  );
  if (login == null || start == null || !start.has('ownerHomePortrait')) return;
  final account = jsonEncode({'project': project, 'uid': uid, 'login': login});
  _ownerHomePortrait(account.toJS, id.toJS, revision?.toJS, pending.toJS);
}

@JS('hauauPrivateGalleryStart.dismiss')
external void _dismiss(JSString id, JSBoolean homeOnly);
void dismissPrivateGalleryStart(String id, {bool homeOnly = false}) {
  if (supportsPrivateGallerySurface) _dismiss(id.toJS, homeOnly.toJS);
}

@JS('hauauPrivateGalleryStart.finishForeground')
external JSString _finishForeground(JSString scope);
String finishPrivateGalleryStart(String scope) =>
    supportsPrivateGallerySurface ? _finishForeground(scope.toJS).toDart : '';

bool hasVisiblePrivateHomeStart(String id) =>
    dom.document
        // The Mac Safari decoder can be mounted at opacity zero while seeking.
        .querySelector(
          '#home-start:not([data-private-decoding]):has([data-guest-preview]:not([hidden]))',
        )
        ?.getAttribute('data-private-home-start') ==
    id;

bool get supportsPrivateGallerySurface =>
    globalContext.has('hauauPrivateGalleryStart');

@JS('hauauPrivateGalleryStart.restoringHome')
external JSBoolean _restoringHome(JSString id);
bool isRestoringPrivateHome(String id) =>
    supportsPrivateGallerySurface && _restoringHome(id.toJS).toDart;

Map<String, dynamic> _galleryLabels(BuildContext context) {
  final locale = context.read<LocalizationService>();
  return {
    'favorite': locale.t('navigation.favorites'),
    'likeListing': locale.t('feed.heart'),
    'commentsTitle': locale.t('feed.comments'),
    'shareListing': locale.t('campaignShop.share'),
    'rtl': Directionality.of(context) == TextDirection.rtl,
  };
}

@JS('hauauPrivateGalleryStart.takeSwipe')
external JSObject? _takeSwipe(JSString scope, JSString key, JSNumber proof);
@JS('hauauPrivateGalleryStart.releaseSwipe')
external void _releaseSwipe(JSObject element);
@JS('hauauPrivateGalleryStart.ownsSwipe')
external JSBoolean _ownsSwipe(JSObject element);
@JS('hauauPlayedHomeFrame')
external JSBoolean _playedHomeFrame(dom.HTMLVideoElement video);
@JS('hauauGalleryVideoSource')
external JSString _galleryVideoSource(dom.HTMLVideoElement video, JSString url);

@JS('hauauHeroSound.prepare')
external void _prepareHeroSound(dom.HTMLVideoElement video);

({PrivateSwipeMedium medium, String generation, String url})?
takePresentedPrivateMedium(String scope, String key, int proof) {
  final start = globalContext.getProperty<JSObject?>(
    'hauauPrivateGalleryStart'.toJS,
  );
  if (start == null || !start.has('takeSwipe')) return null;
  final file = _takeSwipe(scope.toJS, key.toJS, proof.toJS);
  if (file == null) return null;
  return (
    medium: PrivateSwipeMedium._presented(
      file.getProperty<dom.HTMLElement>('element'.toJS),
    ),
    generation: file.getProperty<JSString>('generation'.toJS).toDart,
    url: file.getProperty<JSString>('url'.toJS).toDart,
  );
}

/// A verified local medium. Only the selected foreground starts playback.
class PrivateSwipeMedium {
  PrivateSwipeMedium(
    String? cached,
    Uint8List? bytes,
    String mime,
    bool video, {
    String? poster,
    int initialMilliseconds = 0,
    bool completeFile = true,
  }) {
    final url =
        cached ??
        (_objectUrl = dom.URL.createObjectURL(
          dom.Blob([bytes!.toJS].toJS, dom.BlobPropertyBag(type: mime)),
        ));
    if (video) {
      final clip = dom.HTMLVideoElement()
        ..muted = true
        ..defaultMuted = true
        ..loop = completeFile
        ..playsInline = true
        ..preload = 'auto';
      if (poster != null) clip.poster = poster;
      if (initialMilliseconds > 0) {
        _seek = initialMilliseconds / 1000;
        clip.addEventListener(
          'loadedmetadata',
          (() {
            if (_holders == 0) return;
            if (_seek >= clip.duration &&
                !completeFile &&
                _seek - clip.duration > .05) {
              _finish(false);
              return;
            }
            // A rounded checkpoint on the final frame resumes at the loop start.
            if (clip.duration - _seek <= .05) _seek = 0;
            if (_seek > 0) clip.currentTime = _seek;
          }).toJS,
          dom.AddEventListenerOptions(once: true),
        );
      }
      clip.onLoadedData.listen((_) => _checkFrame());
      clip.onSeeked.listen((_) => _checkFrame());
      clip.onError.listen((_) => _finish(false));
      element = clip;
      // Prepare before decoding. Changing the selected audio track while
      // handing the visible swipe video to the gallery can interrupt Safari.
      if (globalContext.has('hauauHeroSound')) _prepareHeroSound(clip);
      clip.src =
          completeFile &&
              cached != null &&
              globalContext.has('hauauGalleryVideoSource')
          ? _galleryVideoSource(clip, url.toJS).toDart
          : url;
    } else {
      final image = dom.HTMLImageElement()..src = url;
      element = image;
      image.decode().toDart.then(
        (_) => _checkFrame(),
        onError: (Object _) => _finish(false),
      );
    }
    element.style.cssText =
        'display:block;width:100%;height:100%;object-fit:cover;pointer-events:none';
    if (video && poster == null) element.style.opacity = '0';
  }
  PrivateSwipeMedium._presented(this.element) : _borrowed = true {
    _finish(true);
  }
  bool _borrowed = false;
  bool _transferred = false;
  bool get _owned =>
      !_transferred && (!_borrowed || _ownsSwipe(element).toDart);
  bool _claim() {
    if (_borrowed || _objectUrl != null || !_owned || !decoded) return false;
    _transferred = true;
    _cancelSlot?.call();
    return true;
  }

  late final dom.HTMLElement element;
  String? _objectUrl;
  final _surfaceKey = GlobalKey();
  int _holders = 1;
  double _seek = 0;
  final _firstFrame = Completer<bool>();
  Future<bool> get firstFrame => _firstFrame.future;
  bool _foreground = false;
  bool _decoded = false;
  double? _wheelStart;
  bool _retriedWheelPlay = false;
  int? _wheelFrame;
  dom.HTMLElement? _checkedReturnSlot;
  bool _returnFrame = false;
  dom.HTMLElement? _surfaceSlot;
  PrivateSwipeFrames? _frames;

  dom.HTMLElement? get _wheelSlot {
    if (!_foreground ||
        !_owned ||
        !decoded ||
        !_hasPixels ||
        _surfaceSlot?.isSameNode(element.parentNode) != true ||
        !element.isConnected ||
        element.clientWidth == 0 ||
        element.clientHeight == 0) {
      return null;
    }
    return _surfaceSlot;
  }

  bool get homeWheelReady {
    final slot = _wheelSlot;
    if (slot == null) return false;
    if (element.tagName != 'VIDEO') return true;
    final video = element as dom.HTMLVideoElement;
    _wheelStart ??= video.currentTime;
    // WebKit can pause a moving preview when its platform view is reparented.
    // Retry once in the attached, laid-out slot and require new frame evidence.
    if (video.paused) {
      if (_retriedWheelPlay || video.ended) return false;
      _retriedWheelPlay = true;
      _frames = null;
      _returnFrame = false;
      setForeground(true);
      if (video.paused) return false;
    }
    // Only the already presented element borrowed under the same grant
    // can return without a fresh callback. Never sample a new preload.
    if (_borrowed && !identical(_checkedReturnSlot, slot)) {
      _checkedReturnSlot = slot;
      _returnFrame =
          globalContext.has('hauauPlayedHomeFrame') &&
          _playedHomeFrame(video).toDart;
    }
    if (_returnFrame) return true;
    if (!video.has('requestVideoFrameCallback')) {
      return !video.paused && (video.currentTime - _wheelStart!).abs() > .035;
    }
    if (!identical(_frames?.slot, slot)) {
      if (_wheelFrame case final frame?) video.cancelVideoFrameCallback(frame);
      final frames = _frames = PrivateSwipeFrames(slot, video.currentTime);
      late final JSFunction presented;
      presented = ((num _, JSObject metadata) {
        if (_frames != frames) return;
        _wheelFrame = null;
        final current = _wheelSlot;
        if (!identical(current, slot) || video.paused) {
          _frames = null;
          return;
        }
        frames.presented(
          current,
          metadata.getProperty<JSNumber>('mediaTime'.toJS).toDartDouble,
          loopDuration: video.loop ? video.duration : null,
        );
        if (!frames.readyIn(current)) {
          _wheelFrame = video.requestVideoFrameCallback(presented);
        }
      }).toJS;
      _wheelFrame = video.requestVideoFrameCallback(presented);
    }
    return !video.paused && _frames!.readyIn(slot);
  }

  void finishHomeWheel({required bool cancel}) {
    final start = _wheelStart;
    if (start == null) return;
    final video = element as dom.HTMLVideoElement;
    if (_wheelFrame case final frame?) video.cancelVideoFrameCallback(frame);
    _wheelFrame = null;
    _frames = null;
    _checkedReturnSlot = null;
    _returnFrame = false;
    _wheelStart = null;
    _retriedWheelPlay = false;
    if (cancel &&
        _owned &&
        decoded &&
        video.readyState >= 2 &&
        !video.seeking) {
      video.currentTime = start;
    }
  }

  int? get playbackMilliseconds {
    if (!_foreground || !decoded || element.tagName != 'VIDEO') return null;
    final video = element as dom.HTMLVideoElement;
    return video.readyState >= 2 && !video.seeking
        ? (video.currentTime * 1000).round()
        : null;
  }

  void setForeground(bool active) {
    _foreground = active;
    if (element.tagName != 'VIDEO' || _holders == 0 || !_owned) return;
    final video = element as dom.HTMLVideoElement;
    if (!active) {
      video.pause();
    } else if (decoded && (video.paused || video.ended)) {
      if (video.duration.isFinite &&
          video.duration - video.currentTime <= .05) {
        video.currentTime = 0;
      } else if (video.ended) {
        return;
      }
      // Reparenting a video during a swipe can abort the previous play call.
      // Its new platform-view slot also calls this after attaching the element.
      unawaited(video.play().toDart.then<void>((_) {}, onError: (Object _) {}));
    }
  }

  bool get decoded => _decoded && _holders > 0;
  void markHomeSelection(
    BuildContext context,
    String scope,
    String key,
    String generation,
  ) {
    if (!supportsPrivateGallerySurface) return;
    _selectHomePreview(
      {
        'scope': scope,
        'key': key,
        'generation': generation,
        'video': element.tagName == 'VIDEO',
        'labels': _galleryLabels(context),
      }.jsify()!,
      element,
    );
  }

  bool get _hasPixels =>
      _holders > 0 &&
      (element.tagName == 'VIDEO'
          ? (element as dom.HTMLVideoElement).readyState >= 2 &&
                !(element as dom.HTMLVideoElement).seeking &&
                (_decoded ||
                    ((element as dom.HTMLVideoElement).currentTime - _seek)
                            .abs() <
                        .15)
          : (element as dom.HTMLImageElement).complete &&
                (element as dom.HTMLImageElement).naturalWidth > 0);

  void _finish(bool available) {
    _decoded = available;
    if (available) element.style.opacity = '';
    if (!_firstFrame.isCompleted) _firstFrame.complete(available);
  }

  void _checkFrame() {
    if (!_hasPixels) return;
    _finish(true);
    if (_foreground) setForeground(true);
  }

  bool retainVisible({bool requireAttached = true}) {
    if (!_owned || _holders == 0 || (requireAttached && !element.isConnected)) {
      return false;
    }
    final ready = decoded && _hasPixels;
    if (ready) _holders++;
    return ready;
  }

  VoidCallback? _cancelSlot;

  /// Keep the list visible until its selected player presents actual pixels.
  Future<bool> prepareListFrame(bool Function() current) async {
    bool selected() => current() && _owned && decoded && _hasPixels;
    if (!selected()) return false;
    if (element.tagName == 'IMG') return true;
    final video = element as dom.HTMLVideoElement;
    if (video.videoWidth == 0 || video.videoHeight == 0) return false;
    try {
      return await waitForListVideoFrame(video, current: selected) &&
          selected();
    } catch (_) {
      return false;
    }
  }

  Widget surface() {
    return IgnorePointer(
      child: HtmlElementView.fromTagName(
        key: _surfaceKey,
        tagName: 'div',
        hitTestBehavior: PlatformViewHitTestBehavior.transparent,
        onElementCreated: (slot) {
          if (_holders == 0 || !_owned) return;
          final target = slot as dom.HTMLElement;
          _surfaceSlot = target;
          _cancelSlot?.call();
          _cancelSlot = onAvatarSlotReady(target, element, () {
            if (_holders == 0 || !_owned) return;
            if (element.isConnected && target.has('moveBefore')) {
              target.callMethod('moveBefore'.toJS, element, null);
            } else {
              target.append(element);
            }
            if (_foreground) setForeground(true);
          });
        },
      ),
    );
  }

  void dispose() {
    if (--_holders != 0) return;
    finishHomeWheel(cancel: false);
    _cancelSlot?.call();
    _finish(false);
    if (_transferred) return;
    if (_borrowed) {
      _releaseSwipe(element);
      return;
    }
    element.remove();
    element.removeAttribute('src');
    if (element.tagName == 'VIDEO') (element as dom.HTMLVideoElement).load();
    if (_objectUrl case final url?) dom.URL.revokeObjectURL(url);
  }
}

Widget privateGallerySurface(
  String scope,
  String key,
  String? version,
  String? url,
  bool video,
  ValueChanged<String> onStartAction,
  ValueChanged<bool> onFrame,
  PrivateSwipeMedium? preview,
  bool active,
  bool covered,
  int? proof,
  bool homeSlot,
  String? poster,
) => _GalleryFile(
  poster: poster,
  homeSlot: homeSlot,
  scope: scope,
  fileKey: key,
  version: version,
  url: url,
  video: video,
  onStartAction: onStartAction,
  onFrame: onFrame,
  preview: preview,
  active: active,
  covered: covered,
  proof: proof,
);

class _GalleryFile extends StatefulWidget {
  const _GalleryFile({
    required this.poster,
    required this.homeSlot,
    required this.scope,
    required this.fileKey,
    required this.version,
    required this.url,
    required this.video,
    required this.onStartAction,
    required this.onFrame,
    required this.preview,
    required this.active,
    required this.covered,
    required this.proof,
  });
  final String scope, fileKey;
  final String? version, url, poster;
  final bool homeSlot;
  final int? proof;
  final bool video;
  final ValueChanged<String> onStartAction;
  final ValueChanged<bool> onFrame;
  final PrivateSwipeMedium? preview;
  final bool active, covered;
  @override
  State<_GalleryFile> createState() => _GalleryFileState();
}

class _GalleryFileState extends State<_GalleryFile> {
  JSFunction? release;
  JSObject? slot;
  bool failed = false;

  @override
  void didUpdateWidget(_GalleryFile oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.version == null && widget.version != null && slot != null) {
      attach(slot!);
    } else if (oldWidget.active != widget.active ||
        oldWidget.poster != widget.poster) {
      release?.callAsFunction(null, widget.active.toJS, widget.poster?.toJS);
    }
  }

  void attach(Object element) {
    if (!mounted || release != null) return;
    slot = element as JSObject;
    final version = widget.version;
    final url = widget.url;
    if (version == null || url == null) return;
    final labels = _galleryLabels(context);
    release = _mount(
      slot!,
      widget.scope.toJS,
      widget.fileKey.toJS,
      version.toJS,
      url.toJS,
      widget.video.toJS,
      labels.jsify()!,
      ((String action) {
        if (mounted) widget.onStartAction(action);
      }).toJS,
      (() {
        if (mounted && !failed) {
          setState(() => failed = true);
          widget.onFrame(false);
        }
      }).toJS,
      (() {
        if (mounted) widget.onFrame(true);
      }).toJS,
      widget.preview?.element,
      widget.covered.toJS,
      widget.active.toJS,
      widget.proof?.toJS,
      switch (widget.preview) {
        final preview?
            when preview._objectUrl == null &&
                !preview._borrowed &&
                preview.decoded =>
          (() => mounted && preview._claim()).toJS,
        _ => null,
      },
      widget.homeSlot.toJS,
      widget.poster?.toJS,
    );
  }

  @override
  void dispose() {
    slot = null;
    release?.callAsFunction();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (failed) return const Icon(Icons.broken_image_outlined);
    return IgnorePointer(
      child: HtmlElementView.fromTagName(
        tagName: 'div',
        hitTestBehavior: PlatformViewHitTestBehavior.transparent,
        onElementCreated: attach,
      ),
    );
  }
}
