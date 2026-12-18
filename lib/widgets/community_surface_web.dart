import 'dart:async';
import 'dart:convert';
import '../web/avatar_start_slot_web.dart';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'package:web/web.dart' as web;
import 'package:flutter/rendering.dart' show PlatformViewHitTestBehavior;
import 'package:flutter/widgets.dart';

@JS('hauauPresentAvatarRail')
external JSString _railState(JSString id, JSString login, JSString value);

@JS('hauauPrivateGalleryConnection.presentRail')
external JSString _privateRailState(
  JSString id,
  JSString login,
  JSString value,
);

bool get supportsHomeCaption =>
    web.window.has('hauauFirstPanel') &&
    web.window.has('hauauMountHomeCaption');

@JS('hauauMountHomeCaption')
external _InlineControl _mountHomeCaption(
  web.HTMLElement host,
  JSString state,
  JSFunction open,
);

@JS('hauauMountFeedRail')
external _InlineControl _mountFeedRail(
  web.HTMLElement host,
  JSString state,
  JSFunction act,
);

extension type _InlineControl(JSObject _) implements JSObject {
  external void update(JSString state);
  external void dispose();
}

class CommunitySurface extends StatefulWidget {
  const CommunitySurface({
    super.key,
    required this.htmlSource,
    required this.state,
    required this.onMessage,
    this.captionAvatar,
    this.homeCaption = false,
    this.railAvatar,
    this.railLogin,
  });
  final String htmlSource, state;
  final bool homeCaption;
  final String? captionAvatar, railAvatar, railLogin;
  final Future<String> Function(String) onMessage;
  @override
  State<CommunitySurface> createState() => _SurfaceState();
}

class _SurfaceState extends State<CommunitySurface> {
  web.HTMLIFrameElement? _frame;
  bool _interactive = true;
  web.HTMLElement? _captionHost;
  _InlineControl? _caption;
  String? _pendingRailAction;
  web.HTMLElement? _captionSlot;
  web.HTMLElement? _firstCaptionFrame;
  VoidCallback? _cancelCaptionLayout;
  late final web.HTMLElement? _startupControl = _findStart();
  String? _pending;

  late final _privateConnected = ((web.Event _) {
    if (mounted &&
        widget.railAvatar != null &&
        jsonDecode(widget.state)['privateVisitor'] == true) {
      _caption?.update(_presentedState(widget.state).toJS);
      _send(widget.state);
      _flushStartupAction();
    }
  }).toJS;

  @override
  void initState() {
    super.initState();
    web.window.addEventListener(
      'hauau-private-gallery-connected',
      _privateConnected,
    );
  }

  web.HTMLElement? _findStart() {
    final id = widget.captionAvatar ?? widget.railAvatar;
    if (id == null) return null;
    final attr = widget.captionAvatar != null
        ? 'data-avatar-caption'
        : 'data-avatar-rail';
    final nodes = web.document.querySelectorAll('#home-start [$attr]');
    for (var i = 0; i < nodes.length; i++) {
      final host = nodes.item(i) as web.HTMLElement;
      if (host.getAttribute(attr) == id &&
          host.getAttribute('data-control-login') == (widget.railLogin ?? '')) {
        return host;
      }
    }
    return null;
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _interactive =
        ModalRoute.isCurrentOf(context) != false &&
        TickerMode.valuesOf(context).enabled;
    _syncInput();
  }

  void _syncInput() {
    final host = _caption != null ? _captionHost : _frame;
    if (host == null) return;
    host.inert = !_interactive;
    host.style.pointerEvents = _interactive ? 'auto' : 'none';
  }

  late final _messages = ((web.MessageEvent event) {
    final frame = _frame;
    final value = event.data;
    if (frame == null ||
        event.origin != 'null' ||
        !event.source.strictEquals(frame.contentWindow).toDart ||
        value == null ||
        !value.isA<JSString>()) {
      return;
    }
    _handle((value as JSString).toDart);
  }).toJS;
  Future<void> _handle(String value) async {
    final result = await widget.onMessage(value);
    // Saving a local draft does not require sending the whole thread back.
    if (mounted && result.isNotEmpty) {
      _send(widget.state);
      _send(result);
    }
  }

