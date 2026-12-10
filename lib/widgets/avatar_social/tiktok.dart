import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';
import 'package:http/http.dart' as http;

import '../../services/avatar_social_accounts.dart';
import 'social_dialog.dart';
import 'tiktok_post_grid.dart';

Future<void> openTikTokOverview(BuildContext context, String avatarId) async {
  final urls = await avatarSocialPostUrls(avatarId, 'tiktok');
  if (urls.isEmpty || !context.mounted) return;
  await showSocialOverview(
    context,
    TikTokPostGrid(
      urls: urls,
      onSelect: (index) => _openSingleTikTokOverlay(context, urls[index]),
    ),
  );
}

Future<void> _openSingleTikTokOverlay(BuildContext context, String url) async {
  final html = await _buildTikTokOverlayHtml(url);
  if (!context.mounted) return;
  await showSocialWebView(
    context,
    builder: (attach, close) => InAppWebView(
      initialData: InAppWebViewInitialData(
        data: html,
        mimeType: 'text/html',
        encoding: 'utf-8',
      ),
      initialSettings: InAppWebViewSettings(
        transparentBackground: false,
        javaScriptEnabled: true,
        mediaPlaybackRequiresUserGesture: false,
        disableContextMenu: true,
        supportZoom: false,
        verticalScrollBarEnabled: true,
      ),
      onWebViewCreated: (controller) {
        attach(controller);
        controller.addJavaScriptHandler(
          handlerName: 'close',
          callback: (_) {
            close();
            return null;
          },
        );
      },
    ),
  );
}

Future<String> _buildTikTokOverlayHtml(String postUrl) async {
  String body = '';
  try {
    final resp = await http.get(
      Uri.parse(
        'https://www.tiktok.com/oembed?url=${Uri.encodeComponent(postUrl)}',
      ),
    );
    if (resp.statusCode == 200) {
      final m = jsonDecode(resp.body) as Map<String, dynamic>;
      body = (m['html'] as String?) ?? '';
    }
  } catch (_) {}
  if (body.isEmpty) {
    body =
        '<blockquote class="tiktok-embed" cite="$postUrl" style="max-width:100%;min-width:100%;"></blockquote>';
  }
  return '''
<!doctype html>
<html>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
    <style>
      * { overscroll-behavior: none; }
      html, body { margin:0; padding:0; background:#000; height:100%; overflow-x:hidden; overflow-y:auto; border-radius:0 !important; }
      body { -webkit-overflow-scrolling: touch; touch-action: pan-y; }
      .wrap { position:relative; width:100%; height:100vh; display:flex; align-items:flex-start; justify-content:center; overflow:hidden; border-radius:0 !important; }
      .inner { width:min(600px, 100%); max-height:100vh; overflow-y:auto; overflow-x:hidden; margin:0; padding:0; border-radius:0 !important; -webkit-overflow-scrolling: touch; }
      ::-webkit-scrollbar { display:none; }
      /* TikTok embed: jegliche Außenabstände/Rundungen entfernen */
      .tiktok-embed { margin:0 !important; padding:0 !important; border-radius:0 !important; }
      .tiktok-embed *, iframe, video, canvas { border-radius:0 !important; }
      .close {
        position: absolute; top: 0px; right: 12px; width: 36px; height: 36px;
        border-radius: 18px; background: rgba(0,0,0,0.6); border: 1px solid rgba(255,255,255,0.2);
        display:flex; align-items:center; justify-content:center; color:#fff; font-size:20px; cursor:pointer; z-index:9999;
      }
    </style>
  </head>
  <body>
    <div class="wrap">
      <div class="close" onclick="window.flutter_inappwebview.callHandler('close')">✕</div>
      <div class="inner">$body</div>
    </div>
    <script async src="https://www.tiktok.com/embed.js"></script>
  </body>
</html>
''';
}

Future<void> _openTikTokVerticalViewer(
  BuildContext context,
  String avatarId,
) async {
  final urls = await avatarSocialPostUrls(avatarId, 'tiktok');
  if (urls.isEmpty || !context.mounted) return;

  await Navigator.of(context).push(
    MaterialPageRoute(
      fullscreenDialog: true,
      builder: (context) => _TikTokFullscreenViewer(urls: urls),
    ),
  );
}

Future<InAppWebViewInitialData> _buildTikTokOEmbed(String postUrl) async {
  String body = '';
  try {
    final resp = await http.get(
      Uri.parse(
        'https://www.tiktok.com/oembed?url=${Uri.encodeComponent(postUrl)}',
      ),
    );
    if (resp.statusCode == 200) {
      final m = jsonDecode(resp.body) as Map<String, dynamic>;
      final html = (m['html'] as String?) ?? '';
      body = html;
    }
  } catch (_) {}
  if (body.isEmpty) {
    body =
        '<blockquote class="tiktok-embed" cite="$postUrl" style="max-width:100%;min-width:100%;"></blockquote><script async src="https://www.tiktok.com/embed.js"></script>';
  } else if (!body.contains('embed.js')) {
    body = '$body<script async src="https://www.tiktok.com/embed.js"></script>';
  }
  final doc =
      '''
<!doctype html>
<html>
  <head>
    <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
    <style>html,body{height:100%;margin:0;background:#000;display:flex;align-items:center;justify-content:center} .wrap{width:100%}</style>
  </head>
  <body>
    <div class="wrap">$body</div>
  </body>
</html>
''';
  return InAppWebViewInitialData(
    data: doc,
    mimeType: 'text/html',
    encoding: 'utf-8',
  );
}

