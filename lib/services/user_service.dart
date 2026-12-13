import 'dart:io';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/foundation.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_storage/firebase_storage.dart';
import '../models/user_profile.dart';
import 'owner_start_session.dart' show ownerLoginFor;

class UserService {
  UserService({FirebaseStorage? storage}) : _storage = storage;

  final FirebaseStorage? _storage;
  final FirebaseAuth _auth = FirebaseAuth.instance;
  final FirebaseFirestore _fs = FirebaseFirestore.instance;
  late final FirebaseStorage _st = _storage ?? FirebaseStorage.instance;

  CollectionReference<Map<String, dynamic>> get _col => _fs.collection('users');

  Future<UserProfile> upsertCurrentUserProfile({
    String? displayName,
    String? language,
    String? registrationLanguage,
    User? user,
    bool recordLogin = false,
  }) async {
    final u = user ?? _auth.currentUser!;
    final now = DateTime.now().millisecondsSinceEpoch;

    final doc = _col.doc(u.uid);
    final data = await _fs.runTransaction((tx) async {
      final snapshot = await tx.get(doc);
      final current = snapshot.data() ?? {};
      final patch = {
        'uid': u.uid,
        if (!snapshot.exists) 'walletVersion': 2,
        'email': u.email,
        if (language != null)
          'language': language
        else if (!snapshot.exists && registrationLanguage != null)
          'language': registrationLanguage,
        // A stored null is an intentionally cleared public display name.
        if (displayName != null || !current.containsKey('displayName'))
          'displayName': displayName ?? u.displayName,
        if (current['createdAt'] == null)
          'createdAt': u.metadata.creationTime?.millisecondsSinceEpoch ?? now,
        if (current['isOnboarded'] == null) 'isOnboarded': false,
        if (recordLogin) ...{
          'emailVerified': u.emailVerified,
          'lastLoginAt': now,
          if (current['photoURL'] == null && u.photoURL != null)
            'photoURL': u.photoURL,
        },
        'updatedAt': now,
      };
      tx.set(doc, patch, SetOptions(merge: true));
      return {...current, ...patch};
    });
    if (recordLogin &&
        data['walletVersion'] != 2 &&
        _auth.currentUser?.uid == u.uid) {
      await FirebaseFunctions.instance
          .httpsCallable('normalizeCreditWallet')
          .call();
    }
    return UserProfile.fromMap(data);
  }

  Future<UserProfile?> getCurrentUserProfile() async {
    final u = _auth.currentUser;
    if (u == null) return null;
    final snap = await _col.doc(u.uid).get();
    if (!snap.exists) return null;
    return UserProfile.fromMap({...snap.data()!, 'uid': snap.id});
  }

  Reference _newProfileImage() {
    final uid = _auth.currentUser!.uid;
    final id = _col.doc().id;
    return _st.ref('users/$uid/images/profileImage/profile_$id.jpg');
  }

  Future<String?> uploadProfileImage(File file) async {
    final uploaded = await _newProfileImage().putFile(
      file,
      _profilePhotoMetadata,
    );
    return uploaded.ref.getDownloadURL();
  }

  // Every replacement receives a new object path.
  static SettableMetadata get _profilePhotoMetadata => SettableMetadata(
    contentType: 'image/jpeg',
    cacheControl: 'private, max-age=31536000, immutable',
  );

  Future<void> saveCroppedProfilePhoto({
    File? file,
    Uint8List? bytes,
    required bool Function() isCurrent,
  }) async {
    if ((file == null) == (bytes == null)) {
      throw ArgumentError('Expected one cropped image');
    }
    final owner = ownerLoginFor(_auth.currentUser, _auth);
    if (owner == null || !isCurrent()) return;
    final image = _newProfileImage();
    if (file != null) {
      await image.putFile(file, _profilePhotoMetadata);
    } else {
      await image.putData(bytes!, _profilePhotoMetadata);
    }
    bool sameAccount() => ownerLoginFor(_auth.currentUser, _auth) == owner;
    var mayBeReferenced = false;
    try {
      if (!sameAccount() || !isCurrent()) return;
      final url = await image.getDownloadURL();
      if (!sameAccount() || !isCurrent()) return;
      mayBeReferenced = true;
      try {
        await _updateProfileImageUrl(owner.uid, url);
      } on FirebaseException catch (error) {
        // These server rejections cannot have committed this fresh URL.
        if (error.plugin == 'cloud_firestore' &&
            const {
              'permission-denied',
              'not-found',
              'unauthenticated',
              'invalid-argument',
            }.contains(error.code)) {
          mayBeReferenced = false;
        }
        rethrow;
      }
    } finally {
      if (!mayBeReferenced && sameAccount()) {
        try {
          await image.delete();
        } catch (_) {
          // Preserve the original outcome if Storage also rejects cleanup.
        }
      }
    }
  }