  String _presentedState(String value) {
    final id = widget.railAvatar;
    if (id == null || value != widget.state) {
      return value;
    }
    // Keep counters confirmed for this grant out of the public discovery cache.
    if (jsonDecode(value)['privateVisitor'] == true) {
      if (!web.window.has('hauauPrivateGalleryConnection')) return value;
      return _privateRailState(
        id.toJS,
        (widget.railLogin ?? '').toJS,
        value.toJS,
      ).toDart;
    }
    if (!web.window.has('hauauPresentAvatarRail')) return value;
    return _railState(
      id.toJS,
      (widget.railLogin ?? '').toJS,
      value.toJS,
    ).toDart;
  }

  void _send(String value) {
    final frame = _frame;
    if (frame == null) return;
    final presented = _presentedState(value);
    frame.contentWindow?.postMessage(presented.toJS, '*'.toJS);
  }

  void _flushStartupAction() {
    final pending = _pending;
    if (pending == null) return;
    final current = jsonDecode(widget.state) as Map;
    final intent = jsonDecode(pending) as Map;
    // An early guest tap needs the translations when the sign-in form opens.
    if (intent['action'] == 'login' &&
        intent['reason'] != 'heart' &&
        current['loginPromptReady'] == false) {
      return;
    }
    if (intent['action'] == 'heart' && intent['liked'] == null) {
      final shown = jsonDecode(_presentedState(widget.state)) as Map;
      if ((shown['heartKnown'] ?? shown['heartConfirmed']) != true ||
          shown['pendingHeart'] != null) {
        return;
      }
      intent['liked'] = shown['liked'] != true;
    }
    final readable =
        intent['action'] == 'open' && current['commentsReady'] == true;
    if (intent['action'] != 'heart' && !readable && current['ready'] != true ||
        intent['action'] == 'favorite' && current['favoriteEnabled'] != true) {
      return;
    }
    _pending = null;
    final id = widget.railAvatar, login = widget.railLogin;
    scheduleMicrotask(() {
      if (mounted &&
          _interactive &&
          widget.railAvatar == id &&
          widget.railLogin == login) {
        _handle(jsonEncode(intent));
      }
    });
  }

