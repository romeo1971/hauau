// A real browser reload separates the interrupted transfer and its recovery.
import 'dart:convert';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:typed_data';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:crypto/crypto.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_storage/firebase_storage.dart';
import 'package:flutter/foundation.dart' show listEquals;
import 'package:flutter/widgets.dart';
import 'package:sunriza26/models/media_models.dart';
import 'package:sunriza26/models/profile_media.dart';
import 'package:sunriza26/services/gallery_media_upload.dart';
import 'package:sunriza26/services/gallery_upload_recovery.dart';
import 'package:sunriza26/services/media_service.dart';
import 'package:sunriza26/services/media_rights.dart';

void check(bool value, String description) {
  if (!value) throw StateError(description);
}

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  if (Uri.base.host != '127.0.0.1') throw StateError('Local fixture only');
  final document = globalContext.getProperty<JSObject>('document'.toJS);
  try {
    const project = 'demo-hauau-upload';
    const host = '127.0.0.1';
    globalContext.setProperty(
      '__FIREBASE_DEFAULTS__'.toJS,
      {
        'emulatorHosts': {
          'auth': '$host:19513',
          'firestore': '$host:19512',
          'storage': '$host:19514',
          'functions': '$host:19515',
        },
      }.jsify(),
    );
    await Firebase.initializeApp(
      options: const FirebaseOptions(
        apiKey: 'demo-upload',
        appId: '1:123:web:test',
        messagingSenderId: '123',
        projectId: project,
        storageBucket: '$project.appspot.com',
      ),
    );
    final auth = FirebaseAuth.instance;
    final db = FirebaseFirestore.instance;
    final storage = FirebaseStorage.instance;
    db.useFirestoreEmulator(host, 19512);
    FirebaseFunctions.instanceFor(
      region: 'us-central1',
    ).useFunctionsEmulator(host, 19515);
    await storage.useStorageEmulator(host, 19514);
    await auth.useAuthEmulator(host, 19513);
    await auth.setPersistence(Persistence.NONE);
    const email = 'gallery-restart@example.invalid',
        password = 'local-fixture-password';
    try {
      await auth.signInWithEmailAndPassword(email: email, password: password);
    } on FirebaseAuthException catch (e) {
      if (!{
        'user-not-found',
        'invalid-credential',
        'invalid-login-credentials',
      }.contains(e.code)) {
        rethrow;
      }
      await auth.createUserWithEmailAndPassword(
        email: email,
        password: password,
      );
    }
    final uid = auth.currentUser!.uid;
    final rights = MediaRights.confirmed(
      uid,
      'de',
      MediaRights.statement,
      false,
    );
    final browser = globalContext.getProperty<JSObject>('sessionStorage'.toJS);
    final runKey = 'gallery-test-$uid'.toJS;
    final previousId = browser.callMethod<JSString?>('getItem'.toJS, runKey);
    final avatarId = previousId?.toDart ?? db.collection('avatars').doc().id;
    browser.callMethod('setItem'.toJS, runKey, avatarId.toJS);
    final avatar = db.collection('avatars').doc(avatarId);
    final jobs = avatar.collection('galleryUploads');
    final service = GalleryUploadRecovery(ownerUid: uid, avatarId: avatarId);
    final persisted = browser.callMethod<JSAny?>('getItem'.toJS, avatarId.toJS);
    final expected = <String, String>{};
    const server = GetOptions(source: Source.server);
    const stamp = 1700000000000;
    final bytes = Uint8List.fromList([5, 2, 17, 4]);
    // Eight samples of valid PCM audio for the duration verifier.
    final wav = base64Decode(
      'UklGRiwAAABXQVZFZm10IBAAAAABAAEA6AMAAOgDAAABAAgAZGF0YQgAAACAgICAgICAgA==',
    );
    Uint8List original(GalleryMediaUpload u) =>
        u.type == AvatarMediaType.audio ? wav : bytes;
    final mime = SettableMetadata(contentType: 'application/octet-stream');
    GalleryMediaUpload draft(AvatarMediaType type, [String suffix = 'file']) =>
        GalleryMediaUpload(
          avatarId: avatarId,
          type: type,
          uniqueId: '${type.name}-$suffix',
          folder: MediaService.collectionName(type),
          createdAt: stamp,
          originalName: 'Ä-${type.name}.dat',
        );
    AvatarMedia media(GalleryMediaUpload u) => AvatarMedia(
      avatarId: avatarId,
      type: u.type,
      id: u.id,
      url: '',
      originalFileName: u.originalName,
      createdAt: stamp,
      tags: ['tag'],
      aspectRatio: 1.5,
    );
    Future<void> reserve(GalleryMediaUpload u) => service.reserve(
      u,
      media(u),
      original(u).length,
      base64Encode(md5.convert(original(u)).bytes),
      rights: rights,
    );
    Future<void> stage(GalleryMediaUpload u, Uint8List value) async {
      final ref = storage.ref(u.storagePath);
      await ref.putData(
        value,
        SettableMetadata(
          contentType: mime.contentType,
          customMetadata: {
            'ownerUid': uid,
            'type': u.type.name,
            'mediaId': u.id,
          },
        ),
      );
      expected[u.id] = (await ref.getMetadata()).generation!;
    }

    final missing = draft(AvatarMediaType.video, 'missing');
    final wrong = draft(AvatarMediaType.audio, 'replaced');
    final earlierPhoto = draft(AvatarMediaType.image, 'earlier');
    final replacement = draft(AvatarMediaType.image, 'replacement');
    const originalPhoto = 'original-profile-photo';
    if (persisted == null) {
      await avatar.set({
        'id': avatarId,
        'userId': uid,
        'firstName': 'restart',
        'createdAt': stamp,
        'updatedAt': stamp,
        'avatarImageUrl': originalPhoto,
        'imageUrls': [originalPhoto],
      });
      for (final photo in [earlierPhoto, replacement]) {
        await service.reserve(
          photo,
          media(photo),
          bytes.length,
          base64Encode(md5.convert(bytes).bytes),
          rights: rights,
          profile: true,
          guidePhotoBefore: originalPhoto,
        );
        await stage(photo, bytes);
      }
      for (final type in AvatarMediaType.values) {
        final u = draft(type);
        await reserve(u);
        await stage(u, original(u));
      }
      // An older unmarked file can already occupy the intended path.
      await storage
          .ref(wrong.storagePath)
          .putData(Uint8List.fromList([4, 17, 2, 5]), mime);
      await reserve(wrong);
      await reserve(missing);
      browser.callMethod(
        'setItem'.toJS,
        avatarId.toJS,
        jsonEncode(expected).toJS,
      );
      globalContext
          .getProperty<JSObject>('location'.toJS)
          .callMethod('reload'.toJS);
      return;
    }
    expected.addAll(
      Map<String, String>.from(jsonDecode((persisted as JSString).toDart)),
    );
    final recovered = await service.resume();
    final profilePhotos = await service.resume(profileOnly: true);
    final selectedUrl = await storage
        .ref(replacement.storagePath)
        .getDownloadURL();
    final avatarAfter = (await avatar.get(server)).data()!;
    check(
      profilePhotos.length == 2 &&
          avatarAfter['avatarImageUrl'] == selectedUrl &&
          listEquals(List<String>.from(avatarAfter['imageUrls']), [
            selectedUrl,
            originalPhoto,
          ]) &&
          !avatarAfter.containsKey('guidePhotoUploadId'),
      'latest selected photo survives restart',
    );
    for (final photo in [earlierPhoto, replacement]) {
      final stored = await avatar
          .collection('images')
          .doc(photo.id)
          .get(server);
      check(
        stored.get('url') ==
                await storage.ref(photo.storagePath).getDownloadURL() &&
            !(await jobs.doc(photo.id).get(server)).exists,
        'completed photo remains available',
      );
    }
    check(
      (await service.resume(profileOnly: true)).isEmpty,
      'photo intent publishes once',
    );
    final delayed = draft(AvatarMediaType.image, 'after-manual-selection');
    await service.reserve(
      delayed,
      media(delayed),
      bytes.length,
      base64Encode(md5.convert(bytes).bytes),
      rights: rights,
      profile: true,
      guidePhotoBefore: ProfileMedia.key(selectedUrl),
    );
    await stage(delayed, bytes);
    final delayedFile = await storage.ref(delayed.storagePath).getDownloadURL();
    final delayedDoc = avatar.collection('images').doc(delayed.id);
    final bypass = db.batch();
    bypass.set(delayedDoc, {
      ...delayed.creationFields(media(delayed)),
      'url': delayedFile,
      'mediaCreatedAt': FieldValue.serverTimestamp(),
    });
    bypass.delete(jobs.doc(delayed.id));
    bypass.update(avatar, {'guidePhotoUploadId': FieldValue.delete()});
    try {
      await bypass.commit();
      throw StateError('Active replacement bypassed the profile slot');
    } on FirebaseException catch (error) {
      if (error.code != 'permission-denied') rethrow;
    }
    await avatar.update({'avatarImageUrl': originalPhoto});
    await service.resume(profileOnly: true);
    final afterManual = (await avatar.get(server)).data()!;
    check(
      afterManual['avatarImageUrl'] == originalPhoto &&
          !(afterManual['imageUrls'] as List).contains(delayedFile) &&
          (await delayedDoc.get(server)).get('url') == delayedFile,
      'manual photo selection wins over a delayed upload',
    );
    check(
      recovered.length == 4,
      'one original per type after reload; got ${recovered.length}',
    );
    for (final type in AvatarMediaType.values) {
      final u = draft(type), ref = storage.ref(u.storagePath);
      final target = MediaService().collection(avatarId, type).doc(u.id);
      final row = (await target.get(server)).data()!;
      check(
        row['id'] == u.id &&
            row['avatarId'] == avatarId &&
            row['storagePath'] == u.storagePath &&
            row['originalFileName'] == u.originalName &&
            row['createdAt'] == stamp &&
            row['type'] == type.name &&
            (type == AvatarMediaType.document
                ? row['tags'] == null
                : row['tags'].single == 'tag' && row['aspectRatio'] == 1.5),
        'recovered metadata',
      );
      check(
        (await ref.getMetadata()).generation == expected[u.id] &&
            listEquals(await ref.getData(), original(u)),
        'preserved bytes and generation',
      );
      check(!(await jobs.doc(u.id).get(server)).exists, 'consumed intent');
      await target.update({
        'price': 7.0,
        'priceEditedAt': FieldValue.serverTimestamp(),
        'tags': ['latest'],
        'custom': 24,
      });
      final attempted = AvatarMedia.fromMap(row);
      final repeat = await service.publish(u, attempted);
      check(
        repeat.price == 7 &&
            repeat.tags!.single == 'latest' &&
            (await target.get(server)).get('custom') == 24,
        'commit acknowledgement retry',
      );
      await target.delete();
      var refused = false;
      try {
        await service.publish(u, attempted);
      } on StateError {
        refused = true;
      }
      check(
        refused && !(await target.get(server)).exists,
        'cannot resurrect manual deletion',
      );
    }
    check(
      (await service.resume(
        discardMissing: (u) async {
          if (u.id != missing.id) return false;
          await stage(u, bytes);
          return true;
        },
      )).isEmpty,
      'no replay after deletion',
    );
    check(
      (await jobs.doc(missing.id).get(server)).get('state') == 'cancelled' &&
          (await jobs.doc(wrong.id).get(server)).exists,
      'only discarded the explicitly confirmed missing object',
    );
    check(
      (await service.resume()).isEmpty,
      'a cancelled late transfer stays unpublished',
    );
    check(
      !(await MediaService()
              .collection(avatarId, wrong.type)
              .doc(wrong.id)
              .get(server))
          .exists,
      'replacement bytes cannot be attached',
    );
    browser.callMethod('removeItem'.toJS, avatarId.toJS);
    browser.callMethod('removeItem'.toJS, runKey);
    document.setProperty(
      'title'.toJS,
      'PASS upload restart, replacement photo, selection conflict, four types, bytes, deletion and retry'
          .toJS,
    );
  } catch (e, stack) {
    debugPrint('$e\n$stack');
    document.setProperty('title'.toJS, 'FAIL $e'.toJS);
  }
}
