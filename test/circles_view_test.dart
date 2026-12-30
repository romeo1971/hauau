import 'dart:async';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:sunriza26/screens/circle_post_screen.dart';
import 'package:sunriza26/screens/circles_screen.dart';
import 'package:sunriza26/services/circle_service.dart';
import 'package:sunriza26/services/localization_service.dart';
import 'package:sunriza26/widgets/account_session_view.dart';
import 'package:video_player_platform_interface/video_player_platform_interface.dart';
import 'package:url_launcher_platform_interface/url_launcher_platform_interface.dart';

class _Routes extends NavigatorObserver {
  Route<dynamic>? latest;
  @override
  void didPush(Route<dynamic> route, Route<dynamic>? previousRoute) {
    latest = route;
  }
}

class _Posts implements CircleService {
  final revisions = StreamController<String?>.broadcast();
  @override
  void forgetPlayback() {}
  @override
  int replayPosition(String id, String revision, String version) => 0;
  @override
  void rememberReplay(
    String id,
    String revision,
    String version,
    int position,
  ) {}
  @override
  final currentUid = 'viewer';
  @override
  final avatarId = 'avatar-a';
  int next = 0, position = 0;
  int chatDuration = 60000;
  static const length = 2000;
  @override
  Stream<String?> memberRevisions(String circleId, String uid) =>
      revisions.stream;
  @override
  Future<CircleRow> call(String action, [CircleRow fields = const {}]) async {
    final index = next.clamp(0, 1);
    switch (action) {
      case 'open':
        return {
          'index': index,
          'next': next,
          'total': 2,
          'revision': 'v1',
          'version': 'file-$index',
          'url': 'https://example.invalid/$index.wav',
          'duration': length,
          'position': position,
          'title': 'Post $index',
          'caption': '',
          'type': 'audio',
          'points': 5,
          'redeemPoints': 0,
          'chatReady': next == 2,
          'privateChatForMs': next == 2 ? chatDuration : 0,
        };
      case 'start':
        return {'play': 'session', 'position': position};
      case 'progress':
        position = fields['position'] as int;
        return {'position': position};
      case 'claim':
        expect(fields['index'], next);
        expect(position, length);
        next++;
        position = 0;
        return {'next': next};
      default:
        throw UnsupportedError(action);
    }
  }

  @override
  Future<void> redeem(String id, CircleRow post) async =>
      fail('no offer in fixture');
}

class _DocumentLauncher extends UrlLauncherPlatform {
  @override
  Null get linkDelegate => null;
  final opened = <String>[];
  @override
  Future<bool> launchUrl(String url, LaunchOptions options) async {
    opened.add(url);
    return true;
  }
}

class _StaticPosts extends _Posts {
  _StaticPosts(this.type);
  final String type;
  bool presented = false;
  @override
  Future<CircleRow> call(String action, [CircleRow fields = const {}]) async {
    if (action == 'presented') {
      presented = true;
      return {'readyAt': 10000, 'serverNow': 0};
    }
    if (action == 'claim') {
      expect(presented, isTrue);
      next++;
      presented = false;
      return {'next': next};
    }
    final row = await super.call(action, fields);
    return {
      ...row,
      'type': type,
      'duration': 0,
      'url': type == 'image'
          ? 'https://example.invalid/photo.png'
          : 'https://example.invalid/post.pdf',
    };
  }
}

class _Player extends VideoPlayerPlatform {
  int last = 0;
  final events = <int, StreamController<VideoEvent>>{};
  @override
  Future<void> init() async {}
  @override
  Future<int?> createWithOptions(VideoCreationOptions options) async => ++last;
  @override
  Stream<VideoEvent> videoEventsFor(int id) {
    final stream = events[id] = StreamController<VideoEvent>(
      onCancel: () async {},
    );
    stream.add(
      VideoEvent(
        eventType: VideoEventType.initialized,
        duration: const Duration(milliseconds: _Posts.length),
        size: Size.zero,
      ),
    );
    return stream.stream;
  }

  @override
  Future<void> dispose(int id) async {
    unawaited(events.remove(id)?.close());
  }

  @override
  Future<void> play(int id) async {}
  @override
  Future<void> pause(int id) async {}
  @override
  Future<void> seekTo(int id, Duration position) async {}
  @override
  Future<void> setVolume(int id, double value) async {}
  @override
  Future<void> setLooping(int id, bool value) async {}
  @override
  Future<void> setPlaybackSpeed(int id, double value) async {}
  @override
  Future<Duration> getPosition(int id) async => Duration.zero;
}

Widget app(Widget home, {List<NavigatorObserver> observers = const []}) =>
    ChangeNotifierProvider(
      create: (_) => LocalizationService(),
      child: MaterialApp(navigatorObservers: observers, home: home),
    );

