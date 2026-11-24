import 'dart:typed_data';
import 'package:crop_your_image/crop_your_image.dart' as cyi;
import 'package:flutter/material.dart';
import 'package:image/image.dart' as img;
import 'package:provider/provider.dart';
import '../../services/localization_service.dart';
import '../../theme/app_theme.dart';

class ProfileImageCropDialog extends StatefulWidget {
  final Uint8List image;
  const ProfileImageCropDialog({super.key, required this.image});

  static Uint8List prepare(Uint8List bytes) {
    img.Image? decoded;
    try {
      decoded = img.decodeImage(bytes);
    } on RangeError {
      throw const FormatException('JPEG / PNG / WebP');
    }
    if (decoded == null) throw const FormatException('JPEG / PNG / WebP');
    var image = img.bakeOrientation(decoded);
    if (image.width > 2048 || image.height > 2048) {
      image = img.copyResize(
        image,
        width: image.width > image.height ? 2048 : null,
        height: image.height >= image.width ? 2048 : null,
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
              child: cyi.Crop(
                controller: controller,
                image: widget.image,
                aspectRatio: 9 / 16,
                baseColor: Colors.black,
                maskColor: Colors.black38,
                onStatusChanged: (status) {
                  final canCrop = status == cyi.CropStatus.ready;
                  if (mounted && ready != canCrop) {
                    setState(() => ready = canCrop);
                  }
                },
                onCropped: (result) {
                  if (!mounted || ModalRoute.of(context)?.isCurrent != true) {
                    return;
                  }
                  Navigator.pop(context, result);
                },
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
                      onPressed: ready && !submitted
                          ? () {
                              setState(() => submitted = true);
                              controller.crop();
                            }
                          : null,
                      child: Text(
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
