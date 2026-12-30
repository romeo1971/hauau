import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:sunriza26/models/media_models.dart';
import 'package:sunriza26/screens/playlist_media_assets_screen.dart';
import 'package:sunriza26/services/gallery_storage.dart';
import 'package:sunriza26/services/localization_service.dart';
import 'package:sunriza26/services/playlist_gallery_access.dart';
import 'package:sunriza26/widgets/gallery_file_storage.dart';

void main() {
  const file = AvatarMedia(
    avatarId: 'avatar',
    id: 'legacy',
    firestoreDocumentId: 'document',
    url: 'avatars/avatar/audio/track.mp3',
    type: AvatarMediaType.audio,
    createdAt: 12,
  );
  const basic = {'id': 'legacy', 'url': 'avatars/avatar/audio/track.mp3'};
  const premium = {
    ...basic,
    'storageTier': 'premium',
    'storageTierOwner': 'owner',
  };
  bool available(
    Map<String, dynamic>? row, {
    int end = 0,
    String uid = 'owner',
  }) => PlaylistGalleryAccess.canSelect(
    media: file,
    avatarId: 'avatar',
    uid: uid,
    row: row,
    paidUntil: end,
    now: 100,
  );

  test(
    'playlist selection rechecks the owner and the exact expiry at each use',
    () {
      expect(available(premium, end: 101), isTrue);
      expect(available(premium, end: 100), isFalse);
      expect(available(premium, end: 99), isFalse);
      expect(available(premium, end: 101, uid: 'other'), isFalse);
      expect(
        available({...premium, 'storageTierOwner': null}, end: 101),
        isFalse,
      );
      expect(available(basic), isTrue);
      expect(available({...premium, 'storageTier': 'basic'}), isTrue);
      expect(available({...basic, 'url': 'replacement'}), isFalse);
      expect(available(null), isFalse);
    },
  );

  test(
    'gallery resolves the typed document id, expires locally and counts shared bytes once',
    () {
      final expired = {
        'tier': 'premium',
        'storagePath': file.url,
        'bytes': 120,
        'locked': false,
      };
      final status = GalleryStorageStatus({
        'paidUntil': 1,
        'basicBytes': 0,
        'basicLimitBytes': 100,
        'premiumBytes': 120,
        'premiumLimitBytes': 0,
        'items': {
          'audios/document': expired,
          'audios/duplicate': expired,
          'images/document': {
            ...expired,
            'tier': 'basic',
            'storagePath': 'avatars/avatar/images/other.jpg',
          },
        },
      });
      final selection = status.file(file)!;
      expect(selection.path, file.url);
      expect(status.locked(selection), isTrue);
      expect(status.bytesByCollection['audios'], 120);
      expect(status.locked(status.files['images/document']!), isFalse);
    },
  );

  testWidgets(
    'locked owners can open storage but playlist entries offer only removal',
    (tester) async {
      var opened = 0;
      var removed = 0;
      await tester.pumpWidget(
        ChangeNotifierProvider(
          create: (_) => LocalizationService(),
          child: MaterialApp(
            home: Scaffold(
              body: Column(
                children: [
                  GalleryStorageButton(
                    file: (
                      tier: 'premium',
                      path: file.url,
                      bytes: 120,
                      locked: true,
                    ),
                    locked: true,
                    busy: false,
                    retry: false,
                    onPressed: () => opened++,
                  ),
                  LockedPlaylistFile(media: file, onRemove: () => removed++),
                ],
              ),
            ),
          ),
        ),
      );
      expect(find.byIcon(Icons.lock_outline), findsNWidgets(2));
      expect(find.byIcon(Icons.play_arrow), findsNothing);
      await tester.tap(find.text('storage.premium'));
      await tester.tap(find.text(file.fileName));
      expect(opened, 1);
      expect(removed, 0);
      await tester.tap(find.byIcon(Icons.close));
      expect(removed, 1);
    },
  );
}
