import 'gallery_network_thumbnail.dart';
import 'dart:async';

import '../../models/media_money.dart';
import 'package:flutter/material.dart';
import '../../models/media_models.dart';
import '../../theme/app_theme.dart';
import 'audio_cover_rotation_widget.dart';
import 'parental_advisory.dart';
import '../../services/audio_cover_service.dart';

/// Universal Timeline Media Slider - zeigt alle Media-Typen slidend von unten nach oben
/// Unterstützt: Image, Video, Audio, Document
/// Position: Links am Bildrand, 20% Breite
/// Animation: 3 Phasen (Slide In → Display → Slide Out)
class TimelineMediaSlider extends StatefulWidget {
  final AvatarMedia media;
  final Duration slidingDuration; // 1-3 Minuten
  final bool isBlurred; // true = noch nicht gekauft
  final VoidCallback? onTap;
  final String? avatarId; // benötigt, um Audio-Cover ggf. lazy zu laden

  const TimelineMediaSlider({
    super.key,
    required this.media,
    required this.slidingDuration,
    this.isBlurred = false,
    this.onTap,
    this.avatarId,
  });

  @override
  State<TimelineMediaSlider> createState() => _TimelineMediaSliderState();
}

class _TimelineMediaSliderState extends State<TimelineMediaSlider>
    with WidgetsBindingObserver {
  final _offset = ValueNotifier<double>(0);
  Timer? _motion;
  double? _scale;
  int _elapsedMs = 0;
  List<AudioCoverImage>? _covers; // lazy-geladene Cover für Audio
  bool _loadingCovers = false;

  static final _path = TweenSequence<double>([
    TweenSequenceItem(
      tween: Tween(
        begin: 0.0,
        end: -100.0,
      ).chain(CurveTween(curve: Curves.easeInOut)),
      weight: 1,
    ), // Mitte → oben
    TweenSequenceItem(
      tween: Tween(
        begin: -100.0,
        end: 0.0,
      ).chain(CurveTween(curve: Curves.easeInOut)),
      weight: 1,
    ), // oben → Mitte
    TweenSequenceItem(
      tween: Tween(
        begin: 0.0,
        end: 100.0,
      ).chain(CurveTween(curve: Curves.easeInOut)),
      weight: 1,
    ), // Mitte → unten
    TweenSequenceItem(
      tween: Tween(
        begin: 100.0,
        end: 0.0,
      ).chain(CurveTween(curve: Curves.easeInOut)),
      weight: 1,
    ), // unten → Mitte
  ]);

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _scale = TickerMode.valuesOf(context).enabled
        ? MediaQuery.devicePixelRatioOf(context)
        : null;
    _syncMotion(WidgetsBinding.instance.lifecycleState);
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) =>
      _syncMotion(state);

  void _syncMotion(AppLifecycleState? state) {
    _motion?.cancel();
    final scale = _scale;
    if (scale == null ||
        state == AppLifecycleState.hidden ||
        state == AppLifecycleState.paused ||
        state == AppLifecycleState.detached) {
      return;
    }

    // At 100 logical pixels per 40 s, even the steepest part of the curve
    // travels less than one physical pixel per sample.
    final interval = Duration(
      milliseconds: (200 / scale).floor().clamp(16, 200),
    );
    final start = _elapsedMs;
    _motion = Timer.periodic(interval, (timer) {
      _elapsedMs = (start + timer.tick * interval.inMilliseconds) % 160000;
      final dy = _path.transform(_elapsedMs / 160000);
      _offset.value = (dy * scale).round() / scale;
    });
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);

    // Audio-Cover ggf. lazy laden
    if (widget.media.type == AvatarMediaType.audio) {
      _covers = widget.media.coverImages;
      if (_covers == null &&
          widget.avatarId != null &&
          widget.media.url.isNotEmpty) {
        _loadCovers();
      }
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _motion?.cancel();
    _offset.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    // Feste Breite: 80px
    final double panelWidth = 80.0;

    // Ziel-Aspect je Typ bestimmen
    double targetAspectRatio;
    switch (widget.media.type) {
      case AvatarMediaType.image:
      case AvatarMediaType.video:
        targetAspectRatio = (widget.media.aspectRatio ?? (9 / 16)).clamp(
          0.25,
          4.0,
        );
        break;
      case AvatarMediaType.audio:
        final coverAR =
            (widget.media.coverImages != null &&
                widget.media.coverImages!.isNotEmpty)
            ? widget.media.coverImages!.first.aspectRatio
            : (9 / 16);
        targetAspectRatio = coverAR.clamp(0.25, 4.0);
        break;
      case AvatarMediaType.document:
        targetAspectRatio = (widget.media.aspectRatio ?? (9 / 16)).clamp(
          0.25,
          4.0,
        );
        break;
    }
    // Panelhöhe ausschließlich aus Breite/AR
    final double panelHeight = panelWidth / targetAspectRatio;

    // Only the position changes. Keep the artwork, clip and shadow together
    // until the offer or its cover changes.
    return Align(
      alignment: Alignment.centerLeft,
      child: ValueListenableBuilder<double>(
        valueListenable: _offset,
        builder: (context, dy, child) =>
            Transform.translate(offset: Offset(0, dy), child: child),
        child: RepaintBoundary(
          child: SizedBox(
            width: panelWidth,
            height: panelHeight,
            child: _buildMediaContent(),
          ),
        ),
      ),
    );
  }

  Widget _buildMediaContent() {
    Widget content;

    // Type-spezifischer Content
    switch (widget.media.type) {
      case AvatarMediaType.image:
        content = _buildImageContent();
        break;
      case AvatarMediaType.video:
        content = _buildVideoContent();
        break;
      case AvatarMediaType.audio:
        content = _buildAudioContent();
        break;
      case AvatarMediaType.document:
        content = _buildDocumentContent();
        break;
    }

    final filteredContent = widget.media.explicitContent
        ? Stack(
            fit: StackFit.expand,
            children: [
              content,
              const PositionedDirectional(
                start: 4,
                end: 4,
                top: 4,
                child: Align(
                  alignment: AlignmentDirectional.topStart,
                  child: ParentalAdvisory(),
                ),
              ),
            ],
          )
        : content;

    // Wrap mit GestureDetector für Tap
    return GestureDetector(
      onTap: widget.onTap,
      child: MouseRegion(
        cursor: widget.onTap != null
            ? SystemMouseCursors.click
            : SystemMouseCursors.basic,
        child: Container(
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(12),
            boxShadow: [
              BoxShadow(
                color: Colors.black.withValues(alpha: 0.5),
                blurRadius: 20,
                offset: const Offset(0, 4),
              ),
            ],
          ),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(12),
            child: filteredContent,
          ),
        ),
      ),
    );
  }

  Widget _buildImageContent() {
    return Stack(
      fit: StackFit.expand,
      children: [
        // Image
        Image(
          image: GalleryNetworkThumbnail.forViewer(
            widget.media.thumbUrl ?? widget.media.url,
          ),
          fit: BoxFit.cover,
          errorBuilder: (context, error, stack) =>
              _buildFallbackIcon(Icons.image),
          loadingBuilder: (context, child, progress) {
            if (progress == null) return child;
            return Center(
              child: CircularProgressIndicator(
                value: progress.expectedTotalBytes != null
                    ? progress.cumulativeBytesLoaded /
                          progress.expectedTotalBytes!
                    : null,
                color: AppColors.lightBlue,
              ),
            );
          },
        ),
      ],
    );
  }

  Widget _buildVideoContent() {
    return Stack(
      fit: StackFit.expand,
      children: [
        // Video Thumbnail
        Image.network(
          widget.media.thumbUrl ?? widget.media.url,
          fit: BoxFit.cover,
          errorBuilder: (context, error, stack) =>
              _buildFallbackIcon(Icons.videocam),
        ),

        // Play Icon Overlay
        Center(
          child: Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: Colors.black.withValues(alpha: 0.7),
              shape: BoxShape.circle,
            ),
            child: const Icon(Icons.play_arrow, size: 40, color: Colors.white),
          ),
        ),
      ],
    );
  }

  Widget _buildAudioContent() {
    // Audio mit Cover Images Rotation (alle 3s)
    final effectiveCovers = _covers ?? widget.media.coverImages;
    if (effectiveCovers != null && effectiveCovers.isNotEmpty) {
      return Stack(
        fit: StackFit.expand,
        children: [
          AudioCoverRotationWidget(
            coverImages: effectiveCovers,
            displayDuration: const Duration(seconds: 3),
            onTap: widget.onTap,
          ),
        ],
      );
    }

    // Fallback: Default Audio Icon
    return Stack(
      fit: StackFit.expand,
      children: [_buildFallbackIcon(Icons.music_note)],
    );
  }

  Widget _buildDocumentContent() {
    return Stack(
      fit: StackFit.expand,
      children: [
        // Document Thumbnail (falls vorhanden)
        if (widget.media.thumbUrl != null && widget.media.thumbUrl!.isNotEmpty)
          Image.network(
            widget.media.thumbUrl!,
            fit: BoxFit.cover,
            errorBuilder: (context, error, stack) =>
                _buildFallbackIcon(Icons.description),
          )
        else
          _buildFallbackIcon(Icons.description),
      ],
    );
  }

  Widget _buildFallbackIcon(IconData icon) {
    return Container(
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [
            AppColors.magenta.withValues(alpha: 0.3),
            AppColors.lightBlue.withValues(alpha: 0.3),
          ],
        ),
      ),
      child: Center(child: Icon(icon, size: 64, color: Colors.white54)),
    );
  }

  Widget _buildPriceBadge() {
    final price = widget.media.price ?? 0.0;
    final isFree = price == 0.0;

    return Positioned(
      bottom: 8,
      left: 8,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
        decoration: BoxDecoration(
          color: isFree
              ? AppColors.lightBlue.withValues(alpha: 0.9)
              : AppColors.magenta.withValues(alpha: 0.9),
          borderRadius: BorderRadius.circular(6),
        ),
        child: isFree
            ? const Text(
                'KOSTENLOS',
                style: TextStyle(
                  color: Colors.white,
                  fontSize: 10,
                  fontWeight: FontWeight.bold,
                ),
              )
            : Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    '${price.toStringAsFixed(2)} ${mediaCurrencySymbol(widget.media.currency)}',
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 10,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                  const SizedBox(width: 6),
                  ShaderMask(
                    shaderCallback: (bounds) => const LinearGradient(
                      colors: [
                        Color(0xFFE91E63),
                        AppColors.lightBlue,
                        Color(0xFF00E5FF),
                      ],
                    ).createShader(bounds),
                    child: const Icon(
                      Icons.diamond,
                      color: Colors.white,
                      size: 12,
                    ),
                  ),
                  const SizedBox(width: 2),
                  Text(
                    widget.media.priceInCredits?.toString() ?? '—',
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 10,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                ],
              ),
      ),
    );
  }

  Future<void> _loadCovers() async {
    if (_loadingCovers || widget.avatarId == null) return;
    _loadingCovers = true;
    try {
      final svc = AudioCoverService();
      final list = await svc.getCoverImages(
        widget.media,
        avatarId: widget.avatarId,
      );
      if (list.isNotEmpty && mounted) {
        setState(() => _covers = list);
      }
    } catch (_) {}
    _loadingCovers = false;
  }
}
