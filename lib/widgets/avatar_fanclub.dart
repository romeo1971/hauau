import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../services/localization_service.dart';
import 'avatar_toolbar.dart';

class FanclubPortrait extends StatelessWidget {
  const FanclubPortrait({super.key, required this.photo, this.diameter = 42});
  final String? photo;
  final double diameter;

  @override
  Widget build(BuildContext context) => CircleAvatar(
    radius: diameter / 2,
    backgroundColor: Colors.white,
    child: CircleAvatar(
      radius: diameter / 2 - 1.5,
      backgroundColor: const Color(0xff393939),
      foregroundImage: photo == null ? null : NetworkImage(photo!),
      onForegroundImageError: photo == null ? null : (_, _) {},
      child: Icon(
        Icons.person_outline,
        size: diameter * 0.57,
        color: Colors.white,
      ),
    ),
  );
}

class AvatarFanclubProfile extends StatelessWidget {
  const AvatarFanclubProfile({
    super.key,
    required this.name,
    required this.photo,
    required this.bio,
    this.onRefresh,
  });
  final String name, bio;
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
            ],
          ),
        ),
      ),
    );
  }
}
