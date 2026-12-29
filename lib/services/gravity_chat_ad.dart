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
    required this.headers,
  }) : _body = {'turnId': turnId, 'userId': uid, 'avatarId': avatar} {
    _pending = _request();
  }

  final String turnId;
  final Map<String, String> headers;
  final Map<String, String> _body;
  late final Future<http.Response?> _pending;

  Future<http.Response?> _request({String action = 'reserve'}) async {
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
          .post(
            uri,
            headers: headers,
            body: jsonEncode({..._body, 'action': action}),
          )
          .timeout(const Duration(seconds: 15));
    } on Exception {
      return null;
    }
  }

  Future<Map<String, dynamic>> call(Map<String, dynamic> data) async {
    if (data['turnId'] != turnId) return {};
    if (data['action'] == 'displayed') {
      if (data['ticket'] == turnId) await _request(action: 'displayed');
      return {};
    }
    if (data['action'] != 'reserve') return {};
    var response = await _pending;
    // The ad request may have arrived before the server committed the chat turn.
    // The banner is mounted only after the answer, so one retry now is sufficient.
    if (response?.statusCode == 202) response = await _request();
    if (response == null || response.statusCode != 200) return {};
    final result = jsonDecode(response.body) as Map<String, dynamic>;
    final creative = result['creative'];
    if (creative is! Map || creative['headline'] is! String) return {};
    return {'creative': preview(creative), 'ticket': turnId};
  }

  // Older backends returned tracking links. Only a separate, direct
  // destination may be opened by a deliberate tap in the test banner.
  static Map<String, dynamic> preview(Map<dynamic, dynamic> creative) {
    final raw = creative['destination'];
    final destination = raw is String ? Uri.tryParse(raw) : null;
    return {
      for (final key in ['headline', 'description', 'cta', 'brand'])
        key: creative[key] is String ? creative[key] : '',
      if (destination != null &&
          destination.scheme == 'https' &&
          destination.host.isNotEmpty &&
          destination.userInfo.isEmpty &&
          !destination.hasQuery &&
          !destination.hasFragment)
        'clickUrl': destination.toString(),
    };
  }
}
