import 'package:flutter/material.dart';

import 'timeline_cart_sheet.dart';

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
  required VoidCallback onSearch,
  Widget? switchMode,
  Widget? switchMedia,
  Widget? browserActions,
  List<Widget> chatActions = const [],
}) {
  final actionCount =
      2 +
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
    centerTitle: true,
    titleSpacing: 0,
    leading: leading,
    title: title,
    actions: browserActions != null
        ? [browserActions]
        : [
            ?switchMode,
            ?switchMedia,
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
