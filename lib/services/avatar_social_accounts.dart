import 'package:cloud_firestore/cloud_firestore.dart';

CollectionReference<Map<String, dynamic>> _accounts(String avatarId) =>
    FirebaseFirestore.instance
        .collection('avatars')
        .doc(avatarId)
        .collection('social_accounts');

List<String> _postUrls(Map<String, dynamic>? data) =>
    ((data?['manualUrls'] as List?) ?? const [])
        .map((value) => value.toString().trim())
        .where((url) => url.isNotEmpty)
        .toList();

Future<List<String>> avatarSocialPostUrls(
  String avatarId,
  String provider,
) async {
  final doc = await _accounts(avatarId).doc(provider).get();
  return _postUrls(doc.data());
}

String _profileUrl(Map<String, dynamic>? data) =>
    (data?['profileUrl'] as String?)?.trim() ?? '';

Future<String> avatarInstagramProfileUrl(String avatarId) async {
  final doc = await _accounts(avatarId).doc('instagram').get();
  return _profileUrl(doc.data());
}

Stream<List<String>> watchAvatarSocialProviders(String avatarId) =>
    _accounts(avatarId).snapshots(includeMetadataChanges: true).map((snapshot) {
      final names = <String>[];
      if (snapshot.metadata.isFromCache) return names;
      for (final doc in snapshot.docs) {
        final data = doc.data();
        final connected = (data['connected'] as bool?) ?? false;
        if (!connected) continue;
        final id = doc.id.toLowerCase();
        final hasContent = id == 'instagram'
            ? _profileUrl(data).isNotEmpty
            : _postUrls(data).isNotEmpty;
        if (!hasContent) continue;
        final name = (data['providerName'] as String?) ?? '';
        names.add(
          name.isNotEmpty
              ? name
              : switch (id) {
                  'tiktok' => 'TikTok',
                  'instagram' => 'Instagram',
                  'facebook' => 'Facebook',
                  _ => id,
                },
        );
      }
      return names;
    });
