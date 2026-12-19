import 'gallery_network_thumbnail.dart';
import '../../models/media_money.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../../services/localization_service.dart';
import 'dart:async';
import 'dart:math';
import 'dart:typed_data';
import 'package:video_player/video_player.dart';
import 'package:audioplayers/audioplayers.dart';
import '../../models/media_models.dart';
import '../../theme/app_theme.dart';
import 'blur_pixelation_filter.dart';
import '../../services/audio_cover_service.dart';
import '../../services/doc_thumb_service.dart';
import '../../services/media_purchase_service.dart';
import 'timeline_preview_source.dart';
import 'parental_advisory.dart';

class MediaOfferPreviewButton extends StatelessWidget {
  const MediaOfferPreviewButton({
    super.key,
    required this.media,
    required this.occurrence,
  });
  final AvatarMedia media;
  final Map<String, dynamic> occurrence;

  @override
  Widget build(BuildContext context) => IconButton(
    tooltip: 'Vorschau öffnen',
    icon: Icon(
      media.type == AvatarMediaType.audio || media.type == AvatarMediaType.video
          ? Icons.play_circle_outline
          : Icons.visibility_outlined,
    ),
    onPressed: () => showDialog<void>(
      context: context,
      builder: (_) => TimelineMediaOverlay(
        media: media,
        occurrence: occurrence,
        isPurchased: false,
      ),
    ),
  );
}

/// Fullsize Overlay für Timeline Media Items
/// Zeigt das Medium in voller Größe mit Kauf-/Annahme-Optionen
class TimelineMediaOverlay extends StatefulWidget {
  final AvatarMedia media;
  final bool isPurchased; // true = bereits gekauft
  final VoidCallback? onPurchase;
  final Map<String, dynamic>? occurrence;
  final String? avatarId; // für lazy Cover-Load bei Audio

  const TimelineMediaOverlay({
    super.key,
    required this.media,
    required this.isPurchased,
    this.onPurchase,
    this.occurrence,
    this.avatarId,
  });

  @override
  State<TimelineMediaOverlay> createState() => _TimelineMediaOverlayState();
}

class _TimelineMediaOverlayState extends State<TimelineMediaOverlay> {
  bool get _bundleOnly => widget.occurrence?['bundleOnly'] == true;
  bool get _limitedPreview =>
      !widget.isPurchased &&
      (_bundleOnly ||
          widget.occurrence?['previewOnly'] == true ||
          (widget.media.price ?? 0) > 0);
  AudioPlayer? _audioPlayer;
  Duration _duration = Duration.zero;
  Duration _position = Duration.zero;
  bool _isPlaying = false;
  // Preview-Logik für Audio
  Duration? _audioPreviewCap; // maximale Vorspielzeit
  bool _isLoopingAudio = false; // Guard gegen Mehrfach-Loop
  List<AudioCoverImage>? _covers;
  final PageController _coverController = PageController();
  Timer? _coverTimer;
  int _coverIndex = 0;
  bool _hasCompleted = false;
  bool _audioBusy = false;
  TimelinePreviewSource? _preview;
  bool _previewLoading = false;
  bool _previewFailed = false;
  late final _original = TimelinePreviewSource.network(widget.media.url);
  TimelinePreviewSource get _source => _preview ?? _original;
  late final Future<Uint8List?>? _documentPage =
      widget.media.url.isNotEmpty && !_limitedPreview
      ? DocumentPreviewFormat.forFile(
          widget.media.fileName,
        )?.read(widget.media.url)
      : null;

  Future<void> _loadOfferPreview() async {
    final occurrence = widget.occurrence;
    if (occurrence == null || _previewLoading) return;
    setState(() {
      _previewLoading = true;
      _previewFailed = false;
    });
    try {
      final url = await MediaPurchaseService().preview(
        widget.media,
        occurrence,
      );
      if (!mounted) return;
      final preview = await TimelinePreviewSource.open(url);
      if (mounted) {
        setState(() => _preview = preview);
      } else {
        await preview.dispose();
      }
    } catch (_) {
      if (mounted) setState(() => _previewFailed = true);
    } finally {
      if (mounted) setState(() => _previewLoading = false);
    }
  }

