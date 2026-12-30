import 'dart:async';
import 'package:firebase_core/firebase_core.dart';
// ignore: depend_on_referenced_packages
import 'package:firebase_core_platform_interface/test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:video_player/video_player.dart' show VideoPlayer;
import 'package:sunriza26/services/hero_media_preference.dart';
import 'package:sunriza26/services/localization_service.dart';
import 'package:sunriza26/widgets/chat_hero_video.dart';
import 'package:sunriza26/widgets/hero_sound_button.dart';
import 'package:sunriza26/widgets/avatar_feed_toolbar.dart';
import 'package:sunriza26/widgets/vertical_media_feed.dart';
import 'package:sunriza26/models/avatar_data.dart';
import 'package:sunriza26/widgets/guest_avatar_discovery.dart';
// The player platform is replaced locally to count prepares, plays and disposals.
// ignore: depend_on_referenced_packages
import 'package:video_player_platform_interface/video_player_platform_interface.dart';

class _Clip extends VideoPlayerPlatform {
  int creates = 0, disposals = 0;
  final sources = <String?>[];
  final played = <int>{};
  bool playing = false;
  Duration position = Duration.zero;
  @override
  Future<void> init() async {}
  @override
  Future<int?> createWithOptions(VideoCreationOptions options) async {
    sources.add(options.dataSource.uri);
    return ++creates;
  }

  @override
  Stream<VideoEvent> videoEventsFor(int playerId) =>
      _eventsFor(playerId).stream;
  static final initialized = VideoEvent(
    eventType: VideoEventType.initialized,
    duration: const Duration(seconds: 10),
    size: const Size(640, 480),
  );
  final _events = <int, StreamController<VideoEvent>>{};
  StreamController<VideoEvent> _eventsFor(int playerId) => _events.putIfAbsent(
    playerId,
    () => StreamController<VideoEvent>(onCancel: () async {})..add(initialized),
  );
  StreamController<VideoEvent> get events => _eventsFor(1);
  @override
  Future<void> dispose(int playerId) async {
    disposals++;
    await _events.remove(playerId)?.close();
  }

  @override
  Widget buildViewWithOptions(VideoViewOptions options) =>
      const ColoredBox(color: Colors.black);
  final volumes = <int, double>{};
  @override
  Future<void> setVolume(int playerId, double volume) async {
    volumes[playerId] = volume;
  }

  @override
  Future<void> setLooping(int playerId, bool looping) async {}
  @override
  Future<void> setPlaybackSpeed(int playerId, double speed) async {}
  @override
  Future<Duration> getPosition(int playerId) async {
    if (playing) position += const Duration(milliseconds: 100);
    return position;
  }

  final seeks = <Duration>[];
  @override
  Future<void> seekTo(int playerId, Duration to) async {
    seeks.add(to);
    position = to;
  }

  @override
  Future<void> play(int playerId) async {
    played.add(playerId);
    playing = true;
  }

  @override
  Future<void> pause(int playerId) async {
    playing = false;
  }
}

