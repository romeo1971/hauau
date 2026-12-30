import 'package:flutter/material.dart';
import 'dart:async';
import 'package:video_player/video_player.dart';
import 'package:firebase_storage/firebase_storage.dart';
import '../services/doc_thumb_service.dart';
import '../services/avatar_section_session.dart';
import '../widgets/media/gallery_video_poster.dart';
import '../widgets/media/gallery_network_thumbnail.dart';
import '../widgets/media/playlist_audio.dart';
import '../models/media_models.dart';
import '../models/playlist_media_links.dart';
import '../widgets/media/confirm_playlist_asset_removal.dart';
import '../services/localization_service.dart';
import 'package:provider/provider.dart';
import '../models/profile_media.dart';
import '../services/media_service.dart';
import '../services/playlist_service.dart';
import '../services/playlist_gallery_access.dart';
import '../theme/app_theme.dart';

class PlaylistMediaAssetsScreen extends StatefulWidget {
  final PlaylistGalleryAccess access;
  final String avatarId;
  final List<AvatarMedia> preselected;
  final String? playlistId; // optional: für Bereinigung
  const PlaylistMediaAssetsScreen({
    super.key,
    required this.avatarId,
    required this.access,
    this.preselected = const [],
    this.playlistId,
  });

  @override
  State<PlaylistMediaAssetsScreen> createState() =>
      _PlaylistMediaAssetsScreenState();
}

class _PlaylistMediaAssetsScreenState extends State<PlaylistMediaAssetsScreen> {
  final _mediaSvc = MediaService();
  final _playlistSvc = PlaylistService();
  // Shared by this picker visit. Firebase lists a directory, never a filename prefix.
  final _thumbFolders = <(String, AvatarMediaType), Future<ListResult>>{};
  List<AvatarMedia> _all = [];
  final _selected = <(String, AvatarMediaType, String)>{};
  late PlaylistMediaLinks _links;
  bool _saving = false;
  String _tab = 'images';
  bool _portrait = true;
  final TextEditingController _search = TextEditingController();
  String _term = '';
  final Map<String, VideoPlayerController> _videoCtrls = {};
  final _initializing = <String, Future<VideoPlayerController>>{};
  final _thumbnailLookups =
      <(String, AvatarMediaType, String, String), Future<String?>>{};
  late final _audio = PlaylistAudio(canPlay: _canPlay);
  bool _canPlay(String url) =>
      _all.any((m) => m.url == url && widget.access.allows(m));

  void _accessChanged() {
    if (!mounted) return;
    _audio.recheckAccess();
    for (final url
        in _videoCtrls.keys.where((url) => !_canPlay(url)).toList()) {
      _initializing.remove(url);
      unawaited(_videoCtrls.remove(url)?.dispose());
    }
    setState(() {
      if (!widget.access.current) {
        _all = [];
        _selected.clear();
      }
    });
  }

  StreamSubscription<Map<String, dynamic>>? _settingsChanges;

  @override
  void initState() {
    super.initState();
    widget.access.addListener(_accessChanged);
    _load();
    _search.addListener(
      () => setState(() => _term = _search.text.toLowerCase()),
    );
  }

