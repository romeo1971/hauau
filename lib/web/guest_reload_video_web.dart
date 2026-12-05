import 'avatar_start_slot_web.dart';
import 'dart:async';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:flutter/widgets.dart';
import 'package:web/web.dart' as web;

@JS('hauauGuestReloadPlayer')
external web.HTMLVideoElement? _find(
  JSString avatar,
  JSString url,
  JSString? scope,
);
@JS('hauauPrivateReloadPlayer')
external web.HTMLVideoElement? _findPrivate(JSString avatar, JSString url);

web.HTMLVideoElement? _player(String id, String url, String? scope) =>
    globalContext.has('hauauGuestReloadPlayer')
    ? _find(id.toJS, url.toJS, scope?.toJS)
    : null;

bool hasGuestReloadVideo(String id, String url, {String? scope}) =>
    _player(id, url, scope) != null;

Widget? reloadHeroVideo(
  String id,
  String url, {
  required bool privateChat,
  String? scope,
  required bool active,
  required bool paused,
  required bool modeReady,
  required Widget fallback,
  required ValueChanged<bool> onPlayableChanged,
}) {
  final video = privateChat
      ? (globalContext.has('hauauPrivateReloadPlayer')
            ? _findPrivate(id.toJS, url.toJS)
            : null)
      : _player(id, url, scope);
  return video == null
      ? null
      : _GuestReloadVideo(
          key: ObjectKey(video),
          video: video,
          active: active,
          paused: paused,
          modeReady: modeReady,
          fallback: fallback,
          onPlayableChanged: onPlayableChanged,
        );
}

class _GuestReloadVideo extends StatefulWidget {
  const _GuestReloadVideo({
    super.key,
    required this.video,
    required this.active,
    required this.paused,
    required this.modeReady,
    required this.fallback,
    required this.onPlayableChanged,
  });
  final web.HTMLVideoElement video;
  final bool active, paused, modeReady;
  final Widget fallback;
  final ValueChanged<bool> onPlayableChanged;

  @override
  State<_GuestReloadVideo> createState() => _GuestReloadVideoState();
}

class _GuestReloadVideoState extends State<_GuestReloadVideo>
    with WidgetsBindingObserver {
  web.HTMLElement? _slot;
  web.ResizeObserver? _layout;
  late final StreamSubscription<web.Event> _loaded, _error, _pause, _visibility;
  bool? _playable;
  bool _visible = false;
  bool _slotReady = false;
  bool get _feedReload => widget.video.dataset['feedReload'] == 'true';
  bool get _owns => _slot?.isSameNode(widget.video.parentNode) == true;
  bool get _play =>
      _visible && widget.active && !widget.paused && !web.document.hidden;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    final video = widget.video;
    _loaded = video.onLoadedData.listen((_) => _report(true));
    _error = video.onError.listen((_) => _report(false));
    _visibility = web.document.onVisibilityChange.listen((_) => _sync());
    _pause = video.onPause.listen((_) {
      // Reattaching a platform view can pause its element after play() resolves.
      if (_owns && _play) {
        web.window.requestAnimationFrame(((num _) => _sync()).toJS);
      }
    });
    if (video.error != null || video.readyState >= 2) {
      scheduleMicrotask(() => _report(video.error == null));
    }
  }

  void _report(bool playable) {
    if (!mounted || playable == _playable) return;
    setState(() => _playable = playable);
    widget.onPlayableChanged(playable);
  }

  void _sync() {
    if (!mounted || !_owns || !widget.modeReady) return;
    final video = widget.video;
    if (!_play) {
      if (!video.paused) video.pause();
    } else if (video.paused && video.error == null) {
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
  }

  void _attach(Object node) {
    final slot = _slot = node as web.HTMLElement;
    slot.style.pointerEvents = 'none';
    _layout = web.ResizeObserver(
      (() {
        if (!mounted || !slot.isConnected || slot.clientHeight == 0) return;
        _layout?.disconnect();
        _slotReady = true;
        _present();
      }).toJS,
    )..observe(slot);
  }

  void _present() {
    final slot = _slot;
    if (!mounted || !_slotReady || slot == null || _owns) return;
    final video = widget.video;
    final shell =
        video.closest('#home-start, #private-chat-start') as web.HTMLElement?;
    // Keep the live picture in its original layer until Flutter has painted
    // the selected media mode and its destination has a real layout.
    if (shell != null && (!widget.modeReady || _playable == null)) return;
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
    video.style.cssText =
        'display:block;width:100%;height:100%;object-fit:cover;pointer-events:none';
    if (shell?.id == 'private-chat-start') {
      shell!.style.backgroundColor = 'transparent';
      shell.dispatchEvent(web.Event('hauau-video-adopted'));
    } else if (_play &&
        _playable == true &&
        shell?.querySelector('img[data-video-frame]:not([hidden])') == null) {
      if (shell != null && shell.hasAttribute('data-public-avatar')) {
        handoffAvatarStart(shell);
      } else {
        shell?.style.visibility = 'hidden';
      }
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
    _sync();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) => _sync();

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _layout?.disconnect();
    _loaded.cancel();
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
            tagName: 'div',
            onElementCreated: _attach,
          ),
        ),
        Offstage(
          offstage:
              (_feedReload || _owns) &&
              _playable == true &&
              widget.modeReady &&
              widget.active,
          child: widget.fallback,
        ),
      ],
    );
  }
}
