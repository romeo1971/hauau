import 'package:flutter/foundation.dart' show kIsWeb;

import '../web/web_helpers.dart' as web;
import '../widgets/campaign_entry.dart' show promotion;
import 'owner_start_session.dart';

final _pendingRoles = <OwnerLogin, Future<bool>>{};

// Only the startup picture uses this hint. The server selects the destination.
String _memberStartKey(OwnerLogin owner) =>
    'hauau.memberStart.${owner.project}';
String _memberSession(OwnerLogin owner) => '${owner.uid}.${owner.login}';

bool canPreviewMemberHome(OwnerLogin owner) {
  if (owner.login == null) return false;
  final mode = adminUserView(owner);
  return mode == '1' ||
      mode == 'create' ||
      web.getSessionStorage(_memberStartKey(owner)) == _memberSession(owner);
}

Future<bool> serverAdminRole() {
  final owner = currentOwnerLogin();
  if (owner == null) return Future.value(false);
  return _pendingRoles.putIfAbsent(owner, () async {
    try {
      final result = await promotion('role');
      if (currentOwnerLogin() != owner) return false;
      final admin = switch (result['role']) {
        'principal' || 'admin' => true,
        'none' => false,
        _ => throw const FormatException('Unrecognized account role'),
      };
      if (kIsWeb) {
        if (admin || owner.login == null) {
          web.removeSessionStorage(_memberStartKey(owner));
        } else {
          web.setSessionStorage(_memberStartKey(owner), _memberSession(owner));
        }
      }
      return admin;
    } finally {
      _pendingRoles.remove(owner);
    }
  });
}

String _userViewKey(OwnerLogin owner) =>
    'hauau.userView.${owner.project}.${owner.uid}.${(owner.login ?? 0) ~/ 1000}';

OwnerLogin? _nativeUserView;

String? adminUserView(OwnerLogin owner) => kIsWeb
    ? web.getSessionStorage(_userViewKey(owner))
    : _nativeUserView == owner
    ? '1'
    : null;

void setAdminUserView(OwnerLogin owner, String mode) {
  if (kIsWeb) {
    web.setSessionStorage(_userViewKey(owner), mode);
  } else {
    _nativeUserView = owner;
  }
}

void clearAdminUserView(OwnerLogin owner) {
  if (kIsWeb) {
    web.removeSessionStorage(_userViewKey(owner));
  } else if (_nativeUserView == owner) {
    _nativeUserView = null;
  }
}

Future<void> openAdminPage(
  OwnerLogin owner, {
  required String language,
  bool verifyEmail = false,
}) async {
  if (kIsWeb) {
    web.replaceWithAdminPage(language: language, verifyEmail: verifyEmail);
  } else {
    await web.openNewTab(
      Uri.https('${owner.project}.web.app', '/kampagnen-admin.html', {
        'lang': language,
        if (verifyEmail) 'verify': '1',
      }).toString(),
    );
  }
}
