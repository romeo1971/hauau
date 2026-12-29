import 'dart:io';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';
import '../models/avatar_data.dart';
import 'firebase_storage_service.dart';
import 'owner_start_session.dart';
import 'owner_avatar_pager.dart';
export 'owner_avatar_pager.dart' show OwnerAvatarPager, OwnerAvatarPage;
import 'public_avatar_service.dart' show PublicAvatarService;
import 'account_profile_documents.dart';
import 'avatar_guide_draft.dart';
import '../web/web_helpers.dart' as web;

class AvatarGuideInProgress implements Exception {
  const AvatarGuideInProgress();
}

class AvatarService {
  static const _guideField = 'activeAvatarGuideId';

  final FirebaseAuth _auth = FirebaseAuth.instance;
  final FirebaseFirestore _fs = FirebaseFirestore.instance;
  OwnerAvatarPager ownerListPages(OwnerLogin owner) =>
      firestoreOwnerAvatarPager(_fs, owner);

  CollectionReference<Map<String, dynamic>> get _avatarsCollection =>
      _fs.collection('avatars');

  Query<Map<String, dynamic>> _ownedAvatars(String uid) => _avatarsCollection
      .where('userId', isEqualTo: uid)
      .orderBy('createdAt', descending: true);

  Stream<String?> watchActiveGuide(String uid) {
    final owner = currentOwnerLogin();
    if (owner == null || owner.uid != uid) return const Stream.empty();
    final session = OwnerStartSession.forOwner(uid);
    return AccountProfileDocuments.instance
        .watch(uid)
        .takeWhile((_) => currentOwnerLogin() == owner)
        .where(
          (doc) => !doc.metadata.isFromCache && !doc.metadata.hasPendingWrites,
        )
        .map((doc) => doc.data()?[_guideField] as String?)
        .distinct()
        .handleError((Object error, StackTrace stack) {
          if (!AccountProfileDocuments.isTransientError(error)) {
            session?.invalidateProfile();
          }
          Error.throwWithStackTrace(error, stack);
        });
  }

  static AvatarData? openGuide(
    Iterable<AvatarData> avatars,
    String? activeId,
  ) => selectGuide(avatars, activeId, (a) => a.id, (a) => a.needsMediaSetup);

  static T? selectGuide<T>(
    Iterable<T> avatars,
    String? activeId,
    String Function(T) id,
    bool Function(T) needsMediaSetup,
  ) {
    T? pending;
    for (final avatar in avatars) {
      if (id(avatar) == activeId) return avatar;
      if (pending == null && needsMediaSetup(avatar)) pending = avatar;
    }
    return pending;
  }

  Future<({AvatarData avatar, Object? checkpoint})?> beginGuide(
    String id,
    String uid,
  ) async {
    if (_auth.currentUser?.uid != uid) return null;
    final session = OwnerStartSession.forOwner(uid);
    final profile = _fs.collection('users').doc(uid);
    return _fs.runTransaction((tx) async {
      final user = (await tx.get(profile)).data();
      final active = user?[_guideField] as String?;
      final data = (await tx.get(_avatarsCollection.doc(id))).data();
      if (data == null || data['userId'] != uid) return null;
      final avatar = AvatarData.fromMap({...data, 'id': id});
      if (active == id) {
        return (
          avatar: avatar,
          checkpoint: user?[AvatarGuideDraft.checkpointField],
        );
      }
      if (!avatar.needsMediaSetup) return null;
      if (active != null) {
        // An interrupted deletion may leave the old pointer on the profile.
        final owned = await _avatarsCollection
            .where('userId', isEqualTo: uid)
            .where(FieldPath.documentId, isEqualTo: active)
            .limit(1)
            .get(const GetOptions(source: Source.server));
        if (owned.docs.isNotEmpty) throw const AvatarGuideInProgress();
      }
      session?.invalidateProfile();
      tx.set(profile, {_guideField: id}, SetOptions(merge: true));
      return (avatar: avatar, checkpoint: null);
    });
  }

