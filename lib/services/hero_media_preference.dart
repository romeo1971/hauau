import 'dart:convert';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:shared_preferences/shared_preferences.dart';

class HeroMediaPreference {
  static String guestKey(String? avatarId) =>
      'hauau.guestHeroPhotos.${jsonEncode([FirebaseFirestore.instance.app.options.projectId, avatarId])}';

  static Future<void> save(String? uid, String avatarId, bool photos) async {
    if (uid == null) {
      final prefs = await SharedPreferences.getInstance();
      if (!await prefs.setBool(guestKey(avatarId), photos)) {
        throw StateError('save');
      }
    } else {
      await FirebaseFirestore.instance.collection('users').doc(uid).set({
        'chatHeroPhotos': {avatarId: photos},
      }, SetOptions(merge: true));
    }
  }
}
