import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../services/localization_service.dart';
import 'avatar_toolbar.dart';
import '../screens/deferred_fan_videos.dart';
import 'account_session_view.dart';
import 'community_surface_native.dart'
    if (dart.library.html) 'community_surface_web.dart';

class FanclubPortrait extends StatefulWidget {
  const FanclubPortrait({
    super.key,
    required this.photo,
    this.avatarId,
    this.sourcePhoto,
    this.diameter = 42,
  });
  final String? photo, avatarId, sourcePhoto;
  final double diameter;

  @override
  State<FanclubPortrait> createState() => _FanclubPortraitState();
}

class _FanclubPortraitState extends State<FanclubPortrait> {
  Widget? _startup;
  @override
  void initState() {
    super.initState();
    _capture();
  }

  void _capture() => _startup = startupFanclubPortrait(
    widget.avatarId,
    widget.sourcePhoto,
    widget.diameter,
  );
  @override
  void didUpdateWidget(FanclubPortrait old) {
    super.didUpdateWidget(old);
    if (old.avatarId != widget.avatarId ||
        old.sourcePhoto != widget.sourcePhoto ||
        old.diameter != widget.diameter) {
      _capture();
    }
  }

  @override
  Widget build(BuildContext context) {
    final diameter = widget.diameter, photo = widget.photo;
    return _startup ??
        CircleAvatar(
          radius: diameter / 2,
          backgroundColor: Colors.white,
          child: CircleAvatar(
            radius: diameter / 2 - 1.5,
            backgroundColor: const Color(0xff393939),
            foregroundImage: photo == null ? null : NetworkImage(photo),
            onForegroundImageError: photo == null ? null : (_, _) {},
            child: Icon(
              Icons.person_outline,
              size: diameter * 0.57,
              color: Colors.white,
            ),
          ),
        );
  }
}

class AvatarFanclubProfile extends StatelessWidget {
  const AvatarFanclubProfile({
    super.key,
    required this.name,
    required this.photo,
    required this.bio,
    required this.avatarId,
    this.onRefresh,
  });
  final String name, bio, avatarId;
  final String? photo;
  final VoidCallback? onRefresh;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context).textTheme;
    final title = Text(name, style: theme.titleLarge);
    return SafeArea(
      top: false,
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.sizeOf(context).height * .6,
        ),
        child: SingleChildScrollView(
          padding: const EdgeInsetsDirectional.fromSTEB(20, 0, 12, 24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Row(
                children: [
                  FanclubPortrait(photo: photo),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          context.watch<LocalizationService>().t(
                            'feed.fanclub',
                          ),
                          style: theme.labelMedium,
                        ),
                        if (onRefresh == null)
                          title
                        else
                          AvatarRefreshName(name: title, onPressed: onRefresh),
                      ],
                    ),
                  ),
                  const CloseButton(),
                ],
              ),
              if (bio.isNotEmpty) ...[
                const SizedBox(height: 14),
                Text(bio, style: theme.bodyMedium),
              ],
              AccountSessionView(
                child: FanVideoSection(
                  key: ValueKey(avatarId),
                  avatarId: avatarId,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
