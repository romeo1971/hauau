import 'dart:async';
import 'media_rights.dart';
import 'media_revision.dart';
import 'dart:convert';
import 'dart:typed_data';
import 'package:flutter/foundation.dart' show kIsWeb;
import '../web/web_helpers.dart' as web;
import 'profile_video_export.dart';
import 'dart:math' as math;
import '../widgets/media/media_progress_dialog.dart';
import '../models/profile_media.dart';
import 'package:flutter/material.dart';
import '../models/media_models.dart';
import 'package:http/http.dart' as http;
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:video_player/video_player.dart';
import '../theme/app_theme.dart';
import 'package:provider/provider.dart';
import 'localization_service.dart';
import 'firebase_storage_service.dart';
import 'firebase_http_headers.dart';
import 'env_service.dart';

/// Encoder retries share a deadline. An active transfer gets more time as
/// bytes arrive. Only a completed transfer may enter the publish transaction.
class VideoTrimPreparation {
  final progress = ValueNotifier<int?>(null);
  final _stop = Completer<void>();
  Future<void> get abort => _stop.future;
  bool get stopped => _stop.isCompleted;
  bool _expired = false;
  bool _finished = false;
  Timer? _timer;

  void cancel() {
    if (!_finished && !stopped) _stop.complete();
  }

  void check() {
    if (_expired) throw TimeoutException('Video');
    if (stopped) throw const _TrimCancelled();
  }

  void advancing() {
    if (_finished || stopped) return;
    _timer?.cancel();
    _timer = Timer(const Duration(seconds: 60), () {
      _expired = true;
      cancel();
    });
  }

  Future<T> run<T>(Future<T> Function() prepare) async {
    check();
    advancing();
    try {
      final result = await Future.any([
        prepare(),
        abort.then<T>((_) => throw const _TrimCancelled()),
      ]);
      check();
      return result;
    } catch (_) {
      check();
      rethrow;
    } finally {
      _finished = true;
      _timer?.cancel();
    }
  }
}

class _TrimCancelled implements Exception {
  const _TrimCancelled();
}

/// Service für Video-Trimming mit Firebase Function
class VideoTrimService {
  static String _firebaseFunctionUrl() {
    return '${EnvService.cloudFunctionsBaseUrl()}/trimVideo';
  }

  /// Zeigt Trim-Dialog und trimmt Video
  /// Gibt die neue Video-URL zurück oder null bei Abbruch/Fehler
  static Future<String?> showTrimDialogAndTrim({
    required BuildContext context,
    required String videoUrl,
    required String avatarId,
    bool heroVideo = false,
    RangeValues? selectedSeconds,
    Uint8List? preparedClip,
    ValueChanged<VideoTrimPreparation>? onStarted,
    Future<bool> Function()? beforeTrim,
    required String documentId,
    required Future<void> Function(
      String url,
      int durationMs,
      MediaRevision revision,
    )
    persistResult,
  }) async {
    // Verwende lokalen Messenger statt BuildContext nach async Gaps
    final messenger = ScaffoldMessenger.maybeOf(context);

    if (!heroVideo && ProfileMedia.isTrimmedVideo(videoUrl)) {
      messenger?.showSnackBar(
        const SnackBar(
          content: Text(
            'Dieses Video wurde bereits getrimmt. Bitte das Original erneut hochladen, um es weiter anzupassen.',
          ),
        ),
      );
      return null;
    }
    final result =
        selectedSeconds ?? await _chooseRange(context, videoUrl, heroVideo);
    if (result == null || !context.mounted) return null;
    if (beforeTrim != null && !await beforeTrim()) return null;
    if (!context.mounted) return null;
    return trimVideo(
      context: context,
      videoUrl: videoUrl,
      avatarId: avatarId,
      start: result.start,
      end: result.end,
      persistResult: persistResult,
      documentId: documentId,
      heroVideo: heroVideo,
      preparedClip: preparedClip,
      onStarted: onStarted,
    );
  }