  @override
  void dispose() {
    widget.access.removeListener(_accessChanged);
    _settingsChanges?.cancel();
    for (final c in _videoCtrls.values) {
      c.dispose();
    }
    _videoCtrls.clear();
    _initializing.clear();
    _audio.dispose();
    _search.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    if (!widget.access.current ||
        widget.access.visit.avatarId != widget.avatarId) {
      return;
    }
    // Hero-URLs laden (imageUrls/videoUrls aus AvatarData)
    Set<String> heroUrls = {};
    try {
      final doc = await AvatarSectionSession.avatar(widget.avatarId);
      if (doc.exists) {
        heroUrls = ProfileMedia.galleryExclusions(doc.data());
      }
    } catch (e) {
      debugPrint('❌ Fehler beim Laden der Hero-URLs: $e');
    }

    if (!mounted || !widget.access.current) return;
    final list = await _mediaSvc.list(
      widget.avatarId,
      visit: AvatarSectionSession.lookup(widget.avatarId),
    );
    final rows = widget.playlistId == null
        ? <Map<String, dynamic>>[]
        : await _playlistSvc.listAssets(
            widget.avatarId,
            widget.playlistId!,
            visit: AvatarSectionSession.lookup(widget.avatarId),
          );
    if (!mounted || !widget.access.current) return;
    widget.access.useLoadedRows();
    _links = PlaylistMediaLinks(list, rows);
    final visit = AvatarSectionSession.lookup(widget.avatarId);
    void showEligible(Set<String> excluded) {
      _all = list
          .where(
            (m) =>
                m.voiceClone != true &&
                !excluded.contains(ProfileMedia.galleryKey(m.url)),
          )
          .toList();
    }

    _settingsChanges = visit?.gallerySettingsChanges.listen((fields) {
      if (mounted && widget.access.current) {
        setState(() => showEligible(ProfileMedia.galleryExclusions(fields)));
      }
    });
    setState(() {
      showEligible(
        visit?.avatarFields == null
            ? heroUrls
            : ProfileMedia.galleryExclusions(visit!.avatarFields),
      );
      final selected = widget.playlistId == null
          ? widget.preselected
          : _links.rows.keys.map(_links.forAsset).whereType<AvatarMedia>();
      _selected.addAll(selected.map((e) => e.identity));
    });
  }

