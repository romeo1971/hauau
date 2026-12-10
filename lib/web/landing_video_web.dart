import 'dart:js_interop';

import 'package:flutter/widgets.dart';
import 'package:web/web.dart' as web;

@JS('mountGuestLanding')
external web.HTMLElement _mount(web.HTMLElement slot, JSFunction onAction);

@JS('updateGuestLanding')
external void _update(web.HTMLElement page, JSString? locale, JSBoolean active);

@JS('dismissLandingStart')
external void dismissLandingStart();

class GuestLanding extends StatefulWidget {
  const GuestLanding({
    super.key,
    required this.active,
    required this.locale,
    required this.onAction,
  });
  final bool active;
  final String? locale;
  final ValueChanged<String> onAction;

  @override
  State<GuestLanding> createState() => _GuestLandingState();
}

class _GuestLandingState extends State<GuestLanding> {
  web.HTMLElement? _page;
  web.ResizeObserver? _layout;
  web.HTMLElement? _slot;

  void _sync() {
    final slot = _slot;
    if (_page == null &&
        widget.active &&
        slot != null &&
        slot.isConnected &&
        slot.clientHeight > 0) {
      _page = _mount(
        slot,
        ((JSString action) {
          if (mounted && widget.active) widget.onAction(action.toDart);
        }).toJS,
      );
      _layout?.disconnect();
    }
    final page = _page;
    if (page != null) _update(page, widget.locale?.toJS, widget.active.toJS);
  }

  @override
  void didUpdateWidget(GuestLanding oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.active != oldWidget.active ||
        widget.locale != oldWidget.locale) {
      _sync();
    }
  }

  @override
  void dispose() {
    _layout?.disconnect();
    final video = _page?.querySelector('video') as web.HTMLVideoElement?;
    if (video != null) {
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
    _page?.remove();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => HtmlElementView.fromTagName(
    tagName: 'div',
    onElementCreated: (element) {
      if (!mounted) return;
      final slot = _slot = element as web.HTMLElement;
      slot.style.cssText = 'width:100%;height:100%;position:relative';
      _layout = web.ResizeObserver(
        ((JSArray<web.ResizeObserverEntry> _, web.ResizeObserver _) {
          if (mounted) _sync();
        }).toJS,
      )..observe(slot);
      _sync();
    },
  );
}