  static Future<RangeValues?> _chooseRange(
    BuildContext context,
    String videoUrl,
    bool heroVideo,
  ) async {
    final messenger = ScaffoldMessenger.maybeOf(context);
    double videoDuration = 0;
    try {
      final controller = VideoPlayerController.networkUrl(Uri.parse(videoUrl));
      try {
        await controller.initialize().timeout(const Duration(seconds: 15));
        videoDuration = controller.value.duration.inMilliseconds / 1000;
        if (videoDuration <= 0) throw const FormatException('Video');
      } finally {
        await controller.dispose();
      }
    } catch (e) {
      messenger?.showSnackBar(
        SnackBar(
          content: Text('❌ Fehler beim Laden des Videos: $e'),
          backgroundColor: Colors.red,
        ),
      );
      return null;
    }

    // 2. Zeige Trim-Dialog (reine Bereichsauswahl, ohne Progress)
    if (!context.mounted) return null;

    final result = await showDialog<Map<String, double>>(
      context: context,
      builder: (ctx) => _TrimDialog(
        videoDuration: videoDuration,
        maxDuration: heroVideo
            ? ProfileVideoExport.maxDuration.inSeconds.toDouble()
            : videoDuration,
        heroVideo: heroVideo,
      ),
    );

    return result == null
        ? null
        : RangeValues(result['start']!, result['end']!);
  }

