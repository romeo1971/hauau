import 'dart:convert';
import 'dart:math';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'ghost_share_device.dart'
    if (dart.library.js_interop) '../web/ghost_share_device_web.dart';

typedef AvatarShareLink = ({String path, String? token, bool isPublic});

class GhostAvatarShare {
  static final tokenFormat = RegExp(r'^[A-Za-z0-9_-]{32}$');
  static final _previewPath = RegExp(r'^/s/[A-Za-z0-9_-]{32}/[a-f0-9]{16}$');

  static String previewUrl(
    String origin,
    String avatarId,
    AvatarShareLink link,
  ) {
    final site = Uri.parse(origin);
    final token = link.token;
    if (!_previewPath.hasMatch(link.path) ||
        (token != null && !tokenFormat.hasMatch(token))) {
      throw const FormatException('Invalid share link');
    }
    // The local Flutter preview has no Firebase Hosting rewrites.
    if (const {'localhost', '127.0.0.1', '::1'}.contains(site.host)) {
      return url(origin, avatarId, token);
    }
    return Uri.parse(site.origin)
        .replace(
          path: link.path,
          fragment: token == null ? null : 'share=$token',
        )
        .toString();
  }

  static String url(String origin, String avatarId, String? token) {
    final feed = Uri(
      pathSegments: ['', 'feed', avatarId],
      queryParameters: token == null ? null : {'share': token},
    );
    return Uri.parse(
      origin,
    ).replace(path: '/', fragment: feed.toString()).toString();
  }

  static String _randomId() {
    final random = Random.secure();
    return base64Url.encode(List.generate(24, (_) => random.nextInt(256)));
  }

  static Future<dynamic> _invoke(
    String action,
    String avatarId,
    String? viewer, {
    String? token,
    bool Function()? current,
  }) async {
    final auth = FirebaseAuth.instance;
    final browser = await shareDevice(
      'ghost.share.${auth.app.options.projectId}.$avatarId',
      _randomId,
    );
    final user = auth.currentUser;
    if ((user?.isAnonymous == false ? user!.uid : null) != viewer ||
        current?.call() == false) {
      throw StateError('Avatar share visit ended.');
    }
    final response = await FirebaseFunctions.instance
        .httpsCallable('ghostAvatarShare')
        .call({
          'action': action,
          'avatarId': avatarId,
          'viewer': viewer,
          'browser': browser,
          'token': ?token,
        });
    return response.data;
  }

  static Future<AvatarShareLink> link(String avatarId, String? viewer) async {
    final result = viewer == null
        ? (await FirebaseFunctions.instance
                  .httpsCallable('ghostAvatarShare')
                  .call({
                    'action': 'previewLink',
                    'avatarId': avatarId,
                    'viewer': null,
                  }))
              .data
        : await _invoke('link', avatarId, viewer);
    final path = result['path'] as String;
    final token = viewer == null ? null : result['token'] as String;
    if (!_previewPath.hasMatch(path) ||
        (token != null && !tokenFormat.hasMatch(token))) {
      throw const FormatException('Invalid share link');
    }
    return (path: path, token: token, isPublic: result['public'] == true);
  }

  static Future<void> open(
    String avatarId,
    String? viewer,
    String token,
    bool Function() current,
  ) async {
    await _invoke('open', avatarId, viewer, token: token, current: current);
  }
}
