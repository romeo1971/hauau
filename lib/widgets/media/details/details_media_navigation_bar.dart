import 'package:flutter/material.dart';
import '../../../theme/app_theme.dart';
import '../../../models/profile_media.dart';
import 'details_media_tab_button.dart';

/// Navigationsleiste für Media-Bereich (Images/Videos)
class MediaNavigationBar extends StatelessWidget {
  final String currentTab;
  final String currentViewMode;
  final int imageCount;
  final ValueChanged<String> onTabChanged;
  final VoidCallback? onUpload;
  final VoidCallback onInfoPressed;
  final VoidCallback? onViewModeToggle;
  final String? slug;
  final VoidCallback? onCreateSlug;
  final VoidCallback? onShowSlug;
  final VoidCallback? onCopySlug;

  const MediaNavigationBar({
    super.key,
    required this.currentTab,
    required this.currentViewMode,
    required this.imageCount,
    required this.onTabChanged,
    required this.onUpload,
    required this.onInfoPressed,
    required this.onViewModeToggle,
    this.slug,
    this.onCreateSlug,
    this.onShowSlug,
    this.onCopySlug,
  });

  @override
  Widget build(BuildContext context) {
    return Stack(
      children: [
        // Hintergrund wie vorher: dunkel + leichtes Weiß‑Overlay
        Container(height: 35, color: const Color(0xFF0D0D0D)),
        Positioned.fill(child: Container(color: const Color(0x15FFFFFF))),
        // Inhalt
        Container(
          height: 35,
          padding: EdgeInsets.zero,
          child: Row(
            children: [
              MediaTabButton(
                tab: 'images',
                icon: Icons.image_outlined,
                currentTab: currentTab,
                onTabChanged: onTabChanged,
              ),
              MediaTabButton(
                tab: 'videos',
                icon: Icons.videocam_outlined,
                currentTab: currentTab,
                onTabChanged: onTabChanged,
              ),
              Padding(
                padding: const EdgeInsets.only(left: 8),
                child: ProfileMediaUploadButton(
                  onPressed:
                      currentTab == 'images' &&
                          imageCount >= ProfileMedia.imageLimit
                      ? null
                      : onUpload,
                ),
              ),
              const Spacer(),
              // Slug Bereich: CTA oder kleiner Link + Copy
              if ((slug == null || slug!.isEmpty) && onCreateSlug != null)
                Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: InkWell(
                    onTap: onCreateSlug,
                    child: ShaderMask(
                      shaderCallback: (b) => Theme.of(
                        context,
                      ).extension<AppGradients>()!.magentaBlue.createShader(b),
                      child: const Text(
                        'Avatar URL anlegen',
                        style: TextStyle(
                          color: Colors.white,
                          fontWeight: FontWeight.w700,
                          fontSize: 13.5,
                          letterSpacing: 0.2,
                        ),
                      ),
                    ),
                  ),
                )
              else if (slug != null && slug!.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: InkWell(
                    onTap: onShowSlug,
                    child: ShaderMask(
                      shaderCallback: (b) => Theme.of(
                        context,
                      ).extension<AppGradients>()!.magentaBlue.createShader(b),
                      child: const Text(
                        'URL',
                        style: TextStyle(
                          color: Colors.white,
                          fontWeight: FontWeight.w700,
                          fontSize: 13.0,
                          letterSpacing: 0.2,
                          decoration: TextDecoration.underline,
                        ),
                      ),
                    ),
                  ),
                ),
              // Info-Button für Explorer-Dialog
              Padding(
                padding: const EdgeInsets.only(right: 8),
                child: SizedBox(
                  height: 35,
                  width: 35,
                  child: IconButton(
                    onPressed: onInfoPressed,
                    padding: EdgeInsets.zero,
                    icon: const Icon(
                      Icons.info_outline,
                      size: 20,
                      color: Colors.white70,
                    ),
                  ),
                ),
              ),
              // Toggle View-Mode (Kacheln / Liste) - ganz rechts
              if (onViewModeToggle != null)
                SizedBox(
                  height: 35,
                  width: 35,
                  child: TextButton(
                    onPressed: onViewModeToggle,
                    style: ButtonStyle(
                      padding: const WidgetStatePropertyAll(EdgeInsets.zero),
                      minimumSize: const WidgetStatePropertyAll(Size(35, 35)),
                      backgroundColor: const WidgetStatePropertyAll(
                        Colors.transparent,
                      ),
                    ),
                    child: Icon(
                      currentViewMode == 'grid'
                          ? Icons.view_list_outlined
                          : Icons.grid_view_outlined,
                      size: 20,
                      color: Colors.white70,
                    ),
                  ),
                ),
            ],
          ),
        ),
      ],
    );
  }
}

class ProfileMediaUploadButton extends StatelessWidget {
  static const double largeExtent = 75;

  const ProfileMediaUploadButton({
    super.key,
    required this.onPressed,
    this.large = false,
    this.label,
    this.busy = false,
  });

  final VoidCallback? onPressed;
  final bool large;
  final String? label;
  final bool busy;

  @override
  Widget build(BuildContext context) {
    final size = large ? const Size.square(largeExtent) : const Size(40, 35);
    final radius = large
        ? BorderRadius.circular(size.height / 2)
        : BorderRadius.zero;
    final icon = SizedBox.fromSize(
      size: size,
      child: Ink(
        decoration: BoxDecoration(
          gradient: Theme.of(context).extension<AppGradients>()!.magentaBlue,
          borderRadius: radius,
        ),
        child: Center(
          child: busy
              ? SizedBox.square(
                  dimension: large ? 32 : 18,
                  child: const CircularProgressIndicator(
                    strokeWidth: 3,
                    color: Colors.white,
                  ),
                )
              : Icon(
                  Icons.file_upload,
                  size: large ? 40 : 18,
                  color: Colors.white,
                ),
        ),
      ),
    );
    return TextButton(
      onPressed: onPressed,
      style: TextButton.styleFrom(
        padding: EdgeInsets.zero,
        minimumSize: size,
        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
        disabledMouseCursor: SystemMouseCursors.forbidden,
        shape: RoundedRectangleBorder(borderRadius: radius),
      ),
      child: label == null
          ? icon
          : Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                icon,
                const SizedBox(height: 16),
                Text(
                  label!,
                  textAlign: TextAlign.center,
                  style: Theme.of(context).textTheme.titleMedium,
                ),
              ],
            ),
    );
  }
}
