import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/widgets/media/playlist_audio.dart';
import 'package:video_player_platform_interface/video_player_platform_interface.dart';

class _AudioPlatform extends VideoPlayerPlatform {
  final positions = <int, Duration>{};
  final active = <int>{};
  final disposed = <int>[];
  final events = <int, StreamController<VideoEvent>>{};
  int sequence = 0;

  @override
  Future<void> init() async {}
  @override
  Future<int?> createWithOptions(VideoCreationOptions options) async =>
      ++sequence;
  @override
  Stream<VideoEvent> videoEventsFor(int id) {
    final stream = events[id] = StreamController<VideoEvent>(
      onCancel: () async {},
    );
    stream.add(
      VideoEvent(
        eventType: VideoEventType.initialized,
        duration: const Duration(seconds: 30),
        size: Size.zero,
      ),
    );
    return stream.stream;
  }

  @override
  Future<void> play(int id) async {
    active.add(id);
  }

  @override
  Future<void> pause(int id) async {
    active.remove(id);
  }

  @override
  Future<void> dispose(int id) async {
    active.remove(id);
    disposed.add(id);
    unawaited(events.remove(id)?.close());
  }

  @override
  Future<void> seekTo(int id, Duration value) async {
    positions[id] = value;
  }

  @override
  Future<Duration> getPosition(int id) async => positions[id] ?? Duration.zero;
  @override
  Future<void> setVolume(int id, double volume) async {}
  @override
  Future<void> setLooping(int id, bool looping) async {}
  @override
  Future<void> setPlaybackSpeed(int id, double speed) async {}
}

void main() {
  testWidgets(
    'playlist progress stays local and switching preserves position with one native player',
    (tester) async {
      final platform = _AudioPlatform();
      final original = VideoPlayerPlatform.instance;
      VideoPlayerPlatform.instance = platform;
      addTearDown(() => VideoPlayerPlatform.instance = original);
      final audio = PlaylistAudio();
      var screenBuilds = 0;
      const a = 'https://example.invalid/a', b = 'https://example.invalid/b';
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: Builder(
              builder: (_) {
                screenBuilds++;
                return Column(
                  children: [
                    for (final url in [a, b]) ...[
                      PlaylistAudioTime(audio, url),
                      PlaylistAudioControls(audio, url),
                    ],
                  ],
                );
              },
            ),
          ),
        ),
      );
      await tester.tap(find.byTooltip('Abspielen').first);
      await tester.pump();
      expect(platform.active, {1});
      platform.positions[1] = const Duration(seconds: 7);
      await tester.pump(const Duration(milliseconds: 550));
      await tester.pump();
      expect(find.text('00:07 / 00:30'), findsOneWidget);
      expect(screenBuilds, 1);
      expect(find.byTooltip('Abspielen'), findsOneWidget);
      await tester.tap(find.byIcon(Icons.play_arrow));
      for (var frame = 0; frame < 10 && !platform.active.contains(2); frame++) {
        await tester.pump(const Duration(milliseconds: 100));
      }
      expect(
        platform.active,
        {2},
        reason: 'created ${platform.sequence}, disposed ${platform.disposed}',
      );
      expect(platform.disposed, [1]);
      await tester.tap(find.byIcon(Icons.play_arrow));
      await tester.pumpAndSettle();
      expect(platform.active, {3});
      expect(platform.positions[3], const Duration(seconds: 7));
      await tester.tap(find.byTooltip('Neu starten').first);
      await tester.pump();
      expect(platform.positions[3], Duration.zero);
      await tester.tap(find.byTooltip('Pause'));
      await tester.pump();
      expect(platform.active, isEmpty);
      audio.dispose();
      await tester.pumpWidget(const SizedBox());
      expect(platform.disposed, [1, 2, 3]);
    },
  );
}
