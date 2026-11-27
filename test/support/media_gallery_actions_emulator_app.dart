// Browser integration fixture for the actual FlutterFire read/write paths.
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:typed_data';
import 'package:archive/archive.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_storage/firebase_storage.dart';
import 'package:flutter/foundation.dart' show listEquals, mapEquals;
import 'package:flutter/widgets.dart';
import 'package:http/http.dart' as http;
import 'package:image/image.dart' as img;
import 'package:sunriza26/models/media_models.dart';
import 'package:sunriza26/models/playlist_media_links.dart';
import 'package:sunriza26/services/doc_thumb_service.dart';
import 'package:sunriza26/services/media_service.dart';
import 'package:sunriza26/services/playlist_service.dart';

void check(bool ok, String name) {
  if (!ok) throw StateError(name);
}

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  const host = '127.0.0.1';
  if (Uri.base.host != host) throw StateError('Loopback only');
  final document = globalContext.getProperty<JSObject>('document'.toJS);
  try {
    const project = 'demo-media-actions';
    globalContext.setProperty(
      '__FIREBASE_DEFAULTS__'.toJS,
      {
        'emulatorHosts': {
          'auth': '$host:19313',
          'firestore': '$host:19312',
          'storage': '$host:19314',
        },
      }.jsify(),
    );
    await Firebase.initializeApp(
      options: const FirebaseOptions(
        apiKey: 'demo-actions',
        appId: '1:123:web:local',
        messagingSenderId: '123',
        projectId: project,
        storageBucket: '$project.appspot.com',
      ),
    );
    final auth = FirebaseAuth.instance;
    final db = FirebaseFirestore.instance;
    final storage = FirebaseStorage.instance;
    db.useFirestoreEmulator(host, 19312);
    await storage.useStorageEmulator(host, 19314);
    await auth.useAuthEmulator(host, 19313);
    await auth.setPersistence(Persistence.NONE);
    final user = (await auth.signInAnonymously()).user!;
    final id = 'fixture-${user.uid}';
    final avatar = db.collection('avatars').doc(id);
    final now = DateTime.now().millisecondsSinceEpoch;
    await avatar.set({
      'id': id,
      'userId': user.uid,
      'firstName': 'Fixture',
      'createdAt': now,
      'updatedAt': now,
    });
    final original = storage.ref('avatars/$id/documents/original.docx');
    final preview = img.encodePng(img.Image(width: 32, height: 64));
    final archive = Archive()
      ..addFile(ArchiveFile('word/media/image2.png', preview.length, preview));
    final bytes = Uint8List.fromList(ZipEncoder().encode(archive)!);
    await original.putData(
      bytes,
      SettableMetadata(
        contentType:
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        contentDisposition: 'attachment; filename="original.docx"',
      ),
    );
    final url = await original.getDownloadURL();
    final service = MediaService();
    final doc = service
        .collection(id, AvatarMediaType.document)
        .doc('physical');
    await doc.set({
      'mediaCreatedAt': FieldValue.serverTimestamp(),
      'id': 'historical',
      'url': url,
      'originalFileName': 'original.docx',
      'price': 1,
      'createdAt': now,
      'isFree': false,
      'currency': 'EUR',
      'privateLegacy': {'unknown': 123},
    });
    final video = service.collection(id, AvatarMediaType.video).doc('physical');
    await video.set({
      'id': 'historical',
      'url': 'video',
      'isFree': true,
      'mediaCreatedAt': FieldValue.serverTimestamp(),
    });
    final media = (await service.listByType(
      id,
      AvatarMediaType.document,
    )).single;
    await doc.update({
      'priceEditedAt': FieldValue.serverTimestamp(),
      'price': 2.34,
      'tags': ['retained'],
    });
    final thumb = await DocThumbService.generateAndStoreThumb(media);
    final after = (await doc.get()).data()!;
    check(
      thumb != null &&
          after['thumbUrl'] == thumb &&
          after['aspectRatio'] == 9 / 16,
      'generated thumbnail',
    );
    check(
      after['price'] == 2.34 &&
          after['privateLegacy']['unknown'] == 123 &&
          after['tags'][0] == 'retained' &&
          after['id'] == 'historical' &&
          after['url'] == url &&
          after['createdAt'] == now,
      'legacy fields',
    );
    check(
      (await original.getMetadata()).size == bytes.length,
      'original bytes',
    );
    check(
      await service.attachMissingThumbnail(media, 'late') == thumb,
      'concurrent crop',
    );
    final playlist = PlaylistService();
    final asset = {
      'id': 'old-slot',
      'mediaDocumentId': 'physical',
      'mediaId': 'historical',
      'type': 'document',
    };
    await playlist.changeAsset(id, 'pl', asset, remove: false);
    final links = PlaylistMediaLinks([
      media,
      ...(await service.listByType(id, AvatarMediaType.video)),
    ], await playlist.listAssets(id, 'pl'));
    final resolved = links.forAsset('old-slot');
    final untyped = {'mediaId': 'historical'};
    final candidates = await service.linkCandidates(id, [untyped]);
    check(
      candidates.length == 2 &&
          PlaylistMediaLinks.resolve(candidates, untyped, 'old-slot') == null,
      'an unopened tab still makes the historical reference ambiguous',
    );
    check(
      resolved?.documentId == 'physical' &&
          resolved?.type == AvatarMediaType.document,
      'typed lookup',
    );
    check(
      links.forAsset('old-slot', {'type': 'video'}) == null,
      'conflicting type',
    );
    await avatar
        .collection('playlists')
        .doc('pl')
        .collection('timelineAssets')
        .doc('old-slot')
        .update({'unknown': 'keep'});
    await playlist.changeAsset(id, 'pl', asset, remove: false);
    check(
      (await playlist.listAssets(id, 'pl')).single['unknown'] == 'keep',
      'playlist metadata',
    );
    final item = avatar
        .collection('playlists')
        .doc('pl')
        .collection('timelineItems')
        .doc('item');
    await item.set({
      'assetId': 'old-slot',
      'order': 1,
      'unknown': 'keep',
      'activity': false,
    });
    final hidden = item.parent.doc('unresolved');
    await hidden.set({'assetId': 'missing', 'order': 0, 'unknown': 'keep'});
    await playlist.updateTimelineEntry(id, 'pl', item.id, {
      'minDropdown': 3,
      'delaySec': 180,
    });
    check(
      !(await hidden.get()).data()!.containsKey('delaySec'),
      'hidden entry untouched',
    );
    await playlist.writeTimelineItems(
      id,
      'pl',
      [
        {'id': 'item', 'assetId': 'old-slot', 'activity': true},
      ],
      previousIds: {'item'},
    );
    final reordered = (await item.get()).data()!;
    check(
      reordered['unknown'] == 'keep' &&
          reordered['activity'] == false &&
          reordered['minDropdown'] == 3 &&
          reordered['delaySec'] == 180 &&
          reordered['assetId'] == 'old-slot' &&
          (await hidden.get()).exists,
      'timeline metadata',
    );
    await doc.update({'url': 'replacement'});
    var replacementProtected = false;
    try {
      await service.delete(media);
    } on StateError {
      replacementProtected = true;
    }
    check(
      replacementProtected && (await doc.get()).exists,
      'replacement protected',
    );
    await doc.update({'url': url});
    await service.delete(media);
    await service.delete(media);
    check(
      await service.attachMissingThumbnail(media, 'late') == null &&
          !(await doc.get()).exists,
      'no resurrection',
    );
    check((await video.get()).data()?['url'] == 'video', 'neighbour untouched');
    await verifyVideoTrim(service, avatar, storage, now);
    document.setProperty('title'.toJS, 'PASS media actions'.toJS);
  } catch (error, trace) {
    debugPrint('$error\n$trace');
    document.setProperty('title'.toJS, 'FAIL $error'.toJS);
  }
}

