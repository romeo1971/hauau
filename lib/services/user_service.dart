import 'dart:io';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/foundation.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_storage/firebase_storage.dart';
import '../models/user_profile.dart';
import 'owner_start_session.dart' show ownerLoginFor;

class UserService {
  // Untagged profiles retain their historical timestamp interpretation.
  static int? localBirthdayMillis(Map<String, dynamic> data) {
    final millis = data['dob'];
    if (millis is! int) return null;
    final tag = data['dobCalendar'];
    if (tag is Map && tag['source'] == millis && tag['utcDay'] is int) {
      final day = tag['utcDay'] as int;
      if (day % Duration.millisecondsPerDay == 0) {
        try {
          final date = DateTime.fromMillisecondsSinceEpoch(day, isUtc: true);
          return DateTime(
            date.year,
            date.month,
            date.day,
          ).millisecondsSinceEpoch;
        } on ArgumentError {
          return millis;
        }
      }
    }
    return millis;
  }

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
    required String? previousUrl,
    void Function(String)? onUploaded,
  }) async {
    if ((file == null) == (bytes == null)) {
      throw ArgumentError('Expected one cropped image');
    }
    final owner = ownerLoginFor(_auth.currentUser, _auth);
    if (owner == null || !isCurrent()) return;
    final image = _newProfileImage();
    final metadata = SettableMetadata(
      contentType: _profilePhotoMetadata.contentType,
      cacheControl: _profilePhotoMetadata.cacheControl,
      customMetadata: const {'profileUpload': 'pending-v1'},
    );
    if (file != null) {
      await image.putFile(file, metadata);
    } else {
      await image.putData(bytes!, metadata);
    }
    bool sameAccount() => ownerLoginFor(_auth.currentUser, _auth) == owner;
    var mayBeReferenced = false;
    try {
      if (!sameAccount() || !isCurrent()) return;
      final url = await image.getDownloadURL();
      if (!sameAccount() || !isCurrent()) return;
      onUploaded?.call(url);
      mayBeReferenced = true;
      try {
        mayBeReferenced = await _updateProfileImageUrl(
          owner.uid,
          url,
          previousUrl,
          () => sameAccount() && isCurrent(),
        );
        if (!mayBeReferenced && sameAccount() && isCurrent()) {
          throw StateError('profileImageUrl');
        }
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
    final owner = ownerLoginFor(_auth.currentUser, _auth);
    if (owner == null) return false;
    final profile = _col.doc(owner.uid);
    final original = await profile.get(const GetOptions(source: Source.server));
    final url = original.data()?['profileImageUrl'];
    if (ownerLoginFor(_auth.currentUser, _auth) != owner) return false;
    if (url == null) return true;
    return _fs.runTransaction((transaction) async {
      final current = await transaction.get(profile);
      if (ownerLoginFor(_auth.currentUser, _auth) != owner ||
          current.data()?['profileImageUrl'] != url) {
        return false;
      }
      transaction.update(profile, {
        'profileImageUrl': null,
        'updatedAt': DateTime.now().millisecondsSinceEpoch,
      });
      return true;
    });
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
    final millis = changes['dob'] as int?;
    final dob = millis == null
        ? null
        : DateTime.fromMillisecondsSinceEpoch(millis);
    await _col.doc(uid).update({
      ...changes,
      if (changes.containsKey('dob'))
        'dobCalendar': dob == null
            ? FieldValue.delete()
            : {
                'source': millis,
                'utcDay': DateTime.utc(
                  dob.year,
                  dob.month,
                  dob.day,
                ).millisecondsSinceEpoch,
              },
      if (changes.containsKey('phoneNumber')) 'phoneVerified': false,
      'updatedAt': DateTime.now().millisecondsSinceEpoch,
    });
  }

  // Only retireProfileImage deletes a replaced file, after a confirmed write.
  Future<bool> _updateProfileImageUrl(
    String uid,
    String url,
    String? previousUrl,
    bool Function() current,
  ) async {
    final profile = _col.doc(uid);
    return _fs.runTransaction((transaction) async {
      final snapshot = await transaction.get(profile);
      if (!current() || previousUrl != snapshot.data()?['profileImageUrl']) {
        return false;
      }
      transaction.update(profile, {
        'profileImageUrl': url,
        'updatedAt': DateTime.now().millisecondsSinceEpoch,
      });
      return true;
    });
  }
}
