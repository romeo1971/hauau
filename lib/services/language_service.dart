import 'dart:async';
import 'user_service.dart';
import 'account_profile_documents.dart';
import '../web/web_helpers.dart' as web;

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

class LanguageService extends ChangeNotifier {
  LanguageService({
    this.initialLanguageCode,
    required this.supportedLanguageCodes,
    FirebaseAuth? auth,
    Stream<DocumentSnapshot<Map<String, dynamic>>> Function(String)?
    watchProfile,
  }) : _languageCode = initialLanguageCode,
       _auth = auth ?? FirebaseAuth.instance,
       _watchProfile = watchProfile ?? AccountProfileDocuments.instance.watch {
    _sub = _auth.authStateChanges().listen(_loadForAccount);
  }

  final FirebaseAuth _auth;
  final Stream<DocumentSnapshot<Map<String, dynamic>>> Function(String)
  _watchProfile;

  final String? initialLanguageCode;
  final Set<String> supportedLanguageCodes;
  String? _pageOwner;
  Completer<void> _pageLanguageReady = Completer<void>();
  Completer<void> _pagePreferencesRead = Completer<void>();
  StreamSubscription<User?>? _sub;
  StreamSubscription<DocumentSnapshot<Map<String, dynamic>>>? _profile;
  String? _languageCode;
  int _accountRevision = 0;
  int _selectionRevision = 0;
  bool _savingSelection = false;
  Future<void> _saveSelection = Future.value();
  bool _isReady = false;

  String? get languageCode => _languageCode;
  String? get accountUid => _auth.currentUser?.uid;
  bool get isReady => _isReady;

  String _preferenceKey(User? user) => user == null
      ? 'language_code'
      : 'language_code.${_auth.app.options.projectId}.${user.uid}';

  void _setPageOwner(String? uid) {
    if (_pageOwner == uid) return;
    if (!_pageLanguageReady.isCompleted) _pageLanguageReady.complete();
    if (!_pagePreferencesRead.isCompleted) _pagePreferencesRead.complete();
    _pageOwner = uid;
    _pageLanguageReady = Completer<void>();
    _pagePreferencesRead = Completer<void>();
  }

  void _confirmPageLanguage(String uid) {
    if (uid == _pageOwner && !_pageLanguageReady.isCompleted) {
      _pageLanguageReady.complete();
    }
  }

  /// Reuses the account's preference or the first server-backed profile value.
  Future<String?> languageForOwnerPage(String uid) async {
    if (accountUid != uid) return null;
    _setPageOwner(uid);
    final ready = _pageLanguageReady;
    if (!ready.isCompleted) {
      // Firestore keeps its listener open when the browser goes offline.
      final offline = Completer<void>();
      final local = _pagePreferencesRead.future;
      final connection = web.browserConnectivity.listen((online) {
        if (!online && !offline.isCompleted) offline.complete();
      });
      try {
        await Future.any([ready.future, offline.future.then((_) => local)]);
      } finally {
        await connection.cancel();
      }
    }
    if (accountUid != uid || ready != _pageLanguageReady) return null;
    return supportedLanguageCodes.contains(_languageCode)
        ? _languageCode
        : initialLanguageCode;
  }

  void _showLanguage(String? code) {
    if (_isReady && _languageCode == code) return;
    _languageCode = code;
    _isReady = true;
    notifyListeners();
  }

  Future<void> setLanguage(String code, {VoidCallback? onSaveError}) {
    final user = _auth.currentUser;
    final selection = ++_selectionRevision;
    _savingSelection = true;
    _showLanguage(code);
    if (user != null && supportedLanguageCodes.contains(code)) {
      _confirmPageLanguage(user.uid);
    }
    bool current() =>
        selection == _selectionRevision && _auth.currentUser?.uid == user?.uid;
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
    _setPageOwner(user?.uid);
    _isReady = false;
    _languageCode = initialLanguageCode;
    notifyListeners();
    bool current() =>
        account == _accountRevision && _auth.currentUser?.uid == user?.uid;
    SharedPreferences? prefs;
    try {
      prefs = await SharedPreferences.getInstance();
    } catch (_) {}
    if (!current()) return;
    final key = _preferenceKey(user);
    final cached = prefs?.getString(key)?.trim();
    final hasSavedLanguage = supportedLanguageCodes.contains(cached);
    final selection = _selectionRevision;
    final guest = prefs?.getString('language_code')?.trim();
    final fallback = supportedLanguageCodes.contains(guest)
        ? guest
        : initialLanguageCode;
    if (!_savingSelection) {
      _showLanguage(hasSavedLanguage ? cached : fallback);
    }
    if (!_pagePreferencesRead.isCompleted) _pagePreferencesRead.complete();
    if (user == null) return;
    if (hasSavedLanguage) _confirmPageLanguage(user.uid);
    _profile = _watchProfile(user.uid).listen(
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
              supportedLanguageCodes.contains(code)) {
            _showLanguage(code);
            _confirmPageLanguage(user.uid);
          }
          return;
        }
        final language = supportedLanguageCodes.contains(code)
            ? code
            : fallback;
        _showLanguage(language);
        _confirmPageLanguage(user.uid);
        // Keep the user's choice on the server. An unavailable catalog must
        // not persist the device fallback as a confirmed account preference.
        if (code != null &&
            code.isNotEmpty &&
            !supportedLanguageCodes.contains(code)) {
          return;
        }
        try {
          if (language != null && prefs?.getString(key) != language) {
            await prefs?.setString(key, language);
          }
        } catch (_) {}
      },
      onError: (Object _) {
        if (!current()) return;
        if (!_isReady) _showLanguage(fallback);
        _confirmPageLanguage(user.uid);
      },
    );
  }

  @override
  void dispose() {
    ++_accountRevision;
    ++_selectionRevision;
    _sub?.cancel();
    _profile?.cancel();
    _setPageOwner(null);
    super.dispose();
  }
}
