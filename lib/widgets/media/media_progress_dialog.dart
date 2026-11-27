import 'dart:async';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../../services/localization_service.dart';
import '../../theme/app_theme.dart';

/// Dismiss only this operation's dialog, including when another route is above it.
Future<T> withMediaDialog<T>(
  BuildContext context,
  WidgetBuilder builder,
  Future<T> Function() operation,
) async {
  final navigator = Navigator.of(context, rootNavigator: true);
  final route = DialogRoute<void>(
    context: context,
    themes: InheritedTheme.capture(from: context, to: navigator.context),
    barrierDismissible: false,
    builder: (context) => PopScope(canPop: false, child: builder(context)),
  );
  unawaited(navigator.push(route));
  try {
    return await operation();
  } finally {
    if (route.isActive) navigator.removeRoute(route);
  }
}

Future<void> withProfilePhotoUploadProgress(
  BuildContext context,
  Uint8List photo,
  Future<void> Function(ValueChanged<double> onProgress) upload,
) async {
  final progress = ValueNotifier<double?>(null);
  try {
    await withMediaDialog<void>(
      context,
      (_) => Dialog(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Flexible(child: Image.memory(photo, fit: BoxFit.contain)),
              const SizedBox(height: 12),
              ValueListenableBuilder<double?>(
                valueListenable: progress,
                builder: (_, fraction, _) =>
                    PhotoUploadStatus(fraction: fraction),
              ),
            ],
          ),
        ),
      ),
      () => upload((fraction) => progress.value = fraction.clamp(0.0, 1.0)),
    );
  } finally {
    progress.dispose();
  }
}

class PhotoUploadStatus extends StatelessWidget {
  const PhotoUploadStatus({
    super.key,
    required this.fraction,
    this.preparing = false,
  });

  final double? fraction;
  final bool preparing;

  @override
  Widget build(BuildContext context) {
    final transferred = fraction == 1.0;
    final loc = context.watch<LocalizationService>();
    final label = loc.t(switch ((preparing, transferred)) {
      (true, _) => 'avatars.setup.preparingPhoto',
      (_, true) => 'avatars.details.savingData',
      _ => 'avatars.details.uploadImagesTitle',
    });
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          fraction == null ? label : '$label  ${(fraction! * 100).floor()} %',
          textAlign: TextAlign.center,
        ),
        const SizedBox(height: 6),
        LinearProgressIndicator(
          value: transferred ? null : fraction,
          color: AppColors.lightBlue,
          backgroundColor: AppColors.darkGrey,
          semanticsLabel: label,
        ),
      ],
    );
  }
}
