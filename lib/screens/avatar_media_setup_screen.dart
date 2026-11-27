import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../models/media_models.dart';
import '../services/localization_service.dart';
import '../services/profile_video_export.dart';
import '../widgets/media/details/details_media_navigation_bar.dart';
import '../widgets/media/avatar_setup_preview.dart';
import '../widgets/media/media_progress_dialog.dart';

enum _Step {
  photo(AvatarMediaType.image),
  video(AvatarMediaType.video),
  voice(AvatarMediaType.audio);

  const _Step(this.type);
  final AvatarMediaType type;
}

class AvatarMediaSetupScreen extends StatefulWidget {
  const AvatarMediaSetupScreen({
    super.key,
    required this.urls,
    required this.busy,
    required this.onUpload,
    required this.onFinish,
    this.onCropPhoto,
    this.onVideoPoster,
    this.onTrimVideo,
    this.readVideoDuration,
    this.videoPoster,
    this.videoPosterPreview,
    this.videoPosterPosition,
    this.photoPreview,
    this.photoUploading = false,
    this.photoProgress,
    this.savingMedia = const {},
    this.initialStep,
    this.onStepChanged,
    this.voiceSection,
    this.voiceReady = false,
  });
  final List<String?> urls;
  final bool busy;
  final int? initialStep;
  final ValueChanged<int>? onStepChanged;
  final Uint8List? photoPreview;
  final bool photoUploading;
  final double? photoProgress;
  final Set<AvatarMediaType> savingMedia;
  final ValueChanged<AvatarMediaType> onUpload;
  final VoidCallback onFinish;
  final Widget Function()? voiceSection;
  final bool voiceReady;
  final ValueChanged<String>? onCropPhoto;
  final VoidCallback? onVideoPoster;
  final VoidCallback? onTrimVideo;
  final Future<Duration> Function(String url)? readVideoDuration;
  final String? videoPoster;
  final Uint8List? videoPosterPreview;
  final Duration? videoPosterPosition;
  @override
  State<AvatarMediaSetupScreen> createState() => _AvatarMediaSetupScreenState();
}

class _AvatarMediaSetupScreenState extends State<AvatarMediaSetupScreen> {
  late int _index;
  final _visitedMedia = <_Step, String?>{};
  Duration? _videoDuration;
  bool _checkingVideo = false;
  @override
  void initState() {
    super.initState();
    final missing = widget.urls.indexOf(null);
    _index = widget.initialStep ?? (missing < 0 ? _Step.voice.index : missing);
  }

