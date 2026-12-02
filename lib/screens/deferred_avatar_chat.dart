import 'package:flutter/widgets.dart';
import 'package:firebase_auth/firebase_auth.dart';

import '../models/avatar_data.dart';
import '../widgets/deferred_route.dart';
import '../web/web_helpers.dart' as web;
import '../widgets/chat_hero_video.dart';
import '../services/owner_start_session.dart';
import '../services/public_avatar_service.dart';
import '../widgets/account_session_view.dart';
import 'explore_screen.dart';
import 'avatar_chat_screen.dart' deferred as chat;

String publicFeedPath(String id) =>
    Uri(pathSegments: ['', 'feed', id]).toString();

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
  final privateMode =
      Uri.tryParse(settings?.name ?? '')?.queryParameters['mode'] == 'private';
  final visit = args is PrivateChatVisit && args.login == currentOwnerLogin()
      ? args
      : null;
  final ownerCard =
      args is OwnerCardVisit &&
          args.id == avatarId &&
          args.owner == currentOwnerLogin()
      ? args
      : null;
  final privateChat = _privateChat.build(
    context,
    builder: (_) => chat.AvatarChatScreen(
      avatarId: avatarId,
      restoreHistory: true,
      visit: visit,
      fromFeed: privateMode && avatarId != null,
      mediaPosition: privateMode ? null : ownerCard?.mediaPosition,
    ),
  );
  if (avatarId == null) return privateChat;
  if (privateMode)
    return StreamBuilder<User?>(
      stream: FirebaseAuth.instance.authStateChanges(),
      initialData: FirebaseAuth.instance.currentUser,
      builder: (ctx, account) {
        if (account.data == null &&
            account.connectionState == ConnectionState.waiting)
          return const SizedBox.shrink();
        if (account.data == null || account.data!.isAnonymous)
          web.dismissPrivateStart();
        return account.data != null && !account.data!.isAnonymous
            ? ExploreScreen(
                key: ValueKey((avatarId, ownerLoginFor(account.data))),
                initialAvatarId: avatarId,
                publicEntry: true,
                startPrivate: true,
              )
            : ExploreScreen(initialAvatarId: avatarId, publicEntry: true);
      },
    );
  return ExploreScreen(
    initialAvatarId: avatarId,
    publicEntry: true,
    ownerCard: ownerCard,
    ownerTestView: AccountSessionView(
      ownerAvatarId: avatarId,
      child: privateChat,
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
