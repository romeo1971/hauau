import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../models/media_models.dart';
import 'media_price_amount.dart';
import '../services/localization_service.dart';
import '../services/timeline_cart.dart';
import '../theme/app_theme.dart';
import 'media/timeline_media_overlay.dart';

IconData mediaTypeIcon(AvatarMediaType? type) => switch (type) {
  AvatarMediaType.image => Icons.image_outlined,
  AvatarMediaType.video => Icons.videocam_outlined,
  AvatarMediaType.document => Icons.description_outlined,
  AvatarMediaType.audio => Icons.audiotrack_outlined,
  null => Icons.apps,
};

class _TimelineMediaThumb extends StatelessWidget {
  final AvatarMedia media;
  final double size;
  const _TimelineMediaThumb(this.media, {required this.size});

  @override
  Widget build(BuildContext context) {
    final cover = media.coverImages?.firstOrNull;
    final url = [
      cover?.thumbUrl,
      cover?.url,
      media.thumbUrl,
      if (media.type == AvatarMediaType.image) media.url,
    ].whereType<String>().where((s) => s.isNotEmpty).firstOrNull;
    final fallback = Icon(mediaTypeIcon(media.type), color: Colors.white54);
    return ClipRRect(
      borderRadius: BorderRadius.circular(6),
      child: Container(
        color: Colors.black,
        width: size,
        height: size,
        child: url == null
            ? fallback
            : Image.network(
                url,
                fit: BoxFit.cover,
                errorBuilder: (_, _, _) => fallback,
              ),
      ),
    );
  }
}

Future<bool> confirmTimelineRemoval(
  BuildContext context,
  TimelineCartItem item,
) async {
  final loc = context.read<LocalizationService>();
  final confirmed = await showDialog<bool>(
    context: context,
    builder: (ctx) => AlertDialog(
      content: Text(
        loc.t(
          'campaignShop.confirmRemoveFile',
          params: {'name': item.media.fileName},
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(ctx, false),
          child: Text(loc.t('buttons.cancel')),
        ),
        FilledButton(
          onPressed: () => Navigator.pop(ctx, true),
          child: Text(loc.t('campaignShop.remove')),
        ),
      ],
    ),
  );
  return confirmed == true;
}

class TimelineSelectAll extends StatelessWidget {
  const TimelineSelectAll({
    super.key,
    required this.count,
    required this.checked,
    required this.onChanged,
  });

  final int count;
  final int checked;
  final ValueChanged<bool>? onChanged;

  @override
  Widget build(BuildContext context) {
    final all = checked > 0 && checked == count;
    final toggle = count == 0 || onChanged == null
        ? null
        : () => onChanged!(!all);
    return MergeSemantics(
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          GestureDetector(
            onTap: toggle,
            excludeFromSemantics: true,
            child: Text(context.watch<LocalizationService>().t('timeline.all')),
          ),
          Checkbox(
            activeColor: AppColors.lightBlue,
            tristate: true,
            value: checked == 0
                ? false
                : all
                ? true
                : null,
            onChanged: toggle == null ? null : (_) => toggle(),
          ),
        ],
      ),
    );
  }
}