  @override
  Widget build(BuildContext context) {
    return WillPopScope(
      onWillPop: () async {
        // Beim Zurückgehen aktuelle Auswahl als Ergebnis zurückgeben
        if (_saving) return false;
        final result = _all
            .where(
              (m) =>
                  _selected.contains(m.identity) &&
                  (widget.playlistId != null || widget.access.allows(m)),
            )
            .toList();
        Navigator.pop(context, result);
        return false;
      },
      child: Scaffold(
        appBar: AppBar(
          title: const Text('Media Assets'),
          iconTheme: const IconThemeData(color: Colors.white),
          actions: const [],
          bottom: PreferredSize(
            preferredSize: const Size.fromHeight(84),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  color: const Color(0xFF1E1E1E),
                  height: 35,
                  child: Row(
                    children: [
                      // erstes Icon ganz links (kein Außenabstand)
                      _tabBtn('images', Icons.image_outlined, isFirst: true),
                      _tabBtn('videos', Icons.videocam_outlined),
                      _tabBtn('documents', Icons.description_outlined),
                      _tabBtn('audio', Icons.audiotrack),
                      const Spacer(),
                      if (_tab != 'audio')
                        TextButton(
                          onPressed: () =>
                              setState(() => _portrait = !_portrait),
                          style: ButtonStyle(
                            padding: const WidgetStatePropertyAll(
                              EdgeInsets.zero,
                            ),
                            minimumSize: const WidgetStatePropertyAll(
                              Size(40, 35),
                            ),
                          ),
                          child: _portrait
                              ? ShaderMask(
                                  shaderCallback: (bounds) =>
                                      const LinearGradient(
                                        colors: [
                                          AppColors.magenta,
                                          AppColors.lightBlue,
                                        ],
                                      ).createShader(bounds),
                                  child: const Icon(
                                    Icons.stay_primary_portrait,
                                    size: 18,
                                    color: Colors.white,
                                  ),
                                )
                              : const Icon(
                                  Icons.stay_primary_landscape,
                                  size: 18,
                                  color: Colors.white54,
                                ),
                        ),
                    ],
                  ),
                ),
                // Suche in separatem Fullwidth-Container
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 12,
                    vertical: 8,
                  ),
                  alignment: Alignment.center,
                  child: SizedBox(
                    height: 36,
                    width: double.infinity,
                    child: TextField(
                      controller: _search,
                      style: const TextStyle(fontSize: 12, color: Colors.white),
                      cursorColor: Colors.white,
                      decoration: const InputDecoration(
                        isDense: true,
                        hintText: 'Suche nach Medien...',
                        hintStyle: TextStyle(
                          color: Colors.white54,
                          fontSize: 12,
                        ),
                        prefixIcon: Padding(
                          padding: EdgeInsets.only(left: 6),
                          child: Icon(
                            Icons.search,
                            color: Colors.white70,
                            size: 18,
                          ),
                        ),
                        prefixIconConstraints: BoxConstraints(
                          minWidth: 24,
                          maxWidth: 28,
                        ),
                        filled: true,
                        fillColor: Color(0x1FFFFFFF),
                        border: OutlineInputBorder(
                          borderSide: BorderSide(color: Colors.white24),
                        ),
                        enabledBorder: OutlineInputBorder(
                          borderSide: BorderSide(color: Colors.white24),
                        ),
                        focusedBorder: OutlineInputBorder(
                          borderSide: BorderSide(color: Colors.white24),
                        ),
                        contentPadding: EdgeInsets.symmetric(
                          horizontal: 8,
                          vertical: 10,
                        ),
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
        body: Padding(padding: const EdgeInsets.all(12), child: _buildGrid()),
      ),
    );
  }

  Widget _tabBtn(String t, IconData icon, {bool isFirst = false}) {
    final sel = _tab == t;
    final grad = Theme.of(context).extension<AppGradients>()?.magentaBlue;
    return SizedBox(
      height: 35,
      child: TextButton(
        onPressed: () => setState(() {
          _tab = t;
          // Orientation nicht über Tabs hinweg „mitnehmen“:
          if (t == 'documents' || t == 'audio') {
            _portrait = true; // Dokumente/Audios immer sichtbar machen
          }
        }),
        style: ButtonStyle(
          padding: WidgetStatePropertyAll(
            EdgeInsets.only(left: isFirst ? 0 : 4, right: 4),
          ),
        ),
        child: sel
            ? Ink(
                decoration: BoxDecoration(gradient: grad),
                child: SizedBox(
                  width: 48,
                  height: double.infinity,
                  child: Icon(icon, color: Colors.white),
                ),
              )
            : SizedBox(
                width: 48,
                height: double.infinity,
                child: Icon(icon, color: Colors.white54),
              ),
      ),
    );
  }

  List<AvatarMedia> get _filtered {
    return _all.where((m) {
      switch (_tab) {
        case 'images':
          if (m.type != AvatarMediaType.image) return false;
          break;
        case 'videos':
          if (m.type != AvatarMediaType.video) return false;
          break;
        case 'documents':
          if (m.type != AvatarMediaType.document) return false;
          break;
        case 'audio':
          if (m.type != AvatarMediaType.audio) return false;
          break;
      }
      // Orientation-Filter: Audio nie filtern, bei Videos/Bildern nur filtern,
      // wenn eine verlässliche aspectRatio vorhanden ist. Dokumente ohne AR
      // als Portrait behandeln (bis Thumb erstellt wurde).
      if (_tab != 'audio') {
        double? ar = m.aspectRatio;
        // Dokumente ohne AR als Portrait behandeln (bis Thumb da ist)
        if (ar == null && m.type == AvatarMediaType.document) {
          ar = 9 / 16;
        }
        // Videos/Bilder ohne AR nicht herausfiltern (behalten)
        if ((m.type == AvatarMediaType.video ||
                m.type == AvatarMediaType.image) &&
            ar == null) {
          // skip orientation filtering
        } else {
          final isPortrait = (ar ?? 9 / 16) < 1.0;
          final orientOk = _portrait ? isPortrait : !isPortrait;
          if (!orientOk) return false;
        }
      }
      if (_term.isEmpty) return true;
      final name = (m.originalFileName ?? m.url).toLowerCase();
      final tagsStr = (m.tags ?? []).map((t) => t.toLowerCase()).join(' ');
      return name.contains(_term) || tagsStr.contains(_term);
    }).toList();
  }

  Widget _buildGrid() {
    final items = _filtered;
    return LayoutBuilder(
      builder: (context, cons) {
        final col = (cons.maxWidth / 180).floor().clamp(2, 8);
        return GridView.builder(
          gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
            crossAxisCount: _tab == 'audio'
                ? (cons.maxWidth / 328).floor().clamp(1, 6)
                : col,
            mainAxisSpacing: 12,
            crossAxisSpacing: 12,
            // Für Audio fixe Höhe statt AspectRatio
            mainAxisExtent: _tab == 'audio' ? 148 : null,
            // Für Nicht-Audio: ca. 30% kleinere Höhe
            childAspectRatio: _tab == 'audio' ? 1.0 : (_portrait ? 0.8 : 2.3),
          ),
          itemCount: items.length,
          itemBuilder: (ctx, i) {
            final m = items[i];
            final sel = _selected.contains(m.identity);
            if (!widget.access.allows(m)) {
              return LockedPlaylistFile(
                media: m,
                onRemove: sel && !_saving
                    ? () => _toggleAsset(m, selected: true)
                    : null,
              );
            }
            return GestureDetector(
              onTap: _saving ? null : () => _toggleAsset(m, selected: sel),
              child: Column(
                children: [
                  // Kachel oben
                  if (_tab == 'audio')
                    Container(
                      height: 96,
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(8),
                        border: Border.all(
                          color: sel ? Colors.lightGreenAccent : Colors.white24,
                          width: sel ? 2 : 1,
                        ),
                      ),
                      clipBehavior: Clip.hardEdge,
                      child: _buildMediaCard(m),
                    )
                  else
                    Expanded(
                      child: Container(
                        decoration: BoxDecoration(
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(
                            color: sel
                                ? Colors.lightGreenAccent
                                : Colors.white24,
                            width: sel ? 2 : 1,
                          ),
                        ),
                        clipBehavior: Clip.hardEdge,
                        child: _buildMediaCard(m),
                      ),
                    ),
                  // Steuerleiste unter der Kachel (nur Audio)
                  if (_tab == 'audio')
                    Padding(
                      padding: const EdgeInsets.only(top: 6),
                      child: PlaylistAudioControls(_audio, m.url),
                    ),
                ],
              ),
            );
          },
        );
      },
    );
  }

  Widget _videoPreview(AvatarMedia media, String? thumbUrl) {
    return Stack(
      fit: StackFit.expand,
      children: [
        Image(
          image: GalleryVideoPoster(
            avatarId: widget.avatarId,
            mediaId: media.documentId,
            videoUrl: media.url,
            thumbnailUrl: thumbUrl,
          ),
          fit: BoxFit.cover,
          errorBuilder: (context, error, stack) =>
              FutureBuilder<VideoPlayerController>(
                future: _videoControllerFor(media.url),
                builder: (context, snapshot) {
                  final controller = snapshot.data;
                  if (controller == null) return const SizedBox.shrink();
                  return FittedBox(
                    fit: BoxFit.cover,
                    child: SizedBox(
                      width: controller.value.size.width,
                      height: controller.value.size.height,
                      child: VideoPlayer(controller),
                    ),
                  );
                },
              ),
        ),
        const Center(
          child: Icon(
            Icons.play_circle_outline,
            size: 36,
            color: Colors.white70,
          ),
        ),
      ],
    );
  }

  Future<String?> _thumbnailFor(AvatarMedia media) =>
      _thumbnailLookups.putIfAbsent((
        media.avatarId,
        media.type,
        media.documentId,
        media.url,
      ), () => _missingThumbnail(media));

  Widget _buildMediaCard(AvatarMedia m) {
    switch (m.type) {
      case AvatarMediaType.image:
        return Image(
          image: GalleryNetworkThumbnail.forOwner(
            m.thumbUrl ?? m.url,
            m.id,
            AvatarSectionSession.lookup(m.avatarId),
          ),
          fit: BoxFit.cover,
        );
      case AvatarMediaType.video:
        if ((m.thumbUrl ?? '').isNotEmpty) return _videoPreview(m, m.thumbUrl);
        return FutureBuilder<String?>(
          future: _thumbnailFor(m),
          builder: (context, snapshot) => _videoPreview(m, snapshot.data),
        );
      case AvatarMediaType.document:
        if ((m.thumbUrl ?? '').isNotEmpty) {
          return Image.network(
            m.thumbUrl!,
            fit: BoxFit.cover,
            errorBuilder: (context, error, stackTrace) => _docFallback(m),
          );
        }
        // Kein Thumb: Erzeuge live und speichere dauerhaft
        return FutureBuilder<String?>(
          future: _thumbnailFor(m),
          builder: (ctx, snap) {
            final url = snap.data;
            if (url != null && url.isNotEmpty) {
              return Image.network(
                url,
                fit: BoxFit.cover,
                errorBuilder: (context, error, stackTrace) => _docFallback(m),
              );
            }
            return _docFallback(m);
          },
        );
      case AvatarMediaType.audio:
        final fileName =
            (m.originalFileName ??
            Uri.parse(m.url).pathSegments.last.split('?').first);
        // NUR Name + Zeit in der Kachel (keine Icons, keine Waveform)
        return Tooltip(
          message: fileName,
          child: Container(
            color: const Color(0xFF101010),
            alignment: Alignment.center,
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Text(
                  fileName,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  textAlign: TextAlign.center,
                  style: const TextStyle(color: Colors.white70, fontSize: 12),
                ),
                const SizedBox(height: 4),
                PlaylistAudioTime(_audio, m.url),
              ],
            ),
          ),
        );
    }
  }

  Widget _docFallback(AvatarMedia m) {
    return Container(
      color: const Color(0xFF101010),
      child: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(Icons.description, color: Colors.white70, size: 28),
            const SizedBox(height: 6),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 8),
              child: Text(
                (m.originalFileName ?? m.url.split('/').last),
                textAlign: TextAlign.center,
                overflow: TextOverflow.ellipsis,
                maxLines: 2,
                style: const TextStyle(fontSize: 12),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Future<VideoPlayerController> _videoControllerFor(String url) =>
      _initializing.putIfAbsent(url, () async {
        final controller = VideoPlayerController.networkUrl(Uri.parse(url));
        _videoCtrls[url] = controller;
        try {
          await controller.initialize();
          if (!mounted ||
              !_canPlay(url) ||
              !identical(_videoCtrls[url], controller)) {
            throw StateError('Preview closed');
          }
          await controller.setVolume(0);
          if (!mounted ||
              !_canPlay(url) ||
              !identical(_videoCtrls[url], controller)) {
            throw StateError('Preview closed');
          }
          return controller;
        } catch (_) {
          if (identical(_videoCtrls[url], controller)) {
            _initializing.remove(url);
            _videoCtrls.remove(url);
            await controller.dispose();
          }
          rethrow;
        }
      });

  Future<String?> _missingThumbnail(AvatarMedia media) async {
    if (!widget.access.allows(media)) return null;
    final type = media.type;
    final avatar = media.avatarId;
    final folder = FirebaseStorage.instance.ref(
      'avatars/$avatar/${MediaService.collectionName(type)}/thumbs',
    );
    final key = (avatar, type);
    final pending = _thumbFolders.putIfAbsent(key, folder.listAll);
    try {
      final listing = await pending;
      if (!mounted || !widget.access.allows(media)) return null;
      // Legacy uploads can have an embedded ID distinct from their document key.
      // A flat basename may also match two IDs (e.g. "x" and "x_123").
      final neighbours = _links.media
          .where((m) => m.type == type && !m.isSameItem(media))
          .expand((m) => [m.id, m.documentId])
          .toSet();
      final ids = {media.id, media.documentId}..removeAll(neighbours);
      final candidates = listing.items
          .where(
            (file) =>
                ids.any(
                  (id) => DocThumbService.matchesThumbnail(file.name, id),
                ) &&
                !neighbours.any(
                  (id) => DocThumbService.matchesThumbnail(file.name, id),
                ),
          )
          .toList();
      for (final dir in listing.prefixes.where(
        (dir) => ids.contains(dir.name),
      )) {
        final nested = await dir.listAll();
        candidates.addAll(
          nested.items.where(
            (file) => RegExp(
              r'\.(png|jpe?g|webp)$',
              caseSensitive: false,
            ).hasMatch(file.name),
          ),
        );
      }
      if (candidates.isNotEmpty) {
        Reference winner = candidates.first;
        if (candidates.length > 1) {
          final dated = await Future.wait(
            candidates.map(
              (file) async => (
                file,
                (await file.getMetadata()).updated?.millisecondsSinceEpoch ?? 0,
              ),
            ),
          );
          dated.sort((a, b) => b.$2.compareTo(a.$2));
          winner = dated.first.$1;
        }
        final url = await winner.getDownloadURL();
        if (!mounted || !widget.access.allows(media)) return null;
        return await _mediaSvc.attachMissingThumbnail(media, url);
      }
      if (type == AvatarMediaType.document) {
        if (!mounted || !widget.access.allows(media)) return null;
        return await DocThumbService.generateAndStoreThumb(media);
      }
      return null;
    } on FirebaseException {
      if (identical(_thumbFolders[key], pending)) _thumbFolders.remove(key);
      return null;
    }
  }

  Future<void> _toggleAsset(AvatarMedia media, {required bool selected}) async {
    if (_saving ||
        !widget.access.current ||
        (!selected && !widget.access.allows(media))) {
      return;
    }
    setState(() => _saving = true);
    try {
      final playlist = widget.playlistId;
      if (playlist != null) {
        if (selected && !await confirmPlaylistAssetRemoval(context, media))
          return;
        final rows = selected
            ? [for (final key in _links.keysFor(media)) _links.rows[key]!]
            : [_links.newAsset(media)];
        for (final row in rows) {
          if (!mounted ||
              !widget.access.current ||
              (!selected && !widget.access.allows(media))) {
            return;
          }
          await _playlistSvc.changeAsset(
            widget.avatarId,
            playlist,
            row,
            remove: selected,
          );
          if (selected) {
            _links.rows.remove(row['id']);
          } else {
            _links.rows[row['id'] as String] = row;
          }
        }
      }
      if (!mounted || !widget.access.current) return;
      setState(
        () => selected
            ? _selected.remove(media.identity)
            : _selected.add(media.identity),
      );
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              context.read<LocalizationService>().t(
                'avatars.details.saveFailed',
              ),
            ),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }
}

class LockedPlaylistFile extends StatelessWidget {
  const LockedPlaylistFile({super.key, required this.media, this.onRemove});

  final AvatarMedia media;
  final VoidCallback? onRemove;

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    return Material(
      color: Colors.white10,
      borderRadius: BorderRadius.circular(8),
      child: Row(
        children: [
          const Padding(
            padding: EdgeInsets.symmetric(horizontal: 6),
            child: Icon(Icons.lock_outline, color: Colors.white70, size: 18),
          ),
          Expanded(
            child: Text(
              media.fileName,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(color: Colors.white70, fontSize: 12),
            ),
          ),
          if (onRemove != null)
            IconButton(
              icon: const Icon(Icons.close, size: 20),
              tooltip: loc.t('profile.remove'),
              onPressed: onRemove,
            ),
        ],
      ),
    );
  }
}
