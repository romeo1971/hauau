import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/foundation.dart'
    show defaultTargetPlatform, kIsWeb, TargetPlatform;
import 'package:flutter_dotenv/flutter_dotenv.dart';
import '../config.dart';

class EnvService {
  EnvService._();

  static String _safeEnv(String key) {
    try {
      if (dotenv.isInitialized) {
        return (dotenv.env[key] ?? '').trim();
      }
    } catch (_) {}
    return '';
  }

  // All HTTP backend overrides pass through this check, including Dart defines.
  static String configuredBase(List<String> candidates) {
    for (final value in candidates) {
      final uri = Uri.tryParse(value.trim());
      if (uri == null ||
          !uri.hasAuthority ||
          (uri.scheme != 'https' && uri.scheme != 'http')) {
        continue;
      }
      final host = uri.host.toLowerCase().replaceFirst(RegExp(r'\.$'), '');
      if (host == 'sunriza26-app.onrender.com') continue;
      if (host.endsWith('.cloudfunctions.net') &&
          !host.endsWith(
            '-${Firebase.app().options.projectId}.cloudfunctions.net',
          )) {
        continue;
      }
      final local =
          !kIsWeb &&
          defaultTargetPlatform == TargetPlatform.android &&
          (host == 'localhost' || host == '127.0.0.1');
      return (local ? uri.replace(host: '10.0.2.2') : uri)
          .toString()
          .replaceFirst(RegExp(r'/+$'), '');
    }
    return '';
  }

  static String _base(List<String> candidates, String Function() fallback) {
    final base = configuredBase(candidates);
    return base.isEmpty ? fallback() : base;
  }

  static List<String> get _lan => [
    const String.fromEnvironment('LAN_BASE_URL'),
    _safeEnv('LAN_BASE_URL'),
  ];

  static String memoryApiBaseUrl() => _base([
    const String.fromEnvironment('MEMORY_API_BASE_URL'),
    _safeEnv('MEMORY_API_BASE_URL'),
    ..._lan,
  ], cloudFunctionsBaseUrl);

  static String pineconeApiBaseUrl() => _base([
    const String.fromEnvironment('PINECONE_API_BASE_URL'),
    _safeEnv('PINECONE_API_BASE_URL'),
    ..._lan,
  ], cloudFunctionsBaseUrl);

  static String ttsApiBaseUrl() => _base([
    _safeEnv('TTS_API_BASE_URL'),
    _safeEnv('ELEVENLABS_API_BASE_URL'),
    const String.fromEnvironment('TTS_API_BASE_URL'),
    const String.fromEnvironment('ELEVENLABS_API_BASE_URL'),
  ], memoryApiBaseUrl);

  static String cloudFunctionsBaseUrl() => _base([
    const String.fromEnvironment('CLOUDFUNCTIONS_BASE_URL'),
    _safeEnv('CLOUDFUNCTIONS_BASE_URL'),
  ], () => AppConfig.backendUrl);

  static Uri avatarChatEndpoint() {
    const port = int.fromEnvironment('HAUAU_CHAT_LOCAL_PORT');
    if (kIsWeb &&
        port > 0 &&
        ['localhost', '127.0.0.1'].contains(Uri.base.host)) {
      return Uri(
        scheme: 'http',
        host: Uri.base.host,
        port: port,
        path: '/avatarChat',
      );
    }
    return Uri.parse('${cloudFunctionsBaseUrl()}/avatarChat');
  }

  static bool ttsIsCloudFunctions(String baseUrl) =>
      Uri.tryParse(baseUrl)?.host.endsWith('.cloudfunctions.net') ?? false;

  static String ttsEndpointPath(String baseUrl) =>
      ttsIsCloudFunctions(baseUrl) ? '/testTTS' : '/avatar/tts';

  static String livekitApiBaseUrl() => _base([
    const String.fromEnvironment('LIVEKIT_API_BASE_URL'),
    const String.fromEnvironment('ORCHESTRATOR_API_BASE_URL'),
    _safeEnv('LIVEKIT_API_BASE_URL'),
    _safeEnv('ORCHESTRATOR_API_BASE_URL'),
  ], memoryApiBaseUrl);

  // Feature-Flags für Orchestrator
  static bool orchestratorEnabled() {
    final v = _safeEnv('ORCHESTRATOR_ENABLED');
    if (v.isEmpty) return true; // Default: an
    return !(v == '0' || v.toLowerCase() == 'false');
  }

  static bool orchestratorWarmupEnabled() {
    final v = _safeEnv('ORCHESTRATOR_WARMUP');
    if (v.isEmpty) return true; // Default: an
    return !(v == '0' || v.toLowerCase() == 'false');
  }
}
