import 'media/gallery_network_thumbnail.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../models/media_models.dart';
import 'media_price_amount.dart';
import '../services/localization_service.dart';
import '../services/timeline_cart.dart';
import '../services/media_purchase_service.dart';
import '../theme/app_theme.dart';
import 'media/timeline_media_overlay.dart';
import 'media/song_preview_button.dart';

IconData mediaTypeIcon(AvatarMediaType? type) => switch (type) {
  AvatarMediaType.image => Icons.image_outlined,
  AvatarMediaType.video => Icons.videocam_outlined,
  AvatarMediaType.document => Icons.description_outlined,
  AvatarMediaType.audio => Icons.audiotrack_outlined,
  null => Icons.apps,
};

String timelineReleaseInfo(BuildContext context, TimelineCartItem item) {
  final offer = item.offer;
  final loc = context.read<LocalizationService>();
  final date = switch (offer) {
    TimelineMediaOffer(:final media) => DateTime.tryParse(
      media.releaseDate ?? '',
    ),
    TimelineBundleOffer(:final occurrence) =>
      occurrence['releaseDate'] is String
          ? DateTime.tryParse(occurrence['releaseDate'])
          : occurrence['publishedAt'] is int
          ? DateTime.fromMillisecondsSinceEpoch(occurrence['publishedAt'])
          : null,
  };
  final explicit = switch (offer) {
    TimelineMediaOffer(:final media) => media.explicitContent,
    TimelineBundleOffer(:final members) => members.any(
      (m) => m['explicitContent'] == true,
    ),
  };
  return [
    if (explicit) loc.t('release.advisory'),
    if (offer.occurrence['musicTdmReserved'] == true)
      "${loc.t('campaignShop.musicTdm')} · kontakt@gema.de",
    if (date != null)
      '${loc.t('release.date')} ${MaterialLocalizations.of(context).formatCompactDate(date)}',
    if (!item.free && item.seller?['kind'] == 'trader')
      [
        loc.t('seller.commercialTrader'),
        if (item.seller?['name'] case String name) name,
      ].join(' · '),
  ].join(' · ');
}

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
            : Image(
                image: GalleryNetworkThumbnail.forViewer(url),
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
          params: {'name': item.offer.title},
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
  final String? convertedPrice;
  final int? listPosition;
  final Widget? Function(Map<String, dynamic>, int)? buildMemberOffer;
  final ValueChanged<bool>? onBundleExpanded;
  final bool cash, showBothPrices, processing;
  final bool? selected;
  final ValueChanged<bool>? onSelect;
  final VoidCallback? onRemove;
  const TimelineProductRow({
    super.key,
    required this.item,
    this.convertedPrice,
    this.listPosition,
    this.buildMemberOffer,
    this.onBundleExpanded,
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
    final offer = item.offer;
    final credits = offer.credits;
    final showCreditLine = showBothPrices && !item.free && credits != null;
    const lineHeight = 32.0;
    final showCash = cash || showBothPrices;
    final originalPrice = item.free
        ? loc.t('gallery.price.free')
        : showCash
        ? localizedMediaAmount(offer.price, offer.currency, loc)
        : '${credits ?? '—'} ${loc.t('campaignShop.creditUnit')}';
    final price = convertedPrice == null
        ? originalPrice
        : '$originalPrice → $convertedPrice';
    final available =
        item.sellerReady &&
        (showBothPrices
            ? item.cardAvailable || credits != null
            : cash
            ? item.cardAvailable
            : credits != null);
    final small = Theme.of(context).textTheme.bodySmall;
    final releaseInfo = timelineReleaseInfo(context, item);
    if (offer is TimelineBundleOffer) {
      return ExpansionTile(
        key: PageStorageKey(offer.key),
        onExpansionChanged: onBundleExpanded,
        dense: true,
        tilePadding: EdgeInsets.zero,
        leading: listPosition == null
            ? const Icon(Icons.library_music_outlined)
            : Text('$listPosition', style: small),
        title: Row(
          children: [
            Expanded(
              child: Text(
                offer.title,
                style: const TextStyle(fontWeight: FontWeight.w600),
              ),
            ),
            if (selected != null)
              Checkbox(
                value: selected,
                onChanged: onSelect == null
                    ? null
                    : (v) => onSelect!(v == true),
              ),
            if (onRemove != null)
              IconButton(
                onPressed: onRemove,
                tooltip: loc.t('campaignShop.remove'),
                icon: const Icon(Icons.delete_outline, size: 20),
              ),
          ],
        ),
        subtitle: Text(
          [
            loc.t('gallery.bundle.title'),
            if (item.avatarName != item.seller?['name']) item.avatarName,
            price,
            if (showCreditLine) '$credits ${loc.t('campaignShop.creditUnit')}',
            if (releaseInfo.isNotEmpty) releaseInfo,
            if (!available) loc.t('timeline.unavailable'),
          ].join(' · '),
          style: small,
        ),
        children: [
          for (final (index, m) in offer.members.indexed)
            buildMemberOffer?.call(m, index + 1) ??
                ListTile(
                  dense: true,
                  leading: Text('${index + 1}', style: small),
                  title: Text(m['name'] as String),
                  subtitle: Text(
                    [
                      loc.t('campaignShop.${m['mediaType']}'),
                      if (m['bundleOnly'] == true) loc.t('gallery.bundle.only'),
                      if (m['explicitContent'] == true)
                        loc.t('release.advisory'),
                    ].join(' · '),
                    style: small,
                  ),
                  trailing:
                      (m['mediaType'] == 'audio' ||
                              m['mediaType'] == 'video') &&
                          (m['durationMs'] as int? ?? 0) > 0
                      ? Text(
                          _duration(
                            Duration(milliseconds: m['durationMs'] as int),
                          ),
                          style: small,
                        )
                      : null,
                ),
        ],
      );
    }
    final media = item.media, photo = item.avatarPhoto;
    final hasPreview = offer.occurrence['metadataOnly'] != true;
    final unavailableLabel = loc.t(
      item.previewOnly && hasPreview
          ? 'campaignShop.unavailable'
          : 'timeline.unavailable',
    );
    Widget previewButton() => media.type == AvatarMediaType.audio
        ? SongPreviewButton(
            key: ValueKey((
              media.avatarId,
              media.documentId,
              media.priceSourceVersion,
              offer.occurrence['playlistId'],
              offer.occurrence['itemId'],
              offer.occurrence['campaignId'],
              offer.occurrence['timelineVersion'],
              offer.occurrence['timelineGeneration'],
              offer.price,
              item.bundleOnly,
              item.previewOnly,
            )),
            offer: offer as TimelineMediaOffer,
          )
        : MediaOfferPreviewButton(media: media, occurrence: offer.occurrence);
    if (listPosition != null) {
      final duration = Duration(milliseconds: media.durationMs ?? 0);
      final details = [
        item.avatarName,
        if (releaseInfo.isNotEmpty) releaseInfo,
      ].where((part) => part.isNotEmpty).join(' · ');
      final hasDuration =
          (media.type == AvatarMediaType.audio ||
              media.type == AvatarMediaType.video) &&
          duration > Duration.zero;
      final compact = Row(
        children: [
          SizedBox(width: 24, child: Text('$listPosition', style: small)),
          if (hasPreview)
            previewButton()
          else
            _TimelineMediaThumb(media, size: 32),
          const SizedBox(width: 6),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Tooltip(
                  message: media.fileName,
                  child: Text(
                    media.fileName,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontWeight: FontWeight.w600),
                  ),
                ),
                if (details.isNotEmpty) Text(details, style: small),
                if (!available && !item.bundleOnly)
                  Text(unavailableLabel, style: small),
              ],
            ),
          ),
          const SizedBox(width: 6),
          ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 90),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                if (item.bundleOnly)
                  Text(
                    loc.t('gallery.bundle.only'),
                    textAlign: TextAlign.end,
                    style: small,
                  )
                else
                  FittedBox(
                    fit: BoxFit.scaleDown,
                    child: Text(
                      price,
                      style: const TextStyle(fontWeight: FontWeight.w600),
                    ),
                  ),
                if (showCreditLine && !item.bundleOnly)
                  FittedBox(
                    fit: BoxFit.scaleDown,
                    child: Text(
                      '$credits ${loc.t('campaignShop.creditUnit')}',
                      style: small,
                    ),
                  ),
                if (hasDuration)
                  Text(
                    '${duration.inMinutes}:${duration.inSeconds.remainder(60).toString().padLeft(2, '0')}',
                    style: small,
                  ),
              ],
            ),
          ),
          if (selected != null)
            Checkbox(
              value: selected,
              onChanged: item.bundleOnly || onSelect == null
                  ? null
                  : (v) => onSelect!(v == true),
            ),
        ],
      );
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 4),
        child: item.bundleOnly || onSelect == null
            ? compact
            : InkWell(
                onTap: () => onSelect!(!(selected ?? false)),
                child: compact,
              ),
      );
    }
    final row = Row(
      children: [
        SizedBox.square(
          dimension: 48,
          child: Stack(
            fit: StackFit.expand,
            children: [
              _TimelineMediaThumb(media, size: 48),
              if (showBothPrices && hasPreview)
                Center(
                  child: DecoratedBox(
                    decoration: const BoxDecoration(
                      color: Colors.black54,
                      shape: BoxShape.circle,
                    ),
                    child: previewButton(),
                  ),
                ),
            ],
          ),
        ),
        const SizedBox(width: 8),
        Expanded(
          child: Table(
            defaultVerticalAlignment: TableCellVerticalAlignment.middle,
            columnWidths: const {
              0: FlexColumnWidth(),
              1: FixedColumnWidth(36),
              2: MinColumnWidth(
                FractionColumnWidth(.36),
                FixedColumnWidth(120),
              ),
            },
            children: [
              TableRow(
                children: [
                  Tooltip(
                    message: media.fileName,
                    child: Text(
                      media.fileName,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                  SizedBox(
                    height: lineHeight,
                    child: selected == null
                        ? null
                        : Checkbox(
                            value: selected,
                            activeColor: AppColors.lightBlue,
                            onChanged: onSelect == null
                                ? null
                                : (v) => onSelect!(v == true),
                          ),
                  ),
                  FittedBox(
                    fit: BoxFit.scaleDown,
                    alignment: AlignmentDirectional.centerEnd,
                    child: Text(
                      item.bundleOnly ? loc.t('gallery.bundle.only') : price,
                      maxLines: 1,
                    ),
                  ),
                ],
              ),
              TableRow(
                children: [
                  Row(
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
                                  message: item.previewOnly
                                      ? unavailableLabel
                                      : loc.t(
                                          item.sellerReady
                                              ? 'campaignShop.noMethod'
                                              : 'seller.identityUnavailable',
                                        ),
                                  child: Text(
                                    unavailableLabel,
                                    style: small?.copyWith(
                                      color: Colors.white60,
                                    ),
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ),
                              ),
                            ],
                          ],
                        ),
                      ),
                    ],
                  ),
                  SizedBox(
                    height: lineHeight,
                    child: processing
                        ? const Center(
                            child: SizedBox.square(
                              dimension: 18,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            ),
                          )
                        : onRemove == null
                        ? null
                        : IconButton(
                            tooltip: loc.t('campaignShop.remove'),
                            padding: EdgeInsets.zero,
                            icon: const Icon(Icons.delete_outline, size: 20),
                            onPressed: onRemove,
                          ),
                  ),
                  showCreditLine
                      ? FittedBox(
                          fit: BoxFit.scaleDown,
                          alignment: AlignmentDirectional.centerEnd,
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
                        )
                      : const SizedBox.shrink(),
                ],
              ),
            ],
          ),
        ),
      ],
    );
    final content = !showBothPrices || releaseInfo.isEmpty
        ? row
        : Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              row,
              Padding(
                padding: const EdgeInsetsDirectional.only(start: 56),
                child: Text(releaseInfo, style: small),
              ),
            ],
          );
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: onSelect == null
          ? content
          : InkWell(
              onTap: () => onSelect!(!(selected ?? false)),
              child: content,
            ),
    );
  }

  static String _duration(Duration value) =>
      '${value.inMinutes}:${value.inSeconds.remainder(60).toString().padLeft(2, '0')}';
}
