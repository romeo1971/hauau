/// Auth Service für Firebase Authentication
/// Stand: 04.09.2025 - Basierend auf struppi-Implementation
library;

import 'dart:io';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:google_sign_in/google_sign_in.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'user_service.dart';
import 'admin_navigation.dart' show clearAdminUserView;
import 'owner_start_session.dart' show ownerLoginFor;
import '../models/user_profile.dart';

bool isPrincipalAdminEmail(String? email) =>
    email?.trim().toLowerCase() == 'struppilog@gmail.com';

class AuthService {
  static final AuthService _instance = AuthService._internal();
  factory AuthService() => _instance;
  AuthService._internal();

  final FirebaseAuth _auth = FirebaseAuth.instance;
  final GoogleSignIn _googleSignIn = GoogleSignIn.instance;
  final FirebaseFirestore _firestore = FirebaseFirestore.instance;
  final UserService _userService = UserService();

  /// Aktueller User
  User? get currentUser => _auth.currentUser;

  /// Auth State Stream
  Stream<User?> get authStateChanges => _auth.authStateChanges();

  /// Ist User eingeloggt?
  bool get isLoggedIn => currentUser != null && currentUser!.emailVerified;

  /// User ID
  String? get userId => currentUser?.uid;

  /// User E-Mail
  String? get userEmail => currentUser?.email;

  /// User Display Name
  String? get userDisplayName => currentUser?.displayName;

  // A same-tab handoff must let verification mail and profile writes finish.
  static Future<UserCredential?>? _pendingSignIn;
  static Future<UserCredential?>? get pendingSignIn => _pendingSignIn;

  Future<UserCredential?> _completeSignIn(
    Future<UserCredential?> Function() submit,
  ) {
    final work = submit().then((credential) {
      final owner = ownerLoginFor(credential?.user, _auth);
      if (owner != null && owner == ownerLoginFor(_auth.currentUser, _auth)) {
        clearAdminUserView(owner);
      }
      return credential;
    });
    _pendingSignIn = work;
    return work.whenComplete(() {
      if (identical(work, _pendingSignIn)) _pendingSignIn = null;
    });
  }

  /// E-Mail/Passwort Login
  Future<UserCredential?> signInWithEmailAndPassword({
    required String email,
    required String password,
  }) => _completeSignIn(() async {
    final userCredential = await _auth.signInWithEmailAndPassword(
      email: email,
      password: password,
    );

    // E-Mail-Verifizierung prüfen
    if (!userCredential.user!.emailVerified) {
      // The admin entry verifies the email before the server grants any role.
      if (isPrincipalAdminEmail(userCredential.user!.email)) {
        return userCredential;
      }
      await signOut();
      throw FirebaseAuthException(
        code: 'email-not-verified',
        message: 'Bitte bestätige zuerst deine E-Mail-Adresse.',
      );
    }
    // Sicherstellen, dass ein User-Dokument existiert (Backfill für Alt-Accounts)
    await createUserProfile(userCredential.user!);
    return userCredential;
  });

  /// E-Mail/Passwort Registrierung
  Future<UserCredential?> createUserWithEmailAndPassword({
    required String email,
    required String password,
    String? registrationLanguage,
  }) => _completeSignIn(() async {
    final userCredential = await _auth.createUserWithEmailAndPassword(
      email: email,
      password: password,
    );

    // E-Mail-Verifizierung senden
    await userCredential.user?.sendEmailVerification();

    // User-Daten in Firestore speichern
    await createUserProfile(
      userCredential.user!,
      registrationLanguage: registrationLanguage,
    );

    return userCredential;
  });

  /// Google Sign-In
  Future<UserCredential?> signInWithGoogle({
    String? registrationLanguage,
  }) => _completeSignIn(() async {
    if (kIsWeb) {
      final provider = GoogleAuthProvider()
        ..setCustomParameters({'prompt': 'select_account'});
      final result = await _auth.signInWithPopup(provider);
      if (result.user != null) {
        await createUserProfile(
          result.user!,
          registrationLanguage: registrationLanguage,
        );
      }
      return result;
    }
    // Google Sign-In durchführen (7.x)
    final GoogleSignInAccount googleUser = await _googleSignIn.authenticate();

    // Google Sign-In Credentials abrufen (v7: authentication ist sync)
    final GoogleSignInAuthentication googleAuth = googleUser.authentication;

    // Firebase Auth Credentials erstellen (7.x: accessToken ggf. nicht verfügbar)
    final credential = GoogleAuthProvider.credential(
      idToken: googleAuth.idToken,
    );

    // Mit Firebase anmelden
    final userCredential = await _auth.signInWithCredential(credential);

    // User-Daten in Firestore speichern/aktualisieren
    await createUserProfile(
      userCredential.user!,
      registrationLanguage: registrationLanguage,
    );

    return userCredential;
  });

