import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/models/media_models.dart';
import 'package:sunriza26/services/gallery_media_upload.dart';
import 'package:sunriza26/services/gallery_upload_recovery.dart';
import 'package:sunriza26/services/audio_cover_service.dart';
import 'package:sunriza26/services/firebase_storage_service.dart';

void main() {
  test(
    'waiting and reloaded Hero jobs recognize only unclaimed quota notices',
    () {
      final outcome = <String, dynamic>{
        'error': 'resource-exhausted',
        'noticeId': 'one',
        'quotaPending': true,
      };
      final row = <String, dynamic>{
        'state': 'cancelled',
        'type': 'video',
        'profile': true,
        'convertHero': true,
        'heroOutput': outcome,
      };
      final notice = GalleryUploadRecovery.heroQuotaNotice;
      expect(notice(row), 'one');
      expect(notice(null), isNull);
      for (final patch in [
        {'state': 'pending'},
        {'type': 'image'},
        {'profile': false},
        {'convertHero': false},
        {'heroOutput': null},
        {
          'heroOutput': {...outcome, 'error': 'failed-precondition'},
        },
        {
          'heroOutput': {...outcome, 'noticeId': ''},
        },
      ]) {
        expect(notice({...row, ...patch}), isNull);
      }
      outcome['quotaPending'] = false;
      expect(notice(row), isNull);
    },
  );

  GalleryMediaUpload pick(AvatarMediaType type, String nonce, String name) =>
      GalleryMediaUpload(
        avatarId: 'a',
        type: type,
        createdAt: 1720000000000,
        uniqueId: nonce,
        originalName: name,
        folder: switch (type) {
          AvatarMediaType.image => 'images',
          AvatarMediaType.video => 'videos',
          AvatarMediaType.document => 'documents',
          AvatarMediaType.audio => 'audios',
        },
      );

  for (final type in [
    AvatarMediaType.image,
    AvatarMediaType.video,
    AvatarMediaType.document,
    AvatarMediaType.audio,
  ]) {
    test(
      '${type.name} keeps the filename and separates simultaneous uploads',
      () {
        final a = pick(type, 'AutoId1', 'Für uns_2.v1.pdf');
        final b = pick(type, 'AutoId2', a.originalName);
        expect(a.id, isNot(b.id));
        expect(a.storagePath, isNot(b.storagePath));
        final fields = a.creationFields(
          AvatarMedia(
            id: a.id,
            avatarId: a.avatarId,
            type: type,
            url: 'url',
            createdAt: a.createdAt,
            originalFileName: a.originalName,
          ),
        );
        expect(fields['storagePath'], a.storagePath);
        expect(fields['originalFileName'], 'Für uns_2.v1.pdf');
        expect(fields['id'], a.id);
        expect(fields['createdAt'], 1720000000000);
        if (type == AvatarMediaType.audio) {
          expect(a.storagePath, startsWith('avatars/a/audio/${a.id}_'));
        }
        if (type == AvatarMediaType.video || type == AvatarMediaType.audio) {
          expect(a.storagePath.split('/').last.split('_').first, a.id);
          expect(int.parse(a.id.split('-').first), fields['createdAt']);
        }
        if (type == AvatarMediaType.document) {
          expect(a.id, 'AutoId1');
          for (final key in ['thumbUrl', 'durationMs', 'aspectRatio', 'tags']) {
            expect(fields.containsKey(key), isTrue);
            expect(fields[key], isNull);
          }
          expect(a.storagePath, endsWith('_F_r_uns_2.v1.pdf'));
        }
      },
    );
  }

  test(
    'audio MIME and legacy covers recognize exact historical timestamps',
    () {
      expect(FirebaseStorageService.audioContentType('song.M4A'), 'audio/mp4');
      expect(FirebaseStorageService.voiceSampleExtensions, contains('m4a'));
      expect(
        FirebaseStorageService.audioContentType('recording.WEBM'),
        'audio/webm',
      );
      expect(
        FirebaseStorageService.audioContentType('recording.FLAC'),
        'audio/flac',
      );
      expect(FirebaseStorageService.audioContentType('song.wav'), 'audio/wav');
      expect(FirebaseStorageService.audioContentType('song.AAC'), 'audio/aac');
      expect(FirebaseStorageService.audioContentType('song.ogg'), 'audio/ogg');
      expect(FirebaseStorageService.audioContentType('song.mp3'), 'audio/mpeg');
      expect(
        AudioCoverService.legacyTimestamp(
          'gs://bucket/avatars/a/audio/1234_song.m4a',
        ),
        '1234',
      );
      expect(
        AudioCoverService.legacyTimestamp(
          'https://storage.test/o/avatars%2Fa%2Faudio%2F1234_song.m4a',
        ),
        '1234',
      );
      expect(
        AudioCoverService.legacyTimestamp(
          'gs://bucket/avatars/a/audio/1234/f.mp3',
        ),
        '1234',
      );
      expect(
        AudioCoverService.legacyTimestamp(
          'gs://bucket/avatars/a/audio/1234-AbCd_song.mp3',
        ),
        isNull,
      );
    },
  );

  test(
    'cropped image uses encoded bytes independently of its original name',
    () {
      const png = [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10];
      expect(
        GalleryMediaUpload.croppedImageExtension([255, 216, 255, 224], '.png'),
        '.jpg',
      );
      expect(GalleryMediaUpload.croppedImageExtension(png, '.jpeg'), '.png');
      expect(
        GalleryMediaUpload.croppedImageExtension(
          'RIFF0000WEBP'.codeUnits,
          '.jpg',
        ),
        '.webp',
      );
      expect(GalleryMediaUpload.imageMime('stored.jpg'), 'image/jpeg');
      expect(GalleryMediaUpload.imageMime('native.heic'), 'image/heic');
    },
  );

  test(
    'a repeated submit while storage is active shares one transfer and commit',
    () async {
      final draft = pick(AvatarMediaType.document, 'Id', 'copy.pdf');
      final sent = Completer<void>();
      var transfers = 0;
      var writes = 0;
      Future<AvatarMedia> save() => draft.save(
        transfer: () async {
          transfers++;
          await sent.future;
        },
        downloadUrl: () async => 'u',
        describe: (url) async => AvatarMedia(
          id: draft.id,
          avatarId: draft.avatarId,
          type: draft.type,
          createdAt: draft.createdAt,
          url: url,
        ),
        commit: (value) async {
          writes++;
          return value;
        },
      );
      final pending = save();
      final repeat = save();
      expect(identical(pending, repeat), isTrue);
      sent.complete();
      await Future.wait([pending, repeat]);
      expect([transfers, writes], [1, 1]);
    },
  );

  test('document signatures, MIME and original picker allowlist', () {
    final formats = {
      'Doc.PDF': ('%PDF-'.codeUnits, 'application/pdf'),
      'x.rtf': (r'{\rtf'.codeUnits, 'text/rtf'),
      'x.docx': (
        [0x50, 0x4b, 3, 4],
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      ),
      'x.pptx': (
        [0x50, 0x4b, 5, 6],
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      ),
      'x.txt': ('text'.codeUnits, 'text/plain'),
      'x.md': ('# h'.codeUnits, 'text/plain'),
      'x.csv': ('a,b'.codeUnits, 'text/plain'),
    };
    expect(GalleryMediaUpload.documentExtensions, [
      'pdf',
      'docx',
      'pptx',
      'rtf',
      'txt',
      'md',
    ]);
    for (final entry in formats.entries) {
      final ext = GalleryMediaUpload.extension(entry.key);
      expect(
        GalleryMediaUpload.acceptsDocument(entry.key, entry.value.$1),
        isTrue,
      );
      expect(GalleryMediaUpload.documentMime(ext), entry.value.$2);
      expect(
        GalleryMediaUpload.acceptsDocument(entry.key, [0x4d, 0x5a]),
        isFalse,
      );
      expect(GalleryMediaUpload.acceptsDocument(entry.key, []), isFalse);
    }
    expect(
      GalleryMediaUpload.acceptsDocument('renamed.docx', '%PDF-'.codeUnits),
      isFalse,
    );
    expect(GalleryMediaUpload.acceptsDocument('data.csv', [1, 0, 2]), isFalse);
  });

  test(
    'retry after URL lookup and lost acknowledgement preserves bytes, ID, latest fields',
    () async {
      final draft = pick(AvatarMediaType.video, 'AutoId', 'city.mp4');
      var transfers = 0, urls = 0, descriptions = 0, writes = 0;
      Map<String, dynamic>? persisted;
      Future<AvatarMedia> save() => draft.save(
        transfer: () async {
          transfers++;
        },
        downloadUrl: () async {
          if (++urls == 1) throw StateError('network');
          return 'local-url';
        },
        describe: (url) async {
          descriptions++;
          return AvatarMedia(
            id: draft.id,
            avatarId: 'a',
            type: draft.type,
            createdAt: draft.createdAt,
            url: url,
            originalFileName: draft.originalName,
            aspectRatio: 9 / 16,
            tags: const ['video'],
          );
        },
        commit: (value) async {
          if (persisted != null) return draft.existingMedia(persisted!, value);
          writes++;
          persisted = draft.creationFields(value);
          throw StateError('acknowledgement lost');
        },
      );
      await expectLater(save(), throwsStateError);
      await expectLater(save(), throwsStateError);
      persisted!.addAll({
        'thumbUrl': 'poster',
        'price': 4,
        'currency': 'EUR',
        'tags': ['video', 'new'],
        'other': true,
      });
      final result = await save();
      expect([transfers, urls, descriptions, writes], [1, 2, 1, 1]);
      expect(result.price, 4);
      expect(result.thumbUrl, 'poster');
      expect(result.tags, ['video', 'new']);
      expect(persisted!['other'], true);
      expect(
        () => draft.existingMedia({'url': 'different'}, result),
        throwsStateError,
      );
    },
  );
}
