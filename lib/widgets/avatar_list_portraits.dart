import 'dart:async';

import 'package:flutter/widgets.dart';

import '../models/avatar_data.dart';
import '../services/owner_start_session.dart';
import '../web/web_helpers.dart' as web;

/// Prepare the confirmed page even while its platform views are offstage.
/// The list renderer reads the same thumbnail or NetworkImage on first paint.
void preloadListPortraits(
  BuildContext context,
  OwnerLogin owner,
  Iterable<AvatarData> rows, {
  required bool ownerList,
}) {
  if (owner != currentOwnerLogin()) return;
  final login = owner.login;
  for (final row in rows) {
    final photo = row.setupPhotoUrl;
    if (photo == null || photo.isEmpty) continue;
    if (ownerList && row.needsMediaSetup) continue;
    final useOwnerPhoto = ownerList || row.isPublic != true;
    if (useOwnerPhoto && row.userId != owner.uid) continue;
    if (login != null &&
        web.preloadListPortrait(
          owner.project,
          owner.uid,
          login,
          row.id,
          photo,
          ownerKey: useOwnerPhoto
              ? OwnerAvatarRow.photoKeyFor(owner, row.id, photo)
              : null,
        )) {
      continue;
    }
    final image = NetworkImage(photo);
    if (PaintingBinding.instance.imageCache.statusForKey(image).untracked) {
      unawaited(precacheImage(image, context, onError: (_, _) {}));
    }
  }
}