Future<void> verifyVideoTrim(
  MediaService service,
  DocumentReference<Map<String, dynamic>> avatar,
  FirebaseStorage storage,
  int now,
) async {
  const server = GetOptions(source: Source.server);
  final files = storage.ref('avatars/${avatar.id}/videos');
  final original = files.child('original.mp4');
  final output = files.child('trimmed.mp4');
  final originalBytes = Uint8List.fromList([4, 8, 15, 16, 23, 42]);
  final outputBytes = Uint8List.fromList([15, 16]);
  final videoType = SettableMetadata(contentType: 'video/mp4');
  await original.putData(originalBytes, videoType);
  await output.putData(outputBytes, videoType);
  final oldUrl = await original.getDownloadURL();
  final newUrl = await output.getDownloadURL();
  final poster = files.child('custom-poster.png');
  await poster.putData(
    img.encodePng(img.Image(width: 2, height: 3)),
    SettableMetadata(contentType: 'image/png'),
  );
  final posterUrl = await poster.getDownloadURL();

  final videos = service.collection(avatar.id, AvatarMediaType.video);
  final selected = videos.doc('trim-document');
  final neighbour = videos.doc('shared-source');
  final neighbourData = {'url': oldUrl, 'isFree': true, 'createdAt': now};
  final sourceData = {
    'id': 'trim-legacy',
    'url': oldUrl,
    'storagePath': original.fullPath,
    'durationMs': 6000,
    'createdAt': now,
    'originalFileName': 'Hochzeit.mp4',
    'thumbUrl': oldUrl,
    'isFree': false,
    'price': 3.50,
    'currency': 'EUR',
    'privateLegacy': {'edition': 4},
  };
  await selected.set({
    ...sourceData,
    'mediaCreatedAt': FieldValue.serverTimestamp(),
  });
  await neighbour.set({
    ...neighbourData,
    'mediaCreatedAt': FieldValue.serverTimestamp(),
  });
  final originalNeighbour = (await neighbour.get(server)).data();
  final aliasUrl = Uri.parse(
    oldUrl,
  ).replace(queryParameters: {'alt': 'media', 'token': 'legacy'}).toString();
  await neighbour.update({'url': aliasUrl});
  bool ambiguous = false;
  try {
    await service.profileSourceDocuments(avatar.id, AvatarMediaType.video, [
      oldUrl,
    ]);
  } on StateError {
    ambiguous = true;
  }
  check(
    ambiguous,
    'a URL-only profile action cannot address two historical documents',
  );
  await neighbour.update({'url': oldUrl});
  final media = (await service.listByType(
    avatar.id,
    AvatarMediaType.video,
  )).singleWhere((row) => row.documentId == selected.id);
  final playlist = avatar.collection('playlists').doc('trim-playlist');
  final slot = playlist.collection('timelineAssets').doc('old-asset-key');
  final item = playlist.collection('timelineItems').doc('appointment');
  final slotData = {
    'id': slot.id,
    'mediaId': media.id,
    'type': 'video',
    'caption': 'keep',
  };
  final itemData = {'assetId': slot.id, 'delaySec': 180};
  await slot.set(slotData);
  await item.set(itemData);

  // Edits made after selecting the video must survive a successful trim.
  await selected.update({
    'priceEditedAt': FieldValue.serverTimestamp(),
    'price': 8.25,
    'tags': ['latest'],
    'thumbUrl': posterUrl,
  });
  Future<void> trim() => service.replaceTrimmedVideo(
    media,
    newUrl,
    storagePath: output.fullPath,
    durationMs: 2000,
  );
  await trim();
  await trim();
  final saved = (await selected.get(server)).data()!;
  check(
    media.id == 'trim-legacy' &&
        saved['id'] == media.id &&
        saved['url'] == newUrl &&
        saved['storagePath'] == output.fullPath &&
        saved['durationMs'] == 2000 &&
        saved['trimSourceUrl'] == oldUrl &&
        saved['trimOriginalUrl'] == oldUrl &&
        saved['thumbUrl'] == posterUrl &&
        saved['originalFileName'] == sourceData['originalFileName'] &&
        saved['createdAt'] == now &&
        saved['price'] == 8.25 &&
        saved['isFree'] == false &&
        saved['currency'] == 'EUR' &&
        saved['tags'].single == 'latest' &&
        saved['privateLegacy']['edition'] == 4 &&
        !(await videos.doc(media.id).get(server)).exists,
    'trim selected document in place and retain concurrent and historical data',
  );
  final profileSources = await service.profileSourceDocuments(
    avatar.id,
    AvatarMediaType.video,
    [aliasUrl, newUrl],
  );
  check(
    profileSources[aliasUrl]!.single.id == neighbour.id &&
        profileSources[newUrl]!.single.id == selected.id,
    'unambiguous profile sources resolve to each actual document including legacy token aliases',
  );
  final listed = await service.listByType(avatar.id, AvatarMediaType.video);
  final timeline = (await item.get(server)).data()!;
  final asset = (await slot.get(server)).data()!;
  final resolved = PlaylistMediaLinks(listed, [
    asset,
  ]).forAsset(timeline['assetId'] as String, timeline);
  check(
    mapEquals(asset, slotData) &&
        mapEquals(timeline, itemData) &&
        resolved?.documentId == selected.id &&
        resolved?.url == newUrl &&
        listed.where((row) => row.url == newUrl).length == 1,
    'existing playlist and timeline resolve one trimmed item',
  );
  final download = await http.get(Uri.parse(saved['url'] as String));
  check(
    mapEquals((await neighbour.get(server)).data(), originalNeighbour) &&
        listEquals(await original.getData(), originalBytes) &&
        download.statusCode == 200 &&
        listEquals(download.bodyBytes, outputBytes),
    'same-URL neighbour, source bytes and stored trim destination',
  );

  Future<void> expectConflict() async {
    try {
      await trim();
    } on StateError {
      return;
    }
    throw StateError('stale trim unexpectedly succeeded');
  }

  await selected.update({
    ...sourceData,
    'url': 'changed-while-trimming',
    'priceEditedAt': FieldValue.serverTimestamp(),
  });
  await expectConflict();
  check(
    (await selected.get(server)).data()!['url'] == 'changed-while-trimming',
    'stale trim preserves a different source on the same document',
  );
  await selected.update({...sourceData, 'createdAt': now + 1});
  await expectConflict();
  final changed = (await selected.get(server)).data()!;
  check(
    changed['url'] == oldUrl && changed['createdAt'] == now + 1,
    'stale trim leaves a replaced document intact',
  );
  await selected.delete();
  await expectConflict();
  check(
    !(await selected.get(server)).exists,
    'trim cannot recreate deleted row',
  );

  final refreshedPosterUrl = Uri.parse(oldUrl)
      .replace(
        queryParameters: {'alt': 'media', 'token': 'older-fixture-token'},
      )
      .toString();
  final archiveUrl = 'gs://${storage.bucket}/avatars/${avatar.id}/archive.mp4';
  await selected.set({
    ...sourceData,
    'mediaCreatedAt': FieldValue.serverTimestamp(),
    'thumbUrl': refreshedPosterUrl,
    'trimOriginalUrl': archiveUrl,
    'trimSourceUrl': 'previous-derivative',
  });
  await trim();
  final withHistory = (await selected.get(server)).data()!;
  check(
    refreshedPosterUrl != oldUrl &&
        withHistory['thumbUrl'] == null &&
        withHistory['trimOriginalUrl'] == archiveUrl &&
        withHistory['trimSourceUrl'] == oldUrl,
    'clear old source-as-poster across token changes and retain archive origin',
  );
}
