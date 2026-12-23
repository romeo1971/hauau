import 'dart:async';
import 'media_rights.dart';
import 'package:firebase_storage/firebase_storage.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'owner_start_session.dart';
import 'owner_storage.dart';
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

  // A corrected cut may retry the encoder. Keep the same operation's bar
  // monotonic and reserve 100 for successful completion of the transfer.
  void report(int percent) {
    if (_finished || stopped) return;
    final next = percent.clamp(0, 99);
    if (next > (progress.value ?? -1)) progress.value = next;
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

  static Future<Uint8List> _encode(
    VideoTrimPreparation preparation,
    String videoUrl,
    double start,
    double? cutoff, {
    ValueChanged<double>? onProgress,
  }) async {
    preparation.check();
    final owner = onProgress == null ? null : currentOwnerLogin();
    final status = owner == null
        ? null
        : FirebaseFirestore.instance
              .collection('users')
              .doc(owner.uid)
              .collection('videoTrimProgress')
              .doc();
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
            if (cutoff == null) 'convert_only': true else 'end_time': cutoff,
            if (status != null) 'progress_id': status.id,
          });
    final client = http.Client();
    final http.Response trimResponse;
    StreamSubscription<DocumentSnapshot<Map<String, dynamic>>>? listener;
    var receiving = false;
    try {
      if (status != null) {
        var previous = 0;
        listener = status.snapshots().listen(
          (snapshot) {
            if (receiving ||
                preparation.stopped ||
                owner != currentOwnerLogin()) {
              return;
            }
            final percent = snapshot.data()?['percent'];
            if (percent is! int || percent <= previous || percent >= 100) {
              return;
            }
            previous = percent;
            preparation.advancing();
            // Allow the last sixth for the MP4 response.
            onProgress!(percent / 120);
          },
          onError: (Object _) {
            // Progress is optional, including during an older backend rollout.
            // The authenticated response is still the source of the result.
          },
        );
      }
      final response = await client.send(request);
      receiving = true;
      preparation.check();
      final bytes = BytesBuilder(copy: false);
      final length = response.contentLength;
      await for (final chunk in response.stream) {
        preparation.check();
        if (chunk.isNotEmpty) preparation.advancing();
        bytes.add(chunk);
        if (response.statusCode == 200 && length != null && length > 0) {
          onProgress?.call((5 + (bytes.length / length).clamp(0, 1)) / 6);
        }
      }
      trimResponse = http.Response.bytes(
        bytes.takeBytes(),
        response.statusCode,
      );
    } finally {
      receiving = true;
      unawaited(listener?.cancel());
      client.close();
    }

    if (trimResponse.statusCode == 413) throw const FormatException('≤ 50 MB');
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

  // A tab can be closed after uploading the source but before the finally
  // block runs. Keep only the random ID and timestamp, scoped to this owner.
  static String _sourceKey(OwnerLogin owner) =>
      'hauau.trim.${jsonEncode([owner.project, owner.uid])}.';

  static Reference _sourceRef(OwnerLogin owner, String id) => FirebaseStorage
      .instance
      .ref('users/${owner.uid}/uploads/videos/trim_$id');

  static Future<void> _releaseSource(
    OwnerLogin owner,
    String id, {
    bool recover = false,
  }) async {
    if (owner != currentOwnerLogin()) return;
    try {
      final ref = _sourceRef(owner, id);
      try {
        if (recover) {
          final metadata = await ref.getMetadata();
          if (metadata.customMetadata?['profileTrimSource'] != id ||
              currentOwnerLogin() != owner) {
            return;
          }
        }
        await ref.delete();
      } on FirebaseException catch (error) {
        if (error.code != 'object-not-found') rethrow;
      }
      await SharedPreferencesAsync().remove('${_sourceKey(owner)}$id');
    } catch (error) {
      // Retry on a later visit. A completed MP4 remains usable.
      debugPrint('Profile trim cleanup pending (${error.runtimeType})');
    }
  }

  static Future<void> resumeSourceCleanup(OwnerLogin owner) async {
    if (!kIsWeb) return;
    final prefix = _sourceKey(owner);
    final prefs = SharedPreferencesAsync();
    final stale = DateTime.now()
        .subtract(const Duration(hours: 1))
        .millisecondsSinceEpoch;
    try {
      for (final key in await prefs.getKeys()) {
        if (!key.startsWith(prefix)) continue;
        final id = key.substring(prefix.length);
        if (!RegExp(r'^[A-Za-z0-9]{20}$').hasMatch(id)) continue;
        final started = await prefs.getInt(key);
        if (started != null && started < stale) {
          await _releaseSource(owner, id, recover: true);
        }
      }
    } catch (error) {
      debugPrint('Profile trim cleanup unavailable (${error.runtimeType})');
    }
  }

  /// The same authenticated trimVideo endpoint also accepts private owner
  /// uploads. Never create an avatar document or share a URL for the source.
  /// Pass no end time only when the player needs a full MP4 to open the editor.
  static Future<({Uint8List bytes, int durationMs})> trimPickedVideo({
    required Uint8List source,
    required String name,
    required MediaRights rights,
    required int startMs,
    required int? endMs,
    required Future<void> abort,
    required ValueChanged<int?> progress,
  }) async {
    final owner = currentOwnerLogin();
    if (owner == null ||
        rights.uid != owner.uid ||
        startMs < 0 ||
        (endMs == null
            ? startMs != 0
            : !ProfileVideoExport.acceptsDuration(endMs - startMs)) ||
        source.isEmpty ||
        source.length >= ProfileMedia.storageLimitBytes) {
      throw StateError('Invalid trim source');
    }
    final id = FirebaseFirestore.instance.collection('avatars').doc().id;
    final ref = _sourceRef(owner, id);
    final work = VideoTrimPreparation();
    work.progress.addListener(() => progress(work.progress.value));
    work.report(0);
    unawaited(abort.then((_) => work.cancel()));
    UploadTask? active;
    unawaited(
      work.abort.then((_) async {
        try {
          await active?.cancel();
        } on FirebaseException {
          /* transfer ended */
        }
      }),
    );
    void check() {
      work.check();
      if (currentOwnerLogin() != owner) throw StateError('Account changed');
    }

    var started = false;
    late final ({Uint8List bytes, int durationMs}) result;
    try {
      final permit = await ref.reserveStorage(
        source.length,
        SettableMetadata(
          contentType: FirebaseStorageService.videoContentType(name),
          customMetadata: {'profileTrimSource': id},
        ),
      );
      check();
      await SharedPreferencesAsync().setInt(
        '${_sourceKey(owner)}$id',
        DateTime.now().millisecondsSinceEpoch,
      );
      check();
      active = ref.putData(source, permit);
      started = true;
      await FirebaseStorageService.finishUpload(active, (fraction) {
        work.report((fraction * 40).floor());
      });
      active = null;
      check();
      // One bar for source upload (40%), encoding (50%) and receipt (10%).
      work.report(40);
      result = await work.run(() async {
        Future<Uint8List> encode(int? cutoff) {
          check();
          return _encode(
            work,
            'gs://${ref.bucket}/${ref.fullPath}',
            startMs / 1000,
            cutoff == null ? null : cutoff / 1000,
            onProgress: (fraction) => work.report(40 + (fraction * 59).floor()),
          );
        }

        if (endMs == null) {
          final bytes = await encode(null);
          final ms = ProfileVideoExport.sourceDurationMs(bytes);
          if (ms == null ||
              ms <= 0 ||
              bytes.length >= ProfileMedia.storageLimitBytes) {
            throw const FormatException('MP4');
          }
          return (bytes: bytes, durationMs: ms);
        }
        return ProfileVideoExport.cut(
          startMs: startMs,
          endMs: endMs,
          encode: encode,
        );
      });
      check();
      if (!ProfileVideoExport.isMp4(result.bytes)) {
        throw const FormatException('MP4');
      }
    } finally {
      work.progress.dispose();
      if (started) await _releaseSource(owner, id);
    }
    check();
    progress(100);
    return result;
  }

  /// Zeigt Trim-Dialog und trimmt Video
  /// Gibt die neue Video-URL zurück oder null bei Abbruch/Fehler
  static Future<String?> showTrimDialogAndTrim({
    required BuildContext context,
    required String videoUrl,
    required String avatarId,
    bool heroVideo = false,
    RangeValues? selectedSeconds,
    ValueChanged<Uint8List>? onEncoded,
    ValueChanged<VideoTrimPreparation>? onStarted,
    WidgetBuilder? progressBuilder,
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
      onEncoded: onEncoded,
      onStarted: onStarted,
      progressBuilder: progressBuilder,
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
    VideoTrimPreparation preparation, {
    bool heroVideo = false,
  }) => AlertDialog(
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
                    value == null || (heroVideo && value < 60)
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
    ValueChanged<Uint8List>? onEncoded,
    ValueChanged<VideoTrimPreparation>? onStarted,
    WidgetBuilder? progressBuilder,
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
    MediaRevision? revisionJob;
    var durationMs = ((end - start) * 1000).round();
    final loc = context.read<LocalizationService>();
    try {
      if (heroVideo && !ProfileVideoExport.acceptsDuration(durationMs)) {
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
        Future<Uint8List> encode(double cutoff) => _encode(
          preparation,
          videoUrl,
          start,
          cutoff,
          onProgress: heroVideo
              // Only show the upload phase after the MP4 has passed validation.
              ? (fraction) => preparation.report((fraction * 59).floor())
              : null,
        );

        Future<String> prepare() async {
          final Uint8List trimmedBytes;
          if (heroVideo) {
            preparation.report(0);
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
          onEncoded?.call(trimmedBytes);
          preparation.advancing();
          final uploadStart = heroVideo ? 60 : 0;
          preparation.report(uploadStart);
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
          final newVideoUrl = await FirebaseStorageService.uploadVideoBytes(
            trimmedBytes,
            fileName: 'trimmed_$timestamp.mp4',
            customPath: storagePath,
            revisionId: revision,
            abort: preparation.abort,
            onProgress: (p) {
              if (preparation.stopped) return;
              final next = uploadStart + (p * (100 - uploadStart)).round();
              if (next > (progress.value ?? 0)) preparation.advancing();
              preparation.report(next);
            },
          );

          if (newVideoUrl == null) {
            throw Exception('Upload fehlgeschlagen');
          }

          return newVideoUrl;
        }

        return preparation.run(prepare);
      }

      Future<String?> publish(String url) async {
        progress.value = 100;
        if ((!heroVideo || onStarted == null) && !context.mounted) return null;
        await persistResult(url, durationMs, revisionJob!);
        revisionJob = null;
        return url;
      }

      if (!context.mounted) return null;
      onStarted?.call(preparation);
      preparation.check();
      if (progressBuilder != null) {
        // Keep the profile editor covered until the replacement is confirmed.
        return await withMediaDialog<String?>(
          context,
          progressBuilder,
          () async => publish(await run()),
        );
      }
      if (onStarted != null) return await publish(await run());
      if (!context.mounted) return null;
      final url = await withMediaDialog<String>(
        context,
        (_) => progressDialog(loc, progress, preparation, heroVideo: heroVideo),
        run,
      );
      return await publish(url);
    } on _TrimCancelled {
      return null;
    } on TimeoutException {
      if (messenger == null || !messenger.mounted) return null;
      messenger.showSnackBar(SnackBar(content: Text(loc.t('training.failed'))));
      return null;
    } catch (e) {
      debugPrint('❌ Trim Fehler: $e');
      if (messenger == null || !messenger.mounted) return null;
      messenger.showSnackBar(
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