  Future<bool> finishGuide(AvatarData avatar) async {
    if (_auth.currentUser?.uid != avatar.userId) return false;
    final session = OwnerStartSession.forOwner(avatar.userId);
    final profile = _fs.collection('users').doc(avatar.userId);
    return _fs.runTransaction((tx) async {
      final active = (await tx.get(profile)).data()?[_guideField];
      final data = (await tx.get(_avatarsCollection.doc(avatar.id))).data();
      if (data == null || data['userId'] != avatar.userId) return false;
      final saved = AvatarData.fromMap(data);
      if (saved.needsMediaSetup ||
          saved.setupMediaUrls[1] != avatar.setupMediaUrls[1]) {
        return false;
      }
      if (active == avatar.id) {
        session?.invalidateProfile();
        tx.update(profile, {
          _guideField: FieldValue.delete(),
          AvatarGuideDraft.checkpointField: FieldValue.delete(),
        });
      }
      return true;
    });
  }

  /// Erstelle einen neuen Avatar
  Future<AvatarData?> createAvatar({
    required String firstName,
    String? nickname,
    String? lastName,
    DateTime? birthDate,
    DateTime? deathDate,
    File? avatarImage,
    List<File>? images,
    List<File>? videos,
    List<File>? textFiles,
    List<String>? writtenTexts,
    bool isPublic = false,
    ({
      OwnerLogin owner,
      List<String> images,
      List<String> videos,
      List<String> texts,
      String hero,
    })?
    uploaded,
  }) async {
    try {
      final user = _auth.currentUser;
      if (user == null) throw Exception('Benutzer nicht angemeldet');
      final session = OwnerStartSession.forOwner(user.uid);

      final profile = _fs.collection('users').doc(user.uid);
      const server = GetOptions(source: Source.server);
      final previous =
          (await profile.get(server)).data()?[_guideField] as String?;
      final owner = ownerLoginFor(user);
      if (owner == null || owner != currentOwnerLogin()) {
        throw StateError('Owner session changed');
      }
      if (uploaded != null) {
        bool owned(List<String> urls, String folder) => urls.every(
          (url) => FirebaseStorageService.pathFromUrl(
            url,
          ).startsWith('users/${owner.uid}/uploads/$folder/'),
        );
        if (uploaded.owner != owner ||
            !uploaded.images.contains(uploaded.hero) ||
            !owned(uploaded.images, 'images') ||
            !owned(uploaded.videos, 'videos') ||
            !owned(uploaded.texts, 'texts') ||
            avatarImage != null ||
            images != null ||
            videos != null ||
            textFiles != null) {
          throw StateError('Upload changed');
        }
      }
      final pager = ownerListPages(owner);
      try {
        if (await pager.findPendingGuide(previous) != null) {
          throw const AvatarGuideInProgress();
        }
      } finally {
        pager.dispose();
      }

      final now = DateTime.now();
      final avatarId = _avatarsCollection.doc().id;

      // Avatar-Bild hochladen
      String? avatarImageUrl = uploaded?.hero;
      if (avatarImage != null) {
        avatarImageUrl = await FirebaseStorageService.uploadImage(
          avatarImage,
          customPath:
              'avatars/$avatarId/avatar_${now.millisecondsSinceEpoch}.jpg',
        );
      }

      // Bilder hochladen
      List<String> imageUrls = [...?uploaded?.images];
      if (images != null && images.isNotEmpty) {
        for (int i = 0; i < images.length; i++) {
          final url = await FirebaseStorageService.uploadImage(
            images[i],
            customPath:
                'avatars/$avatarId/images/${now.millisecondsSinceEpoch}_$i.jpg',
          );
          if (url != null) imageUrls.add(url);
        }
      }

      // Videos hochladen
      List<String> videoUrls = [...?uploaded?.videos];
      if (videos != null && videos.isNotEmpty) {
        for (int i = 0; i < videos.length; i++) {
          final url = await FirebaseStorageService.uploadVideo(
            videos[i],
            customPath:
                'avatars/$avatarId/videos/${now.millisecondsSinceEpoch}_$i.mp4',
          );
          if (url != null) videoUrls.add(url);
        }
      }

      // Textdateien hochladen
      List<String> textFileUrls = [...?uploaded?.texts];
      if (textFiles != null && textFiles.isNotEmpty) {
        for (int i = 0; i < textFiles.length; i++) {
          final url = await FirebaseStorageService.uploadTextFile(
            textFiles[i],
            customPath:
                'avatars/$avatarId/texts/${now.millisecondsSinceEpoch}_$i.txt',
          );
          if (url != null) textFileUrls.add(url);
        }
      }

      // Alter berechnen
      int? calculatedAge;
      if (birthDate != null) {
        if (deathDate != null) {
          calculatedAge = deathDate.difference(birthDate).inDays ~/ 365;
        } else {
          calculatedAge = now.difference(birthDate).inDays ~/ 365;
        }
      }

      final avatarData = AvatarData(
        id: avatarId,
        userId: user.uid,
        firstName: firstName,
        nickname: nickname,
        lastName: lastName,
        birthDate: birthDate,
        deathDate: deathDate,
        calculatedAge: calculatedAge,
        avatarImageUrl: avatarImageUrl,
        imageUrls: imageUrls,
        videoUrls: videoUrls,
        textFileUrls: textFileUrls,
        writtenTexts: writtenTexts ?? [],
        createdAt: now,
        updatedAt: now,
        training: {
          'status': 'pending',
          'startedAt': null,
          'finishedAt': null,
          'lastRunAt': null,
          'progress': 0.0,
          'totalDocuments':
              (writtenTexts?.length ?? 0) +
              imageUrls.length +
              videoUrls.length +
              textFileUrls.length,
          'totalFiles': {
            'texts': writtenTexts?.length ?? 0,
            'images': imageUrls.length,
            'videos': videoUrls.length,
            'others': textFileUrls.length,
          },
          'totalChunks': 0,
          'chunkSize': 0,
          'totalTokens': 0,
          'vector': null,
          'lastError': null,
          'jobId': null,
          'needsRetrain': false,
        },
      );

      final payload = avatarData.toMap();

      final created = await _fs.runTransaction((tx) async {
        final active = (await tx.get(profile)).data()?[_guideField];
        if (currentOwnerLogin() != owner) {
          throw StateError('Owner session changed');
        }
        if (active != null && active != previous) return false;
        tx.set(_avatarsCollection.doc(avatarId), payload);
        tx.set(profile, {
          _guideField: avatarId,
          'isOnboarded': true,
          'updatedAt': now.millisecondsSinceEpoch,
        }, SetOptions(merge: true));
        return true;
      });
      if (!created) throw const AvatarGuideInProgress();
      if (session?.profile?.activeGuideId == previous) {
        session?.saveProfile(true, avatarId);
      }
      return avatarData;
    } on AvatarGuideInProgress {
      rethrow;
    } on FirebaseException catch (e) {
      // Zusätzliche Diagnoseausgabe
      debugPrint(
        'Firestore error on createAvatar: code=${e.code} message=${e.message}',
      );
      rethrow;
    } catch (e) {
      debugPrint('Fehler beim Erstellen des Avatars: $e');
      return null;
    }
  }

