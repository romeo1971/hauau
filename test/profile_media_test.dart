import 'dart:async';
import 'dart:typed_data';
import 'package:crop_your_image/crop_your_image.dart' as cyi;
import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter_test/flutter_test.dart';
import 'package:image/image.dart' as img;
import 'package:provider/provider.dart';
import 'package:sunriza26/screens/avatar_media_setup_screen.dart';
import 'package:sunriza26/services/localization_service.dart';
import 'package:sunriza26/theme/app_theme.dart';
import 'package:sunriza26/web/web_helpers.dart' as web;
import 'package:sunriza26/models/profile_media.dart';
import 'package:sunriza26/services/profile_media_update.dart';
import 'package:sunriza26/services/profile_video_export.dart';
import 'package:sunriza26/widgets/media/media_progress_dialog.dart';
import 'package:sunriza26/widgets/media/profile_image_crop_dialog.dart';

void main() {
  test('Hero upload distinguishes QuickTime, MP4 and incomplete headers', () {
    Uint8List header(String brand) => Uint8List.fromList([
      0,
      0,
      0,
      16,
      ...'ftyp'.codeUnits,
      ...brand.codeUnits,
      0,
      0,
      0,
      0,
    ]);
    for (final brand in ['isom', 'mp41', 'mp42', 'iso6', 'avc1']) {
      expect(ProfileVideoExport.isMp4(header(brand)), isTrue);
    }
    for (final brand in ['qt  ', '3gp6', 'heic', 'M4A ']) {
      expect(ProfileVideoExport.isMp4(header(brand)), isFalse);
    }
    expect(ProfileVideoExport.isMp4(header('mp42')..[3] = 48), isFalse);
    expect(
      ProfileVideoExport.isMp4(
        Uint8List.fromList([
          0,
          0,
          0,
          8,
          ...'free'.codeUnits,
          ...header('mp42'),
        ]),
      ),
      isTrue,
    );
    expect(
      ProfileVideoExport.isMp4(
        Uint8List.fromList([
          0,
          0,
          0,
          1,
          ...'ftyp'.codeUnits,
          0,
          0,
          0,
          0,
          0,
          0,
          0,
          24,
          ...header('isom').skip(8),
        ]),
      ),
      isTrue,
    );
    expect(ProfileVideoExport.isMp4(header('mp42')..[3] = 0), isFalse);
    expect(ProfileVideoExport.isMp4(Uint8List(0)), isFalse);
  });

  test('guide accepts exactly 50 MB and rejects one extra byte', () {
    expect(ProfileMedia.acceptsGuideVideo(31000000), isTrue);
    expect(ProfileMedia.acceptsGuideVideo(50000000), isTrue);
    expect(ProfileMedia.acceptsGuideVideo(50000001), isFalse);
  });

  test(
    'movie duration includes muxer padding at a nonzero trim start',
    () async {
      final ends = <int>[];
      final result = await ProfileVideoExport.cut(
        startMs: 3000,
        endMs: 13000,
        encode: (end) async {
          ends.add(end);
          final movie = ByteData(36)
            ..setUint32(0, 36)
            ..setUint32(4, 0x6d6f6f76)
            ..setUint32(8, 28)
            ..setUint32(12, 0x6d766864)
            ..setUint32(28, 1000)
            ..setUint32(32, end - 3000 + 120);
          return movie.buffer.asUint8List();
        },
      );
      expect(ends, [13000, 12879]);
      expect(result.durationMs, 9999);
      await expectLater(
        ProfileVideoExport.cut(
          startMs: 1000,
          endMs: 11001,
          encode: (_) => throw StateError('must reject before encoding'),
        ),
        throwsFormatException,
      );
    },
  );
  test(
    'export rejects missing frames beyond display precision, including short selections',
    () async {
      for (final (target, actual) in [(10000, 9500), (80, 2), (5000, 1)]) {
        final movie = ByteData(36)
          ..setUint32(0, 36)
          ..setUint32(4, 0x6d6f6f76)
          ..setUint32(8, 28)
          ..setUint32(12, 0x6d766864)
          ..setUint32(28, 1000)
          ..setUint32(32, actual);
        await expectLater(
          ProfileVideoExport.cut(
            startMs: 1300,
            endMs: 1300 + target,
            encode: (_) async => movie.buffer.asUint8List(),
          ),
          throwsFormatException,
        );
      }
    },
  );
  test(
    'a resumed profile upload merges the latest hero, slots and training',
    () {
      final data = {
        'imageUrls': ['hero-image', 'second'],
        'avatarImageUrl': 'hero-image',
        'videoUrls': ['hero-video'],
        'videoAudioEnabled': {'hero-video': false},
        'training': {'heroVideoUrl': 'hero-video', 'voice': 'keep'},
        'globalPricing': {
          'image': {'price': 3},
        },
      };
      for (final video in [false, true]) {
        final update = profileMediaUpdate(
          data,
          video: video,
          retrain: true,
          change: (state) => state.add('recovered'),
        );
        expect(update.media.hero, video ? 'hero-video' : 'hero-image');
        expect(
          update.media.urls,
          video
              ? ['hero-video', 'recovered']
              : ['hero-image', 'recovered', 'second'],
        );
        expect(update.training['voice'], 'keep');
        expect(update.fields.containsKey('globalPricing'), isFalse);
      }
      final active = profileMediaUpdate(
        {
          'dynamics': {
            'basic': {'video_url': 'generated'},
          },
        },
        video: true,
        retrain: true,
        change: (state) => state.add('first-video'),
      );
      expect(active.media.urls, ['first-video']);
      expect(active.media.hero, isNull);
      expect(active.resetDynamics, isFalse);
    },
  );
  test(
    'gallery excludes independent hero files and alternate Storage download tokens',
    () {
      const hero =
          'https://firebasestorage.googleapis.com/v0/b/example/o/avatars%2Fa%2Fprofile.jpg?alt=media&token=old';
      final excludes = ProfileMedia.galleryExclusions({
        'imageUrls': ['https://example.com/image?id=1'],
        'avatarImageUrl': hero,
        'training': {'heroVideoUrl': 'gs://example/avatars/a/video.mp4'},
      });
      expect(
        excludes,
        contains(ProfileMedia.galleryKey(hero.replaceFirst('old', 'rotated'))),
      );
      expect(
        excludes,
        contains(
          ProfileMedia.galleryKey(
            'https://storage.googleapis.com/example/avatars/a/video.mp4',
          ),
        ),
      );
      expect(
        excludes,
        isNot(
          contains(ProfileMedia.galleryKey('https://example.com/image?id=2')),
        ),
      );
      expect(
        excludes,
        isNot(
          contains(ProfileMedia.galleryKey('gs://other/avatars/a/video.mp4')),
        ),
      );
    },
  );

  test('first upload selects a hero independently for images and videos', () {
    for (final video in [false, true]) {
      final media = ProfileMedia.fromAvatar({}, video: video)
        ..add('one')
        ..add('two');
      expect(media.urls, ['one', 'two']);
      expect(media.hero, 'one');
    }
  });

  test('gallery keeps every profile file protected when the hero changes', () {
    final fields = <String, dynamic>{
      'imageUrls': ['first', 'second'],
      'videoUrls': ['clip'],
    };
    final before = ProfileMedia.gallerySelection(fields);
    expect(before.photo, 'first');
    expect(before.video, isNull);
    fields['avatarImageUrl'] = 'second';
    fields['training'] = {'heroVideoUrl': 'clip'};
    final after = ProfileMedia.gallerySelection(fields);
    expect(after.photo, 'second');
    expect(after.video, 'clip');
    expect(after.files, before.files);
    expect(after.files, {'first', 'second', 'clip'});
    fields['videoUrls'] = <String>[];
    expect(ProfileMedia.gallerySelection(fields).video, isNull);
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

  test(
    'browser crop uses selected pixels, dimensions and source format',
    () async {
      final source = img.Image(width: 8, height: 12, numChannels: 4);
      source.setPixelRgba(3, 4, 255, 0, 0, 255);
      const area = Rect.fromLTWH(3, 4, 3, 6);
      final png = (await web.cropProfileImage(img.encodePng(source), area))!;
      final result = img.decodePng(png)!;
      expect([result.width, result.height], [3, 6]);
      expect(result.getPixel(0, 0).r, 255);
      expect(result.getPixel(0, 0).a, 255);
      expect(result.getPixel(1, 0).a, 0);
      final jpg = (await web.cropProfileImage(img.encodeJpg(source), area))!;
      expect(img.decodeJpg(jpg)!.width, 3);
    },
    skip: !kIsWeb,
  );

  testWidgets('confirming the crop shows its preview on the first frame', (
    tester,
  ) async {
    final photo = img.encodePng(img.Image(width: 90, height: 160));
    await tester.pumpWidget(
      ChangeNotifierProvider(
        create: (_) => LocalizationService(),
        child: MaterialApp(
          theme: ThemeData.dark().copyWith(
            extensions: [AppGradients.defaultDark()],
          ),
          home: Builder(
            builder: (context) => TextButton(
              onPressed: () => showDialog<cyi.CropResult>(
                context: context,
                builder: (_) => ProfileImageCropDialog(image: photo),
              ),
              child: const Text('open'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    final confirm = find.widgetWithText(
      TextButton,
      'avatars.details.cropImage',
    );
    expect(tester.widget<TextButton>(confirm).onPressed, isNotNull);
    await tester.tap(confirm);
    await tester.pump();
    expect(find.byType(CircularProgressIndicator), findsOneWidget);
    expect(
      find.descendant(of: find.byType(FittedBox), matching: find.byType(Image)),
      findsOneWidget,
    );
  }, skip: !kIsWeb);

  testWidgets(
    'guide shows local crop and real progress until the photo is saved',
    (tester) async {
      final photo = img.encodePng(img.Image(width: 9, height: 16));
      final loc = LocalizationService();
      Future<void> show(double? fraction, {bool saved = false}) =>
          tester.pumpWidget(
            ChangeNotifierProvider.value(
              value: loc,
              child: MaterialApp(
                theme: ThemeData.dark().copyWith(
                  extensions: [AppGradients.defaultDark()],
                ),
                home: AvatarMediaSetupScreen(
                  urls: [saved ? 'stored-photo' : null, null, null],
                  busy: !saved,
                  photoPreview: photo,
                  photoUploading: !saved,
                  photoProgress: fraction,
                  onUpload: (_) {},
                  onFinish: () {},
                ),
              ),
            ),
          );
      await show(null);
      expect(
        tester.widget<Image>(find.byType(Image)).image,
        isA<MemoryImage>(),
      );
      final next = find.widgetWithText(TextButton, 'avatars.setup.next');
      expect(tester.widget<TextButton>(next).onPressed, isNull);
      for (final fraction in [0.25, 0.75, 1.0]) {
        await show(fraction);
        final value = tester
            .widget<LinearProgressIndicator>(
              find.byType(LinearProgressIndicator),
            )
            .value;
        expect(value, fraction == 1.0 ? null : fraction);
        expect(
          find.textContaining('${(fraction * 100).floor()} %'),
          findsOneWidget,
        );
      }
      expect(find.textContaining('avatars.details.savingData'), findsOneWidget);
      expect(tester.widget<TextButton>(next).onPressed, isNull);
      await show(null, saved: true);
      expect(find.byType(PhotoUploadStatus), findsNothing);
      expect(tester.widget<TextButton>(next).onPressed, isNotNull);
      expect(
        tester.widget<Image>(find.byType(Image)).image,
        isA<MemoryImage>(),
      );
    },
  );

  testWidgets('a legacy voice checkpoint finishes on the optional video step', (
    tester,
  ) async {
    var finished = false;
    await tester.pumpWidget(
      ChangeNotifierProvider.value(
        value: LocalizationService(),
        child: MaterialApp(
          theme: ThemeData.dark().copyWith(
            extensions: [AppGradients.defaultDark()],
          ),
          home: AvatarMediaSetupScreen(
            urls: const ['stored-photo', null],
            initialStep: 2,
            busy: false,
            onUpload: (_) {},
            onFinish: () {
              finished = true;
            },
          ),
        ),
      ),
    );
    expect(find.text('2/2 · avatars.setup.video'), findsOneWidget);
    expect(find.textContaining('avatars.setup.voice'), findsNothing);
    await tester.tap(find.text('avatars.setup.skip'));
    expect(finished, isTrue);
  });

  testWidgets(
    'replacing a photo keeps preparation and transfer visible on black',
    (tester) async {
      final oldPhoto = img.encodePng(img.Image(width: 9, height: 16));
      final newPhoto = img.encodePng(img.Image(width: 18, height: 32));
      final loc = LocalizationService();
      final theme = ThemeData.dark().copyWith(
        colorScheme: const ColorScheme.dark(
          primary: AppColors.black,
          secondary: AppColors.black,
        ),
        extensions: [AppGradients.defaultDark()],
      );
      Future<void> show({required bool busy, bool uploading = false}) =>
          tester.pumpWidget(
            ChangeNotifierProvider.value(
              value: loc,
              child: MaterialApp(
                theme: theme,
                home: AvatarMediaSetupScreen(
                  urls: const ['existing-photo', null, null],
                  busy: busy,
                  photoPreview: uploading ? newPhoto : oldPhoto,
                  photoUploading: uploading,
                  photoProgress: uploading ? 0.4 : null,
                  onUpload: (_) {},
                  onFinish: () {},
                ),
              ),
            ),
          );
      await show(busy: false);
      await tester.tap(find.text('avatars.setup.back'));
      await tester.pump();
      await show(busy: true);
      expect(find.text('avatars.setup.preparingPhoto'), findsOneWidget);
      final bar = tester.widget<LinearProgressIndicator>(
        find.byType(LinearProgressIndicator),
      );
      expect(bar.color, AppColors.lightBlue);
      expect(bar.value, isNull);
      expect(
        tester
            .widget<CircularProgressIndicator>(
              find.byType(CircularProgressIndicator),
            )
            .color,
        Colors.white,
      );
      expect(
        (tester.widget<Image>(find.byType(Image)).image as MemoryImage).bytes,
        same(oldPhoto),
      );
      await show(busy: true, uploading: true);
      expect(find.textContaining('40 %'), findsOneWidget);
      expect(
        (tester.widget<Image>(find.byType(Image)).image as MemoryImage).bytes,
        same(newPhoto),
      );
      await show(busy: false);
      expect(find.byType(PhotoUploadStatus), findsNothing);
      expect(
        tester
            .widget<TextButton>(
              find.widgetWithText(TextButton, 'avatars.setup.next'),
            )
            .onPressed,
        isNotNull,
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