  @override
  void didUpdateWidget(CommunitySurface old) {
    super.didUpdateWidget(old);
    if (old.state != widget.state) {
      _caption?.update(_presentedState(widget.state).toJS);
      _send(widget.state);
      _flushStartupAction();
      final action = _pendingRailAction;
      if (action != null) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted && _pendingRailAction == action) _railAction(action);
        });
      }
    }
  }

  @override
  void dispose() {
    web.window.removeEventListener(
      'hauau-private-gallery-connected',
      _privateConnected,
    );
    _cancelCaptionLayout?.call();
    _caption?.dispose();
    _firstCaptionFrame?.remove();
    web.window.removeEventListener('message', _messages);
    _frame = null;
    super.dispose();
  }

  void _bind(web.HTMLIFrameElement frame) {
    _frame = frame;
    frame.style.cssText =
        'display:block;width:100%;height:100%;border:0;background:transparent';
    _syncInput();
    frame.title = 'hauau';
    web.window.addEventListener('message', _messages);
  }

  void _railAction(String action) {
    if (!mounted || !_interactive) return;
    final state = jsonDecode(widget.state) as Map;
    final signed = state['signedIn'] == true;
    if (action == 'like' && signed && state['privateVisitor'] == true) {
      if (_pending != null || state['pendingHeart'] != null) return;
      _pending = '{"action":"heart","row":"entry","request":-1}';
      _flushStartupAction();
      return;
    }
    if (action == 'like' && state['pendingHeart'] != null) return;
    if (!signed && action == 'comments' && state['loginPromptReady'] == false) {
      _pending ??= '{"action":"login","request":-1}';
      return;
    }
    if (signed &&
        action != 'favorite' &&
        action != 'like' &&
        !(action == 'comments' && state['commentsReady'] == true) &&
        state['ready'] != true) {
      _pendingRailAction ??= action;
      return;
    }
    _pendingRailAction = null;
    if (action == 'comments' && signed && state['visible'] != true) return;
    final message = switch (action) {
      'like' when signed => {
        'action': 'heart',
        'row': 'entry',
        'liked': jsonDecode(_presentedState(widget.state))['liked'] != true,
      },
      'like' => {'action': 'login', 'reason': 'heart'},
      'comments' => {'action': signed ? 'open' : 'login'},
      'share' || 'favorite' => {'action': action},
      _ => null,
    };
    if (message != null) {
      widget.onMessage(jsonEncode({...message, 'request': -1}));
    }
  }

  Widget _inlineControl() {
    void bind(web.HTMLElement host) {
      host.style.cssText =
          'display:block;position:relative;width:100%;height:100%;color:white;font:16px system-ui,sans-serif';
      _captionHost = host;
      _caption = widget.homeCaption
          ? _mountHomeCaption(
              host,
              widget.state.toJS,
              (() {
                if (mounted && _interactive)
                  widget.onMessage('{"action":"caption","request":-1}');
              }).toJS,
            )
          : _mountFeedRail(
              host,
              _presentedState(widget.state).toJS,
              ((JSString action) => _railAction(action.toDart)).toJS,
            );
      _syncInput();
    }

    final startup = _startupControl;
    if (_captionHost == null && startup == null) {
      final host = web.HTMLDivElement();
      bind(host);
      // A new swipe card can paint one frame before Flutter attaches its platform slot.
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted || !_interactive || !TickerMode.valuesOf(context).enabled)
          return;
        final slot = _captionSlot;
        if (slot != null && slot.contains(host)) return;
        final box = context.findRenderObject();
        if (box is! RenderBox ||
            !box.attached ||
            !box.hasSize ||
            box.size.isEmpty)
          return;
        final origin = box.localToGlobal(Offset.zero);
        if (!origin.isFinite) return;
        final frame = _firstCaptionFrame = web.HTMLDivElement();
        frame.setAttribute(
          widget.homeCaption
              ? 'data-home-caption-frame'
              : 'data-feed-rail-frame',
          '',
        );
        frame.style.cssText =
            'position:fixed;pointer-events:none;z-index:9;'
            'left:${origin.dx}px;top:${origin.dy}px;'
            'width:${box.size.width}px;height:${box.size.height}px';
        frame.inert = true;
        frame.appendChild(host);
        web.document.body?.appendChild(frame);
      });
    }
    return HtmlElementView.fromTagName(
      tagName: 'div',
      onElementCreated: (node) {
        if (!mounted) return;
        final slot = _captionSlot = node as web.HTMLElement;
        final cover = startup?.closest('#home-start');
        final host = startup ?? _captionHost!;
        _cancelCaptionLayout = onAvatarSlotReady(slot, host, () {
          if (!mounted) return;
          final id = widget.captionAvatar ?? widget.railAvatar;
          final transferred =
              _interactive &&
              startup != null &&
              startup.getAttribute(
                    widget.homeCaption
                        ? 'data-avatar-caption'
                        : 'data-avatar-rail',
                  ) ==
                  id &&
              startup.getAttribute('data-control-login') ==
                  (widget.railLogin ?? '') &&
              cover != null &&
              cover.contains(startup) &&
              cover.hasAttribute('data-handoff');
          final target = startup == null || transferred
              ? host
              : web.HTMLDivElement();
          final captionTap =
              transferred && target.getAttribute('data-open-caption') == 'true';
          if (transferred &&
              target.getAttribute('data-intent-login') ==
                  (widget.railLogin ?? '')) {
            _pending = target.getAttribute('data-rail-intent');
          }
          if (transferred) {
            target.removeAttribute('data-open-caption');
            target.removeAttribute('data-rail-intent');
          }
          slot.appendChild(target);
          if (startup != null) bind(target);
          _firstCaptionFrame?.remove();
          _firstCaptionFrame = null;
          if (_interactive && captionTap)
            widget.onMessage('{"action":"caption","request":-1}');
          _flushStartupAction();
        });
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    if (widget.homeCaption ||
        (widget.railAvatar != null &&
            supportsHomeCaption &&
            web.window.has('hauauMountFeedRail') &&
            jsonDecode(widget.state)['panel'] == null)) {
      return _inlineControl();
    }
    return HtmlElementView.fromTagName(
      tagName: 'iframe',
      onElementCreated: (node) {
        final frame = node as web.HTMLIFrameElement;
        frame.setAttribute('sandbox', 'allow-scripts allow-forms');
        _bind(frame);
        final initial = _presentedState(
          widget.state,
        ).replaceAll('<', r'\u003c');
        frame.srcdoc = widget.htmlSource
            .replaceFirst(
              '</head>',
              '<script type="application/json" id="hauau-start-state">$initial</script></head>',
            )
            .toJS;
      },
    );
  }
}

