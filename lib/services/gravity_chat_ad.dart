import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import 'env_service.dart';

/// One test placement in the web chat. The request starts alongside the answer.
class GravityChatAdTurn {
  static const enabled =
      kIsWeb && bool.fromEnvironment('HAUAU_GRAVITY_TEST_ADS');
  static const _localPort = int.fromEnvironment('HAUAU_GRAVITY_LOCAL_PORT');

  GravityChatAdTurn({
    required this.turnId,
    required String uid,
    required String avatar,
    required String locale,
    required this.headers,
  }) : _body = jsonEncode({
         'turnId': turnId,
         'userId': uid,
         'avatarId': avatar,
         'locale': locale,
         'timezone': DateTime.now().timeZoneName,
       }) {
    _pending = _request();
  }

  final String turnId;
  final Map<String, String> headers;
  final String _body;
  late final Future<http.Response?> _pending;
  Uri? _impression;

  Future<http.Response?> _request() async {
    try {
      final local =
          _localPort > 0 && ['localhost', '127.0.0.1'].contains(Uri.base.host);
      final uri = local
          ? Uri(
              scheme: 'http',
              host: Uri.base.host,
              port: _localPort,
              path: '/gravityChatAd',
            )
          : Uri.parse('${EnvService.cloudFunctionsBaseUrl()}/gravityChatAd');
      return await http
          .post(uri, headers: headers, body: _body)
          .timeout(const Duration(seconds: 15));
    } on Exception {
      return null;
    }
  }

  Future<Map<String, dynamic>> call(Map<String, dynamic> data) async {
    if (data['turnId'] != turnId) return {};
    if (data['action'] == 'displayed') {
      final url = _impression;
      _impression = null;
      if (url != null) {
        try {
          await http.get(url).timeout(const Duration(seconds: 5));
        } on Exception {
          // A tracking pixel can be delivered even if the browser blocks reading its response.
        }
      }
      return {};
    }
    if (data['action'] != 'reserve') return {};
    var response = await _pending;
    // The ad request may have arrived before the server committed the chat turn.
    // The banner is mounted only after the answer, so one retry now is sufficient.
    if (response?.statusCode == 202) response = await _request();
    if (response == null || response.statusCode != 200) return {};
    final result = jsonDecode(response.body) as Map<String, dynamic>;
    if (result['creative'] is! Map || result['impressionUrl'] is! String) {
      return {};
    }
    _impression = Uri.parse(result['impressionUrl'] as String);
    return {'creative': result['creative'], 'ticket': turnId};
  }
}
