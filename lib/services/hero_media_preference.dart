import 'dart:convert';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Collects taps while one write is in flight. The last choice wins.
class HeroMediaChoice {
  HeroMediaChoice(this.confirmed) : photos = confirmed;
  bool confirmed;
  bool photos;

  Future<void> persist(Future<void> Function(bool) save) async {
    while (photos != confirmed) {
      final target = photos;
      try {
        await save(target);
        confirmed = target;
      } catch (_) {
        if (photos == target) rethrow;
        // A later tap already restored the confirmed mode.
      }
    }
  }
}

/// A media tap on the visible favorite can precede the route replacement.
/// The destination observes the same choice and its one outstanding write.
typedef FavoriteSwipeMode = ({
  HeroMediaChoice choice,
  Future<bool> saved,
  String? clip,
});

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
