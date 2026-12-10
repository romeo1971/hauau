import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';

import '../widgets/deferred_route.dart';
import 'fan_videos_screen.dart' deferred as videos;

final _fanVideos = DeferredRoute(
  videos.loadLibrary,
  (_) => const SizedBox.shrink(),
);

/// Mounted only inside the opened fanclub or the owner's moderation screen.
class FanVideoSection extends StatelessWidget {
  const FanVideoSection({
    super.key,
    required this.avatarId,
    this.manage = false,
  });
  final String avatarId;
  final bool manage;

  @override
  Widget build(BuildContext context) {
    final user = FirebaseAuth.instance.currentUser;
    if (user == null || user.isAnonymous) return const SizedBox.shrink();
    return _fanVideos.build(
      context,
      loading: const LinearProgressIndicator(),
      inline: true,
      builder: (_) => videos.FanVideosView(avatarId: avatarId, manage: manage),
    );
  }
}
