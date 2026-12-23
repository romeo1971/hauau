import 'dart:async';
import 'dart:typed_data';
import 'package:crypto/crypto.dart';
import 'package:sunriza26/services/gallery_media_upload.dart';
import 'package:sunriza26/widgets/media/details/details_video_media_section.dart';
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
import 'package:sunriza26/models/avatar_data.dart';
import 'package:sunriza26/models/profile_media.dart';
import 'package:sunriza26/services/profile_media_update.dart';
import 'package:sunriza26/services/profile_video_export.dart';
import 'package:sunriza26/services/video_trim_service.dart';
import 'package:sunriza26/widgets/media/media_progress_dialog.dart';
import 'package:sunriza26/widgets/media/profile_image_crop_dialog.dart';

void main() {
  test('any two of three photos can be marked, never the last one', () {
    final images = ['cover', 'second', 'third'];
    for (final last in images) {
      final selected = <String>{};
      bool enabled(String url) =>
          ProfileMediaDeletions.canToggleImage(images, selected, url);
      for (final url in images.where((url) => url != last)) {
        expect(enabled(url), isTrue);
        selected.add(url);
      }
      expect(enabled(last), isFalse);
      expect(enabled(selected.first), isTrue);
      final update = profileMediaUpdate(
        {
          'imageUrls': images,
          'avatarImageUrl': images.first,
          'imageTimeline': {
            'durations': {for (final url in images) url: 60},
          },
        },
        video: false,
        change: (media) =>
            ProfileMediaDeletions.removeSelection(media, selected.toList()),
      );
      expect(update.media.urls, [last]);
      expect(update.media.hero, last);
      expect(update.media.durations, {last: 60});
      expect(ProfileMediaDeletions.canToggleImage([last], {}, last), isFalse);
      selected.remove(selected.first);
      expect(enabled(last), isTrue);
    }
    expect(
      ProfileMediaDeletions.canToggleImage(['a?new', 'b'], {'a?old'}, 'b'),
      isFalse,
    );
  });

  test('another tab removed the spare photo before the transaction', () {
    final media = ProfileMedia.fromAvatar({
      'imageUrls': ['a?new', 'b'],
    }, video: false);
    expect(
      () => ProfileMediaDeletions.removeSelection(media, ['a?old', 'b']),
      throwsStateError,
    );
    expect(media.urls, ['a?new', 'b']);
    expect(media.hero, 'a?new');
  });

  test(
    'all videos disappear before the write completes, the photo and new work stay',
    () async {
      final jobs = ProfileMediaDeletions();
      addTearDown(jobs.close);
      final events = <ProfileMediaUpdate?>[];
      jobs.changes.listen(events.add);
      final db = Completer<ProfileMediaUpdate>();
      var commits = 0;
      Future<ProfileMediaUpdate> save() {
        commits++;
        return db.future;
      }

      final deletion = jobs.run(video: true, urls: ['a', 'b'], commit: save);
      expect(jobs.saving, isTrue);
      expect(jobs.visible(['a', 'b'], video: true), isEmpty);
      expect(jobs.visible(['a'], video: false), ['a']);
      expect(jobs.visible(['a?new', 'b', 'c'], video: true), ['c']);
      expect(events, [null]);
      expect(
        await jobs.run(video: true, urls: ['a?new'], commit: save),
        isFalse,
      );
      expect(commits, 1);
      final result = profileMediaUpdate(
        {
          'imageUrls': ['photo'],
          'avatarImageUrl': 'photo',
          'videoUrls': ['a', 'b'],
          'videoAudioEnabled': {'a': true, 'b': false},
          'training': {'heroVideoUrl': 'a'},
        },
        video: true,
        invalidateDynamics: true,
        change: (media) =>
            ProfileMediaDeletions.removeSelection(media, ['a', 'b']),
      );
      db.complete(result);
      expect(await deletion, isTrue);
      expect(jobs.saving, isFalse);
      expect(events, [null, result]);
      expect(result.media.urls, isEmpty);
      expect(result.media.audio, isEmpty);
      expect(result.training.containsKey('heroVideoUrl'), isFalse);
      expect(result.fields.containsKey('avatarImageUrl'), isFalse);
      expect(result.fields.containsKey('imageUrls'), isFalse);
      final stamp = result.fields['updatedAt'] as int;
      final old = AvatarData.fromMap({
        'updatedAt': stamp - 1,
        'videoUrls': ['a', 'b'],
        'avatarImageUrl': 'keep',
        'training': {'heroVideoUrl': 'a', 'voice': 'keep'},
      });
      final returned = jobs.onReturn(old);
      expect(returned.videoUrls, isEmpty);
      expect(returned.training, {'voice': 'keep'});
      expect(returned.avatarImageUrl, 'keep');
      final newer = old.copyWith(
        videoUrls: ['c'],
        training: {'heroVideoUrl': 'c'},
        updatedAt: DateTime.fromMillisecondsSinceEpoch(stamp + 1),
      );
      expect(jobs.onReturn(newer), same(newer));
    },
  );

  test('a failed delete restores just its group and allows retry', () async {
    final jobs = ProfileMediaDeletions();
    addTearDown(jobs.close);
    final db = Completer<ProfileMediaUpdate>();
    final deletion = jobs.run(
      video: false,
      urls: ['a', 'b'],
      commit: () => db.future,
    );
    final remaining = jobs.visible(['a', 'b', 'c'], video: false);
    expect(remaining, ['c']);
    expect(ProfileMediaDeletions.canToggleImage(remaining, {}, 'c'), isFalse);
    final other = Completer<ProfileMediaUpdate>();
    final video = jobs.run(
      video: true,
      urls: ['v'],
      commit: () => other.future,
    );
    final observed = expectLater(deletion, throwsStateError);
    db.completeError(StateError('offline'));
    await observed;
    final latest = ['new', 'b', 'a', 'c'];
    expect(jobs.visible(latest, video: false), latest);
    expect(jobs.visible(['v'], video: true), isEmpty);
    expect(
      await jobs.run(
        video: false,
        urls: ['a', 'b'],
        commit: () async => profileMediaUpdate(
          {'imageUrls': latest},
          video: false,
          change: (media) =>
              ProfileMediaDeletions.removeSelection(media, ['a', 'b']),
        ),
      ),
      isTrue,
    );
    final old = AvatarData.fromMap({
      'imageUrls': ['a', 'b', 'c'],
      'avatarImageUrl': 'a',
      'videoUrls': ['v'],
      'updatedAt': 1,
    });
    final returned = jobs.onReturn(old);
    expect(returned.imageUrls, ['new', 'c']);
    expect(returned.avatarImageUrl, 'new');
    expect(jobs.visible(returned.videoUrls, video: true), isEmpty);
    other.complete(
      profileMediaUpdate(
        {
          'videoUrls': ['v'],
        },
        video: true,
        change: (media) => ProfileMediaDeletions.removeSelection(media, ['v']),
      ),
    );
    expect(await video, isTrue);
    expect(jobs.saving, isFalse);
  });

  test(
    'two quick video deletions hide both while the first write is pending',
    () async {
      final jobs = ProfileMediaDeletions();
      addTearDown(jobs.close);
      final slow = Completer<void>();
      var videos = ['first', 'second'];
      final started = <String>[];
      Future<bool> remove(String url) => jobs.run(
        video: true,
        urls: [url],
        commit: () async {
          started.add(url);
          await slow.future;
          final update = profileMediaUpdate(
            {
              'videoUrls': videos,
              'training': {'heroVideoUrl': videos.first},
            },
            video: true,
            change: (media) {
              expect(media.isHero(url), isTrue);
              ProfileMediaDeletions.removeSelection(media, [url]);
            },
          );
          videos = update.media.urls;
          return update;
        },
      );
      final first = remove('first');
      final second = remove('second');
      expect(jobs.visible(videos, video: true), isEmpty);
      expect(started, ['first']);
      slow.complete();
      expect(await Future.wait([first, second]), [true, true]);
      expect(started, ['first', 'second']);
      expect(videos, isEmpty);
    },
  );

  test('upload checksum yields to input and preserves every byte', () async {
    final bytes = Uint8List(1048579)..last = 123;
    var completed = false;
    final result = GalleryMediaUpload.checksum(
      bytes,
    ).whenComplete(() => completed = true);
    await Future<void>.delayed(Duration.zero);
    expect(completed, isFalse);
    expect(await result, md5.convert(bytes));
  });

  test(
    'every profile slot checks the movie clock before taking a shortcut',
    () {
      for (final ticks in [9999, 10000, 10001, 12400]) {
        final movie = ByteData(36)
          ..setUint32(0, 36)
          ..setUint32(4, 0x6d6f6f76)
          ..setUint32(8, 28)
          ..setUint32(12, 0x6d766864)
          ..setUint32(28, 1000)
          ..setUint32(32, ticks);
        final duration = ProfileVideoExport.sourceDurationMs(
          movie.buffer.asUint8List(),
        );
        expect(duration, ticks);
        expect(ProfileVideoExport.acceptsDuration(duration), ticks <= 10000);
      }
      for (final invalid in [null, 0, -1]) {
        expect(ProfileVideoExport.acceptsDuration(invalid), isFalse);
      }
      expect(ProfileVideoExport.sourceDurationMs(Uint8List(16)), isNull);
    },
  );

  testWidgets('scissors on video two remain live while video one saves', (
    tester,
  ) async {
    const first = 'https://example.test/first.mp4';
    const second = 'https://example.test/123_trimmed.mp4';
    final edits = <String>[];
    final stars = <String>[];
    final selected = <String>{};
    final confirmed = <String>[];
    final jobs = ProfileMediaDeletions();
    addTearDown(jobs.close);
    // Test the actual tile controls without requiring a signed-in Storage
    // account for the preview in the browser test.
    final posterBytes = img.encodePng(img.Image(width: 9, height: 16));
    final progress = ValueNotifier<int?>(0);
    addTearDown(progress.dispose);
    const localKey = 'local-video:1';
    Future<void> render({
      bool saving = false,
      bool poster = false,
      bool uploading = false,
    }) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: ThemeData.dark().copyWith(
            extensions: [AppGradients.defaultDark()],
          ),
          home: Scaffold(
            body: SizedBox(
              width: 430,
              child: DetailsVideoMediaSection(
                avatarId: 'owner-avatar',
                videoUrls: jobs.visible([
                  first,
                  if (!uploading) second,
                ], video: true),
                localFrames: {first: posterBytes, second: posterBytes},
                uploadedTileKeys: {if (!uploading) second: localKey},
                uploads: {
                  if (uploading)
                    localKey: (
                      name: 'new.mp4',
                      frame: null,
                      progress: progress,
                    ),
                },
                inlineVideoController: null,
                videoAudioEnabled: const {},
                isDeleteMode: selected.isNotEmpty,
                selectedRemoteVideos: Set.of(selected),
                selectedLocalVideos: const {},
                recentlyTrimmedVideoUrls: const {second},
                savingVideos: {if (saving) first},
                pendingPosters: {if (poster) first: null},
                getHeroVideoUrl: () =>
                    jobs.pending(first, video: true) ? null : first,
                fileNameFromUrl: (url) => url.split('/').last,
                posterMetadataReady: false,
                playNetworkInline: (_) async {},
                thumbnailForRemote: (_) async => null,
                videoControllerForThumb: (_) async => null,
                toggleVideoAudio: (_) {},
                setHeroVideo: stars.add,
                onTrimVideo: edits.add,
                onDeleteModeCancel: selected.clear,
                onDeleteConfirm: () => confirmed.addAll(selected),
                onTrashIconTap: (url) {
                  if (!selected.add(url)) selected.remove(url);
                },
              ),
            ),
          ),
        ),
      );
    }

    final scissors = find.byIcon(Icons.content_cut);
    // The second item has no remote URL yet, even after transfer reaches
    // 100%. The progress indicator must not intercept the first tap.
    await render(uploading: true);
    expect(find.text('new.mp4'), findsOneWidget);
    expect(scissors, findsNWidgets(2));
    for (final percent in [0, 47, 100]) {
      progress.value = percent;
      await tester.pump();
      await tester.tap(scissors.last);
    }
    expect(edits, [localKey, localKey, localKey]);
    edits.clear();
    // The local tile can become a confirmed video during the first tap.
    final press = await tester.startGesture(tester.getCenter(scissors.last));
    await render(poster: true);
    await press.up();
    await tester.pump();
    expect(edits, [second], reason: 'publish during cut tap');
    edits.clear();
    expect(find.text('new.mp4'), findsNothing);
    expect(scissors, findsNWidgets(2));
    await tester.tap(scissors.first, warnIfMissed: false);
    await tester.tap(scissors.last);
    await render(saving: true);
    await tester.tap(scissors.last);
    await render();
    await tester.tap(scissors.first);
    expect(edits, [second, second, first]);
    expect(stars, isEmpty);
    final update = profileMediaUpdate(
      {
        'videoUrls': [first, second],
        'training': {'heroVideoUrl': first},
        'dynamics': {
          'basic': {'video_url': 'keep'},
        },
      },
      video: true,
      change: (media) => media.replace(second, 'edited'),
    );
    expect(update.media.urls, [first, 'edited']);
    expect(update.media.hero, first);
    expect(update.resetDynamics, isFalse);

    final trash = find.byIcon(Icons.delete_outline);
    await render(saving: true);
    expect(
      tester.widget<Icon>(trash.last).semanticLabel,
      contains('123_trimmed.mp4'),
    );
    expect(
      tester.getSize(
        find.ancestor(of: trash.last, matching: find.byType(IconButton)),
      ),
      const Size.square(32),
    );
    await tester.tap(trash.last);
    await render(saving: true);
    expect(selected, {second});
    expect(scissors, findsNothing);
    expect(confirmed, isEmpty);
    await tester.tap(trash.last);
    await render();
    expect(scissors, findsNWidgets(2));
    await tester.tap(trash.last);
    await render();
    await tester.tap(find.byIcon(Icons.close));
    await render();
    expect(confirmed, isEmpty);
    expect(scissors, findsNWidgets(2));
    await tester.tap(trash.last);
    await render();
    await tester.tap(find.byIcon(Icons.delete));
    expect(confirmed, [second]);
    expect(stars, isEmpty);
    final removal = profileMediaUpdate(
      {
        'videoUrls': [first, second, 'third'],
        'training': {'heroVideoUrl': first},
        'videoAudioEnabled': {first: true, second: false},
        'dynamics': {
          'basic': {'video_url': 'keep'},
        },
      },
      video: true,
      change: (media) => media.remove(confirmed.single),
    );
    expect(removal.media.urls, [first, 'third']);
    expect(removal.media.hero, first);
    expect(removal.media.audio, {first: true});
    expect(removal.resetDynamics, isFalse);

    final write = Completer<ProfileMediaUpdate>();
    selected.clear();
    final pending = jobs.run(
      video: true,
      urls: confirmed,
      commit: () => write.future,
    );
    await render();
    expect(trash, findsOneWidget);
    expect(scissors, findsOneWidget);
    edits.clear();
    await tester.tap(scissors);
    expect(edits, [first]);
    expect(write.isCompleted, isFalse);
    final failure = expectLater(pending, throwsStateError);
    write.completeError(StateError('offline'));
    await failure;
    await render();
    expect(trash, findsNWidgets(2));
    confirmed.clear();
    await tester.tap(trash.first);
    await render();
    await tester.tap(trash.last);
    await render();
    await tester.tap(find.byIcon(Icons.delete));
    expect(confirmed, [first, second]);
    selected.clear();
    final batch = Completer<ProfileMediaUpdate>();
    final all = jobs.run(
      video: true,
      urls: confirmed,
      commit: () => batch.future,
    );
    await render();
    expect(trash, findsNothing);
    expect(scissors, findsNothing);
    expect(find.byType(DetailsVideoThumbnail), findsNothing);
    batch.complete(
      profileMediaUpdate(
        {
          'videoUrls': [first, second],
          'training': {'heroVideoUrl': first},
        },
        video: true,
        change: (media) =>
            ProfileMediaDeletions.removeSelection(media, confirmed),
      ),
    );
    expect(await all, isTrue);
  });

  for (final stage in <int?>[null, 37]) {
    testWidgets('owner can cancel a stalled video edit at $stage and retry', (
      tester,
    ) async {
      final loc = LocalizationService();
      final progress = ValueNotifier<int?>(stage);
      addTearDown(progress.dispose);
      addTearDown(loc.dispose);
      await tester.pumpWidget(
        const MaterialApp(home: Scaffold(body: Text('profile'))),
      );
      final context = tester.element(find.text('profile'));
      final slow = Completer<String>();
      final operation = VideoTrimPreparation();
      var published = false;
      final result = withMediaDialog<void>(
        context,
        (_) => VideoTrimService.progressDialog(loc, progress, operation),
        () async {
          await operation.run(() => slow.future);
          published = true;
        },
      );
      final observed = expectLater(result, throwsA(isA<Exception>()));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 350));
      await tester.tap(find.text(loc.t('buttons.cancel')));
      await tester.pumpAndSettle();
      await observed;
      expect(find.byType(AlertDialog), findsNothing);
      expect(find.text('profile'), findsOneWidget);
      expect(operation.stopped, isTrue);
      final retry = VideoTrimPreparation();
      expect(await retry.run(() async => 'new'), 'new');
      retry.cancel();
      expect(retry.stopped, isFalse);
      slow.complete('old');
      await tester.pump();
      expect(published, isFalse);
    });
  }

  testWidgets(
    'trim timeout discards late results, advancing upload stays active',
    (tester) async {
      final slow = Completer<void>();
      final operation = VideoTrimPreparation();
      final result = expectLater(
        operation.run(() => slow.future),
        throwsA(isA<TimeoutException>()),
      );
      await tester.pump(const Duration(seconds: 59));
      operation.advancing();
      await tester.pump(const Duration(seconds: 59));
      expect(operation.stopped, isFalse);
      await tester.pump(const Duration(seconds: 1));
      await result;
      expect(operation.stopped, isTrue);
      slow.complete();
      await tester.pump();
    },
  );

  testWidgets('publication cannot be cancelled after preparation', (
    tester,
  ) async {
    final progress = ValueNotifier<int?>(100);
    final loc = LocalizationService();
    addTearDown(progress.dispose);
    addTearDown(loc.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: VideoTrimService.progressDialog(
          loc,
          progress,
          VideoTrimPreparation(),
        ),
      ),
    );
    expect(find.byType(TextButton), findsNothing);
    expect(find.text(loc.t('avatars.details.savingData')), findsOneWidget);
  });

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
    're-trim crosses a frame boundary even with just 1 ms of padding',
    () async {
      for (final target in [6000, 10000]) {
        var attempts = 0;
        final result = await ProfileVideoExport.cut(
          startMs: 4000,
          endMs: 4000 + target,
          encode: (end) async {
            attempts++;
            final frames = (end - 4000 + 39) ~/ 40;
            final movie = ByteData(36)
              ..setUint32(0, 36)
              ..setUint32(4, 0x6d6f6f76)
              ..setUint32(8, 28)
              ..setUint32(12, 0x6d766864)
              ..setUint32(28, 1000)
              ..setUint32(32, frames * 40 + 1);
            return movie.buffer.asUint8List();
          },
        );
        expect(attempts, 2);
        expect(result.durationMs, target - 39);
      }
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
