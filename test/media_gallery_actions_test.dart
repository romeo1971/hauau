import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/models/media_models.dart';
import 'package:sunriza26/models/playlist_media_links.dart';
import 'package:sunriza26/services/doc_thumb_service.dart';
import 'package:sunriza26/services/media_service.dart';
import 'package:sunriza26/widgets/media/gallery_audio_controls.dart';
import 'package:sunriza26/widgets/media/gallery_network_thumbnail.dart';

// Only the transaction reads the reference in this in-memory test.
// ignore: subtype_of_sealed_class
class _AvatarRef extends Fake
    implements DocumentReference<Map<String, dynamic>> {}

// ignore: subtype_of_sealed_class
class _ProfileSnapshot extends Fake
    implements DocumentSnapshot<Map<String, dynamic>> {
  _ProfileSnapshot(this.fields);
  final Map<String, dynamic> fields;
  @override
  Map<String, dynamic> data() => fields;
}

class _ProfileTransaction extends Fake implements Transaction {
  final fields = <String, dynamic>{};
  @override
  Future<DocumentSnapshot<T>> get<T extends Object?>(
    DocumentReference<T> reference,
  ) async => _ProfileSnapshot(fields) as DocumentSnapshot<T>;
}

class _PendingStream extends ImageStreamCompleter {}

class _PendingThumbnail extends GalleryNetworkThumbnail {
  _PendingThumbnail()
    : super(null, 'image', 'photo', 'https://example.invalid/imageThumbnail');
  int loads = 0;
  @override
  ImageStreamCompleter loadImage(
    GalleryNetworkThumbnail key,
    ImageDecoderCallback decode,
  ) {
    loads++;
    return _PendingStream();
  }
}

