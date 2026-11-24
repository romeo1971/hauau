import 'dart:async';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:image/image.dart' as img;
import 'package:sunriza26/models/profile_media.dart';
import 'package:sunriza26/widgets/media/media_progress_dialog.dart';
import 'package:sunriza26/widgets/media/profile_image_crop_dialog.dart';

void main() {
  test('first upload selects a hero independently for images and videos', () {
    for (final video in [false, true]) {
      final media = ProfileMedia.fromAvatar({}, video: video)
        ..add('one')
        ..add('two');
      expect(media.urls, ['one', 'two']);
      expect(media.hero, 'one');
    }
  });

  test('a selected image stays first and visible on reload', () {
    final image = ProfileMedia.fromAvatar({
      'imageUrls': ['a', 'b'],
    }, video: false)..select('b');
    final saved = ProfileMedia.fromAvatar({
      'imageUrls': image.urls,
      'avatarImageUrl': image.hero,
      'imageTimeline': image.imageTimeline,
    }, video: false);
    expect(saved.urls, ['b', 'a']);
    expect(saved.hero, 'b');
    expect(saved.active['b'], true);
    expect(saved.visible['b'], true);
  });

  test('a separate legacy cover and rotated URL do not duplicate the hero', () {
    final image = ProfileMedia.fromAvatar({
      'imageUrls': ['b', 'b?token=old'],
      'avatarImageUrl': 'a',
    }, video: false);
    expect(image.urls, ['a', 'b']);
    image.select('b?token=new');
    expect(image.urls, ['b', 'a']);
  });

  test('recropping one image replaces its URL and transfers all settings', () {
    final image = ProfileMedia.fromAvatar({
      'imageUrls': ['a', 'b'],
      'imageTimeline': {
        'loopMode': false,
        'durations': {'a': 180, 'b': 120},
        'active': {'a': true, 'b': false},
        'explorerVisible': {'b': true},
      },
    }, video: false)..replace('b', 'crop');
    expect(image.urls, ['a', 'crop']);
    expect(image.hero, 'a');
    expect(image.imageTimeline, {
      'loopMode': false,
      'durations': {'a': 180, 'crop': 120},
      'active': {'a': true, 'crop': false},
      'explorerVisible': {'a': true, 'crop': true},
    });
    image.replace('a', 'newHero');
    expect(image.hero, 'newHero');
  });

  test(
    'reorder, delete hero, and delete last medium select consistent fallbacks',
    () {
      final media = ProfileMedia.fromAvatar({
        'imageUrls': ['a', 'b', 'c'],
      }, video: false);
      media.reorder('c', 'a');
      expect(media.hero, 'c');
      media.reorder('c', null);
      expect(media.urls, ['a', 'b', 'c']);
      expect(media.hero, 'a');
      media.remove('a');
      expect(media.hero, 'b');
      media.remove('b');
      media.remove('c');
      expect(media.urls, isEmpty);
      expect(media.hero, isNull);
    },
  );

  test(
    'trim retains the selected video and changes only its own audio setting',
    () {
      final media = ProfileMedia.fromAvatar({
        'videoUrls': ['hero', 'other'],
        'training': {'heroVideoUrl': 'hero'},
        'videoAudioEnabled': {'other': true},
      }, video: true)..replace('other', 'cut');
      expect(media.hero, 'hero');
      expect(media.audio, {'cut': true});
      media.select('cut');
      media.replace('cut', 'second');
      expect(media.urls, ['second', 'hero']);
      expect(media.hero, 'second');
      expect(() => media.replace('other', 'stale'), throwsStateError);
      expect(() => media.select('missing'), throwsStateError);
    },
  );

  test(
    'existing videos with no selection can be selected, stale last hero stays cleared',
    () {
      final empty = ProfileMedia.fromAvatar({
        'videoUrls': [],
        'training': {'heroVideoUrl': 'removed'},
      }, video: true);
      expect(empty.hero, isNull);
      final videos = ProfileMedia.fromAvatar({
        'videoUrls': ['a', 'b'],
      }, video: true);
      expect(videos.hero, isNull);
      videos.select('b');
      expect(videos.hero, 'b');
    },
  );

  test(
    'image limit applies to new files and leaves the 15 existing items intact',
    () {
      final media = ProfileMedia.fromAvatar({}, video: false);
      for (var i = 0; i < ProfileMedia.imageLimit; i++) {
        media.add('image-$i');
      }
      final order = List.of(media.urls);
      media.add('image-0?token=other');
      expect(() => media.add('overflow'), throwsStateError);
      expect(media.urls, order);
      expect(ProfileMedia.storageLimitBytes, 50 * 1024 * 1024);
    },
  );

  test('only generated trim filenames are treated as completed trims', () {
    expect(
      ProfileMedia.isTrimmedVideo(
        'https://example.org/o/avatars%2Fdemo%2Fvideos%2F123_trimmed.mp4?alt=media',
      ),
      isTrue,
    );
    expect(
      ProfileMedia.isTrimmedVideo(
        'https://example.org/videos/abc_holiday_trimmed.mp4',
      ),
      isFalse,
    );
  });

  test(
    'crop preparation preserves alpha, bounds resolution and handles invalid data',
    () {
      final original = img.Image(width: 2400, height: 320, numChannels: 4);
      final result = img.decodeImage(
        ProfileImageCropDialog.prepare(img.encodePng(original)),
      )!;
      expect(result.width, 2048);
      expect(result.hasAlpha, isTrue);
      expect(
        () => ProfileImageCropDialog.prepare(Uint8List.fromList([1, 2, 3])),
        throwsFormatException,
      );
    },
  );

  for (final fails in [false, true]) {
    testWidgets(
      'progress dialog is removed on ${fails ? "failure" : "success"} even below another route',
      (tester) async {
        late BuildContext context;
        await tester.pumpWidget(
          MaterialApp(
            home: Builder(
              builder: (ctx) {
                context = ctx;
                return const Scaffold(body: Text('profile'));
              },
            ),
          ),
        );
        final work = Completer<void>();
        final done = withMediaDialog<void>(
          context,
          (_) => const AlertDialog(content: Text('upload')),
          () => work.future,
        );
        await tester.pumpAndSettle();
        expect(find.text('upload'), findsOneWidget);
        final other = showDialog<void>(
          context: context,
          builder: (_) => const AlertDialog(content: Text('other')),
        );
        await tester.pumpAndSettle();
        final observed = fails ? expectLater(done, throwsStateError) : done;
        if (fails) {
          work.completeError(StateError('storage'));
        } else {
          work.complete();
        }
        await tester.pumpAndSettle();
        await observed;
        expect(find.text('other'), findsOneWidget);
        expect(find.text('upload', skipOffstage: false), findsNothing);
        Navigator.of(context).pop();
        await tester.pumpAndSettle();
        await other;
        expect(find.text('profile'), findsOneWidget);
      },
    );
  }
}
