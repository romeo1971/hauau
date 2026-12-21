import '../widgets/hero_sound_button.dart';
import 'avatar_start_slot_web.dart';
import 'list_video_frame_web.dart';
import 'dart:async';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:flutter/widgets.dart';
import 'package:flutter/rendering.dart' show PlatformViewHitTestBehavior;
import 'package:web/web.dart' as web;

@JS('hauauFavoriteSwipePreview')
external JSFunction? _attachSwipePreview(
  JSString id,
  web.HTMLElement slot,
  JSString login,
  JSBoolean? photos,
  JSString? handoffPhoto,
);

@JS('hauauReadyFavoritePhoto')
external web.HTMLImageElement? _readyFavoritePhoto(
  JSString id,
  JSString login,
  JSString url,
);

Widget? favoritePhotoHandoff(String id, String login, String url) {
  if (!globalContext.has('hauauReadyFavoritePhoto') ||
      _readyFavoritePhoto(id.toJS, login.toJS, url.toJS) == null) {
    return null;
  }
  return _FavoriteSwipePreview(
    key: ValueKey((id, login, url)),
    id: id,
    login: login,
    photos: true,
    handoffPhoto: url,
  );
}

Widget? favoriteSwipePreview(String id, String login, bool? photos) =>
    globalContext.has('hauauFavoriteSwipePreview')
    ? _FavoriteSwipePreview(
        key: ValueKey((id, login, photos)),
        id: id,
        login: login,
        photos: photos,
      )
    : null;

class _FavoriteSwipePreview extends StatefulWidget {
  const _FavoriteSwipePreview({
    super.key,
    required this.id,
    required this.login,
    required this.photos,
    this.handoffPhoto,
  });
  final String id, login;
  final bool? photos;
  final String? handoffPhoto;
  @override
  State<_FavoriteSwipePreview> createState() => _FavoriteSwipePreviewState();
}

class _FavoriteSwipePreviewState extends State<_FavoriteSwipePreview> {
  static final _previews = Expando<_FavoriteSwipePreviewState>();
  late final GlobalKey _viewKey;
  web.HTMLElement? _element;
  JSFunction? stop;
  bool _adopted = false;

  @override
  void initState() {
    super.initState();
    final url = widget.handoffPhoto;
    final slot = url == null
        ? null
        : _readyFavoritePhoto(
            widget.id.toJS,
            widget.login.toJS,
            url.toJS,
          )?.parentElement;
    final previous = _takeSlot(slot);
    _viewKey = previous ?? GlobalKey();
    if (previous != null && slot != null) _attach(slot as web.HTMLElement);
  }

  static GlobalKey? takeVideoSlot(web.HTMLVideoElement video) =>
      _takeSlot(video.parentElement);

  static GlobalKey? _takeSlot(web.Element? slot) {
    if (slot == null) return null;
    final preview = _previews[slot];
    if (preview == null || !preview.mounted || preview._adopted) return null;
    preview._adopted = true;
    preview.stop?.callAsFunction(null, true.toJS);
    preview.stop = null;
    return preview._viewKey;
  }

  void _attach(web.HTMLElement slot) {
    _element = slot;
    _previews[slot] = this;
    stop = _attachSwipePreview(
      widget.id.toJS,
      slot,
      widget.login.toJS,
      widget.photos?.toJS,
      widget.handoffPhoto?.toJS,
    );
  }

  @override
  Widget build(BuildContext context) => _adopted
      ? const SizedBox.expand()
      : HtmlElementView.fromTagName(
          key: _viewKey,
          tagName: 'div',
          hitTestBehavior: PlatformViewHitTestBehavior.transparent,
          onElementCreated: (node) {
            if (mounted) _attach(node as web.HTMLElement);
          },
        );

  @override
  void dispose() {
    final slot = _element;
    if (slot != null && identical(_previews[slot], this)) {
      _previews[slot] = null;
    }
    stop?.callAsFunction();
    super.dispose();
  }
}

@JS('hauauWaitForUpcomingVideo')
external JSPromise<web.HTMLVideoElement?> _waitForListVideo(
  JSString id,
  JSString url,
  JSString? scope,
);

@JS('hauauAcceptedOwnerListVideo')
external JSBoolean _ownerClipAllowed(
  JSString viewer,
  JSString id,
  JSString url,
  JSString scope,
  JSString? preparedScope,
);

