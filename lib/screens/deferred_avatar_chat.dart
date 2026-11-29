import 'package:flutter/widgets.dart';

import '../widgets/deferred_route.dart';
import 'avatar_chat_screen.dart' deferred as chat;

final avatarChatRoute = DeferredRoute(chat.loadLibrary, (context) {
  final args = ModalRoute.of(context)?.settings.arguments;
  return chat.AvatarChatScreen(avatarId: args is String ? args : null);
});

Widget buildAvatarChatOverlay(
  BuildContext context, {
  required String avatarId,
  required VoidCallback onClose,
}) => avatarChatRoute.build(
  context,
  builder: (_) => chat.AvatarChatScreen(avatarId: avatarId, onClose: onClose),
);