  /// Passwort zurücksetzen
  Future<void> sendPasswordResetEmail(String email) async {
    try {
      await _auth.sendPasswordResetEmail(email: email);
    } on FirebaseAuthException {
      rethrow;
    }
  }

  /// E-Mail-Verifizierung erneut senden
  Future<void> sendEmailVerification() async {
    try {
      await currentUser?.sendEmailVerification();
    } on FirebaseAuthException {
      rethrow;
    }
  }

  /// User ausloggen
  Future<void> signOut() async {
    // A provider error must never leave the Firebase session signed in.
    final owner = ownerLoginFor(_auth.currentUser, _auth);
    await Future.wait<void>([
      _auth.signOut().then((_) {
        if (owner != null) clearAdminUserView(owner);
      }),
      if (!kIsWeb) _signOutGoogle(),
    ]);
  }

  Future<void> _signOutGoogle() async {
    try {
      await _googleSignIn.signOut();
    } catch (_) {
      // The app session is owned by Firebase, including password-only logins.
    }
  }

  /// User-Profil in Firestore erstellen/aktualisieren (Struppi-System)
  Future<void> createUserProfile(
    User user, {
    String? registrationLanguage,
  }) async {
    await _userService.upsertCurrentUserProfile(
      user: user,
      recordLogin: true,
      registrationLanguage: registrationLanguage,
    );
  }

  /// User-Profil aktualisieren
  Future<void> updateUserProfile({
    String? displayName,
    String? photoURL,
  }) async {
    try {
      if (currentUser == null) return;

      // Firebase Auth Profile aktualisieren
      await currentUser!.updateDisplayName(displayName);
      if (photoURL != null) {
        await currentUser!.updatePhotoURL(photoURL);
      }

      // Firestore aktualisieren
      await _firestore.collection('users').doc(currentUser!.uid).update({
        'displayName': displayName ?? currentUser!.displayName,
        'photoURL': photoURL ?? currentUser!.photoURL,
        'updatedAt': FieldValue.serverTimestamp(),
      });
    } catch (e) {
      rethrow;
    }
  }

  /// User-Daten aus Firestore abrufen
  Future<Map<String, dynamic>?> getUserData() async {
    try {
      if (currentUser == null) return null;

      final doc = await _firestore
          .collection('users')
          .doc(currentUser!.uid)
          .get();
      return doc.data();
    } catch (e) {
      // debugPrint('Fehler beim Abrufen der User-Daten: $e');
      return null;
    }
  }

  /// Struppi User-System Integration

  /// User-Profil erstellen/aktualisieren (Struppi-System)
  Future<UserProfile> upsertCurrentUserProfile({String? displayName}) async {
    return await _userService.upsertCurrentUserProfile(
      displayName: displayName,
    );
  }

  /// Aktuelles User-Profil abrufen
  Future<UserProfile?> getCurrentUserProfile() async {
    return await _userService.getCurrentUserProfile();
  }

  /// User-Foto hochladen
  Future<String?> uploadUserPhoto(File file) async {
    return await _userService.uploadProfileImage(file);
  }

  /// User-Foto löschen
  Future<bool> deleteUserPhoto() async {
    return await _userService.deleteProfileImage();
  }

  /// Onboarding-Status setzen
  Future<void> markOnboarded(bool value) async {
    await _userService.markOnboarded(value);
  }

  /// Erweiterte Profil-Update-Methode (Struppi-System)
  Future<void> updateUserProfileData(UserProfile profile) async {
    await _userService.updateUserProfile(profile);
  }

  /// Avatar-Training-Status aktualisieren
  Future<void> updateAvatarTrainingStatus({
    required int totalDocuments,
    required bool isTrained,
  }) async {
    try {
      if (currentUser == null) return;

      await _firestore.collection('users').doc(currentUser!.uid).update({
        'avatarData.totalDocuments': totalDocuments,
        'avatarData.isTrained': isTrained,
        'avatarData.lastTrainingAt': FieldValue.serverTimestamp(),
        'updatedAt': FieldValue.serverTimestamp(),
      });
    } catch (e) {
      // debugPrint('Fehler beim Aktualisieren des Avatar-Status: $e');
    }
  }

