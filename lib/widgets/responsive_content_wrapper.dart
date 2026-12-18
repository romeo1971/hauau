import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart'
    show kIsWeb, defaultTargetPlatform, TargetPlatform;
import '../theme/app_theme.dart';
import '../theme/app_layout.dart';
import 'dart:math' as math;

/// Zentriert den gemeinsamen Inhalt vor dem animierten Hintergrund.
class ResponsiveContentWrapper extends StatefulWidget {
  final Widget child;
  const ResponsiveContentWrapper({super.key, required this.child});

  @override
  State<ResponsiveContentWrapper> createState() =>
      _ResponsiveContentWrapperState();
}

class _ResponsiveContentWrapperState extends State<ResponsiveContentWrapper>
    with SingleTickerProviderStateMixin {
  // The standalone menu has its own HTML without the app background.
  late final _browserBackground = kIsWeb && Uri.base.path != '/owner-menu.html';
  AnimationController? _controller;

  @override
  void initState() {
    super.initState();
    if (!_browserBackground &&
        (kIsWeb || defaultTargetPlatform == TargetPlatform.macOS)) {
      _controller = AnimationController(
        vsync: this,
        duration: const Duration(seconds: 10),
      )..repeat();
    }
  }

  @override
  void dispose() {
    _controller?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    // Mobile: kein Wrapper, direkt child
    if (!kIsWeb && defaultTargetPlatform != TargetPlatform.macOS) {
      return widget.child;
    }

    final content = Center(
      child: SizedBox(
        width: AppLayout.contentWidth(context),
        child: widget.child,
      ),
    );
    // The browser animates only the background in web/index.html.
    final controller = _controller;
    if (controller == null) return content;
    return AnimatedBuilder(
      animation: controller,
      child: content,
      builder: (context, child) {
        final t = controller.value;

        // Sanfte Farbmischung: ruhige, durchmischende Verläufe
        // Every stop returns to its starting colour when repeat() wraps.
        final angle = t * 2 * math.pi;
        final phase1 = (math.sin(angle) + 1) / 2;
        final phase2 = (math.cos(angle) + 1) / 2;
        final phase3 = (math.sin(angle + 0.72 * math.pi) + 1) / 2;

        // Farben sanft durchmischen - linke Farben auch rechts, rechte auch links
        final color1 = Color.lerp(
          AppColors.magenta,
          AppColors.lightBlue,
          phase1,
        )!;
        final color2 = Color.lerp(
          const Color(0xFF00E5FF), // Cyan
          AppColors.magenta,
          phase2,
        )!;
        final color3 = Color.lerp(
          AppColors.lightBlue,
          const Color(0xFF00E5FF),
          phase3,
        )!;
        final color4 = Color.lerp(
          AppColors.magenta,
          const Color(0xFF9EC5FF),
          phase1 * 0.5 + phase2 * 0.5,
        )!;

        return Container(
          width: double.infinity,
          height: double.infinity,
          decoration: BoxDecoration(
            gradient: LinearGradient(
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
              stops: const [0.0, 0.33, 0.66, 1.0],
              colors: [color1, color2, color3, color4],
            ),
          ),
          child: child,
        );
      },
    );
  }
}
