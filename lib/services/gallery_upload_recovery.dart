import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_storage/firebase_storage.dart';
import 'package:cloud_functions/cloud_functions.dart';

import '../models/media_models.dart';
import '../models/profile_media.dart';
import 'gallery_media_upload.dart';
import 'avatar_section_session.dart';
import 'media_service.dart';
import 'media_rights.dart';
import 'profile_media_update.dart';

/// Only explicitly reserved uploads can be recovered. An empty media slot alone
/// is never evidence that the owner wants to recreate a deleted document.
class GalleryUploadRecovery {
  static bool rejectedTrack(Object error) =>
      error is FirebaseFunctionsException &&
      error.details is Map &&
      const {
        'track-duration',
        'track-format',
      }.contains((error.details as Map)['reason']);

  static String trackErrorKey(Object error) =>
      error is FirebaseFunctionsException &&
          error.details is Map &&
          (error.details as Map)['reason'] == 'track-duration'
      ? 'music.trackLimit'
      : 'errorUploadFailed';
  GalleryUploadRecovery({required this.avatarId, required this.ownerUid});

  final String avatarId;
  final String ownerUid;
  final _db = FirebaseFirestore.instance;
  final _storage = FirebaseStorage.instance;

  CollectionReference<Map<String, dynamic>> get _jobs =>
      _db.collection('avatars').doc(avatarId).collection('galleryUploads');

  void _checkOwner() {
    if (FirebaseAuth.instance.currentUser?.uid != ownerUid) {
      throw StateError('Upload owner changed');
    }
  }

  Query<Map<String, dynamic>> get _pendingQuery => _jobs
      .where('ownerUid', isEqualTo: ownerUid)
      .where('state', whereIn: ['pending', 'ready']);

  Future<QuerySnapshot<Map<String, dynamic>>> _pending() =>
      _pendingQuery.get(const GetOptions(source: Source.server));

  /// A second selection of the same bytes can finish a pre-transfer profile
  /// reservation after a page reload. Distinct files keep distinct IDs.
  Future<GalleryMediaUpload?> pendingProfileFile(
    AvatarMediaType type,
    String name,
    int size,
    String checksum, {
    String? guidePhotoBefore,
  }) async {
    _checkOwner();
    for (final doc in (await _pending()).docs) {
      final row = doc.data();
      if (row['profile'] == true &&
          row['guidePhotoBefore'] == guidePhotoBefore &&
          row['rightsReceipt'] == doc.id &&
          row['type'] == type.name &&
          row['originalFileName'] == name &&
          row['byteLength'] == size &&
          row['contentMd5'] == checksum &&
          row['id'] == doc.id &&
          row['avatarId'] == avatarId &&
          row['bucket'] == _storage.bucket &&
          row['storagePath'] is String &&
          row['createdAt'] is int) {
        if (guidePhotoBefore != null) {
          final avatar = await _jobs.parent!.get(
            const GetOptions(source: Source.server),
          );
          if (avatar.data()?['guidePhotoUploadId'] != doc.id) continue;
        }
        return GalleryMediaUpload.fromPending(
          avatarId: avatarId,
          id: doc.id,
          type: type,
          createdAt: row['createdAt'],
          originalName: name,
          storagePath: row['storagePath'],
        );
      }
    }
    return null;
  }

  Future<void> reserve(
    GalleryMediaUpload upload,
    AvatarMedia draft,
    int size,
    String checksum, {
    required MediaRights rights,
    bool profile = false,
    String? guidePhotoBefore,
  }) async {
    _checkOwner();
    final job = _jobs.doc(upload.id);
    final target = MediaService()
        .collection(avatarId, upload.type)
        .doc(upload.id);
    final reserved = await _db.runTransaction<bool>((tx) async {
      final current = (await tx.get(job)).data();
      if ((await tx.get(target)).exists) return false;
      if (current != null) {
        return (current['state'] == 'pending' || current['state'] == 'ready') &&
            current['ownerUid'] == ownerUid &&
            current['rightsReceipt'] == upload.id &&
            (current['profile'] == true) == profile &&
            current['guidePhotoBefore'] == guidePhotoBefore &&
            current['storagePath'] == upload.storagePath &&
            current['byteLength'] == size &&
            current['contentMd5'] == checksum &&
            current['createdAt'] == upload.createdAt;
      }
      if (guidePhotoBefore != null) {
        final avatar = _jobs.parent!;
        final fields = (await tx.get(avatar)).data();
        if (!profile ||
            upload.type != AvatarMediaType.image ||
            fields == null ||
            fields['userId'] != ownerUid ||
            ProfileMedia.key(
                  ProfileMedia.fromAvatar(fields, video: false).hero ?? '',
                ) !=
                guidePhotoBefore) {
          throw StateError('Profile photo changed');
        }
        tx.update(avatar, {'guidePhotoUploadId': upload.id});
      }
      tx.set(job, {
        ...upload.creationFields(draft),
        if (!rights.paid) 'isFree': true,
        ...rights.record(
          tx,
          target,
          upload.id,
          upload.storagePath,
          checksum: checksum,
        ),
        'state': 'pending',
        if (profile) 'profile': true,
        'guidePhotoBefore': ?guidePhotoBefore,
        'ownerUid': ownerUid,
        'bucket': _storage.bucket,
        'byteLength': size,
        'contentMd5': checksum,
      });
      return true;
    });
    if (!reserved) throw StateError('Media upload ID already in use');
  }