// Called only by the direct owner button after verifying the current grant.
@JS('hauauPrivateGalleryConnection.owns')
external JSBoolean _ownsGallery(JSString scope);

String? visibleOwnerPortrait(String id, String scope) {
  final connection = web.window.getProperty<JSObject?>(
    'hauauPrivateGalleryConnection'.toJS,
  );
  if (connection == null ||
      !connection.has('owns') ||
      !_ownsGallery(scope.toJS).toDart) {
    return null;
  }
  final gallery = web.document.getElementById('home-start');
  if (gallery?.getAttribute('data-gallery-avatar') != id) return null;
  final image =
      gallery!.querySelector('img[data-avatar-portrait]')
          as web.HTMLImageElement?;
  if (image == null ||
      image.hasAttribute('hidden') ||
      !image.complete ||
      image.naturalWidth == 0 ||
      image.dataset['avatarPortrait'] != id ||
      !image.src.startsWith('data:image/')) {
    return null;
  }
  return image.src;
}

// Reuse the decoded portrait only when the button names the exact same image.
Widget? startupFanclubPortrait(String? id, String? url, double diameter) {
  if (id == null || url == null) return null;
  final image =
      web.document.querySelector('#home-start img[data-avatar-portrait]')
          as web.HTMLImageElement?;
  if (image == null ||
      !image.complete ||
      image.naturalWidth == 0 ||
      image.dataset['avatarPortrait'] != id ||
      (image.dataset['photoUrl'] != url &&
          !(url.startsWith('data:image/') &&
              !image.hasAttribute('hidden') &&
              image.src == url &&
              image
                      .closest('#home-start')
                      ?.getAttribute('data-gallery-avatar') ==
                  id))) {
    return null;
  }
  return _FanclubImage(
    key: ValueKey((id, url)),
    image: image,
    diameter: diameter,
  );
}

class _FanclubImage extends StatefulWidget {
  const _FanclubImage({super.key, required this.image, required this.diameter});
  final web.HTMLImageElement image;
  final double diameter;

  @override
  State<_FanclubImage> createState() => _FanclubImageState();
}

class _FanclubImageState extends State<_FanclubImage> {
  VoidCallback? _cancel;
  @override
  void dispose() {
    _cancel?.call();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => SizedBox.square(
    dimension: widget.diameter,
    child: HtmlElementView.fromTagName(
      tagName: 'div',
      hitTestBehavior: PlatformViewHitTestBehavior.transparent,
      onElementCreated: (node) {
        final host = node as web.HTMLElement;
        host.inert = true;
        host.style.pointerEvents = 'none';
        host.setAttribute('aria-hidden', 'true');
        final image = widget.image;
        _cancel = onAvatarSlotReady(host, image, () {
          // The surrounding IconButton owns taps, including the image centre.
          final view = host.closest('flt-platform-view') as web.HTMLElement?;
          view?.style.pointerEvents = 'none';
          image.style.cssText =
              'display:block;width:100%;height:100%;box-sizing:border-box;border:1.5px solid white;border-radius:50%;object-fit:cover';
          host.appendChild(image);
        });
      },
    ),
  );
}