class _TikTokOverviewPage extends StatelessWidget {
  const _TikTokOverviewPage({required this.urls, required this.onSelect});
  final List<String> urls;
  final ValueChanged<int> onSelect;

  @override
  Widget build(BuildContext context) => Scaffold(
    backgroundColor: Colors.black,
    body: SafeArea(
      child: Stack(
        children: [
          TikTokPostGrid(urls: urls, onSelect: onSelect),
          Positioned(
            right: 12,
            top: 12,
            child: GestureDetector(
              onTap: () => Navigator.pop(context),
              child: Container(
                width: 40,
                height: 40,
                decoration: BoxDecoration(
                  color: Colors.black.withValues(alpha: 0.7),
                  shape: BoxShape.circle,
                  border: Border.all(color: Colors.white24),
                ),
                child: const Icon(Icons.close, color: Colors.white, size: 24),
              ),
            ),
          ),
        ],
      ),
    ),
  );
}

/// TikTok Fullscreen Viewer mit Infinity Scroll IM iFrame
class _TikTokFullscreenViewer extends StatefulWidget {
  final List<String> urls;
  final int? initialIndex;
  const _TikTokFullscreenViewer({required this.urls}) : initialIndex = null;

  @override
  State<_TikTokFullscreenViewer> createState() =>
      _TikTokFullscreenViewerState();
}

class _TikTokFullscreenViewerState extends State<_TikTokFullscreenViewer> {
  // Einfacher Cache: url -> fertiges InAppWebViewInitialData
  static final Map<String, InAppWebViewInitialData> _embedCache = {};

  String get _selectedUrl {
    final idx = (widget.initialIndex ?? 0) % widget.urls.length;
    return widget.urls[idx];
  }

  Future<InAppWebViewInitialData> _buildSingleEmbedHtml(String url) async {
    if (_embedCache.containsKey(url)) {
      return _embedCache[url]!;
    }

    String embedHtml = '';
    try {
      final resp = await http.get(
        Uri.parse(
          'https://www.tiktok.com/oembed?url=${Uri.encodeComponent(url)}',
        ),
      );
      if (resp.statusCode == 200) {
        final m = jsonDecode(resp.body) as Map<String, dynamic>;
        embedHtml = (m['html'] as String?) ?? '';
      }
    } catch (_) {}

    if (embedHtml.isEmpty) {
      embedHtml =
          '<blockquote class="tiktok-embed" cite="$url" style="max-width:100%;min-width:100%;"></blockquote>';
    }

    final doc =
        '''
<!doctype html>
<html>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
    <style>
      html, body { margin:0; padding:0; background:#000; overflow:hidden; }
      .wrap { width:100%; height:100vh; display:flex; align-items:center; justify-content:center; }
      .inner { width:min(600px, 100%); }
    </style>
  </head>
  <body>
    <div class="wrap">
      <div class="inner">
        $embedHtml
      </div>
    </div>
    <script async src="https://www.tiktok.com/embed.js"></script>
  </body>
</html>
''';
    final data = InAppWebViewInitialData(
      data: doc,
      mimeType: 'text/html',
      encoding: 'utf-8',
    );
    _embedCache[url] = data;
    return data;
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.black,
      body: Stack(
        children: [
          FutureBuilder<InAppWebViewInitialData>(
            future: _buildSingleEmbedHtml(_selectedUrl),
            builder: (context, snap) {
              if (!snap.hasData) {
                return const Center(child: CircularProgressIndicator());
              }
              return SizedBox.expand(
                child: InAppWebView(
                  initialData: snap.data,
                  initialSettings: InAppWebViewSettings(
                    transparentBackground: false,
                    mediaPlaybackRequiresUserGesture: false,
                    disableContextMenu: true,
                    supportZoom: false,
                    verticalScrollBarEnabled: false,
                    javaScriptEnabled: true,
                    javaScriptCanOpenWindowsAutomatically: true,
                  ),
                  onConsoleMessage: (controller, consoleMessage) {
                    // Console-Logs unterdrücken
                  },
                ),
              );
            },
          ),
          SafeArea(
            child: Positioned(
              right: 16,
              top: 16,
              child: GestureDetector(
                onTap: () => Navigator.pop(context),
                child: Container(
                  width: 40,
                  height: 40,
                  decoration: BoxDecoration(
                    color: Colors.black.withValues(alpha: 0.7),
                    shape: BoxShape.circle,
                    border: Border.all(color: Colors.white24),
                  ),
                  child: const Icon(Icons.close, color: Colors.white, size: 24),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
