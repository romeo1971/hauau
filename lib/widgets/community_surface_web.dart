import 'dart:convert';
import '../web/avatar_start_slot_web.dart';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'package:web/web.dart' as web;
import 'package:flutter/rendering.dart' show PlatformViewHitTestBehavior;
import 'package:flutter/widgets.dart';

@JS('hauauPresentAvatarRail')
external JSString _railState(JSString id, JSString login, JSString value);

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
  VoidCallback? _cancelAdoption;
  late final web.HTMLIFrameElement? _startupFrame = _findStart();
  String? _pending;

  web.HTMLIFrameElement? _findStart() {
    final caption = widget.captionAvatar != null;
    final id = widget.captionAvatar ?? widget.railAvatar;
    if (id == null) return null;
    final attr = caption ? 'data-avatar-caption' : 'data-avatar-rail';
    final frame =
        web.document.querySelector(
              ':is(#home-start,#private-gallery-start) iframe[$attr]',
            )
            as web.HTMLIFrameElement?;
    return frame?.getAttribute(attr) == id ? frame : null;
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _interactive = ModalRoute.isCurrentOf(context) != false;
    _syncInput();
  }

  void _syncInput() {
    final host = _captionHost ?? _frame;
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
    if (mounted) {
      _send(widget.state);
      _send(result);
    }
  }

  String _presentedState(String value) {
    final id = widget.railAvatar;
    if (id == null ||
        value != widget.state ||
        !web.window.has('hauauPresentAvatarRail')) {
      return value;
    }
    // Keep counters confirmed for this grant out of the public discovery cache.
    if (jsonDecode(value)['privateVisitor'] == true) return value;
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
    final pending = _pending;
    if (pending != null &&
        value == widget.state &&
        frame.dataset['intentLogin'] == (widget.railLogin ?? '')) {
      final current = jsonDecode(value) as Map;
      final intent = jsonDecode(pending) as Map;
      if (current['ready'] != true ||
          (intent['action'] == 'heart' && current['heartConfirmed'] != true) ||
          (intent['action'] == 'favorite' &&
              current['favoriteEnabled'] != true)) {
        return;
      }
      _pending = null;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted &&
            _interactive &&
            frame.dataset['intentLogin'] == (widget.railLogin ?? '')) {
          _handle(pending);
        }
      });
    }
  }

  @override
  void didUpdateWidget(CommunitySurface old) {
    super.didUpdateWidget(old);
    if (old.state != widget.state) {
      _caption?.update(_presentedState(widget.state).toJS);
      _send(widget.state);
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
    _cancelAdoption?.call();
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
    if (signed &&
        action != 'favorite' &&
        (state['ready'] != true ||
            (action == 'like' && state['heartConfirmed'] != true))) {
      _pendingRailAction ??= action;
      return;
    }
    _pendingRailAction = null;
    if (action == 'comments' && signed && state['visible'] != true) return;
    final message = switch (action) {
      'like' when signed => {
        'action': 'heart',
        'row': 'entry',
        'liked': state['liked'] != true,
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

  Widget _inlineControl(web.HTMLIFrameElement? startup) {
    if (_captionHost == null) {
      final host = _captionHost = web.HTMLDivElement();
      void open() {
        if (mounted && _interactive) {
          widget.onMessage('{"action":"caption","request":-1}');
        }
      }

      _caption = widget.homeCaption
          ? _mountHomeCaption(host, widget.state.toJS, open.toJS)
          : _mountFeedRail(
              host,
              _presentedState(widget.state).toJS,
              ((JSString action) => _railAction(action.toDart)).toJS,
            );
      _syncInput();
      // Flutter can attach the platform-view slot one browser frame after
      // painting the card. Use its actual Flutter layout during that interval.
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted ||
            !_interactive ||
            !TickerMode.valuesOf(context).enabled) {
          return;
        }
        final slot = _captionSlot;
        if (slot != null && slot.contains(host)) return;
        final box = context.findRenderObject();
        if (box is! RenderBox ||
            !box.attached ||
            !box.hasSize ||
            box.size.isEmpty) {
          return;
        }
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
        final host = _captionHost!;
        _cancelCaptionLayout = onAvatarSlotReady(slot, host, () {
          slot.appendChild(host);
          _firstCaptionFrame?.remove();
          _firstCaptionFrame = null;
        });
        if (startup != null) {
          _cancelAdoption = onAvatarSlotReady(slot, startup, () {
            if (_interactive && startup.dataset['openCaption'] == 'true') {
              startup.removeAttribute('data-open-caption');
              widget.onMessage('{"action":"caption","request":-1}');
            }
          });
        }
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final startup = _startupFrame;
    if (widget.homeCaption ||
        (startup == null &&
            widget.railAvatar != null &&
            supportsHomeCaption &&
            web.window.has('hauauMountFeedRail') &&
            jsonDecode(widget.state)['panel'] == null)) {
      return _inlineControl(startup);
    }
    if (startup != null) {
      return HtmlElementView.fromTagName(
        tagName: 'div',
        onElementCreated: (node) {
          final slot = node as web.HTMLElement;
          _cancelAdoption = onAvatarSlotReady(slot, startup, () {
            if (!mounted) return;
            if (startup.isConnected && slot.has('moveBefore')) {
              slot.callMethodVarArgs<JSAny?>('moveBefore'.toJS, [
                startup,
                null,
              ]);
            } else {
              slot.appendChild(startup);
            }
            _bind(startup);
            _pending = startup.dataset['railIntent'];
            startup.removeAttribute('data-rail-intent');
            _send(widget.state);
            if (startup.dataset['openCaption'] == 'true') {
              startup.removeAttribute('data-open-caption');
              _handle('{"action":"caption","request":-1}');
            }
          });
        },
      );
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

// Reuse the decoded public portrait from the first frame in the live button.
Widget? startupFanclubPortrait(String? id, String? url, double diameter) {
  if (id == null || url == null) return null;
  final image =
      web.document.querySelector('#home-start img[data-avatar-portrait]')
          as web.HTMLImageElement?;
  if (image == null ||
      image.dataset['avatarPortrait'] != id ||
      image.dataset['photoUrl'] != url) {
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
