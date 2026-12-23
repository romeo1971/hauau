import 'dart:async';
import 'dart:io';
import 'dart:math' as math;
import 'dart:typed_data' show BytesBuilder;

import 'package:file_picker/file_picker.dart';
import 'package:firebase_storage/firebase_storage.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart' show DragStartBehavior;
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:intl/intl.dart' show NumberFormat;
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';
import 'package:provider/provider.dart';
// The fixed viewer owns its hit areas. Reuse its frame provider, painter,
// playback clock and bounds for the larger handles in the profile dialog.
// ignore: implementation_imports
import 'package:video_trimmer/src/trim_viewer/fixed_viewer/fixed_thumbnail_viewer.dart';
// ignore: implementation_imports
import 'package:video_trimmer/src/trim_viewer/trim_editor_painter.dart';
// ignore: implementation_imports
import 'package:video_trimmer/src/trim_viewer/trim_playback.dart';
// ignore: implementation_imports
import 'package:video_trimmer/src/utils/editor_drag_type.dart';
// ignore: implementation_imports
import 'package:video_trimmer/src/utils/trim_drag.dart';
import 'package:video_trimmer/video_trimmer.dart';

import '../../models/profile_media.dart';
import '../../services/firebase_storage_service.dart';
import '../../services/localization_service.dart';
import '../../services/profile_video_export.dart';
import '../../services/media_rights.dart';
import '../../services/video_trim_service.dart';
import '../../theme/app_theme.dart';
import '../../web/web_helpers.dart' as web;

typedef ProfileVideoClip = ({
  int startMs,
  int endMs,
  bool wholeVideo,
  Uint8List? bytes,
  String? name,
});

/// Select a profile clip. The browser only previews the original and the cut.
class ProfileVideoClipDialog extends StatefulWidget {
  const ProfileVideoClipDialog.picked(
    this.file, {
    super.key,
    this.setup = true,
    required this.authorizeTrim,
  }) : url = null,
       localPath = null,
       preview = null,
       initialStartMs = null,
       initialEndMs = null,
       onRangeChanged = null,
       onRangeCommitted = null;
  const ProfileVideoClipDialog.stored(
    this.url, {
    super.key,
    this.localPath,
    this.setup = true,
    this.preview,
    this.initialStartMs,
    this.initialEndMs,
    this.onRangeChanged,
    this.onRangeCommitted,
  }) : file = null,
       authorizeTrim = null;
  final Future<MediaRights?> Function(BuildContext)? authorizeTrim;
  final int? initialStartMs;
  final int? initialEndMs;
  final void Function(int start, int end)? onRangeChanged;
  final VoidCallback? onRangeCommitted;
  final PlatformFile? file;
  final bool setup;
  final web.ProfileClipPreview? preview;
  final String? url;
  final Future<String>? localPath;
  static const limit = ProfileVideoExport.maxDuration;

  @override
  State<ProfileVideoClipDialog> createState() => _ProfileVideoClipDialogState();
}

class _ProfileVideoClipDialogState extends State<ProfileVideoClipDialog> {
  var _trimmer = Trimmer();
  late final Future<void> _ready = _load();
  String? _sourceBlob;
  Uint8List? _pickedBytes;
  late final _browserPreview = widget.preview ?? web.ProfileClipPreview();
  final _abort = Completer<void>();
  Future<String>? _download;
  int? _preparationPercent;
  int? _exportPercent;
  Directory? _temp;
  int _duration = 0;
  double _start = 0, _end = 0;
  bool _startAtSelection = true;
  bool _switchingPlayback = false;
  bool _saving = false;
  String? _error;

