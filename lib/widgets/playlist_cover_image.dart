import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../models/playlist_models.dart';
import '../services/avatar_section_session.dart';
import '../services/localization_service.dart';
import '../services/playlist_cover_draft.dart';

class PlaylistCoverImage extends StatelessWidget {
  const PlaylistCoverImage({super.key, required this.playlist, this.onRetry});

  final Playlist playlist;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    final draft = AvatarSectionSession.lookup(
      playlist.avatarId,
    )?.playlistCover(playlist.id);
    return draft == null
        ? _image(playlist, null)
        : ListenableBuilder(
            listenable: draft,
            builder: (context, _) {
              final applies = draft.appliesTo(playlist);
              final crop = applies ? draft.crop : null;
              final pending = applies && draft.saving;
              return Stack(
                fit: StackFit.expand,
                children: [
                  _image(draft.current(playlist), crop),
                  if (pending || crop != null)
                    Center(
                      child: Material(
                        color: Colors.black87,
                        borderRadius: BorderRadius.circular(6),
                        child: pending
                            ? Padding(
                                padding: const EdgeInsets.all(8),
                                child: Column(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    const SizedBox.square(
                                      dimension: 16,
                                      child: CircularProgressIndicator(
                                        strokeWidth: 2,
                                        color: Colors.white,
                                      ),
                                    ),
                                    const SizedBox(height: 4),
                                    Text(
                                      context.watch<LocalizationService>().t(
                                        'avatars.details.savingTitle',
                                      ),
                                      textAlign: TextAlign.center,
                                      style: const TextStyle(
                                        fontSize: 11,
                                        color: Colors.white,
                                      ),
                                    ),
                                  ],
                                ),
                              )
                            : IconButton(
                                tooltip: context.watch<LocalizationService>().t(
                                  'campaignLook.retrySave',
                                ),
                                onPressed: onRetry,
                                icon: Icon(
                                  onRetry == null
                                      ? Icons.error_outline
                                      : Icons.refresh,
                                  color: Colors.white,
                                ),
                              ),
                      ),
                    ),
                ],
              );
            },
          );
  }

  Widget _image(Playlist p, CoverCrop? crop) {
    const placeholder = Center(
      child: Icon(Icons.playlist_play, size: 60, color: Colors.white54),
    );
    final full = p.coverImageUrl;
    final url = (p.coverThumbUrl ?? '').isEmpty ? full : p.coverThumbUrl;
    if (crop == null && (url == null || url.isEmpty)) return placeholder;
    return Image(
      key: ValueKey((p.avatarId, p.id)),
      image: crop != null ? MemoryImage(crop.bytes) : NetworkImage(url!),
      fit: BoxFit.cover,
      gaplessPlayback: true,
      errorBuilder: (_, _, _) => full != null && full.isNotEmpty && full != url
          ? Image.network(
              full,
              fit: BoxFit.cover,
              errorBuilder: (_, _, _) => placeholder,
            )
          : placeholder,
    );
  }
}