@JS('hauauAvatarViewer')
external JSString? _viewer();
String? _viewerKey() =>
    globalContext.has('hauauAvatarViewer') ? _viewer()?.toDart : null;

class _OwnerListClip {
  _OwnerListClip(
    this.viewer,
    this.id,
    this.url,
    this.video,
    this.release,
    this.scope,
  ) {
    // An abandoned tap should not pin a decoded clip in the tab.
    _expiry = Timer(const Duration(seconds: 8), finish);
  }
  final String viewer, id, url;
  final web.HTMLVideoElement video;
  bool released = false;
  final VoidCallback? release;
  final String? scope;
  late final Timer _expiry;

  void finish() {
    if (released) return;
    released = true;
    if (identical(_ownerListClip, this)) _ownerListClip = null;
    _expiry.cancel();
    release?.call();
  }
}

_OwnerListClip? _ownerListClip;
int _ownerCapture = 0;

Future<VoidCallback?> waitForUpcomingVideo(
  String id,
  String url,
  VoidCallback? release, {
  String? scope,
}) async {
  final viewer = _viewerKey();
  final request = ++_ownerCapture;
  var kept = false;
  try {
    if (viewer == null || !globalContext.has('hauauWaitForUpcomingVideo')) {
      return null;
    }
    final video = await _waitForListVideo(
      id.toJS,
      url.toJS,
      scope?.toJS,
    ).toDart;
    if (video == null ||
        request != _ownerCapture ||
        viewer != _viewerKey() ||
        video.videoWidth == 0) {
      return null;
    }
    if (!await waitForListVideoFrame(
          video,
          current: () => request == _ownerCapture && viewer == _viewerKey(),
        ) ||
        request != _ownerCapture ||
        viewer != _viewerKey()) {
      return null;
    }
    _ownerListClip?.finish();
    final selected = _ownerListClip = _OwnerListClip(
      viewer,
      id,
      url,
      video,
      release,
      scope,
    );
    kept = true;
    return selected.finish;
  } catch (_) {
    // If the decoder cannot present, retain the ordinary feed renderer.
    return null;
  } finally {
    if (!kept) release?.call();
  }
}

@JS('hauauGuestReloadPlayer')
external web.HTMLVideoElement? _find(
  JSString avatar,
  JSString url,
  JSString? scope,
  JSBoolean mountNeighbor,
);

@JS('hauauCanResumePlayer')
external JSBoolean _canResumePlayer(web.HTMLVideoElement video);

@JS('hauauPrivateReloadPlayer')
external web.HTMLVideoElement? _findPrivate(JSString avatar, JSString url);

@JS('hauauOwnerPhoto.player')
external web.HTMLVideoElement? _findOwner(JSString avatar, JSString url);
@JS('hauauOwnerPhoto.videoAdopted')
external void _ownerAdopted();

web.HTMLVideoElement? _player(
  String id,
  String url,
  String? scope, {
  bool mountNeighbor = false,
}) => globalContext.has('hauauGuestReloadPlayer')
    ? _find(id.toJS, url.toJS, scope?.toJS, mountNeighbor.toJS)
    : null;

bool hasGuestReloadVideo(String id, String url, {String? scope}) =>
    _player(id, url, scope) != null;

_OwnerListClip? _verifiedOwnerOpening(String id, String? scope) {
  final opening = _ownerListClip;
  if (opening == null ||
      opening.id != id ||
      (scope != '/home' && scope != id) ||
      opening.viewer != _viewerKey() ||
      !globalContext.has('hauauAcceptedOwnerListVideo')) {
    return null;
  }
  return _ownerClipAllowed(
        opening.viewer.toJS,
        id.toJS,
        opening.url.toJS,
        scope!.toJS,
        opening.scope?.toJS,
      ).toDart
      ? opening
      : null;
}

String? ownerListVideoSource(String id, {String? scope}) =>
    _verifiedOwnerOpening(id, scope)?.url;