  /// User-Daten löschen
  Future<void> deleteUserAccount() async {
    final user = currentUser;
    if (user == null) return;
    final profile = _firestore.collection('users').doc(user.uid);
    // Keep the profile intact if Auth requires reauthentication.
    Future<void> checkDeletion() async {
      await profile
          .collection('accountChecks')
          .doc('deletion')
          .get(const GetOptions(source: Source.server));
    }

    try {
      await checkDeletion();
    } on FirebaseException catch (error) {
      if (error.code != 'permission-denied' || currentUser?.uid != user.uid) {
        rethrow;
      }
      // Ein abgelaufener Checkout kann noch auf die Bestätigung warten.
      // Der Statusabgleich kündigt ein laufendes Abo nicht.
      final result = await FirebaseFunctions.instance
          .httpsCallable('manageCreditSubscription')
          .call({'action': 'status', 'accountDeletion': true});
      if (currentUser?.uid != user.uid) {
        throw FirebaseAuthException(code: 'user-mismatch');
      }
      if (result.data['status'] != 'none') {
        throw FirebaseAuthException(code: 'active-credit-subscription');
      }
      final storage = await FirebaseFunctions.instance
          .httpsCallable('manageStorageSubscription')
          .call({'action': 'accountDeletion'});
      if (currentUser?.uid != user.uid) {
        throw FirebaseAuthException(code: 'user-mismatch');
      }
      if (storage.data['status'] != 'none') {
        throw FirebaseAuthException(code: 'active-storage-subscription');
      }
      await checkDeletion();
    }
    if (currentUser?.uid != user.uid) {
      throw FirebaseAuthException(code: 'user-mismatch');
    }
    final delivery = await FirebaseFunctions.instance
        .httpsCallable('prepareAccountDeletion')
        .call({'uid': user.uid});
    if (delivery.data['ready'] != true || currentUser?.uid != user.uid) {
      throw FirebaseAuthException(code: 'user-mismatch');
    }
    try {
      await checkDeletion();
      if (currentUser?.uid != user.uid) {
        throw FirebaseAuthException(code: 'user-mismatch');
      }
      await user.delete();
    } catch (_) {
      if (delivery.data['guard'] != null && currentUser?.uid == user.uid) {
        try {
          await FirebaseFunctions.instance
              .httpsCallable('prepareAccountDeletion')
              .call({
                'uid': user.uid,
                'cancel': true,
                'guard': delivery.data['guard'],
              });
        } catch (_) {
          // The server also expires this guard if the device disconnects.
        }
      }
      rethrow;
    }
  }

  /// Deutsche Fehlermeldungen
  String getGermanErrorMessage(FirebaseAuthException e) {
    switch (e.code) {
      case 'invalid-email':
        return 'Bitte gib eine gültige E-Mail-Adresse ein.';
      case 'user-disabled':
        return 'Dieser Account wurde deaktiviert.';
      case 'user-not-found':
        return 'Kein Nutzer mit dieser E-Mail gefunden.';
      case 'wrong-password':
        return 'Das Passwort ist falsch.';
      case 'email-already-in-use':
        return 'Diese E-Mail wird bereits verwendet.';
      case 'weak-password':
        return 'Das Passwort ist zu schwach (mind. 6 Zeichen).';
      case 'missing-email':
        return 'Bitte gib eine E-Mail-Adresse ein.';
      case 'email-not-verified':
        return 'Bitte bestätige zuerst deine E-Mail-Adresse.';
      case 'account-exists-with-different-credential':
        return 'Ein Konto mit dieser E-Mail existiert bereits mit anderen Anmeldedaten.';
      case 'invalid-credential':
        return 'Ungültige Anmeldedaten.';
      case 'operation-not-allowed':
        return 'Diese Anmeldemethode ist nicht aktiviert.';
      case 'network-request-failed':
        return 'Netzwerkfehler. Bitte überprüfe deine Internetverbindung.';
      default:
        return e.message ?? 'Ein Authentifizierungsfehler ist aufgetreten.';
    }
  }
}
