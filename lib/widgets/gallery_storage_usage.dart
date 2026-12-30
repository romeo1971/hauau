import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../models/media_models.dart';
import '../services/avatar_section_session.dart';
import '../services/localization_service.dart';
import '../services/media_service.dart';

/// Sizes of the original files represented by the four gallery tabs.
class GalleryStorageUsage extends StatefulWidget {
  const GalleryStorageUsage({super.key, required this.visit});

  final AvatarSectionSession visit;

  @override
  State<GalleryStorageUsage> createState() => _GalleryStorageUsageState();
}

class _GalleryStorageUsageState extends State<GalleryStorageUsage> {
  static const types = [
    AvatarMediaType.image,
    AvatarMediaType.video,
    AvatarMediaType.document,
    AvatarMediaType.audio,
  ];
  @override
  Widget build(BuildContext context) {
    final locale = Localizations.localeOf(context).toString();
    final mb = NumberFormat.decimalPatternDigits(
      locale: locale,
      decimalDigits: 1,
    );
    final gb = NumberFormat.decimalPatternDigits(
      locale: locale,
      decimalDigits: 4,
    );
    final sizes = widget.visit.galleryStorage.status?.bytesByCollection;
    final amounts = [
      for (final type in types)
        sizes == null ? null : sizes[MediaService.collectionName(type)] ?? 0,
    ];
    final values = [
      for (final bytes in amounts) bytes == null ? '—' : mb.format(bytes / 1e6),
    ];
    final sum = amounts.every((v) => v != null)
        ? gb.format(amounts.whereType<int>().fold(0, (a, b) => a + b) / 1e9)
        : '—';
    final totalView = widget.visit.galleryCache.showTotalSize;
    final text = totalView ? '$sum GB' : values.join(' | ');
    final loc = context.watch<LocalizationService>();
    final details = [
      for (var i = 0; i < types.length; i++)
        '${loc.t('campaignShop.${types[i].name}')}  ${values[i]} MB',
    ].join('\n');
    return Tooltip(
      message: details,
      excludeFromSemantics: true,
      child: Semantics(
        button: true,
        label: totalView ? text : details,
        excludeSemantics: true,
        onTap: _toggle,
        child: InkWell(
          onTap: _toggle,
          child: SizedBox.expand(
            child: Padding(
              padding: const EdgeInsets.only(left: 15, right: 4),
              child: Align(
                alignment: Alignment.centerLeft,
                child: Text(
                  text,
                  style: const TextStyle(fontSize: 9, color: Colors.white),
                  maxLines: 2,
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  void _toggle() => setState(() {
    final cache = widget.visit.galleryCache;
    cache.showTotalSize = !cache.showTotalSize;
  });
}
