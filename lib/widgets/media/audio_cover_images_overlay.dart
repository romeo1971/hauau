import 'dart:typed_data';
import 'package:flutter/material.dart';
import '../../services/localization_service.dart';
import 'package:provider/provider.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:image_picker/image_picker.dart';
import 'package:crop_your_image/crop_your_image.dart' as cyi;
import 'package:image/image.dart' as img;
import '../../models/media_models.dart';
import '../../theme/app_theme.dart';
import '../../services/audio_cover_service.dart';
import '../../services/audio_cover_draft.dart';

/// Audio Cover Images Overlay - zeigt 5 Platzhalter für Cover Images
/// Click auf Platzhalter → Upload + Crop (9:16 oder 16:9)
/// Click auf vorhandenes Image → Delete/Update
class AudioCoverImagesOverlay extends StatefulWidget {
  final AvatarMedia audioMedia;
  final Function(List<AudioCoverImage>) onImagesChanged;

  const AudioCoverImagesOverlay({
    super.key,
    required this.audioMedia,
    required this.onImagesChanged,
  });

  @override
  State<AudioCoverImagesOverlay> createState() =>
      _AudioCoverImagesOverlayState();
}

class _AudioCoverImagesOverlayState extends State<AudioCoverImagesOverlay> {
  AudioCoverDraft? _draft;
  final _picker = ImagePicker();
  final _coverService = AudioCoverService();
  bool _isUploading = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _loadCoverImages();
  }

  Future<void> _loadCoverImages() async {
    try {
      final covers = await _coverService.getCoverImages(
        widget.audioMedia,
        readDocument: true,
      );
      if (!mounted) return;
      setState(() {
        _draft = AudioCoverDraft(covers);
        _error = null;
      });
    } catch (e) {
      if (!mounted) return;
      setState(
        () => _error = e is AudioCoverConflict
            ? e.toString()
            : 'Cover konnten nicht geladen werden.',
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final coverCount = List.generate(
      5,
      (index) => _draft?.at(index),
    ).whereType<AudioCoverImage>().length;

    return PopScope(
      canPop: !_isUploading,
      child: Dialog(
        backgroundColor: Colors.transparent,
        child: Stack(
          children: [
            Container(
              width: MediaQuery.of(context).size.width * 0.8,
              height: MediaQuery.of(context).size.height * 0.7,
              decoration: BoxDecoration(
                color: const Color(0xFF1E1E1E),
                borderRadius: BorderRadius.circular(16),
                boxShadow: [
                  BoxShadow(
                    color: Colors.black.withValues(alpha: 0.5),
                    blurRadius: 20,
                  ),
                ],
              ),
              child: Column(
                children: [
                  // Header
                  _buildHeader(coverCount),

                  // Grid mit 5 Platzhaltern
                  Expanded(
                    child: Padding(
                      padding: const EdgeInsets.all(24),
                      child: _draft != null
                          ? _buildCoverGrid()
                          : Center(
                              child: _error == null
                                  ? const CircularProgressIndicator()
                                  : TextButton(
                                      onPressed: _loadCoverImages,
                                      child: Text('$_error Erneut laden'),
                                    ),
                            ),
                    ),
                  ),

                  // Footer Buttons
                  if (_draft != null && _error != null)
                    Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 16),
                      child: Text(
                        _error!,
                        style: const TextStyle(color: Colors.white),
                      ),
                    ),
                  _buildFooter(),
                ],
              ),
            ),
            if (_isUploading)
              Positioned.fill(
                child: Container(
                  decoration: BoxDecoration(
                    color: Colors.black.withValues(alpha: 0.4),
                    borderRadius: BorderRadius.circular(16),
                  ),
                  child: const Center(
                    child: CircularProgressIndicator(
                      valueColor: AlwaysStoppedAnimation<Color>(
                        AppColors.magenta,
                      ),
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }

  Widget _buildHeader(int coverCount) {
    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: Colors.black.withValues(alpha: 0.3),
        borderRadius: const BorderRadius.vertical(top: Radius.circular(16)),
      ),
      child: Row(
        children: [
          // Icon
          Container(
            width: 40,
            height: 40,
            decoration: BoxDecoration(
              gradient: const LinearGradient(
                colors: [AppColors.magenta, AppColors.lightBlue],
              ),
              borderRadius: BorderRadius.circular(8),
            ),
            child: const Icon(Icons.image, color: Colors.white, size: 20),
          ),
          const SizedBox(width: 12),

          // Titel
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'Audio Cover Images',
                  style: TextStyle(
                    color: Colors.white,
                    fontSize: 18,
                    fontWeight: FontWeight.bold,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  '$coverCount / 5 Cover',
                  style: TextStyle(
                    color: Colors.white.withValues(alpha: 0.6),
                    fontSize: 12,
                  ),
                ),
              ],
            ),
          ),

          // Close Button
          IconButton(
            icon: const Icon(Icons.close, color: Colors.white),
            onPressed: _isUploading ? null : () => Navigator.pop(context),
          ),
        ],
      ),
    );
  }

  Widget _buildCoverGrid() {
    // Vertikales Scrolling, 2 Portrait nebeneinander, Landscape volle Breite
    return LayoutBuilder(
      builder: (context, constraints) {
        final availableWidth = constraints.maxWidth;

        return ListView.builder(
          itemCount: 5,
          itemBuilder: (context, index) {
            return Padding(
              padding: EdgeInsets.only(bottom: index == 4 ? 0 : 16),
              child: _buildCoverPlaceholder(index, availableWidth),
            );
          },
        );
      },
    );
  }

  Widget _buildCoverPlaceholder(int index, double availableWidth) {
    final coverImage = _draft!.at(index);
    final isEmpty = coverImage == null;

    // Portrait (9:16): halbe Breite, Landscape (16:9): volle Breite
    final bool isPortrait = isEmpty || coverImage.aspectRatio < 1.0;

    if (isPortrait) {
      // Portrait: halbe Breite, AspectRatio 9:16
      return Center(
        child: SizedBox(
          width: availableWidth / 2,
          child: AspectRatio(
            aspectRatio: 9 / 16,
            child: MouseRegion(
              cursor: SystemMouseCursors.click,
              child: GestureDetector(
                onTap: () =>
                    isEmpty ? _addCoverImage(index) : _showImageOptions(index),
                child: Container(
                  decoration: BoxDecoration(
                    color: Colors.white.withValues(alpha: 0.05),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(
                      color: isEmpty
                          ? Colors.white.withValues(alpha: 0.2)
                          : AppColors.magenta.withValues(alpha: 0.5),
                      width: 2,
                    ),
                  ),
                  child: isEmpty
                      ? _buildEmptyPlaceholder(index)
                      : _buildCoverPreview(coverImage),
                ),
              ),
            ),
          ),
        ),
      );
    } else {
      // Landscape: volle Breite, AspectRatio 16:9
      return AspectRatio(
        aspectRatio: 16 / 9,
        child: MouseRegion(
          cursor: SystemMouseCursors.click,
          child: GestureDetector(
            onTap: () =>
                isEmpty ? _addCoverImage(index) : _showImageOptions(index),
            child: Container(
              decoration: BoxDecoration(
                color: Colors.white.withValues(alpha: 0.05),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(
                  color: isEmpty
                      ? Colors.white.withValues(alpha: 0.2)
                      : AppColors.magenta.withValues(alpha: 0.5),
                  width: 2,
                ),
              ),
              child: isEmpty
                  ? _buildEmptyPlaceholder(index)
                  : _buildCoverPreview(coverImage),
            ),
          ),
        ),
      );
    }
  }

  Widget _buildEmptyPlaceholder(int index) {
    // Default Upload Layout: Icon + "Cover X" + "Hinzufügen"
    return Column(
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        // Icon mit "+"
        Container(
          width: 64,
          height: 64,
          decoration: BoxDecoration(
            color: Colors.white.withValues(alpha: 0.1),
            borderRadius: BorderRadius.circular(12),
          ),
          child: Stack(
            children: [
              const Center(
                child: Icon(
                  Icons.image_outlined,
                  color: Colors.white54,
                  size: 32,
                ),
              ),
              Positioned(
                right: 4,
                top: 4,
                child: Container(
                  width: 20,
                  height: 20,
                  decoration: BoxDecoration(
                    color: AppColors.magenta,
                    shape: BoxShape.circle,
                    border: Border.all(color: Colors.white, width: 1.5),
                  ),
                  child: const Icon(Icons.add, color: Colors.white, size: 12),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),
        // "Cover X"
        Text(
          context.watch<LocalizationService>().t(
            'gallery.coverNumber',
            params: {'number': '${index + 1}'},
          ),
          style: const TextStyle(
            color: Colors.white,
            fontSize: 16,
            fontWeight: FontWeight.w600,
          ),
        ),
        const SizedBox(height: 4),
        // "Hinzufügen"
        Text(
          'Hinzufügen',
          style: TextStyle(
            color: Colors.white.withValues(alpha: 0.5),
            fontSize: 13,
          ),
        ),
      ],
    );
  }

  Widget _buildCoverPreview(AudioCoverImage coverImage) {
    final isPortrait = coverImage.aspectRatio < 1.0;
    final bytes = _draft!.bytesAt(coverImage.index);
    return ClipRRect(
      borderRadius: BorderRadius.circular(10),
      child: Stack(
        fit: StackFit.expand,
        children: [
          // Cover Image Thumbnail mit korrekter Orientierung (9:16 oder 16:9)
          Image(
            image: bytes != null
                ? MemoryImage(bytes)
                : NetworkImage(coverImage.url),
            fit: BoxFit.cover,
            errorBuilder: (context, error, stack) => Container(
              color: Colors.grey.shade800,
              child: const Icon(Icons.broken_image, color: Colors.white54),
            ),
          ),

          // Aspect Ratio Badge
          Positioned(
            top: 8,
            right: 8,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
              decoration: BoxDecoration(
                color: Colors.black.withValues(alpha: 0.7),
                borderRadius: BorderRadius.circular(4),
              ),
              child: Text(
                coverImage.aspectRatio > 1 ? '16:9' : '9:16',
                style: const TextStyle(
                  color: Colors.white,
                  fontSize: 10,
                  fontWeight: FontWeight.bold,
                ),
              ),
            ),
          ),

          // Index Badge + Maße
          Positioned(
            top: 8,
            left: 8,
            child: Container(
              width: 24,
              height: 24,
              decoration: BoxDecoration(
                gradient: const LinearGradient(
                  colors: [AppColors.magenta, AppColors.lightBlue],
                ),
                shape: BoxShape.circle,
              ),
              child: Center(
                child: Text(
                  '${coverImage.index + 1}',
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 12,
                    fontWeight: FontWeight.bold,
                  ),
                ),
              ),
            ),
          ),
          // Aspect Ratio Badge unten links
          Positioned(
            bottom: 8,
            left: 8,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
              decoration: BoxDecoration(
                color: Colors.black.withValues(alpha: 0.6),
                borderRadius: BorderRadius.circular(4),
              ),
              child: Text(
                isPortrait ? '9:16' : '16:9',
                style: const TextStyle(color: Colors.white, fontSize: 10),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildFooter() {
    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: Colors.black.withValues(alpha: 0.2),
        borderRadius: const BorderRadius.vertical(bottom: Radius.circular(16)),
      ),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.end,
        children: [
          // Info Text
          Expanded(
            child: Text(
              'Tipp: Mindestens 1 Cover empfohlen. Bilder rotieren im Chat.',
              style: TextStyle(
                color: Colors.white.withValues(alpha: 0.5),
                fontSize: 11,
              ),
            ),
          ),

          // Abbrechen
          TextButton(
            onPressed: _isUploading ? null : () => Navigator.pop(context),
            child: Text(
              context.watch<LocalizationService>().t('buttons.cancel'),
            ),
          ),
          const SizedBox(width: 12),

          // Fertig
          ElevatedButton(
            onPressed: _draft == null || _isUploading ? null : _onFinish,
            style: ElevatedButton.styleFrom(backgroundColor: AppColors.magenta),
            child: Text(
              context.watch<LocalizationService>().t('creatorLanding.save'),
            ),
          ),
        ],
      ),
    );
  }

  Future<void> _onFinish() async {
    final draft = _draft;
    if (draft == null || _isUploading) return;
    if (!draft.isChanged) {
      Navigator.pop(context);
      return;
    }
    setState(() {
      _isUploading = true;
      _error = null;
    });
    try {
      final updated = await _coverService.save(widget.audioMedia, draft);
      if (!mounted) return;
      widget.onImagesChanged(updated);
      Navigator.pop(context);
    } catch (error) {
      if (!mounted) return;
      setState(
        () => _error = error is AudioCoverConflict
            ? '$error Bitte den Dialog schließen und erneut öffnen.'
            : context.read<LocalizationService>().t(
                'avatars.details.saveFailed',
              ),
      );
    } finally {
      if (mounted) setState(() => _isUploading = false);
    }
  }

  /// Add Cover Image: Image Picker → Crop → Upload
  Future<void> _addCoverImage(int index) async {
    if (_isUploading) return;

    try {
      // 1. Image Picker (Galerie)
      final XFile? image = await _picker.pickImage(source: ImageSource.gallery);
      if (image == null) return;

      final bytes = await image.readAsBytes();
      Uint8List effectiveBytes = bytes;

      // Web: HEIC/unkompatible Formate abfangen und in sicheres JPEG wandeln
      if (kIsWeb) {
        img.Image? decoded;
        try {
          decoded = img.decodeImage(bytes);
        } catch (_) {
          decoded = null;
        }

        if (decoded == null) {
          if (mounted) {
            ScaffoldMessenger.of(context).showSnackBar(
              const SnackBar(
                content: Text(
                  'Dieses Bildformat wird im Web nicht unterstützt (z.B. HEIC). '
                  'Bitte JPEG/PNG verwenden oder mobil zuschneiden.',
                ),
              ),
            );
          }
          return;
        }

        const int maxSize = 2048;
        img.Image resized = decoded;
        if (decoded.width > maxSize || decoded.height > maxSize) {
          resized = img.copyResize(
            decoded,
            width: decoded.width > decoded.height ? maxSize : null,
            height: decoded.height >= decoded.width ? maxSize : null,
          );
        }
        effectiveBytes = Uint8List.fromList(
          img.encodeJpg(resized, quality: 95),
        );
      }

      // 2. Crop Dialog öffnen
      await _openCropDialog(effectiveBytes, index);
    } catch (e) {
      debugPrint('Error picking image: $e');
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text('Fehler beim Auswählen: $e')));
      }
    }
  }

  /// Crop Dialog (9:16 oder 16:9)
  Future<void> _openCropDialog(Uint8List imageBytes, int index) async {
    double currentAspect = 16 / 9; // Start standardmäßig mit 16:9
    final cropController = cyi.CropController();
    bool isCropping = false;

    await showDialog(
      context: context,
      barrierDismissible: false,
      builder: (ctx) {
        final strings = ctx.watch<LocalizationService>();
        return StatefulBuilder(
          builder: (ctx, setLocal) => AlertDialog(
            contentPadding: EdgeInsets.zero,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(12),
              side: const BorderSide(color: AppColors.magenta, width: 3),
            ),
            content: SizedBox(
              width: 480,
              height: 560,
              child: Column(
                children: [
                  // Header
                  Container(
                    padding: const EdgeInsets.all(12),
                    color: Colors.black.withValues(alpha: 0.3),
                    child: Row(
                      children: [
                        Text(
                          strings.t('avatars.details.cropImage'),
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 16,
                            fontWeight: FontWeight.bold,
                          ),
                        ),
                        const Spacer(),
                        // Aspect Ratio Buttons
                        _buildAspectButton('9:16', 9 / 16, currentAspect, () {
                          setLocal(() => currentAspect = 9 / 16);
                          cropController.aspectRatio = 9 / 16;
                        }),
                        const SizedBox(width: 8),
                        _buildAspectButton('16:9', 16 / 9, currentAspect, () {
                          setLocal(() => currentAspect = 16 / 9);
                          cropController.aspectRatio = 16 / 9;
                        }),
                      ],
                    ),
                  ),
                  // Crop Area
                  Expanded(
                    child: cyi.Crop(
                      key: ValueKey(
                        currentAspect,
                      ), // Force rebuild on aspect change
                      image: imageBytes,
                      controller: cropController,
                      aspectRatio: currentAspect,
                      withCircleUi: false,
                      baseColor: Colors.black,
                      maskColor: Colors.black.withValues(alpha: 0.7),
                      cornerDotBuilder: (size, edgeAlignment) => Container(
                        width: size,
                        height: size,
                        decoration: const BoxDecoration(
                          color: AppColors.lightBlue,
                          shape: BoxShape.circle,
                        ),
                      ),
                      onCropped: (result) {
                        if (!isCropping || !ctx.mounted) return;
                        if (result is cyi.CropSuccess) {
                          Navigator.pop(ctx);
                          if (!mounted) return;
                          setState(
                            () => _draft!.replace(
                              index,
                              result.croppedImage,
                              currentAspect,
                            ),
                          );
                        } else {
                          setLocal(() => isCropping = false);
                          ScaffoldMessenger.of(context).showSnackBar(
                            const SnackBar(
                              content: Text('Zuschnitt fehlgeschlagen.'),
                            ),
                          );
                        }
                      },
                    ),
                  ),
                  // Footer Buttons
                  Container(
                    padding: const EdgeInsets.all(12),
                    color: Colors.black.withValues(alpha: 0.3),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.end,
                      children: [
                        TextButton(
                          onPressed: isCropping
                              ? null
                              : () => Navigator.pop(ctx),
                          child: Text(strings.t('buttons.cancel')),
                        ),
                        const SizedBox(width: 8),
                        ElevatedButton(
                          onPressed: isCropping
                              ? null
                              : () {
                                  setLocal(() => isCropping = true);
                                  cropController.crop();
                                },
                          style: ElevatedButton.styleFrom(
                            backgroundColor: AppColors.magenta,
                          ),
                          child: isCropping
                              ? const SizedBox(
                                  width: 16,
                                  height: 16,
                                  child: CircularProgressIndicator(
                                    strokeWidth: 2,
                                    color: Colors.white,
                                  ),
                                )
                              : Text(strings.t('avatars.details.confirmApply')),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        );
      },
    );
  }

  Widget _buildAspectButton(
    String label,
    double aspect,
    double currentAspect,
    VoidCallback onTap,
  ) {
    final isActive = (aspect - currentAspect).abs() < 0.01;
    return GestureDetector(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
        decoration: BoxDecoration(
          gradient: isActive
              ? const LinearGradient(
                  colors: [AppColors.magenta, AppColors.lightBlue],
                )
              : null,
          color: isActive ? null : Colors.white.withValues(alpha: 0.1),
          borderRadius: BorderRadius.circular(6),
        ),
        child: Text(
          label,
          style: const TextStyle(
            color: Colors.white,
            fontSize: 12,
            fontWeight: FontWeight.bold,
          ),
        ),
      ),
    );
  }

  /// Delete / Update Dialog
  Future<void> _showImageOptions(int index) async {
    final strings = context.read<LocalizationService>();
    await showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(
          strings.t('gallery.coverNumber', params: {'number': '${index + 1}'}),
        ),
        content: Text(strings.t('common.chooseAction')),
        actions: [
          TextButton(
            onPressed: () {
              Navigator.pop(ctx);
              setState(() => _draft!.remove(index));
            },
            child: Text(
              strings.t('avatars.details.delete'),
              style: const TextStyle(color: Colors.red),
            ),
          ),
          TextButton(
            onPressed: () {
              Navigator.pop(ctx);
              _addCoverImage(index);
            },
            child: Text(strings.t('campaignAdmin.files.replace')),
          ),
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: Text(strings.t('buttons.cancel')),
          ),
        ],
      ),
    );
  }

  /// Delete Cover Image
  // Diese Methode wird nicht mehr direkt aufgerufen, da Deletes erst bei "Fertig" committet werden
}
