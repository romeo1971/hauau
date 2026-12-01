import 'package:flutter/widgets.dart';
import 'package:firebase_auth/firebase_auth.dart';

import '../models/avatar_data.dart';
import '../widgets/deferred_route.dart';
import '../services/owner_start_session.dart';
import '../widgets/account_session_view.dart';
import 'explore_screen.dart';
import 'avatar_chat_screen.dart' deferred as chat;

String publicFeedPath(String id) =>
    Uri(pathSegments: ['', 'feed', id]).toString();

class PrivateChatVisit {
  final login = currentOwnerLogin();
  TextEditingValue draft = TextEditingValue.empty;
}

Future<void> openPrivateAvatar(
  BuildContext context,
  String id,
  PrivateChatVisit visit,
) => Navigator.of(context).pushNamed<void>(
  Uri(
    path: '/avatar-chat',
    queryParameters: {'avatarId': id, 'mode': 'private'},
  ).toString(),
  arguments: visit,
);

void pushAvatarChat(BuildContext context, String avatarId) {
  final location = Uri(
    path: '/avatar-chat',
    queryParameters: {'avatarId': avatarId},
  );
  Navigator.of(context).pushNamed(location.toString(), arguments: avatarId);
}

final avatarChatRoute = DeferredRoute(chat.loadLibrary, (context) {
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
  final privateChat = chat.AvatarChatScreen(
    avatarId: avatarId,
    restoreHistory: true,
    visit: visit,
    fromFeed: privateMode && avatarId != null,
  );
  if (avatarId == null) return privateChat;
  if (privateMode)
    return StreamBuilder<User?>(
      stream: FirebaseAuth.instance.authStateChanges(),
      initialData: FirebaseAuth.instance.currentUser,
      builder: (ctx, account) =>
          account.data != null && !account.data!.isAnonymous
          ? privateChat
          : ExploreScreen(initialAvatarId: avatarId, publicEntry: true),
    );
  return ExploreScreen(
    initialAvatarId: avatarId,
    publicEntry: true,
    ownerTestView: AccountSessionView(
      ownerAvatarId: avatarId,
      child: privateChat,
    ),
  );
});

Widget buildAvatarChatOverlay(
  BuildContext context, {
  required String avatarId,
  required VoidCallback onClose,
}) => ExploreScreen(
  initialAvatarId: avatarId,
  publicEntry: true,
  onClose: onClose,
);
