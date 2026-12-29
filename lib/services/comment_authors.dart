import 'package:cloud_functions/cloud_functions.dart';
import 'owner_start_session.dart';

/// Private choices for one discussion and login. The server verifies ownership
/// again on send. Only the chosen ID goes into the private comment receipt.
class CommentAuthors {
  final _login = currentOwnerLogin();
  Future<void>? _pending;
  List<Map<String, String>>? items;
  String? selected;
  bool failed = false;

  bool get ready => items != null && (items!.length < 2 || selected != null);

  Future<void> load(Map<String, dynamic> scope) =>
      _pending ??= _read(scope).whenComplete(() => _pending = null);

  Future<void> _read(Map<String, dynamic> scope) async {
    if (items != null) return;
    final choices = <Map<String, String>>[];
    String? after;
    try {
      do {
        if (_login == null || currentOwnerLogin() != _login) return;
        final response = await FirebaseFunctions.instance
            .httpsCallable('avatarCommunity')
            .call({...scope, 'action': 'commentAuthors', 'after': ?after});
        if (currentOwnerLogin() != _login) return;
        final data = response.data as Map;
        for (final item in data['items'] as List) {
          choices.add({
            'id': item['id'] as String,
            'name': item['name'] as String,
          });
        }
        after = data['next'] as String?;
      } while (after != null);
      final seen = <String>{};
      final duplicates = <String>{
        for (final item in choices)
          if (!seen.add(item['name']!)) item['name']!,
      };
      for (final item in choices) {
        if (duplicates.contains(item['name'])) {
          item['name'] = "${item['name']} · ${item['id']}";
        }
      }
      items = choices;
      selected = choices.length == 1 ? choices.single['id'] : null;
      failed = false;
    } catch (_) {
      failed = true;
    }
  }
}
