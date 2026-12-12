import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'package:flutter/widgets.dart';
import 'package:web/web.dart' as web;
import 'avatar_start_slot_web.dart';

@JS('hauauRenderAvatarToolbar')
external void _renderToolbar(
  web.HTMLDivElement element,
  JSString avatar,
  JSBoolean photos,
  JSBoolean switchable,
  JSBoolean ready,
  JSAny? labels,
  JSNumber count,
  JSFunction act,
);

bool get hasBrowserAvatarToolbar =>
    web.window.has('hauauRenderAvatarToolbar') &&
    web.document.getElementById('home-intro') != null;

class BrowserAvatarTools extends StatefulWidget {
  const BrowserAvatarTools({
    super.key,
    required this.avatar,
    required this.labels,
    required this.photos,
    required this.mediaReady,
    required this.count,
    required this.onAction,
  });
  final String avatar;
  final Map<String, String> labels;
  final bool photos, mediaReady;
  final int count;
  final ValueChanged<String> onAction;
  @override
  State<BrowserAvatarTools> createState() => _AvatarToolsState();
}

class _AvatarToolsState extends State<BrowserAvatarTools> {
  web.HTMLElement? _slot;
  web.HTMLDivElement? _tools;
  VoidCallback? _cancel;
  late final _act = ((JSString action) {
    if (mounted) widget.onAction(action.toDart);
  }).toJS;

  web.HTMLDivElement? _startupTools() {
    final tools = web.document.querySelector('#home-start [data-avatar-tools]');
    return tools?.getAttribute('data-toolbar-avatar') == widget.avatar
        ? tools as web.HTMLDivElement
        : null;
  }

  void _sync() {
    final tools = _tools;
    if (tools == null || tools.parentNode != _slot) return;
    tools.inert =
        ModalRoute.isCurrentOf(context) == false ||
        !TickerMode.valuesOf(context).enabled;
    tools.dir = Directionality.of(context).name;
    _renderToolbar(
      tools,
      widget.avatar.toJS,
      widget.photos.toJS,
      widget.labels.containsKey('media').toJS,
      widget.mediaReady.toJS,
      widget.labels.jsify(),
      widget.count.toJS,
      _act,
    );
  }

  @override
  void dispose() {
    _cancel?.call();
    if (_tools?.parentNode == _slot) _tools?.onclick = null;
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    _sync();
    return SizedBox(
      width: 202,
      height: 56,
      child: HtmlElementView.fromTagName(
        tagName: 'div',
        onElementCreated: (element) {
          final slot = _slot = element as web.HTMLElement;
          slot.style.cssText =
              'position:relative;width:100%;height:100%;pointer-events:none';
          final startup = _startupTools();
          void attach() {
            if (!mounted) return;
            final template =
                web.document.getElementById('home-intro')
                    as web.HTMLTemplateElement;
            final tools =
                startup != null &&
                    startup.getAttribute('data-toolbar-avatar') ==
                        widget.avatar &&
                    startup
                            .closest('#home-start')
                            ?.hasAttribute('data-handoff') ==
                        true
                ? startup
                : template.content
                          .querySelector('[data-avatar-tools]')!
                          .cloneNode(true)
                      as web.HTMLDivElement;
            slot.appendChild(tools);
            _tools = tools;
            _sync();
          }

          if (startup != null && startup.isConnected) {
            _cancel = onAvatarSlotReady(slot, startup, attach);
          } else {
            attach();
          }
        },
      ),
    );
  }
}