  /// Der erste gespeicherte Avatar schließt den persönlichen Einstieg ab.
  Stream<bool> watchAvatarOnboarding(String uid) async* {
    final owner = currentOwnerLogin();
    if (owner == null || owner.uid != uid) return;
    final profile = _fs.collection('users').doc(uid);
    final session = OwnerStartSession.forOwner(uid);
    bool? previous = session?.profile?.onboarded;
    if (previous != null) yield previous;
    try {
      bool? previousFlag;
      // The shared profile stream reconnects after transport failures. An
      // await-for would otherwise cancel this route's subscription on error.
      final profiles = AccountProfileDocuments.instance
          .watch(uid)
          .handleError(
            (Object _) {},
            test: (error) =>
                error is Object &&
                AccountProfileDocuments.isTransientError(error),
          );
      await for (final snapshot in profiles) {
        if (currentOwnerLogin() != owner) return;
        if (snapshot.metadata.hasPendingWrites) continue;
        if (snapshot.metadata.isFromCache && (kIsWeb || previous != null)) {
          continue;
        }
        final data = snapshot.data();
        final flag = data?['isOnboarded'] == true;
        var onboarded = flag;
        var migrateProfile = false;
        var confirmed = !snapshot.metadata.isFromCache;
        if (!flag) {
          if (previousFlag == false && previous != null) {
            onboarded = previous;
          } else {
            // Accounts created before isOnboarded keep their original migration.
            final existing = await _avatarsCollection
                .where('userId', isEqualTo: uid)
                .limit(1)
                .get(
                  GetOptions(
                    source: kIsWeb ? Source.server : Source.serverAndCache,
                  ),
                );
            if (currentOwnerLogin() != owner) return;
            if (kIsWeb &&
                (existing.metadata.isFromCache ||
                    existing.metadata.hasPendingWrites)) {
              continue;
            }
            onboarded =
                existing.docs.isNotEmpty && !existing.metadata.hasPendingWrites;
            confirmed = confirmed && !existing.metadata.isFromCache;
            migrateProfile = onboarded && !existing.metadata.isFromCache;
          }
        }
        if (confirmed) {
          previousFlag = flag;
          session?.saveProfile(onboarded, data?[_guideField] as String?);
        }
        if (previous != onboarded) {
          previous = onboarded;
          yield onboarded;
        }
        if (migrateProfile && currentOwnerLogin() == owner) {
          await profile.set({'isOnboarded': true}, SetOptions(merge: true));
        }
      }
    } catch (error) {
      if (!AccountProfileDocuments.isTransientError(error)) {
        session?.invalidateProfile();
      }
      rethrow;
    }
  }