  @override
  void didUpdateWidget(AvatarMediaSetupScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.urls[1] != oldWidget.urls[1]) _videoDuration = null;
    _visitedMedia.removeWhere((step, url) => widget.urls[step.index] != url);
  }

  void _goTo(int step) {
    setState(() {
      _visitedMedia[_Step.values[_index]] = widget.urls[_index];
      _index = step;
    });
    widget.onStepChanged?.call(step);
  }

  Future<void> _next() async {
    if (widget.busy || _checkingVideo) return;
    final pendingPhoto =
        widget.savingMedia.contains(AvatarMediaType.image) &&
        widget.photoUploading &&
        widget.photoPreview != null;
    if (widget.urls.first == null && !pendingPhoto) {
      _goTo(0);
      return;
    }
    final video = widget.urls[_Step.video.index];
    final readDuration = widget.readVideoDuration;
    if (_index >= _Step.video.index && video != null && readDuration != null) {
      final step = _index;
      try {
        if (_videoDuration == null) {
          setState(() => _checkingVideo = true);
          final duration = await readDuration(video);
          if (!mounted || widget.urls[1] != video || _index != step) return;
          _videoDuration = duration;
        }
        if (_videoDuration! <= Duration.zero) throw const FormatException();
        if (_videoDuration! > ProfileVideoExport.maxDuration) {
          if (_index != _Step.video.index) _goTo(_Step.video.index);
          widget.onTrimVideo?.call();
          return;
        }
      } catch (_) {
        if (mounted && widget.urls[1] == video && _index == step) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(
                context.read<LocalizationService>().t(
                  'avatars.details.videoLoadFailed',
                ),
              ),
            ),
          );
        }
        return;
      } finally {
        if (mounted && _checkingVideo) setState(() => _checkingVideo = false);
      }
    }
    if (widget.busy) return;
    if (_index == _Step.values.length - 1) {
      if (widget.savingMedia.isEmpty) widget.onFinish();
    } else {
      _goTo(_index + 1);
    }
  }

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    final step = _Step.values[_index];
    final url = widget.urls[_index];
    final saving = widget.savingMedia.contains(step.type);
    final canEdit = !widget.busy && !saving;
    final canAdvance =
        !widget.busy &&
        !_checkingVideo &&
        (step != _Step.voice || widget.savingMedia.isEmpty);
    final preview = step == _Step.photo ? widget.photoPreview : null;
    final title = loc.t('avatars.setup.${step.name}');
    final uploadLabel = loc.t('avatars.setup.upload');
    final button = ProfileMediaUploadButton(
      large: true,
      busy: widget.busy,
      label: url == null ? uploadLabel : null,
      onPressed: canEdit ? () => widget.onUpload(step.type) : null,
    );
    final upload = url == null
        ? button
        : Tooltip(message: uploadLabel, child: button);
    final editStyle = TextButton.styleFrom(
      backgroundColor: Colors.black87,
      minimumSize: const Size(48, 48),
    );
    final onCropPhoto = widget.onCropPhoto;
    final mediaActions = [
      if (step == _Step.photo && url != null && onCropPhoto != null)
        TextButton.icon(
          style: editStyle,
          icon: const Icon(Icons.crop),
          label: Text(loc.t('avatars.details.cropImage')),
          onPressed: canEdit ? () => onCropPhoto(url) : null,
        ),
      if (step == _Step.video && url != null) ...[
        if (widget.onTrimVideo != null)
          TextButton.icon(
            style: editStyle,
            icon: const Icon(Icons.content_cut),
            label: Text(loc.t('avatars.details.cropImage')),
            onPressed: canEdit ? widget.onTrimVideo : null,
          ),
        TextButton.icon(
          style: editStyle,
          icon: const Icon(Icons.image_outlined),
          label: Text(loc.t('avatars.setup.videoPoster')),
          onPressed: canEdit ? widget.onVideoPoster : null,
        ),
      ],
    ];

    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        automaticallyImplyLeading: false,
        centerTitle: true,
        backgroundColor: Colors.black,
        foregroundColor: Colors.white,
        title: Text(
          '${_index + 1}/3 · $title',
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
        ),
        actions: [CloseButton(onPressed: () => Navigator.pop(context))],
      ),
      body: SafeArea(
        child: Column(
          children: [
            Expanded(
              child: Center(
                child: Stack(
                  alignment: Alignment.center,
                  children: [
                    if (step == _Step.voice ||
                        _visitedMedia.containsKey(_Step.voice))
                      Visibility(
                        key: const ValueKey('guide-voice'),
                        visible: step == _Step.voice,
                        maintainState: true,
                        child: SingleChildScrollView(
                          padding: const EdgeInsets.all(16),
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              if (widget.voiceSection != null)
                                widget.voiceSection!()
                              else if (widget.urls[2] case final sample?)
                                AvatarSetupPreview(
                                  key: ValueKey(sample),
                                  type: AvatarMediaType.audio,
                                  url: sample,
                                  active: step == _Step.voice && !widget.busy,
                                ),
                            ],
                          ),
                        ),
                      ),
                    if (widget.urls[_Step.video.index] case final mediaUrl?)
                      if (step == _Step.video ||
                          _visitedMedia[_Step.video] == mediaUrl)
                        Visibility(
                          key: ValueKey((_Step.video, mediaUrl)),
                          visible: step == _Step.video,
                          maintainState: true,
                          child: AvatarSetupPreview(
                            type: AvatarMediaType.video,
                            url: mediaUrl,
                            poster: widget.videoPoster,
                            posterPreview: widget.videoPosterPreview,
                            posterPosition: widget.videoPosterPosition,
                            onVideoDuration: (duration) {
                              if (mounted && widget.urls[1] == mediaUrl) {
                                _videoDuration = duration;
                              }
                            },
                            active: step == _Step.video && !widget.busy,
                          ),
                        ),
                    if (preview != null)
                      AspectRatio(
                        aspectRatio: 9 / 16,
                        child: Image.memory(preview, fit: BoxFit.contain),
                      )
                    else if (url != null && step == _Step.photo)
                      AvatarSetupPreview(
                        key: ValueKey(url),
                        type: step.type,
                        url: url,
                      ),
                    if (step != _Step.voice && preview == null && url == null)
                      SingleChildScrollView(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 32,
                          vertical: 16,
                        ),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            upload,
                            const SizedBox(height: 8),
                            Text(
                              step == _Step.video
                                  ? "${loc.t('avatars.setup.videoHint')} (≤ 50 MB)"
                                  : loc.t('avatars.setup.${step.name}Hint'),
                              textAlign: TextAlign.center,
                              style: Theme.of(context).textTheme.bodyMedium
                                  ?.copyWith(color: Colors.white70),
                            ),
                          ],
                        ),
                      ),
                    if (mediaActions.isNotEmpty)
                      Positioned(
                        left: 8,
                        right: 8,
                        bottom: 24,
                        child: Wrap(
                          alignment: WrapAlignment.center,
                          spacing: 8,
                          runSpacing: 4,
                          children: mediaActions,
                        ),
                      ),
                    if (step == _Step.video && saving)
                      Positioned(
                        left: 24,
                        right: 24,
                        bottom: 10,
                        child: LinearProgressIndicator(
                          minHeight: 2,
                          semanticsLabel: loc.t('avatars.details.savingData'),
                        ),
                      ),
                  ],
                ),
              ),
            ),
            if (step == _Step.photo && (widget.busy || saving))
              Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 16,
                  vertical: 8,
                ),
                child: PhotoUploadStatus(
                  preparing: !widget.photoUploading,
                  fraction: widget.photoUploading ? widget.photoProgress : null,
                ),
              ),
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 8, 12, 12),
              child: Row(
                children: [
                  Expanded(
                    child: Align(
                      alignment: Alignment.centerLeft,
                      child: _index == 0
                          ? const SizedBox.shrink()
                          : TextButton(
                              onPressed: widget.busy
                                  ? null
                                  : () => _goTo(_index - 1),
                              child: Text(loc.t('avatars.setup.back')),
                            ),
                    ),
                  ),
                  if (url != null && step != _Step.voice)
                    upload
                  else if (step == _Step.voice &&
                      widget.urls[_Step.video.index] != null)
                    const SizedBox.square(
                      dimension: ProfileMediaUploadButton.largeExtent,
                    ),
                  Expanded(
                    child: Align(
                      alignment: Alignment.centerRight,
                      child: url == null && _index == 0 && preview == null
                          ? const SizedBox.shrink()
                          : TextButton(
                              onPressed: canAdvance ? _next : null,
                              child: Text(
                                (step == _Step.voice
                                        ? !widget.voiceReady
                                        : url == null && preview == null)
                                    ? loc.t('avatars.setup.skip')
                                    : loc.t('avatars.setup.next'),
                                textAlign: TextAlign.center,
                              ),
                            ),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