void main() {
  testWidgets(
    'bottom Circle action follows the displayed avatar and preserves other tab actions',
    (t) async {
      final avatar = ValueNotifier<String?>('a'), routes = _Routes();
      await t.pumpWidget(
        app(
          Scaffold(
            bottomNavigationBar: CircleNavigation(
              avatar: avatar,
              navigation: const Text('Home'),
            ),
          ),
          observers: [routes],
        ),
      );
      final icon = find.byIcon(Icons.trip_origin);
      expect(
        t.getCenter(icon).dy,
        greaterThan(t.view.physicalSize.height / t.view.devicePixelRatio / 2),
      );
      avatar.value = null;
      await t.pump();
      expect(icon, findsNothing);
      expect(find.text('Home'), findsOneWidget);
      avatar.value = 'b';
      await t.pump();
      await t.tap(icon);
      final route = routes.latest as MaterialPageRoute<void>;
      final destination = route.builder(t.element(icon)) as AccountSessionView;
      expect((destination.child as CirclesScreen).avatarId, 'b');
      routes.navigator!.pop();
      await t.pumpAndSettle();
    },
  );
  testWidgets(
    'image download time does not count towards the ten-second lock',
    (t) async {
      final service = _StaticPosts('image');
      addTearDown(service.revisions.close);
      const key = NetworkImage('https://example.invalid/photo.png');
      final frame = Completer<ImageInfo>();
      imageCache.putIfAbsent(
        key,
        () => OneFrameImageStreamCompleter(frame.future),
      );
      await t.pumpWidget(
        app(
          CirclePostScreen(
            service: service,
            circle: const {'id': 'circle', 'revision': 'v1', 'title': 'Circle'},
          ),
        ),
      );
      await t.pump();
      await t.pump(const Duration(seconds: 12));
      expect(service.presented, isFalse);
      final recorder = ui.PictureRecorder();
      ui.Canvas(recorder).drawColor(Colors.red, BlendMode.src);
      final picture = recorder.endRecording();
      frame.complete(ImageInfo(image: picture.toImageSync(2, 1)));
      picture.dispose();
      await t.pump();
      await t.pump();
      expect(service.presented, isTrue);
      final claim = find.textContaining('circles.claim');
      await t.pump(const Duration(milliseconds: 9999));
      expect(claim, findsNothing);
      await t.pump(const Duration(milliseconds: 1));
      expect(claim, findsOneWidget);
      expect(service.next, 0);
      await t.pumpWidget(const SizedBox());
      await key.evict();
    },
  );
  testWidgets(
    'document unlocks ten seconds after opening and advances only on claim',
    (t) async {
      final service = _StaticPosts('document');
      final launcher = _DocumentLauncher(),
          original = UrlLauncherPlatform.instance;
      UrlLauncherPlatform.instance = launcher;
      addTearDown(() {
        UrlLauncherPlatform.instance = original;
        return service.revisions.close();
      });
      await t.pumpWidget(
        app(
          CirclePostScreen(
            service: service,
            circle: const {'id': 'circle', 'revision': 'v1', 'title': 'Circle'},
          ),
        ),
      );
      await t.pump();
      final button = find.textContaining('circles.claim');
      await t.pump(const Duration(seconds: 15));
      expect(button, findsNothing);
      await t.tap(find.byIcon(Icons.description));
      await t.pump();
      expect(launcher.opened, ['https://example.invalid/post.pdf']);
      expect(service.presented, isTrue);
      await t.pump(const Duration(milliseconds: 9999));
      expect(button, findsNothing);
      await t.pump(const Duration(milliseconds: 1));
      expect(button, findsOneWidget);
      expect(service.next, 0);
      await t.tap(button);
      await t.pump();
      expect(service.next, 1);
      expect(button, findsNothing);
      expect(find.widgetWithText(FilledButton, 'feed.private'), findsNothing);
    },
  );
  testWidgets(
    'chat appears only on accepted last post, including after return and revocation',
    (t) async {
      final service = _Posts(),
          player = _Player(),
          old = VideoPlayerPlatform.instance;
      VideoPlayerPlatform.instance = player;
      addTearDown(() {
        VideoPlayerPlatform.instance = old;
        return service.revisions.close();
      });
      await t.pumpWidget(
        app(
          Builder(
            builder: (ctx) => Scaffold(
              body: TextButton(
                onPressed: () => Navigator.push(
                  ctx,
                  MaterialPageRoute<void>(
                    builder: (_) => CirclePostScreen(
                      service: service,
                      circle: const {
                        'id': 'circle',
                        'revision': 'v1',
                        'title': 'Circle',
                      },
                    ),
                  ),
                ),
                child: const Text('Circle öffnen'),
              ),
            ),
          ),
        ),
      );
      Future<void> enter() async {
        await t.tap(find.text('Circle öffnen'));
        await t.pumpAndSettle();
      }

      final chat = find.widgetWithText(FilledButton, 'feed.private');
      await enter();
      for (var i = 0; i < 2; i++) {
        expect(find.text('${i + 1}/2 · Post $i'), findsOneWidget);
        expect(chat, findsNothing);
        expect(find.textContaining('circles.claim'), findsNothing);
        await t.tap(find.byIcon(Icons.play_arrow));
        await t.pump();
        player.events[player.last]!.add(
          VideoEvent(eventType: VideoEventType.completed),
        );
        await t.pump();
        await t.pump();
        expect(chat, findsNothing);
        await t.tap(find.textContaining('circles.claim'));
        await t.pumpAndSettle();
        expect(service.next, i + 1);
      }
      expect(chat, findsOneWidget);
      expect(
        player.last,
        2,
        reason: 'accepting the final post reuses the same player',
      );
      await t.pageBack();
      await t.pumpAndSettle();
      service.chatDuration = 0;
      await enter();
      expect(chat, findsNothing);
      await t.pageBack();
      await t.pumpAndSettle();
      service.chatDuration = 60000;
      await enter();
      expect(chat, findsOneWidget);
      service.revisions.add('v2');
      await t.pumpAndSettle();
      expect(chat, findsNothing);
      await t.pageBack();
      await t.pumpAndSettle();
    },
  );
}