  /// Resolve a restored card only on interaction. A partial card is never edited.
  Future<AvatarData?> confirmedOwnerAvatar(String id, String uid) async {
    final owner = currentOwnerLogin();
    if (owner == null || owner.uid != uid) return null;
    final doc = await _avatarsCollection
        .doc(id)
        .get(const GetOptions(source: Source.server));
    final data = doc.data();
    if (currentOwnerLogin() != owner ||
        data == null ||
        data['userId'] != uid ||
        doc.metadata.isFromCache ||
        doc.metadata.hasPendingWrites) {
      return null;
    }
    return AvatarData.fromMap({...data, 'id': doc.id});
  }

  Future<List<AvatarData>> getUserAvatars({
    bool requireServer = false,
    int? limit,
  }) async {
    try {
      final user = _auth.currentUser;
      if (user == null) return [];

      final owned = _ownedAvatars(user.uid);
      final querySnapshot = await (limit == null ? owned : owned.limit(limit))
          .get(
            GetOptions(
              source: requireServer ? Source.server : Source.serverAndCache,
            ),
          );
      if (_auth.currentUser?.uid != user.uid) return [];
      if (requireServer &&
          (querySnapshot.metadata.isFromCache ||
              querySnapshot.metadata.hasPendingWrites)) {
        throw FirebaseException(plugin: 'cloud_firestore', code: 'unavailable');
      }

      return querySnapshot.docs
          .map(
            (doc) => AvatarData.fromMap(
              {...doc.data(), 'id': doc.id},
              confirmedOwnerRow:
                  !querySnapshot.metadata.isFromCache &&
                  !querySnapshot.metadata.hasPendingWrites,
            ),
          )
          .toList();
    } on FirebaseException {
      // Reiche spezifische Firestore-Fehler nach oben weiter (Index, Rules etc.)
      rethrow;
    } catch (e) {
      if (requireServer) rethrow;
      debugPrint('Fehler beim Laden der Avatare: $e');
      return [];
    }
  }

  /// Lade einen spezifischen Avatar
  Future<AvatarData?> getAvatar(String avatarId) async {
    try {
      final doc = await _avatarsCollection.doc(avatarId).get();
      if (!doc.exists) return null;
      return AvatarData.fromMap(doc.data()!);
    } catch (e) {
      debugPrint('Fehler beim Laden des Avatars: $e');
      return null;
    }
  }

