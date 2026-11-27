import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../../models/media_models.dart';
import '../../services/localization_service.dart';

Future<bool> confirmPlaylistAssetRemoval(
  BuildContext context,
  AvatarMedia media,
) async {
  final loc = context.read<LocalizationService>();
  return await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text(loc.t('avatars.details.confirmRemoveFileTitle')),
          content: Text(
            '${loc.t('avatars.details.confirmRemoveFileContent', params: {'name': media.originalFileName ?? media.id})}\n${loc.t('playlists.removeAssetLinks')}',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: Text(loc.t('buttons.cancel')),
            ),
            TextButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: Text(loc.t('profile.remove')),
            ),
          ],
        ),
      ) ??
      false;
}
