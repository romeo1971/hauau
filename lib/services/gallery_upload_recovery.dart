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
import 'owner_start_session.dart';
import 'profile_media_update.dart';
import 'profile_video_export.dart';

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

  // Only the profile's recovery pass sees unacknowledged cancellations.
  // A new file selection must never reuse a cancelled reservation.
  Query<Map<String, dynamic>> get _profileRecoveryQuery => _jobs.where(
    Filter.and(
      Filter('ownerUid', isEqualTo: ownerUid),
      Filter.or(
        Filter('state', whereIn: ['pending', 'ready']),
        Filter('heroOutput.quotaPending', isEqualTo: true),
      ),
    ),
  );

  static String? heroQuotaNotice(Map<String, dynamic>? row) {
    final outcome = row?['heroOutput'];
    if (row?['state'] != 'cancelled' ||
        row?['profile'] != true ||
        row?['convertHero'] != true ||
        row?['type'] != 'video' ||
        outcome is! Map ||
        outcome['error'] != 'resource-exhausted' ||
        outcome['quotaPending'] != true) {
      return null;
    }
    final id = outcome['noticeId'];
    return id is String && id.isNotEmpty ? id : null;
  }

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
    bool convertHero = false,
    bool fullProfileVideo = false,
  }) async {
    _checkOwner();
    for (final doc in (await _pending()).docs) {
      final row = doc.data();
      if (row['profile'] == true &&
          (row['convertHero'] == true) == convertHero &&
          (row['fullProfileVideo'] == true) == fullProfileVideo &&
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
    bool convertHero = false,
    bool fullProfileVideo = false,
    String? guidePhotoBefore,
  }) async {
    _checkOwner();
    if (convertHero && (!profile || upload.type != AvatarMediaType.video)) {
      throw StateError('Expected a new profile video');
    }
    if (profile &&
        upload.type == AvatarMediaType.video &&
        !ProfileVideoExport.acceptsDuration(draft.durationMs)) {
      throw const FormatException('Hero video');
    }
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
            (current['convertHero'] == true) == convertHero &&
            (current['fullProfileVideo'] == true) == fullProfileVideo &&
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
        if (convertHero) 'convertHero': true,
        if (fullProfileVideo) 'fullProfileVideo': true,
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

  Future<bool> _claimQuotaNotice(
    OwnerLogin? login,
    String id,
    String noticeId,
  ) async {
    if (login?.uid != ownerUid || currentOwnerLogin() != login) return false;
    try {
      final response =
          await FirebaseFunctions.instanceFor(
            region: 'us-central1',
          ).httpsCallable('finishHeroMp4').call({
            'avatarId': avatarId,
            'documentId': id,
            'noticeId': noticeId,
          });
      final data = response.data;
      return data is Map &&
          data['claimed'] == true &&
          currentOwnerLogin() == login;
    } on FirebaseException catch (error) {
      // Both callers already hold a server-confirmed cancellation. If the
      // acknowledgement is lost after commit, still tell the current owner.
      // An uncommitted acknowledgement can repeat on the next visit.
      return currentOwnerLogin() == login &&
          const {
            'unavailable',
            'deadline-exceeded',
            'network-request-failed',
          }.contains(error.code);
    }
  }

  Future<({int durationMs, String url})> finishHeroMp4(
    GalleryMediaUpload upload,
  ) async {
    final login = currentOwnerLogin();
    try {
      return await _convertHero(upload);
    } on FirebaseFunctionsException catch (error) {
      if (error.code != 'resource-exhausted') rethrow;
      final details = error.details;
      final notice = details is Map ? details['noticeId'] : null;
      if (notice is String &&
          notice.isNotEmpty &&
          !await _claimQuotaNotice(login, upload.id, notice)) {
        throw StateError('Hero upload closed');
      }
      rethrow;
    }
  }

  Future<({int durationMs, String url})> _convertHero(
    GalleryMediaUpload upload,
  ) async {
    _checkOwner();
    final finish = FirebaseFunctions.instanceFor(region: 'us-central1')
        .httpsCallable(
          'finishHeroMp4',
          options: HttpsCallableOptions(timeout: const Duration(minutes: 4)),
        );
    final ids = {'avatarId': avatarId, 'documentId': upload.id};
    Map result;
    try {
      result = (await finish.call(ids)).data as Map;
    } on FirebaseFunctionsException catch (error) {
      if (error.code != 'aborted' ||
          error.details is! Map ||
          (error.details as Map)['reason'] != 'hero-busy') {
        rethrow;
      }
      // Another tab or the previous document is already converting this exact
      // upload. Stop listening on completion, cancellation or lease expiry.
      _checkOwner();
      final updates = await _jobs
          .doc(upload.id)
          .snapshots(includeMetadataChanges: true)
          .where(
            (doc) =>
                !doc.metadata.isFromCache &&
                !doc.metadata.hasPendingWrites &&
                (doc.data()?['heroLease'] == null ||
                    doc.data()?['state'] == 'cancelled'),
          )
          .timeout(
            const Duration(seconds: 195),
            onTimeout: (sink) => sink.close(),
          )
          .take(1)
          .toList();
      final snapshot = updates.firstOrNull;
      _checkOwner();
      final noticeId = heroQuotaNotice(snapshot?.data());
      if (noticeId != null) {
        throw FirebaseFunctionsException(
          code: 'resource-exhausted',
          message: 'Storage quota reached.',
          details: {'noticeId': noticeId},
        );
      }
      if (snapshot != null &&
          (!snapshot.exists || snapshot.data()?['state'] == 'cancelled')) {
        throw StateError('Hero upload closed');
      }
      result =
          (snapshot?.data()?['heroOutput'] ?? (await finish.call(ids)).data)
              as Map;
    }
    _checkOwner();
    return (
      durationMs: result['durationMs'] as int,
      url: result['url'] as String,
    );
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
      if (pending['convertHero'] == true &&
          (pending['heroOutput']?['url'] != media.url ||
              pending['heroOutput']?['durationMs'] != media.durationMs)) {
        return null;
      }
      if (pending['profile'] == true) {
        if (upload.type == AvatarMediaType.video &&
            !ProfileVideoExport.acceptsDuration(media.durationMs)) {
          throw const FormatException('Hero video');
        }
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
      final published = <String, dynamic>{
        ...upload.creationFields(media),
        if (pending['storagePermit']?['storageTier'] == 'premium') ...{
          'storageTier': 'premium',
          'storageTierOwner': ownerUid,
        },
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
      };
      final confirmed = upload.existingMedia(published, media);
      tx.set(target, {
        ...published,
        'mediaCreatedAt': FieldValue.serverTimestamp(),
      });
      tx.delete(job);
      return confirmed;
    });
    if (result == null) throw StateError('Media upload changed or cancelled');
    _checkOwner();
    if (profileUpdate case final update?) {
      onProfileCommitted?.call(update);
    }
    // The transaction has committed. A second network read must never turn
    // that success into a retry. The gallery listener supplies mediaCreatedAt.
    return result;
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
    String checksum, {
    bool convertHero = false,
  }) {
    final markers = object.customMetadata;
    return object.fullPath == upload.storagePath &&
        markers?['ownerUid'] == ownerUid &&
        markers?['mediaId'] == upload.id &&
        markers?['type'] == upload.type.name &&
        ((object.size == size && object.md5Hash == checksum) ||
            (convertHero && markers?['heroSourceMd5'] == checksum));
  }

  Future<List<AvatarMedia>> resume({
    AvatarSectionSession? visit,
    Future<bool> Function(GalleryMediaUpload upload)? discardMissing,
    bool profileOnly = false,
    void Function(ProfileMediaUpdate)? onProfileCommitted,
    void Function()? onHeroStorageFull,
    void Function()? onRecoveryError,
  }) async {
    _checkOwner();
    final login = currentOwnerLogin();
    final notices = profileOnly && onHeroStorageFull != null;
    final query = notices ? _profileRecoveryQuery : _pendingQuery;
    final key = '${_jobs.path}/${notices ? 'profileRecovery' : 'pending'}';
    final pending =
        visit == null ||
            !visit.hasLiveOwner ||
            visit.uid != ownerUid ||
            visit.avatarId != avatarId
        ? await query.get(const GetOptions(source: Source.server))
        : await visit.rows(key, query, fresh: !visit.hasLiveRows(key));
    if (pending.metadata.isFromCache || pending.metadata.hasPendingWrites) {
      return [];
    }
    final recovered = <AvatarMedia>[];
    var quotaReported = false;
    void reportQuota() {
      if (!quotaReported &&
          login?.uid == ownerUid &&
          currentOwnerLogin() == login) {
        quotaReported = true;
        onHeroStorageFull?.call();
      }
    }

    Future<void> reportCancelled(String id, Map<String, dynamic>? row) async {
      final notice = heroQuotaNotice(row);
      if (notices &&
          notice != null &&
          await _claimQuotaNotice(login, id, notice)) {
        reportQuota();
      }
    }

    Future<void> resumeOne(
      QueryDocumentSnapshot<Map<String, dynamic>> doc,
    ) async {
      final row = doc.data();
      // A profile upload may only be published together with its profile slot.
      if ((row['profile'] == true) != profileOnly ||
          row['rightsReceipt'] != doc.id) {
        return;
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
        return;
      }
      final path = row['storagePath'] as String;
      final folder = type == AvatarMediaType.audio
          ? 'audio'
          : MediaService.collectionName(type);
      if (!path.startsWith('avatars/$avatarId/$folder/') ||
          path.split('/').length != 4) {
        return;
      }
      if (row['state'] == 'cancelled') {
        await reportCancelled(doc.id, row);
        return;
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
      final convertHero =
          profileOnly &&
          type == AvatarMediaType.video &&
          row['convertHero'] == true;
      try {
        final object = await ref.getMetadata();
        if (currentOwnerLogin() != login) return;
        if (row['byteLength'] is! int ||
            row['contentMd5'] is! String ||
            !matchesObject(
              object,
              upload,
              row['byteLength'],
              row['contentMd5'],
              convertHero: convertHero,
            )) {
          return;
        }
        final hero = convertHero ? await finishHeroMp4(upload) : null;
        // A pre-limit reservation without a verified length must not publish
        // a long original on reload. Leave it available for explicit re-selection.
        if (profileOnly &&
            type == AvatarMediaType.video &&
            !ProfileVideoExport.acceptsDuration(
              hero?.durationMs ?? row['durationMs'],
            )) {
          return;
        }
        final url = hero?.url ?? await ref.getDownloadURL();
        if (currentOwnerLogin() != login) return;
        final media = AvatarMedia.fromMap({
          ...row,
          if (hero != null) 'durationMs': hero.durationMs,
          'url': url,
        }, documentId: doc.id);
        recovered.add(
          await publish(
            upload,
            media,
            onProfileCommitted: (update) {
              if (currentOwnerLogin() == login) {
                onProfileCommitted?.call(update);
              }
            },
          ),
        );
      } on FirebaseException catch (error) {
        if (currentOwnerLogin() != login) return;
        if (convertHero &&
            error is FirebaseFunctionsException &&
            (error.code == 'aborted' ||
                error.code == 'internal' ||
                error.code == 'failed-precondition' ||
                error.code == 'resource-exhausted')) {
          // A conversion or quota failure belongs to this Hero only.
          _checkOwner();
          if (error.code == 'resource-exhausted') reportQuota();
          return;
        }
        if (rejectedTrack(error)) {
          await cancel(upload);
          return;
        }
        // An active transfer and an interrupted pre-transfer intent both have no object yet.
        if (error.code != 'object-not-found') rethrow;
        if (notices && convertHero) {
          // Cleanup can remove the object between the pending query and getMetadata.
          try {
            final latest = await doc.reference.get(
              const GetOptions(source: Source.server),
            );
            if (!latest.exists || latest.data()?['state'] == 'cancelled') {
              await reportCancelled(doc.id, latest.data());
              return;
            }
          } on FirebaseException {
            return;
          }
        }
        if (discardMissing != null &&
            currentOwnerLogin() == login &&
            await discardMissing(upload) &&
            currentOwnerLogin() == login) {
          await cancel(upload);
        }
      } on StateError {
        // A different tab may already have cancelled, edited or removed this item.
        _checkOwner();
      }
    }

    // Keep an unreadable reservation for the next visit. Neither its Storage
    // error nor a failed cancellation invalidates other jobs in this session.
    bool failed = false;
    for (final doc in pending.docs) {
      if (currentOwnerLogin() != login) break;
      _checkOwner();
      try {
        await resumeOne(doc);
      } catch (_) {
        if (currentOwnerLogin() != login) break;
        _checkOwner();
        failed = true;
      }
    }
    if (failed && currentOwnerLogin() == login) onRecoveryError?.call();
    return currentOwnerLogin() == login ? recovered : [];
  }
}
