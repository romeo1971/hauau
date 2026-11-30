import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

Future<void> playAvatarReply({
  required bool Function() enabled,
  required bool Function() current,
  required bool serverConfirmed,
  required bool deliveryUnknown,
  required void Function() offerManualPlayback,
  required Future<void> Function()? stream,
  required Future<void> Function() audio,
}) async {
  if (!current() || !enabled() || serverConfirmed) return;
  if (deliveryUnknown) {
    offerManualPlayback();
    return;
  }
  if (stream != null) {
    try {
      await stream();
      return;
    } catch (_) {
      // The streaming request may have reached the provider before failing.
      if (current() && enabled()) offerManualPlayback();
      return;
    }
  }
  if (current() && enabled()) await audio();
}

/// Both servers claim the same Firestore turn before generating an answer.
Future<Map<String, dynamic>> submitAvatarChatTurn({
  required Future<http.Response> Function(bool usePython) post,
  required bool Function() stillAuthorized,
  required bool hasPythonBackend,
  Duration budget = const Duration(seconds: 90),
  Duration requestTimeout = const Duration(seconds: 60),
  Duration pollInterval = const Duration(seconds: 2),
}) async {
  final elapsed = Stopwatch()..start();
  var python = false;
  while (elapsed.elapsed < budget && stillAuthorized()) {
    final remaining = budget - elapsed.elapsed;
    late http.Response response;
    try {
      response = await post(
        python,
      ).timeout(remaining < requestTimeout ? remaining : requestTimeout);
    } on Exception {
      if (python || !hasPythonBackend) rethrow;
      python = true;
      continue;
    }
    if (!stillAuthorized()) throw StateError('Chat session changed');
    if (response.statusCode == 202) {
      final left = budget - elapsed.elapsed;
      if (left <= pollInterval) break;
      await Future<void>.delayed(pollInterval);
      continue;
    }
    if (response.statusCode == 200) {
      final value = jsonDecode(response.body) as Map<String, dynamic>;
      if (value['answer'] is String &&
          (value['answer'] as String).trim().isNotEmpty) {
        return value;
      }
      throw const FormatException('Missing chat answer');
    }
    if (hasPythonBackend &&
        !python &&
        (response.statusCode == 404 || response.statusCode >= 500)) {
      python = true;
      continue;
    }
    throw StateError('Chat HTTP ${response.statusCode}');
  }
  throw TimeoutException('Chat response pending');
}