class TimelineProductRow extends StatelessWidget {
  final TimelineCartItem item;
  final bool cash, showBothPrices, processing;
  final bool? selected;
  final ValueChanged<bool>? onSelect;
  final VoidCallback? onRemove;
  const TimelineProductRow({
    super.key,
    required this.item,
    required this.cash,
    this.showBothPrices = false,
    this.selected,
    this.onSelect,
    this.onRemove,
    this.processing = false,
  });

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    final media = item.media, photo = item.avatarPhoto;
    final credits = media.priceInCredits;
    final showCreditLine = showBothPrices && !item.free && credits != null;
    const removeWidth = 36.0;
    final showCash = cash || showBothPrices;
    final price = item.free
        ? loc.t('gallery.price.free')
        : showCash
        ? localizedMediaAmount(media.price ?? 0, media.currency, loc)
        : '${credits ?? '—'} ${loc.t('campaignShop.creditUnit')}';
    final available =
        item.sellerReady &&
        (showBothPrices
            ? item.cardAvailable || credits != null
            : cash
            ? item.cardAvailable
            : credits != null);
    final small = Theme.of(context).textTheme.bodySmall;
    final row = Row(
      children: [
        SizedBox.square(
          dimension: 48,
          child: Stack(
            fit: StackFit.expand,
            children: [
              _TimelineMediaThumb(media, size: 48),
              if (showBothPrices && onSelect != null)
                Center(
                  child: DecoratedBox(
                    decoration: const BoxDecoration(
                      color: Colors.black54,
                      shape: BoxShape.circle,
                    ),
                    child: MediaOfferPreviewButton(
                      media: media,
                      occurrence: item.offer.occurrence,
                    ),
                  ),
                ),
            ],
          ),
        ),
        const SizedBox(width: 8),
        Expanded(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 32),
                child: Row(
                  children: [
                    Expanded(
                      child: Tooltip(
                        message: media.fileName,
                        child: Text(
                          media.fileName,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                    ),
                    if (selected != null)
                      SizedBox(
                        width: 36,
                        height: 32,
                        child: Checkbox(
                          value: selected,
                          activeColor: AppColors.lightBlue,
                          onChanged: onSelect == null
                              ? null
                              : (v) => onSelect!(v == true),
                        ),
                      ),
                    const SizedBox(width: 4),
                    ConstrainedBox(
                      constraints: BoxConstraints(
                        maxWidth: MediaQuery.sizeOf(context).width * .34,
                      ),
                      child: FittedBox(
                        fit: BoxFit.scaleDown,
                        alignment: AlignmentDirectional.centerEnd,
                        child: Text(price, textAlign: TextAlign.end),
                      ),
                    ),
                    if (showCreditLine && onRemove != null)
                      const SizedBox(width: removeWidth),
                  ],
                ),
              ),
              SizedBox(
                height: 32,
                child: Row(
                  children: [
                    ClipOval(
                      child: SizedBox.square(
                        dimension: 20,
                        child: photo == null || photo.isEmpty
                            ? const Icon(Icons.person, size: 18)
                            : Image.network(
                                photo,
                                fit: BoxFit.cover,
                                errorBuilder: (_, _, _) =>
                                    const Icon(Icons.person, size: 18),
                              ),
                      ),
                    ),
                    const SizedBox(width: 5),
                    Expanded(
                      child: Row(
                        children: [
                          Flexible(
                            child: Tooltip(
                              message: item.avatarName,
                              child: Text(
                                item.avatarName,
                                style: small,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                          ),
                          if (!available) ...[
                            const SizedBox(width: 5),
                            Flexible(
                              child: Tooltip(
                                message: loc.t(
                                  item.sellerReady
                                      ? 'campaignShop.noMethod'
                                      : 'seller.identityUnavailable',
                                ),
                                child: Text(
                                  loc.t('timeline.unavailable'),
                                  style: small?.copyWith(color: Colors.white60),
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ),
                            ),
                          ],
                        ],
                      ),
                    ),
                    if (showCreditLine)
                      ConstrainedBox(
                        constraints: BoxConstraints(
                          maxWidth: MediaQuery.sizeOf(context).width * .34,
                        ),
                        child: FittedBox(
                          fit: BoxFit.scaleDown,
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              const Icon(
                                Icons.diamond_outlined,
                                color: AppColors.lightBlue,
                                size: 14,
                              ),
                              const SizedBox(width: 2),
                              Text('$credits'),
                            ],
                          ),
                        ),
                      ),
                    if (processing)
                      const SizedBox.square(
                        dimension: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    else if (onRemove != null)
                      SizedBox(
                        width: removeWidth,
                        child: IconButton(
                          tooltip: loc.t('campaignShop.remove'),
                          visualDensity: VisualDensity.compact,
                          padding: EdgeInsets.zero,
                          alignment: AlignmentDirectional.centerEnd,
                          icon: const Icon(Icons.delete_outline, size: 20),
                          onPressed: onRemove,
                        ),
                      ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ],
    );
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: onSelect == null
          ? row
          : InkWell(onTap: () => onSelect!(!(selected ?? false)), child: row),
    );
  }
}
