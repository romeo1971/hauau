import 'dart:js_interop';
import 'package:web/web.dart' as web;
import 'package:flutter/widgets.dart';

class CommunitySurface extends StatefulWidget {
  const CommunitySurface({
    super.key,
    required this.htmlSource,
    required this.state,
    required this.onMessage,
  });
  final String htmlSource, state;
  final Future<String> Function(String) onMessage;
  @override
  State<CommunitySurface> createState() => _SurfaceState();
}

class _SurfaceState extends State<CommunitySurface> {
  web.HTMLIFrameElement? _frame;
  bool _interactive = true;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _interactive = ModalRoute.isCurrentOf(context) != false;
    _syncInput();
  }

  void _syncInput() {
    final frame = _frame;
    if (frame == null) return;
    frame.inert = !_interactive;
    frame.style.pointerEvents = _interactive ? 'auto' : 'none';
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

  void _send(String value) =>
      _frame?.contentWindow?.postMessage(value.toJS, '*'.toJS);
  @override
  void didUpdateWidget(CommunitySurface old) {
    super.didUpdateWidget(old);
    if (old.state != widget.state) _send(widget.state);
  }

  @override
  void dispose() {
    web.window.removeEventListener('message', _messages);
    _frame = null;
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => HtmlElementView.fromTagName(
    tagName: 'iframe',
    onElementCreated: (e) {
      final frame = e as web.HTMLIFrameElement;
      _frame = frame;
      frame.setAttribute('sandbox', 'allow-scripts allow-forms');
      frame.style.cssText =
          'width:100%;height:100%;border:0;background:transparent';
      _syncInput();
      frame.title = 'Hauau';
      web.window.addEventListener('message', _messages);
      frame.srcdoc = widget.htmlSource.toJS;
    },
  );
}
