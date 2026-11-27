import 'dart:convert';
import 'package:firebase_core/firebase_core.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../web/web_helpers.dart' as web;

/// Each return survives reload and account changes until the buyer's receipt arrives.
class MediaCheckoutReturn {
  static final _forwardedLegacyReturns = <String>{};
  static const _prefix = 'stripe_media_return:';
  static String get _nativePrefix =>
      '$_prefix${Firebase.app().options.projectId}:';

  static String? mediaSessionId(Uri uri, {bool checkoutPage = false}) {
    // Older Checkout sessions put the entire query inside Flutter's hash route.
    final route = Uri.tryParse(uri.fragment);
    final checkout =
        checkoutPage ||
        uri.path == '/media/checkout' ||
        route?.path == '/media/checkout';
    for (final params in [
      uri.queryParameters,
      if (route != null) route.queryParameters,
    ]) {
      final id = params['session_id'];
      if (id == null || !RegExp(r'^cs_[a-zA-Z0-9_]+$').hasMatch(id)) continue;
      if (params['cancelled'] == 'true' || params['success'] == 'false') {
        continue;
      }
      if (params['type'] != null && params['type'] != 'media') continue;
      if (checkout ||
          (params['success'] == 'true' && params['type'] == 'media')) {
        return id;
      }
    }
    return null;
  }

  static Future<bool> rememberLegacyMediaReturn(Uri uri) async {
    final id = mediaSessionId(uri);
    if (id == null) return false;
    final scope = '${Firebase.app().options.projectId}:$id';
    if (_forwardedLegacyReturns.contains(scope) || !await remember(id)) {
      return false;
    }
    return _forwardedLegacyReturns.add(scope);
  }

  static Future<bool> remember(String id) async {
    if (id.isEmpty || id.contains('/')) return false;
    if (web.isWeb) {
      final key = '$_prefix$id';
      if (web.getSessionStorage(key) == 'done') return false;
      web.setSessionStorage(key, 'pending');
      return web.getSessionStorage(key) == 'pending';
    }
    final prefs = await SharedPreferences.getInstance();
    final key = '$_nativePrefix$id';
    if (prefs.getString(key) == 'done') return false;
    return prefs.setString(key, 'pending');
  }

  static Future<List<String>> pending() async {
    if (web.isWeb) {
      // Upgrade returns recorded by the previous success page.
      const old = 'stripe_media_success';
      final raw = web.getSessionStorage(old);
      if (raw != null) {
        try {
          final value = jsonDecode(raw);
          if (value is Map && value['sessionId'] is String) {
            await remember(value['sessionId']);
          }
        } on FormatException {
          // A malformed return cannot identify a Stripe receipt.
        }
        web.removeSessionStorage(old);
      }
      return [
        for (final k in web.sessionKeys(_prefix))
          if (web.getSessionStorage(k) == 'pending')
            k.substring(_prefix.length),
      ];
    }
    final prefs = await SharedPreferences.getInstance();
    return [
      for (final k in prefs.getKeys())
        if (k.startsWith(_nativePrefix) && prefs.getString(k) == 'pending')
          k.substring(_nativePrefix.length),
    ];
  }

  static Future<bool> confirm(String id) async {
    if (web.isWeb) {
      if (web.getSessionStorage('$_prefix$id') == 'done') return false;
      web.setSessionStorage('$_prefix$id', 'done');
      return true;
    }
    final prefs = await SharedPreferences.getInstance();
    if (prefs.getString('$_nativePrefix$id') == 'done') return false;
    return prefs.setString('$_nativePrefix$id', 'done');
  }
}
