import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';

const _labels = {
  'instagram': 'Instagram',
  'linkedin': 'LinkedIn',
  'tiktok': 'TikTok',
  'x': 'X',
};

// The server checks live avatar access before projecting public links from
// private account records. Recheck when opening a provider after a menu tap.
Future<List<String>> _social(String avatarId, [String? provider]) async {
  final uid = FirebaseAuth.instance.currentUser?.uid;
  try {
    final result = await FirebaseFunctions.instance
        .httpsCallable('avatarAccess')
        .call({
          'avatarId': avatarId,
          'action': 'social',
          'provider': ?provider,
        });
    final data = result.data;
    if (uid != FirebaseAuth.instance.currentUser?.uid ||
        data is! Map ||
        data['state'] != 'social') {
      return const [];
    }
    final values = data[provider == null ? 'providers' : 'urls'];
    if (values is! List) return const [];
    return values.whereType<String>().toList();
  } on FirebaseFunctionsException {
    return const [];
  }
}

Future<List<String>> avatarSocialPostUrls(String avatarId, String provider) =>
    _social(avatarId, provider);

Future<String> avatarInstagramProfileUrl(String avatarId) async =>
    (await _social(avatarId, 'instagram')).firstOrNull ?? '';

Stream<List<String>> watchAvatarSocialProviders(String avatarId) =>
    FirebaseFirestore.instance
        .doc('avatars/$avatarId/social_updates/current')
        .snapshots(includeMetadataChanges: true)
        .asyncMap((snapshot) async {
          if (snapshot.metadata.isFromCache ||
              snapshot.metadata.hasPendingWrites) {
            return const <String>[];
          }
          final ids = await _social(avatarId);
          return ids.map((id) => _labels[id]).whereType<String>().toList();
        });
