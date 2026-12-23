import 'dart:async';
import 'dart:ui' as ui;
import 'package:firebase_core/firebase_core.dart';
// ignore: depend_on_referenced_packages
import 'package:firebase_core_platform_interface/test.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/models/avatar_data.dart';
import 'package:sunriza26/services/feed_hero_lookahead.dart';
import 'package:sunriza26/widgets/guest_avatar_discovery.dart';

void main() {
  test(
    'Safari keeps the visible neighbor playing throughout a return glide',
    () {
      for (final sign in [-1, 1]) {
        var last = 2.0;
        for (final part in [.1, .49, .51, .49, .2, .01, 0.0]) {
          final page = 2.0 + sign * part;
          expect(homeSwipePreviewPage(page, last, 2), part == 0 ? 2 : 2 + sign);
          last = page;
        }
      }
      // A follow-up gesture can already be leaving a second card.
      expect(homeSwipePreviewPage(3.2, 3.3, 2), 3);
      expect(homeSwipePreviewPage(3.2, 3.1, 2), 4);
      expect(homeSwipePreviewPage(.8, .7, 2), 1);
      expect(homeSwipePreviewPage(.8, .9, 2), 0);
      // Other pagers continue following the latest direction.
      expect(homeSwipePreviewPage(2.4, 2.5, null), 2);
      expect(homeSwipePreviewPage(1.6, 1.5, null), 2);
    },
  );

  test(
    'Safari Home waits for its neighbour without opening a network player',
    () {
      final opened = <String>[], released = <String>[];
      void prepare(String id, {bool browser = true, bool leased = false}) {
        final lease = FeedHeroLease();
        lease.prepareVideo(
          releaseBrowserVideo: leased ? () => released.add(id) : null,
          browserOwnsLookahead: browser,
          selected: id == 'current',
          prepareFallback: () => opened.add(id),
        );
        lease.release();
      }

      prepare('pending');
      prepare('ready', leased: true);
      prepare('current');
      prepare('other-platform', browser: false);
      expect(opened, ['current', 'other-platform']);
      expect(released, ['ready']);
    },
  );

  testWidgets('Home only prepares a public gallery original in photo mode', (
    tester,
  ) async {
    setupFirebaseCoreMocks();
    await Firebase.initializeApp();
    final home = GuestAvatarDiscovery(memberHome: true);
    final guest = GuestAvatarDiscovery();
    addTearDown(home.dispose);
    addTearDown(guest.dispose);
    final row = AvatarData.fromMap({
      'id': 'neighbor',
      'isPublic': true,
      'hasFeedVideo': true,
      'avatarImageUrl': 'portrait',
      'imageUrls': ['first', 'second'],
    });
    expect(home.needsGalleryPhoto(row, photos: false), isFalse);
    expect(home.needsGalleryPhoto(row, photos: true), isTrue);
    expect(guest.needsGalleryPhoto(row, photos: false), isTrue);
    expect(
      home.needsGalleryPhoto(row.copyWith(isPublic: false), photos: false),
      isTrue,
    );
    final photo = AvatarData.fromMap({
      'id': 'still',
      'isPublic': true,
      'imageUrls': ['first'],
    });
    expect(home.needsGalleryPhoto(photo, photos: false), isTrue);
    expect(home.matchesHomePhoto(photo, 'first'), isTrue);
    expect(home.matchesHomePhoto(photo, 'second'), isFalse);
    expect(home.matchesHomePhoto(row, 'portrait'), isFalse);
    expect(guest.matchesHomePhoto(photo, 'first'), isFalse);
    expect(
      home.matchesHomePhoto(photo.copyWith(isPublic: false), 'first'),
      isFalse,
    );
    expect(
      home.matchesHomePhoto(photo.copyWith(avatarImageUrl: 'new'), 'first'),
      isFalse,
    );
  });

  testWidgets(
    'a returning card reuses its preloaded portrait while the browser changes aliases',
    (tester) async {
      setupFirebaseCoreMocks();
      await Firebase.initializeApp();
      var alias = 'blob:portrait';
      final visit = GuestAvatarDiscovery(
        poster: (url, {portraitOnly = false, scope}) => alias,
      );
      addTearDown(visit.dispose);
      final card = AvatarData.fromMap({'id': 'Struppi', 'isPublic': true});
      const original = 'https://test.invalid/portrait';
      final images = PaintingBinding.instance.imageCache;
      final first = visit.portrait(card, original);
      expect(first, alias);
      images.putIfAbsent(
        NetworkImage(first),
        () => OneFrameImageStreamCompleter(Completer<ImageInfo>().future),
      );
      alias = 'data:image/webp;base64,thumbnail';
      expect(visit.portrait(card, original), first);
      images.evict(NetworkImage(first));
      expect(visit.portrait(card, original), alias);
      final edited = card.copyWith(
        avatarImageUrl: 'https://test.invalid/new-photo',
      );
      alias = 'blob:new-photo';
      expect(visit.portrait(edited, edited.setupPhotoUrl!), alias);
    },
  );
  testWidgets(
    'opening a middle photo favorite paints the selected gallery original synchronously',
    (tester) async {
      setupFirebaseCoreMocks();
      await Firebase.initializeApp();
      final visit = GuestAvatarDiscovery(
        directAvatar: 'middle',
        poster: (url, {portraitOnly = false, scope}) => 'blob:portrait',
      );
      addTearDown(visit.dispose);
      final row = AvatarData.fromMap({
        'id': 'middle',
        'isPublic': true,
        'hasFeedVideo': true,
        'avatarImageUrl': 'portrait',
        'imageUrls': ['first', 'selected'],
      });
      NetworkImage? warm(AvatarData row, bool photos, String saved) =>
          GuestAvatarDiscovery.favoritePhoto(
            row,
            photos: photos,
            resume: (_, {scope}) => {'photo': saved},
          );
      final provider = warm(row, true, 'selected')!;
      expect(provider.url, 'selected');
      expect(warm(row, true, 'removed')?.url, 'first');
      expect(warm(row, false, 'selected'), isNull);
      expect(warm(row.copyWith(isPublic: false), true, 'selected'), isNull);
      final recorder = ui.PictureRecorder();
      ui.Canvas(
        recorder,
      ).drawColor(const ui.Color(0xff002244), ui.BlendMode.src);
      final picture = recorder.endRecording();
      final frame = ImageInfo(image: picture.toImageSync(2, 1));
      picture.dispose();
      PaintingBinding.instance.imageCache.putIfAbsent(
        provider,
        () => OneFrameImageStreamCompleter(Future.value(frame)),
      );
      expect(visit.hasDecodedPhoto('selected'), isFalse);
      await tester.pump();
      expect(visit.hasDecodedPhoto('selected'), isTrue);
      expect(visit.hasDecodedPhoto('changed'), isFalse);
      bool? firstFrame;
      await tester.pumpWidget(
        Directionality(
          textDirection: TextDirection.ltr,
          child: Image(
            image: visit.fullPhoto('selected'),
            frameBuilder: (_, child, frame, synchronous) {
              firstFrame ??= frame == 0 && synchronous;
              return child;
            },
          ),
        ),
      );
      expect(firstFrame, true);
    },
  );

  test('Home prepares the same positions for public and private cards', () {
    final deck = List.generate(8, (i) => i);
    Iterable<int> neighbors(int selected) {
      final starts = <int>[];
      final window = FeedHeroWindow<int>();
      window.update(homeFeedNeighbors(deck, selected, preferPrevious: true), (
        row,
        lease,
      ) async {
        starts.add(row);
      });
      window.clear();
      return starts;
    }

    expect(neighbors(0), [1, 2]);
    expect(neighbors(3), [4, 2, 5]);
    expect(neighbors(4), [5, 3, 6]);
    expect(neighbors(7), [6]);
    expect(neighbors(6), [7, 5]);
  });

  test('Safari Home keeps the private return within a short feed warm', () {
    final window = FeedHeroWindow<String>();
    final starts = <String>[];
    const deck = ['private', 'public-a', 'public-b'];
    for (final selected in [1, 2, 1]) {
      window.update(
        homeFeedNeighbors(deck, selected, preferPrevious: true),
        (row, lease) async {
          starts.add(row);
        },
        retain: homeRetained(deck, selected),
      );
    }
    expect(starts.where((row) => row == 'private'), hasLength(1));
    window.clear();
  });

  test('Home can reserve both swipe directions within the HTML window', () {
    final deck = List.generate(8, (i) => i);
    Iterable<int> neighbors(int selected) =>
        homeFeedNeighbors(deck, selected, preferPrevious: true);
    expect(neighbors(0), [1, 2]);
    expect(neighbors(3), [4, 2, 5]);
    expect(neighbors(2), [3, 1, 4]);
    expect(neighbors(6), [7, 5]);
    expect(neighbors(7), [6]);
    expect(neighbors(8), isEmpty);
  });

  test(
    'all three Home cards stay prepared from the first, middle or last position',
    () {
      const three = ['Struppi', 'private', 'third'];
      expect(homeFeedNeighbors(three, 0), ['private', 'third']);
      expect(homeFeedNeighbors(three, 1), ['third', 'Struppi']);
      expect(homeFeedNeighbors(three, 2), ['private', 'Struppi']);
      expect(homeFeedNeighbors(List.generate(12, (i) => i), 3), [4, 5, 6, 7]);
      expect(homeFeedNeighbors(three, -1), isEmpty);
    },
  );

  test(
    'private Home preview and gallery restore the selected file within the chosen mode',
    () {
      const media = [
        {'key': 'cover', 'type': 'image'},
        {'key': 'photo2', 'type': 'image'},
        {'key': 'clip', 'type': 'video'},
      ];
      expect(privateFeedMediaIndex(media, 'photo2', home: true), 1);
      expect(
        privateFeedMediaIndex(media, 'photo2', home: true, photos: false),
        2,
      );
      expect(
        privateFeedMediaIndex(media, 'photo2', home: true, photos: true),
        1,
      );
      expect(privateFeedMediaIndex(media, 'clip', home: true, photos: true), 0);
      expect(privateFeedMediaIndex(media, 'removed', home: true), 2);
      expect(
        privateFeedMediaIndex([media.first], 'clip', home: true, photos: false),
        0,
      );
      expect(privateFeedMediaIndex(media, null), 0);
    },
  );
  test('Home includes public non-favorites across the next directory page', () {
    final rows = [
      'current',
      'favorite',
      'public-b',
      'public-c',
      'public-d',
      'public-e',
      'public-f',
    ];
    expect(upcomingFeedHeroes(rows, 0), rows.sublist(1, 5));
    expect(upcomingFeedHeroes(rows, 1), rows.sublist(2, 6));
    expect(upcomingFeedHeroes(rows, 5), ['public-f']);
    expect(upcomingFeedHeroes(rows, 6), isEmpty);
    expect(upcomingFeedHeroes(rows, -1), isEmpty);
  });

  test(
    'overlap reuses pending work and a mode or access change cancels stale work',
    () async {
      final window = FeedHeroWindow<(String, bool)>();
      final started = <(String, bool)>[],
          loaded = <(String, bool)>[],
          released = <(String, bool)>[];
      final gate = Completer<void>();
      Future<void> warm((String, bool) key, FeedHeroLease lease) async {
        started.add(key);
        await gate.future;
        if (!lease.active) return;
        loaded.add(key);
        lease.onRelease = () => released.add(key);
      }

      window.update([
        ('public', false),
        ('private', true),
        ('third', false),
      ], warm);
      window.update([('public', true), ('third', false)], warm);
      gate.complete();
      await Future<void>.delayed(Duration.zero);
      expect(started.where((key) => key.$1 == 'third').length, 1);
      expect(loaded, unorderedEquals([('public', true), ('third', false)]));
      window.clear();
      expect(released, unorderedEquals(loaded));
    },
  );
}
