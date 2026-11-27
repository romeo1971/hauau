import 'package:flutter/widgets.dart';

import '../widgets/deferred_route.dart';
import 'avatar_chat_screen.dart' deferred as chat;

final avatarChatRoute = DeferredRoute(
  chat.loadLibrary,
  (_) => chat.AvatarChatScreen(),
);

Widget buildAvatarChatOverlay(
  BuildContext context, {
  required String avatarId,
  required VoidCallback onClose,
}) => avatarChatRoute.build(
  context,
  builder: (_) => chat.AvatarChatScreen(avatarId: avatarId, onClose: onClose),
);
