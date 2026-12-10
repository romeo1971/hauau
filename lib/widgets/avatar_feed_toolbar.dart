import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../services/localization_service.dart';
import '../services/timeline_cart.dart';
import '../web/web_helpers.dart' as web;
import 'avatar_toolbar.dart';
import 'chat_hero_video.dart' show HeroMediaToggle;

AppBar avatarFeedToolbar({
  required BuildContext context,
  required String avatarId,
  required bool showDrawer,
  required bool photos,
  required bool mediaReady,
  required HeroMediaToggle? switchMedia,
  required VoidCallback onSearch,
  required Key? browserKey,
  required ValueChanged<String>? onBrowserAction,
}) {
  Widget? browserActions;
  if (onBrowserAction != null) {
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
    leading: showDrawer
        ? const DrawerButton(color: Colors.white)
        : const SizedBox.shrink(),
    browserActions: browserActions,
    switchMedia: switchMedia,
    onSearch: onSearch,
  );
}
