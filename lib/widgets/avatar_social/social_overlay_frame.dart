import 'package:flutter/material.dart';

/// Keeps social content between the avatar toolbar and bottom navigation.
class SocialOverlayFrame extends StatelessWidget {
  const SocialOverlayFrame({
    super.key,
    required this.padding,
    required this.child,
    this.onTapOutside,
    this.onClose,
    this.closeTopInset = 4,
  });

  final EdgeInsets padding;
  final Widget child;
  final VoidCallback? onTapOutside;
  final VoidCallback? onClose;
  final double closeTopInset;

  @override
  Widget build(BuildContext context) {
    final top = padding.top + kToolbarHeight;
    return Stack(
      children: [
        if (onTapOutside != null)
          Positioned.fill(child: GestureDetector(onTap: onTapOutside)),
        Positioned(
          top: top,
          bottom: padding.bottom + 64,
          left: 0,
          right: 0,
          child: child,
        ),
        if (onClose != null)
          Positioned(
            top: top + closeTopInset,
            right: 12,
            child: GestureDetector(
              onTap: onClose,
              child: Container(
                width: 36,
                height: 36,
                decoration: BoxDecoration(
                  color: Colors.black.withValues(alpha: 0.7),
                  shape: BoxShape.circle,
                  border: Border.all(color: Colors.white24),
                ),
                child: const Icon(Icons.close, color: Colors.white, size: 20),
              ),
            ),
          ),
      ],
    );
  }
}