  // The owner list listener persists the new status with the existing portraits.
  Future<({bool linksPending})> updateVisibility(
    String id,
    bool visible,
  ) async {
    final result = await FirebaseFunctions.instance
        .httpsCallable('avatarAccess')
        .call({'action': 'visibility', 'avatarId': id, 'visible': visible});
    if (result.data['state'] != 'saved') throw StateError('Avatar unavailable');
    return (linksPending: result.data['linksPending'] == true);
  }

  Future<bool> retryMediaLinks(String id) async {
    final result = await FirebaseFunctions.instance
        .httpsCallable('avatarAccess')
        .call({'action': 'retryLinks', 'avatarId': id});
    if (result.data['linksPending'] is! bool) {
      throw StateError('Avatar unavailable');
    }
    return result.data['linksPending'] == false;
  }

  Future<void> updateGreeting(String id, String greeting) =>
      _avatarsCollection.doc(id).update({
        'greetingText': greeting.isEmpty ? FieldValue.delete() : greeting,
        'updatedAt': DateTime.now().millisecondsSinceEpoch,
      });

  Future<Map<String, dynamic>> updateVoiceSelection(
    String avatarId,
    String ownerUid, {
    bool? useOwnVoice,
    String? voiceId,
    String? sampleUrl,
    double? stability,
    double? similarity,
    double? tempo,
    String? dialect,
  }) async {
    final ref = _avatarsCollection.doc(avatarId);
    if (_auth.currentUser?.uid != ownerUid) throw StateError('Avatar');
    final selection = <String, dynamic>{
      'useOwnVoice': ?useOwnVoice,
      if (voiceId != null && voiceId.isNotEmpty) 'elevenVoiceId': voiceId,
      'stability': ?stability,
      'similarity': ?similarity,
      'tempo': ?tempo,
      'dialect': ?dialect,
    };
    Map<String, dynamic> fields(Map<String, dynamic> voice) => {
      for (final entry in voice.entries)
        'training.voice.${entry.key}': entry.value,
      'updatedAt': DateTime.now().millisecondsSinceEpoch,
    };
    if (useOwnVoice != true && sampleUrl == null) {
      await ref.update(fields(selection));
      return selection;
    }
    // The selected clone or recording can change in another tab.
    return _fs.runTransaction((tx) async {
      final data = (await tx.get(ref)).data();
      if (data == null ||
          data['userId'] != ownerUid ||
          _auth.currentUser?.uid != ownerUid) {
        throw StateError('Avatar');
      }
      final voice = {...selection};
      if (useOwnVoice == true) {
        final clone = (data['training']?['voice']?['cloneVoiceId'] as String?)
            ?.trim();
        if (clone != null && clone.isNotEmpty) voice['elevenVoiceId'] = clone;
      }
      if (sampleUrl != null) {
        final samples = List<String>.from(data['audioUrls'] ?? const []);
        if (!samples.contains(sampleUrl)) throw StateError('Audio');
        voice['activeUrl'] = sampleUrl;
        voice['candidates'] = samples;
      }
      tx.update(ref, fields(voice));
      return voice;
    });
  }

