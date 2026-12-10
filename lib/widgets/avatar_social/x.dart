import 'package:flutter/material.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';

import '../../services/avatar_social_accounts.dart';
import 'social_dialog.dart';

Future<void> openXOverview(BuildContext context, String avatarId) async {
  final urls = await avatarSocialPostUrls(avatarId, 'x');
  if (urls.isEmpty || !context.mounted) return;
  await showSocialOverview(
    context,
    SocialPostGrid(
      urls: urls,
      tile: (url) => _XTileForOverview(
        url: url,
        onTap: () => _openSingleXOverlay(context, url),
      ),
    ),
  );
}

Future<void> _openSingleXOverlay(BuildContext context, String url) {
  final html = _buildTwitterOverlayHtml(url);
  return showSocialWebView(
    context,
    showCloseButton: true,
    builder: (attach, _) => InAppWebView(
      initialData: InAppWebViewInitialData(
        data: html,
        mimeType: 'text/html',
        encoding: 'utf-8',
      ),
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

String _buildTwitterOverlayHtml(String url) {
  final u = url.trim();
  final block =
      '<blockquote class="twitter-tweet"><a href="$u"></a></blockquote>';
  return '''
<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"/>
<style>
html,body{margin:0;padding:0;background:#000;height:100%;overflow:hidden;}
.wrap{width:100%;height:100%;display:flex;align-items:center;justify-content:center;}
.inner{width:min(600px,100%);max-height:90vh;overflow-y:auto;}
blockquote.twitter-tweet{margin:0 !important;}
</style></head><body>
<div class="wrap"><div class="inner">$block</div></div>
<script async src="https://platform.twitter.com/widgets.js"></script>
</body></html>
''';
}

// Klein-Embed für Kacheln (ohne Außenabstände, transparenter Hintergrund)
String _buildTwitterEmbedDoc(String url) {
  final u = url.trim();
  final block =
      '<blockquote class="twitter-tweet"><a href="$u"></a></blockquote>';
  return '''
<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"/>
<style>
html,body{margin:0 !important;padding:0 !important;background:transparent;height:100%;}
.wrap{position:relative;width:100%;height:100%;}
.inner{position:absolute;inset:0;overflow:auto;display:flex;align-items:flex-start;justify-content:flex-start;}
blockquote.twitter-tweet{margin:0 !important;padding:0 !important;}
.twitter-tweet,.twitter-tweet-rendered{margin:0 !important;padding:0 !important;}
body>div{margin:0 !important;padding:0 !important;}
</style></head><body>
<div class="wrap"><div class="inner">$block</div></div>
<script async src="https://platform.twitter.com/widgets.js"></script>
</body></html>
''';
}

// Tiles for overviews
Widget _XTileForOverview({required String url, required VoidCallback onTap}) {
  final u = url.trim();
  final html = _buildTwitterEmbedDoc(u);
  return ClipRRect(
    borderRadius: BorderRadius.circular(8),
    child: Stack(
      children: [
        InAppWebView(
          initialData: InAppWebViewInitialData(
            data: html,
            mimeType: 'text/html',
            encoding: 'utf-8',
          ),
          initialSettings: InAppWebViewSettings(
            transparentBackground: true,
            mediaPlaybackRequiresUserGesture: true,
            disableContextMenu: true,
            supportZoom: false,
            allowsInlineMediaPlayback: true,
          ),
        ),
        Positioned.fill(
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: onTap,
            child: Container(color: Color.fromARGB(10, 255, 255, 255)),
          ),
        ),
      ],
    ),
  );
}