  @override
  void initState() {
    super.initState();
    if (widget.media.url.isEmpty &&
        _limitedPreview &&
        widget.media.type != AvatarMediaType.document) {
      _loadOfferPreview();
    }
    // Lazy Cover Load für Audio, falls nötig
    if (widget.media.type == AvatarMediaType.audio) {
      final existing = widget.media.coverImages;
      if (existing == null &&
          widget.avatarId != null &&
          widget.media.url.isNotEmpty) {
        AudioCoverService()
            .getCoverImages(widget.media, avatarId: widget.avatarId)
            .then((list) {
              if (!mounted) return;
              setState(() => _covers = list);
              _maybeStartCoverSlideshow();
            })
            .catchError((_) {});
      } else {
        _covers = existing;
        _maybeStartCoverSlideshow();
      }
    }
  }

  @override
  void dispose() {
    _audioPlayer?.stop();
    _audioPlayer?.dispose();
    _audioPlayer = null;
    _preview?.dispose();
    _coverTimer?.cancel();
    _coverController.dispose();
    super.dispose();
  }

  // Stabil bei Hot‑Reload/Save (reassemble wird nur im Debug aufgerufen)
  @override
  void reassemble() {
    // Stoppe laufenden Audio‑Player und Slideshow‑Timer, um Crashes zu vermeiden
    try {
      _audioPlayer?.stop();
    } catch (_) {}
    _coverTimer?.cancel();
    // Slideshow danach neu anstoßen
    _maybeStartCoverSlideshow();
    super.reassemble();
  }

