import 'package:cloud_firestore/cloud_firestore.dart';
import '../models/media_models.dart';
import 'avatar_section_session.dart';

class MediaService {
  final FirebaseFirestore _fs = FirebaseFirestore.instance;

  // Neue Struktur: {type}/{mediaId} (ohne media/ prefix)
  CollectionReference<Map<String, dynamic>> _col(
    String avatarId,
    AvatarMediaType type,
  ) {
    final typeFolder = _typeFolder(type);
    return _fs.collection('avatars').doc(avatarId).collection(typeFolder);
  }

  String _typeFolder(AvatarMediaType type) {
    switch (type) {
      case AvatarMediaType.image:
        return 'images';
      case AvatarMediaType.video:
        return 'videos';
      case AvatarMediaType.document:
        return 'documents';
      case AvatarMediaType.audio:
        return 'audios';
    }
  }

  Future<List<AvatarMedia>> listByType(
    String avatarId,
    AvatarMediaType type, {
    AvatarSectionSession? visit,
    bool fresh = false,
  }) async {
    // Sort locally so legacy documents without createdAt are included.
    final collection = _col(avatarId, type);
    final snapshot =
        await (visit?.rows(collection.path, collection, fresh: fresh) ??
            collection.get());
    return _decode(snapshot, avatarId, type);
  }

  List<AvatarMedia>? loadedByType(
    AvatarSectionSession visit,
    AvatarMediaType type,
  ) {
    final snapshot = visit.loadedRows(_col(visit.avatarId, type).path);
    return snapshot == null ? null : _decode(snapshot, visit.avatarId, type);
  }

  List<AvatarMedia> _decode(
    QuerySnapshot<Map<String, dynamic>> snapshot,
    String avatarId,
    AvatarMediaType type,
  ) {
    return snapshot.docs.map((doc) {
      final data = doc.data();
      return AvatarMedia.fromMap({
        ...data,
        'id': data['id'] ?? doc.id,
        'type': data['type'] ?? type.name,
        'avatarId': data['avatarId'] ?? avatarId,
      });
    }).toList()..sort((a, b) => b.createdAt.compareTo(a.createdAt));
  }

  Future<List<AvatarMedia>> list(
    String avatarId, {
    AvatarSectionSession? visit,
  }) async {
    final all = <AvatarMedia>[];
    for (final type in AvatarMediaType.values) {
      all.addAll(await listByType(avatarId, type, visit: visit));
    }
    // Nach createdAt sortieren
    all.sort((a, b) => b.createdAt.compareTo(a.createdAt));
    return all;
  }

  Future<void> add(String avatarId, AvatarMedia m) async {
    await _col(avatarId, m.type).doc(m.id).set(m.toMap());
  }

  Future<void> delete(String avatarId, String id, AvatarMediaType type) async {
    await _col(avatarId, type).doc(id).delete();
  }

  Future<void> update(
    String avatarId,
    String id,
    AvatarMediaType type, {
    String? url,
    double? aspectRatio,
    List<String>? tags,
  }) async {
    final Map<String, dynamic> updates = {};
    if (url != null) updates['url'] = url;
    if (aspectRatio != null) updates['aspectRatio'] = aspectRatio;
    if (tags != null) updates['tags'] = tags;
    if (updates.isNotEmpty) {
      await _col(avatarId, type).doc(id).update(updates);
    }
  }
}
