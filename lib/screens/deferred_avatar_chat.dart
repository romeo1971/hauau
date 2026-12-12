import 'package:flutter/material.dart';

import '../models/avatar_data.dart';
import '../services/hero_media_preference.dart';
import '../widgets/deferred_route.dart';
import '../web/web_helpers.dart' as web;
import '../widgets/chat_hero_video.dart';
import '../services/owner_start_session.dart';
import '../services/private_favorite_access.dart';
import '../services/public_avatar_service.dart';
import 'explore_screen.dart';
import 'private_avatar_screen.dart' show PrivateFeedPreview;
import 'avatar_chat_screen.dart' deferred as chat;

String publicFeedPath(String id) =>
    Uri(pathSegments: ['', 'feed', id]).toString();

String ownerFeedPath(String id) => Uri(
  pathSegments: ['', 'feed', id],
  queryParameters: {'view': 'owner'},
).toString();

/// A tapped favorite can supply its visible row while the detail listener attaches.
typedef FavoriteFeedOpening = ({
  OwnerLogin owner,
  String id,
  AvatarData? Function(String id) visibleRow,
});

extension OwnerFavoriteOpening on FavoriteFeedOpening {
  List<AvatarData>? privateOwnerRows(String avatarId, OwnerLogin? viewer) {
    if (owner != viewer || avatarId != id || web.browserIsOffline) return null;
    final row = visibleRow(id);
    if (row == null || row.id != id || row.isPublic == true) return null;
    return row.ownerFeed(owner.uid, 0, includePrivate: true);
  }
}

typedef _FavoriteRouteTransfer = ({
  FavoriteFeedOpening? opening,
  PrivateFeedPreview? frame,
  FavoriteGrantHandoff access,
  FavoriteSwipeMode? media,
});

Route<void> publicFeedRoute(RouteSettings settings, String id) {
  final args = settings.arguments;
  final transfer = args is _FavoriteRouteTransfer ? args : null;
  final swipe =
      transfer != null &&
          transfer.access.owner == currentOwnerLogin() &&
          transfer.access.target == id
      ? transfer
      : null;
  if (transfer != null && swipe == null) {
    transfer.frame?.finishSwipe();
    transfer.access.release();
  }
  final opening = swipe?.opening ?? args;
  final ownerPreview =
      Uri.parse(settings.name ?? '').queryParameters['view'] == 'owner';
  final screen = ExploreScreen(
    initialAvatarId: id,
    publicEntry: true,
    ownerPreview: ownerPreview,
    favoriteSwipeFrame: swipe?.frame,
    favoriteAccessHandoff: swipe?.access,
    favoriteSwipeMode: swipe?.media,
    ownerCard:
        ownerPreview &&
            opening is OwnerCardVisit &&
            opening.id == id &&
            opening.owner == currentOwnerLogin()
        ? opening
        : null,
    favoriteOpening:
        opening is FavoriteFeedOpening &&
            opening.id == id &&
            opening.owner == currentOwnerLogin()
        ? opening
        : null,
    resumePrivate: settings.arguments is PrivateChatVisit
        ? settings.arguments as PrivateChatVisit
        : null,
  );
  return PageRouteBuilder<void>(
    settings: settings,
    transitionDuration: Duration.zero,
    reverseTransitionDuration: Duration.zero,
    pageBuilder: (_, _, _) => screen,
  );
}

class PrivateChatVisit {
  final login = currentOwnerLogin();
  PublicAvatarPages? confirmedProfiles;
  TextEditingValue draft = TextEditingValue.empty;
  VoidCallback? refresh;
  VoidCallback? leave;
}

String privateChatPath(String id) => Uri(
  path: '/avatar-chat',
  queryParameters: {'avatarId': id, 'mode': 'private'},
).toString();

typedef OwnerCardVisit = ({
  OwnerLogin owner,
  String id,
  ImageProvider? portrait,
  bool Function() stillVisible,
  List<AvatarData>? Function() profiles,
  HeroMediaPosition mediaPosition,
  Listenable changes,
});

void pushAvatarChat(
  BuildContext context,
  String avatarId, {
  OwnerCardVisit? card,
}) {
  final location = Uri(
    path: '/avatar-chat',
    queryParameters: {'avatarId': avatarId},
  );
  Navigator.of(
    context,
  ).pushNamed(location.toString(), arguments: card ?? avatarId);
}

final _privateChat = DeferredRoute(
  chat.loadLibrary,
  (_) => chat.AvatarChatScreen(),
);

void preparePrivateChat() => _privateChat.preload();

Widget privateChatForeground(
  BuildContext context,
  String id,
  PrivateChatVisit visit,
) => _privateChat.build(
  context,
  loading: const SizedBox.shrink(),
  onLoadError: web.dismissPrivateStart,
  builder: (_) => chat.AvatarChatScreen(
    avatarId: id,
    restoreHistory: true,
    visit: visit,
    fromFeed: true,
  ),
);

Widget buildAvatarChatRoute(BuildContext context) {
  final settings = ModalRoute.of(context)?.settings;
  final args = settings?.arguments;
  final id =
      Uri.tryParse(settings?.name ?? '')?.queryParameters['avatarId'] ??
      switch (args) {
        AvatarData avatar => avatar.id,
        String id => id,
        {'avatarId': String id} => id,
        _ => null,
      };
  final avatarId = id != null && id.isNotEmpty && !id.contains('/') ? id : null;
  final ownerCard =
      args is OwnerCardVisit &&
          args.id == avatarId &&
          args.owner == currentOwnerLogin()
      ? args
      : null;
  return ExploreScreen(
    initialAvatarId: avatarId,
    publicEntry: avatarId != null,
    ownerCard: ownerCard,
  );
}

Future<void> openCircleAvatarChat(
  BuildContext context,
  String avatar,
  String circle,
  String revision,
  int total,
  String uid,
) {
  return Navigator.of(context).push<void>(
    MaterialPageRoute(
      builder: (ctx) => _privateChat.build(
        ctx,
        builder: (_) => chat.AvatarChatScreen(
          avatarId: avatar,
          restoreHistory: true,
          fromFeed: true,
          circleId: circle,
          revision: revision,
          total: total,
          uid: uid,
        ),
      ),
    ),
  );
}

Widget buildAvatarChatOverlay(
  BuildContext context, {
  required String avatarId,
  required VoidCallback onClose,
}) => ExploreScreen(
  initialAvatarId: avatarId,
  publicEntry: true,
  onClose: onClose,
);
