import 'package:flutter/material.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';

import 'social_overlay_frame.dart';

class SocialPostGrid extends StatelessWidget {
  const SocialPostGrid({super.key, required this.urls, required this.tile});

  final List<String> urls;
  final Widget Function(String url) tile;

  @override
  Widget build(BuildContext context) => GridView.builder(
    padding: const EdgeInsets.all(12),
    gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
      crossAxisCount: 3,
      mainAxisSpacing: 10,
      crossAxisSpacing: 10,
      childAspectRatio: 9 / 16,
    ),
    itemCount: urls.length,
    itemBuilder: (_, index) => tile(urls[index]),
  );
}

Future<void> showSocialOverview(BuildContext context, Widget content) {
  final padding = MediaQuery.paddingOf(context);
  return showDialog<void>(
    context: context,
    barrierColor: Colors.transparent,
    builder: (dialogContext) {
      void close() => Navigator.of(dialogContext).pop();
      return SocialOverlayFrame(
        padding: padding,
        onTapOutside: close,
        onClose: close,
        child: ColoredBox(color: const Color(0xFF121212), child: content),
      );
    },
  );
}

/// The provider supplies its own URL, playback settings and navigation policy.
Future<void> showSocialWebView(
  BuildContext context, {
  bool showCloseButton = false,
  required Widget Function(
    ValueChanged<InAppWebViewController> attach,
    VoidCallback close,
  )
  builder,
}) {
  final padding = MediaQuery.paddingOf(context);
  InAppWebViewController? controller;
  var closing = false;
  return showDialog<void>(
    context: context,
    barrierColor: Colors.transparent,
    builder: (dialogContext) {
      final route = ModalRoute.of(dialogContext);
      Future<void> close() async {
        if (closing || !dialogContext.mounted || route?.isCurrent != true) {
          return;
        }
        closing = true;
        try {
          await controller?.loadUrl(
            urlRequest: URLRequest(url: WebUri('about:blank')),
          );
        } catch (_) {
          // A disposed or already unloaded WebView can still be dismissed.
        }
        if (dialogContext.mounted && route?.isCurrent == true) {
          Navigator.of(dialogContext).pop();
        } else {
          closing = false;
        }
      }

      return SocialOverlayFrame(
        padding: padding,
        onTapOutside: close,
        onClose: showCloseButton ? close : null,
        child: builder((value) => controller = value, close),
      );
    },
  );
}
