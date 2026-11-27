import 'media_models.dart';

/// Keeps Firestore asset keys separate from logical IDs stored by older uploads.
class PlaylistMediaLinks {
  PlaylistMediaLinks(this.media, List<Map<String, dynamic>> assets)
    : rows = {for (final row in assets) row['id'] as String: row};
  final List<AvatarMedia> media;
  final Map<String, Map<String, dynamic>> rows;

  static AvatarMedia? resolve(
    Iterable<AvatarMedia> candidates,
    Map<String, dynamic> reference,
    String fallback,
  ) {
    final type = reference['type'] ?? reference['mediaType'];
    if (reference['mediaType'] != null && reference['mediaType'] != type) {
      return null;
    }
    final key = reference['mediaDocumentId'];
    final legacy = reference['mediaId'] ?? fallback;
    final matches = candidates
        .where(
          (m) =>
              (type == null || type == m.type.name) &&
              (key != null
                  ? m.documentId == key
                  : m.id == legacy || m.documentId == legacy),
        )
        .take(2)
        .toList();
    return matches.length == 1 ? matches.single : null;
  }

  AvatarMedia? forAsset(String key, [Map<String, dynamic> item = const {}]) {
    final row = rows[key];
    final types = {
      item['type'],
      item['mediaType'],
      row?['type'],
      row?['mediaType'],
    }..remove(null);
    if (types.length > 1) return null;
    return resolve(media, {
      'type': types.firstOrNull,
      'mediaDocumentId': row?['mediaDocumentId'] ?? item['mediaDocumentId'],
      'mediaId': row?['mediaId'] ?? item['mediaId'],
    }, key);
  }

  Iterable<String> keysFor(AvatarMedia m) =>
      rows.keys.where((key) => forAsset(key)?.isSameItem(m) == true);

  String keyFor(AvatarMedia m) {
    final existing = keysFor(m).firstOrNull;
    if (existing != null) return existing;
    final key = m.documentId;
    if (!rows.containsKey(key) &&
        media.where((it) => it.documentId == key || it.id == key).length == 1) {
      return key;
    }
    var scoped = '${m.type.name}:$key';
    while (rows.containsKey(scoped)) {
      scoped = ':$scoped';
    }
    return scoped;
  }

  Map<String, dynamic> newAsset(AvatarMedia media) => {
    'id': keyFor(media),
    'mediaId': media.id,
    'mediaDocumentId': media.documentId,
    'thumbUrl': media.thumbUrl ?? media.url,
    'aspectRatio': media.aspectRatio,
    'type': media.type.name,
    'createdAt': DateTime.now().millisecondsSinceEpoch,
  };
}
