import 'dart:async';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:typed_data';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_storage/firebase_storage.dart';
import 'package:flutter/foundation.dart' show listEquals;
import 'package:flutter/widgets.dart';
import 'package:http/http.dart' as http;
import 'package:image/image.dart' as img;
import 'package:sunriza26/services/playlist_service.dart';

class _Transfers extends PlaylistCoverFiles {
  final writes = <String>[];
  Future<void> Function(String path)? after;
  @override
  Future<String> upload(
    String path,
    Uint8List bytes,
    String contentType,
  ) async {
    writes.add(path);
    final url = await super.upload(path, bytes, contentType);
    await after?.call(path);
    return url;
  }
}

void check(bool result, String operation) {
  if (!result) throw StateError(operation);
}

Future<void> mustFail(Future<void> action) async {
  try {
    await action;
  } catch (_) {
    return;
  }
  throw StateError('Expected a rejected cover change');
}

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  const host = '127.0.0.1';
  if (Uri.base.host != host) throw StateError('Loopback only');
  final document = globalContext.getProperty<JSObject>('document'.toJS);
  var stage = 'initialize';
  try {
    const project = 'demo-playlist-state';
    globalContext.setProperty(
      '__FIREBASE_DEFAULTS__'.toJS,
      {
        'emulatorHosts': {
          'auth': '$host:18722',
          'firestore': '$host:18721',
          'storage': '$host:18723',
        },
      }.jsify(),
    );
    await Firebase.initializeApp(
      options: const FirebaseOptions(
        apiKey: 'demo-cover',
        appId: '1:123:web:local',
        messagingSenderId: '123',
        projectId: project,
        storageBucket: '$project.appspot.com',
      ),
    );
    final auth = FirebaseAuth.instance,
        db = FirebaseFirestore.instance,
        storage = FirebaseStorage.instance;
    db.useFirestoreEmulator(host, 18721);
    await auth.useAuthEmulator(host, 18722);
    await storage.useStorageEmulator(host, 18723);
    await auth.setPersistence(Persistence.NONE);
    final user = (await auth.signInAnonymously()).user!;
    final avatar = db.collection('avatars').doc('test-${user.uid}');
    final now = DateTime.now().millisecondsSinceEpoch;
    await avatar.set({
      'userId': user.uid,
      'id': avatar.id,
      'firstName': 'Test',
      'createdAt': now,
      'updatedAt': now,
    });
    stage = 'seed files';
    final list = avatar.collection('playlists').doc('list');
    final files = _Transfers();
    final svc = PlaylistService(db, files);
    final gallery = storage.ref('avatars/${avatar.id}/videos/shared.mp4');
    final sharedThumb = storage.ref(
      'avatars/${avatar.id}/playlists/list/thumbs/shared.jpg',
    );
    final otherCover = storage.ref(
      'avatars/${avatar.id}/playlists/neighbor/cover.jpg',
    );
    final originals = {
      gallery: Uint8List.fromList([1, 2, 3, 99]),
      sharedThumb: Uint8List.fromList([3, 2, 1]),
      otherCover: Uint8List.fromList([4, 5, 6]),
    };
    for (final entry in originals.entries) {
      await entry.key.putData(
        entry.value,
        SettableMetadata(
          contentType: entry.key == gallery ? 'video/mp4' : 'image/jpeg',
        ),
      );
    }
    Future<void> checkOriginals() async {
      for (final entry in originals.entries) {
        check(
          listEquals(await entry.key.getData(), entry.value),
          'original bytes changed',
        );
      }
    }

    stage = 'seed playlist';
    final galleryUrl = await gallery.getDownloadURL(),
        thumbUrl = await sharedThumb.getDownloadURL();
    await list.set({
      'id': 'list',
      'avatarId': avatar.id,
      'name': 'test',
      'createdAt': 1,
      'timelineEnabled': false,
      'coverImageUrl': galleryUrl,
      'coverThumbUrl': thumbUrl,
    });
    stage = 'read fixture';
    final stale = (await svc.getOne(avatar.id, list.id))!;
    final pixels = img.encodePng(img.Image(width: 9, height: 16));
    Future<void> verifyDiscarded(Iterable<String> paths) async {
      for (final path in paths) {
        try {
          await storage.ref(path).getMetadata();
        } on FirebaseException catch (e) {
          if (e.code == 'object-not-found') continue;
          rethrow;
        }
        throw StateError('Failed staging was not discarded');
      }
    }

    stage = 'cancel after thumbnail transfer';
    files.after = (path) async {
      if (path.endsWith('/thumb.jpg')) {
        throw StateError('injected transfer cancellation');
      }
    };
    await mustFail(svc.replaceCover(stale, pixels, 'failed.png'));
    check(
      (await list.get()).get('coverImageUrl') == galleryUrl,
      'failed upload changed pointer',
    );
    stage = 'verify canceled revisions';
    await verifyDiscarded(files.writes);
    await checkOriginals();

    stage = 'overlap transfers';
    final waiting = Completer<void>(), resume = Completer<void>();
    files.after = (path) async {
      if (!waiting.isCompleted) {
        waiting.complete();
        await resume.future;
      }
    };
    final loser = svc.replaceCover(stale, pixels, 'stale.png');
    await waiting.future;
    final losingPath = files.writes.last;
    await svc.replaceCover(stale, pixels, 'winner.png');
    resume.complete();
    stage = 'verify rejected stale upload';
    await mustFail(loser);
    await verifyDiscarded([losingPath]);
    stage = 'read published cover';
    final winner = (await svc.getOne(avatar.id, list.id))!;
    check(
      winner.coverOriginalFileName == 'winner.png' &&
          winner.coverRevision != null,
      'race winner',
    );
    stage = 'read published bytes';
    final winnerUrl = Uri.parse(winner.coverImageUrl ?? '');
    check(
      winnerUrl.host == host && winnerUrl.port == 18723,
      'loopback cover URL',
    );
    Future<void> checkWinnerBytes() async {
      final response = await http.get(winnerUrl);
      check(
        response.statusCode == 200 && listEquals(response.bodyBytes, pixels),
        'published bytes',
      );
    }

    await checkWinnerBytes();
    stage = 'reject stale removal';
    await mustFail(svc.removeCover(stale));
    stage = 'unlink';
    await svc.removeCover(winner);
    final cleared = (await svc.getOne(avatar.id, list.id))!;
    check(
      cleared.coverImageUrl == null &&
          cleared.coverRevision != winner.coverRevision,
      'remove revision',
    );
    await checkOriginals();

    stage = 'delete playlist';
    await list.update({
      'coverImageUrl': await otherCover.getDownloadURL(),
      'coverThumbUrl': thumbUrl,
    });
    await svc.deleteDeep(avatar.id, list.id);
    check(!(await list.get()).exists, 'playlist removal');
    await checkOriginals();
    await checkWinnerBytes();
    document.setProperty(
      'title'.toJS,
      'PASS cover upload cancellation, concurrent replacement, stale remove, unlink and playlist deletion; originals byte-identical'
          .toJS,
    );
  } catch (error) {
    document.setProperty('title'.toJS, 'FAIL $stage: $error'.toJS);
  }
}
