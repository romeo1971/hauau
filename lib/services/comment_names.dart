import 'package:cloud_functions/cloud_functions.dart';
import 'account_profile_documents.dart';

// Only reads may be repeated here. A rejected request (e.g. invalid-argument)
// will not improve by sending the same payload again.
Duration? commentReadDelay(Object error, int attempt) {
  if (!AccountProfileDocuments.isTransientError(error)) return null;
  return switch (attempt) {
    0 => const Duration(milliseconds: 500),
    1 => const Duration(seconds: 2),
    _ => null,
  };
}

Future<Map> _requestNames(Map<String, dynamic> input) async {
  final reply = await FirebaseFunctions.instance
      .httpsCallable('avatarCommunity')
      .call(input);
  return reply.data['names'] as Map;
}

/// One authorized discussion. No user IDs or historical names are supplied
/// by the client. The callable resolves both ends of a reply in one batch.
Future<Map> visibleCommentNames(
  Map<String, dynamic> scope,
  List<String> ids, {
  required bool Function(String id) isVisible,
  Iterable<String> candidates = const [],
  Future<Map> Function(Map<String, dynamic>) request = _requestNames,
}) async {
  var pending = ids;
  for (var attempt = 0; ; attempt++) {
    try {
      return await request({
        ...scope,
        'action': 'visibleNames',
        'ids': pending,
        if (candidates.isNotEmpty) 'candidates': candidates.take(120).toList(),
      });
    } on FirebaseFunctionsException catch (error) {
      final delay = commentReadDelay(error, attempt);
      if (delay == null) rethrow;
      await Future<void>.delayed(delay);
      pending = pending.where(isVisible).toList();
      if (pending.isEmpty) return const {};
    }
  }
}
