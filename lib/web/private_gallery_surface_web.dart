import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart' show PlatformViewHitTestBehavior;
import 'package:provider/provider.dart';
import 'package:web/web.dart' as dom;
import '../services/localization_service.dart';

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
);
@JS('hauauPrivateGalleryStart.dismiss')
external void _dismiss(JSString id);
void dismissPrivateGalleryStart(String id) {
  if (supportsPrivateGallerySurface) _dismiss(id.toJS);
}

bool hasVisiblePrivateHomeStart(String id) =>
    dom.document
        .getElementById('private-gallery-start')
        ?.getAttribute('data-private-home-start') ==
    id;

bool get supportsPrivateGallerySurface =>
    globalContext.has('hauauPrivateGalleryStart');

/// A paused local frame owned by the lookahead's verified grant.
class PrivateSwipeMedium {
  PrivateSwipeMedium(
    String? cached,
    Uint8List? bytes,
    String mime,
    bool video, {
    int initialMilliseconds = 0,
  }) {
    final url =
        cached ??
        (_objectUrl = dom.URL.createObjectURL(
          dom.Blob([bytes!.toJS].toJS, dom.BlobPropertyBag(type: mime)),
        ));
    if (video) {
      final clip = dom.HTMLVideoElement()
        ..muted = true
        ..playsInline = true
        ..preload = 'auto';
      if (initialMilliseconds > 0) {
        clip.addEventListener(
          'loadedmetadata',
          (() {
            final seconds = initialMilliseconds / 1000;
            if (_holders > 0 && seconds < clip.duration)
              clip.currentTime = seconds;
          }).toJS,
          dom.AddEventListenerOptions(once: true),
        );
      }
      clip.src = url;
      element = clip;
    } else {
      element = dom.HTMLImageElement()..src = url;
    }
    element.style.cssText =
        'display:block;width:100%;height:100%;object-fit:cover;pointer-events:none';
  }
  late final dom.HTMLElement element;
  String? _objectUrl;
  final _surfaceKey = GlobalKey();
  int _holders = 1;
  bool retainVisible() {
    if (_holders == 0 || !element.isConnected) return false;
    final ready = element.tagName == 'VIDEO'
        ? (element as dom.HTMLVideoElement).readyState >= 2
        : (element as dom.HTMLImageElement).naturalWidth > 0;
    if (ready) _holders++;
    return ready;
  }

  Widget surface() => IgnorePointer(
    child: HtmlElementView.fromTagName(
      key: _surfaceKey,
      tagName: 'div',
      hitTestBehavior: PlatformViewHitTestBehavior.transparent,
      onElementCreated: (slot) {
        if (_holders > 0) (slot as dom.HTMLElement).append(element);
      },
    ),
  );
  void dispose() {
    if (--_holders != 0) return;
    element.remove();
    element.removeAttribute('src');
    if (element.tagName == 'VIDEO') (element as dom.HTMLVideoElement).load();
    if (_objectUrl case final url?) dom.URL.revokeObjectURL(url);
  }
}

Widget privateGallerySurface(
  String scope,
  String key,
  String version,
  String url,
  bool video,
  ValueChanged<String> onStartAction,
  VoidCallback? onFrame,
) => _GalleryFile(
  scope: scope,
  fileKey: key,
  version: version,
  url: url,
  video: video,
  onStartAction: onStartAction,
  onFrame: onFrame,
);

class _GalleryFile extends StatefulWidget {
  const _GalleryFile({
    required this.scope,
    required this.fileKey,
    required this.version,
    required this.url,
    required this.video,
    required this.onStartAction,
    required this.onFrame,
  });
  final String scope, fileKey, version, url;
  final bool video;
  final ValueChanged<String> onStartAction;
  final VoidCallback? onFrame;
  @override
  State<_GalleryFile> createState() => _GalleryFileState();
}

class _GalleryFileState extends State<_GalleryFile> {
  JSFunction? release;
  bool failed = false;

  void attach(Object element) {
    if (!mounted) return;
    final locale = context.read<LocalizationService>();
    final labels = {
      'favorite': locale.t('navigation.favorites'),
      'likeListing': locale.t('feed.heart'),
      'commentsTitle': locale.t('feed.comments'),
      'shareListing': locale.t('campaignShop.share'),
      'rtl': Directionality.of(context) == TextDirection.rtl,
    };
    release = _mount(
      element as JSObject,
      widget.scope.toJS,
      widget.fileKey.toJS,
      widget.version.toJS,
      widget.url.toJS,
      widget.video.toJS,
      labels.jsify()!,
      ((String action) {
        if (mounted) widget.onStartAction(action);
      }).toJS,
      (() {
        if (mounted && !failed) {
          setState(() => failed = true);
          widget.onFrame?.call();
        }
      }).toJS,
      widget.onFrame == null
          ? null
          : (() {
              if (mounted) widget.onFrame?.call();
            }).toJS,
    );
  }

  @override
  void dispose() {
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