  Future<void> _load() async {
    final picked = widget.file;
    String path;
    if (picked != null && kIsWeb) {
      final buffer = BytesBuilder(copy: false);
      if (picked.bytes == null) {
        await for (final chunk in picked.readStream!) {
          if (!mounted || _abort.isCompleted) return;
          buffer.add(chunk);
        }
      }
      if (!mounted) return;
      _pickedBytes = picked.bytes ?? buffer.takeBytes();
      path = XFile.fromData(
        _pickedBytes!,
        mimeType: FirebaseStorageService.videoContentType(picked.name),
      ).path;
      _sourceBlob = path;
    } else if (picked != null) {
      path = picked.path!;
    } else if (widget.localPath != null) {
      path = await widget.localPath!;
      if (!mounted || _abort.isCompleted) return;
    } else if (kIsWeb) {
      path = widget.url!;
    } else {
      final ref = FirebaseStorage.instance.refFromURL(widget.url!);
      final dir = await (await getTemporaryDirectory()).createTemp(
        'profile-video-',
      );
      try {
        final file = File(p.join(dir.path, 'source${p.extension(ref.name)}'));
        await ref.writeToFile(file);
        if (!mounted) return;
        path = file.path;
        _temp = dir;
      } finally {
        if (_temp != dir) await dir.delete(recursive: true);
      }
    }
    if (kIsWeb) {
      final download = _download = _browserPreview.prepare(path, (percent) {
        if (mounted && _preparationPercent != percent) {
          setState(() => _preparationPercent = percent);
        }
      });
      try {
        path = await download;
      } catch (_) {
        // A stored video may be playable by the browser even when a full
        // blob request fails. Keep the same source and permission scope.
        if (widget.url == null || widget.localPath != null) rethrow;
        path = widget.url!;
      }
      if (!mounted || _abort.isCompleted) return;
    }
    Future<void> open() async {
      await _trimmer
          .loadVideo(videoPath: path)
          .timeout(const Duration(seconds: 15));
      final value = _trimmer.videoPlayerController?.value;
      if (value == null ||
          !value.isInitialized ||
          value.duration <= Duration.zero ||
          (kIsWeb && value.size.isEmpty)) {
        throw const FormatException('Video');
      }
    }

    try {
      await open();
    } catch (_) {
      if (!kIsWeb ||
          picked == null ||
          _pickedBytes == null ||
          !mounted ||
          _abort.isCompleted) {
        rethrow;
      }
      // The chooser also accepts containers/codecs with no browser decoder.
      // Ask before sending any bytes, then edit the complete playable MP4.
      final rights = await widget.authorizeTrim!(context);
      if (!mounted || _abort.isCompleted) return;
      if (rights == null) {
        Navigator.pop(context);
        return;
      }
      final converted = await VideoTrimService.trimPickedVideo(
        source: _pickedBytes!,
        name: picked.name,
        rights: rights,
        startMs: 0,
        endMs: null,
        abort: _abort.future,
        progress: (percent) {
          if (mounted &&
              !_abort.isCompleted &&
              percent != _preparationPercent) {
            setState(() => _preparationPercent = percent);
          }
        },
      );
      if (!mounted || _abort.isCompleted) return;
      _trimmer.dispose();
      _trimmer = Trimmer();
      web.releaseVideoBlob(_sourceBlob!);
      _pickedBytes = converted.bytes;
      path = XFile.fromData(converted.bytes, mimeType: 'video/mp4').path;
      _sourceBlob = path;
      _converted = true;
      await open();
    }
    if (!mounted || _abort.isCompleted) return;
    final playerDuration = _trimmer.videoPlayerController!.value.duration;
    _duration = (playerDuration.inMicroseconds / 1000).ceil();
    if (_pickedBytes case final bytes?) {
      _duration = math.max(
        _duration,
        ProfileVideoExport.sourceDurationMs(bytes) ?? 0,
      );
    }
    if (_duration <= 0) throw const FormatException('Video');
    _end = math
        .min(_duration, ProfileVideoClipDialog.limit.inMilliseconds)
        .toDouble();
    if (picked != null &&
        !widget.setup &&
        ProfileVideoExport.acceptsDuration(_duration)) {
      // Short clips need no edit. Keep the existing native file upload streaming.
      Navigator.pop(context, (
        startMs: 0,
        endMs: _duration,
        wholeVideo: true,
        bytes: _pickedBytes,
        name: _sourceName,
      ));
      return;
    }
    if (widget.initialStartMs case final int start) {
      _start = start.clamp(0, _duration - 1).toDouble();
      _end =
          (widget.initialEndMs ??
                  start + ProfileVideoClipDialog.limit.inMilliseconds)
              .clamp(
                _start + 1,
                math.min(
                  _duration,
                  _start + ProfileVideoClipDialog.limit.inMilliseconds,
                ),
              )
              .toDouble();
      await _trimmer.videoPlayerController!.seekTo(
        Duration(milliseconds: _start.round()),
      );
    }
  }