  static Widget progressDialog(
    LocalizationService loc,
    ValueNotifier<int?> progress,
    VideoTrimPreparation preparation,
  ) => AlertDialog(
    content: Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        ValueListenableBuilder<int?>(
          valueListenable: progress,
          builder: (context, value, _) {
            return Column(
              children: [
                Text(
                  loc.t(
                    value == null
                        ? 'avatars.details.cropImage'
                        : value == 100
                        ? 'avatars.details.savingData'
                        : 'avatars.details.uploadVideosTitle',
                  ),
                ),
                const SizedBox(height: 12),
                LinearProgressIndicator(
                  value: value == null || value == 100 ? null : value / 100,
                  backgroundColor: Colors.grey.shade800,
                  color: AppColors.lightBlue,
                ),
                const SizedBox(height: 8),
                if (value != 100)
                  TextButton(
                    onPressed: preparation.cancel,
                    child: Text(loc.t('buttons.cancel')),
                  ),
                if (value != null && value < 100)
                  Text(
                    '$value %',
                    style: const TextStyle(fontSize: 11, color: Colors.grey),
                  ),
              ],
            );
          },
        ),
      ],
    ),
  );

  /// Trimmt ein Video und lädt es zu Firebase hoch
  static Future<String?> trimVideo({
    required BuildContext context,
    required String videoUrl,
    required String avatarId,
    required double start,
    required double end,
    required String documentId,
    bool heroVideo = false,
    Uint8List? preparedClip,
    ValueChanged<VideoTrimPreparation>? onStarted,
    required Future<void> Function(
      String url,
      int durationMs,
      MediaRevision revision,
    )
    persistResult,
  }) async {
    // BuildContext nicht über async Gaps verwenden → vorab Handles sichern

    final messenger = ScaffoldMessenger.maybeOf(context);

    final preparation = VideoTrimPreparation();
    final progress = preparation.progress;
    if (preparedClip != null) progress.value = 0;
    MediaRevision? revisionJob;
    var durationMs = ((end - start) * 1000).round();
    final loc = context.read<LocalizationService>();
    try {
      if (heroVideo && !ProfileVideoExport.acceptsDuration(durationMs)) {
        throw const FormatException('Hero video');
      }
      if (heroVideo &&
          preparedClip != null &&
          ProfileVideoExport.sourceDurationMs(preparedClip) != durationMs) {
        throw const FormatException('Hero video');
      }
      final target = FirebaseFirestore.instance
          .collection('avatars')
          .doc(avatarId)
          .collection('videos')
          .doc(documentId);
      final rights = await MediaRights.askForStored(
        context,
        target,
        AvatarMediaType.video,
        loc.t('gallery.price.videoTitle'),
      );
      if (rights == null || !context.mounted) return null;
      Future<String> run() async {
        Future<Uint8List> encode(double cutoff) async {
          preparation.check();
          final headers = await firebaseJsonHeaders();
          preparation.check();
          final request =
              http.AbortableRequest(
                  'POST',
                  Uri.parse(_firebaseFunctionUrl()),
                  abortTrigger: preparation.abort,
                )
                ..headers.addAll(headers)
                ..body = jsonEncode({
                  'video_url': videoUrl,
                  'start_time': start,
                  'end_time': cutoff,
                });
          final client = http.Client();
          final http.Response trimResponse;
          try {
            final response = await client.send(request);
            preparation.check();
            final bytes = BytesBuilder(copy: false);
            await for (final chunk in response.stream) {
              preparation.check();
              if (chunk.isNotEmpty) preparation.advancing();
              bytes.add(chunk);
            }
            trimResponse = http.Response.bytes(
              bytes.takeBytes(),
              response.statusCode,
            );
          } finally {
            client.close();
          }

          if (trimResponse.statusCode != 200) {
            String errorMessage = 'Backend-Fehler';
            try {
              final errorData = jsonDecode(trimResponse.body);
              errorMessage = errorData['detail'] ?? 'Backend-Fehler';
            } catch (e) {
              errorMessage = 'Backend-Fehler: ${trimResponse.statusCode}';
            }
            throw Exception(errorMessage);
          }
          return trimResponse.bodyBytes;
        }

        Future<String> prepare() async {
          final Uint8List trimmedBytes;
          if (preparedClip != null) {
            trimmedBytes = preparedClip;
          } else if (heroVideo) {
            final result = await ProfileVideoExport.cut(
              startMs: (start * 1000).round(),
              endMs: (end * 1000).round(),
              encode: (cutoff) => encode(cutoff / 1000),
            );
            trimmedBytes = result.bytes;
            durationMs = result.durationMs;
          } else if (kIsWeb) {
            // The gallery keeps its full range. The browser can often cut
            // the same source it just opened without a server round trip.
            Uint8List? local;
            try {
              var previous = 0;
              final bytes = await web.cutProfileVideo(
                videoUrl,
                (start * 1000).round(),
                (end * 1000).round(),
                (fraction) {
                  if (preparation.stopped) return;
                  final percent = (fraction * 100).floor();
                  if (percent > previous) {
                    previous = percent;
                    preparation.advancing();
                  }
                },
                abort: preparation.abort,
              );
              final actualMs = ProfileVideoExport.sourceDurationMs(bytes);
              if (actualMs != null &&
                  bytes.length < ProfileMedia.storageLimitBytes &&
                  ProfileVideoExport.isMp4(bytes) &&
                  actualMs <= durationMs &&
                  durationMs - actualMs <= (durationMs ~/ 10).clamp(0, 100)) {
                local = bytes;
                durationMs = actualMs;
              }
            } catch (_) {
              // Unsupported browser codecs still have the FFmpeg path.
              preparation.check();
            }
            preparation.check();
            trimmedBytes = local ?? await encode(end);
          } else {
            trimmedBytes = await encode(end);
          }
          preparation.check();
          preparation.advancing();
          progress.value = 0;
          debugPrint(
            '💾 Getrimmtes Video-Bytes erhalten: ${trimmedBytes.lengthInBytes} bytes',
          );

          final timestamp = DateTime.now().millisecondsSinceEpoch;
          final revision = FirebaseFirestore.instance
              .collection('avatars')
              .doc()
              .id;
          final storagePath =
              'avatars/$avatarId/videos/revisions/$revision/${timestamp}_trimmed.mp4';

          final job = await MediaRevision.start(
            avatarId: avatarId,
            id: revision,
            collection: 'videos',
            documentId: documentId,
            paths: [storagePath],
            rights: rights,
          );
          if (preparation.stopped) {
            unawaited(job.cancel());
            preparation.check();
          }
          revisionJob = job;
          preparation.advancing();
          progress.value = 0;
          final newVideoUrl = await FirebaseStorageService.uploadVideoBytes(
            trimmedBytes,
            fileName: 'trimmed_$timestamp.mp4',
            customPath: storagePath,
            revisionId: revision,
            abort: preparation.abort,
            onProgress: (p) {
              if (preparation.stopped) return;
              final next = (p * 100).clamp(0, 99).round();
              if (next > (progress.value ?? 0)) preparation.advancing();
              progress.value = next;
            },
          );

          if (newVideoUrl == null) {
            throw Exception('Upload fehlgeschlagen');
          }

          return newVideoUrl;
        }

        return preparation.run(prepare);
      }

      final String url;
      if (onStarted == null) {
        if (!context.mounted) return null;
        url = await withMediaDialog<String>(
          context,
          (_) => progressDialog(loc, progress, preparation),
          run,
        );
      } else {
        if (!context.mounted) return null;
        onStarted(preparation);
        url = await run();
      }
      progress.value = 100;
      // The write may already have reached Firestore. Keep the item locked,
      // but never block the whole page while waiting for acknowledgement.
      if (!context.mounted) return null;
      await persistResult(url, durationMs, revisionJob!);
      revisionJob = null;
      return url;
    } on _TrimCancelled {
      return null;
    } on TimeoutException {
      messenger?.showSnackBar(
        SnackBar(content: Text(loc.t('training.failed'))),
      );
      return null;
    } catch (e) {
      debugPrint('❌ Trim Fehler: $e');

      messenger?.showSnackBar(
        SnackBar(
          content: Text('❌ Fehler beim Trimmen: $e'),
          backgroundColor: Colors.red,
          duration: const Duration(seconds: 5),
        ),
      );

      return null;
    } finally {
      unawaited(revisionJob?.cancel());
      progress.dispose();
    }
  }
}

