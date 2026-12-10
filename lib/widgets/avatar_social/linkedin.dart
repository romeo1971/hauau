import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';
import 'package:font_awesome_flutter/font_awesome_flutter.dart';
import 'package:http/http.dart' as http;

import '../../services/avatar_social_accounts.dart';
import '../../services/env_service.dart';
import 'social_dialog.dart';

Future<void> openLinkedInOverview(BuildContext context, String avatarId) async {
  final urls = await avatarSocialPostUrls(avatarId, 'linkedin');
  if (urls.isEmpty || !context.mounted) return;
  final thumbnails = <String, Future<String?>>{};
  await showSocialOverview(
    context,
    SocialPostGrid(
      urls: urls,
      tile: (url) => _LinkedInTileForOverview(
        thumbnail: thumbnails.putIfAbsent(url, () => _fetchLinkedInThumb(url)),
        onTap: () => _openSingleLinkedInOverlay(context, url),
      ),
    ),
  );
}

String _normalizeLinkedInEmbedUrl(String raw) {
  try {
    final t = (_extractLinkedInUrl(raw) ?? raw).trim();
    if (t.contains('linkedin.com/') && !t.contains('/embed/')) {
      return t.replaceFirst('linkedin.com/', 'linkedin.com/embed/');
    }
    return t;
  } catch (_) {
    return raw.trim();
  }
}

Future<void> _openSingleLinkedInOverlay(BuildContext context, String url) {
  final embedUrl = _normalizeLinkedInEmbedUrl(url);
  return showSocialWebView(
    context,
    showCloseButton: true,
    builder: (attach, _) => InAppWebView(
      initialUrlRequest: URLRequest(url: WebUri(embedUrl)),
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
    ),
  );
}

String _buildLinkedInOverlayHtml(String url) {
  final u = url.trim();
  return '''
<!doctype html>
<html>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
    <style>
      html, body { margin:0; padding:0; background:#000; height:100%; overflow:hidden; }
      iframe { width:100%; height:100%; border:0; }
    </style>
  </head>
  <body>
    <iframe src="$u" allow="encrypted-media;" allowfullscreen></iframe>
  </body>
</html>
''';
}

Widget _LinkedInTileForOverview({
  required Future<String?> thumbnail,
  required VoidCallback onTap,
}) {
  return ClipRRect(
    borderRadius: BorderRadius.circular(8),
    child: FutureBuilder<String?>(
      future: thumbnail,
      builder: (context, snap) {
        final thumb = snap.data;
        return GestureDetector(
          onTap: onTap,
          child: Container(
            color: Colors.white10,
            child: thumb != null && thumb.isNotEmpty
                ? Image.network(
                    thumb.replaceAll('&amp;', '&'),
                    fit: BoxFit.cover,
                    headers: const {
                      'User-Agent':
                          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                      'Accept':
                          'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
                      'Referer': 'https://www.linkedin.com/',
                    },
                    errorBuilder: (_, __, ___) => const Center(
                      child: FaIcon(
                        FontAwesomeIcons.linkedin,
                        color: Color(0xFF0A66C2),
                        size: 32,
                      ),
                    ),
                  )
                : const Center(
                    child: FaIcon(
                      FontAwesomeIcons.linkedin,
                      color: Color(0xFF0A66C2),
                      size: 32,
                    ),
                  ),
          ),
        );
      },
    ),
  );
}

Future<String?> _fetchLinkedInThumb(String url) async {
  try {
    // URL normalisieren: /embed/ entfernen und Query-Parameter entfernen
    final effectiveRaw = _extractLinkedInUrl(url) ?? url;
    final effective = effectiveRaw
        .replaceFirst('/embed/', '/')
        .split('?')
        .first;
    final cf = await http.get(
      Uri.parse(
        '${EnvService.cloudFunctionsBaseUrl()}/linkedinThumb?url=${Uri.encodeComponent(effective)}',
      ),
      headers: const {'Accept': 'application/json'},
    );
    if (cf.statusCode == 200) {
      final m = jsonDecode(cf.body) as Map<String, dynamic>;
      return (m['thumb'] as String?) ?? '';
    }
  } catch (_) {}
  return null;
}

String? _extractLinkedInUrl(String input) {
  // 1) src="https://www.linkedin.com/embed/feed/update/urn:li:..."
  final reSrc = RegExp(
    r'''src=["'](https?://[^"']*linkedin\.com/[^"']+)["']''',
    caseSensitive: false,
  );
  final m1 = reSrc.firstMatch(input);
  if (m1 != null) return m1.group(1);
  // 2) href="https://www.linkedin.com/..."
  final reHref = RegExp(
    r'''href=["'](https?://[^"']*linkedin\.com/[^"']+)["']''',
    caseSensitive: false,
  );
  final m2 = reHref.firstMatch(input);
  if (m2 != null) return m2.group(1);
  // 3) Plain URL im Text
  final rePlain = RegExp(
    r'''(https?://(?:www\.)?linkedin\.com/[^"'\s<>]+)''',
    caseSensitive: false,
  );
  final m3 = rePlain.firstMatch(input);
  if (m3 != null) return m3.group(1);
  return null;
}
