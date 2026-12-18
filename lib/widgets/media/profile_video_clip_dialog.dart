import 'dart:async';
import 'dart:io';
import 'dart:math' as math;
import 'dart:typed_data' show BytesBuilder;

import 'package:file_picker/file_picker.dart';
import 'package:firebase_storage/firebase_storage.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:intl/intl.dart';
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';
import 'package:provider/provider.dart';
import 'package:video_trimmer/video_trimmer.dart';

import '../../models/profile_media.dart';
import '../../services/firebase_storage_service.dart';
import '../../services/localization_service.dart';
import '../../services/profile_video_export.dart';
import '../../theme/app_theme.dart';
import '../../web/web_helpers.dart' as web;

typedef ProfileVideoClip = ({
  int startMs,
  int endMs,
  bool wholeVideo,
  Uint8List? bytes,
  String? name,
});

/// Select a profile clip, using the downloaded source for browser exports.
class ProfileVideoClipDialog extends StatefulWidget {
  const ProfileVideoClipDialog.picked(this.file, {super.key})
    : url = null,
      preview = null,
      initialStartMs = null,
      initialEndMs = null,
      onRangeChanged = null,
      onRangeCommitted = null;
  const ProfileVideoClipDialog.stored(
    this.url, {
    super.key,
    this.preview,
    this.initialStartMs,
    this.initialEndMs,
    this.onRangeChanged,
    this.onRangeCommitted,
  }) : file = null;
  final int? initialStartMs;
  final int? initialEndMs;
  final void Function(int start, int end)? onRangeChanged;
  final VoidCallback? onRangeCommitted;
  final PlatformFile? file;
  final web.ProfileClipPreview? preview;
  final String? url;
  static const limit = ProfileVideoExport.maxDuration;

  @override
  State<ProfileVideoClipDialog> createState() => _ProfileVideoClipDialogState();
}

class _ProfileVideoClipDialogState extends State<ProfileVideoClipDialog> {
  final _trimmer = Trimmer();
  late final Future<void> _ready = _load();
  String? _sourceBlob;
  late final _browserPreview = widget.preview ?? web.ProfileClipPreview();
  int? _preparationPercent;
  int? _exportPercent;
  Directory? _temp;
  int _duration = 0;
  double _start = 0, _end = 0;
  double? _initialStart, _initialEnd;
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
          buffer.add(chunk);
        }
      }
      if (!mounted) return;
      path = XFile.fromData(
        picked.bytes ?? buffer.takeBytes(),
        mimeType: FirebaseStorageService.videoContentType(picked.name),
      ).path;
      _sourceBlob = path;
    } else if (picked != null) {
      path = picked.path!;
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
      path = await _browserPreview.prepare(path, (percent) {
        if (mounted && _preparationPercent != percent) {
          setState(() => _preparationPercent = percent);
        }
      });
      if (!mounted) return;
    }
    await _trimmer.loadVideo(videoPath: path);
    if (!mounted) return;
    _duration = _trimmer.videoPlayerController!.value.duration.inMilliseconds;
    if (_duration <= 0) throw const FormatException('Video');
    _end = math
        .min(_duration, ProfileVideoClipDialog.limit.inMilliseconds)
        .toDouble();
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
      _initialStart = _start;
      _initialEnd = _end;
      await _trimmer.videoPlayerController!.seekTo(
        Duration(milliseconds: _start.round()),
      );
    }
  }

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
      _error = null;
    });
    try {
      await _trimmer.videoPlayerController!.pause();
      final whole = start == 0 && end == _duration;
      final picked = widget.file;
      Uint8List? bytes;
      var durationMs = end - start;
      String? name = picked?.name;
      if (whole && picked != null) {
        bytes = await XFile(_trimmer.currentVideoPath!).readAsBytes();
        if (!ProfileMedia.acceptsGuideVideo(bytes.length)) {
          throw const FormatException('≤ 50 MB');
        }
      } else if (!whole && (picked != null || kIsWeb)) {
        try {
          final result = await ProfileVideoExport.cut(
            startMs: start,
            endMs: end,
            encode: (cutoff) async {
              if (kIsWeb) {
                if (picked != null) name = p.setExtension(picked.name, '.mp4');
                return web.cutProfileVideo(
                  _trimmer.currentVideoPath!,
                  start,
                  cutoff,
                  (fraction) {
                    final percent = (fraction * 100).floor().clamp(0, 100);
                    if (mounted && percent != _exportPercent) {
                      setState(() => _exportPercent = percent);
                    }
                  },
                );
              }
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
                if (picked != null) {
                  name = p.setExtension(picked.name, p.extension(path));
                }
                return await output.readAsBytes();
              } finally {
                await File(path).delete();
              }
            },
          );
          bytes = result.bytes;
          durationMs = result.durationMs;
        } catch (_) {
          // Stored sources can use the existing server encoder for codecs
          // that the browser cannot export.
          if (picked != null) rethrow;
        }
      }
      if (mounted) {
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
          _error = error is FormatException && error.message == '≤ 50 MB'
              ? error.message
              : context.read<LocalizationService>().t(
                  'avatars.details.videoLoadFailed',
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
    _trimmer.dispose();
    if (widget.preview == null) _browserPreview.dispose();
    if (_sourceBlob != null) web.releaseVideoBlob(_sourceBlob!);
    final temp = _temp;
    if (temp != null) unawaited(temp.delete(recursive: true));
    super.dispose();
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
      canPop: !_saving,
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
                        '2/2 · ${loc.t('avatars.setup.video')}',
                        style: Theme.of(context).textTheme.titleLarge,
                      ),
                    ),
                    CloseButton(
                      onPressed: _saving ? null : () => Navigator.pop(context),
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
                                    if (mounted)
                                      widget.onRangeCommitted?.call();
                                  }),
                                  onPointerDown: (_) {
                                    if (player.value.isPlaying) {
                                      unawaited(player.pause());
                                    }
                                  },
                                  child: TrimViewer(
                                    trimmer: _trimmer,
                                    showDuration: false,
                                    editorProperties:
                                        const TrimEditorProperties(
                                          scrubberWidth: 3,
                                          scrubberPaintColor: AppColors.magenta,
                                        ),
                                    // Keep the handles on the original time axis after reopening.
                                    type: ViewerType.fixed,
                                    initialStartValue: _initialStart,
                                    initialEndValue: _initialEnd,
                                    viewerWidth: constraints.maxWidth,
                                    maxVideoLength:
                                        ProfileVideoClipDialog.limit,
                                    minVideoLength: Duration(
                                      milliseconds: math.min(100, _duration),
                                    ),
                                    onChangeStart: (ms) {
                                      _start = ms;
                                      _saveRange();
                                    },
                                    onChangeEnd: (ms) {
                                      _end = ms;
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
                            if (_exportPercent != null)
                              Text('$title · $_exportPercent %'),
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