  void _maybeStartCoverSlideshow() {
    _coverTimer?.cancel();
    final list = _covers;
    if (list != null && list.length > 1) {
      _coverTimer = Timer.periodic(const Duration(seconds: 10), (_) {
        if (!mounted) return;
        _coverIndex = (_coverIndex + 1) % list.length;
        _coverController.animateToPage(
          _coverIndex,
          duration: const Duration(milliseconds: 400),
          curve: Curves.easeInOut,
        );
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return Dialog(
      backgroundColor: Colors.transparent,
      insetPadding: const EdgeInsets.all(16),
      child: Container(
        constraints: BoxConstraints(
          maxWidth: 600,
          maxHeight: MediaQuery.of(context).size.height * 0.8,
        ),
        decoration: BoxDecoration(
          color: AppColors.darkSurface,
          borderRadius: BorderRadius.circular(16),
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            // Header mit Close Button
            _buildHeader(),
            if (widget.media.explicitContent) const ParentalAdvisory(),

            // Media Content
            Expanded(child: _buildMediaContent()),

            // Footer mit Preis und Buttons
            _buildFooter(),
          ],
        ),
      ),
    );
  }

  Widget _buildHeader() {
    // Titel + Künstler aus originalFileName extrahieren
    final fileName = widget.media.originalFileName ?? _getMediaTypeLabel();
    final parts = fileName.split(' - ');
    final title = parts.length > 1
        ? parts[1].replaceAll('.mp3', '').replaceAll('.wav', '')
        : fileName;
    final artist = parts.isNotEmpty ? parts[0] : '';

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Colors.black.withValues(alpha: 0.3),
        borderRadius: const BorderRadius.vertical(top: Radius.circular(16)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            title,
            style: const TextStyle(
              color: Colors.white,
              fontSize: 18,
              fontWeight: FontWeight.w600,
            ),
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
          ),
          if (artist.isNotEmpty) ...[
            const SizedBox(height: 4),
            Text(
              artist,
              style: TextStyle(
                color: Colors.white.withValues(alpha: 0.7),
                fontSize: 14,
                fontWeight: FontWeight.w400,
              ),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildMediaContent() {
    if (_source.url.isEmpty) {
      if (widget.media.type == AvatarMediaType.document) {
        return _buildDocumentContent();
      }
      final cover = widget.media.coverImages?.firstOrNull;
      final thumb = widget.media.thumbUrl ?? cover?.thumbUrl ?? cover?.url;
      if (_previewLoading || _previewFailed) {
        return Stack(
          alignment: Alignment.center,
          children: [
            if (thumb != null && thumb.isNotEmpty)
              Image(
                image: GalleryNetworkThumbnail.forViewer(thumb),
                fit: BoxFit.contain,
                errorBuilder: (_, _, _) => const SizedBox.shrink(),
              ),
            if (_previewLoading)
              const CircularProgressIndicator()
            else
              TextButton.icon(
                onPressed: _loadOfferPreview,
                icon: const Icon(Icons.replay),
                label: const Text('Vorschau erneut laden'),
              ),
          ],
        );
      }
      if (thumb != null && thumb.isNotEmpty) {
        return Center(
          child: Image(
            image: GalleryNetworkThumbnail.forViewer(thumb),
            fit: BoxFit.contain,
            errorBuilder: (_, _, _) => _buildErrorWidget(),
          ),
        );
      }
      return const Center(
        child: Icon(Icons.lock_outline, color: Colors.white70),
      );
    }
    Widget content;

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

    // Kostenlos: niemals blurren; kostenpflichtig: Vorschau-Regeln
    if (_limitedPreview) {
      if (_preview == null &&
          (widget.media.type == AvatarMediaType.image ||
              widget.media.type == AvatarMediaType.document)) {
        // Bilder/Dokumente stark blurren, kein Schloss
        content = BlurPixelationFilter(
          isBlurred: true,
          blurAmount: 20.0,
          showLockIcon: false,
          child: content,
        );
      } else if (widget.media.type == AvatarMediaType.audio) {
        // Audio: Preview-Dauer wird in _ensureAudio berechnet und durchgesetzt
      } else if (widget.media.type == AvatarMediaType.video) {
        // Video: Preview handled im Player-Widget (per Listener)
      }
    }

    return Container(padding: const EdgeInsets.all(16), child: content);
  }

  Widget _buildImageContent() {
    return Center(
      child: Image(
        image: _source.image,
        fit: BoxFit.contain,
        errorBuilder: (context, error, stack) => _buildErrorWidget(),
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
    );
  }

  Widget _buildVideoContent() => _VideoPlayerWidget(
    source: _source,
    clipped: _preview != null,
    preview: _limitedPreview,
  );

  Widget _buildAudioContent() {
    // Audio-Ansicht: große Cover-Slideshow + kompakte Waveform + Controls
    final covers = _covers ?? widget.media.coverImages ?? const [];
    final thumbnail = widget.media.thumbUrl;
    return Column(
      children: [
        // Große Cover‑Slideshow
        Flexible(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxHeight: 200),
            child: Stack(
              children: [
                if (covers.isEmpty)
                  Center(
                    child: thumbnail == null || thumbnail.isEmpty
                        ? _buildMusicIcon()
                        : Image.network(
                            thumbnail,
                            fit: BoxFit.contain,
                            errorBuilder: (_, _, _) => _buildMusicIcon(),
                          ),
                  )
                else
                  PageView.builder(
                    controller: _coverController,
                    itemCount: covers.length,
                    itemBuilder: (context, index) {
                      final img = covers[index];
                      final ar = (img.aspectRatio == 0)
                          ? (9 / 16)
                          : img.aspectRatio;
                      return Center(
                        child: AspectRatio(
                          aspectRatio: ar,
                          child: ClipRRect(
                            borderRadius: BorderRadius.circular(12),
                            child: Image.network(img.url, fit: BoxFit.cover),
                          ),
                        ),
                      );
                    },
                  ),
                if (covers.length > 1) ...[
                  Align(
                    alignment: Alignment.centerLeft,
                    child: IconButton(
                      icon: const Icon(
                        Icons.chevron_left,
                        size: 32,
                        color: Colors.white,
                      ),
                      onPressed: () {
                        final total =
                            (_covers ?? widget.media.coverImages)!.length;
                        _coverIndex = (_coverIndex - 1 + total) % total;
                        _coverController.animateToPage(
                          _coverIndex,
                          duration: const Duration(milliseconds: 300),
                          curve: Curves.easeInOut,
                        );
                      },
                    ),
                  ),
                  Align(
                    alignment: Alignment.centerRight,
                    child: IconButton(
                      icon: const Icon(
                        Icons.chevron_right,
                        size: 32,
                        color: Colors.white,
                      ),
                      onPressed: () {
                        final total =
                            (_covers ?? widget.media.coverImages)!.length;
                        _coverIndex = (_coverIndex + 1) % total;
                        _coverController.animateToPage(
                          _coverIndex,
                          duration: const Duration(milliseconds: 300),
                          curve: Curves.easeInOut,
                        );
                      },
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),

        const SizedBox(height: 12),

        // Waveform + Controls overlay (mit Progress-Färbung)
        SizedBox(
          height: 100,
          child: LayoutBuilder(
            builder: (context, constraints) {
              final totalW = constraints.maxWidth * 0.9;
              final totalH = constraints.maxHeight * 0.7;
              final effectiveDur = _audioPreviewCap ?? _duration;
              final progress = effectiveDur.inMilliseconds == 0
                  ? 0.0
                  : _position.inMilliseconds / effectiveDur.inMilliseconds;

              return Center(
                child: SizedBox(
                  width: totalW,
                  height: totalH,
                  child: Stack(
                    alignment: Alignment.center,
                    children: [
                      // Waveform Hintergrund mit Progress
                      CustomPaint(
                        size: Size(totalW, totalH),
                        painter: _StaticWaveformPainter(
                          progress: progress.clamp(0.0, 1.0),
                        ),
                      ),
                      // Controls über Waveform
                      Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          // Play/Pause Button
                          GestureDetector(
                            onTap: () async {
                              if (_audioBusy) return;
                              _audioBusy = true;
                              try {
                                var player = _audioPlayer;
                                if (player == null) {
                                  await _ensureAudio();
                                  return; // _ensureAudio starts playback on the first tap.
                                }

                                // Liegen wir am Preview‑Limit? → immer harter Replay
                                bool atLimit = false;
                                if (_audioPreviewCap != null) {
                                  final cap = _audioPreviewCap!;
                                  final safeCap = Duration(
                                    milliseconds: cap.inMilliseconds > 300
                                        ? cap.inMilliseconds - 300
                                        : cap.inMilliseconds,
                                  );
                                  atLimit = _position >= safeCap;
                                }

                                if (_hasCompleted || atLimit) {
                                  try {
                                    await player.stop();
                                  } catch (_) {}
                                  setState(() {
                                    _hasCompleted = false;
                                    _position = Duration.zero;
                                  });
                                  // Frisch starten ohne release/Neuinstanz
                                  await player.play(_source.audio);
                                  return;
                                }

                                if (_isPlaying) {
                                  await player.pause();
                                } else {
                                  try {
                                    await player.resume();
                                  } catch (_) {}
                                }
                              } finally {
                                _audioBusy = false;
                              }
                            },
                            child: Container(
                              padding: const EdgeInsets.all(16),
                              decoration: BoxDecoration(
                                shape: BoxShape.circle,
                                gradient: const LinearGradient(
                                  begin: Alignment.topLeft,
                                  end: Alignment.bottomRight,
                                  colors: [
                                    Color(0xFFE91E63),
                                    AppColors.lightBlue,
                                    Color(0xFF00E5FF),
                                  ],
                                  stops: [0.0, 0.5, 1.0],
                                ),
                                boxShadow: [
                                  BoxShadow(
                                    color: Colors.black.withValues(alpha: 0.5),
                                    blurRadius: 8,
                                    spreadRadius: 2,
                                  ),
                                ],
                              ),
                              child: Icon(
                                _isPlaying ? Icons.pause : Icons.play_arrow,
                                size: 32,
                                color: Colors.white,
                              ),
                            ),
                          ),
                          // Reload Button
                          if (progress > 0.0 || _isPlaying) ...[
                            const SizedBox(width: 12),
                            GestureDetector(
                              onTap: () async {
                                if (_audioBusy) return;
                                _audioBusy = true;
                                try {
                                  await _ensureAudio();
                                  final player = _audioPlayer;
                                  if (player == null) return;
                                  try {
                                    await player.stop();
                                  } catch (_) {}
                                  setState(() => _hasCompleted = false);
                                  // Seek to zero, then start cleanly
                                  try {
                                    await player
                                        .seek(Duration.zero)
                                        .timeout(const Duration(seconds: 5));
                                  } catch (_) {}
                                  await player.play(_source.audio);
                                } finally {
                                  _audioBusy = false;
                                }
                              },
                              child: Container(
                                padding: const EdgeInsets.all(12),
                                decoration: BoxDecoration(
                                  shape: BoxShape.circle,
                                  color: Colors.black.withValues(alpha: 0.6),
                                  border: Border.all(
                                    color: Colors.white.withValues(alpha: 0.3),
                                    width: 2,
                                  ),
                                ),
                                child: const Icon(
                                  Icons.replay,
                                  size: 20,
                                  color: Colors.white,
                                ),
                              ),
                            ),
                          ],
                        ],
                      ),
                    ],
                  ),
                ),
              );
            },
          ),
        ),

        // Slider zum Vorspulen
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 24),
          child: SliderTheme(
            data: SliderThemeData(
              trackHeight: 2,
              thumbShape: const RoundSliderThumbShape(enabledThumbRadius: 6),
              overlayShape: const RoundSliderOverlayShape(overlayRadius: 12),
              activeTrackColor: AppColors.lightBlue,
              inactiveTrackColor: Colors.white.withValues(alpha: 0.3),
              thumbColor: AppColors.magenta,
            ),
            child: Slider(
              value: () {
                final durMs = (_audioPreviewCap ?? _duration).inMilliseconds;
                final posMs = _position.inMilliseconds;
                if (durMs <= 0) return 0.0;
                return (posMs / durMs).clamp(0.0, 1.0);
              }(),
              onChanged: (value) async {
                final durMs = (_audioPreviewCap ?? _duration).inMilliseconds;
                if (durMs <= 0) return;
                final player = _audioPlayer;
                if (player == null) return;

                setState(() => _hasCompleted = false);
                Duration newPos = Duration(
                  milliseconds: (value * durMs).toInt(),
                );
                // Sicher: nicht direkt auf das harte Ende springen
                if (_audioPreviewCap != null) {
                  final cap = _audioPreviewCap!;
                  final safeCap = Duration(
                    milliseconds: cap.inMilliseconds > 300
                        ? cap.inMilliseconds - 300
                        : cap.inMilliseconds,
                  );
                  if (newPos >= safeCap) newPos = safeCap;
                }
                if (_audioBusy) return;
                _audioBusy = true;
                try {
                  // Seek fehlschläge nicht durchreichen: unawaited mit catchError
                  unawaited(
                    player
                        .seek(newPos)
                        .timeout(const Duration(seconds: 3))
                        .catchError((_) {}),
                  );
                  // Nur fortsetzen wenn wir NICHT am safeCap sind (Preview-Limit)
                  final shouldResume = () {
                    if (_audioPreviewCap == null) return true;
                    final cap = _audioPreviewCap!;
                    final safeCap = Duration(
                      milliseconds: cap.inMilliseconds > 300
                          ? cap.inMilliseconds - 300
                          : cap.inMilliseconds,
                    );
                    return newPos < safeCap;
                  }();
                  if (shouldResume) {
                    if (player.state != PlayerState.playing) {
                      unawaited(player.resume().catchError((_) {}));
                    }
                  } else {
                    // Am Limit: sicherstellen, dass pausiert bleibt
                    unawaited(player.pause().catchError((_) {}));
                  }
                } finally {
                  _audioBusy = false;
                }
              },
            ),
          ),
        ),
        // Zeit-Anzeige
        Text(
          '${_formatTime(_position)} / ${_formatTime(_audioPreviewCap ?? _duration)}',
          style: const TextStyle(color: Colors.white70, fontSize: 11),
        ),
        const SizedBox(height: 4),
      ],
    );
  }

  String _formatTime(Duration d) {
    final m = d.inMinutes.toString().padLeft(2, '0');
    final s = (d.inSeconds % 60).toString().padLeft(2, '0');
    return '$m:$s';
  }

  Future<void> _ensureAudio() async {
    if (_audioPlayer != null) return;
    final p = AudioPlayer();
    _audioPlayer = p;
    await p.setReleaseMode(ReleaseMode.stop);
    p.onDurationChanged.listen((d) {
      if (!mounted) return;
      setState(() => _duration = d);
      // The server already clipped a paid visitor sample to the exact length.
      final isPreview = _limitedPreview;
      if (isPreview && d.inMilliseconds > 0) {
        final secs = d.inSeconds;
        final cap = (secs * 0.15).clamp(5, 25);
        _audioPreviewCap = _preview != null
            ? d
            : Duration(seconds: cap.toInt());
      } else {
        _audioPreviewCap = null;
      }
    });
    p.onPositionChanged.listen((pos) {
      if (!mounted) return;
      setState(() => _position = pos);
      // Preview-Limit erzwingen: statt Pause → LOOP auf 00:00
      if (_audioPreviewCap != null) {
        final ms = _audioPreviewCap!.inMilliseconds;
        final safeCap = Duration(milliseconds: ms > 200 ? ms - 200 : ms);
        if (pos >= safeCap) {
          _loopAudioToStart();
        }
      }
    });
    p.onPlayerStateChanged.listen((s) {
      if (!mounted) return;
      setState(() => _isPlaying = s == PlayerState.playing);
    });
    p.onPlayerComplete.listen((_) {
      // Natürliches Ende → ebenfalls loopen
      _loopAudioToStart();
    });
    await p.play(_source.audio);
  }

  void _loopAudioToStart() {
    final p = _audioPlayer;
    if (p == null || _isLoopingAudio) return;
    _isLoopingAudio = true;
    () async {
      try {
        try {
          await p.pause();
        } catch (_) {}
        try {
          await p
              .seek(Duration.zero)
              .timeout(const Duration(milliseconds: 500));
        } catch (_) {}
        try {
          await p.resume();
        } catch (_) {}
        if (mounted) {
          setState(() {
            _hasCompleted = false;
            _position = Duration.zero;
            _isPlaying = true;
          });
        }
      } finally {
        _isLoopingAudio = false;
      }
    }();
  }

  Widget _buildDocumentContent() {
    final thumb = widget.media.thumbUrl;
    Widget documentPage() {
      if (_documentPage == null) return _buildDocumentIcon();
      return FutureBuilder<Uint8List?>(
        future: _documentPage,
        builder: (_, snapshot) {
          if (snapshot.connectionState == ConnectionState.waiting) {
            return const CircularProgressIndicator();
          }
          final bytes = snapshot.data;
          return bytes == null
              ? _buildDocumentIcon()
              : Image.memory(bytes, fit: BoxFit.contain);
        },
      );
    }

    return Column(
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        Flexible(
          child: thumb != null && thumb.isNotEmpty
              ? Image(
                  image: GalleryNetworkThumbnail.forViewer(thumb),
                  fit: BoxFit.contain,
                  errorBuilder: (_, _, _) => documentPage(),
                )
              : documentPage(),
        ),
        const SizedBox(height: 12),
        Text(
          widget.media.originalFileName ?? 'Dokument',
          style: const TextStyle(
            color: Colors.white,
            fontWeight: FontWeight.w600,
          ),
          maxLines: 2,
          overflow: TextOverflow.ellipsis,
          textAlign: TextAlign.center,
        ),
      ],
    );
  }

  Widget _buildMusicIcon() {
    return Container(
      width: 300,
      height: 300,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(12),
        gradient: LinearGradient(
          colors: [
            AppColors.magenta.withValues(alpha: 0.3),
            AppColors.lightBlue.withValues(alpha: 0.3),
          ],
        ),
      ),
      child: const Icon(Icons.music_note, size: 100, color: Colors.white54),
    );
  }

  Widget _buildDocumentIcon() {
    return Container(
      width: 300,
      height: 400,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(12),
        gradient: LinearGradient(
          colors: [
            AppColors.magenta.withValues(alpha: 0.3),
            AppColors.lightBlue.withValues(alpha: 0.3),
          ],
        ),
      ),
      child: const Icon(Icons.description, size: 100, color: Colors.white54),
    );
  }

  Widget _buildErrorWidget() {
    return Center(
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Icon(
            Icons.error_outline,
            size: 64,
            color: Colors.white.withValues(alpha: 0.5),
          ),
          const SizedBox(height: 16),
          Text(
            'Fehler beim Laden',
            style: TextStyle(
              color: Colors.white.withValues(alpha: 0.7),
              fontSize: 16,
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildFooter() {
    final price = widget.media.price ?? 0.0;
    final isFree = price == 0.0;

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Colors.black.withValues(alpha: 0.3),
        borderRadius: const BorderRadius.vertical(bottom: Radius.circular(16)),
      ),
      child: Column(
        children: [
          // Preis: Cash + Credits
          if (_bundleOnly)
            Text(context.watch<LocalizationService>().t('gallery.bundle.only'))
          else if (isFree)
            Text(
              'KOSTENLOS',
              style: TextStyle(
                color: Colors.white.withValues(alpha: 0.7),
                fontSize: 14,
                fontWeight: FontWeight.w500,
              ),
            )
          else
            Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                // Cash-Preis
                Text(
                  '${price.toStringAsFixed(2)} ${mediaCurrencySymbol(widget.media.currency)}',
                  style: TextStyle(
                    color: Colors.white.withValues(alpha: 0.7),
                    fontSize: 14,
                    fontWeight: FontWeight.w500,
                  ),
                ),
                const SizedBox(width: 12),
                // Credits-Preis mit GMBC Diamant
                Row(
                  children: [
                    ShaderMask(
                      shaderCallback: (bounds) => const LinearGradient(
                        colors: [
                          Color(0xFFE91E63), // Magenta
                          AppColors.lightBlue, // Blue
                          Color(0xFF00E5FF), // Cyan
                        ],
                      ).createShader(bounds),
                      child: const Icon(
                        Icons.diamond,
                        color: Colors.white,
                        size: 16,
                      ),
                    ),
                    const SizedBox(width: 4),
                    Text(
                      widget.media.priceInCredits?.toString() ?? '—',
                      style: TextStyle(
                        color: Colors.white.withValues(alpha: 0.7),
                        fontSize: 14,
                        fontWeight: FontWeight.w500,
                      ),
                    ),
                  ],
                ),
              ],
            ),

          const SizedBox(height: 12),

          // Buttons
          Row(
            children: [
              // X Button
              IconButton(
                icon: const Icon(Icons.close, color: Colors.white, size: 28),
                onPressed: () => Navigator.pop(context),
              ),

              const Spacer(),

              // Annehmen mit GMBC Gradient Text
              if (!widget.isPurchased &&
                  !_bundleOnly &&
                  widget.occurrence?['previewOnly'] != true &&
                  widget.onPurchase != null)
                ElevatedButton(
                  onPressed: widget.onPurchase,
                  style: ElevatedButton.styleFrom(
                    backgroundColor: Colors.white,
                    padding: const EdgeInsets.symmetric(
                      vertical: 14,
                      horizontal: 32,
                    ),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(8),
                    ),
                  ),
                  child: ShaderMask(
                    shaderCallback: (bounds) => const LinearGradient(
                      colors: [AppColors.magenta, AppColors.lightBlue],
                    ).createShader(bounds),
                    child: Text(
                      isFree ? 'Annehmen' : 'Kaufen',
                      style: const TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.bold,
                        color: Colors.white,
                      ),
                    ),
                  ),
                ),
            ],
          ),
        ],
      ),
    );
  }

  String _getMediaTypeLabel() {
    switch (widget.media.type) {
      case AvatarMediaType.image:
        return 'Bild';
      case AvatarMediaType.video:
        return 'Video';
      case AvatarMediaType.audio:
        return 'Audio';
      case AvatarMediaType.document:
        return 'Dokument';
    }
  }
}

// Video Player Widget
class _VideoPlayerWidget extends StatefulWidget {
  final TimelinePreviewSource source;
  final bool preview; // true = auf Vorschaudauer begrenzen
  final bool clipped;