/// Dialog für Video-Trimming
class _TrimDialog extends StatefulWidget {
  final double videoDuration;
  final double maxDuration;
  final bool heroVideo;

  const _TrimDialog({
    required this.videoDuration,
    required this.maxDuration,
    required this.heroVideo,
  });

  @override
  State<_TrimDialog> createState() => _TrimDialogState();
}

class _TrimDialogState extends State<_TrimDialog> {
  late double _start;
  late double _end;

  @override
  void initState() {
    super.initState();
    _start = 0;
    _end = math.min(widget.maxDuration, widget.videoDuration);
  }

  @override
  Widget build(BuildContext context) {
    final duration = _end - _start;
    final step = math.min(0.1, widget.videoDuration);
    final divisions = math.max(1, (widget.videoDuration * 10).round());

    return AlertDialog(
      title: const Text('⏱️ Video trimmen'),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            'Video-Länge: ${widget.videoDuration.toStringAsFixed(1)}s',
            style: const TextStyle(fontSize: 14, color: Colors.grey),
          ),
          const SizedBox(height: 6),
          if (!widget.heroVideo)
            const Text(
              'Hinweis: Jedes Original-Video kann nur einmal getrimmt werden. '
              'Für weitere Anpassungen bitte erneut das Original hochladen.',
              style: TextStyle(fontSize: 11, color: Colors.grey),
              textAlign: TextAlign.center,
            ),
          const SizedBox(height: 16),
          Text('Start: ${_start.toStringAsFixed(1)}s'),
          Slider(
            value: _start,
            min: 0,
            max: widget.videoDuration - step,
            divisions: divisions,
            onChanged: (value) {
              setState(() {
                _start = value;
                _end = _end.clamp(
                  math.min(_start + step, widget.videoDuration),
                  math.min(_start + widget.maxDuration, widget.videoDuration),
                );
              });
            },
          ),
          const SizedBox(height: 8),
          Text('Ende: ${_end.toStringAsFixed(1)}s'),
          Slider(
            value: _end,
            min: step,
            max: widget.videoDuration,
            divisions: divisions,
            onChanged: (value) {
              setState(() {
                _end = value;
                _start = _start.clamp(
                  math.max(0.0, _end - widget.maxDuration),
                  math.max(0.0, _end - step),
                );
              });
            },
          ),
          const SizedBox(height: 16),
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: Colors.green.withValues(alpha: 0.2),
              borderRadius: BorderRadius.circular(8),
            ),
            child: Text(
              'Dauer: ${duration.toStringAsFixed(1)}s',
              style: TextStyle(
                color: Colors.green,
                fontWeight: FontWeight.bold,
              ),
            ),
          ),
        ],
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: const Text('Abbrechen'),
        ),
        ElevatedButton(
          onPressed: () =>
              Navigator.of(context).pop({'start': _start, 'end': _end}),
          child: const Text('Trimmen'),
        ),
      ],
    );
  }
}