  bool _converted = false;
  String? get _sourceName => _converted
      ? p.setExtension(widget.file!.name, '.mp4')
      : widget.file?.name;

  Future<void> _accept() async {
    if (_saving) return;
    final start = _start.round().clamp(0, _duration);
    final end = math.min(
      _end.round().clamp(start, _duration),
      start + ProfileVideoClipDialog.limit.inMilliseconds,
    );
    if (start == end) return;
    setState(() {
      _saving = true;
      _exportPercent = null;
      _error = null;
    });
    try {
      await _trimmer.videoPlayerController!.pause();
      if (!mounted || _abort.isCompleted) return;
      final whole = start == 0 && end == _duration;
      final picked = widget.file;
      Uint8List? bytes;
      var durationMs = end - start;
      String? name = _sourceName;
      if (whole && picked != null) {
        bytes =
            _pickedBytes ??
            await XFile(_trimmer.currentVideoPath!).readAsBytes();
        if (!ProfileMedia.acceptsGuideVideo(bytes.length)) {
          throw const FormatException('≤ 50 MB');
        }
      } else if (!whole && picked != null) {
        if (kIsWeb) {
          final rights = await widget.authorizeTrim!(context);
          if (!mounted || _abort.isCompleted) return;
          if (rights == null) {
            setState(() => _saving = false);
            return;
          }
          final result = await VideoTrimService.trimPickedVideo(
            source: _pickedBytes!,
            name: _sourceName!,
            rights: rights,
            startMs: start,
            endMs: end,
            abort: _abort.future,
            progress: (percent) {
              if (mounted && !_abort.isCompleted && percent != _exportPercent) {
                setState(() => _exportPercent = percent);
              }
            },
          );
          bytes = result.bytes;
          durationMs = result.durationMs;
          name = p.setExtension(picked.name, '.mp4');
        } else {
          final result = await ProfileVideoExport.cut(
            startMs: start,
            endMs: end,
            encode: (cutoff) async {
              String? exported;
              await _trimmer.saveTrimmedVideo(
                startValue: start.toDouble(),
                endValue: cutoff.toDouble(),
                storageDir: StorageDir.temporaryDirectory,
                onSave: (path) => exported = path,
              );
              final path = exported;
              if (path == null || p.equals(path, _trimmer.currentVideoPath!)) {
                throw const FormatException('Video');
              }
              try {
                final output = XFile(path);
                if (!ProfileMedia.acceptsGuideVideo(await output.length())) {
                  throw const FormatException('≤ 50 MB');
                }
                name = p.setExtension(picked.name, p.extension(path));
                return await output.readAsBytes();
              } finally {
                await File(path).delete();
              }
            },
          );
          bytes = result.bytes;
          durationMs = result.durationMs;
        }
      }
      if (mounted && !_abort.isCompleted) {
        Navigator.pop(context, (
          startMs: start,
          endMs: start + durationMs,
          wholeVideo: whole,
          bytes: bytes,
          name: name,
        ));
      }
    } catch (error) {
      if (mounted) {
        setState(() {
          _saving = false;
          _exportPercent = null;
          _error =
              error is FirebaseException && error.code == 'resource-exhausted'
              ? context.read<LocalizationService>().t('storage.full')
              : error is FormatException && error.message == '≤ 50 MB'
              ? error.message
              : context.read<LocalizationService>().t(
                  'avatars.details.saveFailed',
                );
        });
      }
    }
  }

  Future<void> _togglePlayback() async {
    if (_switchingPlayback || _saving) return;
    _switchingPlayback = true;
    try {
      final player = _trimmer.videoPlayerController!;
      if (!player.value.isPlaying && _startAtSelection) {
        _startAtSelection = false;
        await player.seekTo(Duration(milliseconds: _start.round()));
        if (!mounted) return;
      }
      await _trimmer.videoPlaybackControl(startValue: _start, endValue: _end);
    } finally {
      _switchingPlayback = false;
    }
  }

