import 'package:flutter/material.dart';

import '../models/avatar_data.dart';
import '../widgets/deferred_route.dart';
import '../web/web_helpers.dart' as web;
import '../widgets/chat_hero_video.dart';
import '../services/owner_start_session.dart';
import '../services/public_avatar_service.dart';
import 'explore_screen.dart';
import 'avatar_chat_screen.dart' deferred as chat;

String publicFeedPath(String id) =>
    Uri(pathSegments: ['', 'feed', id]).toString();

Route<void> publicFeedRoute(RouteSettings settings, String id) {
  final screen = ExploreScreen(
    initialAvatarId: id,
    publicEntry: true,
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
