import 'media/gallery_network_thumbnail.dart';
import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../models/media_models.dart';
import '../services/localization_service.dart';
import '../services/media_purchase_service.dart';
import '../services/timeline_cart.dart';
import '../theme/app_theme.dart';
import 'media/song_preview_button.dart';
import 'media/timeline_media_overlay.dart';
import 'media_price_amount.dart';
import 'timeline_product_row.dart';

class TimelineOfferDialog extends StatelessWidget {
  const TimelineOfferDialog({
    super.key,
    required this.item,
    required this.onAdd,
    this.heroThumbnail,
  });

  final TimelineCartItem item;
  final VoidCallback onAdd;
  final String? heroThumbnail;

  @override
  Widget build(BuildContext context) {
    final offer = item.offer as TimelineMediaOffer;
    final media = offer.media;
    final loc = context.watch<LocalizationService>();
    final theme = Theme.of(context).textTheme;
    final credits = offer.credits;
    final purchasable =
        item.selectable &&
        item.sellerReady &&
        (item.cardAvailable || credits != null);
    final status = item.bundleOnly
        ? loc.t('gallery.bundle.only')
        : purchasable
        ? null
        : loc.t('campaignShop.unavailable');
    final release = timelineReleaseInfo(context, item);
    return Dialog(
      clipBehavior: Clip.antiAlias,
      insetPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 440),
        child: Stack(
          children: [
            SingleChildScrollView(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Stack(
                    alignment: Alignment.bottomCenter,
                    children: [
                      ConstrainedBox(
                        constraints: const BoxConstraints(minHeight: 112),
                        child: _OfferArtwork(
                          media: media,
                          hero: item.avatarPhoto,
                          heroThumbnail: heroThumbnail,
                        ),
                      ),
                      if (offer.occurrence['metadataOnly'] != true)
                        Positioned(
                          bottom: 10,
                          child: IconButtonTheme(
                            data: IconButtonThemeData(
                              style: IconButton.styleFrom(
                                foregroundColor: AppColors.magenta,
                                iconSize: 32,
                              ),
                            ),
                            child: media.type == AvatarMediaType.audio
                                ? SongPreviewButton(
                                    offer: offer,
                                    inOfferDialog: true,
                                  )
                                : MediaOfferPreviewButton(
                                    media: media,
                                    occurrence: offer.occurrence,
                                  ),
                          ),
                        ),
                    ],
                  ),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(18, 14, 18, 8),
                    child: Column(
                      children: [
                        Table(
                          columnWidths: const {
                            0: FlexColumnWidth(3),
                            1: FlexColumnWidth(2),
                          },
                          children: [
                            TableRow(
                              children: [
                                Text(
                                  item.avatarName,
                                  style: theme.titleLarge?.copyWith(
                                    fontSize: 17,
                                    fontWeight: FontWeight.bold,
                                  ),
                                ),
                                Text(
                                  item.free
                                      ? loc.t('gallery.price.free')
                                      : localizedMediaAmount(
                                          offer.price,
                                          offer.currency,
                                          loc,
                                        ),
                                  textAlign: TextAlign.end,
                                  style: theme.titleMedium?.copyWith(
                                    fontSize: 15,
                                  ),
                                ),
                              ],
                            ),
                            TableRow(
                              children: [
                                Padding(
                                  padding: const EdgeInsetsDirectional.only(
                                    end: 8,
                                    top: 4,
                                  ),
                                  child: Text(
                                    offer.title,
                                    style: theme.bodyMedium?.copyWith(
                                      fontSize: 13,
                                    ),
                                  ),
                                ),
                                if (!item.free && credits != null)
                                  Padding(
                                    padding: const EdgeInsets.only(top: 4),
                                    child: Semantics(
                                      label:
                                          '$credits ${loc.t('campaignShop.creditUnit')}',
                                      excludeSemantics: true,
                                      child: Row(
                                        mainAxisAlignment:
                                            MainAxisAlignment.end,
                                        children: [
                                          const Icon(
                                            Icons.diamond_outlined,
                                            color: AppColors.lightBlue,
                                            size: 16,
                                          ),
                                          const SizedBox(width: 4),
                                          Flexible(
                                            child: Text(
                                              '$credits',
                                              textAlign: TextAlign.end,
                                              style: theme.bodySmall?.copyWith(
                                                fontSize: 12,
                                              ),
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                  )
                                else
                                  const SizedBox.shrink(),
                              ],
                            ),
                          ],
                        ),
                        Padding(
                          padding: const EdgeInsets.only(top: 6),
                          child: Row(
                            children: [
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    if (status != null)
                                      Text(
                                        status,
                                        style: theme.bodySmall?.copyWith(
                                          fontSize: 12,
                                        ),
                                      ),
                                    if (status != null && release.isNotEmpty)
                                      const SizedBox(height: 4),
                                    if (release.isNotEmpty)
                                      Text(
                                        release,
                                        style: theme.bodySmall?.copyWith(
                                          fontSize: 11,
                                          color: Colors.white60,
                                        ),
                                      ),
                                  ],
                                ),
                              ),
                              const SizedBox(width: 8),
                              IconButton(
                                tooltip: loc.t('campaignShop.cart'),
                                icon: const Icon(Icons.add_shopping_cart),
                                onPressed: purchasable ? onAdd : null,
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            Positioned(
              top: 6,
              right: 6,
              child: IconButton(
                tooltip: MaterialLocalizations.of(context).closeButtonLabel,
                style: IconButton.styleFrom(
                  foregroundColor: Colors.white,
                  backgroundColor: Colors.black.withValues(alpha: .70),
                  minimumSize: const Size.square(44),
                ),
                icon: const Icon(Icons.close),
                onPressed: () => Navigator.pop(context),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _OfferArtwork extends StatefulWidget {
  const _OfferArtwork({
    required this.media,
    required this.hero,
    required this.heroThumbnail,
  });
  final AvatarMedia media;
  final String? hero;
  final String? heroThumbnail;

  @override
  State<_OfferArtwork> createState() => _OfferArtworkState();
}

class _OfferArtworkState extends State<_OfferArtwork> {
  late final List<String> images;
  Timer? timer;
  int index = 0;

  @override
  void initState() {
    super.initState();
    final media = widget.media;
    images = {
      if (media.type == AvatarMediaType.audio)
        for (final cover in media.coverImages ?? const <AudioCoverImage>[])
          if (cover.url.isNotEmpty || cover.thumbUrl.isNotEmpty)
            cover.url.isNotEmpty ? cover.url : cover.thumbUrl,
      if (media.type == AvatarMediaType.image && media.url.isNotEmpty)
        media.url
      else if (media.type != AvatarMediaType.audio &&
          media.thumbUrl?.isNotEmpty == true)
        media.thumbUrl!,
    }.take(5).toList();
    if (images.length > 1) {
      timer = Timer.periodic(const Duration(seconds: 4), (_) {
        if (ModalRoute.isCurrentOf(context) != false) {
          setState(() => index = (index + 1) % images.length);
        }
      });
    }
  }

  @override
  void dispose() {
    timer?.cancel();
    super.dispose();
  }

  Widget _hero() {
    final hero = widget.hero;
    final placeholder = Icon(
      mediaTypeIcon(widget.media.type),
      color: Colors.white54,
      size: 44,
    );
    if (hero == null || hero.isEmpty) return placeholder;
    return Image.network(
      hero,
      width: double.infinity,
      fit: BoxFit.contain,
      excludeFromSemantics: true,
      frameBuilder: (_, child, frame, _) {
        if (frame != null) return child;
        final preview = widget.heroThumbnail;
        if (preview == null || preview.isEmpty || preview == hero) {
          return placeholder;
        }
        return Image.network(
          preview,
          fit: BoxFit.contain,
          excludeFromSemantics: true,
          errorBuilder: (_, _, _) => placeholder,
        );
      },
      errorBuilder: (_, _, _) => placeholder,
    );
  }

  @override
  Widget build(BuildContext context) {
    final maxHeight = MediaQuery.sizeOf(context).height * .51;
    final hasArtwork = images.isNotEmpty || widget.hero?.isNotEmpty == true;
    final fallbackHeight = hasArtwork ? maxHeight : null;
    final aspect =
        widget.media.coverImages?.firstOrNull?.aspectRatio ??
        widget.media.aspectRatio;
    return LayoutBuilder(
      builder: (context, constraints) => ColoredBox(
        color: Colors.black,
        child: SizedBox(
          width: constraints.maxWidth,
          height:
              images.isNotEmpty &&
                  aspect != null &&
                  aspect.isFinite &&
                  aspect > 0
              ? math.min(constraints.maxWidth / aspect, maxHeight)
              : fallbackHeight,
          child: images.isEmpty
              ? _hero()
              : Image(
                  image: GalleryNetworkThumbnail.forViewer(images[index]),
                  width: double.infinity,
                  fit: BoxFit.contain,
                  gaplessPlayback: true,
                  excludeFromSemantics: true,
                  errorBuilder: (_, _, _) => _hero(),
                ),
        ),
      ),
    );
  }
}
