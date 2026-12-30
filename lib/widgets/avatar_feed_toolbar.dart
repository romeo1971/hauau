import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart' show ValueListenable;
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../services/localization_service.dart';
import '../services/timeline_cart.dart';
import '../web/web_helpers.dart' as web;
import 'avatar_toolbar.dart';
import 'avatar_embed.dart';
import 'chat_hero_video.dart' show HeroMediaToggle;

/// Follows the same visible page as the action rail while the pager settles.
PreferredSizeWidget avatarSwipeToolbar({
  required String settledId,
  required ValueListenable<({String from, String to})?> selection,
  required AppBar Function(String id, bool Function() stillVisible) toolbar,
}) {
  String visibleId() {
    final swipe = selection.value;
    return swipe?.from == settledId ? swipe!.to : settledId;
  }

  return PreferredSize(
    preferredSize: const Size.fromHeight(kToolbarHeight),
    child: ValueListenableBuilder(
      valueListenable: selection,
      builder: (_, _, _) {
        final id = visibleId();
        return toolbar(id, () => visibleId() == id);
      },
    ),
  );
}

AppBar avatarFeedToolbar({
  required BuildContext context,
  required String avatarId,
  required bool showDrawer,
  required bool photos,
  required bool mediaReady,
  required HeroMediaToggle? switchMedia,
  required VoidCallback? onSearch,
  required Key? browserKey,
  required ValueChanged<String>? onBrowserAction,
}) {
  final embeddedId = AvatarEmbed.of(context);
  Widget? browserActions;
  if (embeddedId == null &&
      onBrowserAction != null &&
      web.hasBrowserAvatarToolbar) {
    final cart = TimelineCart.forAuth(FirebaseAuth.instance);
    final loc = context.watch<LocalizationService>();
    final search = MaterialLocalizations.of(context).searchFieldLabel;
    browserActions = ListenableBuilder(
      listenable: cart,
      builder: (_, _) => web.BrowserAvatarTools(
        key: browserKey,
        avatar: avatarId,
        photos: photos,
        mediaReady: mediaReady,
        count: cart.count,
        labels: {
          if (switchMedia != null)
            'media': loc.t(
              photos ? 'gallery.menu.video' : 'campaignShop.photos',
            ),
          'search': search,
          'cart': "${loc.t('campaignShop.cart')} (${cart.count})",
        },
        onAction: onBrowserAction,
      ),
    );
  }
  return avatarToolbar(
    context: context,
    // The 80px header gradient is the only backdrop, even during a swipe.
    transparentOnScroll: true,
    leading: embeddedId != null
        ? AvatarSignInButton(embeddedId)
        : showDrawer
        ? const DrawerButton(color: Colors.white)
        : const SizedBox.shrink(),
    browserActions: browserActions,
    switchMedia: switchMedia,
    onSearch: embeddedId == null ? onSearch : null,
  );
}
