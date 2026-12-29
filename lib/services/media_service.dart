import 'media_rights.dart';
import 'media_revision.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import '../models/media_models.dart';
import '../models/profile_media.dart';
import 'avatar_section_session.dart';
import 'firebase_storage_service.dart';

class MediaService {
  final FirebaseFirestore _fs = FirebaseFirestore.instance;

  // Neue Struktur: {type}/{mediaId} (ohne media/ prefix)
  CollectionReference<Map<String, dynamic>> collection(
    String avatarId,
    AvatarMediaType type,
  ) {
    final typeFolder = collectionName(type);
    return _fs.collection('avatars').doc(avatarId).collection(typeFolder);
  }

  static String collectionName(AvatarMediaType type) {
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

  static Future<Map<String, dynamic>> globalPrices(String avatarId) async {
    final doc = await FirebaseFirestore.instance
        .collection('avatars')
        .doc(avatarId)
        .get();
    return doc.data()?['globalPricing'] as Map<String, dynamic>? ?? const {};
  }

  Future<List<AvatarMedia>> listByType(
    String avatarId,
    AvatarMediaType type, {
    AvatarSectionSession? visit,
    bool fresh = false,
    Map? globalPricing,
  }) async {
    // Sort locally so legacy documents without createdAt are included.
    final source = collection(avatarId, type);
    final snapshot =
        await (visit?.rows(
              source.path,
              source,
              fresh: fresh,
              onConfirmed: (rows) =>
                  visit.recordGalleryMedia(type, _decode(rows, avatarId, type)),
            ) ??
            source.get());
    return _decode(snapshot, avatarId, type, globalPricing: globalPricing);
  }

  List<AvatarMedia>? loadedByType(
    AvatarSectionSession visit,
    AvatarMediaType type,
  ) {
    final snapshot = visit.loadedRows(collection(visit.avatarId, type).path);
    return snapshot == null ? null : _decode(snapshot, visit.avatarId, type);
  }

  bool hasLiveType(AvatarSectionSession? visit, AvatarMediaType type) =>
      visit != null && visit.hasLiveRows(collection(visit.avatarId, type).path);

  static const pickerPageSize = 20;

  Future<List<AvatarMedia>> pickerPage(
    String avatarId,
    AvatarMediaType type, {
    String? after,
    AvatarSectionSession? visit,
  }) async {
    final ref = collection(avatarId, type);
    final cached = visit?.hasLiveRows(ref.path) == true
        ? visit!.loadedRows(ref.path)
        : null;
    if (cached != null) {
      // The unfiltered gallery query is already in Firestore document-ID order.
      final docs = cached.docs;
      final previous = after == null
          ? -1
          : docs.indexWhere((d) => d.id == after);
      if (after == null || previous >= 0) {
        return docs
            .skip(previous + 1)
            .take(pickerPageSize + 1)
            .map((d) => _decodeDoc(d, avatarId, type))
            .toList();
      }
    }
    Future<List<AvatarMedia>> fetch() async {
      var query = ref.orderBy(FieldPath.documentId);
      if (after != null) query = query.startAfter([after]);
      final page = await query.limit(pickerPageSize + 1).get();
      return page.docs.map((d) => _decodeDoc(d, avatarId, type)).toList();
    }

    return visit?.value(('circle-post-media', type, after), fetch) ?? fetch();
  }

  List<AvatarMedia> _decode(
    QuerySnapshot<Map<String, dynamic>> snapshot,
    String avatarId,
    AvatarMediaType type, {
    Map? globalPricing,
  }) {
    return snapshot.docs
        .map(
          (doc) =>
              _decodeDoc(doc, avatarId, type, globalPricing: globalPricing),
        )
        .toList()
      ..sort((a, b) => b.createdAt.compareTo(a.createdAt));
  }

  AvatarMedia _decodeDoc(
    QueryDocumentSnapshot<Map<String, dynamic>> doc,
    String avatarId,
    AvatarMediaType type, {
    Map? globalPricing,
  }) {
    final data = doc.data();
    return AvatarMedia.fromMap(
      {
        ...data,
        'id': data['id'] ?? doc.id,
        'type': type.name,
        'avatarId': avatarId,
      },
      globalPricing: globalPricing,
      documentId: doc.id,
    );
  }

  /// Owner galleries resolve historical playlist references across all applicable
  /// collections, including tabs that have not been opened. Only matching
  /// document keys and stored IDs are read. Multiple links share each query.
  Future<List<AvatarMedia>> linkCandidates(
    String avatarId,
    Iterable<Map<String, dynamic>> links,
  ) async {
    final rows = <(String, AvatarMediaType, String), AvatarMedia>{};
    for (final type in AvatarMediaType.values) {
      final keys = <String>{};
      final aliases = <String>{};
      for (final link in links) {
        final kind = link['type'] ?? link['mediaType'];
        if (kind != null && kind != type.name) continue;
        final id = link['mediaDocumentId'] ?? link['mediaId'] ?? link['id'];
        if (id is! String || id.isEmpty || id.contains('/')) continue;
        keys.add(id);
        if (link['mediaDocumentId'] == null) aliases.add(id);
      }
      final col = collection(avatarId, type);
      for (final (field, values) in [
        (FieldPath.documentId, keys),
        ('id', aliases),
      ]) {
        final ids = values.toList();
        for (int offset = 0; offset < ids.length; offset += 30) {
          final snapshot = await col
              .where(field, whereIn: ids.skip(offset).take(30).toList())
              .get(const GetOptions(source: Source.server));
          for (final media in _decode(snapshot, avatarId, type)) {
            rows[media.identity] = media;
          }
        }
      }
    }
    return rows.values.toList();
  }

  Future<List<AvatarMedia>> list(
    String avatarId, {
    AvatarSectionSession? visit,
  }) async {
    final settings = visit?.gallerySettings;
    final pricing = settings == null
        ? await globalPrices(avatarId)
        : settings['globalPricing'] as Map? ?? const {};
    final groups = await Future.wait(
      AvatarMediaType.values.map(
        (type) =>
            listByType(avatarId, type, visit: visit, globalPricing: pricing),
      ),
    );
    final all = groups.expand((rows) => rows).toList();
    // Nach createdAt sortieren
    all.sort((a, b) => b.createdAt.compareTo(a.createdAt));
    return all;
  }

  /// Attach a derivative only while it still belongs to this source. Never
  /// recreate a removed document or replace a crop selected during generation.
  Future<String?> attachMissingThumbnail(
    AvatarMedia media,
    String url, {
    double? aspectRatio,
  }) {
    final ref = collection(media.avatarId, media.type).doc(media.documentId);
    return _fs.runTransaction((tx) async {
      final row = (await tx.get(ref)).data();
      if (row == null ||
          row['url'] != media.url ||
          (row['id'] ?? ref.id) != media.id ||
          AvatarMedia.fromMap(row).createdAt != media.createdAt)
        return null;
      final existing = row['thumbUrl'] as String?;
      if (existing != null && existing.isNotEmpty) return existing;
      tx.update(ref, {'thumbUrl': url, 'aspectRatio': ?aspectRatio});
      return url;
    });
  }

  Future<void> add(String avatarId, AvatarMedia m) async {
    await collection(avatarId, m.type).doc(m.id).set({
      ...m.toMap(),
      'mediaCreatedAt': FieldValue.serverTimestamp(),
    });
  }

  Future<void> savePrice(
    AvatarMedia expected,
    Map<String, dynamic> changes, {
    MediaRights? rights,
  }) async {
    final ref = collection(
      expected.avatarId,
      expected.type,
    ).doc(expected.documentId);
    final stamp = expected.mediaCreatedAt;
    final editsPrice = changes.keys.any(
      const {
        'price',
        'currency',
        'isFree',
        'useGlobalPrice',
        'creditPriceEurCents',
      }.contains,
    );
    final visual =
        expected.type == AvatarMediaType.image ||
        expected.type == AvatarMediaType.video;
    if (stamp != null && !visual && rights == null) {
      // The rules reject changing this timestamp, even after a delete/recreate.
      await ref.update({
        ...changes,
        'mediaCreatedAt': stamp,
        if (editsPrice) 'priceEditedAt': FieldValue.serverTimestamp(),
      });
      return;
    }
    final receipt = ref.parent.doc().id;
    await _fs.runTransaction((tx) async {
      final row = (await tx.get(ref)).data();
      // The first edit can precede the listener's server timestamp. In that
      // window require the exact upload declaration as well as file identity.
      final firstEdit =
          stamp == null &&
          row?['mediaCreatedAt'] is Timestamp &&
          expected.rightsReceipt == ref.id &&
          expected.rightsAt != null &&
          expected.rightsUid != null &&
          row?['rightsReceipt'] == expected.rightsReceipt &&
          row?['rightsAt'] == expected.rightsAt &&
          row?['rightsUid'] == expected.rightsUid;
      if (row == null ||
          (rights != null && row['url'] != expected.url) ||
          (!firstEdit && row['mediaCreatedAt'] != stamp) ||
          (stamp == null &&
              (row['url'] != expected.url ||
                  (row['id'] ?? ref.id) != expected.id ||
                  AvatarMedia.fromMap(row).createdAt != expected.createdAt))) {
        throw StateError('Media changed before price update');
      }
      await requireGalleryEditable(
        tx,
        ref.parent.parent!,
        expected,
        currentUrl: row['url'] as String?,
      );
      tx.update(ref, {
        ...changes,
        if (rights != null)
          ...rights.record(
            tx,
            ref,
            receipt,
            row['storagePath'] as String? ?? expected.url,
            url: expected.url,
          ),
        if ((stamp != null || firstEdit) && editsPrice)
          'priceEditedAt': FieldValue.serverTimestamp(),
      });
    });
  }

  /// Profile actions carry URLs only. Resolve the selection once and stop on
  /// ambiguous historical rows before applying any document change.
  Future<Map<String, List<QueryDocumentSnapshot<Map<String, dynamic>>>>>
  profileSourceDocuments(
    String avatarId,
    AvatarMediaType type,
    Iterable<String> urls,
  ) async {
    String key(String url) {
      final path = FirebaseStorageService.pathFromUrl(url);
      return path.isEmpty ? url : 'storage:$path';
    }

    final selected = {for (final url in urls) url: key(url)};
    final matches = <String, List<QueryDocumentSnapshot<Map<String, dynamic>>>>{
      for (final source in selected.values) source: [],
    };
    final rows = await collection(
      avatarId,
      type,
    ).get(const GetOptions(source: Source.server));
    for (final row in rows.docs) {
      final url = row.data()['url'];
      if (url is! String) continue;
      final owners = matches[key(url)];
      if (owners == null) continue;
      if (owners.isNotEmpty) {
        throw StateError(
          'Mehrere Medieneinträge verwenden diese Datei. Eine eindeutige Zuordnung im Profil ist erforderlich.',
        );
      }
      owners.add(row);
    }
    return {
      for (final entry in selected.entries) entry.key: matches[entry.value]!,
    };
  }

  static Map<String, dynamic> trimmedVideoFields(
    Map<String, dynamic> row, {
    required String sourceUrl,
    required String replacement,
    required String storagePath,
    required int durationMs,
  }) => {
    'url': replacement,
    'storagePath': storagePath,
    'durationMs': durationMs,
    if (FirebaseStorageService.sameObject(
      row['thumbUrl'] as String?,
      sourceUrl,
    ))
      'thumbUrl': FieldValue.delete(),
    'trimSourceUrl': sourceUrl,
    'trimOriginalUrl':
        row['trimOriginalUrl'] ?? row['trimSourceUrl'] ?? sourceUrl,
  };

  /// Re-read profile membership in the same transaction as a gallery write.
  /// A profile edit in another tab makes Firestore retry against the new state.
  static Future<void> requireGalleryEditable(
    Transaction tx,
    DocumentReference<Map<String, dynamic>> avatar,
    AvatarMedia media, {
    String? currentUrl,
  }) async {
    if (media.type != AvatarMediaType.image &&
        media.type != AvatarMediaType.video) {
      return;
    }
    final fields = (await tx.get(avatar)).data();
    if (fields == null ||
        ProfileMedia.galleryExclusions(
          fields,
        ).contains(ProfileMedia.galleryKey(currentUrl ?? media.url))) {
      throw StateError('Profilfoto oder Profilvideo im Profil bearbeiten.');
    }
  }

  Future<void> replaceTrimmedVideo(
    AvatarMedia media,
    String replacement, {
    required String storagePath,
    required int durationMs,
    MediaRevision? revision,
  }) async {
    if (media.type != AvatarMediaType.video ||
        storagePath.isEmpty ||
        durationMs <= 0) {
      throw ArgumentError('Invalid video trim');
    }
    final ref = collection(media.avatarId, media.type).doc(media.documentId);
    final saved = await _fs.runTransaction<bool>((tx) async {
      final row = (await tx.get(ref)).data();
      if (row == null ||
          (row['id'] ?? ref.id) != media.id ||
          AvatarMedia.fromMap(row).createdAt != media.createdAt) {
        return false;
      }
      // A successful commit can be acknowledged after a lost response.
      if (row['url'] == replacement &&
          row['trimSourceUrl'] == media.url &&
          row['storagePath'] == storagePath) {
        return true;
      }
      if (row['url'] != media.url) return false;
      await requireGalleryEditable(tx, ref.parent.parent!, media);
      revision?.publish(tx);
      tx.update(ref, {
        ...?revision?.evidence(tx, replacement),
        ...trimmedVideoFields(
          row,
          sourceUrl: media.url,
          replacement: replacement,
          storagePath: storagePath,
          durationMs: durationMs,
        ),
        // A poster chosen after the trim dialog opened belongs to a newer edit.
        if (media.thumbUrl != null && row['thumbUrl'] == media.thumbUrl)
          'thumbUrl': FieldValue.delete(),
      });
      return true;
    });
    if (!saved) throw StateError('Video changed before trim');
  }

  Future<void> delete(AvatarMedia media) async {
    final ref = collection(media.avatarId, media.type).doc(media.documentId);
    final matched = await _fs.runTransaction<bool>((tx) async {
      final current = await tx.get(ref);
      if (!current.exists) return true;
      final data = current.data()!;
      // A replacement at the same path is outside the confirmed selection.
      if ((data['url'] ?? '') != media.url ||
          (data['id'] ?? current.id) != media.id ||
          AvatarMedia.fromMap(data).createdAt != media.createdAt) {
        return false;
      }
      await requireGalleryEditable(tx, ref.parent.parent!, media);
      tx.delete(ref);
      return true;
    });
    if (!matched) throw StateError('Media changed before deletion');
  }

  Future<void> updateGalleryMetadata(
    AvatarMedia media, {
    double? aspectRatio,
    List<String>? tags,
  }) async {
    final Map<String, dynamic> updates = {};
    if (aspectRatio != null) updates['aspectRatio'] = aspectRatio;
    if (tags != null) updates['tags'] = tags;
    if (updates.isEmpty) return;
    final ref = collection(media.avatarId, media.type).doc(media.documentId);
    if (media.type != AvatarMediaType.image &&
        media.type != AvatarMediaType.video) {
      await ref.update(updates);
      return;
    }
    await _fs.runTransaction((tx) async {
      final row = (await tx.get(ref)).data();
      if (row == null ||
          row['url'] != media.url ||
          (row['id'] ?? ref.id) != media.id ||
          AvatarMedia.fromMap(row).createdAt != media.createdAt) {
        throw StateError('Media changed before metadata update');
      }
      await requireGalleryEditable(tx, ref.parent.parent!, media);
      tx.update(ref, updates);
    });
  }
}