  @override
  void dispose() {
    _cancelExport();
    _trimmer.dispose();
    if (widget.preview == null) _browserPreview.dispose();
    if (_sourceBlob != null) web.releaseVideoBlob(_sourceBlob!);
    final temp = _temp;
    if (temp != null) unawaited(temp.delete(recursive: true));
    super.dispose();
  }

  void _cancelExport() {
    if (!_abort.isCompleted) _abort.complete();
    if (_download case final request?) _browserPreview.cancelPending(request);
  }

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    final title = loc.t('avatars.details.cropImage');
    final decimal = NumberFormat.decimalPattern(
      loc.activeCode,
    ).symbols.DECIMAL_SEP;
    String timecode(int ms) {
      final minutes = (ms ~/ 60000).toString().padLeft(2, '0');
      final seconds = (ms ~/ 1000 % 60).toString().padLeft(2, '0');
      return '$minutes:$seconds$decimal${ms ~/ 100 % 10}';
    }

    return PopScope(
      canPop: !_saving || kIsWeb,
      onPopInvokedWithResult: (popped, _) {
        if (popped) _cancelExport();
      },
      child: Dialog(
        backgroundColor: Colors.black,
        insetPadding: const EdgeInsets.all(12),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 520, maxHeight: 720),
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Column(
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        widget.setup
                            ? '2/2 · ${loc.t('avatars.setup.video')}'
                            : loc.t('avatars.setup.video'),
                        style: Theme.of(context).textTheme.titleLarge,
                      ),
                    ),
                    CloseButton(
                      onPressed: _saving && !kIsWeb
                          ? null
                          : () => Navigator.pop(context),
                    ),
                  ],
                ),
                Expanded(
                  child: FutureBuilder<void>(
                    future: _ready,
                    builder: (context, snapshot) {
                      if (snapshot.hasError) {
                        return Center(
                          child: Text(loc.t('avatars.details.videoLoadFailed')),
                        );
                      }
                      if (snapshot.connectionState != ConnectionState.done) {
                        final percent = _preparationPercent;
                        return Center(
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              CircularProgressIndicator(
                                color: AppColors.lightBlue,
                                value: percent == null ? null : percent / 100,
                              ),
                              if (percent != null) Text('$percent %'),
                            ],
                          ),
                        );
                      }
                      final player = _trimmer.videoPlayerController!;
                      return Column(
                        children: [
                          Expanded(
                            child: web.profileClipSurface(
                              player.dataSource,
                              VideoViewer(trimmer: _trimmer),
                            ),
                          ),
                          Text(
                            '$title · ≤ ${ProfileVideoClipDialog.limit.inSeconds} s',
                          ),
                          Wrap(
                            alignment: WrapAlignment.center,
                            spacing: 16,
                            children: [
                              Text(
                                "${loc.t('avatars.setup.clipSelection')} ${timecode(_start.round())} – ${timecode(_end.round())}",
                              ),
                              ValueListenableBuilder(
                                valueListenable: player,
                                builder: (_, value, _) => Text(
                                  "${loc.t('avatars.setup.clipPosition')} ${timecode(value.position.inMilliseconds)}",
                                  style: const TextStyle(
                                    color: AppColors.magenta,
                                  ),
                                ),
                              ),
                            ],
                          ),
                          Padding(
                            padding: const EdgeInsets.symmetric(vertical: 8),
                            child: LayoutBuilder(
                              builder: (_, constraints) => IgnorePointer(
                                ignoring: _saving,
                                child: Listener(
                                  onPointerUp: (_) => scheduleMicrotask(() {
                                    if (mounted) {
                                      widget.onRangeCommitted?.call();
                                    }
                                  }),
                                  onPointerDown: (_) {
                                    if (player.value.isPlaying) {
                                      unawaited(player.pause());
                                    }
                                  },
                                  child: _ClipTimeline(
                                    trimmer: _trimmer,
                                    width: constraints.maxWidth,
                                    duration: _duration,
                                    start: _start,
                                    end: _end,
                                    onChanged: (start, end) {
                                      if (start == _start && end == _end) {
                                        return;
                                      }
                                      _start = start;
                                      _end = end;
                                      _saveRange();
                                    },
                                  ),
                                ),
                              ),
                            ),
                          ),
                          if (_error != null)
                            Text(
                              _error!,
                              style: const TextStyle(color: Colors.redAccent),
                            ),
                          if (_saving) ...[
                            if (_exportPercent case final percent?)
                              _ClipProgressLabel(
                                title: title,
                                percent: percent,
                              ),
                            LinearProgressIndicator(
                              color: AppColors.lightBlue,
                              value: _exportPercent == null
                                  ? null
                                  : _exportPercent! / 100,
                            ),
                          ],
                          Row(
                            mainAxisAlignment: MainAxisAlignment.spaceBetween,
                            children: [
                              ValueListenableBuilder(
                                valueListenable: player,
                                builder: (_, value, _) => IconButton(
                                  icon: Icon(
                                    value.isPlaying
                                        ? Icons.pause
                                        : Icons.play_arrow,
                                  ),
                                  tooltip: loc.t('avatars.setup.playPause'),
                                  onPressed: _saving ? null : _togglePlayback,
                                ),
                              ),
                              FilledButton(
                                style: FilledButton.styleFrom(
                                  backgroundColor: AppColors.lightBlue,
                                  foregroundColor: Colors.black,
                                ),
                                onPressed: _saving ? null : _accept,
                                child: Text(
                                  _saving ? title : loc.t('avatars.setup.next'),
                                ),
                              ),
                            ],
                          ),
                        ],
                      );
                    },
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  bool _rangeQueued = false;
  void _saveRange() {
    _startAtSelection = true;
    if (_rangeQueued) return;
    _rangeQueued = true;
    scheduleMicrotask(() {
      _rangeQueued = false;
      if (mounted && _end > _start) {
        setState(() {});
        widget.onRangeChanged?.call(_start.round(), _end.round());
      }
    });
  }
}

