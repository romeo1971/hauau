import 'package:flutter/material.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';

import '../../services/avatar_social_accounts.dart';
import 'instagram_post_grid.dart';
import 'social_dialog.dart';

Future<void> openInstagramProfile(BuildContext context, String avatarId) async {
  final profile = await avatarInstagramProfileUrl(avatarId);
  if (profile.isEmpty || !context.mounted) return;
  final url = profile.endsWith('/') ? profile : '$profile/';
  await showSocialWebView(
    context,
    builder: (attach, _) => InAppWebView(
      initialUrlRequest: URLRequest(url: WebUri(url)),
      initialSettings: InAppWebViewSettings(
        transparentBackground: false,
        javaScriptEnabled: true,
        allowsInlineMediaPlayback: true,
        mediaPlaybackRequiresUserGesture: true,
        disableContextMenu: true,
        supportZoom: false,
        verticalScrollBarEnabled: true,
      ),
      onWebViewCreated: attach,
      shouldOverrideUrlLoading: (_, _) async => NavigationActionPolicy.ALLOW,
      onCreateWindow: (_, _) async => false,
    ),
  );
}

Future<void> _openInstagramOverview(
  BuildContext context,
  String avatarId,
) async {
  final urls = await avatarSocialPostUrls(avatarId, 'instagram');
  if (urls.isEmpty || !context.mounted) return;
  await showSocialOverview(
    context,
    InstagramPostGrid(
      urls: urls,
      onSelect: (index) => _openSingleInstagramOverlay(context, urls[index]),
    ),
  );
}

Future<void> _openSingleInstagramOverlay(
  BuildContext context,
  String url,
) async {
  final html = _buildInstagramOverlayHtml(url);
  await showSocialWebView(
    context,
    builder: (attach, _) => InAppWebView(
      initialData: InAppWebViewInitialData(
        data: html,
        mimeType: 'text/html',
        encoding: 'utf-8',
      ),
      initialSettings: InAppWebViewSettings(
        transparentBackground: false,
        javaScriptEnabled: true,
        mediaPlaybackRequiresUserGesture: false,
        allowsInlineMediaPlayback: true,
        disableContextMenu: true,
        supportZoom: false,
        verticalScrollBarEnabled: true,
      ),
      onWebViewCreated: attach,
      shouldOverrideUrlLoading: (_, action) async {
        final mainFrame = action.isForMainFrame ?? true;
        if (mainFrame &&
            action.navigationType == NavigationType.LINK_ACTIVATED) {
          return NavigationActionPolicy.CANCEL;
        }
        return NavigationActionPolicy.ALLOW;
      },
      onCreateWindow: (_, _) async => false,
      onConsoleMessage: (_, _) {},
    ),
  );
}

String _buildInstagramOverlayHtml(String postUrl) {
  // Verwende iframe-Embed (stabiler in WKWebView), Navigation wird im WebView blockiert
  String permalink = postUrl.trim();
  try {
    final uri = Uri.parse(postUrl);
    final parts = uri.pathSegments;
    final idx = parts.indexWhere((s) => s == 'reel' || s == 'p' || s == 'tv');
    if (idx >= 0 && idx + 1 < parts.length) {
      final kind = parts[idx];
      final id = parts[idx + 1];
      permalink = 'https://www.instagram.com/$kind/$id/';
    } else {
      final base = postUrl.split('?').first.split('#').first;
      permalink = base.endsWith('/') ? base : '$base/';
    }
  } catch (_) {
    final base = postUrl.split('?').first.split('#').first;
    permalink = base.endsWith('/') ? base : '$base/';
  }
  final iframe = '${permalink}embed';
  return '''
<!doctype html>
<html>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
    <style>
      html, body { margin:0; padding:0; background:#000; height:100%; overflow:hidden; }
      .wrap { width:100%; height:100%; display:flex; align-items:center; justify-content:center; }
      iframe { width:min(540px, 100%); height:90vh; border:none; border-radius:8px; }
    </style>
  </head>
  <body>
    <div class="wrap">
      <iframe src="$iframe" allowfullscreen allow="autoplay; clipboard-write; encrypted-media; picture-in-picture; web-share"></iframe>
    </div>
  </body>
</html>
''';
}