  /// Aktualisiere einen Avatar
  Future<bool> updateAvatar(
    AvatarData avatar, {
    required Set<String> fields,
    AvatarData? previous,
    Set<String>? importedTextUrls,
    void Function(List<String>)? onTextsSaved,
  }) async {
    try {
      final user = _auth.currentUser;
      if (user == null || avatar.userId != user.uid) return false;
      final session = OwnerStartSession.forOwner(user.uid);

      // Write only the edited leaves. Generation results, grants and media
      // owned by other editors must survive even a stale profile snapshot.
      final values = avatar.toMap();
      final original = previous?.toMap();
      Object? leaf(Map<String, dynamic> data, String path) => path
          .split('.')
          .fold<Object?>(data, (node, key) => node is Map ? node[key] : null);
      final payload = <String, dynamic>{};
      for (final field in fields) {
        final value = leaf(values, field);
        if (original != null) {
          final old = leaf(original, field);
          if (value == old ||
              (value is List && old is List && listEquals(value, old)))
            continue;
        }
        payload[field] = value ?? FieldValue.delete();
      }
      if (payload.isEmpty) return true;
      payload['updatedAt'] = DateTime.now().millisecondsSinceEpoch;
      session?.invalidateList(keepPortraits: true);
      final ref = _avatarsCollection.doc(avatar.id);
      if (importedTextUrls != null && payload.containsKey('textFileUrls')) {
        // An import only adds files. Concurrent imports and removals must
        // survive even when another editor still displays the old list.
        final saved = await _fs.runTransaction((tx) async {
          final current = (await tx.get(ref)).data();
          if (current == null ||
              current['deleting'] == true ||
              current['userId'] != user.uid ||
              _auth.currentUser?.uid != user.uid) {
            throw StateError('Avatar changed');
          }
          final files = List<String>.from(current['textFileUrls'] ?? const []);
          files.addAll(importedTextUrls.where((url) => !files.contains(url)));
          int count(String field) =>
              ((payload[field] ?? current[field]) as List?)?.length ?? 0;
          final images = count('imageUrls'), videos = count('videoUrls');
          tx.update(ref, {
            ...payload,
            'textFileUrls': files,
            'training.totalDocuments':
                images + videos + files.length + count('writtenTexts'),
            'training.totalFiles': {
              'images': images,
              'videos': videos,
              'texts': files.length,
              'others': 0,
            },
          });
          return files;
        });
        onTextsSaved?.call(saved);
      } else {
        await ref.update(payload);
      }

      return true;
    } catch (e) {
      debugPrint('Fehler beim Aktualisieren des Avatars: $e');
      return false;
    }
  }

  /// Füge Medien zu einem Avatar hinzu
  Future<bool> addMediaToAvatar({
    required String avatarId,
    List<File>? images,
    List<File>? videos,
    List<File>? textFiles,
  }) async {
    try {
      final user = _auth.currentUser;
      if (user == null) return false;

      final avatar = await getAvatar(avatarId);
      if (avatar == null || avatar.userId != user.uid) return false;

      final now = DateTime.now();
      List<String> newImageUrls = List.from(avatar.imageUrls);
      List<String> newVideoUrls = List.from(avatar.videoUrls);
      List<String> newTextFileUrls = List.from(avatar.textFileUrls);

      // Neue Bilder hinzufügen
      if (images != null && images.isNotEmpty) {
        for (int i = 0; i < images.length; i++) {
          final url = await FirebaseStorageService.uploadImage(
            images[i],
            customPath:
                'avatars/$avatarId/images/${now.millisecondsSinceEpoch}_$i.jpg',
          );
          if (url != null) newImageUrls.add(url);
        }
      }

      // Neue Videos hinzufügen
      if (videos != null && videos.isNotEmpty) {
        for (int i = 0; i < videos.length; i++) {
          final url = await FirebaseStorageService.uploadVideo(
            videos[i],
            customPath:
                'avatars/$avatarId/videos/${now.millisecondsSinceEpoch}_$i.mp4',
          );
          if (url != null) newVideoUrls.add(url);
        }
      }

      // Neue Textdateien hinzufügen
      if (textFiles != null && textFiles.isNotEmpty) {
        for (int i = 0; i < textFiles.length; i++) {
          final url = await FirebaseStorageService.uploadTextFile(
            textFiles[i],
            customPath:
                'avatars/$avatarId/texts/${now.millisecondsSinceEpoch}_$i.txt',
          );
          if (url != null) newTextFileUrls.add(url);
        }
      }

      // Avatar aktualisieren
      final updatedAvatar = avatar.copyWith(
        imageUrls: newImageUrls,
        videoUrls: newVideoUrls,
        textFileUrls: newTextFileUrls,
        updatedAt: now,
      );

      return await updateAvatar(
        updatedAvatar,
        previous: avatar,
        fields: const {'imageUrls', 'videoUrls', 'textFileUrls'},
      );
    } catch (e) {
      debugPrint('Fehler beim Hinzufügen von Medien: $e');
      return false;
    }
  }

