import 'dart:js_interop';
import 'package:flutter/widgets.dart';
import 'package:web/web.dart' as web;
import 'avatar_start_slot_web.dart';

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
  late final web.HTMLDivElement _tools;
  bool _attached = false;
  VoidCallback? _cancel;
  late final _click = ((web.Event event) {
    final button =
        (event.target as web.Element?)?.closest('[data-tool]')
            as web.HTMLButtonElement?;
    if (button == null ||
        button.hasAttribute('hidden') ||
        button.disabled ||
        _tools.inert) {
      return;
    }
    final name = button.dataset['tool'];
    widget.onAction(
      name == 'media' ? (widget.photos ? 'video' : 'photos') : name,
    );
  }).toJS;

  @override
  void initState() {
    super.initState();
    final host = web.document.getElementById('home-start');
    final template =
        web.document.getElementById('home-intro') as web.HTMLTemplateElement;
    _tools =
        ((host?.getAttribute('data-public-avatar') == widget.avatar
                    ? host?.querySelector('[data-avatar-tools]')
                    : null) ??
                template.content
                    .querySelector('[data-avatar-tools]')!
                    .cloneNode(true))
            as web.HTMLDivElement;
  }

  void _sync() {
    if (!_attached) return;
    _tools.removeAttribute('hidden');
    _tools.inert =
        ModalRoute.isCurrentOf(context) == false ||
        !TickerMode.valuesOf(context).enabled;
    _tools.dir = Directionality.of(context).name;
    _tools.toggleAttribute('data-photos', widget.photos);
    for (final name in const ['mode', 'media', 'search', 'cart']) {
      final button =
          _tools.querySelector('[data-tool=$name]') as web.HTMLButtonElement;
      final label = widget.labels[name];
      button.toggleAttribute('hidden', label == null);
      button.disabled = label == null || name == 'media' && !widget.mediaReady;
      button.title = label ?? '';
      button.setAttribute('aria-label', label ?? '');
    }
    _tools.querySelector('[data-cart-count]')!.textContent =
        '(${widget.count})';
  }

  @override
  void dispose() {
    _cancel?.call();
    if (_attached) _tools.removeEventListener('click', _click);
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
          final slot = element as web.HTMLElement;
          slot.style.cssText =
              'position:relative;width:100%;height:100%;pointer-events:none';
          void attach() {
            if (!mounted) return;
            slot.appendChild(_tools);
            _tools.onclick = null;
            _tools.addEventListener('click', _click);
            _attached = true;
            _sync();
          }

          if (_tools.isConnected) {
            _cancel = onAvatarSlotReady(slot, _tools, attach);
          } else {
            attach();
          }
        },
      ),
    );
  }
}
