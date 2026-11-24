import 'dart:convert';
import 'dart:io';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:http/http.dart' as http;
import 'package:path_provider/path_provider.dart';
import 'env_service.dart';

class ElevenLabsService {
  static Future<String?> generateSpeech(String text) async {
    try {
      final token = await FirebaseAuth.instance.currentUser?.getIdToken();
      if (token == null) return null;
      final response = await http.post(
        Uri.parse('${EnvService.cloudFunctionsBaseUrl()}/testTTS'),
        headers: {
          'Authorization': 'Bearer $token',
          'Content-Type': 'application/json',
        },
        body: jsonEncode({
          'text': text,
          'voiceId': 'pNInz6obpgDQGcFmaJgB',
          'stability': 0.4,
          'similarity': 0.75,
        }),
      );
      if (response.statusCode != 200) return null;
      final dir = await getTemporaryDirectory();
      final extension =
          response.headers['content-type']?.contains('mpeg') == true
          ? 'mp3'
          : 'wav';
      final file = File(
        '${dir.path}/tts_${DateTime.now().microsecondsSinceEpoch}.$extension',
      );
      await file.writeAsBytes(response.bodyBytes);
      return file.path;
    } catch (_) {
      return null;
    }
  }

  static Future<List<Map<String, dynamic>>?> getVoices() async {
    try {
      final result = await FirebaseFunctions.instance
          .httpsCallable('listAvatarVoices')
          .call();
      final data = jsonDecode(jsonEncode(result.data)) as Map;
      return List<Map<String, dynamic>>.from(data['voices'] as List);
    } catch (_) {
      return null;
    }
  }
}
