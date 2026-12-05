import 'dart:convert';
import 'dart:math';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'ghost_share_device.dart'
    if (dart.library.js_interop) '../web/ghost_share_device_web.dart';

class GhostAvatarShare {
  static final tokenFormat = RegExp(r'^[A-Za-z0-9_-]{32}$');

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

  static Future<String> link(String avatarId, String viewer) async =>
      (await _invoke('link', avatarId, viewer))['token'] as String;

  static Future<void> open(
    String avatarId,
    String? viewer,
    String token,
    bool Function() current,
  ) async {
    await _invoke('open', avatarId, viewer, token: token, current: current);
  }
}
