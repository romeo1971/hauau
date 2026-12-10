import 'package:flutter/material.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';

import 'social_overlay_frame.dart';

class SocialFeedOverlay extends StatelessWidget {
  const SocialFeedOverlay({
    super.key,
    required this.url,
    required this.onClose,
  });

  final String url;
  final VoidCallback onClose;

  @override
  Widget build(BuildContext context) => SocialOverlayFrame(
    padding: MediaQuery.paddingOf(context),
    closeTopInset: 8,
    onClose: onClose,
    child: InAppWebView(
      initialSettings: InAppWebViewSettings(javaScriptEnabled: true),
      initialUrlRequest: URLRequest(url: WebUri(url)),
    ),
  );
}