  Future<bool> deleteProfileImage() async {
    final u = _auth.currentUser!;
    final doc = await _col.doc(u.uid).get();
    final url = (doc.data() ?? {})['profileImageUrl'] as String?;
    if (url == null) return true;
    try {
      await _st.refFromURL(url).delete();
    } catch (_) {}
    await _col.doc(u.uid).update({
      'profileImageUrl': null,
      'updatedAt': DateTime.now().millisecondsSinceEpoch,
    });
    return true;
  }

  Future<void> markOnboarded(bool value) async {
    final u = _auth.currentUser!;
    await _col.doc(u.uid).update({
      'isOnboarded': value,
      'updatedAt': DateTime.now().millisecondsSinceEpoch,
    });
  }

  // Erweiterte Profil-Update-Methode
  Future<void> updateUserProfile(UserProfile profile) async {
    // Nur erlaubte/ungefährliche Felder schreiben – keine Credit-Felder!
    final Map<String, dynamic> allowed = {
      // Basis-Profil
      'displayName': profile.displayName,
      'profileImageUrl': profile.profileImageUrl,
      'email': profile.email,
      // Erweiterte Personendaten
      'firstName': profile.firstName,
      'lastName': profile.lastName,
      'street': profile.street,
      'city': profile.city,
      'postalCode': profile.postalCode,
      'country': profile.country,
      'phoneNumber': profile.phoneNumber,
      // App-/Profil-Einstellungen
      'language': profile.language,
      'dob': profile.dob,
      // Aktualisierungszeitstempel
      'updatedAt': profile.updatedAt,
    };
    // Nullwerte entfernen, damit nur echte Änderungen gemergt werden
    allowed.removeWhere((_, v) => v == null);
    await _col.doc(profile.uid).set(allowed, SetOptions(merge: true));
  }

  Future<void> updatePersonalProfileFields(
    String uid,
    Map<String, Object?> changes,
  ) async {
    const editable = {
      'displayName',
      'firstName',
      'lastName',
      'street',
      'city',
      'postalCode',
      'country',
      'phoneNumber',
      'phoneCountryCode',
      'dob',
    };
    if (_auth.currentUser?.uid != uid ||
        !changes.keys.every(editable.contains)) {
      throw StateError('Invalid personal profile update');
    }
    if (changes.isEmpty) return;
    await _col.doc(uid).update({
      ...changes,
      if (changes.containsKey('phoneNumber')) 'phoneVerified': false,
      'updatedAt': DateTime.now().millisecondsSinceEpoch,
    });
  }

  Future<void> _updateProfileImageUrl(String uid, String url) async {
    final profile = _col.doc(uid);
    final previous = await _fs.runTransaction((transaction) async {
      final snapshot = await transaction.get(profile);
      transaction.update(profile, {
        'profileImageUrl': url,
        'updatedAt': DateTime.now().millisecondsSinceEpoch,
      });
      return snapshot.data()?['profileImageUrl'];
    });
    if (previous is! String || previous.isEmpty || previous == url) return;
    // Retire only the image this confirmed transaction actually replaced.
    try {
      final oldImage = _st.refFromURL(previous);
      final newImage = _st.refFromURL(url);
      if (oldImage.bucket == newImage.bucket &&
          oldImage.bucket == _st.ref().bucket &&
          oldImage.fullPath.startsWith('users/$uid/images/profileImage/') &&
          oldImage.fullPath != newImage.fullPath) {
        await oldImage.delete();
      }
    } catch (_) {
      // The replacement is committed even if a legacy URL cannot be removed.
    }
  }
}