  Future<bool> deleteAvatar(String avatarId) async {
    final uid = _auth.currentUser?.uid;
    final session = uid == null ? null : OwnerStartSession.forOwner(uid);
    final result = await FirebaseFunctions.instance
        .httpsCallable(
          'deleteOwnedAvatar',
          options: HttpsCallableOptions(timeout: const Duration(minutes: 9)),
        )
        .call({'avatarId': avatarId});
    final deleted = result.data['deleted'] == true;
    if (deleted) session?.invalidateAvatar(avatarId);
    return deleted;
  }

  /// Setze die letzte Nachricht für einen Avatar
  Future<bool> updateLastMessage(String avatarId, String message) async {
    try {
      final user = _auth.currentUser;
      if (user == null) return false;

      final now = DateTime.now();
      await _avatarsCollection.doc(avatarId).update({
        'lastMessage': message,
        'lastMessageTime': now.millisecondsSinceEpoch,
        'updatedAt': now.millisecondsSinceEpoch,
      });
      return true;
    } catch (e) {
      debugPrint('Fehler beim Aktualisieren der letzten Nachricht: $e');
      return false;
    }
  }

  Stream<int> watchOwnerPaidUntil(String uid) => _fs
      .collection('ownerStorage')
      .doc(uid)
      .snapshots(includeMetadataChanges: true)
      .where(
        (doc) => !doc.metadata.isFromCache && !doc.metadata.hasPendingWrites,
      )
      .map((doc) {
        final data = doc.data();
        return ['month', 'year'].contains(data?['plan'])
            ? (data?['paidUntil'] as int? ?? 0)
            : 0;
      })
      .distinct();

  /// A copied or reloaded owner link has no list card. Only the server-confirmed
  /// row belonging to this sign-in may supply a private Home preview.
  Stream<List<AvatarData>?> watchPrivateOwnerFeed(String id, String uid) {
    final login = currentOwnerLogin();
    if (login == null ||
        login.uid != uid ||
        _auth.currentUser?.isAnonymous != false) {
      return Stream.value(const []);
    }
    Stream<List<AvatarData>?> watch() => Stream.multi((sink) {
      AvatarData? avatar;
      var paidUntil = 0;
      void publish() {
        sink.addSync(
          avatar == null || currentOwnerLogin() != login
              ? null
              : avatar!.ownerFeed(uid, paidUntil, includePrivate: true),
        );
      }

      final term = watchOwnerPaidUntil(uid).listen(
        (until) {
          paidUntil = until;
          if (avatar != null) publish();
        },
        onError: (Object _) {
          paidUntil = 0;
          if (avatar != null) publish();
        },
      );
      Stream<Map<String, dynamic>?> documents() async* {
        if (kIsWeb && login.login != null) {
          final shared = web.subscribeAvatarRows(
            login.project,
            uid,
            login.login!,
            privateFeedId: id,
          );
          if (shared != null) {
            yield* shared.map(
              (rows) =>
                  rows == null ? null : rows.firstOrNull ?? <String, dynamic>{},
            );
            if (currentOwnerLogin() != login) return;
          }
        }
        await for (final doc
            in _avatarsCollection
                .doc(id)
                .snapshots(includeMetadataChanges: true)) {
          yield doc.metadata.isFromCache || doc.metadata.hasPendingWrites
              ? null
              : doc.data() ?? <String, dynamic>{};
        }
      }

      final rows = documents().listen(
        (data) {
          avatar = null;
          if (currentOwnerLogin() != login || data == null) {
            sink.addSync(null);
            return;
          }
          if (data['userId'] != uid || data['isPublic'] == true) {
            sink.addSync(const []);
            return;
          }
          avatar = AvatarData.fromMap({
            ...data,
            'id': id,
          }, confirmedOwnerRow: true);
          publish();
        },
        onError: (Object error, StackTrace stack) {
          avatar = null;
          if (error is FirebaseException && error.code == 'permission-denied') {
            // A shared owner URL uses the normal visitor access check.
            sink.addSync(const []);
          } else {
            sink.addErrorSync(error, stack);
          }
        },
      );
      sink.onCancel = () async {
        await Future.wait([rows.cancel(), term.cancel()]);
      };
    });
    return kIsWeb
        ? watchOnlineOwnerList(
            web.browserConnectivity,
            watch,
            retryOnError: (error) =>
                currentOwnerLogin() == login &&
                AccountProfileDocuments.isTransientError(error),
          )
        : watch();
  }

