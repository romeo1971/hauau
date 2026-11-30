import 'package:flutter/widgets.dart';

import '../models/avatar_data.dart';
import '../widgets/deferred_route.dart';
import 'avatar_chat_screen.dart' deferred as chat;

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
  return chat.AvatarChatScreen(
    avatarId: id != null && id.isNotEmpty && !id.contains('/') ? id : null,
    restoreHistory: args == null,
  );
});

Widget buildAvatarChatOverlay(
  BuildContext context, {
  required String avatarId,
  required VoidCallback onClose,
}) => avatarChatRoute.build(
  context,
  builder: (_) => chat.AvatarChatScreen(avatarId: avatarId, onClose: onClose),
);
