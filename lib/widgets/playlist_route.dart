import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../models/playlist_models.dart';
import '../services/localization_service.dart';
import '../services/playlist_service.dart';
import '../services/avatar_section_session.dart';
import 'account_session_view.dart';

enum PlaylistPage {
  list,
  scheduler,
  timeline;

  static PlaylistPage? match(List<String> path) {
    if (path.any((id) => id.isEmpty || id.contains('/'))) return null;
    return switch (path) {
      ['playlists', _] => list,
      ['playlists', _, 'edit', _] => scheduler,
      ['playlists', _, 'timeline', _] ||
      ['playlists', _, 'edit', _, 'timeline'] => timeline,
      _ => null,
    };
  }

  Future<Object?> open(
    BuildContext context,
    Playlist playlist, {
    bool fromScheduler = false,
  }) {
    final location = Uri(
      pathSegments: [
        '',
        'playlists',
        playlist.avatarId,
        if (this != list) ...[
          this == scheduler || fromScheduler ? 'edit' : 'timeline',
          playlist.id,
          if (this == timeline && fromScheduler) 'timeline',
        ],
      ],
    );
    return Navigator.pushNamed<dynamic>(
      context,
      location.toString(),
      arguments: playlist,
    );
  }
}

/// On a browser reload Flutter also creates the parent routes. Load each
/// parent's data on its first visit, and keep its state on subsequent returns.
class PlaylistRouteBody extends StatefulWidget {
  const PlaylistRouteBody({
    super.key,
    required this.avatarId,
    required this.child,
    this.onBack,
  });

  final String avatarId;
  final Widget child;
  final ValueChanged<BuildContext>? onBack;

  @override
  State<PlaylistRouteBody> createState() => _PlaylistRouteBodyState();
}

class _PlaylistRouteBodyState extends State<PlaylistRouteBody> {
  bool _visited = false;

  @override
  Widget build(BuildContext context) {
    _visited = _visited || (ModalRoute.isCurrentOf(context) ?? true);
    return _visited
        ? AccountSessionView(
            ownerAvatarId: widget.avatarId,
            onBack: widget.onBack,
            child: widget.child,
          )
        : const SizedBox.shrink();
  }
}

class RestoredPlaylist extends StatefulWidget {
  const RestoredPlaylist({
    super.key,
    required this.avatarId,
    required this.playlistId,
    required this.builder,
  });

  final String avatarId;
  final String playlistId;
  final Widget Function(Playlist) builder;

  @override
  State<RestoredPlaylist> createState() => _RestoredPlaylistState();
}

class _RestoredPlaylistState extends State<RestoredPlaylist> {
  Future<Playlist?> _load() => PlaylistService().getOne(
    widget.avatarId,
    widget.playlistId,
    visit: AvatarSectionSession.lookup(widget.avatarId),
  );
  late Future<Playlist?> _playlist = _load();

  @override
  Widget build(BuildContext context) => FutureBuilder<Playlist?>(
    future: _playlist,
    builder: (context, snapshot) {
      if (snapshot.connectionState != ConnectionState.done) {
        return const Scaffold(body: Center(child: CircularProgressIndicator()));
      }
      final playlist = snapshot.data;
      if (playlist != null) return widget.builder(playlist);
      return Scaffold(
        appBar: AppBar(),
        body: Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (snapshot.hasError)
                IconButton(
                  tooltip: MaterialLocalizations.of(
                    context,
                  ).refreshIndicatorSemanticLabel,
                  icon: const Icon(Icons.refresh),
                  onPressed: () => setState(() => _playlist = _load()),
                ),
              TextButton.icon(
                icon: const Icon(Icons.playlist_play),
                label: Text(
                  context.watch<LocalizationService>().t('playlists.title'),
                ),
                onPressed: () => Navigator.pushReplacementNamed(
                  context,
                  Uri(
                    pathSegments: ['', 'playlists', widget.avatarId],
                  ).toString(),
                ),
              ),
            ],
          ),
        ),
      );
    },
  );
}