  const _VideoPlayerWidget({
    required this.source,
    this.preview = false,
    this.clipped = false,
  });

  @override
  State<_VideoPlayerWidget> createState() => _VideoPlayerWidgetState();
}

class _VideoPlayerWidgetState extends State<_VideoPlayerWidget> {
  late VideoPlayerController _controller;
  bool _isInitialized = false;
  bool _failed = false;
  Duration? _previewCap;

  @override
  void initState() {
    super.initState();
    _controller = widget.source.video()
      ..initialize()
          .then((_) {
            if (mounted) {
              setState(() => _isInitialized = true);
              if (widget.clipped) _controller.setLooping(true);
              // Browsers may require a fresh play gesture after the preview was generated.
              _controller.play().catchError((_) {});
              if (widget.preview && !widget.clipped) {
                final d = _controller.value.duration;
                if (d.inMilliseconds > 0) {
                  final secs = d.inSeconds;
                  final cap = (secs * 0.15).clamp(5, 25);
                  _previewCap = Duration(seconds: cap.toInt());
                  _controller.addListener(_enforcePreview);
                }
              }
            }
          })
          .catchError((_) {
            if (mounted) setState(() => _failed = true);
          });
  }

  @override
  void dispose() {
    _controller.removeListener(_enforcePreview);
    _controller.dispose();
    super.dispose();
  }