// Both frame providers use the same video_trimmer constraints and playback.
// A handle sits outside each selected edge, including at 0 and at full length.
class _ClipTimeline extends StatefulWidget {
  const _ClipTimeline({
    required this.trimmer,
    required this.width,
    required this.duration,
    required this.start,
    required this.end,
    required this.onChanged,
  });

  final Trimmer trimmer;
  final double width;
  final int duration;
  final double start, end;
  final void Function(double, double) onChanged;

  @override
  State<_ClipTimeline> createState() => _ClipTimelineState();
}

class _ClipTimelineState extends State<_ClipTimeline>
    with SingleTickerProviderStateMixin {
  static const _height = 50.0;
  double get _grip => math.min(40.0, widget.width / 3);
  double get _track => widget.width - 2 * _grip;
  late final _player = widget.trimmer.videoPlayerController!;
  late final _playback = TrimPlayback(
    player: _player,
    vsync: this,
    range: () => (start: widget.start, end: widget.end),
    onPlayingChanged: (_) {},
    onFrame: () {
      if (mounted) setState(() {});
    },
  );

  // Keep the frame stream alive while dragging, playing and rotating.
  late final Widget _frames = _buildFrames();
  Widget _buildFrames() {
    final count = math.max(1, (_track / _height).round());
    return web.profileClipFrames(widget.trimmer, count) ??
        FittedBox(
          fit: BoxFit.fill,
          child: SizedBox(
            width: count * _height,
            height: _height,
            child: FixedThumbnailViewer(
              videoPath: widget.trimmer.currentVideoPath!,
              videoDuration: _player.value.duration.inMilliseconds,
              thumbnailHeight: _height,
              numberOfThumbnails: count,
              fit: BoxFit.fitHeight,
              onThumbnailLoadingComplete: () {},
            ),
          ),
        );
  }

  @override
  void initState() {
    super.initState();
    _playback.attach();
  }

  @override
  void dispose() {
    _playback.dispose();
    super.dispose();
  }

  double _originStart = 0, _originEnd = 0, _delta = 0, _seekMs = 0;

  Widget _dragArea(EditorDragType type) {
    final left = type == EditorDragType.left;
    final center = type == EditorDragType.center;
    return MouseRegion(
      cursor: center
          ? SystemMouseCursors.move
          : SystemMouseCursors.resizeLeftRight,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        dragStartBehavior: DragStartBehavior.down,
        onHorizontalDragStart: (_) {
          _originStart = widget.start;
          _originEnd = widget.end;
          _delta = 0;
          _seekMs = type == EditorDragType.right ? widget.end : widget.start;
        },
        onHorizontalDragUpdate: (details) {
          _delta += details.delta.dx;
          final next = clampTrimDrag(
            type: type,
            start: _originStart,
            end: _originEnd,
            dx: _delta * widget.duration / _track,
            viewerWidth: widget.duration.toDouble(),
            maxLength: math
                .min(
                  widget.duration,
                  ProfileVideoClipDialog.limit.inMilliseconds,
                )
                .toDouble(),
            minLength: 100,
          );
          _seekMs = type == EditorDragType.right ? next.end : next.start;
          widget.onChanged(next.start, next.end);
        },
        onHorizontalDragEnd: (_) {
          unawaited(_player.seekTo(Duration(milliseconds: _seekMs.round())));
        },
        child: center
            ? null
            : DecoratedBox(
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.horizontal(
                    left: left ? const Radius.circular(8) : Radius.zero,
                    right: left ? Radius.zero : const Radius.circular(8),
                  ),
                ),
                child: Icon(
                  left
                      ? Icons.chevron_left_rounded
                      : Icons.chevron_right_rounded,
                  color: Colors.black,
                  size: 30,
                  textDirection: TextDirection.ltr,
                ),
              ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final start = _track * widget.start / widget.duration;
    final end = _track * widget.end / widget.duration;
    return SizedBox(
      width: widget.width,
      height: _height,
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          Positioned(
            left: _grip,
            right: _grip,
            top: 0,
            bottom: 0,
            child: CustomPaint(
              foregroundPainter: TrimEditorPainter(
                startPos: Offset(start, 0),
                endPos: Offset(end, _height),
                borderRadius: 0,
                startCircleSize: 0,
                endCircleSize: 0,
                scrubberAnimationDx: _playback.scrubberX(
                  startX: start,
                  endX: end,
                ),
                scrubberWidth: 3,
                scrubberPaintColor: AppColors.magenta,
              ),
              child: _frames,
            ),
          ),
          Positioned(
            left: start,
            top: -1.5,
            bottom: -1.5,
            width: _grip,
            child: _dragArea(EditorDragType.left),
          ),
          Positioned(
            left: _grip + start,
            top: 0,
            bottom: 0,
            width: end - start,
            child: _dragArea(EditorDragType.center),
          ),
          Positioned(
            left: _grip + end,
            top: -1.5,
            bottom: -1.5,
            width: _grip,
            child: _dragArea(EditorDragType.right),
          ),
        ],
      ),
    );
  }
}

// Show elapsed time even during a cold start or a gap between FFmpeg
// updates. Only measured work changes the percentage.
class _ClipProgressLabel extends StatefulWidget {
  const _ClipProgressLabel({required this.title, required this.percent});
  final String title;
  final int percent;

  @override
  State<_ClipProgressLabel> createState() => _ClipProgressLabelState();
}

class _ClipProgressLabelState extends State<_ClipProgressLabel> {
  final _elapsed = Stopwatch()..start();
  late final _ticks = Stream.periodic(
    const Duration(seconds: 1),
    (_) => _elapsed.elapsed.inSeconds,
  );

  @override
  Widget build(BuildContext context) => StreamBuilder<int>(
    stream: _ticks,
    builder: (_, snapshot) {
      final seconds = snapshot.data ?? 0;
      final time =
          '${seconds ~/ 60}:${(seconds % 60).toString().padLeft(2, '0')}';
      return Text('${widget.title} · ${widget.percent} % · $time');
    },
  );
}
