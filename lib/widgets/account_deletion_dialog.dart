import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../services/auth_service.dart';
import '../services/localization_service.dart';
import '../services/owner_start_session.dart' show OwnerLogin, ownerLoginFor;
import '../web/web_helpers.dart' as web;

/// Verification is valid only in this dialog, for the exact opening login.
class AccountDeletionDialog extends StatefulWidget {
  const AccountDeletionDialog({
    super.key,
    required this.auth,
    required this.owner,
    required this.email,
  });

  final FirebaseAuth auth;
  final OwnerLogin owner;
  final String email;

  @override
  State<AccountDeletionDialog> createState() => _AccountDeletionDialogState();
}

class _AccountDeletionDialogState extends State<AccountDeletionDialog> {
  late final _changes = widget.auth.authStateChanges();
  late OwnerLogin _owner = widget.owner;
  final _selection = web.BrowserTextSelection();
  final _password = TextEditingController();
  bool _matches = false;
  bool _verified = false;
  bool _verifying = false;
  bool _deleting = false;
  String? _errorKey;

  bool get _busy => _verifying || _deleting;
  bool get _current =>
      ownerLoginFor(widget.auth.currentUser, widget.auth) == _owner &&
      widget.auth.currentUser?.email?.trim() == widget.email;

  @override
  void dispose() {
    _password.clear();
    _password.dispose();
    _selection.update(null);
    super.dispose();
  }

  Future<void> _verify(DeletionMethod method) async {
    final route = ModalRoute.of(context)!;
    if (_busy || _verified || !_matches || !_current || !route.isCurrent) {
      return;
    }
    if (method == DeletionMethod.password && _password.text.isEmpty) return;
    FocusScope.of(context).unfocus();
    _selection.update(null);
    setState(() {
      _verifying = true;
      _errorKey = null;
    });
    String? failure;
    try {
      final work = AuthService().confirmAccountDeletion(
        expected: _owner,
        email: widget.email,
        method: method,
        password: method == DeletionMethod.password ? _password.text : null,
      );
      _password.clear();
      _owner = await work;
    } catch (error) {
      failure = switch (error) {
        FirebaseException(code: 'wrong-password' || 'invalid-credential')
            when method == DeletionMethod.password =>
          'auth.errorWrongPassword',
        FirebaseException(
          code: 'popup-closed-by-user' || 'cancelled-popup-request',
        ) =>
          'auth.errorPopupClosed',
        FirebaseException(code: 'too-many-requests') =>
          'auth.errorTooManyRequests',
        FirebaseException(code: 'network-request-failed') =>
          'auth.errorNetworkFailed',
        _ => 'profile.deleteVerifyFailed',
      };
    }
    if (!mounted || !route.isActive) return;
    if (!_current) {
      Navigator.of(context).removeRoute(route);
      return;
    }
    setState(() {
      _verifying = false;
      _verified = failure == null && route.isCurrent;
      _errorKey = failure;
    });
  }

  Future<void> _submit() async {
    final route = ModalRoute.of(context)!;
    if (_busy || !_verified || !_matches || !_current || !route.isCurrent) {
      return;
    }
    final navigator = Navigator.of(context);
    final messenger = ScaffoldMessenger.of(context);
    final success = context.read<LocalizationService>().t(
      'profile.deleteStarted',
    );
    final auth = widget.auth;
    setState(() {
      _deleting = true;
      _errorKey = null;
    });
    try {
      await AuthService().deleteUserAccount(
        expected: _owner,
        email: widget.email,
      );
    } catch (error) {
      if (!mounted || !route.isActive) return;
      if (!_current) {
        navigator.removeRoute(route);
        return;
      }
      setState(() {
        _deleting = false;
        _errorKey = switch (error) {
          FirebaseAuthException(code: 'deletion-server-update') =>
            'profile.deleteServerUpdate',
          FirebaseException(
            code: 'requires-recent-login' ||
                'unauthenticated' ||
                'user-token-expired' ||
                'invalid-user-token',
          ) =>
            'profile.deleteLogin',
          FirebaseException(
            code: 'active-credit-subscription' ||
                'active-storage-subscription' ||
                'failed-precondition' ||
                'permission-denied',
          ) =>
            'profile.deleteBlocked',
          FirebaseException(code: 'user-mismatch') =>
            'transactions.accountChanged',
          _ => 'profile.deleteFailed',
        };
        if (_errorKey == 'profile.deleteLogin') _verified = false;
      });
      return;
    }
    if (!navigator.mounted || auth.currentUser != null) return;
    navigator.pushNamedAndRemoveUntil('/', (_) => false);
    if (messenger.mounted) {
      messenger.showSnackBar(SnackBar(content: Text(success)));
    }
  }

