import 'dart:async';
import 'user_service.dart';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

class LanguageService extends ChangeNotifier {
  LanguageService({this.initialLanguageCode})
    : _languageCode = initialLanguageCode {
    _sub = FirebaseAuth.instance.authStateChanges().listen(_loadForAccount);
  }

  final String? initialLanguageCode;
  StreamSubscription<User?>? _sub;
  StreamSubscription<DocumentSnapshot<Map<String, dynamic>>>? _profile;
  String? _languageCode;
  int _accountRevision = 0;
  int _selectionRevision = 0;
  bool _savingSelection = false;
  Future<void> _saveSelection = Future.value();
  bool _isReady = false;

  String? get languageCode => _languageCode;
  String? get accountUid => FirebaseAuth.instance.currentUser?.uid;
  bool get isReady => _isReady;

  String _preferenceKey(User? user) => user == null
      ? 'language_code'
      : 'language_code.${FirebaseAuth.instance.app.options.projectId}.${user.uid}';

  void _showLanguage(String? code) {
    if (_isReady && _languageCode == code) return;
    _languageCode = code;
    _isReady = true;
    notifyListeners();
  }

  Future<void> setLanguage(String code, {VoidCallback? onSaveError}) {
    final user = FirebaseAuth.instance.currentUser;
    final selection = ++_selectionRevision;
    _savingSelection = true;
    _showLanguage(code);
    bool current() =>
        selection == _selectionRevision &&
        FirebaseAuth.instance.currentUser?.uid == user?.uid;
    // Preserve the order of rapid selections even if a transaction retries.
    return _saveSelection = _saveSelection.then((_) async {
      if (!current()) return;
      try {
        final prefs = await SharedPreferences.getInstance();
        if (current()) await prefs.setString(_preferenceKey(user), code);
      } catch (_) {}
      if (user != null && current()) {
        try {
          await UserService().upsertCurrentUserProfile(
            user: user,
            language: code,
          );
        } catch (_) {
          if (current()) onSaveError?.call();
        }
      }
      if (current()) _savingSelection = false;
    });
  }

  Future<void> _loadForAccount(User? user) async {
    final account = ++_accountRevision;
    ++_selectionRevision;
    _savingSelection = false;
    unawaited(_profile?.cancel());
    _profile = null;
    _isReady = false;
    _languageCode = initialLanguageCode;
    notifyListeners();
    bool current() =>
        account == _accountRevision &&
        FirebaseAuth.instance.currentUser?.uid == user?.uid;
    SharedPreferences? prefs;
    try {
      prefs = await SharedPreferences.getInstance();
    } catch (_) {}
    if (!current()) return;
    final key = _preferenceKey(user);
    final cached = prefs?.getString(key)?.trim();
    final hasSavedLanguage = cached != null && cached.isNotEmpty;
    final selection = _selectionRevision;
    final fallback = prefs?.getString('language_code') ?? initialLanguageCode;
    if (!_savingSelection) {
      _showLanguage(hasSavedLanguage ? cached : fallback);
    }
    if (user == null) return;
    _profile = FirebaseFirestore.instance
        .collection('users')
        .doc(user.uid)
        .snapshots(includeMetadataChanges: true)
        .listen(
          (snapshot) async {
            if (!current() ||
                _savingSelection ||
                snapshot.metadata.hasPendingWrites) {
              return;
            }
            final raw = snapshot.data()?['language'];
            final code = raw is String ? raw.trim() : null;
            if (snapshot.metadata.isFromCache) {
              if (!hasSavedLanguage &&
                  selection == _selectionRevision &&
                  code != null &&
                  code.isNotEmpty) {
                _showLanguage(code);
              }
              return;
            }
            final language = code == null || code.isEmpty ? fallback : code;
            _showLanguage(language);
            try {
              if (language != null && prefs?.getString(key) != language) {
                await prefs?.setString(key, language);
              }
            } catch (_) {}
          },
          onError: (Object _) {
            if (current() && !_isReady) _showLanguage(fallback);
          },
        );
  }

  @override
  void dispose() {
    ++_accountRevision;
    ++_selectionRevision;
    _sub?.cancel();
    _profile?.cancel();
    super.dispose();
  }
}