void main() {
  testWidgets(
    'the media tool and its tap follow the visible avatar before settle and on retreat',
    (tester) async {
      final visible = ValueNotifier<({String from, String to})?>(null);
      final pages = PageController();
      addTearDown(visible.dispose);
      addTearDown(pages.dispose);
      var settled = 0;
      final taps = <String>[];
      const ids = ['Struppi', 'Omi'];
      await tester.pumpWidget(
        ChangeNotifierProvider(
          create: (_) => LocalizationService(),
          child: MaterialApp(
            home: StatefulBuilder(
              builder: (_, update) => Scaffold(
                appBar: avatarSwipeToolbar(
                  settledId: ids[settled],
                  selection: visible,
                  toolbar: (id, stillVisible) => AppBar(
                    actions: [
                      HeroMediaToggle(
                        photos: id == 'Struppi',
                        onPressed: () {
                          if (stillVisible()) taps.add(id);
                        },
                      ),
                    ],
                  ),
                ),
                body: AvatarMediaPages(
                  controller: pages,
                  index: settled,
                  itemCount: ids.length,
                  onVisiblePageChanged: (i) => visible.value = i == settled
                      ? null
                      : (from: ids[settled], to: ids[i]),
                  onSettled: (i) => update(() => settled = i),
                  itemBuilder: (_, i) => Center(child: Text(ids[i])),
                ),
              ),
            ),
          ),
        ),
      );
      VoidCallback currentTap() => tester
          .widget<HeroMediaToggle>(find.byType(HeroMediaToggle))
          .onPressed!;
      final initial = currentTap();
      final finger = await tester.startGesture(const Offset(300, 540));
      await finger.moveBy(const Offset(0, -40));
      await finger.moveBy(const Offset(0, -330));
      await tester.pump();
      expect(settled, 0);
      expect(find.byIcon(Icons.photo_library_outlined), findsOneWidget);
      final incoming = currentTap();
      initial();
      await tester.tap(find.byType(HeroMediaToggle));
      expect(taps, ['Omi']);
      await finger.moveBy(const Offset(0, 320));
      await tester.pump(const Duration(milliseconds: 220));
      expect(find.byIcon(Icons.videocam_outlined), findsOneWidget);
      incoming();
      await tester.tap(find.byType(HeroMediaToggle));
      await finger.up();
      await tester.pumpAndSettle();
      expect(settled, 0);
      expect(taps, ['Omi', 'Struppi']);
    },
  );
  for (final changedMode in [false, true]) {
    testWidgets(
      'a favorite opened before verification restores its playing decoder once '
      '(intervening mode choice: $changedMode)',
      (tester) async {
        setupFirebaseCoreMocks();
        await Firebase.initializeApp();
        final previous = VideoPlayerPlatform.instance;
        final platform = _Clip();
        VideoPlayerPlatform.instance = platform;
        addTearDown(() => VideoPlayerPlatform.instance = previous);
        const id = 'favorite';
        const url = 'https://example.invalid/favorite.mp4';
        final position = const Duration(milliseconds: 2400);
        bool confirmed = false;
        final visit = GuestAvatarDiscovery(
          directAvatar: id,
          resume: (id, {scope}) => confirmed
              ? {'video': url, 'seconds': 2.4}
              : {'photo': 'already shown'},
        );
        late StateSetter update;
        await tester.pumpWidget(
          MaterialApp(
            home: StatefulBuilder(
              builder: (_, rebuild) {
                update = rebuild;
                visit.select(id, favoriteDetailConfirmed: confirmed);
                return ChatHeroVideo(
                  url: url,
                  active: true,
                  avatarId: id,
                  resume: visit.position,
                  fallback: const SizedBox(),
                );
              },
            ),
          ),
        );
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 300));
        expect(platform.playing, isTrue);
        expect(platform.seeks, isEmpty);
        if (changedMode) visit.keepCurrentMediaChoice(id);
        update(() => confirmed = true);
        await tester.pump();
        await tester.pump();
        update(() {});
        await tester.pump();
        expect(platform.creates, 1);
        expect(platform.seeks, changedMode ? isEmpty : [position]);
        expect(visit.position.photoUrl, 'already shown');
        await tester.pumpWidget(const SizedBox());
        visit.dispose();
      },
    );
  }

  testWidgets(
    'feed sound resumes on the current player after a swipe, photo switch or app pause',
    (tester) async {
      final old = VideoPlayerPlatform.instance;
      final platform = _Clip();
      VideoPlayerPlatform.instance = platform;
      addTearDown(() => VideoPlayerPlatform.instance = old);
      late StateSetter update;
      var photos = false;
      await tester.pumpWidget(
        ChangeNotifierProvider(
          create: (_) => LocalizationService(),
          child: MaterialApp(
            home: Scaffold(
              body: StatefulBuilder(
                builder: (_, rebuild) {
                  update = rebuild;
                  return PageView(
                    scrollDirection: Axis.vertical,
                    children: [
                      HeroSoundScope(
                        avatarId: 'current',
                        child: ChatHeroVideo(
                          avatarId: 'current',
                          url: 'https://example.invalid/hero.mp4',
                          active: !photos,
                          fallback: const SizedBox(),
                        ),
                      ),
                      const SizedBox(),
                    ],
                  );
                },
              ),
            ),
          ),
        ),
      );
      await tester.pump();
      final unmute = find.byTooltip('hero.unmute');
      expect(platform.volumes[1], 0);
      final buttonSize = tester.getSize(find.byType(IconButton));
      expect(buttonSize.shortestSide, greaterThanOrEqualTo(48));
      // A card-sized switch intercepts clicks on the web toolbar and action rail.
      expect(
        tester.getSemantics(find.byType(HeroSoundButton)).rect.size,
        buttonSize,
      );
      await tester.tap(unmute);
      await tester.pump();
      expect(platform.volumes[1], 1);
      await tester.tap(find.byTooltip('hero.mute'));
      await tester.pump();
      expect(platform.volumes[1], 0);
      await tester.tap(unmute);
      await tester.pump();
      final swipe = await tester.startGesture(const Offset(250, 450));
      await swipe.moveBy(const Offset(0, -60));
      await tester.pump();
      expect(platform.volumes[1], 0);
      expect(find.byType(IconButton), findsNothing);
      await swipe.cancel();
      await tester.pumpAndSettle();
      expect(platform.volumes[1], 1);
      expect(find.byTooltip('hero.mute'), findsOneWidget);
      update(() => photos = true);
      await tester.pump();
      expect(platform.volumes[1], 0);
      expect(find.byType(IconButton), findsNothing);
      update(() => photos = false);
      await tester.pump();
      expect(find.byTooltip('hero.mute'), findsOneWidget);
      expect(platform.volumes[1], 1);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      await tester.pump();
      expect(platform.volumes[1], 0);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pump();
      expect(platform.volumes[1], 1);
      await tester.tap(find.byTooltip('hero.mute'));
      await tester.pump();
      expect(unmute, findsOneWidget);
      expect(platform.creates, 1);
      expect(platform.seeks, isEmpty);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'guest swipe plays the preloaded neighbor and prepares the next clip',
    (tester) async {
      setupFirebaseCoreMocks();
      await Firebase.initializeApp();
      final old = VideoPlayerPlatform.instance;
      final platform = _Clip();
      VideoPlayerPlatform.instance = platform;
      addTearDown(() => VideoPlayerPlatform.instance = old);
      final visit = GuestAvatarDiscovery();
      final cards = [
        for (final id in ['a', 'b', 'c'])
          AvatarData(
            id: id,
            userId: id,
            firstName: id,
            createdAt: DateTime(2026),
            updatedAt: DateTime(2026),
            hasFeedVideo: true,
            training: {'heroVideoUrl': 'https://example.invalid/$id.mp4'},
          ),
      ];
      final urls = cards
          .map((c) => c.training!['heroVideoUrl'] as String)
          .toList();
      var selected = 0;
      await tester.pumpWidget(
        MaterialApp(
          home: StatefulBuilder(
            builder: (context, update) {
              visit.select(cards[selected].id);
              visit.prepare(context, cards);
              return PageView.builder(
                scrollDirection: Axis.vertical,
                itemCount: cards.length,
                onPageChanged: (index) => update(() => selected = index),
                itemBuilder: (_, i) => selected != i
                    ? const SizedBox()
                    : ChatHeroVideo(
                        avatarId: cards[i].id,
                        url: urls[i],
                        active: true,
                        videos: visit.videos,
                        fallback: const SizedBox(),
                        resume: visit.position,
                      ),
              );
            },
          ),
        ),
      );
      await tester.pump();
      expect(platform.sources, urls.take(2).toList());
      expect(platform.played, {1});
      await tester.fling(find.byType(PageView), const Offset(0, -460), 1200);
      await tester.pumpAndSettle();
      expect(selected, 1);
      expect(platform.sources, urls);
      expect(platform.played, {1, 2});
      await tester.pumpWidget(const SizedBox());
      visit.dispose();
      await tester.pump();
      expect(platform.disposals, 3);
    },
  );

  testWidgets(
    'the visible avatar prepares one paused player and keeps its full-size photo across taps',
    (tester) async {
      final old = VideoPlayerPlatform.instance;
      final platform = _Clip();
      VideoPlayerPlatform.instance = platform;
      addTearDown(() => VideoPlayerPlatform.instance = old);
      final save = Completer<void>();
      final choice = HeroMediaChoice(true);
      final writes = <bool>[];
      var saving = false;
      const posterKey = ValueKey('test poster');
      await tester.pumpWidget(
        ChangeNotifierProvider(
          create: (_) => LocalizationService(),
          child: MaterialApp(
            home: StatefulBuilder(
              builder: (context, update) => Scaffold(
                appBar: AppBar(
                  actions: [
                    HeroMediaToggle(
                      photos: choice.photos,
                      onPressed: () async {
                        update(() => choice.photos = !choice.photos);
                        if (saving) return;
                        saving = true;
                        await choice.persist((photos) async {
                          writes.add(photos);
                          await save.future;
                        });
                        saving = false;
                      },
                    ),
                  ],
                ),
                body: Center(
                  child: SizedBox(
                    width: 320,
                    height: 400,
                    child: ChatHeroVideo(
                      url: 'https://example.invalid/hero.mp4',
                      active: !choice.photos,
                      fallback: const ColoredBox(
                        key: posterKey,
                        color: Colors.amber,
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      );
      await tester.pump();
      final finder = find.byKey(posterKey);
      final poster = tester.element(finder);
      expect(tester.getSize(finder), const Size(320, 400));
      expect(platform.creates, 1);
      expect(platform.playing, isFalse);
      await tester.tap(find.byIcon(Icons.videocam_outlined));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 600));
      await tester.pump();
      expect(find.byType(CircularProgressIndicator), findsNothing);
      expect(platform.playing, isTrue);
      expect(finder, findsNothing);
      expect(
        tester.element(find.byKey(posterKey, skipOffstage: false)),
        same(poster),
      );
      await tester.tap(find.byIcon(Icons.photo_library_outlined));
      await tester.pump();
      expect(platform.playing, isFalse);
      expect(tester.getSize(finder), const Size(320, 400));
      expect(tester.element(finder), same(poster));
      expect(platform.creates, 1);
      expect(writes, [false]);
      save.complete();
      await tester.pump();
      expect(writes, [false, true]);
      expect(choice.confirmed, isTrue);
      await tester.pumpWidget(const SizedBox());
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      expect(poster.mounted, isFalse);
      expect(platform.disposals, 1);
    },
  );

  testWidgets(
    'Home primes only the mounted fallback, cancels and adopts the same player',
    (tester) async {
      final old = VideoPlayerPlatform.instance;
      final platform = _Clip();
      VideoPlayerPlatform.instance = platform;
      addTearDown(() => VideoPlayerPlatform.instance = old);
      final cache = HeroVideoCache();
      final row = Object();
      const url = 'https://example.invalid/home.mp4';
      Widget card({required bool selected}) => MaterialApp(
        home: ChatHeroVideo(
          avatarId: 'target',
          url: url,
          active: true,
          paused: !selected,
          videos: cache,
          homeWheelRow: selected ? null : row,
          fallback: const SizedBox(),
        ),
      );
      await tester.pumpWidget(card(selected: false));
      await tester.pump();
      expect(cache.isDisplayed('target', url), isTrue);
      expect(cache.prepareHomeWheel('other', url, row), isFalse);
      expect(cache.prepareHomeWheel('target', url, Object()), isFalse);
      expect(platform.playing, isFalse);
      for (final cancel in [true, false]) {
        expect(cache.prepareHomeWheel('target', url, row), isFalse);
        await tester.pump();
        expect(platform.playing, isTrue);
        expect(cache.prepareHomeWheel('target', url, row), isFalse);
        await tester.pump(const Duration(milliseconds: 300));
        expect(cache.prepareHomeWheel('target', url, row), isTrue);
        if (cancel) {
          cache.cancelHomeWheel();
          await tester.pump();
          expect(platform.playing, isFalse);
          expect(platform.position, Duration.zero);
        }
      }
      final before = platform.position;
      await tester.pumpWidget(card(selected: true));
      cache.cancelHomeWheel();
      expect(platform.creates, 1);
      expect(platform.playing, isTrue);
      expect(platform.position, before);
      await tester.pumpWidget(const SizedBox());
      cache.clear();
      await tester.pump();
    },
  );

  testWidgets(
    'a complete feed window keeps the selected clip until its first mount',
    (tester) async {
      final old = VideoPlayerPlatform.instance;
      final platform = _Clip();
      VideoPlayerPlatform.instance = platform;
      addTearDown(() => VideoPlayerPlatform.instance = old);
      final cache = HeroVideoCache();
      for (var i = 0; i < 5; i++) {
        cache.prepare('$i', 'https://example.invalid/$i.mp4');
      }
      await tester.pump();
      expect(platform.creates, 5);
      expect(platform.disposals, 0);
      await tester.pumpWidget(
        MaterialApp(
          home: ChatHeroVideo(
            avatarId: '0',
            url: 'https://example.invalid/0.mp4',
            active: true,
            videos: cache,
            fallback: const SizedBox(),
          ),
        ),
      );
      await tester.pump();
      expect(platform.creates, 5);
      expect(platform.playing, isTrue);
      cache.prepare('5', 'https://example.invalid/5.mp4');
      await tester.pump();
      expect(platform.disposals, 1);
      await tester.pumpWidget(const SizedBox());
      cache.clear();
      await tester.pumpAndSettle();
      expect(platform.disposals, 6);
    },
  );

  testWidgets(
    'a prepared avatar resumes across route visits and repeated mode switches',
    (tester) async {
      final old = VideoPlayerPlatform.instance;
      final platform = _Clip();
      VideoPlayerPlatform.instance = platform;
      addTearDown(() => VideoPlayerPlatform.instance = old);
      final cache = HeroVideoCache();
      const url = 'https://example.invalid/reel.mp4';
      const portrait = ValueKey('portrait');
      cache.prepare('dog', url);
      await tester.pump();
      expect(platform.creates, 1);
      expect(platform.playing, isFalse);
      Widget screen(bool video, {bool paused = false}) => MaterialApp(
        home: ChatHeroVideo(
          avatarId: 'dog',
          url: url,
          active: video,
          paused: paused,
          videos: cache,
          fallback: const SizedBox(key: portrait),
        ),
      );

      for (var visit = 0; visit < 2; visit++) {
        for (var toggle = 0; toggle < 3; toggle++) {
          await tester.pumpWidget(screen(true));
          expect(find.byKey(portrait), findsNothing);
          expect(platform.playing, isTrue);
          if (toggle == 1) {
            platform.playing = false;
            platform.events.add(
              VideoEvent(
                eventType: VideoEventType.isPlayingStateUpdate,
                isPlaying: false,
              ),
            );
            await tester.pump();
            await tester.pump();
            expect(platform.playing, isTrue);
          }
          final before = platform.position;
          await tester.pump(const Duration(milliseconds: 500));
          expect(platform.position, greaterThan(before));
          // A share overlay keeps the current frame and player while covered.
          final position = platform.position;
          await tester.pumpWidget(screen(true, paused: true));
          expect(platform.playing, isFalse);
          expect(find.byType(VideoPlayer, skipOffstage: false), findsOneWidget);
          expect(find.byKey(portrait), findsNothing);
          await tester.pumpWidget(screen(true));
          expect(platform.playing, isTrue);
          expect(platform.position, position);
          await tester.pumpWidget(screen(false));
          expect(platform.playing, isFalse);
          expect(find.byKey(portrait), findsOneWidget);
        }
        await tester.pumpWidget(const SizedBox());
        expect(platform.disposals, 0);
      }
      cache.clear();
      await tester.pump();
      expect(platform.creates, 1);
      expect(platform.disposals, 1);
    },
  );

  test(
    'a rejected final preference retains the last successful choice',
    () async {
      final choice = HeroMediaChoice(false)..photos = true;
      final firstSave = Completer<void>();
      final result = choice.persist((photos) async {
        if (photos) return firstSave.future;
        throw StateError('write rejected');
      });
      choice.photos = false;
      firstSave.complete();
      await expectLater(result, throwsStateError);
      expect(choice.confirmed, isTrue);
    },
  );
}