  @override
  Widget build(BuildContext context) {
    final strings = context.watch<LocalizationService>();
    return StreamBuilder<User?>(
      stream: _changes,
      builder: (context, _) {
        final route = ModalRoute.of(context)!;
        final user = widget.auth.currentUser;
        if (!_current && !(_deleting && user == null)) {
          WidgetsBinding.instance.addPostFrameCallback((_) {
            if (context.mounted && route.isActive && !_current) {
              Navigator.of(context).removeRoute(route);
            }
          });
          return const SizedBox.shrink();
        }
        final password = user != null && DeletionMethod.password.linkedTo(user);
        final google = user != null && DeletionMethod.google.linkedTo(user);
        return PopScope(
          canPop: !_busy,
          child: SelectionArea(
            onSelectionChanged: (value) =>
                _selection.update(route.isCurrent ? value?.plainText : null),
            child: AlertDialog(
              scrollable: true,
              insetPadding: const EdgeInsets.symmetric(
                horizontal: 16,
                vertical: 20,
              ),
              title: Text(strings.t('profile.deleteAccount')),
              content: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(strings.t('profile.deleteWarning')),
                  const SizedBox(height: 16),
                  Text(strings.t('profile.deleteEmail')),
                  const SizedBox(height: 6),
                  Text(
                    widget.email,
                    textDirection: TextDirection.ltr,
                    style: const TextStyle(fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    key: const ValueKey('deleteEmail'),
                    enabled: !_busy,
                    readOnly: _verified,
                    onTap: () => _selection.update(null),
                    textDirection: TextDirection.ltr,
                    keyboardType: TextInputType.emailAddress,
                    autocorrect: false,
                    enableSuggestions: false,
                    autofillHints: null,
                    decoration: InputDecoration(
                      labelText: strings.t('auth.email'),
                      border: const OutlineInputBorder(),
                    ),
                    onChanged: (value) => setState(() {
                      _matches =
                          widget.email.toLowerCase() ==
                          value.trim().toLowerCase();
                      if (!_matches) _password.clear();
                      _errorKey = null;
                    }),
                  ),
                  const SizedBox(height: 12),
                  if (_verified)
                    Semantics(
                      liveRegion: true,
                      child: Text(strings.t('profile.deleteVerified')),
                    )
                  else if (!password && !google)
                    Text(strings.t('profile.deleteVerifyUnavailable'))
                  else ...[
                    Text(strings.t('profile.deleteVerify')),
                    if (password) ...[
                      const SizedBox(height: 12),
                      SelectionContainer.disabled(
                        child: TextField(
                          key: const ValueKey('deletePassword'),
                          controller: _password,
                          enabled: !_busy,
                          obscureText: true,
                          textDirection: TextDirection.ltr,
                          autocorrect: false,
                          enableSuggestions: false,
                          autofillHints: null,
                          onTap: () => _selection.update(null),
                          onChanged: (_) => setState(() => _errorKey = null),
                          onSubmitted: (_) => _verify(DeletionMethod.password),
                          decoration: InputDecoration(
                            labelText: strings.t('auth.password'),
                            border: const OutlineInputBorder(),
                          ),
                        ),
                      ),
                      OutlinedButton(
                        onPressed: _busy || !_matches || _password.text.isEmpty
                            ? null
                            : () => _verify(DeletionMethod.password),
                        child: Text(
                          strings.t('profile.deleteVerifyPassword'),
                          textAlign: TextAlign.center,
                        ),
                      ),
                    ],
                    if (google)
                      OutlinedButton(
                        onPressed: _busy || !_matches
                            ? null
                            : () => _verify(DeletionMethod.google),
                        child: Text(
                          strings.t('profile.deleteVerifyGoogle'),
                          textAlign: TextAlign.center,
                        ),
                      ),
                    if (_verifying) const LinearProgressIndicator(),
                  ],
                  if (_errorKey case final key?) ...[
                    const SizedBox(height: 12),
                    Semantics(
                      liveRegion: true,
                      child: Text(
                        strings.t(key),
                        style: TextStyle(
                          color: Theme.of(context).colorScheme.error,
                        ),
                      ),
                    ),
                  ],
                ],
              ),
              actions: [
                TextButton(
                  onPressed: _busy ? null : () => Navigator.of(context).pop(),
                  child: Text(strings.t('buttons.cancel')),
                ),
                FilledButton(
                  style: FilledButton.styleFrom(
                    backgroundColor: Colors.red.shade800,
                    foregroundColor: Colors.white,
                  ),
                  onPressed: _busy || !_matches || !_verified ? null : _submit,
                  child: Text(
                    strings.t(
                      _deleting
                          ? 'campaignAdmin.deleting'
                          : 'campaignAdmin.erase',
                    ),
                    textAlign: TextAlign.center,
                  ),
                ),
              ],
            ),
          ),
        );
      },
    );
  }
}
