import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:crypto/crypto.dart' show sha256;
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

typedef PendingChatTurn = ({String id, Future<void> Function() acknowledge});

/// One pending receipt per message in the current authorized conversation.
class PendingChatTurns {
  PendingChatTurns({this.storage = SharedPreferences.getInstance});
  final Future<SharedPreferences> Function() storage;
  final Map<String, String> _pending = {};
  final Map<String, String> _unremoved = {};

  bool contains(String id) => _pending.containsValue(id);

  bool _readingFinal = false;
  bool get readingFinal => _readingFinal;

  // Both backends commit the answer and count together. Only read the
  // matching message after a lost response, never submit a sixth turn.
  Future<String?> recoverFinal({
    required int answers,
    required PendingChatTurn turn,
    required bool Function() current,
    required Future<String?> Function(String id) read,
  }) async {
    if (answers != 5 || _readingFinal || !contains(turn.id) || !current()) {
      return null;
    }
    _readingFinal = true;
    try {
      final answer = (await read('a-${turn.id}'))?.trim();
      if (answer == null ||
          answer.isEmpty ||
          !current() ||
          !contains(turn.id)) {
        return null;
      }
      await turn.acknowledge();
      return current() ? answer : null;
    } finally {
      _readingFinal = false;
    }
  }

  Future<PendingChatTurn?> reserve({
    required String project,
    required String uid,
    required int? login,
    required String avatar,
    required String circle,
    required String revision,
    required String text,
    required String Function() create,
    required bool Function() current,
  }) async {
    if (!current()) return null;
    final scope =
        'hauau.pendingChatTurn.${jsonEncode([project, uid, avatar, circle, revision])}';
    final prefix = '$scope.$login.';
    final key = '$prefix${sha256.convert(utf8.encode(text))}';
    SharedPreferences? prefs;
    String? saved;
    if (login != null) {
      try {
        prefs = await storage();
        if (!current()) return null;
        // The old single slot had no login binding.
        for (final old in prefs.getKeys().where(
          (k) =>
              k == scope || (k.startsWith('$scope.') && !k.startsWith(prefix)),
        )) {
          if (!current()) return null;
          await prefs.remove(old);
        }
        final value = prefs.getString(key);
        if (value != null &&
            value != _unremoved[key] &&
            RegExp(r'^[A-Za-z0-9_-]{16,80}$').hasMatch(value)) {
          saved = value;
        }
      } catch (_) {
        // Private browsing may disable persistent storage.
      }
    }
    if (!current()) return null;
    final id = _pending[key] ??= saved ?? create();
    try {
      if (await prefs?.setString(key, id) == true) _unremoved.remove(key);
    } catch (_) {
      // The in-memory receipt remains authoritative.
    }
    if (!current()) return null;
    Future<void> acknowledge() async {
      if (_pending[key] != id) return;
      _pending.remove(key);
      if (login == null) return;
      _unremoved[key] = id;
      try {
        final store = prefs ?? await storage();
        if (store.getString(key) == id &&
            await store.remove(key) &&
            _unremoved[key] == id) {
          _unremoved.remove(key);
        }
      } catch (_) {
        // Never replay a known committed ID if storage recovers later.
      }
    }

    return (id: id, acknowledge: acknowledge);
  }
}

Uint8List replyAudioBytes(http.Response response) {
  if (response.statusCode != 200) throw StateError('Speech unavailable');
  final contentType = response.headers['content-type']?.toLowerCase();
  final Uint8List bytes;
  if (contentType?.startsWith('audio/') == true) {
    bytes = response.bodyBytes;
  } else {
    final payload = jsonDecode(response.body);
    if (payload is! Map || payload['audio_b64'] is! String) {
      throw const FormatException('Missing speech audio');
    }
    bytes = base64Decode(payload['audio_b64'] as String);
  }
  if (bytes.isEmpty) throw const FormatException('Missing speech audio');
  return bytes;
}

Future<void> playAvatarReply({
  required bool Function() enabled,
  required bool Function() current,
  required bool serverConfirmed,
  required bool deliveryUnknown,
  required void Function() reportUnconfirmed,
  required Future<void> Function()? stream,
  required Future<void> Function() audio,
}) async {
  if (!current() || !enabled() || serverConfirmed) return;
  if (deliveryUnknown) {
    reportUnconfirmed();
    return;
  }
  if (stream != null) {
    try {
      await stream();
      return;
    } catch (_) {
      // Streaming may already have consumed this turn's one audio grant.
      // A fresh TTS request cannot replay a partial or unconfirmed stream.
      if (current() && enabled()) reportUnconfirmed();
      return;
    }
  }
  if (current() && enabled()) await audio();
}

class ChatTurnRemoved implements Exception {}

/// Both servers claim the same Firestore turn before generating an answer.
Future<Map<String, dynamic>> submitAvatarChatTurn({
  required Future<http.Response> Function(bool usePython) post,
  required bool Function() stillAuthorized,
  required bool hasPythonBackend,
  Future<void> Function()? onRemoved,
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
    if (response.statusCode == 410) {
      // Only a terminal receipt from the chat backend retires this ID.
      final body = jsonDecode(response.body);
      final reason = body is Map ? body[python ? 'detail' : 'error'] : null;
      if (reason == 'Question removed' || reason == 'Answer removed') {
        await onRemoved?.call();
        throw ChatTurnRemoved();
      }
    }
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