  void _enforcePreview() {
    if (!mounted) return;
    if (_previewCap == null) return;
    if (!_controller.value.isInitialized) return;
    final pos = _controller.value.position;
    final dur = _controller.value.duration;
    // Sicherheitsabstand 200ms und nie über tatsächliche Dauer
    final rawCap = _previewCap!;
    final capBase = (dur.inMilliseconds > 0 && rawCap > dur) ? dur : rawCap;
    final cap = Duration(
      milliseconds: capBase.inMilliseconds > 200
          ? capBase.inMilliseconds - 200
          : capBase.inMilliseconds,
    );
    if (pos >= cap) {
      try {
        // LOOP: auf 0 setzen und weiter abspielen
        _controller.seekTo(Duration.zero);
        _controller.play();
      } catch (_) {}
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_failed) {
      return const Center(child: Text('Video konnte nicht geladen werden'));
    }
    if (!_isInitialized) {
      return const Center(
        child: CircularProgressIndicator(color: AppColors.lightBlue),
      );
    }

    return Column(
      children: [
        Expanded(
          child: Center(
            child: AspectRatio(
              aspectRatio: _controller.value.aspectRatio,
              child: VideoPlayer(_controller),
            ),
          ),
        ),
        Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            IconButton(
              tooltip: 'Von Anfang an',
              icon: const Icon(Icons.replay),
              onPressed: () async {
                await _controller.seekTo(Duration.zero);
                if (mounted) await _controller.play();
              },
            ),
            IconButton(
              tooltip: 'Pause',
              icon: const Icon(Icons.pause),
              onPressed: _controller.pause,
            ),
            IconButton(
              tooltip: 'Abspielen',
              icon: const Icon(Icons.play_arrow),
              onPressed: _controller.play,
            ),
          ],
        ),
      ],
    );
  }
}

