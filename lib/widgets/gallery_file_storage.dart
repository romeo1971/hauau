import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../services/gallery_storage.dart';
import '../services/localization_service.dart';

class GalleryStoragePreview extends StatelessWidget {
  const GalleryStoragePreview({
    super.key,
    required this.height,
    required this.name,
    required this.preview,
    required this.locked,
    required this.selected,
    required this.onOpen,
    required this.onSelect,
  });

  final double height;
  final String name;
  final Widget? preview;
  final bool locked, selected;
  final VoidCallback? onOpen, onSelect;

  @override
  Widget build(BuildContext context) => ClipRRect(
    borderRadius: BorderRadius.circular(12),
    child: SizedBox(
      height: height,
      width: double.infinity,
      child: Stack(
        fit: StackFit.expand,
        children: [
          ?preview,
          Material(
            color: preview == null
                ? Colors.white10
                : locked
                ? Colors.black54
                : Colors.transparent,
            child: InkWell(
              onTap: onOpen,
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  if (locked)
                    const Flexible(
                      child: Icon(Icons.lock_outline, color: Colors.white),
                    ),
                  if (locked || preview == null)
                    Flexible(
                      child: Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 6),
                        child: Text(
                          name,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          textAlign: TextAlign.center,
                          style: const TextStyle(
                            fontSize: 12,
                            color: Colors.white,
                          ),
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
          if (onSelect != null)
            PositionedDirectional(
              end: 0,
              top: 0,
              child: IconButton(
                tooltip: context.watch<LocalizationService>().t(
                  'avatars.details.delete',
                ),
                icon: Icon(
                  selected ? Icons.check_circle : Icons.delete_outline,
                  color: selected ? Colors.redAccent : Colors.white,
                ),
                onPressed: onSelect,
              ),
            ),
        ],
      ),
    ),
  );
}

class GalleryStorageButton extends StatelessWidget {
  const GalleryStorageButton({
    super.key,
    required this.file,
    required this.locked,
    required this.busy,
    required this.retry,
    required this.onPressed,
  });

  final GalleryFileSpace? file;
  final bool locked, busy, retry;
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    final tier = file?.tier;
    return Tooltip(
      message: loc.t(
        retry
            ? 'storage.assignmentError'
            : locked
            ? 'storage.fileLocked'
            : 'storage.fileTier',
      ),
      child: TextButton(
        style: TextButton.styleFrom(
          padding: const EdgeInsets.symmetric(horizontal: 4),
          foregroundColor: locked ? Colors.white : Colors.white70,
          minimumSize: const Size(0, 34),
          tapTargetSize: MaterialTapTargetSize.shrinkWrap,
        ),
        onPressed: busy ? null : onPressed,
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (busy)
              const SizedBox.square(
                dimension: 14,
                child: CircularProgressIndicator(strokeWidth: 1.5),
              )
            else
              Icon(
                retry
                    ? Icons.refresh
                    : locked
                    ? Icons.lock_outline
                    : Icons.cloud_outlined,
                size: 15,
              ),
            const SizedBox(width: 4),
            Flexible(
              child: Text(
                retry
                    ? loc.t('offer.retry')
                    : tier == null
                    ? '—'
                    : loc.t(
                        tier == 'basic' ? 'storage.basic' : 'storage.premium',
                      ),
                style: const TextStyle(fontSize: 12),
              ),
            ),
            if (tier != null && !retry) const Icon(Icons.expand_more, size: 16),
          ],
        ),
      ),
    );
  }
}

class GalleryFileStorageDialog extends StatelessWidget {
  const GalleryFileStorageDialog({
    super.key,
    required this.storage,
    required this.file,
    required this.name,
    required this.canDelete,
  });

  final GalleryStorage storage;
  final GalleryFileSpace file;
  final String name;
  final bool canDelete;

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    final locale = Localizations.localeOf(context).toString();
    final number = NumberFormat.decimalPatternDigits(
      locale: locale,
      decimalDigits: 1,
    );
    String size(int bytes) => bytes >= 1000000000
        ? '${number.format(bytes / 1e9)} GB'
        : '${number.format(bytes / 1e6)} MB';
    void choose(String action) => Navigator.pop(context, action);
    return ListenableBuilder(
      listenable: storage,
      builder: (context, _) {
        final status = storage.status!;
        bool full(String tier) =>
            file.tier != tier &&
            status.used[tier]! + file.bytes > status.limits[tier]!;
        String usage(String tier) {
          final used = size(status.used[tier]!);
          if (tier == 'premium' && !status.premium) return used;
          final label = loc.t(
            'storage.used',
            params: {'used': used, 'limit': size(status.limits[tier]!)},
          );
          return full(tier) ? '$label\n${loc.t('storage.full')}' : label;
        }

        return AlertDialog(
          scrollable: true,
          title: Text(loc.t('storage.fileTier')),
          content: SizedBox(
            width: 340,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(name, maxLines: 2, overflow: TextOverflow.ellipsis),
                Text(
                  size(file.bytes),
                  style: Theme.of(context).textTheme.bodySmall,
                ),
                if (status.locked(file))
                  Padding(
                    padding: const EdgeInsets.only(top: 12),
                    child: Text(loc.t('storage.fileLocked')),
                  ),
                for (final tier in GalleryStorageStatus.tiers)
                  if (tier == 'basic' || status.premium || file.tier == tier)
                    ListTile(
                      contentPadding: EdgeInsets.zero,
                      title: Text(
                        loc.t(
                          tier == 'basic' ? 'storage.basic' : 'storage.premium',
                        ),
                      ),
                      subtitle: Text(usage(tier)),
                      trailing: Icon(
                        file.tier == tier
                            ? Icons.check_circle_outline
                            : Icons.chevron_right,
                      ),
                      onTap: file.tier == tier || storage.busy || full(tier)
                          ? null
                          : () => choose(tier),
                    ),
                const Divider(),
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(loc.t('campaignShop.downloadFile')),
                  trailing: const Icon(Icons.download_outlined),
                  onTap: () => choose('download'),
                ),
                if (canDelete)
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(loc.t('avatars.details.delete')),
                    trailing: const Icon(Icons.delete_outline),
                    onTap: () => choose('delete'),
                  ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context),
              child: Text(loc.t('buttons.cancel')),
            ),
          ],
        );
      },
    );
  }
}
