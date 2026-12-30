import 'package:flutter/material.dart';

import 'timeline_cart_sheet.dart';

/// One fixed backdrop for the avatar toolbar across photos and videos.
class AvatarHeaderShade extends StatelessWidget {
  const AvatarHeaderShade({super.key});
  static const double height = 80;
  static const double _paintHeight = height * .95;

  @override
  Widget build(BuildContext context) => const Positioned(
    top: 0,
    left: 0,
    right: 0,
    height: _paintHeight,
    child: IgnorePointer(
      child: DecoratedBox(
        decoration: BoxDecoration(
          gradient: LinearGradient(
            begin: Alignment.topCenter,
            end: Alignment.bottomCenter,
            // From 40 to 76 px, (1 - t)^3 * (.35 + .69*t + 1.02*t^2)
            // matches the incoming slope and ends with zero slope and curvature.
            // Sample the tail every 2 px. Keep web/index.html in sync.
            colors: [
              Color.fromRGBO(0, 0, 0, .75),
              Color.fromRGBO(0, 0, 0, .35),
              Color.fromRGBO(0, 0, 0, .3085),
              Color.fromRGBO(0, 0, 0, .2605),
              Color.fromRGBO(0, 0, 0, .2054),
              Color.fromRGBO(0, 0, 0, .1471),
              Color.fromRGBO(0, 0, 0, .092),
              Color.fromRGBO(0, 0, 0, .0678),
              Color.fromRGBO(0, 0, 0, .0468),
              Color.fromRGBO(0, 0, 0, .0296),
              Color.fromRGBO(0, 0, 0, .0165),
              Color.fromRGBO(0, 0, 0, .0076),
              Color.fromRGBO(0, 0, 0, .0024),
              Color.fromRGBO(0, 0, 0, .0003),
              Colors.transparent,
            ],
            stops: [
              0,
              40 / _paintHeight,
              44 / _paintHeight,
              48 / _paintHeight,
              52 / _paintHeight,
              56 / _paintHeight,
              60 / _paintHeight,
              62 / _paintHeight,
              64 / _paintHeight,
              66 / _paintHeight,
              68 / _paintHeight,
              70 / _paintHeight,
              72 / _paintHeight,
              74 / _paintHeight,
              1,
            ],
          ),
        ),
      ),
    ),
  );
}

class AvatarRefreshName extends StatelessWidget {
  const AvatarRefreshName({
    super.key,
    required this.name,
    required this.onPressed,
  });
  final Widget name;
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) => Tooltip(
    message: MaterialLocalizations.of(context).refreshIndicatorSemanticLabel,
    child: Semantics(
      button: true,
      child: InkWell(
        onTap: onPressed,
        child: SizedBox(
          height: kToolbarHeight,
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Flexible(child: name),
              Transform.translate(
                offset: const Offset(0, -9),
                child: const Icon(Icons.refresh, size: 12, color: Colors.white),
              ),
            ],
          ),
        ),
      ),
    ),
  );
}

AppBar avatarToolbar({
  required BuildContext context,
  required Widget leading,
  Widget? title,
  required VoidCallback? onSearch,
  Widget? switchMode,
  Widget? switchMedia,
  Widget? browserActions,
  bool transparentOnScroll = false,
  List<Widget> chatActions = const [],
}) {
  final actionCount =
      (onSearch == null ? 1 : 2) +
      (switchMode == null ? 0 : 1) +
      (switchMedia == null ? 0 : 1) +
      chatActions.length;
  final twoRows =
      chatActions.isNotEmpty &&
      MediaQuery.sizeOf(context).width <
          kToolbarHeight + 72 + 26 + 44 * actionCount;
  return AppBar(
    backgroundColor: Colors.transparent,
    elevation: 0,
    scrolledUnderElevation: transparentOnScroll ? 0 : null,
    forceMaterialTransparency: transparentOnScroll,
    centerTitle: true,
    titleSpacing: 0,
    leading: leading,
    title: title,
    actions: browserActions != null
        ? [browserActions]
        : [
            ?switchMode,
            ?switchMedia,
            if (onSearch != null)
              IconButton(
                icon: const Icon(Icons.search, color: Colors.white),
                tooltip: MaterialLocalizations.of(context).searchFieldLabel,
                onPressed: onSearch,
              ),
            if (!twoRows) ...chatActions,
            const TimelineCartButton(),
          ],
    bottom: twoRows
        ? PreferredSize(
            preferredSize: const Size.fromHeight(44),
            child: Align(
              alignment: AlignmentDirectional.centerEnd,
              child: Row(mainAxisSize: MainAxisSize.min, children: chatActions),
            ),
          )
        : null,
  );
}
