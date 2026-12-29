// ignore_for_file: depend_on_referenced_packages
import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:just_audio/just_audio.dart';
import 'package:provider/provider.dart';
import 'package:sunriza26/models/moment.dart';
import 'package:sunriza26/services/localization_service.dart';
import 'package:sunriza26/widgets/moment_viewer.dart';
import 'package:video_player_platform_interface/video_player_platform_interface.dart';

class _Video extends VideoPlayerPlatform {
  int attempts = 0;
  bool playing = false;
  final closed = <int>[];
  @override
  Future<void> init() async {}
  @override
  Future<int?> createWithOptions(VideoCreationOptions options) async =>
      ++attempts;
  @override
  Stream<VideoEvent> videoEventsFor(int id) {
    final events = StreamController<VideoEvent>(onCancel: () async {});
    if (id == 1) {
      events.addError(
        PlatformException(code: 'offline', message: 'network unavailable'),
      );
    } else {
      events.add(
        VideoEvent(
          eventType: VideoEventType.initialized,
          duration: const Duration(seconds: 60),
          size: const Size(320, 180),
        ),
      );
    }
    return events.stream;
  }

  @override
  Future<void> dispose(int id) async {
    closed.add(id);
  }

  @override
  Future<void> setVolume(int id, double v) async {}
  @override
  Future<void> setLooping(int id, bool v) async {}
  @override
  Future<void> pause(int id) async {
    playing = false;
  }

  @override
  Future<void> play(int id) async {
    playing = true;
  }

  @override
  Future<Duration> getPosition(int id) async => Duration.zero;
  @override
  Future<void> setPlaybackSpeed(int id, double v) async {}
  @override
  Widget buildViewWithOptions(VideoViewOptions options) =>
      const SizedBox.expand();
}

class _Audio extends Fake implements AudioPlayer {
  final result = Completer<Duration?>();
  bool closed = false;
  @override
  Stream<PlayerException> get errorStream => const Stream.empty();
  @override
  Stream<Duration> get positionStream => Stream.value(Duration.zero);
  @override
  Duration get duration => const Duration(seconds: 60);
  @override
  Duration get position => Duration.zero;
  @override
  bool get playing => false;
  @override
  Future<void> dispose() async {
    closed = true;
  }

  @override
  dynamic noSuchMethod(Invocation invocation) {
    if (invocation.memberName == #setUrl) return result.future;
    return super.noSuchMethod(invocation);
  }
}

void main() {
  for (final type in ['audio', 'video']) {
    testWidgets(
      'Moment $type shows an error, retries once and closes after success',
      (tester) async {
        final old = VideoPlayerPlatform.instance;
        final video = _Video();
        VideoPlayerPlatform.instance = video;
        addTearDown(() => VideoPlayerPlatform.instance = old);
        final audio = <_Audio>[];
        final loc = LocalizationService();
        await tester.runAsync(() => loc.useLanguageCode('de'));
        addTearDown(loc.dispose);
        await tester.pumpWidget(
          ChangeNotifierProvider.value(
            value: loc,
            child: MaterialApp(
              home: Scaffold(
                body: Builder(
                  builder: (context) => TextButton(
                    onPressed: () => Navigator.of(context).push(
                      MaterialPageRoute<void>(
                        builder: (_) => MomentViewer(
                          moments: [
                            Moment.fromMap({
                              'id': 'p',
                              'type': type,
                              'storedUrl': 'https://example.invalid/file',
                            }),
                          ],
                          initialIndex: 0,
                          createAudioPlayer: () {
                            audio.add(_Audio());
                            return audio.last;
                          },
                        ),
                      ),
                    ),
                    child: const Text('Archiv'),
                  ),
                ),
              ),
            ),
          ),
        );
        await tester.tap(find.text('Archiv'));
        await tester.pump();
        if (type == 'audio') {
          audio.single.result.completeError(StateError('decoder'));
        }
        await tester.pumpAndSettle();
        expect(find.text(loc.t('moments.playbackFailed')), findsOneWidget);
        expect(find.byType(CircularProgressIndicator), findsNothing);
        await tester.tap(find.byIcon(Icons.refresh));
        await tester.pump();
        if (type == 'audio') {
          expect(audio, hasLength(2));
          expect(audio.first.closed, isTrue);
          audio.last.result.complete(const Duration(seconds: 60));
        }
        await tester.pumpAndSettle();
        expect(
          find.byIcon(
            type == 'video' ? Icons.play_arrow : Icons.play_circle_fill,
          ),
          findsOneWidget,
        );
        if (type == 'video') {
          final center = tester.getCenter(find.byIcon(Icons.play_arrow));
          await tester.tapAt(center);
          await tester.pump();
          await tester.pump(const Duration(milliseconds: 300));
          expect(video.playing, isTrue);
          await tester.tapAt(center);
          await tester.pump();
          expect(video.playing, isFalse);
        }
        await tester.tap(find.byIcon(Icons.close));
        await tester.pumpAndSettle();
        expect(find.text('Archiv'), findsOneWidget);
        if (type == 'video') {
          expect(video.attempts, 2);
          expect(video.closed, [1, 2]);
        } else {
          expect(audio.last.closed, isTrue);
        }
      },
    );
  }
}
