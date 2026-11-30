import 'dart:typed_data';
import 'package:crop_your_image/crop_your_image.dart' as cyi;
import 'package:flutter/foundation.dart' show compute, kIsWeb;
import 'package:flutter/material.dart';
import 'package:image/image.dart' as img;
import 'package:provider/provider.dart';
import '../../services/localization_service.dart';
import '../../theme/app_theme.dart';
import '../avatar_profile_fields.dart';
import '../../web/web_helpers.dart' as web;

class ProfileImageCropDialog extends StatefulWidget {
  final Uint8List image;
  final String? avatarId;
  const ProfileImageCropDialog({super.key, required this.image, this.avatarId});

  static const _maxEdge = 2048;

  static Future<Uint8List> prepareForCrop(Uint8List bytes) {
    const heifBrands = {
      'heic',
      'heix',
      'hevc',
      'hevx',
      'heim',
      'heis',
      'hevm',
      'hevs',
      'mif1',
      'msf1',
    };
    if (bytes.length >= 16 &&
        String.fromCharCodes(bytes, 4, 8) == 'ftyp' &&
        heifBrands.contains(String.fromCharCodes(bytes, 8, 12))) {
      return web.decodeProfileHeif(bytes, _maxEdge);
    }
    return compute(prepare, bytes);
  }

  static Uint8List prepare(Uint8List bytes) {
    img.Image? decoded;
    try {
      decoded = img.decodeImage(bytes);
    } catch (_) {
      // The native and browser codecs report malformed input differently.
      throw const FormatException('JPEG / PNG / WebP');
    }
    if (decoded == null) throw const FormatException('JPEG / PNG / WebP');
    var image = img.bakeOrientation(decoded);
    if (image.width > _maxEdge || image.height > _maxEdge) {
      image = img.copyResize(
        image,
        width: image.width > image.height ? _maxEdge : null,
        height: image.height >= image.width ? _maxEdge : null,
      );
    }
    return image.hasAlpha
        ? img.encodePng(image)
        : img.encodeJpg(image, quality: 95);
  }

  @override
  State<ProfileImageCropDialog> createState() => _ProfileImageCropDialogState();
}

class _ProfileImageCropDialogState extends State<ProfileImageCropDialog> {
  final controller = cyi.CropController();
  bool ready = false;
  bool submitted = false;
  Rect? imageCropRect;

  Future<void> _submit() async {
    if (!ready || submitted) return;
    final rect = imageCropRect;
    setState(() => submitted = true);
    await WidgetsBinding.instance.endOfFrame;
    if (!mounted || ModalRoute.of(context)?.isCurrent != true) return;
    if (kIsWeb && rect != null) {
      final bytes = await web.cropProfileImage(widget.image, rect);
      if (!mounted || ModalRoute.of(context)?.isCurrent != true) return;
      if (bytes != null) {
        Navigator.pop(context, cyi.CropSuccess(bytes));
        return;
      }
    }
    controller.crop();
  }

  @override
  Widget build(BuildContext context) {
    final loc = context.read<LocalizationService>();
    return Dialog(
      insetPadding: const EdgeInsets.all(16),
      backgroundColor: Colors.black,
      clipBehavior: Clip.hardEdge,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 900, maxHeight: 1200),
        child: Column(
          children: [
            Expanded(
              child: Stack(
                fit: StackFit.expand,
                children: [
                  IgnorePointer(
                    ignoring: submitted,
                    child: cyi.Crop(
                      controller: controller,
                      image: widget.image,
                      aspectRatio: 9 / 16,
                      onMoved: (_, rect) => imageCropRect = rect,
                      baseColor: Colors.black,
                      maskColor: Colors.black38,
                      onStatusChanged: (status) {
                        final canCrop = status == cyi.CropStatus.ready;
                        if (mounted && ready != canCrop) {
                          setState(() => ready = canCrop);
                        }
                      },
                      onCropped: (result) {
                        if (!mounted ||
                            ModalRoute.of(context)?.isCurrent != true) {
                          return;
                        }
                        Navigator.pop(context, result);
                      },
                    ),
                  ),
                  if (submitted)
                    if (imageCropRect case final Rect rect)
                      ColoredBox(
                        color: Colors.black,
                        child: FittedBox(
                          fit: BoxFit.contain,
                          child: SizedBox(
                            width: rect.width,
                            height: rect.height,
                            child: Stack(
                              children: [
                                Positioned(
                                  left: -rect.left,
                                  top: -rect.top,
                                  child: Image.memory(
                                    widget.image,
                                    excludeFromSemantics: true,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                ],
              ),
            ),
            if (!submitted && widget.avatarId != null)
              Semantics(
                container: true,
                explicitChildNodes: true,
                child: AvatarProfileFields(
                  key: ValueKey(widget.avatarId),
                  avatarId: widget.avatarId!,
                  compact: true,
                ),
              ),
            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(
                  child: FilledButton(
                    style: FilledButton.styleFrom(
                      backgroundColor: Colors.grey.shade800,
                      foregroundColor: Colors.white,
                    ),
                    onPressed: submitted ? null : () => Navigator.pop(context),
                    child: Text(loc.t('avatars.details.cancel')),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: DecoratedBox(
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(12),
                      gradient: Theme.of(
                        context,
                      ).extension<AppGradients>()!.magentaBlue,
                    ),
                    child: TextButton(
                      onPressed: ready && !submitted ? _submit : null,
                      child: submitted
                          ? SizedBox.square(
                              dimension: 20,
                              child: CircularProgressIndicator(
                                strokeWidth: 2,
                                color: Colors.white,
                                semanticsLabel: loc.t(
                                  'avatars.details.cropImage',
                                ),
                              ),
                            )
                          : Text(
                              loc.t('avatars.details.cropImage'),
                              style: const TextStyle(color: Colors.white),
                            ),
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
          ],
        ),
      ),
    );
  }
}