  /// Only owner documents on the current favorites page may supply private
  /// labels, including on the first visit before the management list exists.
  Stream<List<AvatarData>?> watchOwnedFavoriteRows(
    OwnerLogin owner,
    List<String> ids, {
    required bool retainOnReload,
  }) {
    if (ids.isEmpty ||
        ids.length > PublicAvatarService.favoritePageSize ||
        owner != currentOwnerLogin() ||
        _auth.currentUser?.isAnonymous != false) {
      return Stream.value(const []);
    }
    List<AvatarData>? project(Iterable<Map<String, dynamic>>? rows) {
      if (rows == null || owner != currentOwnerLogin()) return null;
      return [
        for (final row in rows)
          if (ids.contains(row['id']) &&
              row['userId'] == owner.uid &&
              row['isPublic'] != true &&
              row['deleting'] != true)
            AvatarData.fromMap(row, confirmedOwnerRow: true),
      ];
    }

    Stream<List<AvatarData>?> watch() async* {
      if (retainOnReload && kIsWeb && owner.login != null) {
        final shared = web.subscribeAvatarRows(
          owner.project,
          owner.uid,
          owner.login!,
          favoriteIds: ids,
        );
        if (shared != null) {
          yield* shared.map(project);
          if (owner != currentOwnerLogin()) return;
        }
      }
      final query = _avatarsCollection
          .where('userId', isEqualTo: owner.uid)
          .where(FieldPath.documentId, whereIn: ids);
      yield* query
          .snapshots(includeMetadataChanges: true)
          .map(
            (snapshot) =>
                snapshot.metadata.isFromCache ||
                    snapshot.metadata.hasPendingWrites
                ? null
                : project(
                    snapshot.docs.map((doc) => {...doc.data(), 'id': doc.id}),
                  ),
          );
    }

    return kIsWeb
        ? watchOnlineOwnerList(web.browserConnectivity, watch)
        : watch();
  }

  /// Stream für Echtzeit-Updates der Avatare
  Stream<List<AvatarData>?> getUserAvatarsStream() {
    final user = _auth.currentUser;
    if (user == null) return Stream.value([]);
    final session = OwnerStartSession.forOwner(user.uid);
    final owner = ownerLoginFor(user);
    Stream<List<AvatarData>?> documents() async* {
      await for (final snapshot in _ownedAvatars(
        user.uid,
      ).snapshots(includeMetadataChanges: true)) {
        if (kIsWeb && snapshot.metadata.isFromCache) {
          yield null;
        } else if (!kIsWeb || !snapshot.metadata.hasPendingWrites) {
          yield [
            for (final doc in snapshot.docs)
              AvatarData.fromMap(
                {...doc.data(), 'id': doc.id},
                confirmedOwnerRow:
                    !snapshot.metadata.isFromCache &&
                    !snapshot.metadata.hasPendingWrites,
              ),
          ];
        }
      }
    }

    Stream<List<AvatarData>?> read() async* {
      try {
        await for (final avatars in documents()) {
          if (currentOwnerLogin() != owner) return;
          if (avatars == null) {
            yield null;
            continue;
          }
          session?.saveList(avatars);
          yield avatars;
        }
      } catch (error) {
        session?.invalidateList(
          keepPortraits: AccountProfileDocuments.isTransientError(error),
        );
        rethrow;
      }
    }

    return kIsWeb
        ? watchOnlineOwnerList(
            web.browserConnectivity,
            read,
            retryOnError: (error) =>
                currentOwnerLogin() == owner &&
                AccountProfileDocuments.isTransientError(error),
          )
        : read();
  }
}