  Future<AvatarMedia> publish(
    GalleryMediaUpload upload,
    AvatarMedia media, {
    void Function(ProfileMediaUpdate)? onProfileCommitted,
  }) async {
    _checkOwner();
    final job = _jobs.doc(upload.id);
    final target = MediaService()
        .collection(avatarId, upload.type)
        .doc(upload.id);
    if (upload.type == AvatarMediaType.audio) {
      try {
        await FirebaseFunctions.instanceFor(region: 'us-central1')
            .httpsCallable(
              'verifyGalleryTrack',
              options: HttpsCallableOptions(
                timeout: const Duration(minutes: 2),
              ),
            )
            .call({
              'avatarId': avatarId,
              'documentId': upload.id,
              'url': media.url,
            });
      } on FirebaseFunctionsException catch (error) {
        if (error.code == 'aborted') {
          throw StateError('Media upload changed or cancelled');
        }
        rethrow;
      }
      _checkOwner();
    }
    ProfileMediaUpdate? profileUpdate;
    final result = await _db.runTransaction<AvatarMedia?>((tx) async {
      profileUpdate = null;
      final pending = (await tx.get(job)).data();
      final existing = (await tx.get(target)).data();
      if (pending != null &&
          ((pending['state'] != 'pending' && pending['state'] != 'ready') ||
              pending['ownerUid'] != ownerUid ||
              pending['storagePath'] != upload.storagePath ||
              pending['type'] != upload.type.name ||
              pending['bucket'] != _storage.bucket ||
              pending['createdAt'] != upload.createdAt)) {
        return null;
      }
      if (existing != null) {
        if (pending?['profile'] == true ||
            (existing['id'] ?? target.id) != upload.id ||
            existing['createdAt'] != upload.createdAt ||
            (existing['storagePath'] != null &&
                existing['storagePath'] != upload.storagePath) ||
            (existing['storagePath'] == null && existing['url'] != media.url)) {
          return null;
        }
        if (pending != null) tx.delete(job);
        return upload.existingMedia(existing, media);
      }
      if (pending == null || pending['rightsReceipt'] != upload.id) return null;
      if (pending['profile'] == true) {
        final avatar = target.parent.parent!;
        final fields = (await tx.get(avatar)).data();
        if (fields == null ||
            fields['userId'] != ownerUid ||
            (upload.type != AvatarMediaType.image &&
                upload.type != AvatarMediaType.video)) {
          return null;
        }
        final previousPhoto = pending['guidePhotoBefore'];
        final currentIntent = fields['guidePhotoUploadId'] == upload.id;
        final selectPhoto =
            currentIntent &&
            previousPhoto is String &&
            ProfileMedia.key(
                  ProfileMedia.fromAvatar(fields, video: false).hero ?? '',
                ) ==
                previousPhoto;
        if (previousPhoto == null || selectPhoto) {
          profileUpdate = profileMediaUpdate(
            fields,
            video: upload.type == AvatarMediaType.video,
            retrain: true,
            change: (selection) {
              selection.add(media.url);
              if (selectPhoto) selection.select(media.url);
            },
          );
        }
        // A newer edit keeps its selection; the uploaded file remains in the gallery.
        final changes = profileUpdate?.fields ?? <String, dynamic>{};
        if (previousPhoto != null && currentIntent) {
          changes['guidePhotoUploadId'] = FieldValue.delete();
        }
        if (changes.isNotEmpty) tx.update(avatar, changes);
      }
      tx.set(target, {
        ...upload.creationFields(media),
        if (pending.containsKey('explicitContent'))
          'explicitContent': pending['explicitContent'] == true,
        if (upload.type == AvatarMediaType.audio)
          'durationMs': pending['verifiedTrack']['durationMs'],
        if (pending['rightsMode'] == 'free') 'isFree': true,
        for (final key in [
          'rightsReceipt',
          'rightsUid',
          'rightsMode',
          'rightsAt',
        ])
          key: pending[key],
        'mediaCreatedAt': FieldValue.serverTimestamp(),
      });
      tx.delete(job);
      return media;
    });
    if (result == null) throw StateError('Media upload changed or cancelled');
    if (profileUpdate case final update?) {
      onProfileCommitted?.call(update);
      return result;
    }
    if (result.mediaCreatedAt != null) return result;
    // Capture the committed server stamp for an immediate gallery edit.
    final stored = (await target.get(
      const GetOptions(source: Source.server),
    )).data();
    if (stored == null ||
        stored['createdAt'] != upload.createdAt ||
        (stored['storagePath'] != null
            ? stored['storagePath'] != upload.storagePath
            : stored['url'] != media.url) ||
        (stored['id'] ?? target.id) != upload.id) {
      throw StateError('Media upload changed after publication');
    }
    return upload.existingMedia(stored, media);
  }