Widget? reloadHeroVideo(
  String id,
  String url, {
  required bool privateChat,
  bool privateOwner = false,
  String? scope,
  required bool active,
  required bool paused,
  required bool modeReady,
  bool prepareNeighbor = false,
  Object? playbackRow,
  required Widget fallback,
  required ValueChanged<bool> onPlayableChanged,
}) {
  final selected = privateChat || privateOwner
      ? null
      : _verifiedOwnerOpening(id, scope);
  final opening = selected?.url == url ? selected : null;
  final video = privateChat
      ? (globalContext.has('hauauPrivateReloadPlayer')
            ? _findPrivate(id.toJS, url.toJS)
            : null)
      : privateOwner
      ? (globalContext.has('hauauOwnerPhoto')
            ? _findOwner(id.toJS, url.toJS)
            : null)
      : _player(
              id,
              url,
              scope,
              mountNeighbor: prepareNeighbor && opening == null,
            ) ??
            opening?.video;
  return video == null
      ? null
      : _GuestReloadVideo(
          key: ObjectKey(video),
          video: video,
          publicFeed: !privateChat && !privateOwner,
          homeWheel:
              scope == '/home' &&
              !privateChat &&
              !privateOwner &&
              globalContext.has('hauauHomeWheelReady'),
          ownerOpening: opening,
          active: active,
          paused: paused,
          modeReady: modeReady,
          prepareNeighbor: prepareNeighbor,
          playbackRow: playbackRow,
          fallback: fallback,
          onPlayableChanged: onPlayableChanged,
        );
}

class _GuestReloadVideo extends StatefulWidget {
  const _GuestReloadVideo({
    super.key,
    required this.video,
    required this.publicFeed,
    required this.homeWheel,
    this.ownerOpening,
    required this.active,
    required this.paused,
    required this.modeReady,
    required this.prepareNeighbor,
    required this.playbackRow,
    required this.fallback,
    required this.onPlayableChanged,
  });
  final web.HTMLVideoElement video;
  final bool publicFeed;
  final bool homeWheel;
  final _OwnerListClip? ownerOpening;
  final bool active, paused, modeReady, prepareNeighbor;
  final Object? playbackRow;
  final Widget fallback;
  final ValueChanged<bool> onPlayableChanged;

  @override
  State<_GuestReloadVideo> createState() => _GuestReloadVideoState();
}

