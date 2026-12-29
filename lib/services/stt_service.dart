import 'dart:convert';
import 'dart:io';

import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import 'env_service.dart';

class SttService {
  final String avatarId, circleId, revision;
  const SttService(this.avatarId, this.circleId, this.revision);

  Future<String?> transcribeFile(
    File audioFile, {
    required bool Function() current,
  }) async {
    if (!current()) return null;
    return _transcribe(await audioFile.readAsBytes(), 'audio/wav', current);
  }

  Future<String?> transcribeWebBlob(
    Uint8List audioBytes, {
    String? filename,
    required bool Function() current,
  }) => _transcribe(audioBytes, 'audio/webm', current);

  Future<String?> _transcribe(
    Uint8List audio,
    String contentType,
    bool Function() current,
  ) async {
    if (!current() || audio.isEmpty || avatarId.isEmpty) return null;
    final token = await FirebaseAuth.instance.currentUser?.getIdToken();
    if (token == null || !current()) return null;
    final response = await http
        .post(
          Uri.parse(
            '${EnvService.cloudFunctionsBaseUrl()}/transcribeAvatarAudio',
          ),
          headers: {
            'Authorization': 'Bearer $token',
            'Content-Type': contentType,
            'X-Hauau-Chat': Uri.encodeComponent(
              jsonEncode([avatarId, circleId, revision]),
            ),
          },
          body: audio,
        )
        .timeout(const Duration(seconds: 120));
    if (response.statusCode != 200 || !current()) return null;
    final data = jsonDecode(utf8.decode(response.bodyBytes)) as Map;
    return (data['text'] as String?)?.trim();
  }
}
