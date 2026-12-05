import 'package:cloud_functions/cloud_functions.dart';
import 'owner_start_session.dart';

// A new login gets a fresh migration check. Balances themselves stay live.
class GhostCreditService {
  static OwnerLogin? _owner;
  static Future<String>? _ready;
  static Future<String> prepare(String uid) {
    final login = currentOwnerLogin();
    if (login == null || login.uid != uid) {
      return Future.error(StateError('Session changed'));
    }
    if (login != _owner) {
      _owner = login;
      _ready = null;
    }
    return _ready ??= FirebaseFunctions.instance
        .httpsCallable('ghostCreditOverview')
        .call()
        .then((r) {
          if (currentOwnerLogin() != login) throw StateError('Session changed');
          return r.data['status'] as String;
        })
        .catchError((Object e) {
          if (_owner == login) _ready = null;
          throw e;
        });
  }
}
