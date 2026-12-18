import 'dart:convert';
import 'package:firebase_core/firebase_core.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../web/web_helpers.dart' as web;

/// Each return survives reload and account changes until the buyer's receipt arrives.
class MediaCheckoutReturn {
  static final _forwardedLegacyReturns = <String>{};
  // Private browsing may allow reads and reject writes. Keep the receipt
  // listener alive in this app instance even when storage cannot be used.
  static final _inMemory = <String, String>{};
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
    if (!RegExp(r'^cs_[a-zA-Z0-9_]+$').hasMatch(id)) return false;
    final key = '$_nativePrefix$id';
    if (_inMemory[key] == 'done') return false;
    if (web.isWeb) {
      if (web.getSessionStorage(key) == 'done' ||
          web.getSessionStorage('$_prefix$id') == 'done')
        return false;
      web.setSessionStorage(key, 'pending');
      if (web.getSessionStorage(key) != 'pending') _inMemory[key] = 'pending';
      return true;
    }
    try {
      final prefs = await SharedPreferences.getInstance();
      if (prefs.getString(key) == 'done' || _inMemory[key] == 'done')
        return false;
      if (await prefs.setString(key, 'pending')) return true;
    } catch (_) {}
    if (_inMemory[key] == 'done') return false;
    _inMemory[key] = 'pending';
    return true;
  }

  static Future<List<String>> pending() async {
    final ids = <String>{};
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
      for (final k in web.sessionKeys(_prefix)) {
        if (web.getSessionStorage(k) != 'pending') continue;
        if (k.startsWith(_nativePrefix)) {
          ids.add(k.substring(_nativePrefix.length));
        } else if (k.startsWith('${_prefix}cs_')) {
          final id = k.substring(_prefix.length);
          if (await remember(id)) ids.add(id);
          if (web.getSessionStorage('$_nativePrefix$id') != null)
            web.removeSessionStorage(k);
        }
      }
    } else {
      try {
        final prefs = await SharedPreferences.getInstance();
        for (final k in prefs.getKeys()) {
          if (k.startsWith(_nativePrefix) && prefs.getString(k) == 'pending') {
            ids.add(k.substring(_nativePrefix.length));
          }
        }
      } catch (_) {}
    }
    for (final entry in _inMemory.entries) {
      if (!entry.key.startsWith(_nativePrefix)) continue;
      final id = entry.key.substring(_nativePrefix.length);
      if (entry.value == 'done') {
        ids.remove(id);
      } else {
        ids.add(id);
      }
    }
    return ids.where(RegExp(r'^cs_[a-zA-Z0-9_]+$').hasMatch).toList();
  }

  static Future<bool> confirm(String id) async {
    final key = '$_nativePrefix$id';
    if (_inMemory[key] == 'done') return false;
    _inMemory[key] = 'done';
    if (web.isWeb) {
      if (web.getSessionStorage(key) == 'done' ||
          web.getSessionStorage('$_prefix$id') == 'done')
        return false;
      web.setSessionStorage(key, 'done');
      if (web.getSessionStorage(key) == 'done')
        web.removeSessionStorage('$_prefix$id');
      return true;
    }
    try {
      final prefs = await SharedPreferences.getInstance();
      if (prefs.getString(key) == 'done') return false;
      await prefs.setString(key, 'done');
    } catch (_) {}
    return true;
  }
}