// Waveform mit Progress-Färbung (1:1 wie media_gallery)
class _StaticWaveformPainter extends CustomPainter {
  final double progress;

  _StaticWaveformPainter({this.progress = 0.0});

  @override
  void paint(Canvas canvas, Size size) {
    final barWidth = 1.0;
    final spacing = 1.5;
    final totalBars = (size.width / (barWidth + spacing)).floor();
    final random = Random(12345);

    for (int i = 0; i < totalBars; i++) {
      final x = i * (barWidth + spacing);
      final barProgress = i / totalBars;

      // Realistische Höhenverteilung
      double heightFactor;
      final randomVal = random.nextDouble();
      if (randomVal < 0.05) {
        heightFactor = 0.85 + random.nextDouble() * 0.15;
      } else if (randomVal < 0.15) {
        heightFactor = 0.65 + random.nextDouble() * 0.2;
      } else if (randomVal < 0.40) {
        heightFactor = 0.4 + random.nextDouble() * 0.25;
      } else if (randomVal < 0.70) {
        heightFactor = 0.25 + random.nextDouble() * 0.15;
      } else {
        heightFactor = 0.1 + random.nextDouble() * 0.15;
      }

      final barHeight = size.height * heightFactor;
      final y1 = (size.height - barHeight) / 2;
      final y2 = y1 + barHeight;

      // Farbe: GMBC Gradient für abgespielte Bars, grau für Rest
      final paint = Paint()
        ..strokeWidth = 1.0
        ..strokeCap = StrokeCap.square;

      if (barProgress <= progress) {
        // Abgespielt: GMBC Gradient
        final gradientProgress = barProgress / (progress == 0 ? 1 : progress);
        final color = Color.lerp(
          const Color(0xFFE91E63), // Magenta
          const Color(0xFF00E5FF), // Cyan
          gradientProgress,
        )!;
        paint.color = color;
      } else {
        // Noch nicht abgespielt: dunkelgrau
        paint.color = Colors.black.withValues(alpha: 0.6);
      }

      canvas.drawLine(Offset(x, y1), Offset(x, y2), paint);
    }
  }

  @override
  bool shouldRepaint(_StaticWaveformPainter oldDelegate) =>
      oldDelegate.progress != progress;
}