  Future<void> cancel(GalleryMediaUpload upload) async {
    _checkOwner();
    final ref = _jobs.doc(upload.id);
    await _db.runTransaction((tx) async {
      final row = (await tx.get(ref)).data();
      if (row?['state'] == 'pending' &&
          row?['ownerUid'] == ownerUid &&
          row?['storagePath'] == upload.storagePath) {
        // Retain the cancellation until TTL to catch an already-started transfer.
        tx.update(ref, {
          'state': 'cancelled',
          'expiresAt': Timestamp.fromDate(
            DateTime.now().toUtc().add(const Duration(days: 10)),
          ),
        });
      }
    });
  }

  bool matchesObject(
    FullMetadata object,
    GalleryMediaUpload upload,
    int size,
    String checksum,
  ) {
    final markers = object.customMetadata;
    return object.fullPath == upload.storagePath &&
        markers?['ownerUid'] == ownerUid &&
        markers?['mediaId'] == upload.id &&
        markers?['type'] == upload.type.name &&
        object.size == size &&
        object.md5Hash == checksum;
  }

  Future<List<AvatarMedia>> resume({
    AvatarSectionSession? visit,
    Future<bool> Function(GalleryMediaUpload upload)? discardMissing,
    bool profileOnly = false,
    void Function(ProfileMediaUpdate)? onProfileCommitted,
  }) async {
    _checkOwner();
    final key = '${_jobs.path}/pending';
    final pending =
        visit == null ||
            !visit.hasLiveOwner ||
            visit.uid != ownerUid ||
            visit.avatarId != avatarId
        ? await _pending()
        : await visit.rows(key, _pendingQuery, fresh: !visit.hasLiveRows(key));
    if (pending.metadata.isFromCache || pending.metadata.hasPendingWrites) {
      return [];
    }
    final recovered = <AvatarMedia>[];
    for (final doc in pending.docs) {
      _checkOwner();
      final row = doc.data();
      // A profile upload may only be published together with its profile slot.
      if ((row['profile'] == true) != profileOnly ||
          row['rightsReceipt'] != doc.id) {
        continue;
      }
      final type = AvatarMediaType.values
          .where((t) => t.name == row['type'])
          .firstOrNull;
      if (type == null ||
          row['id'] != doc.id ||
          row['avatarId'] != avatarId ||
          row['bucket'] != _storage.bucket ||
          row['storagePath'] is! String ||
          row['createdAt'] is! int ||
          row['originalFileName'] is! String) {
        continue;
      }
      final path = row['storagePath'] as String;
      final folder = type == AvatarMediaType.audio
          ? 'audio'
          : MediaService.collectionName(type);
      if (!path.startsWith('avatars/$avatarId/$folder/') ||
          path.split('/').length != 4) {
        continue;
      }
      final upload = GalleryMediaUpload.fromPending(
        avatarId: avatarId,
        type: type,
        id: doc.id,
        storagePath: path,
        createdAt: row['createdAt'],
        originalName: row['originalFileName'],
      );
      final ref = _storage.ref(path);
      try {
        final object = await ref.getMetadata();
        if (row['byteLength'] is! int ||
            row['contentMd5'] is! String ||
            !matchesObject(
              object,
              upload,
              row['byteLength'],
              row['contentMd5'],
            )) {
          continue;
        }
        final url = await ref.getDownloadURL();
        final media = AvatarMedia.fromMap({
          ...row,
          'url': url,
        }, documentId: doc.id);
        recovered.add(
          await publish(upload, media, onProfileCommitted: onProfileCommitted),
        );
      } on FirebaseException catch (error) {
        if (rejectedTrack(error)) {
          await cancel(upload);
          continue;
        }
        // An active transfer and an interrupted pre-transfer intent both have no object yet.
        if (error.code != 'object-not-found') rethrow;
        if (discardMissing != null && await discardMissing(upload)) {
          await cancel(upload);
        }
      } on StateError {
        // A different tab may already have cancelled, edited or removed this item.
        _checkOwner();
      }
    }
    return recovered;
  }
}