class _GuestReloadVideoState extends State<_GuestReloadVideo>
    with WidgetsBindingObserver {
  web.HTMLElement? _slot;
  GlobalKey? _adoptedSwipeKey;
  web.ResizeObserver? _layout;
  late final StreamSubscription<web.Event> _loaded,
      _playing,
      _error,
      _pause,
      _visibility;
  bool? _playable;
  bool _visible = false;
  bool _slotReady = false;
  bool _presentedReload = false;
  int? _loginFrame;
  // Home can replace its initial platform view as the account finishes
  // loading. A frame presented in the old slot cannot confirm the new one.
  bool get _loginVideo => widget.video.hasAttribute('data-home-login-video');
  bool get _waitingForLoginFrame => _playable != true && _loginVideo;
  bool get _canPresentLoginFrame =>
      mounted && _owns && _play && widget.modeReady && widget.video.isConnected;
  int? _neighborFrame;
  Timer? _neighborDeadline;
  bool _neighborAttempted = false;
  bool get _feedReload =>
      widget.video.getAttribute('data-feed-reload') == 'true';
  bool get _owns => _slot?.isSameNode(widget.video.parentNode) == true;
  bool get _play =>
      _visible && widget.active && !widget.paused && !web.document.hidden;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    final video = widget.video;
    if (widget.publicFeed && widget.active) {
      _adoptedSwipeKey = _FavoriteSwipePreviewState.takeVideoSlot(video);
      if (_adoptedSwipeKey != null) {
        // Keep the laid-out platform view when the swiped favorite becomes
        // the current route. Its video is already visible and playing.
        _slot = video.parentElement as web.HTMLElement;
        _slotReady = true;
        _presentedReload = _feedReload;
      }
    }
    void ready(web.Event event) {
      if (_waitingForLoginFrame &&
          (event.type != 'playing' ||
              video.has('requestVideoFrameCallback') ||
              !_canPresentLoginFrame)) {
        return;
      }
      _report(true);
    }

    _loaded = video.onLoadedData.listen(ready);
    _playing = video.onPlaying.listen(ready);
    _error = video.onError.listen((_) => _report(false));
    _visibility = web.document.onVisibilityChange.listen((_) => _resumeSlot());
    _pause = video.onPause.listen((_) {
      // Reattaching a platform view can pause its element after play() resolves.
      if (_play && (_owns || !video.isConnected)) {
        web.window.requestAnimationFrame(((num _) => _resumeSlot()).toJS);
      }
    });
    if (_slotReady && video.error == null && video.readyState >= 2) {
      // The adopted favorite already paints this exact decoder. A first
      // fallback frame would cover its picture before the callback runs.
      _playable = true;
      _notifyPlaybackRow();
    } else {
      _readDecoderState();
    }
  }

  void _notifyPlaybackRow() {
    final row = widget.playbackRow;
    final status = _playable;
    if (status == null) return;
    scheduleMicrotask(() {
      if (mounted &&
          identical(widget.playbackRow, row) &&
          _playable == status &&
          (!status || widget.video.error == null)) {
        widget.onPlayableChanged(status);
      }
    });
  }

  void _readDecoderState() {
    final video = widget.video;
    final playable = video.error == null;
    if ((playable && (video.readyState < 2 || _waitingForLoginFrame)) ||
        playable == _playable) {
      return;
    }
    // The list can receive loadeddata before the element moves. On attachment
    // or a mode change the decoder may already have recovered its current frame.
    scheduleMicrotask(() => _report(video.error == null));
  }

  void _report(bool playable) {
    if (!mounted || playable == _playable) return;
    setState(() => _playable = playable);
    if (playable) _sync();
    widget.onPlayableChanged(playable);
  }

  void _waitForLoginFrame() {
    final video = widget.video;
    if (_loginFrame != null || !video.isConnected) return;
    // loadeddata may have fired in the sign-in form, before this player had
    // a render surface. Only a frame in the current slot can retire the poster.
    _loginFrame = video.requestVideoFrameCallback(
      ((num _, JSObject _) {
        _loginFrame = null;
        if (!_canPresentLoginFrame || video.error != null) return;
        if (video.seeking || video.readyState < 2 || video.videoWidth == 0) {
          _waitForLoginFrame();
          return;
        }
        _report(true);
      }).toJS,
    );
  }

  void _resumeSlot() {
    if (!mounted) return;
    if (_owns) {
      _sync();
    } else if (_presentedReload) {
      _present();
    }
  }

  // A Mac Safari wheel gesture can start this exact decoder before
  // PageView settles. Only that short-lived preview owns playback here.
  bool get _wheelPreview =>
      widget.publicFeed &&
      widget.active &&
      widget.modeReady &&
      _visible &&
      !web.document.hidden &&
      widget.video.hasAttribute('data-guest-wheel-preview');

  void _sync() {
    _slot?.style.visibility = widget.active && widget.modeReady ? '' : 'hidden';
    if (widget.homeWheel && _slot != null) {
      _slot!.toggleAttribute(
        'data-home-wheel-slot',
        widget.active && widget.modeReady && _visible,
      );
    }
    if (!mounted || !_owns) return;
    _readDecoderState();
    final video = widget.video;
    if (!widget.modeReady ||
        !widget.active ||
        !_visible ||
        web.document.hidden) {
      _stopPreparingNeighbor();
    }
    if (!widget.modeReady) return;
    if (_play && (_loginVideo || _presentedReload)) {
      // On a reverse swipe the retained feed slot can still have zero size.
      // Start its decoder once the same slot is drawable again.
      if (video.paused &&
          (!video.isConnected ||
              video.clientWidth == 0 ||
              video.clientHeight == 0)) {
        _waitForLayout(_slot!);
        return;
      }
      if (_waitingForLoginFrame && video.has('requestVideoFrameCallback')) {
        _waitForLoginFrame();
      }
    }
    if (_wheelPreview && !_play) return;
    if (!_neighborAttempted &&
        widget.prepareNeighbor &&
        widget.publicFeed &&
        video.preload != 'metadata' &&
        video.preload != 'none' &&
        _visible &&
        widget.active &&
        widget.paused &&
        !web.document.hidden &&
        video.paused &&
        video.readyState >= 2 &&
        video.currentTime < .01 &&
        video.has('requestVideoFrameCallback')) {
      _prepareNeighbor(video);
    }
    if (!_play && _neighborFrame == null) {
      if (!video.paused) video.pause();
    } else if (_play && video.paused && video.error == null) {
      video.play().toDart.catchError((Object error) {
        if (mounted &&
            _owns &&
            _play &&
            video.paused &&
            !error.toString().contains('AbortError')) {
          _report(false);
        }
        return null;
      });
    }
    if (_play && _slotReady) widget.ownerOpening?.finish();
  }

  void _prepareNeighbor(web.HTMLVideoElement video) {
    _neighborAttempted = true;
    // At playback time zero even HAVE_ENOUGH_DATA may still draw poster
    // pixels. Prime this mounted neighbor and keep its first advancing frame.
    final start = video.currentTime;
    late final JSFunction presented;
    presented = ((num _, JSObject metadata) {
      if (!mounted || !_owns || _neighborFrame == null) return;
      final time = metadata
          .getProperty<JSNumber>('mediaTime'.toJS)
          .toDartDouble;
      if (time <= start) {
        _neighborFrame = video.requestVideoFrameCallback(presented);
        return;
      }
      _stopPreparingNeighbor();
      _sync();
    }).toJS;
    _neighborFrame = video.requestVideoFrameCallback(presented);
    _neighborDeadline = Timer(
      const Duration(seconds: 1),
      _stopPreparingNeighbor,
    );
    unawaited(
      video.play().toDart.then<void>(
        (_) {},
        onError: (Object _) => _stopPreparingNeighbor(),
      ),
    );
  }

  void _stopPreparingNeighbor() {
    final frame = _neighborFrame;
    if (frame == null) return;
    _neighborFrame = null;
    _neighborDeadline?.cancel();
    widget.video.cancelVideoFrameCallback(frame);
    if (_owns && !_play && !_wheelPreview) widget.video.pause();
  }

  void _attach(Object node) {
    final slot = _slot = node as web.HTMLElement;
    slot.style.pointerEvents = 'none';
    slot.style.position = 'relative';
    _sync();
    // A buffered swipe player can be installed before the platform view's
    // resize notification. A reload cover still owns its video until layout.
    final video = widget.video;
    if (!video.isConnected && !_loginVideo) {
      _slotReady = true;
      _present();
      return;
    }
    _waitForLayout(slot);
  }

  void _waitForLayout(web.HTMLElement slot) {
    if (_layout != null) return;
    _layout = web.ResizeObserver(
      (() {
        if (!mounted ||
            !slot.isConnected ||
            slot.clientHeight == 0 ||
            ((_loginVideo || (widget.publicFeed && _feedReload)) &&
                slot.clientWidth == 0)) {
          return;
        }
        _layout?.disconnect();
        _layout = null;
        void present() {
          if (!mounted || _slot != slot) return;
          _slotReady = true;
          if (_owns) {
            _sync();
          } else {
            _present();
          }
        }

        // A Safari Home video handoff can resize the previous slot.
        if (widget.homeWheel) {
          web.window.requestAnimationFrame(
            ((num _) {
              if (!mounted || _slot != slot) return;
              if (!slot.isConnected || slot.clientHeight == 0) {
                _waitForLayout(slot);
                return;
              }
              present();
            }).toJS,
          );
        } else {
          present();
        }
      }).toJS,
    )..observe(slot);
  }

  void _present() {
    final slot = _slot;
    if (!mounted || !_slotReady || slot == null || _owns) return;
    final video = widget.video;
    // A rebuild can follow a denied resume. Recheck at the point of
    // insertion, including after layout, without grabbing a successor's video.
    if (_presentedReload) {
      if (!_play ||
          !widget.publicFeed ||
          !widget.modeReady ||
          !_feedReload ||
          video.isConnected ||
          slot.firstElementChild != null ||
          !globalContext.has('hauauCanResumePlayer') ||
          !_canResumePlayer(video).toDart) {
        return;
      }
      if (!slot.isConnected ||
          slot.clientWidth == 0 ||
          slot.clientHeight == 0) {
        _waitForLayout(slot);
        return;
      }
    }
    final shell =
        video.closest('#home-start, #private-chat-start') as web.HTMLElement?;
    // Keep the live picture in its original layer until Flutter has painted
    // the selected media mode and its destination has a real layout.
    if (shell != null && (!widget.modeReady || _playable == null)) return;
    if (shell != null &&
        widget.publicFeed &&
        _feedReload &&
        (!slot.isConnected ||
            slot.clientWidth == 0 ||
            slot.clientHeight == 0)) {
      _slotReady = false;
      _waitForLayout(slot);
      return;
    }
    // A click on the visible reload cover precedes the matching Flutter
    // build. Leave its paused picture in place while the selected photo loads.
    final pendingMode = shell?.getAttribute('data-media-choice');
    if (pendingMode == 'photos' ||
        (shell != null && video.hasAttribute('data-awaiting-photo')) ||
        (pendingMode == 'video' && !widget.active)) {
      return;
    }
    if ((_feedReload || shell?.id == 'private-chat-start') &&
        slot.has('moveBefore') &&
        video.isConnected) {
      slot.callMethodVarArgs<JSAny?>('moveBefore'.toJS, [video, null]);
    } else {
      // Re-register the public player's video layer in Flutter's slotted view.
      // Keep the loaded element, its buffered media and its playback position.
      slot.appendChild(video);
      web.window.requestAnimationFrame(((num _) => _sync()).toJS);
    }
    _presentedReload = widget.publicFeed && _feedReload;
    video.style.cssText =
        'display:block;width:100%;height:100%;object-fit:cover;pointer-events:none';
    if (shell?.id == 'private-chat-start') {
      shell!.style.backgroundColor = 'transparent';
      shell.dispatchEvent(web.Event('hauau-video-adopted'));
    } else if (shell?.hasAttribute('data-owner-avatar') == true) {
      _ownerAdopted();
    } else if (shell != null &&
        _play &&
        _playable == true &&
        !video.hasAttribute('data-guest-seeking') &&
        shell.querySelector('img[data-video-frame]:not([hidden])') == null) {
      // Guest Explore hides its cover inline, but its controls still need
      // the same handoff as a public avatar opened directly.
      if (!shell.hasAttribute('data-public-avatar')) {
        shell.style.visibility = 'hidden';
      }
      handoffAvatarStart(shell);
    }
    _sync();
    setState(() {});
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _visible =
        TickerMode.valuesOf(context).enabled &&
        ModalRoute.isCurrentOf(context) != false;
    _sync();
  }

  @override
  void didUpdateWidget(_GuestReloadVideo oldWidget) {
    super.didUpdateWidget(oldWidget);
    // The directory can replace a startup row while this decoder stays
    // mounted. Playback readiness is recorded per row in ExploreScreen.
    if (!identical(oldWidget.playbackRow, widget.playbackRow)) {
      _notifyPlaybackRow();
    }
    _sync();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _resumeSlot();
    } else {
      _sync();
    }
  }

  @override
  void dispose() {
    if (_loginFrame case final frame?) {
      widget.video.cancelVideoFrameCallback(frame);
    }
    _stopPreparingNeighbor();
    WidgetsBinding.instance.removeObserver(this);
    _layout?.disconnect();
    _loaded.cancel();
    _playing.cancel();
    _error.cancel();
    _pause.cancel();
    _visibility.cancel();
    if (_owns) widget.video.pause();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (_slotReady && !_owns) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _present());
    }
    return Stack(
      fit: StackFit.expand,
      children: [
        IgnorePointer(
          child: HtmlElementView.fromTagName(
            key: _adoptedSwipeKey,
            tagName: 'div',
            hitTestBehavior: PlatformViewHitTestBehavior.transparent,
            onElementCreated: _attach,
          ),
        ),
        // A guest video reload owns the actual playing element from startup.
        // Never paint a gallery or profile picture over its first frame.
        if (!(widget.active &&
            _playable != false &&
            widget.video.hasAttribute('data-guest-video-resume')))
          Offstage(
            offstage:
                (_owns ||
                    (_feedReload &&
                        (!widget.publicFeed ||
                            widget.video.closest('#home-start') != null))) &&
                _playable == true &&
                widget.modeReady &&
                widget.active,
            child: widget.fallback,
          ),
        if (_playable == true &&
            widget.modeReady &&
            widget.active &&
            !widget.paused)
          HeroSoundButton.browser(element: widget.video),
      ],
    );
  }
}
