import 'dart:async';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../services/localization_service.dart';
import '../widgets/media/playlist_audio.dart';
import '../widgets/playlist_cover_image.dart';
import '../models/playlist_models.dart';
import '../models/media_models.dart';
import '../services/media_service.dart';
import '../services/avatar_section_session.dart';
import '../services/playlist_service.dart';
import '../services/playlist_gallery_access.dart';
import '../theme/app_theme.dart';
import 'playlist_media_assets_screen.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/cupertino.dart';
import '../models/playlist_media_links.dart';
import '../widgets/media/confirm_playlist_asset_removal.dart';
import '../services/audio_cover_service.dart';

class PlaylistTimelineScreen extends StatefulWidget {
  final Playlist playlist;
  const PlaylistTimelineScreen({super.key, required this.playlist});

  @override
  State<PlaylistTimelineScreen> createState() => _PlaylistTimelineScreenState();
}

class _PlaylistTimelineScreenState extends State<PlaylistTimelineScreen>
    with SingleTickerProviderStateMixin {
  String _tab = 'images'; // images|videos|documents|audio
  bool _portrait = true;
  bool _showAssets = true; // Toggle: Media Assets sichtbar
  static const _dragHintDismissedKey = 'playlist_timeline_drag_hint_dismissed';
  bool _showDragHint = false;
  final bool _showTimeline = true; // Toggle: Timeline sichtbar
  final _mediaSvc = MediaService();
  final _playlistSvc = PlaylistService();
  PlaylistGalleryAccess? _access;
  bool _canUse(AvatarMedia media) => _access?.allows(media) == true;

  void _accessChanged() {
    if (!mounted) return;
    _audio.recheckAccess();
    setState(() {
      if (_access?.current != true) {
        _loadFailed = true;
        _allMedia.clear();
        _assets.clear();
        _timeline.clear();
      }
    });
  }

  List<AvatarMedia> _allMedia = [];
  var _links = PlaylistMediaLinks([], []);
  var _loadedEntryIds = <String>{};
  final _removing = <(String, AvatarMediaType, String)>{};
  final List<AvatarMedia> _timeline = [];
  final List<Key> _timelineKeys = [];
  // Persistente Entry-IDs (Firestore doc.id) je Timeline-Item
  final List<String> _timelineEntryIds = [];
  final List<AvatarMedia> _assets = []; // rechte Seite: Timeline-Assets
  // (entfernt) alter horizontaler Split-Ratio
  // double _splitRatio = 0.38;
  // ignore: unused_field
  final bool _showSearch = false;
  final String _searchTerm = '';
  final TextEditingController _searchController = TextEditingController();
  bool _timelineHover = false;
  // (entfernt) alter Resizer-Hover
  // bool _resizerHover = false;
  final String _assetSort = 'name'; // 'name' | 'type'
  final TextEditingController _assetsSearchCtl = TextEditingController();
  String _assetsSearchTerm = '';
  bool _searchOpen = false; // toggled Search in CTA-Zeile
  // Verzögerung pro Timeline-Asset (Sekunden bis Einblendung im Chat)
  final Map<String, int> _itemDelaySec = {};
  // Sichtbarkeit pro Timeline-Asset (on/off wie HeroImages)
  final Map<String, bool> _itemEnabled = {};
  // Timeline Playback/Enable Toggles
  bool _timelineLoop = true;
  bool _timelineEnabled = true;
  bool _timelineShowAsDuration = false; // Anzeige: Dauer vs. Position

  String _formatMmSs(int seconds) {
    final m = (seconds ~/ 60).toString().padLeft(2, '0');
    final s = (seconds % 60).toString().padLeft(2, '0');
    return '$m:$s';
  }

  String _getTimelineEntryId(int index) {
    // Stabile ID: aus Firestore oder lokal erzeugt und gemerkt
    if (index < _timelineEntryIds.length &&
        _timelineEntryIds[index].isNotEmpty) {
      return _timelineEntryIds[index];
    }
    // Fallback: generiere neue ID und speichere sie lokal, bis persistiert
    final media = (index < _timeline.length) ? _timeline[index] : null;
    final unique = FirebaseFirestore.instance.collection('avatars').doc().id;
    final generated = '${media?.documentId ?? 'asset'}_$unique';
    if (index >= _timelineEntryIds.length) {
      _timelineEntryIds.add(generated);
    } else {
      _timelineEntryIds[index] = generated;
    }
    return generated;
  }

  int _getTimelineItemMinutes(int index) {
    final entryId = _getTimelineEntryId(index);
    final sec = _itemDelaySec[entryId] ?? 60; // Default 1 Min
    return (sec / 60).round().clamp(1, 30);
  }

  int _elapsedTimelineSeconds(int end, {bool activeOnly = true}) {
    var seconds = 0;
    for (final id in _timelineEntryIds.take(end)) {
      if (!activeOnly || (_itemEnabled[id] ?? true))
        seconds += _itemDelaySec[id] ?? 60;
    }
    return seconds;
  }

  Future<void> _setTimelineItemMinutes(int index, int minutes) {
    if (index >= _timeline.length || !_canUse(_timeline[index])) {
      return Future.value();
    }
    final id = _getTimelineEntryId(index);
    final selected = minutes.clamp(1, 30);
    final seconds = selected * 60;
    final start = _elapsedTimelineSeconds(index, activeOnly: false);
    return _editTimelineEntry(id, _itemDelaySec, seconds, {
      'delaySec': seconds,
      'minDropdown': selected,
      'minutes': selected,
      'timeStartzeit': start,
      'startSec': start,
    });
  }

  Future<void> _toggleEntryActivity(int index) {
    if (index >= _timeline.length || !_canUse(_timeline[index])) {
      return Future.value();
    }
    final id = _getTimelineEntryId(index);
    final enabled = !(_itemEnabled[id] ?? true);
    return _editTimelineEntry(id, _itemEnabled, enabled, {'activity': enabled});
  }

  Future<void> _editTimelineEntry<T extends Object>(
    String id,
    Map<String, T> values,
    T value,
    Map<String, dynamic> fields,
  ) {
    final playlist = widget.playlist;
    final previous = values[id];
    setState(() => values[id] = value);
    return _queueTimelineWrite(() async {
      try {
        final index = _timelineEntryIds.indexOf(id);
        if (index < 0 ||
            index >= _timeline.length ||
            !_canUse(_timeline[index])) {
          throw StateError('Timeline entry unavailable');
        }
        await _playlistSvc.updateTimelineEntry(
          playlist.avatarId,
          playlist.id,
          id,
          fields,
        );
      } catch (_) {
        if (mounted && values[id] == value) {
          setState(() {
            if (previous == null) {
              values.remove(id);
            } else {
              values[id] = previous;
            }
          });
        }
        rethrow;
      }
    });
  }

  // (entfernt) Breiten-Anker – nicht mehr nötig im vertikalen Layout

  // Puls-Animation für CTA, wenn noch keine Assets vorhanden sind
  late final AnimationController _pulseCtrl;
  late final Animation<double> _pulse;

  late final _audio = PlaylistAudio(
    canPlay: (url) => _assets.any((m) => m.url == url && _canUse(m)),
  );
  bool _loading = false; // Ladezustand für sanfte UI
  bool _firstLoadDone = false; // verhindert flackernde Start-UI
  bool _loadFailed = false;

  // Vertikaler Split (Assets oben, Timeline unten)
  double _verticalRatio = 0.55; // Anteil Assets-Höhe
  bool _vResizerHover = false;

  String _displayName(AvatarMedia m) {
    final ofn = m.originalFileName;
    if ((ofn ?? '').trim().isNotEmpty) {
      return ofn!.trim();
    }
    try {
      final uri = Uri.parse(m.url);
      String last = uri.pathSegments.isNotEmpty ? uri.pathSegments.last : m.url;
      final qIdx = last.indexOf('?');
      if (qIdx >= 0) last = last.substring(0, qIdx);
      return Uri.decodeComponent(last).replaceAll('+', ' ');
    } catch (_) {
      final raw = m.url.split('/').last;
      final qIdx = raw.indexOf('?');
      final cut = qIdx >= 0 ? raw.substring(0, qIdx) : raw;
      return cut;
    }
  }

  void _syncKeysLength() {
    // Halte die Keys-Liste stabil gleich lang wie die Timeline
    while (_timelineKeys.length < _timeline.length) {
      _timelineKeys.add(UniqueKey());
    }
    while (_timelineKeys.length > _timeline.length) {
      _timelineKeys.removeLast();
    }
  }

  @override
  void initState() {
    super.initState();
    // Puls-Animation initialisieren
    _pulseCtrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1200),
    )..repeat(reverse: true);
    // Puls über Opacity: 0.3 ↔ 1.0
    _pulse = Tween<double>(
      begin: 0.3,
      end: 1.0,
    ).chain(CurveTween(curve: Curves.easeInOut)).animate(_pulseCtrl);
    _load();
    unawaited(_loadDragHint());
    _assetsSearchCtl.addListener(() {
      setState(() => _assetsSearchTerm = _assetsSearchCtl.text.toLowerCase());
    });
  }

  Future<void> _loadDragHint() async {
    bool dismissed = false;
    try {
      dismissed =
          await SharedPreferencesAsync().getBool(_dragHintDismissedKey) ??
          false;
    } catch (_) {
      // Keep the instruction available when local preferences cannot be read.
    }
    if (mounted && !dismissed) setState(() => _showDragHint = true);
  }

  Future<void> _dismissDragHint() async {
    if (!_showDragHint) return;
    setState(() => _showDragHint = false);
    try {
      await SharedPreferencesAsync().setBool(_dragHintDismissedKey, true);
    } catch (_) {
      if (!mounted) return;
      setState(() => _showDragHint = true);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            context.read<LocalizationService>().t('avatars.details.saveFailed'),
          ),
        ),
      );
    }
  }

  @override
  void dispose() {
    final access = _access;
    if (access != null) {
      access.removeListener(_accessChanged);
      unawaited(_pendingTimelineWrite.whenComplete(access.dispose));
    }
    // Puls-Animation freigeben
    try {
      _pulseCtrl.dispose();
    } catch (_) {}
    _searchController.dispose();
    _assetsSearchCtl.dispose();
    _audio.dispose();
    super.dispose();
  }

  // AppBar‑Style Tab Button (35px hoch), angelehnt an media_gallery_screen
  Widget _buildTopTabAppbarBtn(String tab, IconData icon) {
    final selected = _tab == tab;
    final appGrad = Theme.of(context).extension<AppGradients>()?.magentaBlue;
    const double tabWidth = 68; // Einheitliche Zielbreite (breitere Variante)
    return SizedBox(
      height: 35,
      child: TextButton(
        onPressed: () => setState(() => _tab = tab),
        style: ButtonStyle(
          padding: const WidgetStatePropertyAll(EdgeInsets.zero),
          minimumSize: const WidgetStatePropertyAll(Size(tabWidth, 35)),
          backgroundColor: const WidgetStatePropertyAll(Colors.transparent),
          overlayColor: WidgetStateProperty.resolveWith<Color?>((states) {
            if (states.contains(WidgetState.hovered) ||
                states.contains(WidgetState.focused) ||
                states.contains(WidgetState.pressed)) {
              final mix = Color.lerp(
                AppColors.magenta,
                AppColors.lightBlue,
                0.5,
              )!;
              return mix.withValues(alpha: 0.12);
            }
            return null;
          }),
          foregroundColor: const WidgetStatePropertyAll(Colors.white),
          shape: WidgetStateProperty.resolveWith<OutlinedBorder>((states) {
            final isHover =
                states.contains(WidgetState.hovered) ||
                states.contains(WidgetState.focused);
            if (selected || isHover) {
              return const RoundedRectangleBorder(
                borderRadius: BorderRadius.zero,
              );
            }
            return RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(8),
            );
          }),
        ),
        child: Container(
          width: tabWidth,
          height: double.infinity,
          decoration: selected
              ? BoxDecoration(
                  gradient: appGrad,
                  borderRadius: BorderRadius.zero,
                )
              : null,
          child: Icon(
            icon,
            size: 22,
            color: selected ? Colors.white : Colors.white54,
          ),
        ),
      ),
    );
  }

  // ignore: unused_element
  Widget _buildTopNavBar() {
    return Stack(
      children: [
        Container(height: 35, color: const Color(0xFF0D0D0D)),
        Positioned.fill(child: Container(color: const Color(0x15FFFFFF))),
        SizedBox(
          height: 35,
          child: Row(
            children: [
              _buildTopTabAppbarBtn('images', Icons.image_outlined),
              _buildTopTabAppbarBtn('videos', Icons.videocam_outlined),
              _buildTopTabAppbarBtn('documents', Icons.description_outlined),
              _buildTopTabAppbarBtn('audio', Icons.audiotrack),
              const Spacer(),
              // Orientierung
              SizedBox(
                height: 35,
                child: TextButton(
                  onPressed: () => setState(() => _portrait = !_portrait),
                  style: ButtonStyle(
                    padding: const WidgetStatePropertyAll(EdgeInsets.zero),
                    minimumSize: const WidgetStatePropertyAll(Size(48, 35)),
                    backgroundColor: const WidgetStatePropertyAll(
                      Colors.transparent,
                    ),
                    overlayColor: WidgetStateProperty.resolveWith<Color?>((
                      states,
                    ) {
                      if (states.contains(WidgetState.hovered) ||
                          states.contains(WidgetState.focused) ||
                          states.contains(WidgetState.pressed)) {
                        final mix = Color.lerp(
                          AppColors.magenta,
                          AppColors.lightBlue,
                          0.5,
                        )!;
                        return mix.withValues(alpha: 0.12);
                      }
                      return null;
                    }),
                    foregroundColor: const WidgetStatePropertyAll(Colors.white),
                    shape: WidgetStateProperty.resolveWith<OutlinedBorder>((
                      states,
                    ) {
                      final isHover =
                          states.contains(WidgetState.hovered) ||
                          states.contains(WidgetState.focused);
                      if (isHover) {
                        return const RoundedRectangleBorder(
                          borderRadius: BorderRadius.zero,
                        );
                      }
                      return RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(8),
                      );
                    }),
                  ),
                  child: _portrait
                      ? const Icon(
                          Icons.stay_primary_portrait,
                          size: 22,
                          color: Colors.white, // Weiß wenn selected
                        )
                      : const Icon(
                          Icons.stay_primary_landscape,
                          size: 22,
                          color: Colors.white54,
                        ),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }

  Future<void> _load({bool assetsChanged = false}) async {
    if (!mounted) return;
    setState(() {
      _loading = true;
      _loadFailed = false;
    });
    try {
      final avatarId = widget.playlist.avatarId;
      final playlistId = widget.playlist.id;

      final visit = AvatarSectionSession.forCurrentOwner(avatarId);
      if (visit == null) throw StateError('Playlist owner unavailable');
      if (!visit.hasLiveOwner) await AvatarSectionSession.avatar(avatarId);
      if (!mounted ||
          !identical(visit, AvatarSectionSession.lookup(avatarId))) {
        return;
      }
      if (!identical(_access?.visit, visit)) {
        _access?.dispose();
        _access = PlaylistGalleryAccess(visit)..addListener(_accessChanged);
      }
      final (mediaList, assets2, items2, data) = await (
        _mediaSvc.list(avatarId, visit: visit),
        _playlistSvc.listAssets(
          avatarId,
          playlistId,
          visit: visit,
          fresh: assetsChanged,
        ),
        _playlistSvc.listTimelineItems(avatarId, playlistId, visit: visit),
        _playlistSvc.playlistFields(avatarId, playlistId, visit: visit),
      ).wait;
      if (!mounted ||
          _access?.current != true ||
          !identical(_access?.visit, visit)) {
        return;
      }
      _access!.useLoadedRows();
      _allMedia = mediaList;

      _links = PlaylistMediaLinks(mediaList, assets2);
      _assets
        ..clear()
        ..addAll(
          _links.rows.keys.map(_links.forAsset).whereType<AvatarMedia>(),
        );
      _timeline.clear();
      _timelineEntryIds.clear();
      for (final item in items2) {
        final assetId = item['assetId'];
        if (assetId is! String || !_links.rows.containsKey(assetId)) continue;
        final media = _links.forAsset(assetId, item);
        if (media == null) continue;
        _timeline.add(media);
        _timelineEntryIds.add(item['id'] as String);
      }
      _loadedEntryIds = _timelineEntryIds.toSet();

      _itemDelaySec.clear();
      _itemEnabled.clear();
      for (final it in items2) {
        final entryId = it['id'] as String?;
        if (entryId != null && entryId.isNotEmpty) {
          final seconds = it['delaySec'];
          final minutes = it['minDropdown'] ?? it['minutes'];
          _itemDelaySec[entryId] =
              seconds is num && seconds.isFinite && seconds > 0
              ? seconds.round()
              : minutes is num && minutes.isFinite && minutes > 0
              ? (minutes * 60).round()
              : 60;
          _itemEnabled[entryId] = it['activity'] as bool? ?? true;
        }
      }
      _timelineKeys
        ..clear()
        ..addAll(List.generate(_timeline.length, (_) => UniqueKey()));

      if (data != null) {
        _timelineLoop = data['timelineLoop'] as bool? ?? true;
        _timelineShowAsDuration =
            data['timelineShowAsDuration'] as bool? ?? false;
        _timelineEnabled = data['timelineEnabled'] as bool? ?? true;
      }

      if (mounted) setState(() {});

      // 4) Cover-Images asynchron nachladen – zuerst für sichtbare Timeline-Audios, dann Assets/Rest
      unawaited(_preloadAudioCoversSequential());
    } catch (_) {
      if (mounted) setState(() => _loadFailed = true);
    }
    if (mounted) {
      setState(() {
        _loading = false;
        _firstLoadDone = true;
      });
    }
  }

  Future<void> _preloadAudioCoversSequential() async {
    final coverSvc = AudioCoverService();

    // a) Zuerst Timeline-Audios
    final timelineAudios = _timeline
        .where((m) => m.type == AvatarMediaType.audio)
        .toList();
    await _fetchAndApplyCovers(coverSvc, timelineAudios);

    // b) Dann Asset-Audios
    final assetAudios = _assets
        .where((m) => m.type == AvatarMediaType.audio)
        .toList();
    await _fetchAndApplyCovers(coverSvc, assetAudios);

    // c) Schließlich restliche Audios
    final allAudio = _allMedia
        .where((m) => m.type == AvatarMediaType.audio)
        .toList();
    await _fetchAndApplyCovers(coverSvc, allAudio);
  }

  Future<void> _fetchAndApplyCovers(
    AudioCoverService coverSvc,
    List<AvatarMedia> medias,
  ) async {
    if (medias.isEmpty) return;
    // In Batches parallelisieren, um UI nicht zu blockieren
    const int batchSize = 6;
    for (int i = 0; i < medias.length; i += batchSize) {
      final batch = medias.sublist(i, (i + batchSize).clamp(0, medias.length));
      final futures = batch
          .where((m) => m.coverImages == null && m.url.isNotEmpty && _canUse(m))
          .map((m) async {
            try {
              return MapEntry(m.identity, await coverSvc.getCoverImages(m));
            } catch (_) {
              return MapEntry(m.identity, null);
            }
          })
          .toList();
      final results = await Future.wait(futures);
      if (!mounted) return;
      setState(() {
        final byId = {for (final e in results) e.key: e.value};
        for (final items in [_allMedia, _timeline, _assets]) {
          for (var k = 0; k < items.length; k++) {
            final media = items[k];
            final covers = byId[media.identity];
            if (covers != null && _canUse(media)) {
              items[k] = media.withCovers(covers);
            }
          }
        }
      });
    }
  }

  List<AvatarMedia> get _filtered {
    final list = _allMedia.where((m) {
      if (!_canUse(m)) return false;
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
      final ar = m.aspectRatio ?? 9 / 16;
      final isPortrait = ar < 1.0;
      return _portrait ? isPortrait : !isPortrait;
    }).toList();

    if (_searchTerm.isEmpty) return list;
    final term = _searchTerm.toLowerCase();
    return list.where((m) {
      final name = (m.originalFileName ?? m.url).toLowerCase();
      final tagsStr = (m.tags ?? []).map((t) => t.toLowerCase()).join(' ');
      return name.contains(term) || tagsStr.contains(term);
    }).toList();
  }

  Widget _gradientSpinner({double size = 40}) {
    return ShaderMask(
      shaderCallback: (bounds) => const LinearGradient(
        colors: [AppColors.magenta, AppColors.lightBlue],
      ).createShader(bounds),
      child: SizedBox(
        width: size,
        height: size,
        child: CircularProgressIndicator(
          strokeWidth: 4,
          valueColor: const AlwaysStoppedAnimation<Color>(Colors.white),
          backgroundColor: Colors.transparent,
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    final coverW = 100.0; // gleich wie in playlist_list_screen
    final coverH = 178.0; // gleich wie in playlist_list_screen

    if (!_firstLoadDone || _loadFailed) {
      return Scaffold(
        appBar: AppBar(
          title: Text(loc.t('playlist.timeline.title')),
          iconTheme: const IconThemeData(color: Colors.white),
        ),
        body: Center(
          child: _loadFailed
              ? IconButton(
                  tooltip: MaterialLocalizations.of(
                    context,
                  ).refreshIndicatorSemanticLabel,
                  icon: const Icon(Icons.refresh),
                  onPressed: _load,
                )
              : _gradientSpinner(size: 44),
        ),
      );
    }

    return Scaffold(
      appBar: AppBar(
        title: Text(loc.t('playlist.timeline.title')),
        iconTheme: const IconThemeData(color: Colors.white),
        actions: [
          IconButton(
            tooltip: loc.t(
              _showAssets
                  ? 'playlist.timeline.hideMedia'
                  : 'playlist.timeline.showMedia',
            ),
            onPressed: () => setState(() => _showAssets = !_showAssets),
            icon: _showAssets
                ? ShaderMask(
                    shaderCallback: (bounds) => const LinearGradient(
                      colors: [Color(0xFFE91E63), Color(0xFF64B5F6)],
                    ).createShader(bounds),
                    child: const Icon(Icons.layers, color: Colors.white),
                  )
                : const Icon(Icons.layers_outlined, color: Colors.grey),
          ),
          const SizedBox(width: 4),
        ],
        // Keine Bottom‑Tabs hier – Tabs kommen unter den Header
      ),
      body: Stack(
        children: [
          Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // Header: Cover + Name (einheitlich strukturiert)
              Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 16,
                  vertical: 12,
                ),
                child: Container(
                  constraints: const BoxConstraints(minHeight: 178),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      // Cover Image
                      SizedBox(
                        width: coverW,
                        height: coverH,
                        child: Container(
                          width: coverW,
                          height: coverH,
                          decoration: BoxDecoration(
                            color: Colors.grey.shade800,
                            borderRadius: BorderRadius.circular(8),
                          ),
                          clipBehavior: Clip.hardEdge,
                          child: PlaylistCoverImage(playlist: widget.playlist),
                        ),
                      ),
                      const SizedBox(width: 16),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            // Name (gleicher Stil wie playlist_list)
                            Text(
                              widget.playlist.name,
                              style: const TextStyle(
                                fontSize: 16,
                                fontWeight: FontWeight.w500,
                              ),
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                            ),
                            const SizedBox(height: 12),
                            // Abstand entfernt – CTA direkt unter Navi
                            Text(
                              '${_timeline.length} Medien in der Playlist',
                              style: const TextStyle(
                                color: Colors.white70,
                                fontSize: 12,
                              ),
                            ),
                            const SizedBox(height: 12),
                            // Loop/Ende ON/OFF Toggle
                            Container(
                              decoration: BoxDecoration(
                                color: Colors.white.withValues(alpha: 0.1),
                                borderRadius: BorderRadius.circular(4),
                              ),
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  // Loop/Ende Teil
                                  InkWell(
                                    onTap: () async {
                                      setState(
                                        () => _timelineLoop = !_timelineLoop,
                                      );
                                      await FirebaseFirestore.instance
                                          .collection('avatars')
                                          .doc(widget.playlist.avatarId)
                                          .collection('playlists')
                                          .doc(widget.playlist.id)
                                          .set({
                                            'timelineLoop': _timelineLoop,
                                          }, SetOptions(merge: true));
                                    },
                                    child: Container(
                                      padding: const EdgeInsets.symmetric(
                                        horizontal: 8,
                                        vertical: 4,
                                      ),
                                      decoration: BoxDecoration(
                                        gradient: _timelineLoop
                                            ? Theme.of(context)
                                                  .extension<AppGradients>()!
                                                  .magentaBlue
                                            : null,
                                        borderRadius: const BorderRadius.only(
                                          topLeft: Radius.circular(4),
                                          bottomLeft: Radius.circular(4),
                                        ),
                                      ),
                                      child: SizedBox(
                                        width: 30,
                                        child: Center(
                                          child: Text(
                                            _timelineLoop ? 'Loop' : 'Ende',
                                            style: const TextStyle(
                                              color: Colors.white,
                                              fontSize: 11,
                                              fontWeight: FontWeight.w500,
                                            ),
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),
                                  // Pipe
                                  Padding(
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 6,
                                    ),
                                    child: Text(
                                      '|',
                                      style: TextStyle(
                                        color: Colors.white.withValues(
                                          alpha: 0.5,
                                        ),
                                        fontSize: 11,
                                        fontWeight: FontWeight.w300,
                                      ),
                                    ),
                                  ),
                                  // ON/OFF Teil
                                  InkWell(
                                    onTap: () async {
                                      setState(
                                        () => _timelineEnabled =
                                            !_timelineEnabled,
                                      );
                                      await FirebaseFirestore.instance
                                          .collection('avatars')
                                          .doc(widget.playlist.avatarId)
                                          .collection('playlists')
                                          .doc(widget.playlist.id)
                                          .set({
                                            'timelineEnabled': _timelineEnabled,
                                          }, SetOptions(merge: true));
                                    },
                                    child: Container(
                                      padding: const EdgeInsets.symmetric(
                                        horizontal: 8,
                                        vertical: 4,
                                      ),
                                      decoration: BoxDecoration(
                                        gradient: _timelineEnabled
                                            ? Theme.of(context)
                                                  .extension<AppGradients>()!
                                                  .magentaBlue
                                            : null,
                                        borderRadius: const BorderRadius.only(
                                          topRight: Radius.circular(4),
                                          bottomRight: Radius.circular(4),
                                        ),
                                      ),
                                      child: SizedBox(
                                        width: 24,
                                        child: Center(
                                          child: Text(
                                            _timelineEnabled ? 'ON' : 'OFF',
                                            style: const TextStyle(
                                              color: Colors.white,
                                              fontSize: 11,
                                              fontWeight: FontWeight.w500,
                                            ),
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            const SizedBox(height: 8),
                            // Dauer/Position Toggle (klein, dezent)
                            Container(
                              decoration: BoxDecoration(
                                color: Colors.white.withValues(alpha: 0.08),
                                borderRadius: BorderRadius.circular(4),
                              ),
                              child: InkWell(
                                onTap: () async {
                                  setState(
                                    () => _timelineShowAsDuration =
                                        !_timelineShowAsDuration,
                                  );
                                  await FirebaseFirestore.instance
                                      .collection('avatars')
                                      .doc(widget.playlist.avatarId)
                                      .collection('playlists')
                                      .doc(widget.playlist.id)
                                      .set({
                                        'timelineShowAsDuration':
                                            _timelineShowAsDuration,
                                      }, SetOptions(merge: true));
                                },
                                child: Container(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 6,
                                    vertical: 3,
                                  ),
                                  child: Text(
                                    _timelineShowAsDuration
                                        ? 'Anzeige: Dauer'
                                        : 'Anzeige: Position',
                                    style: TextStyle(
                                      color: _timelineShowAsDuration
                                          ? AppColors.lightBlue
                                          : Colors.white.withValues(alpha: 0.6),
                                      fontSize: 9,
                                      fontWeight: FontWeight.w400,
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),

              // (entfernt) Galerie-Navi – gehört nur in den Assets-Screen

              // Neue Struktur: Tabs/Navi (oben), darunter CTA-Zeile mit Suche-Toggle
              // Navi oben (nur Tabs + Orientation) – direkt an das Cover anschließen
              if (_showAssets)
                LayoutBuilder(
                  builder: (context, cons) {
                    final bool roomy = cons.maxWidth >= (4 * 48 + 40 + 16);
                    final double tabW = roomy ? 48 : 36;
                    final double iconSize = roomy ? 18 : 16;
                    return Container(
                      color: const Color(0xFF1E1E1E),
                      height: 35,
                      padding: EdgeInsets.zero,
                      child: Row(
                        children: [
                          _tabBtn(
                            'images',
                            Icons.image_outlined,
                            tabW: tabW,
                            iconSize: iconSize,
                          ),
                          _tabBtn(
                            'videos',
                            Icons.videocam_outlined,
                            tabW: tabW,
                            iconSize: iconSize,
                          ),
                          _tabBtn(
                            'documents',
                            Icons.description_outlined,
                            tabW: tabW,
                            iconSize: iconSize,
                          ),
                          _tabBtn(
                            'audio',
                            Icons.audiotrack,
                            tabW: tabW,
                            iconSize: iconSize,
                          ),
                          const Spacer(),
                          const SizedBox(width: 12),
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
                                      shaderCallback: (b) =>
                                          const LinearGradient(
                                            colors: [
                                              AppColors.magenta,
                                              AppColors.lightBlue,
                                            ],
                                          ).createShader(b),
                                      child: Icon(
                                        Icons.stay_primary_portrait,
                                        size: iconSize,
                                        color: Colors.white,
                                      ),
                                    )
                                  : Icon(
                                      Icons.stay_primary_landscape,
                                      size: iconSize,
                                      color: Colors.white54,
                                    ),
                            ),
                        ],
                      ),
                    );
                  },
                ),

              // CTA-Zeile unter Navi: +Media links, Search-Toggle rechts
              if (_showAssets)
                Container(
                  height: 35,
                  color: Colors.grey.shade900,
                  padding: const EdgeInsets.only(left: 12, right: 0),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.center,
                    children: [
                      if (!_searchOpen)
                        Expanded(
                          child: Align(
                            alignment: Alignment.centerLeft,
                            child: _assets.isEmpty
                                ? FadeTransition(
                                    opacity: _pulse,
                                    child: InkWell(
                                      onTap: _openAssetsPicker,
                                      child: Row(
                                        mainAxisSize: MainAxisSize.min,
                                        children: [
                                          const Icon(
                                            Icons.add,
                                            color: Colors.white,
                                            size: 20,
                                          ),
                                          const SizedBox(width: 6),
                                          Text(
                                            loc.t('gallery.title'),
                                            style: TextStyle(
                                              color: Colors.white,
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                  )
                                : InkWell(
                                    onTap: _openAssetsPicker,
                                    child: Row(
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        const Icon(
                                          Icons.add,
                                          color: Colors.white,
                                          size: 22,
                                        ),
                                        const SizedBox(width: 8),
                                        Text(
                                          loc.t('gallery.title'),
                                          style: TextStyle(color: Colors.white),
                                        ),
                                      ],
                                    ),
                                  ),
                          ),
                        )
                      else
                        Expanded(
                          child: Align(
                            alignment: Alignment.centerLeft,
                            child: ConstrainedBox(
                              constraints: const BoxConstraints(maxWidth: 300),
                              child: Padding(
                                padding: const EdgeInsets.only(top: 5),
                                child: SizedBox(
                                  height: 32,
                                  child: TextField(
                                    controller: _assetsSearchCtl,
                                    onChanged: (v) => setState(
                                      () => _assetsSearchTerm = v.toLowerCase(),
                                    ),
                                    style: const TextStyle(
                                      fontSize: 12,
                                      color: Colors.white,
                                    ),
                                    cursorColor: Colors.white,
                                    decoration: InputDecoration(
                                      isDense: true,
                                      hintText: loc.t('gallery.searchMedia'),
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
                                        borderSide: BorderSide(
                                          color: Colors.white24,
                                        ),
                                      ),
                                      enabledBorder: OutlineInputBorder(
                                        borderSide: BorderSide(
                                          color: Colors.white24,
                                        ),
                                      ),
                                      focusedBorder: OutlineInputBorder(
                                        borderSide: BorderSide(
                                          color: Colors.white24,
                                        ),
                                      ),
                                      contentPadding: EdgeInsets.symmetric(
                                        horizontal: 8,
                                        vertical: 8,
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                      const SizedBox(width: 12),
                      // Lupe rechts: toggelt Suche, Hintergrund weiß, Icon GMBC bei aktiv
                      InkWell(
                        onTap: () => setState(() => _searchOpen = !_searchOpen),
                        borderRadius: BorderRadius.circular(6),
                        child: Container(
                          width: 48,
                          height: 35,
                          decoration: BoxDecoration(
                            color: _searchOpen ? Colors.white : Colors.white10,
                            borderRadius: BorderRadius.zero,
                          ),
                          child: Center(
                            child: _searchOpen
                                ? ShaderMask(
                                    shaderCallback: (b) => const LinearGradient(
                                      colors: [
                                        AppColors.magenta,
                                        AppColors.lightBlue,
                                      ],
                                    ).createShader(b),
                                    child: const Icon(
                                      Icons.search,
                                      color: Colors.white,
                                      size: 18,
                                    ),
                                  )
                                : const Icon(
                                    Icons.search,
                                    color: Colors.white70,
                                    size: 18,
                                  ),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),

              // Vertikaler Split: Oben Assets, unten Timeline, 100% Breite
              Expanded(
                child: Container(
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(12),
                    // keine Border unten um den Split-Container
                  ),
                  child: LayoutBuilder(
                    builder: (context, cons) {
                      final totalH = cons.maxHeight;
                      final double resizerH = _showAssets ? 12.0 : 0.0;
                      final double available = (totalH - resizerH).clamp(
                        0.0,
                        double.infinity,
                      );
                      double topH = _showAssets
                          ? (_verticalRatio * available).clamp(
                              120.0,
                              available - 120.0,
                            )
                          : 0.0;
                      final double bottomH = _showAssets
                          ? (available - topH)
                          : totalH;
                      return Column(
                        children: [
                          if (_showAssets)
                            SizedBox(height: topH, child: _buildAssetsPane())
                          else
                            const SizedBox.shrink(),
                          if (_showAssets)
                            _buildVerticalResizer(available, topH, resizerH),
                          SizedBox(
                            height: bottomH,
                            child: Column(
                              children: [
                                if (!_showAssets)
                                  Container(
                                    width: double.infinity,
                                    height: 35,
                                    color: Colors.grey.shade900,
                                    padding: const EdgeInsets.only(
                                      left: 12,
                                      right: 12,
                                    ),
                                    child: Row(
                                      children: [
                                        Text(
                                          loc.t('playlist.timeline.title'),
                                          style: TextStyle(
                                            color: Colors.white,
                                            fontSize: 14,
                                            fontWeight: FontWeight.w600,
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                Expanded(child: _buildTimelinePane()),
                              ],
                            ),
                          ),
                        ],
                      );
                    },
                  ),
                ),
              ),
              // Entfernt: Fußzeile mit "Speichern"-Button – Speichern jetzt oben rechts in der AppBar
            ],
          ),
          if (_loading && _firstLoadDone)
            Positioned.fill(
              child: Container(
                color: Colors.black.withValues(alpha: 0.5),
                child: Center(child: _gradientSpinner(size: 44)),
              ),
            ),
        ],
      ),
    );
  }

  // ignore: unused_element
  Widget _buildMediaGrid() {
    final items = _filtered;
    if (items.isEmpty) {
      return Center(
        child: Text(
          context.watch<LocalizationService>().t(
            'campaignAdmin.files.noSuggestions',
          ),
          style: TextStyle(color: Colors.white60),
        ),
      );
    }
    return LayoutBuilder(
      builder: (context, cons) {
        const double targetTileW = 240.0; // Zielbreite
        int cols = (cons.maxWidth / targetTileW).floor();
        if (cols < 2) cols = 2; // Mindestens 2 pro Reihe
        return GridView.builder(
          gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
            crossAxisCount: cols,
            mainAxisSpacing: 16,
            crossAxisSpacing: 16,
            childAspectRatio:
                1, // neutral → Media zeigt eigenes Verhältnis (Portrait/Landscape)
          ),
          itemCount: items.length,
          itemBuilder: (context, i) {
            final m = items[i];
            return LongPressDraggable<AvatarMedia>(
              data: m,
              feedback: Material(
                color: Colors.transparent,
                child: SizedBox(width: 100, child: _buildThumb(m)),
              ),
              child: _buildThumbCard(m),
            );
          },
        );
      },
    );
  }

  Widget _buildThumbCard(AvatarMedia m) {
    return Container(
      decoration: BoxDecoration(
        color: Colors.black.withValues(alpha: 0.15),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: Colors.white24),
      ),
      clipBehavior: Clip.hardEdge,
      child: _buildThumb(m),
    );
  }

  Widget _buildThumb(AvatarMedia m, {double? size}) {
    final ar = m.aspectRatio ?? (9 / 16);
    Widget content;
    if (m.type == AvatarMediaType.image) {
      content = Image.network(m.url, fit: BoxFit.cover);
    } else if (m.type == AvatarMediaType.video) {
      if ((m.thumbUrl ?? '').isNotEmpty) {
        content = Image.network(
          m.thumbUrl!,
          fit: BoxFit.cover,
          errorBuilder: (context, error, stackTrace) =>
              const Center(child: Icon(Icons.videocam, color: Colors.white70)),
        );
      } else {
        content = const Center(
          child: Icon(Icons.videocam, color: Colors.white70),
        );
      }
    } else if (m.type == AvatarMediaType.document) {
      if ((m.thumbUrl ?? '').isNotEmpty) {
        content = Image.network(
          m.thumbUrl!,
          fit: BoxFit.cover,
          errorBuilder: (context, error, stackTrace) => const Center(
            child: Icon(Icons.description, color: Colors.white70),
          ),
        );
      } else {
        content = Container(
          color: const Color(0xFF101010),
          child: const Center(
            child: Icon(Icons.description, color: Colors.white70, size: 28),
          ),
        );
      }
    } else {
      // Audio: erstes CoverImage zeigen, sonst Default-Icon/Info
      final firstCover = (m.coverImages != null && m.coverImages!.isNotEmpty)
          ? m.coverImages!.first
          : null;
      if (firstCover != null) {
        // Nutze Thumb wenn vorhanden, sonst Full-Image
        final imgUrl = (firstCover.thumbUrl.isNotEmpty)
            ? firstCover.thumbUrl
            : firstCover.url;
        final coverAR = firstCover.aspectRatio;
        final coverWidget = Image.network(
          imgUrl,
          fit: BoxFit.cover,
          errorBuilder: (context, error, stackTrace) => const Center(
            child: Icon(Icons.audiotrack, color: Colors.white70),
          ),
        );
        // Überschreibe AR für Darstellung, falls vorhanden
        final aspectWrapped = AspectRatio(
          aspectRatio: coverAR,
          child: coverWidget,
        );
        if (size != null) return SizedBox(width: size, child: aspectWrapped);
        return aspectWrapped;
      }
      // Fallback: Default Audio Darstellung
      if (size != null) {
        content = const Center(
          child: Icon(Icons.audiotrack, color: Colors.white70),
        );
      } else {
        String fmt() {
          final ms = m.durationMs ?? 0;
          final s = (ms ~/ 1000) % 60;
          final min = (ms ~/ 1000) ~/ 60;
          String two(int n) => n.toString().padLeft(2, '0');
          return '${two(min)}:${two(s)}';
        }

        final fileName = _displayName(m);
        content = Container(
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
              Text(
                fmt(),
                textAlign: TextAlign.center,
                style: const TextStyle(color: Colors.white60, fontSize: 12),
              ),
            ],
          ),
        );
      }
    }
    // Zeige Medien im eigenen Seitenverhältnis (Portrait/Landscape korrekt),
    // ohne starre Kachelgröße – passt sich der verfügbaren Breite an
    final aspect = AspectRatio(aspectRatio: ar, child: content);
    if (size != null) return SizedBox(width: size, child: aspect);
    return aspect;
  }

  Future<void> _pendingTimelineWrite = Future<void>.value();

  Future<void> _persistTimelineItems() async {
    var startSec = 0;
    final rows = <Map<String, dynamic>>[];
    final sources = <String, AvatarMedia>{};
    for (var i = 0; i < _timeline.length; i++) {
      final media = _timeline[i];
      final id = _getTimelineEntryId(i);
      sources[id] = media;
      final delay = _itemDelaySec[id] ?? 60;
      rows.add({
        'id': id,
        'assetId': _links.keyFor(media),
        'delaySec': delay,
        'minutes': (delay / 60).round(),
        'minDropdown': (delay / 60).round(),
        'startSec': startSec,
        'activity': _itemEnabled[id] ?? true,
        'nameSnapshot': _displayName(media),
        'type': media.type.name,
        'thumbUrl': media.thumbUrl ?? media.url,
      });
      startSec += delay;
    }
    final playlist = widget.playlist;
    return _queueTimelineWrite(() async {
      if (_access?.current != true) return;
      // Retain existing references. Never publish a new occurrence that
      // became unavailable while another timeline write was pending.
      final rejected = sources.keys
          .where(
            (id) => !_loadedEntryIds.contains(id) && !_canUse(sources[id]!),
          )
          .toSet();
      if (rejected.isNotEmpty) {
        rows.removeWhere((row) => rejected.contains(row['id']));
        var start = 0;
        for (final row in rows) {
          row['startSec'] = start;
          start += row['delaySec'] as int;
        }
        if (mounted) {
          setState(() {
            for (final id in rejected) {
              final index = _timelineEntryIds.indexOf(id);
              if (index < 0) continue;
              _timelineEntryIds.removeAt(index);
              _timeline.removeAt(index);
              _timelineKeys.removeAt(index);
            }
          });
        }
      }
      await _playlistSvc.writeTimelineItems(
        playlist.avatarId,
        playlist.id,
        rows,
        previousIds: _loadedEntryIds,
      );
      _loadedEntryIds = {for (final row in rows) row['id'] as String};
    });
  }

  Future<void> _queueTimelineWrite(Future<void> Function() action) {
    final access = _access;
    _pendingTimelineWrite = _pendingTimelineWrite
        .then((_) async {
          if (access != null && access.current && identical(access, _access)) {
            await action();
          }
        })
        .catchError((Object error) {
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
        });
    return _pendingTimelineWrite;
  }

  Future<void> _removeAsset(AvatarMedia media) async {
    final access = _access;
    if (access == null || !access.current || !_removing.add(media.identity)) {
      return;
    }
    try {
      if (!await confirmPlaylistAssetRemoval(context, media)) return;
      final keys = _links.keysFor(media).toList();
      for (final key in keys) {
        if (!mounted || !access.current || !identical(access, _access)) return;
        await _playlistSvc.changeAsset(
          widget.playlist.avatarId,
          widget.playlist.id,
          _links.rows[key]!,
          remove: true,
        );
        _links.rows.remove(key);
      }
      if (!mounted) return;
      setState(() {
        _assets.removeWhere(media.isSameItem);
        for (var i = _timeline.length - 1; i >= 0; i--) {
          if (!media.isSameItem(_timeline[i])) continue;
          _timeline.removeAt(i);
          _timelineKeys.removeAt(i);
          _loadedEntryIds.remove(_timelineEntryIds.removeAt(i));
        }
      });
      _audio.recheckAccess();
    } catch (error) {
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
      _removing.remove(media.identity);
    }
  }

  Widget _buildAssetsGrid() {
    if (_assets.isEmpty) {
      // Im leeren Zustand unten im Assets-Bereich: GMBC-Text als Hinweis
      return Center(
        child: ShaderMask(
          shaderCallback: (bounds) => const LinearGradient(
            colors: [AppColors.magenta, AppColors.lightBlue],
          ).createShader(bounds),
          child: Text(
            context.watch<LocalizationService>().t('playlist.timeline.add'),
            textAlign: TextAlign.center,
            style: TextStyle(
              color: Colors.white,
              fontSize: 16,
              fontWeight: FontWeight.w600,
            ),
          ),
        ),
      );
    }
    // sortierte Sicht
    List<AvatarMedia> view = List.of(_assets);
    // Filter nach Tab/Portrait
    view = view.where((m) {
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
          // Bei Audio KEINEN Orientation-Filter anwenden!
          return true;
      }
      final ar = m.aspectRatio ?? 9 / 16;
      final isPortrait = ar < 1.0;
      return _portrait ? isPortrait : !isPortrait;
    }).toList();
    if (_assetsSearchTerm.isNotEmpty) {
      final t = _assetsSearchTerm.toLowerCase();
      view = view.where((m) {
        final name = (m.originalFileName ?? m.url).toLowerCase();
        final tagsStr = (m.tags ?? []).map((x) => x.toLowerCase()).join(' ');
        return name.contains(t) || tagsStr.contains(t);
      }).toList();
    }
    if (_assetSort == 'type') {
      view.sort((a, b) => a.type.name.compareTo(b.type.name));
    } else {
      view.sort(
        (a, b) => (a.originalFileName ?? a.url).toLowerCase().compareTo(
          (b.originalFileName ?? b.url).toLowerCase(),
        ),
      );
    }
    return LayoutBuilder(
      builder: (context, cons) {
        // Audio: fixe Breite 328px, sonst dynamisch basierend auf Portrait/Landscape
        final crossAxis = _tab == 'audio'
            ? (cons.maxWidth / 328).floor().clamp(1, 6)
            : (_portrait
                  ? (cons.maxWidth / 100).floor().clamp(
                      2,
                      10,
                    ) // Portrait schmaler
                  : (cons.maxWidth / 180).floor().clamp(
                      2,
                      10,
                    )); // Landscape breiter
        final grid = SliverGrid.builder(
          gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
            crossAxisCount: crossAxis,
            mainAxisSpacing: 12,
            crossAxisSpacing: 12,
            // Für Audio fixe Höhe statt AspectRatio
            mainAxisExtent: _tab == 'audio' ? 148 : null,
            // Für Nicht-Audio: ca. 30% kleinere Höhe
            childAspectRatio: _tab == 'audio' ? 1.0 : (_portrait ? 0.8 : 2.3),
          ),
          itemCount: view.length,
          itemBuilder: (context, i) {
            final m = view[i];
            if (!_canUse(m)) {
              return LockedPlaylistFile(
                media: m,
                onRemove: () => _removeAsset(m),
              );
            }
            final usage = _timeline.where(m.isSameItem).length;

            // Für Audio: Column mit Kachel oben + Buttons unten
            if (_tab == 'audio') {
              final fileName = _displayName(m);
              return Column(
                children: [
                  // Kachel oben: nur Name + Zeit (wie in media_assets)
                  Expanded(
                    child: LongPressDraggable<AvatarMedia>(
                      data: m,
                      feedback: Material(
                        color: Colors.transparent,
                        child: SizedBox(
                          width: 100,
                          child: Container(
                            color: const Color(0xFF101010),
                            alignment: Alignment.center,
                            child: const Icon(
                              Icons.audiotrack,
                              color: Colors.white70,
                            ),
                          ),
                        ),
                      ),
                      child: GestureDetector(
                        onTap: () async {
                          if (!_canUse(m)) return;
                          setState(() {
                            _timeline.add(m);
                            _timelineKeys.add(UniqueKey());
                            _timelineEntryIds.add(
                              '',
                            ); // wird beim Persistieren gesetzt
                            _syncKeysLength();
                            // NICHT _isDirty setzen, da bereits persistiert
                          });
                          await _persistTimelineItems();
                        },
                        child: Stack(
                          children: [
                            // Audio-Kachel: 1:1 wie in media_assets
                            Tooltip(
                              message: fileName,
                              child: Container(
                                decoration: BoxDecoration(
                                  color: Colors.black.withValues(alpha: 0.15),
                                  borderRadius: BorderRadius.circular(8),
                                  border: Border.all(color: Colors.white24),
                                ),
                                clipBehavior: Clip.hardEdge,
                                child: Container(
                                  color: const Color(0xFF101010),
                                  alignment: Alignment.center,
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 12,
                                    vertical: 8,
                                  ),
                                  child: Column(
                                    mainAxisSize: MainAxisSize.min,
                                    mainAxisAlignment: MainAxisAlignment.center,
                                    children: [
                                      Text(
                                        fileName,
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        textAlign: TextAlign.center,
                                        style: const TextStyle(
                                          color: Colors.white70,
                                          fontSize: 12,
                                        ),
                                      ),
                                      const SizedBox(height: 4),
                                      PlaylistAudioTime(_audio, m.url),
                                    ],
                                  ),
                                ),
                              ),
                            ),
                            if (usage > 1)
                              Positioned(
                                right: 42,
                                top: 6,
                                child: Container(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 6,
                                    vertical: 2,
                                  ),
                                  decoration: BoxDecoration(
                                    color: Colors.black.withValues(alpha: 0.6),
                                    borderRadius: BorderRadius.circular(10),
                                    border: Border.all(color: Colors.white30),
                                  ),
                                  child: Text(
                                    'x$usage',
                                    style: const TextStyle(
                                      color: Colors.white,
                                      fontSize: 11,
                                    ),
                                  ),
                                ),
                              ),
                            Positioned(
                              right: 6,
                              top: 6,
                              child: InkWell(
                                onTap: () => _removeAsset(m),
                                child: Container(
                                  width: 30,
                                  height: 30,
                                  decoration: BoxDecoration(
                                    color: Colors.black.withValues(alpha: 0.7),
                                    borderRadius: BorderRadius.circular(15),
                                    border: Border.all(
                                      color: Colors.white54,
                                      width: 1.5,
                                    ),
                                  ),
                                  child: const Icon(
                                    Icons.close,
                                    color: Colors.white,
                                    size: 18,
                                  ),
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                  // Buttons UNTER der Kachel
                  Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: PlaylistAudioControls(_audio, m.url),
                  ),
                ],
              );
            }

            // Für Nicht-Audio: wie bisher
            return LongPressDraggable<AvatarMedia>(
              data: m,
              feedback: Material(
                color: Colors.transparent,
                child: SizedBox(width: 100, child: _buildThumb(m)),
              ),
              child: GestureDetector(
                onTap: () async {
                  if (!_canUse(m)) return;
                  setState(() {
                    _timeline.add(m);
                    _timelineKeys.add(UniqueKey());
                    _timelineEntryIds.add('');
                    _syncKeysLength();
                    // NICHT _isDirty setzen, da bereits persistiert
                  });
                  await _persistTimelineItems();
                },
                child: Stack(
                  children: [
                    Tooltip(
                      message:
                          '${_displayName(m)}\n${m.type.name}  AR:${(m.aspectRatio ?? 0).toStringAsFixed(2)}',
                      child: _buildThumbCard(m),
                    ),
                    if (usage > 1)
                      Positioned(
                        right: 42,
                        top: 6,
                        child: Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 6,
                            vertical: 2,
                          ),
                          decoration: BoxDecoration(
                            color: Colors.black.withValues(alpha: 0.6),
                            borderRadius: BorderRadius.circular(10),
                            border: Border.all(color: Colors.white30),
                          ),
                          child: Text(
                            'x$usage',
                            style: const TextStyle(
                              color: Colors.white,
                              fontSize: 11,
                            ),
                          ),
                        ),
                      ),
                    Positioned(
                      right: 6,
                      top: 6,
                      child: InkWell(
                        onTap: () => _removeAsset(m),
                        child: Container(
                          width: 30,
                          height: 30,
                          decoration: BoxDecoration(
                            color: Colors.black.withValues(alpha: 0.7),
                            borderRadius: BorderRadius.circular(15),
                            border: Border.all(
                              color: Colors.white54,
                              width: 1.5,
                            ),
                          ),
                          child: const Icon(
                            Icons.close,
                            size: 18,
                            color: Colors.white,
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            );
          },
        );
        return CustomScrollView(
          slivers: [
            if (_showDragHint && view.isNotEmpty)
              SliverToBoxAdapter(child: _buildDragHint(context)),
            grid,
          ],
        );
      },
    );
  }

  Future<void> _openAssetsPicker() async {
    // Thumbnails are recovered lazily for the items shown by the picker.
    final access = _access;
    if (!mounted || access == null || !access.current) return;
    _audio.pause();
    final result = await Navigator.push<List<AvatarMedia>>(
      context,
      MaterialPageRoute(
        builder: (_) => PlaylistMediaAssetsScreen(
          access: access,
          avatarId: widget.playlist.avatarId,
          playlistId: widget.playlist.id,
          preselected: _assets,
        ),
      ),
    );
    if (result != null && mounted && access.current) {
      final before = _assets.map((m) => m.identity).toSet();
      final after = result.map((m) => m.identity).toSet();
      if (before.length != after.length || !before.containsAll(after)) {
        await _load(assetsChanged: true);
      }
    }
  }

  Future<void> _removeLockedEntry(String id) async {
    final loc = context.read<LocalizationService>();
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(loc.t('profile.remove')),
        content: Text(loc.t('playlists.removeTimeline')),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(loc.t('buttons.cancel')),
          ),
          TextButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(loc.t('profile.remove')),
          ),
        ],
      ),
    );
    if (!mounted || confirmed != true || _access?.current != true) return;
    final index = _timelineEntryIds.indexOf(id);
    if (index < 0) return;
    setState(() {
      _timeline.removeAt(index);
      _timelineKeys.removeAt(index);
      _timelineEntryIds.removeAt(index);
    });
    await _persistTimelineItems();
  }

  Widget _buildTimelinePane() {
    return Container(
      decoration: const BoxDecoration(
        borderRadius: BorderRadius.only(bottomLeft: Radius.circular(12)),
      ),
      child: DragTarget<AvatarMedia>(
        builder: (context, cand, rej) {
          return AnimatedContainer(
            duration: const Duration(milliseconds: 120),
            width: double.infinity,
            decoration: BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
                colors: [
                  const Color(0xFFE91E63).withValues(
                    alpha: (_timelineHover || cand.isNotEmpty) ? 0.55 : 0.3,
                  ),
                  AppColors.lightBlue.withValues(
                    alpha: (_timelineHover || cand.isNotEmpty) ? 0.55 : 0.3,
                  ),
                ],
              ),
              borderRadius: const BorderRadius.only(
                bottomLeft: Radius.circular(12),
              ),
              boxShadow: (_timelineHover || cand.isNotEmpty)
                  ? [
                      BoxShadow(
                        color: Colors.black.withValues(alpha: 0.35),
                        blurRadius: 12,
                        spreadRadius: 1,
                        offset: const Offset(0, 2),
                      ),
                    ]
                  : null,
            ),
            child: _timeline.isEmpty
                ? Center(
                    child: Text(
                      context.watch<LocalizationService>().t(
                        'playlist.timeline.dragHint',
                      ),
                      textAlign: TextAlign.center,
                      style: TextStyle(color: Colors.white70, fontSize: 14),
                    ),
                  )
                : ReorderableListView(
                    buildDefaultDragHandles: false,
                    proxyDecorator: (child, index, animation) => child,
                    onReorder: (oldIndex, newIndex) async {
                      // Defensive checks
                      if (oldIndex < 0 || oldIndex >= _timeline.length) return;
                      if (!_canUse(_timeline[oldIndex])) return;
                      if (oldIndex >= _timelineKeys.length) return;
                      if (newIndex > _timeline.length) {
                        newIndex = _timeline.length;
                      }
                      if (newIndex > oldIndex) newIndex -= 1;

                      // setState SOFORT aufrufen, BEVOR wir auf Listen zugreifen
                      setState(() {
                        // Sync vor dem Verschieben
                        _syncKeysLength();

                        // Nochmal prüfen nach Sync
                        if (oldIndex >= _timeline.length ||
                            oldIndex >= _timelineKeys.length) {
                          return;
                        }

                        final it = _timeline.removeAt(oldIndex);
                        final k = _timelineKeys.removeAt(oldIndex);
                        final id = (oldIndex < _timelineEntryIds.length)
                            ? _timelineEntryIds.removeAt(oldIndex)
                            : '';
                        _timeline.insert(newIndex, it);
                        _timelineKeys.insert(newIndex, k);
                        if (id.isNotEmpty) {
                          if (newIndex > _timelineEntryIds.length) {
                            _timelineEntryIds.add(id);
                          } else {
                            _timelineEntryIds.insert(newIndex, id);
                          }
                        }

                        // Final Sync
                        _syncKeysLength();
                        // NICHT _isDirty setzen, da bereits persistiert
                      });

                      await _persistTimelineItems();
                    },
                    children: [
                      // Hard-Sync vor dem Rendern – vermeidet Null/Index-Probleme bei schnellem D&D
                      // (Spread entfernt, um Parser-Fehler zu vermeiden)
                      // _syncKeysLength();
                      for (
                        int i = 0;
                        i <
                            (_timeline.length <= _timelineKeys.length
                                ? _timeline.length
                                : _timelineKeys.length);
                        i++
                      )
                        if (!_canUse(_timeline[i]))
                          SizedBox(
                            key: _timelineKeys[i],
                            height: 64,
                            child: LockedPlaylistFile(
                              media: _timeline[i],
                              onRemove: () =>
                                  _removeLockedEntry(_getTimelineEntryId(i)),
                            ),
                          )
                        else if (i < _timeline.length &&
                            i < _timelineKeys.length)
                          Material(
                            key: _timelineKeys[i],
                            color: Colors.transparent,
                            child: Tooltip(
                              message:
                                  '${_timeline[i].originalFileName ?? _timeline[i].url.split('/').last}\n${_timeline[i].type.name}  AR:${(_timeline[i].aspectRatio ?? 0).toStringAsFixed(2)}',
                              child: ReorderableDragStartListener(
                                index: i,
                                child: Container(
                                  margin: const EdgeInsets.only(
                                    top: 12,
                                    left: 16,
                                    right: 16,
                                  ),
                                  height: 72,
                                  decoration: BoxDecoration(
                                    borderRadius: BorderRadius.circular(12),
                                    color:
                                        (_itemEnabled[_getTimelineEntryId(i)] ??
                                            true)
                                        ? const Color(
                                            0xFF00C853,
                                          ).withValues(alpha: 0.10)
                                        : Colors.white.withValues(alpha: 0.06),
                                  ),
                                  child: ClipRRect(
                                    borderRadius: BorderRadius.circular(12),
                                    child: Row(
                                      children: [
                                        // Image links - volle Höhe, kein Abstand
                                        SizedBox(
                                          width: 50,
                                          height: 72,
                                          child: Stack(
                                            children: [
                                              ClipRRect(
                                                borderRadius:
                                                    const BorderRadius.only(
                                                      topLeft: Radius.circular(
                                                        8,
                                                      ),
                                                      bottomLeft:
                                                          Radius.circular(8),
                                                    ),
                                                child: Builder(
                                                  builder: (_) {
                                                    final entryId =
                                                        _getTimelineEntryId(i);
                                                    final active =
                                                        _itemEnabled[entryId] ??
                                                        true;
                                                    final Widget img =
                                                        (_timeline[i].type ==
                                                            AvatarMediaType
                                                                .image)
                                                        ? Image.network(
                                                            _timeline[i].url,
                                                            width: 50,
                                                            height: 72,
                                                            fit: BoxFit.cover,
                                                          )
                                                        : _buildThumb(
                                                            _timeline[i],
                                                            size: 65,
                                                          );
                                                    if (active) return img;
                                                    return ColorFiltered(
                                                      colorFilter:
                                                          const ColorFilter.matrix(
                                                            [
                                                              0.2126,
                                                              0.7152,
                                                              0.0722,
                                                              0,
                                                              0,
                                                              0.2126,
                                                              0.7152,
                                                              0.0722,
                                                              0,
                                                              0,
                                                              0.2126,
                                                              0.7152,
                                                              0.0722,
                                                              0,
                                                              0,
                                                              0,
                                                              0,
                                                              0,
                                                              1,
                                                              0,
                                                            ],
                                                          ),
                                                      child: img,
                                                    );
                                                  },
                                                ),
                                              ),
                                              // Auge nicht mehr im Bild – wird rechts außen gerendert
                                            ],
                                          ),
                                        ),
                                        // Content Mitte mit 16px padding links
                                        Expanded(
                                          child: Padding(
                                            padding: const EdgeInsets.only(
                                              left: 16,
                                            ),
                                            child: Column(
                                              crossAxisAlignment:
                                                  CrossAxisAlignment.start,
                                              children: [
                                                // Nur Startzeit anzeigen
                                                Padding(
                                                  padding:
                                                      const EdgeInsets.only(
                                                        top: 4,
                                                      ),
                                                  child: Builder(
                                                    builder: (_) {
                                                      final end =
                                                          _timelineShowAsDuration
                                                          ? i
                                                          : i + 1;
                                                      return Text(
                                                        _formatMmSs(
                                                          _elapsedTimelineSeconds(
                                                            end,
                                                          ),
                                                        ),
                                                        style: const TextStyle(
                                                          fontSize: 11,
                                                          color: Colors.white70,
                                                        ),
                                                      );
                                                    },
                                                  ),
                                                ),
                                                const SizedBox(height: 4),
                                                // Dropdown - exakt wie details_screen
                                                Container(
                                                  height: 24,
                                                  padding:
                                                      const EdgeInsets.symmetric(
                                                        horizontal: 8,
                                                        vertical: 2,
                                                      ),
                                                  decoration: BoxDecoration(
                                                    color: Colors.black
                                                        .withValues(alpha: 0.3),
                                                    borderRadius:
                                                        BorderRadius.circular(
                                                          4,
                                                        ),
                                                  ),
                                                  child: DropdownButtonHideUnderline(
                                                    child: DropdownButton<int>(
                                                      value:
                                                          _getTimelineItemMinutes(
                                                            i,
                                                          ),
                                                      isExpanded: false,
                                                      dropdownColor:
                                                          Colors.black87,
                                                      style: const TextStyle(
                                                        color: Colors.white,
                                                        fontSize: 11,
                                                        fontWeight:
                                                            FontWeight.w500,
                                                      ),
                                                      icon: const Icon(
                                                        Icons.arrow_drop_down,
                                                        size: 14,
                                                        color: Colors.white70,
                                                      ),
                                                      items: List.generate(
                                                        30,
                                                        (
                                                          index,
                                                        ) => DropdownMenuItem<int>(
                                                          value: index + 1,
                                                          child: Text(
                                                            '${index + 1} Min.',
                                                            style:
                                                                const TextStyle(
                                                                  color: Colors
                                                                      .white,
                                                                ),
                                                          ),
                                                        ),
                                                      ),
                                                      onChanged: (value) {
                                                        if (value != null) {
                                                          _setTimelineItemMinutes(
                                                            i,
                                                            value,
                                                          );
                                                        }
                                                      },
                                                    ),
                                                  ),
                                                ),
                                                const SizedBox(height: 4),
                                                // Name mit Ellipsis
                                                Text(
                                                  _displayName(_timeline[i]),
                                                  overflow:
                                                      TextOverflow.ellipsis,
                                                  maxLines: 1,
                                                  style: const TextStyle(
                                                    fontSize: 12,
                                                  ),
                                                ),
                                              ],
                                            ),
                                          ),
                                        ),
                                        // Rechte Navi Column am oberen Rand mit 16px rechts padding
                                        Padding(
                                          padding: const EdgeInsets.only(
                                            right: 16,
                                          ),
                                          child: Column(
                                            mainAxisAlignment:
                                                MainAxisAlignment.start,
                                            crossAxisAlignment:
                                                CrossAxisAlignment.end,
                                            children: [
                                              Padding(
                                                padding: const EdgeInsets.only(
                                                  top: 4,
                                                ),
                                                child: Row(
                                                  mainAxisSize:
                                                      MainAxisSize.min,
                                                  children: [
                                                    // Auge
                                                    MouseRegion(
                                                      cursor: SystemMouseCursors
                                                          .click,
                                                      child: GestureDetector(
                                                        onTap: () =>
                                                            _toggleEntryActivity(
                                                              i,
                                                            ),
                                                        child: Container(
                                                          width: 24,
                                                          height: 24,
                                                          decoration: BoxDecoration(
                                                            shape:
                                                                BoxShape.circle,
                                                            gradient:
                                                                (_itemEnabled[_getTimelineEntryId(
                                                                      i,
                                                                    )] ??
                                                                    true)
                                                                ? const LinearGradient(
                                                                    colors: [
                                                                      AppColors
                                                                          .magenta,
                                                                      AppColors
                                                                          .lightBlue,
                                                                    ],
                                                                  )
                                                                : null,
                                                            color:
                                                                (_itemEnabled[_getTimelineEntryId(
                                                                      i,
                                                                    )] ??
                                                                    true)
                                                                ? null
                                                                : Colors
                                                                      .white24,
                                                          ),
                                                          child: Icon(
                                                            (_itemEnabled[_getTimelineEntryId(
                                                                      i,
                                                                    )] ??
                                                                    true)
                                                                ? Icons
                                                                      .visibility
                                                                : Icons
                                                                      .visibility_off,
                                                            size: 16,
                                                            color: Colors.white,
                                                          ),
                                                        ),
                                                      ),
                                                    ),
                                                    const SizedBox(width: 8),
                                                    // 6-Punkte Drag Icon
                                                    MouseRegion(
                                                      cursor: SystemMouseCursors
                                                          .click,
                                                      child: Icon(
                                                        Icons.drag_indicator,
                                                        color: Colors.white70,
                                                        size: 20,
                                                      ),
                                                    ),
                                                    const SizedBox(width: 8),
                                                    // Delete Button
                                                    GestureDetector(
                                                      onTap: () async {
                                                        final strings = context
                                                            .read<
                                                              LocalizationService
                                                            >();
                                                        final confirm = await showDialog<bool>(
                                                          context: context,
                                                          builder: (ctx) => AlertDialog(
                                                            title: Text(
                                                              strings.t(
                                                                'profile.remove',
                                                              ),
                                                            ),
                                                            content: Text(
                                                              strings.t(
                                                                'playlists.removeTimeline',
                                                              ),
                                                            ),
                                                            actions: [
                                                              TextButton(
                                                                onPressed: () =>
                                                                    Navigator.pop(
                                                                      ctx,
                                                                      false,
                                                                    ),
                                                                child: Text(
                                                                  strings.t(
                                                                    'buttons.cancel',
                                                                  ),
                                                                ),
                                                              ),
                                                              TextButton(
                                                                onPressed: () =>
                                                                    Navigator.pop(
                                                                      ctx,
                                                                      true,
                                                                    ),
                                                                child: Text(
                                                                  strings.t(
                                                                    'profile.remove',
                                                                  ),
                                                                ),
                                                              ),
                                                            ],
                                                          ),
                                                        );
                                                        if (confirm != true) {
                                                          return;
                                                        }
                                                        setState(() {
                                                          if (i <
                                                                  _timeline
                                                                      .length &&
                                                              i <
                                                                  _timelineKeys
                                                                      .length) {
                                                            _timeline.removeAt(
                                                              i,
                                                            );
                                                            _timelineKeys
                                                                .removeAt(i);
                                                            if (i <
                                                                _timelineEntryIds
                                                                    .length) {
                                                              _timelineEntryIds
                                                                  .removeAt(i);
                                                            }
                                                            _syncKeysLength();
                                                            // NICHT _isDirty setzen, da bereits persistiert
                                                          }
                                                        });
                                                        await _persistTimelineItems();
                                                      },
                                                      child: Icon(
                                                        Icons.close,
                                                        size: 20,
                                                        color: Colors.white70,
                                                      ),
                                                    ),
                                                  ],
                                                ),
                                              ),
                                            ],
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                    ],
                  ),
          );
        },
        onWillAcceptWithDetails: (m) {
          if (!_canUse(m.data)) return false;
          setState(() => _timelineHover = true);
          return true;
        },
        onLeave: (m) => setState(() => _timelineHover = false),
        onAcceptWithDetails: (m) {
          if (!_canUse(m.data)) {
            setState(() => _timelineHover = false);
            return;
          }
          setState(() {
            _timeline.add(m.data);
            _timelineKeys.add(UniqueKey());
            _syncKeysLength();
            // NICHT _isDirty setzen, da bereits persistiert
          });
          // Persist nach dem Hinzufügen
          _persistTimelineItems();
        },
      ),
    );
  }

  Widget _buildAssetsPane() {
    return Container(
      decoration: const BoxDecoration(
        borderRadius: BorderRadius.only(bottomRight: Radius.circular(12)),
      ),
      padding: const EdgeInsets.all(16),
      child: _buildAssetsGrid(),
    );
  }

  Widget _buildDragHint(BuildContext context) {
    final strings = context.watch<LocalizationService>();
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            strings.t('playlist.timeline.dragHint'),
            style: const TextStyle(color: Colors.white70, fontSize: 13),
          ),
          ActionChip(
            label: Text(strings.t('playlist.timeline.gotIt')),
            onPressed: _dismissDragHint,
            visualDensity: VisualDensity.compact,
          ),
        ],
      ),
    );
  }

  Widget _tabBtn(
    String t,
    IconData icon, {
    double tabW = 36,
    double iconSize = 16,
  }) {
    final sel = _tab == t;
    final grad = Theme.of(context).extension<AppGradients>()?.magentaBlue;
    return SizedBox(
      height: 35,
      child: TextButton(
        onPressed: () => setState(() {
          _tab = t;
          if (t == 'documents' || t == 'audio') _portrait = true;
        }),
        style: ButtonStyle(
          padding: const WidgetStatePropertyAll(EdgeInsets.zero),
          minimumSize: WidgetStatePropertyAll(Size(tabW, 35)),
        ),
        child: Container(
          width: tabW,
          height: 35,
          decoration: sel && grad != null
              ? BoxDecoration(gradient: grad, borderRadius: BorderRadius.zero)
              : null,
          child: Icon(
            icon,
            size: iconSize,
            color: sel ? Colors.white : Colors.white54,
          ),
        ),
      ),
    );
  }

  // ignore: unused_element
  Widget _miniNavIcon(IconData icon, bool sel, VoidCallback onTap) {
    return InkWell(
      onTap: onTap,
      child: Container(
        width: 36,
        height: 28,
        decoration: BoxDecoration(
          color: sel ? Colors.white12 : Colors.black.withValues(alpha: 0.3),
          borderRadius: BorderRadius.circular(6),
          border: Border.all(color: Colors.white24),
        ),
        child: Icon(icon, size: 16, color: Colors.white),
      ),
    );
  }

  // (ehem.) horizontaler Resizer vollständig entfernt

  Widget _buildVerticalResizer(double totalH, double topH, double resizerH) {
    return MouseRegion(
      cursor: SystemMouseCursors.resizeRow,
      onEnter: (_) => setState(() => _vResizerHover = true),
      onExit: (_) => setState(() => _vResizerHover = false),
      child: GestureDetector(
        behavior: HitTestBehavior.translucent,
        onVerticalDragUpdate: (d) {
          setState(() {
            final available2 = totalH.clamp(0.0, double.infinity);
            const double minTop = 120.0;
            const double minBottom = 120.0;
            if (available2 <= (minTop + minBottom)) return;
            final double newTop = (topH + d.delta.dy).clamp(
              minTop,
              available2 - minBottom,
            );
            _verticalRatio = available2 > 0 ? (newTop / available2) : 0.5;
          });
        },
        child: Container(
          height: resizerH,
          decoration: _vResizerHover
              ? BoxDecoration(
                  gradient: const LinearGradient(
                    colors: [AppColors.magenta, AppColors.lightBlue],
                  ),
                  color: const Color(0xFF1E1E1E).withValues(alpha: 0.8),
                )
              : const BoxDecoration(color: Color(0xFF1E1E1E)),
          child: Center(
            child: Container(
              width: 28,
              height: _vResizerHover ? 3 : 2,
              decoration: _vResizerHover
                  ? BoxDecoration(
                      gradient: const LinearGradient(
                        colors: [AppColors.magenta, AppColors.lightBlue],
                      ),
                      borderRadius: BorderRadius.circular(2),
                    )
                  : BoxDecoration(
                      color: Colors.white24,
                      borderRadius: BorderRadius.circular(2),
                    ),
            ),
          ),
        ),
      ),
    );
  }
}

class _TogglePill extends StatelessWidget {
  final String label;
  final bool value;
  final ValueChanged<bool> onChanged;

  const _TogglePill({
    required this.label,
    required this.value,
    required this.onChanged,
  });

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: () => onChanged(!value),
      borderRadius: BorderRadius.circular(12),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        decoration: BoxDecoration(
          color: value ? Colors.white : Colors.black.withValues(alpha: 0.2),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: Colors.white24),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 18,
              height: 18,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                gradient: value
                    ? Theme.of(context).extension<AppGradients>()?.magentaBlue
                    : null,
                color: value ? null : Colors.white24,
              ),
              child: const Icon(Icons.check, size: 14, color: Colors.white),
            ),
            const SizedBox(width: 8),
            Text(
              label,
              style: TextStyle(
                color: value ? Colors.black : Colors.white,
                fontWeight: FontWeight.w600,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _MiniToggleButton extends StatelessWidget {
  final String label;
  final bool active;
  final VoidCallback onTap;

  const _MiniToggleButton({
    required this.label,
    required this.active,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return MouseRegion(
      cursor: SystemMouseCursors.click,
      child: GestureDetector(
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
          decoration: BoxDecoration(
            color: active ? Colors.white : const Color(0x1AFFFFFF),
            borderRadius: BorderRadius.circular(10),
            border: Border.all(color: active ? Colors.white : Colors.white38),
          ),
          child: active
              ? ShaderMask(
                  blendMode: BlendMode.srcIn,
                  shaderCallback: (b) => const LinearGradient(
                    colors: [AppColors.magenta, AppColors.lightBlue],
                    begin: Alignment.topLeft,
                    end: Alignment.bottomRight,
                  ).createShader(b),
                  child: Text(
                    context.watch<LocalizationService>().t('gallery.title'),
                    style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
                  ),
                )
              : Text(
                  context.watch<LocalizationService>().t('gallery.title'),
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                    color: Colors.white70, // light grey
                  ),
                ),
        ),
      ),
    );
  }
}

class _GradientToggleGroup extends StatelessWidget {
  final String leftLabel;
  final String rightLabel;
  final bool leftActive;
  final bool rightActive;
  final VoidCallback onLeftTap;
  final VoidCallback onRightTap;

  const _GradientToggleGroup({
    required this.leftLabel,
    required this.rightLabel,
    required this.leftActive,
    required this.rightActive,
    required this.onLeftTap,
    required this.onRightTap,
  });

  @override
  Widget build(BuildContext context) {
    final grad = Theme.of(context).extension<AppGradients>()?.magentaBlue;
    return Container(
      height: 28,
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(8),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          InkWell(
            onTap: onLeftTap,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 12),
              height: double.infinity,
              decoration: leftActive && grad != null
                  ? BoxDecoration(
                      gradient: grad,
                      borderRadius: const BorderRadius.only(
                        topLeft: Radius.circular(8),
                        bottomLeft: Radius.circular(8),
                      ),
                    )
                  : null,
              alignment: Alignment.center,
              child: Text(
                leftLabel,
                style: TextStyle(
                  color: leftActive ? Colors.white : Colors.black87,
                  fontWeight: FontWeight.w600,
                  fontSize: 12,
                ),
              ),
            ),
          ),
          Container(
            width: 10,
            height: double.infinity,
            alignment: Alignment.center,
            child: Container(width: 1, height: 16, color: Colors.white24),
          ),
          InkWell(
            onTap: onRightTap,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 12),
              height: double.infinity,
              decoration: rightActive && grad != null
                  ? BoxDecoration(
                      gradient: grad,
                      borderRadius: const BorderRadius.only(
                        topRight: Radius.circular(8),
                        bottomRight: Radius.circular(8),
                      ),
                    )
                  : null,
              alignment: Alignment.center,
              child: Row(
                children: [
                  Text(
                    rightLabel,
                    style: TextStyle(
                      color: rightActive ? Colors.white : Colors.black87,
                      fontWeight: FontWeight.w600,
                      fontSize: 12,
                    ),
                  ),
                  const SizedBox(width: 6),
                  Container(
                    width: 12,
                    height: 12,
                    decoration: BoxDecoration(
                      color: Colors.white.withValues(alpha: 0.9),
                      borderRadius: BorderRadius.circular(2),
                    ),
                    child: const Icon(
                      Icons.arrow_drop_down,
                      size: 12,
                      color: Colors.black87,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _GradientMinutesPicker extends StatelessWidget {
  final int minutes; // 1..30
  final ValueChanged<int> onPick;

  const _GradientMinutesPicker({required this.minutes, required this.onPick});

  @override
  Widget build(BuildContext context) {
    final grad = Theme.of(context).extension<AppGradients>()?.magentaBlue;
    return InkWell(
      onTap: () async {
        int sel = minutes.clamp(1, 30);
        final picked = await showCupertinoModalPopup<int>(
          context: context,
          builder: (ctx) => Container(
            height: 260,
            color: Colors.black,
            child: Column(
              children: [
                Expanded(
                  child: CupertinoPicker(
                    itemExtent: 32,
                    scrollController: FixedExtentScrollController(
                      initialItem: sel - 1,
                    ),
                    onSelectedItemChanged: (idx) => sel = idx + 1,
                    children: List.generate(
                      30,
                      (i) => Center(
                        child: Text(
                          '${i + 1} Min.',
                          style: const TextStyle(color: Colors.white),
                        ),
                      ),
                    ),
                  ),
                ),
                TextButton(
                  onPressed: () => Navigator.pop(ctx, sel),
                  child: const Text(
                    'OK',
                    style: TextStyle(color: Colors.white),
                  ),
                ),
              ],
            ),
          ),
        );
        if (picked != null) onPick(picked);
      },
      child: Container(
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(8),
        ),
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (grad != null)
              Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 10,
                  vertical: 4,
                ),
                decoration: BoxDecoration(
                  gradient: grad,
                  borderRadius: BorderRadius.circular(6),
                ),
                child: const Text(
                  '1 Min.',
                  style: TextStyle(
                    color: Colors.white,
                    fontWeight: FontWeight.w600,
                    fontSize: 12,
                  ),
                ),
              ),
            const SizedBox(width: 8),
            Text(
              '$minutes Min.',
              style: const TextStyle(
                color: Colors.black87,
                fontSize: 12,
                fontWeight: FontWeight.w600,
              ),
            ),
            const SizedBox(width: 6),
            Icon(Icons.arrow_drop_down, size: 16, color: Colors.black87),
          ],
        ),
      ),
    );
  }
}

// ignore: unused_element
class _NavIcon extends StatelessWidget {
  final IconData icon;
  final bool selected;
  final VoidCallback onTap;
  const _NavIcon({
    required this.icon,
    required this.selected,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      child: Container(
        width: 40,
        height: 32,
        decoration: selected
            ? BoxDecoration(
                gradient: Theme.of(
                  context,
                ).extension<AppGradients>()?.magentaBlue,
                borderRadius: BorderRadius.circular(8),
                border: Border.all(color: Colors.white24),
              )
            : BoxDecoration(
                color: Colors.grey.shade800,
                borderRadius: BorderRadius.circular(8),
                border: Border.all(color: Colors.white24),
              ),
        child: Icon(icon, size: 18, color: Colors.white),
      ),
    );
  }
}