void main() {
  testWidgets('a second viewer cannot reuse a pending private image', (
    tester,
  ) async {
    final provider = _PendingThumbnail();
    final first = provider.resolve(ImageConfiguration.empty);
    final second = provider.resolve(ImageConfiguration.empty);
    expect(provider.loads, 2);
    expect(second.completer, isNot(same(first.completer)));
    expect(imageCache.containsKey(provider), isFalse);
  });

  test('thumbnail authorization is bound to the exact project and route', () {
    bool managed(String url) =>
        GalleryNetworkThumbnail.managed(Uri.parse(url), 'hauau-dev');
    const host = 'us-central1-hauau-dev.cloudfunctions.net';
    expect(managed('https://$host/imageThumbnail?file=test'), isTrue);
    expect(managed('https://$host/other'), isFalse);
    expect(managed('http://$host/imageThumbnail'), isFalse);
    expect(managed('https://$host.example.invalid/imageThumbnail'), isFalse);
    expect(
      managed(
        'https://us-central1-hauau-prod.cloudfunctions.net/imageThumbnail',
      ),
      isFalse,
    );
  });
  const image = AvatarMedia(
    id: 'old',
    firestoreDocumentId: 'same',
    avatarId: 'avatar',
    type: AvatarMediaType.image,
    url: 'img',
    createdAt: 1,
  );
  const video = AvatarMedia(
    id: 'old',
    firestoreDocumentId: 'same',
    avatarId: 'avatar',
    type: AvatarMediaType.video,
    url: 'vid',
    createdAt: 1,
  );
  test(
    'gallery writes check the current profile even after an item was selected',
    () async {
      final tx = _ProfileTransaction();
      final avatar = _AvatarRef();
      Future<void> check(AvatarMedia media) =>
          MediaService.requireGalleryEditable(tx, avatar, media);
      await check(image);
      await check(video);
      tx.fields['imageUrls'] = ['img'];
      tx.fields['training'] = {'heroVideoUrl': 'vid'};
      await expectLater(check(image), throwsStateError);
      await expectLater(check(video), throwsStateError);
      tx.fields.remove('imageUrls');
      tx.fields['avatarImageUrl'] = 'img';
      tx.fields.remove('training');
      tx.fields['videoUrls'] = ['vid'];
      await expectLater(check(image), throwsStateError);
      await expectLater(check(video), throwsStateError);
      tx.fields.clear();
      await check(image);
      await check(video);
    },
  );
  test(
    'preserves old asset keys and keeps duplicate collection IDs separate',
    () {
      final links = PlaylistMediaLinks(
        [image, video],
        [
          {'id': 'old-slot', 'mediaId': 'old', 'type': 'video'},
          {'id': 'ambiguous', 'mediaId': 'old'},
        ],
      );
      expect(links.forAsset('ambiguous'), isNull);
      expect(links.forAsset('old-slot'), same(video));
      expect(links.keyFor(video), 'old-slot');
      final row = links.newAsset(image);
      expect(row['mediaDocumentId'], 'same');
      expect(row['id'], isNot(anyOf('same', 'old-slot', 'ambiguous')));
      links.rows[row['id'] as String] = row;
      expect(links.forAsset(links.keyFor(image)), same(image));
      expect(links.keysFor(video), ['old-slot']);
      expect(image.isSameItem(video), isFalse);
    },
  );
  test(
    'legacy download URLs resolve the filename without query parameters',
    () {
      const doc = AvatarMedia(
        id: 'key',
        avatarId: 'avatar',
        type: AvatarMediaType.document,
        url: 'https://example.invalid/o/avatars%2Fa%2Fname.docx?alt=media',
        createdAt: 0,
      );
      expect(doc.fileName, 'name.docx');
    },
  );
  test('historical price and Firestore key survive audio cover refresh', () {
    final media = AvatarMedia.fromMap(
      {'type': 'audio', 'id': 'old', 'price': 2, 'useGlobalPrice': true},
      documentId: 'key',
      globalPricing: {
        'audio': {'price': 4, 'enabled': true},
      },
    );
    final updated = media.withCovers([]);
    expect(updated.documentId, 'key');
    expect(updated.id, 'old');
    expect(updated.price, 4);
    expect(updated.toMap()['price'], 2);
    expect(updated.toMap(), isNot(contains('documentId')));
  });
  test(
    'thumbnail discovery accepts writer filenames and excludes neighbour IDs',
    () {
      for (final name in [
        'foo_123.png',
        'foo_1700000000000_az123.jpg',
        'foo_abcdeABCDE1234512345.jpg',
        'foo_custom_aabbccdd-eedd-ccbb-aabb-001122334455.jpg',
        'foo_aabbccdd-eedd-ccbb-aabb-001122334455.jpg',
      ]) {
        expect(
          DocThumbService.matchesThumbnail(name, 'foo'),
          isTrue,
          reason: name,
        );
      }
      for (final name in ['foobar_123.png', 'foo_bar_123.png', 'foo_123.mp4']) {
        expect(
          DocThumbService.matchesThumbnail(name, 'foo'),
          isFalse,
          reason: name,
        );
      }
    },
  );
  for (final inDialog in [false, true]) {
    testWidgets('audio transport and clock in dialog = $inDialog', (
      tester,
    ) async {
      var toggles = 0;
      var restarts = 0;
      Widget view(bool playing, double progress) => MaterialApp(
        home: Scaffold(
          body: Column(
            children: [
              GalleryAudioControls(
                playing: playing,
                progress: progress,
                inDialog: inDialog,
                onToggle: () => toggles++,
                onRestart: () => restarts++,
              ),
              const GalleryAudioTime(
                elapsed: Duration(seconds: 65),
                total: Duration(seconds: 128),
              ),
            ],
          ),
        ),
      );
      await tester.pumpWidget(view(false, 0));
      expect(find.byIcon(Icons.replay), findsNothing);
      expect(find.text('01:05 / 02:08'), findsOneWidget);
      await tester.tap(find.byIcon(Icons.play_arrow));
      await tester.pumpWidget(view(true, .5));
      await tester.tap(find.byIcon(Icons.pause));
      await tester.pumpWidget(view(false, .5));
      await tester.tap(find.byIcon(Icons.replay));
      expect([toggles, restarts], [2, 1]);
    });
  }
}
