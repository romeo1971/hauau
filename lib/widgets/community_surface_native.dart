import 'dart:convert';
import 'package:flutter/widgets.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';

bool get supportsHomeCaption => false;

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
  InAppWebViewController? _controller;
  Future<void> _send(String data) async {
    if (mounted) {
      await _controller?.evaluateJavascript(
        source: 'window.receiveCommunity?.(JSON.parse(${jsonEncode(data)}))',
      );
    }
  }

  @override
  void didUpdateWidget(CommunitySurface old) {
    super.didUpdateWidget(old);
    if (old.state != widget.state) _send(widget.state);
  }

  @override
  Widget build(BuildContext context) => InAppWebView(
    initialData: InAppWebViewInitialData(data: widget.htmlSource),
    initialSettings: InAppWebViewSettings(
      transparentBackground: true,
      allowFileAccess: false,
      disableContextMenu: false,
    ),
    onWebViewCreated: (controller) {
      _controller = controller;
      controller.addJavaScriptHandler(
        handlerName: 'community',
        callback: (args) async {
          if (!mounted || args.length != 1 || args.single is! String) return;
          final response = await widget.onMessage(args.single as String);
          if (mounted && response.isNotEmpty) {
            await _send(widget.state);
            await _send(response);
          }
        },
      );
    },
    onLoadStop: (ctrl, url) => _send(widget.state),
  );
}

String? visibleOwnerPortrait(String id, String scope) => null;

Widget? startupFanclubPortrait(String? id, String? url, double diameter) =>
    null;
