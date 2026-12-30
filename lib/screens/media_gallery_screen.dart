import '../services/owner_storage.dart';
import '../services/media_revision.dart';
import 'dart:typed_data';
import 'dart:io';
import 'dart:async';
import 'dart:math';
import 'dart:convert';
import 'package:flutter/material.dart';
import '../widgets/prepared_answers.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:firebase_auth/firebase_auth.dart';
import 'package:crypto/crypto.dart' show md5;
import 'package:firebase_storage/firebase_storage.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:image_picker/image_picker.dart';
import 'package:file_picker/file_picker.dart';
import 'package:crop_your_image/crop_your_image.dart' as cyi;
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';
import 'package:http/http.dart' as http;
import 'package:http/http.dart'
    if (dart.library.js_interop) '../web/poster_request_web.dart'
    as posterRequest
    show post;
import '../services/env_service.dart';
import 'package:image/image.dart' as img;
import 'package:intl/intl.dart' show NumberFormat;
import '../widgets/custom_price_field.dart';
import '../widgets/custom_currency_select.dart';
import '../widgets/media_price_editor.dart';
import '../widgets/media_music_rights.dart';
import '../widgets/media_credit_loss_dialog.dart';
import '../services/avatar_bundle_service.dart';
import 'avatar_bundle_editor.dart';
import 'circles_screen.dart';
import 'ghost_labels_screen.dart';
import '../widgets/account_session_view.dart';
import 'dart:ui' as ui;
import '../services/media_service.dart';
import '../services/gallery_media_upload.dart';
import '../services/gallery_storage.dart';
import '../widgets/gallery_file_storage.dart';
import '../widgets/gallery_storage_usage.dart';
import '../services/media_rights.dart';
import '../services/gallery_upload_recovery.dart';
import '../services/avatar_section_session.dart';
import '../services/owner_start_session.dart' show currentOwnerLogin;
import '../services/firebase_storage_service.dart';
import '../services/cloud_vision_service.dart';
import '../services/video_trim_service.dart';
import '../models/media_models.dart';
import '../models/profile_media.dart';
import '../services/playlist_service.dart';
import '../models/playlist_models.dart';
import '../models/playlist_media_links.dart';
import '../services/localization_service.dart';
import 'package:provider/provider.dart';
import 'package:video_player/video_player.dart';
import '../services/doc_thumb_service.dart';
import '../widgets/media/gallery_audio_controls.dart';
import '../models/media_money.dart';
import 'package:audioplayers/audioplayers.dart' hide Source;
import 'package:just_audio/just_audio.dart' as probe;
import '../theme/app_theme.dart';
import '../widgets/video_player_widget.dart';
import '../widgets/media/gallery_video_poster.dart';
import '../widgets/media/gallery_network_thumbnail.dart';
import '../widgets/avatar_bottom_nav_bar.dart';
import 'home_navigation_screen.dart';
import '../services/avatar_service.dart';
import '../web/web_helpers.dart' as web;
import '../widgets/custom_text_field.dart';
import '../widgets/gmbc_buttons.dart';
import '../widgets/media/audio_cover_icon_stack.dart';
import '../widgets/media/audio_cover_images_overlay.dart';
import '../services/audio_cover_service.dart';

// Custom SnackBar Helper
SnackBar buildSuccessSnackBar(String message) {
  return SnackBar(
    content: Row(
      children: [
        ShaderMask(
          shaderCallback: (bounds) => const LinearGradient(
            colors: [Color(0xFFE91E63), AppColors.lightBlue, Color(0xFF00E5FF)],
          ).createShader(bounds),
          child: const Icon(Icons.check_circle, color: Colors.white, size: 32),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Text(message, style: const TextStyle(color: Colors.grey)),
        ),
      ],
    ),
    backgroundColor: Colors.white,
    behavior: SnackBarBehavior.floating,
  );
}

SnackBar buildErrorSnackBar(String message) {
  return SnackBar(
    content: Row(
      children: [
        const Icon(Icons.error_outline, color: Colors.red, size: 32),
        const SizedBox(width: 12),
        Expanded(
          child: Text(message, style: const TextStyle(color: Colors.grey)),
        ),
      ],
    ),
    backgroundColor: Colors.white,
    behavior: SnackBarBehavior.floating,
  );
}

typedef _PlaylistUse = ({
  Playlist playlist,
  Map<String, dynamic> row,
  bool legacy,
});

/// Open the gallery picker over the landing editor without loading gallery tabs
/// or changing the avatar and tab remembered by the regular gallery.
Future<List<Map<String, String>>> showGalleryUpload(
  BuildContext context, {
  required String avatarId,
  required String uid,
}) async {
  final owner = currentOwnerLogin();
  if (owner?.uid != uid || avatarId.isEmpty || avatarId.contains('/')) {
    return const [];
  }
  final visit = AvatarSectionSession.lookup(avatarId);
  final doc = visit == null
      ? await FirebaseFirestore.instance
            .collection('avatars')
            .doc(avatarId)
            .get(const GetOptions(source: Source.server))
      : await AvatarSectionSession.avatar(avatarId);
  if (!context.mounted ||
      currentOwnerLogin() != owner ||
      ModalRoute.isCurrentOf(context) != true) {
    return const [];
  }
  final avatar = doc.data();
  if (avatar == null ||
      avatar['userId'] != uid ||
      avatar['deleting'] == true ||
      doc.metadata.isFromCache ||
      doc.metadata.hasPendingWrites) {
    throw StateError('Gallery owner unavailable');
  }
  final saved = await showDialog<List<AvatarMedia>>(
    context: context,
    barrierDismissible: false,
    builder: (_) => MediaGalleryScreen._upload(avatarId, avatar),
  );
  if (!context.mounted || currentOwnerLogin() != owner) return const [];
  return [
    for (final media in saved ?? const <AvatarMedia>[])
      {
        'mediaType': media.type.name,
        'mediaId': media.id,
        'documentId': media.documentId,
      },
  ];
}

class MediaGalleryScreen extends StatefulWidget {
  final String avatarId;
  final String? fromScreen; // 'avatar-list' oder null
  final Map<String, dynamic>? _uploadAvatar;
  const MediaGalleryScreen({super.key, required this.avatarId, this.fromScreen})
    : _uploadAvatar = null;

  const MediaGalleryScreen._upload(this.avatarId, this._uploadAvatar)
    : fromScreen = null;

  @override
  State<MediaGalleryScreen> createState() => _MediaGalleryScreenState();
}

class _MediaGalleryScreenState extends State<MediaGalleryScreen>
    with AutomaticKeepAliveClientMixin<MediaGalleryScreen> {
  final _mediaSvc = MediaService();
  final _playlistSvc = PlaylistService();
  final _visionSvc = CloudVisionService();
  final _picker = ImagePicker();
  final _searchController = TextEditingController();

  int _loadGeneration = 0;
  bool _cropPending = false;
  DialogRoute<void>? _cropRoute, _viewerRoute;

  void _invalidateCrop() {
    _cropPending = false;
    _cropMedia = null;
    _viewerMedia = const [];
    for (final route in [_cropRoute, _viewerRoute]) {
      if (route == null) continue;
      scheduleMicrotask(() {
        if (route.isActive) route.navigator?.removeRoute(route);
      });
    }
    _cropRoute = _viewerRoute = null;
  }

  GalleryStorage? _storage;
  DialogRoute<String>? _fileStorageRoute;
  String? _downloadingPath;
  AvatarMedia? _cropMedia;
  List<AvatarMedia> _viewerMedia = const [];

  void _unbindStorage() {
    _storage?.unwatch(_storageChanged);
    _storage = null;
    _downloadingPath = null;
    _cropMedia = null;
    _viewerMedia = const [];
    final route = _fileStorageRoute;
    _fileStorageRoute = null;
    if (route != null) {
      scheduleMicrotask(() {
        if (route.isActive) route.navigator?.removeRoute(route);
      });
    }
  }

  bool _usable(AvatarMedia media) {
    final storage = _storage;
    if (storage == null ||
        media.avatarId != storage.avatarId ||
        _galleryUid != storage.uid) {
      return false;
    }
    final view = storage.status;
    final file = view?.file(media);
    if (file == null) return galleryStoragePath(media).isEmpty;
    return !view!.locked(file) && file.path == galleryStoragePath(media);
  }

  Widget _guardEditor(AvatarMedia media, Widget dialog) {
    final generation = _loadGeneration;
    return ValueListenableBuilder<int>(
      valueListenable: _priceRevision,
      child: dialog,
      builder: (context, _, child) {
        if (_currentLoad(generation) && _usable(media)) return child!;
        final route = ModalRoute.of(context);
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (route != null && route.isActive) {
            route.navigator?.removeRoute(route);
          }
        });
        return const SizedBox.shrink();
      },
    );
  }

  void _storageChanged() {
    final storage = _storage;
    if (storage == null ||
        !_currentLoad(_loadGeneration) ||
        storage.avatarId != _effectiveAvatarId) {
      return;
    }
    if (_viewerMedia.any((m) => !_usable(m)) ||
        (_cropMedia != null && !_usable(_cropMedia!))) {
      _invalidateCrop();
    }
    if (_currentAudioUrl != null || _trimOperations.isNotEmpty) {
      for (final media in _items) {
        if (_currentAudioUrl != media.url &&
            !_trimOperations.containsKey(media.identity)) {
          continue;
        }
        if (_usable(media)) continue;
        if (_currentAudioUrl == media.url) _stopAllPlayers();
        _trimOperations[media.identity]?.cancel();
      }
    }
    setState(() => _priceRevision.value++);
  }

  String? _galleryUid;
  StreamSubscription<User?>? _authSubscription;
  StreamSubscription<void>? _visitClosed;
  StreamSubscription<AvatarMediaType>? _galleryChanges;
  StreamSubscription<Map<String, dynamic>>? _gallerySettingsChanges;
  Future<GalleryProfileMedia>? _galleryProfile;
  GalleryProfileMedia _profileMedia = ProfileMedia.gallerySelection(null);
  bool _isProfileMedia(AvatarMedia media) =>
      (media.type == AvatarMediaType.image ||
          media.type == AvatarMediaType.video) &&
      _profileMedia.files.contains(ProfileMedia.galleryKey(media.url));
  bool _isHero(AvatarMedia media) => switch (media.type) {
    AvatarMediaType.image =>
      _profileMedia.photo == ProfileMedia.galleryKey(media.url),
    AvatarMediaType.video =>
      _profileMedia.video == ProfileMedia.galleryKey(media.url),
    _ => false,
  };
  final _tabLoads = <AvatarMediaType, Future<void>>{};
  final _finishedTabs = <AvatarMediaType>{};
  final _failedTabs = <AvatarMediaType>{};
  bool _gallerySetupFailed = false;
  bool _playlistLookupStarted = false;
  final _coverLoads = <(String, String), Future<int?>>{};
  int? _refreshGeneration;
  final _tabsToRevalidate = <AvatarMediaType>{};

  // Effektive avatarId (aus Route oder SessionStorage)
  String _effectiveAvatarId = '';

  // Multi-Upload Variablen
  bool _pickingUpload = false;
  final ValueNotifier<bool> _isUploadingNotifier = ValueNotifier(false);
  final ValueNotifier<int> _uploadProgressNotifier = ValueNotifier(0);
  final ValueNotifier<String> _uploadStatusNotifier = ValueNotifier('');
  int _animationCycle = 0; // Für alternierende Wellen

  List<AvatarMedia> _items = [];
  Map<(String, AvatarMediaType, String), List<_PlaylistUse>> _mediaToPlaylists =
      {};
  bool _loading = true;
  double _cropAspect = 9 / 16;
  String _mediaTab = 'images'; // 'images', 'videos', 'audio', 'documents'
  bool _portrait = true; // Portrait/Landscape Toggle
  String _searchTerm = '';
  int _currentPage = 0;
  static const int _itemsPerPage = 20;
  bool _isDeleteMode = false;
  final _selectedMediaIds = <(String, AvatarMediaType, String)>{};
  bool _deleteDialogOpen = false;
  bool _showSearch = false;
  final _pendingAspectRatios = <String>{};
  final Map<String, double> _imageAspectRatios =
      {}; // Cache für Bild-Aspekt-Verhältnisse

  // Audio Player State
  String?
  _playingAudioUrl; // URL des aktuell spielenden Audios (null wenn pausiert)
  String? _currentAudioUrl; // URL des aktuellen Players (auch wenn pausiert)
  final Map<String, double> _audioProgress = {}; // url -> progress (0.0 - 1.0)
  final Map<String, Duration> _audioCurrentTime = {}; // url -> current time
  final Map<String, Duration> _audioTotalTime = {}; // url -> total time
  AudioPlayer? _audioPlayer;
  StreamSubscription? _positionSubscription;
  StreamSubscription? _completeSubscription;
  StreamSubscription? _durationSubscription;
  bool _audioBusy = false; // Busy-Guard für Audio-Operationen
  final _pendingPrices = <(String, AvatarMediaType, String)>{};
  final _pendingTrims = <(String, AvatarMediaType, String)>{};
  final _trimOperations =
      <(String, AvatarMediaType, String), VideoTrimPreparation>{};
  final _audioPriceDrafts = <(String, Object), MediaPriceDraft>{};
  final _priceRevision = ValueNotifier<int>(0);

  Future<void> _disposeAudioPlayers() async {
    final subscriptions = [
      _positionSubscription,
      _completeSubscription,
      _durationSubscription,
    ];
    final local = _audioPlayer;
    _audioPlayer = null;
    _positionSubscription = null;
    _completeSubscription = null;
    _durationSubscription = null;

    await Future.wait([
      for (final subscription in subscriptions)
        if (subscription != null) subscription.cancel(),
    ]);
    if (local != null) {
      try {
        await local.stop();
        await local.dispose();
      } catch (_) {}
    }
  }

  @override
  bool get wantKeepAlive => true;

  // Globale Preise pro Medientyp (image, video, audio, document)
  Map<String, dynamic> _globalPricing = const {
    'image': {'enabled': false, 'price': 0.0, 'currency': 'EUR'},
    'video': {'enabled': false, 'price': 0.0, 'currency': 'EUR'},
    'audio': {'enabled': false, 'price': 0.0, 'currency': 'EUR'},
    'document': {'enabled': false, 'price': 0.0, 'currency': 'EUR'},
  };

  Future<String?> _fetchTextSnippet(String url, bool isRtf) async {
    try {
      final res = await http.get(Uri.parse(url));
      if (res.statusCode != 200) return '';
      final raw = res.body;
      final text = isRtf ? _extractPlainTextFromRtf(raw) : raw;
      return text.length > 300 ? '${text.substring(0, 300)}…' : text;
    } catch (_) {
      return '';
    }
  }

  String _sanitizeName(String name) => GalleryMediaUpload.sanitizeName(name);
  // Sehr einfache RTF→Text Extraktion (für Vorschau geeignet, kein vollständiger Parser)
  String _extractPlainTextFromRtf(String rtf) {
    try {
      // Hex-escapes wie \'e4 → ä (nur grob: ersetze durch '?', optional dekodieren)
      String out = rtf.replaceAllMapped(RegExp(r"\\'[0-9a-fA-F]{2}"), (m) {
        try {
          final hex = m.group(0)!.substring(2);
          final code = int.parse(hex, radix: 16);
          return String.fromCharCode(code);
        } catch (_) {
          return '?';
        }
      });
      // Entferne Steuergruppen {\*...}
      out = out.replaceAll(RegExp(r"\{\\\*[^}]*\}"), ' ');
      // Entferne Steuerwörter \control und optionale Parameter
      out = out.replaceAll(RegExp(r"\\[a-zA-Z]+-?\d*\s?"), ' ');
      // Klammern und Backslashes raus
      out = out.replaceAll(RegExp(r"[{}]"), ' ');
      out = out.replaceAll('\\', ' ');
      // Whitespaces normalisieren
      out = out.replaceAll(RegExp(r"\s+"), ' ').trim();
      return out;
    } catch (_) {
      return '';
    }
  }

  @override
  void initState() {
    super.initState();

    final avatar = widget._uploadAvatar;
    if (avatar != null) {
      _effectiveAvatarId = widget.avatarId;
      _galleryUid = avatar['userId'] as String;
      _applyGallerySettings(avatar, _loadGeneration);
      // The upload dialog above the landing editor does not run the gallery loader.
      final login = currentOwnerLogin();
      _authSubscription = FirebaseAuth.instance.authStateChanges().listen((
        user,
      ) {
        if (!mounted ||
            (user?.uid == _galleryUid && currentOwnerLogin() == login)) {
          return;
        }
        ++_loadGeneration;
        _galleryUid = null;
        _invalidateCrop();
        final picker = ModalRoute.of(context);
        if (picker != null && picker.isActive) {
          picker.navigator?.removeRoute(picker);
        }
      });
      return;
    }

    // WICHTIG: Stoppe evtl. laufenden Player (Hot-Restart)
    _stopAllPlayers();

    _galleryUid = FirebaseAuth.instance.currentUser?.uid;
    var awaitingInitialUser = _galleryUid == null;
    _authSubscription = FirebaseAuth.instance.authStateChanges().listen((user) {
      if (!mounted || (!awaitingInitialUser && _galleryUid == user?.uid)) {
        return;
      }
      awaitingInitialUser = false;
      _galleryUid = user?.uid;
      _load();
    });
    if (!awaitingInitialUser) _load();
    _searchController.addListener(() {
      setState(() {
        _searchTerm = _searchController.text.toLowerCase();
        _currentPage = 0;
      });
    });
  }

  Future<Set<int>> _globalCreditLosses(
    String avatarId,
    Map<String, dynamic> before,
    Map<String, Map<String, dynamic>> changes,
  ) async {
    final losses = <int>{};
    for (final entry in changes.entries) {
      final old = before[entry.key] as Map?;
      final next = {...?old, ...entry.value};
      final active = next['enabled'] == true;
      final amount = next['price'] as num? ?? 0;
      if (active) {
        final standard = mediaPriceCredits(amount, next['currency'] as String?);
        if (creditSaleLosesMoney(standard)) losses.add(standard!);
      }
      // Other tabs may never have been opened. Only read potentially
      // affected low overrides when a global change can reactivate them.
      final disabling = old?['enabled'] == true && !active;
      final activating =
          active &&
          amount > 0 &&
          (old?['enabled'] != true || (old?['price'] ?? 0) == 0);
      if (!activating && !disabling) continue;
      final type = AvatarMediaType.values.byName(entry.key);
      final collection = _mediaSvc.collection(avatarId, type);
      for (final field in ['creditPriceEurCents', if (disabling) 'price']) {
        final query = collection
            .where(
              field,
              isGreaterThan: 0,
              isLessThan: field == 'price'
                  ? minimumCreditCommission / 100
                  : minimumCreditCommission,
            )
            .limit(40);
        QueryDocumentSnapshot<Map<String, dynamic>>? cursor;
        while (true) {
          final page =
              await (cursor == null ? query : query.startAfterDocument(cursor))
                  .get(const GetOptions(source: Source.server));
          for (final doc in page.docs) {
            final file = AvatarMedia.fromMap(doc.data());
            final credits = effectiveMediaCredits(file, next);
            if (creditSaleLosesMoney(credits) &&
                credits != effectiveMediaCredits(file, old)) {
              losses.add(credits!);
            }
          }
          if (page.docs.length < 40) break;
          cursor = page.docs.last;
        }
      }
    }
    return losses;
  }

  Future<void> _openGlobalPriceDialog() async {
    ScaffoldMessenger.of(context).removeCurrentSnackBar();
    const types = {
      'image': ('gallery.images', Icons.image_outlined),
      'video': ('gallery.videos', Icons.videocam_outlined),
      'document': ('gallery.documents', Icons.description_outlined),
      'audio': ('campaignShop.audio', Icons.audiotrack),
    };
    final avatarId = _effectiveAvatarId;
    final generation = _loadGeneration;
    final previous = _globalPricing;
    final enabled = {
      for (final type in types.keys) type: previous[type]?['enabled'] == true,
    };
    final currencies = {
      for (final type in types.keys)
        type: mediaCurrencySymbol(previous[type]?['currency'] as String?),
    };
    final controllers = {
      for (final type in types.keys)
        type: TextEditingController(
          text: ((previous[type]?['price'] as num?) ?? 0)
              .toStringAsFixed(2)
              .replaceAll('.', ','),
        ),
    };
    Map<String, Map<String, dynamic>>? priceChanges() {
      final changes = <String, Map<String, dynamic>>{};
      for (final type in types.keys) {
        final amount = parseMediaPrice(controllers[type]!.text);
        if (amount == null) return null;
        final patch = changedGlobalPriceFields(
          previous[type],
          enabled: enabled[type]!,
          amount: amount,
          currency: currencies[type]!,
        );
        if (!validGlobalPriceChange(patch, currencies[type]!)) return null;
        if (patch.isNotEmpty) changes[type] = patch;
      }
      return changes;
    }

    var saving = false;
    final route = DialogRoute<void>(
      context: context,
      builder: (ctx) {
        final loc = ctx.watch<LocalizationService>();
        return StatefulBuilder(
          builder: (ctx, setLocal) => PopScope(
            canPop: !saving,
            child: AbsorbPointer(
              absorbing: saving,
              child: AlertDialog(
                backgroundColor: const Color(0xFF161616),
                surfaceTintColor: Colors.transparent,
                titlePadding: const EdgeInsets.fromLTRB(24, 24, 24, 8),
                contentPadding: const EdgeInsets.fromLTRB(24, 8, 24, 8),
                actionsPadding: const EdgeInsets.fromLTRB(24, 8, 24, 16),
                title: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      loc.t('gallery.globalPrices'),
                      style: const TextStyle(
                        color: Colors.white,
                        fontWeight: FontWeight.w600,
                        fontSize: 16,
                        height: 1.0,
                      ),
                    ),
                    const SizedBox(height: 4),
                    MouseRegion(
                      cursor: SystemMouseCursors.click,
                      child: GestureDetector(
                        onTap: () =>
                            Navigator.of(ctx).pushNamed('/credits-shop'),
                        child: ShaderMask(
                          shaderCallback: (bounds) => const LinearGradient(
                            colors: [
                              Color(0xFFE91E63),
                              AppColors.lightBlue,
                              Color(0xFF00E5FF),
                            ],
                          ).createShader(bounds),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Text(
                                loc.t('campaignShop.creditUnit'),
                                style: const TextStyle(
                                  color: Colors.white,
                                  fontSize: 12,
                                ),
                              ),
                              const Text(
                                ' → ',
                                style: TextStyle(
                                  color: Colors.white,
                                  fontSize: 12,
                                ),
                              ),
                              const Icon(
                                Icons.diamond,
                                color: Colors.white,
                                size: 12,
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
                content: SingleChildScrollView(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Padding(
                        padding: const EdgeInsets.only(bottom: 10),
                        child: SizedBox(
                          width: 232,
                          child: Text(
                            loc.t('gallery.price.enableHint'),
                            style: const TextStyle(
                              color: Colors.white70,
                              fontSize: 12,
                            ),
                          ),
                        ),
                      ),
                      for (final entry in types.entries) ...[
                        if (entry.key != types.keys.first)
                          const SizedBox(height: 14),
                        _buildGlobalPriceRow(
                          label: loc.t(entry.value.$1),
                          icon: entry.value.$2,
                          controller: controllers[entry.key]!,
                          saving: saving,
                          onPriceChanged: (_) => setLocal(() {}),
                          enabled: enabled[entry.key]!,
                          onToggle: (v) =>
                              setLocal(() => enabled[entry.key] = v),
                          currency: currencies[entry.key]!,
                          onCurrency: (v) {
                            if (v != null) {
                              setLocal(() => currencies[entry.key] = v);
                            }
                          },
                        ),
                      ],
                    ],
                  ),
                ),
                actions: [
                  GmbcTextButton(
                    onPressed: saving ? null : () => Navigator.pop(ctx),
                    text: 'X',
                    width: 40,
                    height: 32,
                    borderRadius: 10,
                    transparentBackground: true,
                    outlined: true,
                    background: const Color(0x20FFFFFF),
                    borderColor: Colors.white24,
                  ),
                  ElevatedButton(
                    onPressed: saving || priceChanges() == null
                        ? null
                        : () async {
                            if (saving || !_currentLoad(generation)) return;
                            final changes = priceChanges();
                            if (changes == null) return;
                            if (changes.isEmpty) {
                              Navigator.pop(ctx);
                              return;
                            }
                            setLocal(() => saving = true);
                            FocusScope.of(ctx).unfocus();
                            final beforeSave = _globalPricing;
                            try {
                              final ref = FirebaseFirestore.instance
                                  .collection('avatars')
                                  .doc(avatarId);
                              final losses = await _globalCreditLosses(
                                avatarId,
                                beforeSave,
                                changes,
                              );
                              if (!ctx.mounted) return;
                              if (!_currentLoad(generation) ||
                                  losses.isNotEmpty &&
                                      !await confirmCreditLoss(ctx, losses)) {
                                if (ctx.mounted) setLocal(() => saving = false);
                                return;
                              }
                              if (!ctx.mounted) return;
                              final activating = changes.keys.any(
                                (type) =>
                                    enabled[type] == true &&
                                    (parseMediaPrice(controllers[type]!.text) ??
                                            0) >
                                        0,
                              );
                              if (activating &&
                                  !await MediaRights.ensureSeller(ctx)) {
                                if (ctx.mounted) setLocal(() => saving = false);
                                return;
                              }
                              if (!_currentLoad(generation) ||
                                  !identical(_globalPricing, beforeSave)) {
                                if (ctx.mounted) setLocal(() => saving = false);
                                return;
                              }
                              await ref.update({
                                for (final entry in changes.entries)
                                  for (final field in entry.value.entries)
                                    'globalPricing.${entry.key}.${field.key}':
                                        field.value,
                              });
                              if (_currentLoad(generation)) {
                                setState(() {
                                  if (identical(_globalPricing, beforeSave)) {
                                    _globalPricing = {
                                      ..._globalPricing,
                                      for (final entry in changes.entries)
                                        entry.key: {
                                          ...?_globalPricing[entry.key]
                                              as Map<String, dynamic>?,
                                          ...entry.value,
                                        },
                                    };
                                  }
                                  _priceRevision.value++;
                                });
                              }
                              if (ctx.mounted &&
                                  ModalRoute.of(ctx)?.isCurrent == true) {
                                Navigator.pop(ctx);
                              }
                            } on FirebaseException {
                              if (!ctx.mounted) return;
                              setLocal(() => saving = false);
                              ScaffoldMessenger.of(ctx).showSnackBar(
                                buildErrorSnackBar(
                                  ctx.read<LocalizationService>().t(
                                    'avatars.details.saveFailed',
                                  ),
                                ),
                              );
                            }
                          },
                    style: ElevatedButton.styleFrom(
                      backgroundColor: Colors.white,
                      foregroundColor: Colors.black,
                      textStyle: const TextStyle(fontWeight: FontWeight.w700),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(12),
                      ),
                    ),
                    child: ShaderMask(
                      shaderCallback: (bounds) => const LinearGradient(
                        colors: [
                          Color(0xFFE91E63),
                          AppColors.lightBlue,
                          Color(0xFF00E5FF),
                        ],
                      ).createShader(bounds),
                      child: Text(
                        loc.t('avatars.details.saveTooltip'),
                        style: const TextStyle(color: Colors.white),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        );
      },
    );
    await Navigator.of(context, rootNavigator: true).push(route);
    await route.completed;
    for (final controller in controllers.values) {
      controller.dispose();
    }
  }

  Widget _buildGlobalPriceRow({
    required String label,
    required bool enabled,
    required void Function(bool) onToggle,
    required TextEditingController controller,
    required bool saving,
    required ValueChanged<String> onPriceChanged,
    required String currency,
    required void Function(String?) onCurrency,
    required IconData icon,
  }) {
    return ClipRRect(
      borderRadius: BorderRadius.circular(12),
      child: Container(
        decoration: BoxDecoration(
          color: const Color(0xFF1E1E1E),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: Colors.white24),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            // Kopfzeile: Icon + Label links, Eye rechts mit GMBC-Farbfüllung
            Padding(
              padding: const EdgeInsets.fromLTRB(14, 10, 10, 8),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(icon, color: Colors.white, size: 18),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      label,
                      style: const TextStyle(color: Colors.white),
                    ),
                  ),
                  InkResponse(
                    onTap: () => onToggle(!enabled),
                    radius: 18,
                    child: SizedBox(
                      width: 28,
                      height: 28,
                      child: Center(
                        child: enabled
                            ? ShaderMask(
                                shaderCallback: (bounds) =>
                                    const LinearGradient(
                                      colors: [
                                        Color(0xFFE91E63),
                                        AppColors.lightBlue,
                                        Color(0xFF00E5FF),
                                      ],
                                    ).createShader(bounds),
                                child: const Icon(
                                  Icons.visibility,
                                  size: 22,
                                  color: Colors.white,
                                ),
                              )
                            : const Icon(
                                Icons.visibility_off,
                                size: 22,
                                color: Colors.white54,
                              ),
                      ),
                    ),
                  ),
                ],
              ),
            ),

            // Untere GMBC-Leiste: Preis + Währung + Credits (in Klammern)
            Container(
              height: 40,
              width: double.infinity,
              decoration: BoxDecoration(
                color: const Color(0xFF393939),
                gradient: enabled
                    ? const LinearGradient(
                        colors: [
                          Color(0xFFE91E63),
                          AppColors.lightBlue,
                          Color(0xFF00E5FF),
                        ],
                      )
                    : null,
                borderRadius: const BorderRadius.only(
                  bottomLeft: Radius.circular(12),
                  bottomRight: Radius.circular(12),
                ),
              ),
              padding: const EdgeInsets.symmetric(horizontal: 14),
              child: Row(
                mainAxisSize: MainAxisSize.max,
                children: [
                  IntrinsicWidth(
                    child: CustomPriceField(
                      isEditing: true,
                      controller: controller,
                      readOnly: saving,
                      hintText: '0,00',
                      keyboardType: const TextInputType.numberWithOptions(
                        decimal: true,
                      ),
                      onChanged: onPriceChanged,
                    ),
                  ),
                  SizedBox(
                    height: 32,
                    width: 26,
                    child: CustomCurrencySelect(
                      value: mediaCurrencySymbol(currency),
                      onChanged: onCurrency,
                    ),
                  ),
                  const Spacer(),
                  // Credits dynamisch aus dem Preis (aufgerundet)
                  ValueListenableBuilder<TextEditingValue>(
                    valueListenable: controller,
                    builder: (context, value, _) {
                      final p = parseMediaPrice(value.text);
                      final c = p == null
                          ? '—'
                          : (mediaPriceCredits(p, currency)?.toString() ?? '—');
                      return Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            c,
                            style: const TextStyle(
                              color: Colors.white70,
                              fontSize: 13,
                            ),
                          ),
                          const SizedBox(width: 2),
                          const Icon(
                            Icons.diamond,
                            size: 12,
                            color: Colors.white,
                          ),
                        ],
                      );
                    },
                  ),
                  // float-left Verhalten: kein Spacer am Ende
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  @override
  void reassemble() {
    super.reassemble();
    // WIRD BEI HOT-RELOAD AUFGERUFEN - Stoppe Player!
    debugPrint('🔄 HOT RELOAD: Stoppe Audio Player');
    _stopAllPlayers();
  }

  /// Zentrale Methode zum Stoppen aller Player
  void _stopAllPlayers() {
    _disposeAudioPlayers();
    _playingAudioUrl = null;
    _currentAudioUrl = null;
    _audioProgress.clear();
    _audioCurrentTime.clear();
    _audioTotalTime.clear();
  }

  /// Trim Video
  Future<void> _trimVideo(AvatarMedia media) async {
    final generation = _loadGeneration;
    if (media.type != AvatarMediaType.video ||
        !_usable(media) ||
        _isProfileMedia(media) ||
        media.avatarId != _effectiveAvatarId ||
        !_currentLoad(generation) ||
        !_pendingTrims.add(media.identity)) {
      return;
    }
    setState(() {});
    try {
      int? savedDuration;
      final url = await VideoTrimService.showTrimDialogAndTrim(
        context: context,
        videoUrl: media.url,
        avatarId: media.avatarId,
        beforeTrim: () async => _currentLoad(generation) && _usable(media),
        onStarted: (operation) {
          if (!_currentLoad(generation) || !_usable(media)) {
            operation.cancel();
            return;
          }
          setState(() => _trimOperations[media.identity] = operation);
        },
        documentId: media.documentId,
        persistResult: (replacement, durationMs, revision) async {
          if (!_currentLoad(generation) || !_usable(media)) {
            throw StateError('Gallery changed');
          }
          await _mediaSvc.replaceTrimmedVideo(
            media,
            replacement,
            storagePath: FirebaseStorageService.pathFromUrl(replacement),
            durationMs: durationMs,
            revision: revision,
          );
          savedDuration = durationMs;
        },
      );
      if (url == null || !_currentLoad(generation)) return;
      _storage?.fileChanged(media, url);
      final index = _items.indexWhere(media.isSameItem);
      if (index < 0 || _items[index].url != media.url) return;
      final row = _items[index].toMap();
      setState(
        () => _items[index] = AvatarMedia.fromMap({
          ...row,
          'url': url,
          'durationMs': savedDuration,
          if (row['thumbUrl'] == media.thumbUrl ||
              FirebaseStorageService.sameObject(
                row['thumbUrl'] as String?,
                media.url,
              ))
            'thumbUrl': null,
        }, documentId: media.documentId),
      );
    } finally {
      _pendingTrims.remove(media.identity);
      _trimOperations.remove(media.identity);
      if (mounted) setState(() {});
    }
  }

  @override
  void dispose() {
    for (final operation in _trimOperations.values) {
      operation.cancel();
    }
    _unbindStorage();
    _invalidateCrop();
    _authSubscription?.cancel();
    _gallerySettingsChanges?.cancel();
    _visitClosed?.cancel();
    _galleryChanges?.cancel();
    _searchController.dispose();
    // ValueNotifiers aufräumen
    _isUploadingNotifier.dispose();
    _uploadProgressNotifier.dispose();
    _uploadStatusNotifier.dispose();
    // Thumbnail-Controller aufräumen
    _disposePreviewPlayers();
    _priceRevision.dispose();
    // Audio Player STOPPEN und aufräumen
    _disposeAudioPlayers();
    super.dispose();
  }

  @override
  void didUpdateWidget(covariant MediaGalleryScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.avatarId != widget.avatarId) _load();
  }

  AvatarMediaType get _selectedType => switch (_mediaTab) {
    'videos' => AvatarMediaType.video,
    'documents' => AvatarMediaType.document,
    'audio' => AvatarMediaType.audio,
    _ => AvatarMediaType.image,
  };

  bool _currentLoad(int generation) =>
      mounted &&
      generation == _loadGeneration &&
      FirebaseAuth.instance.currentUser?.uid == _galleryUid;

  Future<void> _load() async {
    if (!mounted) return;
    _unbindStorage();
    _invalidateCrop();
    final generation = ++_loadGeneration;
    final previousAvatar = _effectiveAvatarId;
    _visitClosed?.cancel();
    _galleryChanges?.cancel();
    _disposePreviewPlayers();
    _disposeAudioPlayers();
    setState(() {
      _playingAudioUrl = null;
      _currentAudioUrl = null;
      _audioProgress.clear();
      _audioCurrentTime.clear();
      _audioTotalTime.clear();
      _loading = true;
      _effectiveAvatarId = '';
      _items = [];
      _mediaToPlaylists = {};
      _globalPricing = {};
      _audioPriceDrafts.clear();
      _priceRevision.value++;
      _galleryProfile = null;
      _profileMedia = ProfileMedia.gallerySelection(null);
      _tabLoads.clear();
      _tabsToRevalidate.clear();
      _finishedTabs.clear();
      _failedTabs.clear();
      _gallerySetupFailed = false;
      _coverLoads.clear();
      _docPreviewTextFuture.clear();
      _docPreviewImageFuture.clear();
      _imageAspectRatios.clear();
      _pendingAspectRatios.clear();
      _playlistLookupStarted = false;
      _selectedMediaIds.clear();
      _isDeleteMode = false;
      _currentPage = 0;
    });
    try {
      if (_galleryUid == null) return;
      var avatarId = widget.avatarId;
      if (kIsWeb) {
        try {
          if (avatarId.isNotEmpty) {
            web.setSessionStorage('last_media_gallery_avatar', avatarId);
          } else {
            avatarId = web.getSessionStorage('last_media_gallery_avatar') ?? '';
          }
        } catch (_) {}
      }
      if (avatarId.isEmpty) {
        final avatars = await AvatarService().getUserAvatars(limit: 1);
        if (!_currentLoad(generation) || avatars.isEmpty) return;
        avatarId = avatars.first.id;
      }
      _effectiveAvatarId = avatarId;
      final visit = AvatarSectionSession.forCurrentOwner(avatarId);
      _watchGalleryVisit(visit, generation);
      if (previousAvatar != avatarId && visit != null) {
        _mediaTab = visit.galleryTab;
        _portrait = visit.galleryPortrait;
      }
      if (visit != null) {
        _imageAspectRatios.addAll(visit.imageAspectRatios);
      }
      final fields = visit?.avatarFields;
      final warmMedia = fields == null
          ? null
          : _mediaSvc.loadedByType(visit!, _selectedType);
      if (fields != null && warmMedia != null) {
        final profile = _applyGallerySettings(fields, generation);
        _galleryProfile = Future.value(profile);
        _acceptTab(
          _selectedType,
          avatarId,
          generation,
          warmMedia,
          profile,
          false,
        );
        _tabLoads[_selectedType] = Future.value();
      } else {
        _restoreGalleryTab(visit, _selectedType, generation);
        final settings = _readGallerySettings(
          avatarId,
          generation,
          fresh: false,
        );
        // Direct links also acquire an owner-scoped session on the first read.
        if (visit == null) {
          await settings;
          if (!_currentLoad(generation)) return;
          final opened = AvatarSectionSession.lookup(avatarId);
          _watchGalleryVisit(opened, generation);
          if (opened != null && previousAvatar != avatarId) {
            _mediaTab = opened.galleryTab;
            _portrait = opened.galleryPortrait;
          }
          _restoreGalleryTab(opened, _selectedType, generation);
        }
        if (!_currentLoad(generation)) return;
        _galleryProfile = settings;
        await _loadTab(_selectedType);
      }
      if (_currentLoad(generation)) {
        unawaited(_resumeUploads(avatarId, generation));
      }
    } catch (error) {
      if (_currentLoad(generation)) {
        setState(() => _gallerySetupFailed = true);
        _showGalleryLoadError(error);
      }
    } finally {
      if (_currentLoad(generation)) setState(() => _loading = false);
    }
  }

  void _watchGalleryVisit(AvatarSectionSession? visit, int generation) {
    _unbindStorage();
    _galleryChanges?.cancel();
    _gallerySettingsChanges?.cancel();
    _visitClosed?.cancel();
    if (visit == null) return;
    _storage = visit.galleryStorage;
    unawaited(_storage!.watch(_storageChanged));
    _gallerySettingsChanges = visit.gallerySettingsChanges.listen((fields) {
      if (!_currentLoad(generation)) return;
      final profile = _applyGallerySettings(fields, generation);
      setState(() => _galleryProfile = Future.value(profile));
      for (final type in _finishedTabs.toList()) {
        final media =
            _mediaSvc.loadedByType(visit, type) ??
            visit.galleryCache.media(type);
        if (media != null) _showTab(type, media, profile);
      }
    });
    _galleryChanges = visit.galleryChanges.listen((type) {
      if (!_currentLoad(generation) || !_finishedTabs.contains(type)) return;
      final rows = _mediaSvc.loadedByType(visit, type);
      if (rows != null) {
        final previous = {
          for (final item in _items.where((m) => m.type == type))
            item.documentId: item.url,
        };
        for (final item in rows) {
          if (previous[item.documentId] != item.url) {
            _storage?.fileChanged(item, item.url);
          }
        }
        _showTab(
          type,
          rows,
          _applyGallerySettings(visit.avatarFields, generation),
        );
      }
    });
    _visitClosed = visit.closed.listen((_) {
      if (!_currentLoad(generation)) return;
      _unbindStorage();
      setState(() {
        ++_loadGeneration;
        _invalidateCrop();
        _stopAllPlayers();
        _disposePreviewPlayers();
        _items.clear();
        _selectedMediaIds.clear();
        _mediaToPlaylists.clear();
        _globalPricing.clear();
        _tabLoads.clear();
        _finishedTabs.clear();
        _failedTabs.clear();
        _gallerySetupFailed = false;
        _coverLoads.clear();
        _docPreviewTextFuture.clear();
        _docPreviewImageFuture.clear();
        _audioPriceDrafts.clear();
        _priceRevision.value++;
        _effectiveAvatarId = '';
        _galleryProfile = null;
        _profileMedia = ProfileMedia.gallerySelection(null);
        _loading = false;
      });
    });
  }

  void _restoreGalleryTab(
    AvatarSectionSession? visit,
    AvatarMediaType type,
    int generation,
  ) {
    if (!kIsWeb || visit == null || _finishedTabs.contains(type)) return;
    final fields = visit.gallerySettings;
    if (fields == null) return;
    final media =
        _mediaSvc.loadedByType(visit, type) ?? visit.galleryCache.media(type);
    if (media == null) return;
    _showTab(type, media, _applyGallerySettings(fields, generation));
  }

  Future<void> _resumeUploads(
    String avatarId,
    int generation, {
    bool reviewMissing = false,
  }) async {
    final uid = _galleryUid;
    if (uid == null || !_currentLoad(generation)) return;
    final recovery = GalleryUploadRecovery(avatarId: avatarId, ownerUid: uid);
    late final List<AvatarMedia> recovered;
    void showRecoveryError() {
      if (!mounted || !_currentLoad(generation)) return;
      final loc = context.read<LocalizationService>();
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(loc.t('gallery.recoveryError')),
          action: SnackBarAction(
            label: loc.t('campaignAdmin.files.retry'),
            onPressed: () {
              if (_currentLoad(generation)) _refreshGallery();
            },
          ),
        ),
      );
    }

    try {
      recovered = await recovery.resume(
        visit: reviewMissing ? null : AvatarSectionSession.lookup(avatarId),
        onRecoveryError: showRecoveryError,
        discardMissing: reviewMissing
            ? (upload) async {
                if (!_currentLoad(generation)) return false;
                final loc = context.read<LocalizationService>();
                final confirmed = await showDialog<bool>(
                  context: context,
                  builder: (dialog) => AlertDialog(
                    title: Text(loc.t('errorUploadFailed')),
                    content: Text(
                      loc.t(
                        'avatars.details.confirmRemoveFileContent',
                        params: {'name': upload.originalName},
                      ),
                    ),
                    actions: [
                      TextButton(
                        onPressed: () => Navigator.pop(dialog, false),
                        child: Text(loc.t('buttons.cancel')),
                      ),
                      TextButton(
                        onPressed: () => Navigator.pop(dialog, true),
                        child: Text(loc.t('avatars.details.removeTooltip')),
                      ),
                    ],
                  ),
                );
                return confirmed == true && _currentLoad(generation);
              }
            : null,
      );
    } catch (_) {
      // The gallery can display its cached tabs offline. Pending work stays on
      // the server for a subsequent opening or a manual refresh.
      showRecoveryError();
      return;
    }
    if (!_currentLoad(generation)) return;
    for (final media in recovered) {
      _rememberUpload(media);
    }
  }

  /// Refresh the visible tab now and revalidate the others when opened.
  Future<void> _refreshGallery() async {
    if (_gallerySetupFailed) return _load();
    if (_effectiveAvatarId.isEmpty || _refreshGeneration == _loadGeneration) {
      return;
    }
    final generation = _loadGeneration;
    final avatarId = _effectiveAvatarId;
    _refreshGeneration = generation;
    unawaited(_storage?.refresh());
    try {
      final visit = AvatarSectionSession.lookup(avatarId);
      _galleryProfile = _readGallerySettings(
        avatarId,
        generation,
        fresh: visit?.hasLiveOwner != true,
      );
      _tabsToRevalidate.addAll([..._tabLoads.keys, _selectedType]);
      _coverLoads.clear();
      await Future.wait([
        _loadTab(_selectedType),
        if (_playlistLookupStarted)
          _loadPlaylistMemberships(
            avatarId,
            generation,
            visit?.hasLiveOwner != true,
          ),
      ]);
      await _resumeUploads(avatarId, generation, reviewMissing: true);
    } finally {
      if (_refreshGeneration == generation) _refreshGeneration = null;
    }
  }

  Future<GalleryProfileMedia> _readGallerySettings(
    String avatarId,
    int generation, {
    required bool fresh,
  }) async {
    final doc = await AvatarSectionSession.avatar(avatarId, fresh: fresh);
    return _applyGallerySettings(doc.data(), generation);
  }

  GalleryProfileMedia _applyGallerySettings(
    Map<String, dynamic>? data,
    int generation,
  ) {
    final pricing = data?['globalPricing'];
    if (_currentLoad(generation) && pricing is! Map<String, dynamic>) {
      _globalPricing = {};
    }
    if (_currentLoad(generation) && pricing is Map<String, dynamic>) {
      _globalPricing = {
        for (final type in ['image', 'video', 'audio', 'document'])
          type: {
            'enabled': pricing[type]?['enabled'] == true,
            'price': (pricing[type]?['price'] as num?)?.toDouble() ?? 0.0,
            'currency': mediaCurrencySymbol(
              pricing[type]?['currency'] as String?,
            ),
          },
      };
    }
    if (_currentLoad(generation)) _priceRevision.value++;
    return ProfileMedia.gallerySelection(data);
  }

  Future<void> _loadTab(AvatarMediaType type, {bool fresh = false}) {
    final profile = _galleryProfile;
    if (profile == null) return Future.value();
    final revalidate = _tabsToRevalidate.remove(type);
    if (revalidate &&
        !_mediaSvc.hasLiveType(
          AvatarSectionSession.lookup(_effectiveAvatarId),
          type,
        )) {
      fresh = true;
    }
    final pending = _tabLoads[type];
    if (!fresh && !revalidate && pending != null) return pending;
    final generation = _loadGeneration;
    final avatarId = _effectiveAvatarId;
    // A write followed by a refresh must read after an earlier pending request.
    Future<void> read() async {
      if (pending != null) await pending;
      if (!_currentLoad(generation)) return;
      await _readMediaTab(type, avatarId, generation, profile, fresh);
    }

    return _tabLoads[type] = read();
  }

  Future<void> _readMediaTab(
    AvatarMediaType type,
    String avatarId,
    int generation,
    Future<GalleryProfileMedia> settings,
    bool fresh,
  ) async {
    try {
      late List<AvatarMedia> media;
      late GalleryProfileMedia profile;
      await Future.wait<void>([
        _mediaSvc
            .listByType(
              avatarId,
              type,
              visit: AvatarSectionSession.lookup(avatarId),
              fresh: fresh,
            )
            .then((rows) => media = rows),
        settings.then((value) => profile = value),
      ]);
      if (!_currentLoad(generation)) return;
      final latest = AvatarSectionSession.lookup(avatarId)?.avatarFields;
      _acceptTab(
        type,
        avatarId,
        generation,
        media,
        latest == null ? profile : ProfileMedia.gallerySelection(latest),
        fresh,
      );
    } catch (error) {
      if (!_currentLoad(generation)) return;
      _tabLoads.remove(type);
      setState(() {
        _finishedTabs.remove(type);
        _failedTabs.add(type);
        if (error is FirebaseException &&
            (error.code == 'permission-denied' ||
                error.code == 'unauthenticated')) {
          AvatarSectionSession.lookup(avatarId)?.galleryCache.forget(type);
          _items.removeWhere((item) => item.type == type);
        }
      });
      _showGalleryLoadError(error);
    }
  }

  void _acceptTab(
    AvatarMediaType type,
    String avatarId,
    int generation,
    List<AvatarMedia> media,
    GalleryProfileMedia profile,
    bool fresh,
  ) {
    _showTab(type, media, profile);
    if (!_playlistLookupStarted && _items.any((item) => item.type == type)) {
      _playlistLookupStarted = true;
      unawaited(_loadPlaylistMemberships(avatarId, generation, fresh));
    }
  }

  void _showTab(
    AvatarMediaType type,
    List<AvatarMedia> media,
    GalleryProfileMedia profile,
  ) {
    setState(() {
      _profileMedia = profile;
      _items.removeWhere((item) => item.type == type);
      _items.addAll(media.where((item) => item.voiceClone != true));
      final hero = _items.indexWhere(
        (item) => item.type == type && _isHero(item),
      );
      if (hero > 0) _items.insert(0, _items.removeAt(hero));
      _selectedMediaIds.removeAll(
        _items.where(_isProfileMedia).map((m) => m.identity),
      );
      _isDeleteMode = _selectedMediaIds.isNotEmpty;
      _finishedTabs.add(type);
      _failedTabs.remove(type);
      _priceRevision.value++;
    });
  }

  Future<void> _loadPlaylistMemberships(
    String avatarId,
    int generation,
    bool fresh,
  ) async {
    try {
      final visit = AvatarSectionSession.lookup(avatarId);
      final playlists = await _playlistSvc.list(
        avatarId,
        visit: visit,
        fresh: fresh,
      );
      final memberships =
          <(String, AvatarMediaType, String), List<_PlaylistUse>>{};
      final unresolved = <_PlaylistUse>[];
      for (final playlist in playlists) {
        if (!_currentLoad(generation)) return;
        final groups = await Future.wait(
          [false, true].map((legacy) async {
            final rows = await _playlistSvc.listMediaLinks(
              avatarId,
              playlist.id,
              legacy: legacy,
              visit: visit,
              fresh: fresh,
            );
            return rows.map(
              (row) => (playlist: playlist, row: row, legacy: legacy),
            );
          }),
        );
        for (final link in groups.expand((rows) => rows)) {
          final docId = link.row['mediaDocumentId'];
          final kind = link.row['type'] ?? link.row['mediaType'];
          if (docId is String && kind is String) {
            final type = AvatarMediaType.values
                .where((t) => t.name == kind)
                .firstOrNull;
            if (type != null) {
              (memberships[(avatarId, type, docId)] ??= []).add(link);
            }
          } else if (!link.legacy ||
              docId != null ||
              link.row['mediaId'] != null) {
            unresolved.add(link);
          }
        }
      }
      if (!_currentLoad(generation)) return;
      final candidates = await _mediaSvc.linkCandidates(
        avatarId,
        unresolved.map((link) => link.row),
      );
      for (final link in unresolved) {
        final target = PlaylistMediaLinks.resolve(
          candidates,
          link.row,
          link.row['id'] as String,
        );
        if (target != null) (memberships[target.identity] ??= []).add(link);
      }
      if (_currentLoad(generation)) {
        setState(() => _mediaToPlaylists = memberships);
      }
    } catch (error) {
      if (_currentLoad(generation)) _showGalleryLoadError(error);
    }
  }

  void _showGalleryLoadError(Object error) {
    final loc = context.read<LocalizationService>();
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(
          loc.t('avatars.details.error', params: {'msg': error.toString()}),
        ),
      ),
    );
  }

  List<AvatarMedia> get _filteredItems {
    var items = _items.where((it) {
      if (_mediaTab == 'images' && it.type != AvatarMediaType.image) {
        return false;
      }
      if (_mediaTab == 'videos' && it.type != AvatarMediaType.video) {
        return false;
      }
      if (_mediaTab == 'audio' && it.type != AvatarMediaType.audio) {
        return false;
      }
      if (_mediaTab == 'documents' && it.type != AvatarMediaType.document) {
        return false;
      }

      // Profile files stay reachable for their FAQs in either orientation.
      if (it.type != AvatarMediaType.audio && !_isProfileMedia(it)) {
        // Für Dokumente ohne aspectRatio: standardmäßig Portrait (9:16)
        // Für Bilder ohne aspectRatio: asynchron ermitteln (siehe unten)
        bool itemIsPortrait =
            it.isPortrait ||
            (it.aspectRatio == null && it.type == AvatarMediaType.document);
        bool itemIsLandscape =
            it.isLandscape ||
            it.aspectRatio == 1 ||
            (it.type == AvatarMediaType.video && it.aspectRatio == null);

        if (it.aspectRatio == null && it.type == AvatarMediaType.image) {
          // Prüfe Cache für bereits ermittelte Aspect Ratios
          final cachedAspectRatio = _imageAspectRatios[it.url];
          if (cachedAspectRatio != null) {
            itemIsPortrait = cachedAspectRatio < 1.0;
            itemIsLandscape = cachedAspectRatio >= 1.0;
          } else {
            // Asynchron Aspect Ratio ermitteln (lädt im Hintergrund)
            if (_usable(it)) _loadImageAspectRatio(it);
            // Default: Portrait für unbekannte Bilder (wird später korrigiert)
            itemIsPortrait = true;
            itemIsLandscape = false;
          }
        }

        if (_portrait && !itemIsPortrait) return false;
        if (!_portrait && !itemIsLandscape) return false;
      }

      // KI-Such-Filter
      if (_searchTerm.isNotEmpty) {
        // Verwende VisionService für intelligente Suche basierend auf Bildinhalten
        if (it.tags != null && it.tags!.isNotEmpty) {
          if (_visionSvc.matchesSearch(it.tags!, _searchTerm)) {
            return true;
          }
        }

        // Fallback: Suche in URL/Dateiname
        final term = _searchTerm.toLowerCase();
        if ((it.originalFileName ?? '').toLowerCase().contains(term) ||
            it.url.toLowerCase().contains(term)) {
          return true;
        }

        return false;
      }
      return true;
    }).toList();
    return items;
  }

  int get _totalPages {
    final count = _filteredItems.length;
    if (count == 0) return 1;
    return (count / _itemsPerPage).ceil();
  }

  List<AvatarMedia> get _pageItems {
    final filtered = _filteredItems;
    final start = _currentPage * _itemsPerPage;
    final end = (start + _itemsPerPage).clamp(0, filtered.length);
    if (start >= filtered.length) return [];
    return filtered.sublist(start, end);
  }

  /// Web-Helfer: konvertiert beliebige Bild-Bytes in ein sicheres JPEG-Format
  /// (HEIC & Co. werden abgefangen) – angelehnt an Hero-Image-Upload.
  Future<Uint8List?> _prepareWebImageBytes(Uint8List input) async {
    try {
      img.Image? decoded;
      try {
        decoded = img.decodeImage(input);
      } catch (_) {
        decoded = null;
      }

      if (decoded == null) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(
                context.read<LocalizationService>().t('gallery.cropFormat'),
              ),
            ),
          );
        }
        return null;
      }

      const int maxSize = 2048;
      img.Image resized = decoded;
      if (decoded.width > maxSize || decoded.height > maxSize) {
        resized = img.copyResize(
          decoded,
          width: decoded.width > decoded.height ? maxSize : null,
          height: decoded.height >= decoded.width ? maxSize : null,
        );
      }

      return Uint8List.fromList(img.encodeJpg(resized, quality: 95));
    } catch (e) {
      debugPrint('Fehler in _prepareWebImageBytes: $e');
      return input;
    }
  }

  Future<void> _pickImageFrom(ImageSource source, int generation) async {
    final x = await _picker.pickImage(source: source, imageQuality: 95);
    if (x == null || !_currentLoad(generation)) return;

    Uint8List bytes = await x.readAsBytes();
    if (!_currentLoad(generation)) return;
    if (kIsWeb) {
      final processed = await _prepareWebImageBytes(bytes);
      if (processed == null) return;
      bytes = processed;
    }

    if (!_currentLoad(generation)) return;
    final originalName = x.name.isNotEmpty ? x.name : p.basename(x.path);
    await _openCrop(bytes, p.extension(originalName), originalName);
  }

  Future<void> _showMediaSourceDialog(
    AvatarMediaType type,
    int generation,
  ) async {
    final image = type == AvatarMediaType.image;
    final loc = context.read<LocalizationService>();
    final source = await showDialog<ImageSource>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(
          image
              ? loc.t('avatars.details.chooseImageSourceTitle')
              : loc.t('gallery.source.videoTitle'),
        ),
        content: Text(loc.t('gallery.source.prompt')),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, ImageSource.camera),
            child: Text(
              "${loc.t('gallery.source.camera')} (1 ${loc.t('campaignShop.${type.name}')})",
              style: const TextStyle(color: AppColors.lightBlue),
            ),
          ),
          TextButton(
            onPressed: () => Navigator.pop(ctx, ImageSource.gallery),
            child: Text(
              loc.t('gallery.source.multiple'),
              style: const TextStyle(color: AppColors.lightBlue),
            ),
          ),
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: Text(
              loc.t('buttons.cancel'),
              style: const TextStyle(color: Colors.white54),
            ),
          ),
        ],
      ),
    );
    if (source == null || !_currentLoad(generation)) return;
    if (image) {
      if (source == ImageSource.camera) {
        await _pickImageFrom(source, generation);
      } else {
        await _pickMultipleImages(generation);
      }
    } else if (source == ImageSource.camera) {
      final video = await _picker.pickVideo(source: source);
      if (video != null && _currentLoad(generation)) {
        await _uploadAudioOrVideo(
          [(video, video.name)],
          type,
          generation,
          camera: true,
        );
      }
    } else {
      await _pickAudioOrVideo(type, generation);
    }
  }

  Future<void> _pickAudioOrVideo(AvatarMediaType type, int generation) async {
    final selection = await FilePicker.platform.pickFiles(
      type: type == AvatarMediaType.audio ? FileType.audio : FileType.video,
      allowMultiple: true,
      withData: kIsWeb,
    );
    if (selection == null || !_currentLoad(generation)) return;
    await _uploadAudioOrVideo(
      [for (final item in selection.files) (_pickedFile(item), item.name)],
      type,
      generation,
    );
  }

  XFile? _pickedFile(PlatformFile picked) {
    if (kIsWeb) {
      final bytes = picked.bytes;
      return bytes == null ? null : XFile.fromData(bytes, name: picked.name);
    }
    final path = picked.path;
    return path == null ? null : XFile(path, name: picked.name);
  }

  int _coverSlots(List<AudioCoverImage> covers) {
    var mask = 0;
    for (final cover in covers) {
      if (cover.index >= 0 && cover.index < 5) mask |= 1 << cover.index;
    }
    return mask;
  }

  Widget _buildAudioCoverButton(AvatarMedia media) {
    final key = (media.documentId, media.url);
    final generation = _loadGeneration;
    final visit = AvatarSectionSession.lookup(media.avatarId);
    final source = ['audio', media.id, 'cover-slots', media.url];
    Future<int> fetch() async =>
        _coverSlots(await AudioCoverService().getCoverImages(media));
    final known = media.coverImages;
    final covers = known != null
        ? null
        : _coverLoads.putIfAbsent(
            key,
            () =>
                visit?.value(
                  ('covers', key),
                  () => visit.preview<int>(
                    source,
                    fetch,
                    maxAge: const Duration(minutes: 2),
                  ),
                ) ??
                fetch(),
          );
    return FutureBuilder<int?>(
      key: ValueKey((generation, key)),
      future: covers,
      builder: (context, snapshot) {
        final mask = known != null ? _coverSlots(known) : snapshot.data ?? 0;
        return AudioCoverIconStack(
          coverSlots: List.generate(5, (index) => (mask & (1 << index)) != 0),
          onTap: () async {
            if (!_currentLoad(generation) ||
                !context.mounted ||
                !_usable(media)) {
              return;
            }
            await showDialog<void>(
              context: context,
              builder: (_) => _guardEditor(
                media,
                AudioCoverImagesOverlay(
                  audioMedia: media,
                  onImagesChanged: (updated) {
                    if (!_currentLoad(generation) || !_usable(media)) return;
                    final index = _items.indexWhere(
                      (item) => item.isSameItem(media) && item.url == media.url,
                    );
                    if (index < 0) return;
                    setState(() {
                      final images = List<AudioCoverImage>.of(updated);
                      _items[index] = _items[index].withCovers(images);
                      final mask = _coverSlots(images);
                      _coverLoads[key] = Future.value(mask);
                      unawaited(visit?.storePreview(source, mask));
                      visit?.invalidateValue(('covers', key));
                    });
                  },
                ),
              ),
            );
          },
        );
      },
    );
  }

  /// Multi-Upload: Mehrere Bilder auf einmal auswählen
  Future<void> _pickMultipleImages(int generation) async {
    // Web: FilePicker + Bytes → interaktives Cropping (9:16 oder 16:9) wie Hero-Image
    if (kIsWeb) {
      final result = await FilePicker.platform.pickFiles(
        type: FileType.image,
        allowMultiple: true,
        withData: true,
      );

      if (result == null || result.files.isEmpty) return;

      for (int i = 0; i < result.files.length; i++) {
        if (!_currentLoad(generation)) return;
        final file = result.files[i];
        final bytes = file.bytes;
        if (bytes == null) continue;

        final processed = await _prepareWebImageBytes(bytes);
        if (processed == null) continue;

        final name = file.name.isNotEmpty ? file.name : 'image_$i.jpg';
        final ext = p.extension(name).isNotEmpty ? p.extension(name) : '.jpg';

        if (!_currentLoad(generation)) return;
        await _openCrop(processed, ext, name);
      }
      return;
    }

    // Mobile/Desktop: bestehender Multi-Upload mit Queue
    final List<XFile> images = await _picker.pickMultiImage();
    if (images.isEmpty || !_currentLoad(generation)) return;

    _isUploadingNotifier.value = true;
    _uploadProgressNotifier.value = 0;
    await _processUploadQueue(images, generation);
  }

  /// Verarbeitet die Upload-Queue
  Future<void> _processUploadQueue(List<XFile> files, int generation) async {
    final loc = context.read<LocalizationService>();
    final title = loc.t('avatars.details.uploadImagesTitle');
    _uploadStatusNotifier.value = title;
    var uploaded = 0;
    for (var i = 0; i < files.length && _currentLoad(generation); i++) {
      final source = files[i];
      _uploadStatusNotifier.value = '${i + 1}/${files.length} · $title';
      final ratio = await _calculateAspectRatio(File(source.path));
      final saved = await _persistGalleryFile(
        source,
        AvatarMediaType.image,
        generation,
        fallbackName: p.basename(source.path),
        imageExtension: p.extension(source.path).toLowerCase(),
        imageAspect: ratio,
        onProgress: (progress) {
          _uploadProgressNotifier.value = ((i + progress) / files.length * 100)
              .round();
        },
      );
      if (saved != null && _currentLoad(generation)) {
        _rememberUpload(saved);
        uploaded++;
      }
    }
    if (mounted && uploaded > 0 && _currentLoad(generation)) {
      ScaffoldMessenger.of(context).showSnackBar(
        buildSuccessSnackBar(
          loc.t('gallery.imagesUploaded', params: {'count': '$uploaded'}),
        ),
      );
    }
  }

  Future<List<String>?> _nativeImageTags(String path, int generation) async {
    try {
      final tags = await _visionSvc.analyzeImage(
        path,
        current: () => _currentLoad(generation) && _galleryUid != null,
      );
      return tags.isEmpty ? null : tags;
    } catch (_) {
      return null;
    }
  }

  Future<void> _openCrop(
    Uint8List imageBytes,
    String ext,
    String originalFileName,
  ) async {
    if (_cropPending || _galleryUid == null || !_currentLoad(_loadGeneration)) {
      return;
    }
    double currentAspect = _cropAspect;
    final cropController =
        cyi.CropController(); // Neuer Controller für jeden Dialog
    bool isCropping = false;
    final generation = _loadGeneration;
    var saving = false;
    Future<void> saveCrop(
      BuildContext ctx,
      StateSetter update,
      Uint8List bytes,
    ) async {
      if (saving) return;
      saving = true;
      try {
        if (!_currentLoad(generation)) return;
        _cropAspect = currentAspect;
        final saved = await _uploadImage(
          bytes,
          ext,
          originalFileName,
          currentAspect,
          generation,
        );
        if (saved &&
            _currentLoad(generation) &&
            ctx.mounted &&
            ModalRoute.isCurrentOf(ctx) == true) {
          Navigator.pop(ctx);
        }
      } catch (_) {
        if (_currentLoad(generation)) _showUnavailableUpload();
      } finally {
        saving = false;
        if (ctx.mounted) update(() => isCropping = false);
      }
    }

    final route = DialogRoute<void>(
      context: context,
      barrierDismissible: false, // Nicht während Upload schließbar
      builder: (ctx) {
        if (!_currentLoad(generation)) return const SizedBox.shrink();
        final loc = ctx.watch<LocalizationService>();
        return StatefulBuilder(
          builder: (ctx, setLocal) => AlertDialog(
            contentPadding: EdgeInsets.zero,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(12),
              side: const BorderSide(color: AppColors.magenta, width: 3),
            ),
            content: SizedBox(
              width: 480,
              height: 560,
              child: Stack(
                children: [
                  Column(
                    children: [
                      Padding(
                        padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
                        child: Row(
                          children: [
                            const Icon(Icons.crop, color: Colors.white70),
                            const SizedBox(width: 8),
                            InkWell(
                              onTap: isCropping
                                  ? null
                                  : () =>
                                        setLocal(() => currentAspect = 9 / 16),
                              borderRadius: BorderRadius.circular(8),
                              child: Container(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 16,
                                  vertical: 8,
                                ),
                                decoration: BoxDecoration(
                                  gradient: currentAspect == 9 / 16
                                      ? const LinearGradient(
                                          colors: [
                                            Color(0xFFE91E63),
                                            AppColors.lightBlue,
                                            Color(0xFF00E5FF),
                                          ],
                                        )
                                      : null,
                                  borderRadius: BorderRadius.circular(8),
                                  border: Border.all(
                                    color: Colors.white24,
                                    width: 2,
                                  ),
                                ),
                                child: Text(
                                  '9:16',
                                  style: TextStyle(
                                    color: currentAspect == 9 / 16
                                        ? Colors.white
                                        : Colors.white70,
                                  ),
                                ),
                              ),
                            ),
                            const SizedBox(width: 8),
                            InkWell(
                              onTap: isCropping
                                  ? null
                                  : () =>
                                        setLocal(() => currentAspect = 16 / 9),
                              borderRadius: BorderRadius.circular(8),
                              child: Container(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 16,
                                  vertical: 8,
                                ),
                                decoration: BoxDecoration(
                                  gradient: currentAspect == 16 / 9
                                      ? const LinearGradient(
                                          colors: [
                                            Color(0xFFE91E63),
                                            AppColors.lightBlue,
                                            Color(0xFF00E5FF),
                                          ],
                                        )
                                      : null,
                                  borderRadius: BorderRadius.circular(8),
                                  border: Border.all(
                                    color: Colors.white24,
                                    width: 2,
                                  ),
                                ),
                                child: Text(
                                  '16:9',
                                  style: TextStyle(
                                    color: currentAspect == 16 / 9
                                        ? Colors.white
                                        : Colors.white70,
                                  ),
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                      Expanded(
                        child: cyi.Crop(
                          key: ValueKey(currentAspect),
                          controller: cropController,
                          image: imageBytes,
                          aspectRatio: currentAspect,
                          withCircleUi: false,
                          onCropped: (cropResult) async {
                            if (!ctx.mounted ||
                                !_currentLoad(generation) ||
                                ModalRoute.isCurrentOf(ctx) != true) {
                              return;
                            }
                            if (cropResult is cyi.CropSuccess) {
                              await saveCrop(
                                ctx,
                                setLocal,
                                cropResult.croppedImage,
                              );
                            } else {
                              setLocal(() => isCropping = false);
                            }
                          },
                        ),
                      ),
                      Padding(
                        padding: const EdgeInsets.fromLTRB(16, 12, 16, 16),
                        child: Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            // Abbrechen (light grey)
                            MouseRegion(
                              cursor: SystemMouseCursors.click,
                              child: TextButton(
                                onPressed: isCropping
                                    ? null
                                    : () => Navigator.pop(ctx),
                                style: TextButton.styleFrom(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 8,
                                    vertical: 12,
                                  ),
                                ),
                                child: Text(
                                  loc.t('buttons.cancel'),
                                  style: TextStyle(
                                    color: isCropping
                                        ? Colors.grey.shade600
                                        : Colors.grey.shade400,
                                    fontSize: 14,
                                  ),
                                ),
                              ),
                            ),
                            // Zuschneiden (white button + GMBC text when enabled)
                            TextButton(
                              onPressed: isCropping
                                  ? null
                                  : () {
                                      if (isCropping ||
                                          !_currentLoad(generation)) {
                                        return;
                                      }
                                      setLocal(() => isCropping = true);
                                      try {
                                        cropController.crop();
                                      } catch (_) {
                                        unawaited(
                                          saveCrop(ctx, setLocal, imageBytes),
                                        );
                                      }
                                    },
                              style: TextButton.styleFrom(
                                backgroundColor: isCropping
                                    ? Colors.transparent
                                    : Colors.white,
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 24,
                                  vertical: 12,
                                ),
                                shape: RoundedRectangleBorder(
                                  borderRadius: BorderRadius.circular(8),
                                ),
                              ),
                              child: ShaderMask(
                                shaderCallback: (bounds) =>
                                    const LinearGradient(
                                      colors: [
                                        Color(0xFFE91E63),
                                        AppColors.lightBlue,
                                        Color(0xFF00E5FF),
                                      ],
                                    ).createShader(bounds),
                                child: Text(
                                  loc.t('avatars.details.cropImage'),
                                  style: TextStyle(
                                    color: isCropping
                                        ? Colors.white30
                                        : Colors.white,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                  // Loading Overlay
                  if (isCropping)
                    Container(
                      color: Colors.black87,
                      child: Center(
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            const CircularProgressIndicator(
                              color: AppColors.lightBlue,
                            ),
                            const SizedBox(height: 16),
                            Text(
                              loc.t('gallery.uploadImage'),
                              style: const TextStyle(color: Colors.white),
                            ),
                          ],
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
        );
      },
    );
    _cropPending = true;
    _cropRoute = route;
    try {
      await Navigator.of(context, rootNavigator: true).push(route);
    } finally {
      if (identical(_cropRoute, route)) {
        _cropRoute = null;
        _cropPending = false;
      }
    }
  }

  Future<bool> _uploadImage(
    Uint8List bytes,
    String ext,
    String originalName,
    double ratio,
    int generation,
  ) async {
    final safeExt = GalleryMediaUpload.croppedImageExtension(bytes, ext);
    final name = originalName.isEmpty ? 'image$safeExt' : originalName;
    Directory? temporary;
    try {
      late final XFile source;
      if (kIsWeb) {
        source = XFile.fromData(bytes, name: name);
      } else {
        // Native Vision requires a file; keep this private copy through retries.
        final dir = await getTemporaryDirectory();
        temporary = await dir.createTemp('gallery-crop-');
        final file = File(p.join(temporary.path, 'crop$safeExt'));
        await file.writeAsBytes(bytes, flush: true);
        if (!_currentLoad(generation)) return false;
        source = XFile(file.path);
      }
      final media = await _persistGalleryFile(
        source,
        AvatarMediaType.image,
        generation,
        fallbackName: name,
        originalName: name,
        imageExtension: safeExt,
        imageAspect: ratio,
        attachment: !kIsWeb,
      );
      if (!mounted || media == null || !_currentLoad(generation)) return false;
      _rememberUpload(media);
      _imageAspectRatios[media.url] = ratio;
      final tags = media.tags;
      final loc = context.read<LocalizationService>();
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            tags != null
                ? loc.t(
                    'gallery.imageTagged',
                    params: {'count': '${tags.length}'},
                  )
                : loc.t('gallery.imageUploaded'),
          ),
        ),
      );
      return true;
    } finally {
      if (temporary != null) {
        try {
          await temporary.delete(recursive: true);
        } on FileSystemException {
          // The OS also cleans its temporary directory.
        }
      }
    }
  }

  /// Single camera capture and selected files share the same identity, metadata
  /// and commit. Only a gallery batch waits for background posters.
  Future<void> _uploadAudioOrVideo(
    List<(XFile?, String)> files,
    AvatarMediaType type,
    int generation, {
    bool camera = false,
  }) async {
    if (files.isEmpty || !_currentLoad(generation)) return;
    final audio = type == AvatarMediaType.audio;
    final loc = context.read<LocalizationService>();
    final saved = <AvatarMedia>[];
    _isUploadingNotifier.value = true;
    _uploadProgressNotifier.value = 0;
    _uploadStatusNotifier.value = audio
        ? loc.t('avatars.details.uploadAudioTitle')
        : loc.t('avatars.details.uploadVideosTitle');
    for (var i = 0; i < files.length && _currentLoad(generation); i++) {
      final (file, name) = files[i];
      if (file == null) {
        _showUnavailableUpload();
        continue;
      }
      if (audio) {
        _uploadStatusNotifier.value =
            "${i + 1}/${files.length} · ${loc.t('avatars.details.uploadAudioTitle')}";
      }
      final media = await _persistGalleryFile(
        file,
        type,
        generation,
        fallbackName: audio ? 'audio_$i.mp3' : 'video_$i.mp4',
        originalName: name.isEmpty ? null : name,
        attachment: camera,
        onProgress: (progress) {
          _uploadProgressNotifier.value = ((i + progress) / files.length * 100)
              .toInt();
          if (!audio) {
            _uploadStatusNotifier.value =
                "${i + 1}/${files.length} · ${loc.t('avatars.details.uploadVideosTitle')} ${(progress * 100).toInt()}%";
          }
        },
      );
      if (media != null && _currentLoad(generation)) {
        saved.add(media);
        _rememberUpload(media);
      }
    }
    if (saved.isEmpty || !_currentLoad(generation)) return;
    if (!camera) {
      _uploadProgressNotifier.value = 100;
      _uploadStatusNotifier.value = loc.t('creatorAd.processing');
      await _waitForUploadedThumbs(
        saved,
        generation,
        Duration(seconds: audio ? 15 : 30),
      );
    }
    if (!mounted || !_currentLoad(generation)) return;
    ScaffoldMessenger.of(context).showSnackBar(
      buildSuccessSnackBar(
        audio
            ? loc.t(
                'avatars.details.audioUploadedMulti',
                params: {'count': '${saved.length}'},
              )
            : loc.t(
                'gallery.videosUploaded',
                params: {'count': '${saved.length}'},
              ),
      ),
    );
  }

  Future<double?> _videoAspectRatio(XFile source) async {
    // Use the picked browser Blob when available; it is already local.
    final path = Uri.tryParse(source.path);
    if (kIsWeb && path?.scheme != 'blob') return null;
    final controller = kIsWeb
        ? VideoPlayerController.networkUrl(path!)
        : VideoPlayerController.file(File(source.path));
    try {
      await controller.initialize().timeout(const Duration(seconds: 15));
      final ratio = controller.value.aspectRatio;
      return ratio.isFinite && ratio > 0 ? ratio : null;
    } catch (_) {
      // The poster function fills missing dimensions after the upload.
      return null;
    } finally {
      await controller.dispose();
    }
  }

  Future<Duration?> _localTrackDuration(XFile file) async {
    final player = probe.AudioPlayer(
      handleInterruptions: false,
      handleAudioSessionActivation: false,
    );
    try {
      return await (kIsWeb
              ? player.setUrl(file.path)
              : player.setFilePath(file.path))
          .timeout(const Duration(seconds: 4));
    } catch (_) {
      // Some local players cannot read the container. The server checks its original.
      return null;
    } finally {
      await player.dispose();
    }
  }

  void _rememberUpload(AvatarMedia media) {
    _storage?.fileChanged(media, media.url);
    // A live snapshot may already contain this item, including its first poster.
    if (_items.any(media.isSameItem)) return;
    final index = _items.indexWhere(
      (item) => item.type == media.type && item.createdAt < media.createdAt,
    );
    setState(() => _items.insert(index < 0 ? _items.length : index, media));
  }

  void _showUnavailableUpload() {
    ScaffoldMessenger.of(context).showSnackBar(
      buildErrorSnackBar(
        context.read<LocalizationService>().t('errorUploadFailed'),
      ),
    );
  }

  Future<void> _waitForUploadedThumbs(
    List<AvatarMedia> media,
    int generation,
    Duration timeout,
  ) async {
    final collection = _mediaSvc.collection(
      media.first.avatarId,
      media.first.type,
    );
    await Future.wait(
      media.map((item) async {
        if (_items.any(
          (current) =>
              current.isSameItem(item) && (current.thumbUrl ?? '').isNotEmpty,
        ))
          return;
        final done = Completer<void>();
        void finish() {
          if (!done.isCompleted) done.complete();
        }

        final listener = collection.doc(item.documentId).snapshots().listen((
          snapshot,
        ) {
          final data = snapshot.data();
          if (data == null && snapshot.metadata.isFromCache) return;
          if (!_currentLoad(generation) || data == null) {
            finish();
            return;
          }
          if ((data['thumbUrl'] as String? ?? '').isEmpty) return;
          final index = _items.indexWhere(item.isSameItem);
          if (index >= 0 && _items[index].url == data['url']) {
            setState(
              () => _items[index] = AvatarMedia.fromMap({
                ..._items[index].toMap(),
                'thumbUrl': data['thumbUrl'],
                if (data['aspectRatio'] != null)
                  'aspectRatio': data['aspectRatio'],
              }, documentId: item.documentId),
            );
          }
          finish();
        }, onError: (Object _) => finish());
        try {
          await done.future.timeout(timeout, onTimeout: () {});
        } finally {
          await listener.cancel();
        }
      }),
    );
  }

  /// Audio abspielen / pausieren
  Future<void> _toggleAudioPlayback(AvatarMedia media) async {
    if (_audioBusy || !_usable(media)) return;
    final generation = _loadGeneration;
    _audioBusy = true;
    try {
      // Wenn dasselbe Audio bereits spielt → Pause
      if (_playingAudioUrl == media.url && _audioPlayer != null) {
        await _audioPlayer!.pause();
        if (_currentLoad(generation)) setState(() => _playingAudioUrl = null);
        return;
      }

      // Wenn dasselbe Audio pausiert ist → Resume (nur wenn kein anderes Audio!)
      if (_playingAudioUrl == null &&
          _audioPlayer != null &&
          _currentAudioUrl == media.url &&
          (_audioCurrentTime[media.url]?.inMilliseconds ?? 0) > 0) {
        try {
          await _audioPlayer!.resume();
          if (_currentLoad(generation) && _usable(media)) {
            setState(() => _playingAudioUrl = media.url);
          }
          return;
        } catch (e) {
          // Fallback: Neuen Player erstellen
        }
      }

      // Anderes Audio oder erstes Mal → Stop aktuelles und starte neues
      // WICHTIG: Listener canceln bevor Player disposed wird!
      await _positionSubscription?.cancel();
      await _completeSubscription?.cancel();
      await _durationSubscription?.cancel();

      if (_audioPlayer != null) {
        try {
          await _audioPlayer!.stop();
          await _audioPlayer!.dispose();
          _audioPlayer = null;
        } catch (_) {}
      }

      if (!mounted || ModalRoute.isCurrentOf(context) != true) return;
      _audioPlayer = AudioPlayer();
      await _audioPlayer!.setReleaseMode(ReleaseMode.stop);
      if (!mounted ||
          _audioPlayer == null ||
          !_currentLoad(generation) ||
          !_usable(media) ||
          ModalRoute.isCurrentOf(context) != true) {
        return;
      }

      // Speichere aktuelle URL
      _currentAudioUrl = media.url;

      // Listener für Fortschritt (mit StreamSubscription speichern!)
      _positionSubscription = _audioPlayer!.onPositionChanged.listen((
        position,
      ) {
        if (mounted) {
          setState(() {
            _audioCurrentTime[media.url] = position;
            final total = _audioTotalTime[media.url];
            if (total != null && total.inMilliseconds > 0) {
              _audioProgress[media.url] =
                  position.inMilliseconds / total.inMilliseconds;
            }
          });
        }
      });

      // Listener für Ende (mit StreamSubscription speichern!)
      _completeSubscription = _audioPlayer!.onPlayerComplete.listen((_) {
        if (mounted) {
          setState(() {
            _playingAudioUrl = null;
            _currentAudioUrl = null;
            _audioProgress[media.url] = 0.0;
            _audioCurrentTime[media.url] = Duration.zero;
          });
        }
      });

      // Listener für Dauer (mit StreamSubscription speichern!)
      _durationSubscription = _audioPlayer!.onDurationChanged.listen((
        duration,
      ) {
        if (mounted) {
          setState(() => _audioTotalTime[media.url] = duration);
        }
      });

      try {
        // Wenn vorher komplett abgespielt war → sauber neu starten
        final ct = _audioCurrentTime[media.url];
        final tt = _audioTotalTime[media.url];
        final wasCompleted =
            ct != null &&
            tt != null &&
            tt.inMilliseconds > 0 &&
            ct.inMilliseconds >= tt.inMilliseconds;
        if (wasCompleted) {
          try {
            await _audioPlayer!.stop();
          } catch (_) {}
        }
        if (!_currentLoad(generation) || !_usable(media)) return;
        await _audioPlayer!.play(UrlSource(media.url));
        if (_currentLoad(generation) && _usable(media)) {
          setState(() => _playingAudioUrl = media.url);
        }
      } catch (e) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(
                "${context.read<LocalizationService>().t('moments.playbackFailed')} $e",
              ),
            ),
          );
        }
      }
    } finally {
      _audioBusy = false;
    }
  }

  /// Audio von Anfang an starten
  Future<void> _restartAudio(AvatarMedia media) async {
    if (_audioBusy || !_usable(media)) return;
    final generation = _loadGeneration;
    if (_audioPlayer == null || _currentAudioUrl != media.url) {
      await _toggleAudioPlayback(media);
      return;
    }
    _audioBusy = true;
    try {
      try {
        await _audioPlayer!.stop();
      } catch (_) {}
      if (!_currentLoad(generation) || !_usable(media)) return;
      setState(() {
        _audioProgress[media.url] = 0.0;
        _audioCurrentTime[media.url] = Duration.zero;
        _playingAudioUrl = null;
        _currentAudioUrl = media.url;
      });
      await _audioPlayer!
          .seek(Duration.zero)
          .timeout(const Duration(seconds: 5));
      if (!_currentLoad(generation) || !_usable(media)) return;
      await _audioPlayer!.play(UrlSource(media.url));
      if (_currentLoad(generation) && _usable(media)) {
        setState(() => _playingAudioUrl = media.url);
      }
    } catch (_) {
      // Ignorieren; UI bleibt stabil
    } finally {
      _audioBusy = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final loc = context.watch<LocalizationService>();
    if (widget._uploadAvatar != null) return _uploadPicker(loc);
    final usageVisit = AvatarSectionSession.lookup(_effectiveAvatarId);
    return Scaffold(
      appBar: AppBar(
        title: Text(loc.t('gallery.title')),
        leading: IconButton(
          icon: const Icon(Icons.arrow_back, color: Colors.white),
          onPressed: () => HomeNavigationScreenState.returnToAvatars(context),
        ),
        actions: [
          IconButton(
            icon: const Icon(Icons.album_outlined),
            tooltip: loc.t('ghost.submit'),
            onPressed: !_filteredItems.any(_usable)
                ? null
                : () => openGhostSubmission(
                    context,
                    _effectiveAvatarId,
                    _filteredItems.where(_usable).toList(),
                  ),
          ),
          IconButton(
            tooltip: loc.t('circles.name'),
            icon: const Icon(Icons.trip_origin),
            onPressed: _effectiveAvatarId.isEmpty
                ? null
                : () {
                    final id = _effectiveAvatarId;
                    Navigator.push(
                      context,
                      MaterialPageRoute<void>(
                        builder: (_) => AccountSessionView(
                          ownerAvatarId: id,
                          child: CirclesScreen(avatarId: id, manage: true),
                        ),
                      ),
                    );
                  },
          ),
          IconButton(
            tooltip: loc.t('gallery.bundle.bundles'),
            icon: const Icon(Icons.library_music_outlined),
            onPressed: _loading || _effectiveAvatarId.isEmpty
                ? null
                : () => Navigator.of(context).push(
                    MaterialPageRoute<void>(
                      builder: (_) => AvatarBundleEditor(
                        service: AvatarBundleService(_effectiveAvatarId),
                      ),
                    ),
                  ),
          ),
          IconButton(
            tooltip: loc.t('gallery.globalPrices'),
            onPressed: _loading || _effectiveAvatarId.isEmpty
                ? null
                : _openGlobalPriceDialog,
            icon: ShaderMask(
              shaderCallback: (bounds) => const LinearGradient(
                colors: [AppColors.magenta, AppColors.lightBlue],
              ).createShader(bounds),
              child: const Icon(
                Icons.sell_outlined,
                color: Colors.white,
                size: 21.4,
              ),
            ),
          ),
          IconButton(
            tooltip: loc.t('gallery.updateTags'),
            onPressed: _taggingGeneration == _loadGeneration
                ? null
                : _updateExistingImageTags,
            icon: ShaderMask(
              shaderCallback: (bounds) => const LinearGradient(
                colors: [AppColors.magenta, AppColors.lightBlue],
              ).createShader(bounds),
              child: const Icon(
                Icons.auto_awesome,
                color: Colors.white,
                size: 21.4,
              ),
            ),
          ),
          IconButton(
            tooltip: loc.t('avatars.refreshTooltip'),
            onPressed: _refreshGallery,
            icon: ShaderMask(
              shaderCallback: (bounds) => const LinearGradient(
                colors: [AppColors.magenta, AppColors.lightBlue],
              ).createShader(bounds),
              child: const Icon(
                Icons.refresh_outlined,
                color: Colors.white,
                size: 21.4,
              ),
            ),
          ),
        ],
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(35),
          child: Stack(
            children: [
              // Hintergrund: quasi black
              Container(height: 35, color: const Color(0xFF0D0D0D)),
              // Weißes Overlay #ffffff15
              Positioned.fill(child: Container(color: const Color(0x15FFFFFF))),
              // Inhalt
              Container(
                height: 35,
                padding: EdgeInsets.zero,
                child: Row(
                  children: [
                    _buildTopTabAppbarBtn('images', Icons.image_outlined),
                    _buildTopTabAppbarBtn('videos', Icons.videocam_outlined),
                    _buildTopTabAppbarBtn(
                      'documents',
                      Icons.description_outlined,
                    ),
                    _buildTopTabAppbarBtn('audio', Icons.audiotrack),
                    // Upload-Button
                    Padding(
                      padding: const EdgeInsets.only(left: 8),
                      child: SizedBox(
                        height: 35,
                        child: TextButton(
                          onPressed:
                              _pickingUpload || _effectiveAvatarId.isEmpty
                              ? null
                              : _showUploadDialog,
                          style: ButtonStyle(
                            padding: const WidgetStatePropertyAll(
                              EdgeInsets.zero,
                            ),
                            minimumSize: const WidgetStatePropertyAll(
                              Size(40, 35),
                            ),
                          ),
                          child: Container(
                            height: double.infinity,
                            decoration: const BoxDecoration(
                              gradient: LinearGradient(
                                colors: [
                                  AppColors.magenta,
                                  AppColors.lightBlue,
                                ],
                              ),
                            ),
                            padding: const EdgeInsets.symmetric(horizontal: 8),
                            child: const Icon(
                              Icons.file_upload,
                              size: 18,
                              color: Colors.white,
                            ),
                          ),
                        ),
                      ),
                    ),
                    Expanded(
                      child: usageVisit?.hasLiveOwner == true
                          ? GalleryStorageUsage(
                              key: ObjectKey(usageVisit),
                              visit: usageVisit!,
                            )
                          : const SizedBox.shrink(),
                    ),
                    // Portrait/Landscape Toggle (ausgeblendet bei Audio)
                    if (_mediaTab != 'audio')
                      SizedBox(
                        height: 35,
                        child: TextButton(
                          onPressed: () => setState(() {
                            _portrait = !_portrait;
                            AvatarSectionSession.lookup(
                              _effectiveAvatarId,
                            )?.galleryPortrait = _portrait;
                          }),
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
                      ),
                    // Orientierungs-Button wird unten angezeigt
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
      body: Column(
        children: [
          // Info-Text/Suchfeld (centered) + Lupe (fixed right) ODER Delete-Buttons
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 20, 16, 16),
            child: SizedBox(
              height: 40,
              child: _isDeleteMode && _selectedMediaIds.isNotEmpty
                  ? LayoutBuilder(
                      builder: (ctx, cons) {
                        final labels = ctx.watch<LocalizationService>();
                        final cancel = labels.t('buttons.cancel'),
                            remove = labels.t('common.deleteForever');
                        double measureTextWidth(String text, TextStyle style) {
                          final tp = TextPainter(
                            text: TextSpan(text: text, style: style),
                            maxLines: 1,
                            textScaler: MediaQuery.of(ctx).textScaler,
                            textDirection: TextDirection.ltr,
                          )..layout();
                          return tp.width;
                        }

                        final TextStyle cancelStyle = TextStyle(
                          color: Colors.grey.shade300,
                          fontSize: 14,
                        );
                        const TextStyle deleteStyle = TextStyle(
                          color: Colors.white,
                          fontSize: 14,
                          fontWeight: FontWeight.w600,
                        );

                        final double cancelWidth =
                            measureTextWidth(cancel, cancelStyle) +
                            16; // padding h=8*2
                        final double deleteWidth =
                            measureTextWidth(remove, deleteStyle) +
                            40; // padding h=20*2
                        final bool compact =
                            (cancelWidth + deleteWidth) > cons.maxWidth;

                        final Widget cancelBtn = compact
                            ? IconButton(
                                tooltip: cancel,
                                onPressed: () {
                                  setState(() {
                                    _isDeleteMode = false;
                                    _selectedMediaIds.clear();
                                  });
                                },
                                icon: Icon(
                                  Icons.close,
                                  color: Colors.grey.shade300,
                                ),
                              )
                            : MouseRegion(
                                cursor: SystemMouseCursors.click,
                                child: TextButton(
                                  onPressed: () {
                                    setState(() {
                                      _isDeleteMode = false;
                                      _selectedMediaIds.clear();
                                    });
                                  },
                                  style: TextButton.styleFrom(
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 8,
                                    ),
                                  ),
                                  child: Text(cancel, style: cancelStyle),
                                ),
                              );

                        final Widget deleteBtn = TextButton(
                          onPressed: _deleteDialogOpen
                              ? null
                              : _confirmDeleteSelected,
                          style: TextButton.styleFrom(
                            backgroundColor: Colors.white,
                            padding: const EdgeInsets.symmetric(
                              horizontal: 20,
                              vertical: 12,
                            ),
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(8),
                            ),
                          ),
                          child: ShaderMask(
                            shaderCallback: (bounds) => const LinearGradient(
                              colors: [
                                Color(0xFFE91E63),
                                AppColors.lightBlue,
                                Color(0xFF00E5FF),
                              ],
                            ).createShader(bounds),
                            child: Text(
                              remove,
                              style: const TextStyle(
                                color: Colors.white,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ),
                        );

                        return Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [cancelBtn, deleteBtn],
                        );
                      },
                    )
                  : Stack(
                      children: [
                        // Zentrierter Inhalt (Infotext ODER Suchfeld)
                        Center(
                          child: !_showSearch
                              ? Text(
                                  loc.t('gallery.playlistHint'),
                                  style: TextStyle(
                                    color: Colors.white.withValues(alpha: 0.85),
                                    fontSize: 12,
                                  ),
                                )
                              : ConstrainedBox(
                                  constraints: const BoxConstraints(
                                    maxWidth: 400,
                                  ),
                                  child: TextField(
                                    controller: _searchController,
                                    autofocus: true,
                                    textAlign: TextAlign.center,
                                    style: const TextStyle(
                                      color: Colors.white,
                                      fontSize: 13,
                                    ),
                                    cursorColor: Colors.white,
                                    decoration: InputDecoration(
                                      hintText: loc.t('gallery.searchMedia'),
                                      hintStyle: TextStyle(
                                        color: Colors.white.withValues(
                                          alpha: 0.4,
                                        ),
                                        fontSize: 13,
                                      ),
                                      contentPadding:
                                          const EdgeInsets.symmetric(
                                            horizontal: 12,
                                            vertical: 10,
                                          ),
                                      enabledBorder: OutlineInputBorder(
                                        borderRadius: BorderRadius.circular(6),
                                        borderSide: BorderSide(
                                          color: Colors.white.withValues(
                                            alpha: 0.6,
                                          ),
                                          width: 1,
                                        ),
                                      ),
                                      focusedBorder: OutlineInputBorder(
                                        borderRadius: BorderRadius.circular(6),
                                        borderSide: const BorderSide(
                                          color: Colors.white,
                                          width: 1,
                                        ),
                                      ),
                                      hoverColor: Colors.transparent,
                                      fillColor: Colors.transparent,
                                      isDense: true,
                                    ),
                                    onChanged: (val) {
                                      setState(() {
                                        _searchTerm = val.toLowerCase();
                                      });
                                    },
                                  ),
                                ),
                        ),
                        // Lupe - IMMER rechts (fixed position)
                        Positioned(
                          right: 0,
                          top: 0,
                          bottom: 0,
                          child: Center(
                            child: InkWell(
                              onTap: _items.isEmpty
                                  ? null
                                  : () {
                                      setState(() {
                                        _showSearch = !_showSearch;
                                        if (!_showSearch) {
                                          _searchController.clear();
                                          _searchTerm = '';
                                        }
                                      });
                                    },
                              child: Padding(
                                padding: const EdgeInsets.all(8),
                                child: _showSearch
                                    ? ShaderMask(
                                        shaderCallback: (bounds) =>
                                            const LinearGradient(
                                              colors: [
                                                AppColors.magenta,
                                                AppColors.lightBlue,
                                              ],
                                            ).createShader(bounds),
                                        child: const Icon(
                                          Icons.search,
                                          size: 18,
                                          color: Colors.white,
                                        ),
                                      )
                                    : Icon(
                                        Icons.search,
                                        size: 18,
                                        color: _items.isEmpty
                                            ? Colors.grey.shade700
                                            : Colors.grey.shade500,
                                      ),
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
            ),
          ),

          // Upload-Fortschrittsanzeige (ValueListenableBuilder verhindert Flackern)
          ValueListenableBuilder<bool>(
            valueListenable: _isUploadingNotifier,
            builder: (context, isUploading, child) {
              if (!isUploading) return const SizedBox.shrink();

              return Container(
                margin: const EdgeInsets.symmetric(horizontal: 16),
                padding: const EdgeInsets.all(16),
                decoration: BoxDecoration(
                  color: Colors.white.withValues(alpha: 0.1),
                  borderRadius: BorderRadius.circular(8),
                ),
                child: ValueListenableBuilder<String>(
                  valueListenable: _uploadStatusNotifier,
                  builder: (ctx, uploadStatus, _) {
                    final processing =
                        uploadStatus == loc.t('creatorAd.processing');
                    return ValueListenableBuilder<int>(
                      valueListenable: _uploadProgressNotifier,
                      builder: (ctx, uploadProgress, _) {
                        return Column(
                          children: [
                            processing
                                ? TweenAnimationBuilder<double>(
                                    key: ValueKey(_animationCycle),
                                    tween: Tween(begin: 0.0, end: 1.0),
                                    duration: const Duration(
                                      milliseconds: 1500,
                                    ),
                                    builder: (context, value, child) {
                                      // Alternierende Farben
                                      final isReverse =
                                          _animationCycle % 2 == 1;
                                      final waveColors = isReverse
                                          ? [
                                              AppColors.lightBlue,
                                              AppColors.magenta,
                                              AppColors.lightBlue,
                                            ]
                                          : [
                                              AppColors.magenta,
                                              AppColors.lightBlue,
                                              AppColors.magenta,
                                            ];

                                      return Row(
                                        mainAxisSize: MainAxisSize.min,
                                        children: uploadStatus.characters
                                            .toList()
                                            .asMap()
                                            .entries
                                            .map((entry) {
                                              final index = entry.key;
                                              final char = entry.value;
                                              // Wellenförmige Bewegung pro Buchstabe
                                              final offset =
                                                  (value + (index * 0.1)) % 1.0;
                                              final dy =
                                                  sin(offset * 2 * pi) * 3;

                                              return Transform.translate(
                                                offset: Offset(0, dy),
                                                child: ShaderMask(
                                                  shaderCallback: (bounds) {
                                                    return LinearGradient(
                                                      begin:
                                                          Alignment.centerLeft,
                                                      end:
                                                          Alignment.centerRight,
                                                      colors: waveColors,
                                                      stops: [
                                                        (value - 0.3).clamp(
                                                          0.0,
                                                          1.0,
                                                        ),
                                                        value,
                                                        (value + 0.3).clamp(
                                                          0.0,
                                                          1.0,
                                                        ),
                                                      ],
                                                    ).createShader(bounds);
                                                  },
                                                  child: Text(
                                                    char,
                                                    style: const TextStyle(
                                                      color: Colors.white,
                                                      fontWeight:
                                                          FontWeight.w500,
                                                    ),
                                                  ),
                                                ),
                                              );
                                            })
                                            .toList(),
                                      );
                                    },
                                    onEnd: () {
                                      // Loop mit Farbwechsel
                                      if (_isUploadingNotifier.value &&
                                          processing) {
                                        setState(() {
                                          _animationCycle++;
                                        });
                                      }
                                    },
                                  )
                                : Text(
                                    uploadStatus,
                                    style: const TextStyle(color: Colors.white),
                                  ),
                            const SizedBox(height: 8),
                            LinearProgressIndicator(
                              value: uploadProgress / 100,
                              backgroundColor: Colors.white.withValues(
                                alpha: 0.3,
                              ),
                              valueColor: const AlwaysStoppedAnimation<Color>(
                                AppColors.lightBlue,
                              ),
                            ),
                            const SizedBox(height: 4),
                            Text(
                              '$uploadProgress%',
                              style: const TextStyle(
                                color: Colors.white70,
                                fontSize: 12,
                              ),
                            ),
                          ],
                        );
                      },
                    );
                  },
                ),
              );
            },
          ),

          // Spacing nach Upload (auch mit ValueListenableBuilder)
          ValueListenableBuilder<bool>(
            valueListenable: _isUploadingNotifier,
            builder: (context, isUploading, child) {
              return isUploading
                  ? const SizedBox(height: 16)
                  : const SizedBox.shrink();
            },
          ),

          // Delete-Toolbar wurde nach oben verschoben (ersetzt Infotext/Suchfeld)
          const SizedBox.shrink(),

          // Responsive Grid wie in avatar_details_screen
          Expanded(
            child:
                !_finishedTabs.contains(_selectedType) &&
                    _pageItems.isEmpty &&
                    (_loading || _tabLoads.containsKey(_selectedType))
                ? (_galleryUid == null
                      ? const SizedBox.shrink()
                      : const Center(
                          child: CircularProgressIndicator(
                            color: AppColors.lightBlue,
                          ),
                        ))
                : _pageItems.isEmpty &&
                      (_gallerySetupFailed ||
                          _failedTabs.contains(_selectedType))
                ? Center(
                    child: SingleChildScrollView(
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(loc.t('gallery.loadError')),
                          TextButton.icon(
                            onPressed: _refreshGallery,
                            icon: const Icon(Icons.refresh),
                            label: Text(loc.t('campaignAdmin.files.retry')),
                          ),
                        ],
                      ),
                    ),
                  )
                : _pageItems.isEmpty
                ? Center(
                    child: Text(
                      loc.t('campaignAdmin.files.noSuggestions'),
                      style: TextStyle(color: Colors.grey.shade500),
                    ),
                  )
                : _mediaTab == 'audio'
                ? SingleChildScrollView(
                    padding: const EdgeInsets.symmetric(horizontal: 16),
                    child: Center(
                      child: Wrap(
                        alignment: WrapAlignment.center,
                        spacing: 12.0,
                        runSpacing: 12.0,
                        children: _pageItems.map((it) {
                          return _buildResponsiveMediaCard(
                            it,
                            0, // Unused for audio
                            0, // Unused for audio
                          );
                        }).toList(),
                      ),
                    ),
                  )
                : SingleChildScrollView(
                    padding: const EdgeInsets.symmetric(horizontal: 16),
                    child: Center(
                      child: LayoutBuilder(
                        builder: (ctx, cons) {
                          const double spacing = 16.0;
                          const double minThumbWidth = 120.0;
                          const double gridSpacing = 12.0;
                          const double cardHeight = 150.0;

                          // Rechts mindestens 2 Thumbs: 2 * min + Zwischenabstand
                          final double minRightWidth =
                              (2 * minThumbWidth) + gridSpacing;
                          double leftW =
                              cons.maxWidth - spacing - minRightWidth;
                          // Begrenze links sinnvoll - 25% weniger als avatar_details_screen
                          if (leftW > 180) {
                            leftW = 180; // 240 * 0.75 = 180
                          }
                          if (leftW < 120) {
                            leftW = 120; // 160 * 0.75 = 120
                          }

                          return Wrap(
                            alignment: WrapAlignment.center,
                            spacing: gridSpacing,
                            runSpacing: gridSpacing,
                            children: _pageItems.map((it) {
                              return _buildResponsiveMediaCard(
                                it,
                                leftW,
                                cardHeight,
                              );
                            }).toList(),
                          );
                        },
                      ),
                    ),
                  ),
          ),

          // Pagination
          if (_totalPages > 1)
            Padding(
              padding: const EdgeInsets.all(16),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  IconButton(
                    onPressed: _currentPage > 0
                        ? () => setState(() => _currentPage--)
                        : null,
                    icon: const Icon(Icons.chevron_left),
                  ),
                  Text(
                    '${_currentPage + 1} / $_totalPages',
                    style: const TextStyle(color: Colors.white),
                  ),
                  IconButton(
                    onPressed: _currentPage < _totalPages - 1
                        ? () => setState(() => _currentPage++)
                        : null,
                    icon: const Icon(Icons.chevron_right),
                  ),
                ],
              ),
            ),
        ],
      ),
      bottomNavigationBar: AvatarBottomNavBar(
        avatarId: _effectiveAvatarId,
        currentScreen: 'media',
        onOpeningPlaylists: () {
          if (_playingAudioUrl == null) return;
          unawaited(_audioPlayer?.pause());
          setState(() => _playingAudioUrl = null);
        },
      ),
    );
  }

  // (alt) _buildTabButton nicht mehr genutzt

  // Top-Navi: Füllende Select-Boxen
  // (alt) _buildTopTabBox entfernt – ersetzt durch _buildTopTabAppbarBtn

  // AppBar‑Style Tab Button (48px hoch; selektiert/hover: eckig, sonst rund)
  Widget _buildTopTabAppbarBtn(String tab, IconData icon) {
    final selected = _mediaTab == tab;
    return SizedBox(
      height: 35,
      child: TextButton(
        onPressed: () {
          setState(() {
            _mediaTab = tab;
            AvatarSectionSession.lookup(_effectiveAvatarId)?.galleryTab = tab;
            _currentPage = 0;
          });
          _restoreGalleryTab(
            AvatarSectionSession.lookup(_effectiveAvatarId),
            _selectedType,
            _loadGeneration,
          );
          unawaited(_loadTab(_selectedType));
        },
        style: ButtonStyle(
          padding: const WidgetStatePropertyAll(EdgeInsets.zero),
          minimumSize: const WidgetStatePropertyAll(Size(60, 35)),
          backgroundColor: WidgetStateProperty.resolveWith<Color?>((states) {
            if (selected) {
              return const Color(0x26FFFFFF); // ausgewählt: hellgrau
            }
            return Colors.transparent;
          }),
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
        child: Icon(
          icon,
          size: 22,
          color: selected ? Colors.white : Colors.white54,
        ),
      ),
    );
  }

  Future<void> _showDocumentSourceDialog(int generation) async {
    final loc = context.read<LocalizationService>();
    final selection = await FilePicker.platform.pickFiles(
      allowMultiple: true,
      type: FileType.custom,
      withData: kIsWeb,
      allowedExtensions: GalleryMediaUpload.documentExtensions,
    );
    if (selection == null ||
        selection.files.isEmpty ||
        !_currentLoad(generation))
      return;
    final files = selection.files;
    _isUploadingNotifier.value = true;
    _uploadProgressNotifier.value = 0;
    final uploadTitle = loc.t('gallery.uploadDocuments');
    _uploadStatusNotifier.value = uploadTitle;
    for (var i = 0; i < files.length && _currentLoad(generation); i++) {
      final file = _pickedFile(files[i]);
      if (file == null) {
        _showUnavailableUpload();
        continue;
      }
      final media = await _persistGalleryFile(
        file,
        AvatarMediaType.document,
        generation,
        fallbackName: 'document_${DateTime.now().millisecondsSinceEpoch}.dat',
        originalName: files[i].name.isEmpty ? null : files[i].name,
        onProgress: (progress) {
          _uploadProgressNotifier.value = ((i + progress) / files.length * 100)
              .toInt();
          _uploadStatusNotifier.value =
              '${i + 1}/${files.length} · $uploadTitle ${(progress * 100).toInt()}%';
        },
      );
      if (media == null || !_currentLoad(generation)) continue;
      // The upload-only picker over the landing editor does not load gallery
      // tabs. Acquire the owner scope only for the immediate document crop.
      if (_storage == null && widget._uploadAvatar != null) {
        _storage = AvatarSectionSession.forCurrentOwner(
          media.avatarId,
        )?.galleryStorage;
        await _storage?.watch(_storageChanged);
        if (!_currentLoad(generation)) return;
      }
      _rememberUpload(media);
      if (!_usable(media)) {
        await _storage?.refresh();
        if (!_currentLoad(generation)) return;
      }
      _isUploadingNotifier.value = false;
      await _reopenCrop(media);
      if (_currentLoad(generation)) _isUploadingNotifier.value = true;
    }
  }

  Future<AvatarMedia?> _persistGalleryFile(
    XFile source,
    AvatarMediaType type,
    int generation, {
    required String fallbackName,
    bool attachment = false,
    String? originalName,
    String? imageExtension,
    double? imageAspect,
    void Function(double)? onProgress,
  }) async {
    if (!_currentLoad(generation)) return null;
    final avatarId = _effectiveAvatarId;
    final uid = _galleryUid;
    if (uid == null || avatarId.isEmpty) return null;
    final name =
        originalName ?? (source.name.isEmpty ? fallbackName : source.name);
    final ext = GalleryMediaUpload.extension(name);
    final duration = type == AvatarMediaType.audio
        ? await _localTrackDuration(source)
        : null;
    if (!mounted || !_currentLoad(generation)) return null;
    // Container estimates may include encoder padding. Let the server decide
    // close calls from the decoded samples.
    if (duration != null &&
        duration >
            GalleryMediaUpload.maxTrackDuration +
                const Duration(milliseconds: 100)) {
      ScaffoldMessenger.of(context).showSnackBar(
        buildErrorSnackBar(
          '$name · ${context.read<LocalizationService>().t('music.trackLimit')}',
        ),
      );
      return null;
    }
    final collection = _mediaSvc.collection(avatarId, type);
    final upload = GalleryMediaUpload(
      avatarId: avatarId,
      type: type,
      originalName: name,
      createdAt: DateTime.now().millisecondsSinceEpoch,
      uniqueId: collection.doc().id,
      folder: collection.id,
      imageExtension: imageExtension,
    );
    final ref = FirebaseStorage.instance.ref(upload.storagePath);
    final recovery = GalleryUploadRecovery(avatarId: avatarId, ownerUid: uid);
    var draft = AvatarMedia(
      id: upload.id,
      avatarId: avatarId,
      type: type,
      url: '',
      originalFileName: name,
      createdAt: upload.createdAt,
      durationMs: duration?.inMilliseconds,
      coverImages: type == AvatarMediaType.audio ? const [] : null,
      aspectRatio: type == AvatarMediaType.video
          ? await _videoAspectRatio(source)
          : imageAspect,
      tags: switch (type) {
        AvatarMediaType.video => const ['video'],
        AvatarMediaType.audio => ['audio', name],
        _ => null,
      },
    );
    final mime = switch (type) {
      AvatarMediaType.document => GalleryMediaUpload.documentMime(ext),
      AvatarMediaType.video => FirebaseStorageService.videoContentType(name),
      AvatarMediaType.audio => FirebaseStorageService.audioContentType(name),
      _ => GalleryMediaUpload.imageMime(upload.storagePath),
    };
    final metadata = SettableMetadata(
      contentType: mime,
      contentDisposition: type == AvatarMediaType.document || attachment
          ? 'attachment; filename="${_sanitizeName(name)}"'
          : null,
      customMetadata: {
        'type': type.name,
        'mediaId': upload.id,
        'ownerUid': uid,
        'originalFileName': name,
        if (type == AvatarMediaType.document) 'ext': ext,
      },
    );
    if (!mounted || !_currentLoad(generation)) return null;
    final rights = await MediaRights.ask(
      context,
      name,
      paid: _priceFor(draft).amount > 0,
      forUpload: true,
      offerImageAnalysis: !kIsWeb && type == AvatarMediaType.image,
    );
    if (rights == null || rights.uid != uid || !_currentLoad(generation)) {
      return null;
    }
    // Analyze once after both decisions. Storage retries reuse these tags.
    if (rights.allowImageAnalysis) {
      final tags = await _nativeImageTags(source.path, generation);
      if (!_currentLoad(generation)) return null;
      if (tags != null) {
        draft = AvatarMedia.fromMap({...draft.toMap(), 'tags': tags});
      }
    }
    String? sourceChecksum;
    bool reserved = false;
    bool transferStarted = false;
    while (_currentLoad(generation)) {
      try {
        return await upload.save(
          transfer: () async {
            if (type == AvatarMediaType.document) {
              final length = min(512, await source.length());
              final header = BytesBuilder(copy: false);
              await for (final bytes in source.openRead(0, length)) {
                header.add(bytes);
              }
              if (!GalleryMediaUpload.acceptsDocument(
                name,
                header.takeBytes(),
              )) {
                throw const FormatException('document-header');
              }
            }
            final bytes = kIsWeb ? await source.readAsBytes() : null;
            if (!_currentLoad(generation)) {
              throw StateError('Upload scope changed');
            }
            final size = bytes?.length ?? await source.length();
            if (!reserved) {
              sourceChecksum ??= base64Encode(
                (bytes != null
                        ? await GalleryMediaUpload.checksum(bytes)
                        : await md5.bind(source.openRead()).first)
                    .bytes,
              );
              await recovery.reserve(
                upload,
                draft,
                size,
                sourceChecksum!,
                rights: rights,
              );
              reserved = true;
            }
            if (!_currentLoad(generation)) {
              throw StateError('Upload scope changed');
            }
            if (transferStarted) {
              // A transport error can arrive after Storage persisted the original.
              try {
                final info = await ref.getMetadata();
                if (!recovery.matchesObject(
                  info,
                  upload,
                  size,
                  sourceChecksum!,
                )) {
                  throw StateError('Upload source changed');
                }
                return;
              } on FirebaseException catch (error) {
                if (error.code != 'object-not-found') rethrow;
              }
            }
            transferStarted = true;
            final permit = await ref.reserveStorage(size, metadata);
            final task = bytes == null
                ? ref.putFile(File(source.path), permit)
                : ref.putData(bytes, permit);
            await FirebaseStorageService.finishUpload(
              task,
              onProgress == null
                  ? null
                  : (progress) {
                      if (_currentLoad(generation)) onProgress(progress);
                    },
              expectedBytes: bytes?.length,
            );
          },
          downloadUrl: ref.getDownloadURL,
          describe: (url) async => AvatarMedia.fromMap({
            ...draft.toMap(),
            'explicitContent': rights.explicitContent,
            'url': url,
          }, documentId: upload.id),
          commit: (media) => recovery.publish(upload, media),
        );
      } on FormatException catch (error) {
        if (!mounted || !_currentLoad(generation)) return null;
        if (error.message != 'document-header') rethrow;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              context.read<LocalizationService>().t('gallery.wrongType'),
            ),
          ),
        );
        return null;
      } catch (error) {
        if (!mounted || !_currentLoad(generation)) return null;
        final loc = context.read<LocalizationService>();
        if (GalleryUploadRecovery.rejectedTrack(error)) {
          if (reserved) await recovery.cancel(upload);
          if (mounted && _currentLoad(generation)) {
            ScaffoldMessenger.of(context).showSnackBar(
              buildErrorSnackBar(
                '$name · ${loc.t(GalleryUploadRecovery.trackErrorKey(error))}',
              ),
            );
          }
          return null;
        }
        if (error is FirebaseException && error.code == 'resource-exhausted') {
          if (reserved) await recovery.cancel(upload);
          if (!mounted || !_currentLoad(generation)) return null;
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(loc.t('storage.full')),
              action: SnackBarAction(
                label: loc.t('storage.plan'),
                onPressed: () =>
                    Navigator.of(context).pushNamed('/subscription'),
              ),
            ),
          );
          return null;
        }
        final retry = await showDialog<bool>(
          context: context,
          builder: (ctx) => AlertDialog(
            title: Text(loc.t('errorUploadFailed')),
            content: Text(name),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx, false),
                child: Text(loc.t('buttons.cancel')),
              ),
              TextButton.icon(
                onPressed: () => Navigator.pop(ctx, true),
                icon: const Icon(Icons.refresh),
                label: Text(loc.t('avatars.details.saveTooltip')),
              ),
            ],
          ),
        );
        if (retry != true) {
          if (retry == false && reserved && _currentLoad(generation)) {
            await recovery.cancel(upload);
          }
          return null;
        }
      }
    }
    return null;
  }

  Widget _uploadPicker(LocalizationService loc) => PopScope(
    canPop: !_pickingUpload,
    child: AlertDialog(
      title: Text(loc.t('avatars.setup.upload')),
      scrollable: true,
      content: _pickingUpload
          ? ValueListenableBuilder<String>(
              valueListenable: _uploadStatusNotifier,
              builder: (_, status, _) => Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (status.isNotEmpty) Text(status),
                  const LinearProgressIndicator(),
                ],
              ),
            )
          : Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                for (final type in AvatarMediaType.values)
                  ListTile(
                    title: Text(loc.t('campaignShop.${type.name}')),
                    onTap: () async {
                      if (_pickingUpload) return;
                      if (_currentLoad(_loadGeneration)) {
                        await _showUploadDialog(type: type);
                      }
                      if (mounted && ModalRoute.isCurrentOf(context) == true) {
                        Navigator.pop(context, _items);
                      }
                    },
                  ),
              ],
            ),
      actions: [
        if (!_pickingUpload)
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: Text(loc.t('buttons.cancel')),
          ),
      ],
    ),
  );

  Future<void> _showUploadDialog({AvatarMediaType? type}) async {
    if (_pickingUpload ||
        _isUploadingNotifier.value ||
        _effectiveAvatarId.isEmpty) {
      return;
    }
    final generation = _loadGeneration;
    setState(() => _pickingUpload = true);
    try {
      final selected = type ?? _selectedType;
      switch (selected) {
        case AvatarMediaType.image || AvatarMediaType.video:
          await _showMediaSourceDialog(selected, generation);
        case AvatarMediaType.document:
          await _showDocumentSourceDialog(generation);
        case AvatarMediaType.audio:
          await _pickAudioOrVideo(AvatarMediaType.audio, generation);
      }
    } catch (_) {
      if (_currentLoad(generation)) _showUnavailableUpload();
    } finally {
      if (mounted) {
        _isUploadingNotifier.value = false;
        _uploadProgressNotifier.value = 0;
        _uploadStatusNotifier.value = '';
        setState(() => _pickingUpload = false);
      }
    }
  }

  Future<void> _showFileStorage(AvatarMedia media) async {
    final storage = _storage;
    final file = storage?.status?.file(media);
    if (storage == null ||
        file == null ||
        _fileStorageRoute != null ||
        _downloadingPath != null ||
        _isDeleteMode) {
      return;
    }
    final generation = _loadGeneration;
    bool current() =>
        _currentLoad(generation) &&
        identical(_storage, storage) &&
        storage.status?.file(media)?.path == file.path &&
        galleryStoragePath(media) == file.path &&
        _items.any(
          (row) => media.isSamePriceSource(row) && row.url == media.url,
        );
    if (!current()) return;
    final route = DialogRoute<String>(
      context: context,
      builder: (context) => GalleryFileStorageDialog(
        storage: storage,
        file: file,
        name: media.fileName,
        canDelete: !_isProfileMedia(media),
      ),
    );
    _fileStorageRoute = route;
    final String? action;
    try {
      action = await Navigator.of(context, rootNavigator: true).push(route);
    } finally {
      if (identical(_fileStorageRoute, route)) _fileStorageRoute = null;
    }
    if (!mounted || action == null || !current() || _isDeleteMode) return;
    if (action == 'delete') {
      if (_isProfileMedia(media)) return;
      _toggleDeleteSelection(media);
      await _confirmDeleteSelected();
      return;
    }
    final loc = context.read<LocalizationService>();
    final messenger = ScaffoldMessenger.of(context);
    try {
      if (action == 'download') {
        setState(() => _downloadingPath = file.path);
        final ref = FirebaseStorage.instance.ref(file.path);
        // A newly published row can reach the gallery before object accounting.
        final size = file.bytes > 0
            ? file.bytes
            : (await ref.getMetadata()).size;
        if (!current()) return;
        if (size == null || size < 1) {
          throw const FormatException('Empty gallery file');
        }
        final bytes = await ref.getData(size);
        if (!current()) return;
        if (bytes == null || bytes.isEmpty || bytes.length != size) {
          throw const FormatException('Incomplete gallery file');
        }
        final name = _sanitizeName(media.fileName);
        final extension = p.extension(file.path);
        final path = await FilePicker.platform.saveFile(
          fileName: extension.isEmpty ? name : p.setExtension(name, extension),
          bytes: bytes,
        );
        if (path != null &&
            !kIsWeb &&
            current() &&
            (Platform.isWindows || Platform.isLinux || Platform.isMacOS)) {
          await File(path).writeAsBytes(bytes);
        }
      } else {
        final latest = storage.status?.file(media);
        if (latest == null || latest.tier != file.tier) {
          if (latest?.tier == action) return;
          throw StateError('Storage changed');
        }
        await storage.assign(media, latest, action);
      }
    } catch (error) {
      if (!_currentLoad(generation) || !identical(storage, _storage)) return;
      final message = action == 'download'
          ? loc.t('moments.downloadFailed')
          : error is FirebaseFunctionsException &&
                error.code == 'resource-exhausted'
          ? loc.t('storage.full')
          : loc.t('storage.assignmentError');
      messenger.showSnackBar(buildErrorSnackBar(message));
    } finally {
      if (action == 'download' &&
          _currentLoad(generation) &&
          identical(storage, _storage)) {
        setState(() => _downloadingPath = null);
      }
    }
  }

  Widget _buildResponsiveMediaCard(
    AvatarMedia it,
    double cardWidth,
    double cardHeight,
  ) {
    final usedInPlaylists = _usesOf(
      it,
    ).map((link) => link.playlist).toSet().toList();
    final isInPlaylist = usedInPlaylists.isNotEmpty;
    final selected = _selectedMediaIds.contains(it.identity);
    final storage = _storage;
    final view = storage?.status;
    final item = view?.file(it);
    final path = galleryStoragePath(it);
    final file = item?.path == path ? item : null;
    final locked = file != null && view!.locked(file);
    final managed = path.isNotEmpty || item != null;
    final usable = _usable(it);
    final retry = file == null && (storage?.failed == true || view != null);
    final canOpen =
        file != null &&
        !_isDeleteMode &&
        _downloadingPath == null &&
        storage?.moving == null;
    final VoidCallback? open = canOpen ? () => _showFileStorage(it) : null;

    Widget withStorage(double width, double height, Widget Function() content) {
      if (!managed && usable) return content();
      return SizedBox(
        key: ValueKey(it.identity),
        width: width,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (usable)
              content()
            else
              GalleryStoragePreview(
                height: height,
                name: it.fileName,
                preview:
                    it.type == AvatarMediaType.image ||
                        it.type == AvatarMediaType.video
                    ? _buildStaticPreview(it, compact: true)
                    : null,
                locked: locked,
                selected: selected,
                onOpen: _isDeleteMode ? () => _toggleDeleteSelection(it) : open,
                onSelect: _isProfileMedia(it)
                    ? null
                    : () => _toggleDeleteSelection(it),
              ),
            GalleryStorageButton(
              file: file,
              locked: locked,
              busy:
                  file != null &&
                  (file.path == storage?.moving ||
                      file.path == _downloadingPath),
              retry: retry,
              onPressed: retry ? storage?.refresh : open,
            ),
          ],
        ),
      );
    }

    // Berechne echte Dimensionen basierend auf Crop-Aspekt-Verhältnis
    // cardWidth ist die responsive Basis-Breite (120-180px)
    double aspectRatio = it.aspectRatio ?? (9 / 16); // Default Portrait

    // Audio: Breite wie 7 Navi-Buttons (40px * 7 + 8px * 6 = 328px), Höhe mit Platz für Tags
    if (it.type == AvatarMediaType.audio) {
      const double audioCardWidth =
          328.0; // 7 Buttons (40px) + 6 Abstände (8px)

      // KEIN GestureDetector mehr - alle Interaktionen sind in _buildAudioCard!
      return withStorage(
        audioCardWidth,
        150,
        () => _buildAudioCard(
          it,
          audioCardWidth,
          null, // Auto-Height!
          isInPlaylist,
          usedInPlaylists,
          selected,
        ),
      );
    }

    // Die beim Upload gespeicherten Maße bestimmen auch die Videokachel.
    // Validierung: Falls aspectRatio ungültig, nutze Fallback
    if (aspectRatio <= 0 || aspectRatio.isNaN || aspectRatio.isInfinite) {
      aspectRatio = _portrait
          ? 9 / 16
          : 16 / 9; // Fallback basierend auf Portrait/Landscape Toggle
    }

    bool isPortrait = aspectRatio < 1.0;
    double baseWidth = cardWidth;
    if (!isPortrait) {
      baseWidth = cardWidth * 2;
    }
    double actualHeight = baseWidth / aspectRatio;
    double actualWidth = baseWidth;

    Widget card(Widget preview) => _buildMediaCardContent(
      it,
      actualWidth,
      actualHeight,
      isInPlaylist,
      usedInPlaylists,
      selected,
      preview,
    );
    if (it.type == AvatarMediaType.document) {
      return withStorage(
        actualWidth,
        actualHeight,
        () => card(_buildStaticPreview(it)),
      );
    }
    // Show the controls and the first decoded frame together, also on a disk-cache hit.
    return withStorage(
      actualWidth,
      actualHeight,
      () => SizedBox(
        key: ValueKey((it.identity, it.url, it.thumbUrl)),
        width: actualWidth,
        height: actualHeight,
        child: _buildStaticPreview(it, cardBuilder: card),
      ),
    );
  }

  Widget _trimStatus(
    VideoTrimPreparation operation,
  ) => ValueListenableBuilder<int?>(
    valueListenable: operation.progress,
    builder: (context, percent, _) => Stack(
      alignment: Alignment.center,
      children: [
        SizedBox.square(
          dimension: 32,
          child: CircularProgressIndicator(
            strokeWidth: 2,
            value: percent == null || percent == 0 || percent == 100
                ? null
                : percent / 100,
          ),
        ),
        if (percent != 100)
          IconButton(
            constraints: const BoxConstraints.tightFor(width: 32, height: 32),
            tooltip: context.read<LocalizationService>().t('buttons.cancel'),
            padding: EdgeInsets.zero,
            icon: const Icon(Icons.close, size: 20),
            onPressed: operation.cancel,
          ),
      ],
    ),
  );

  Widget _buildMediaCardContent(
    AvatarMedia it,
    double actualWidth,
    double actualHeight,
    bool isInPlaylist,
    List<Playlist> usedInPlaylists,
    bool selected,
    Widget preview,
  ) {
    final inProfile = _isProfileMedia(it);
    return GestureDetector(
      onTap: () {
        if (_isDeleteMode) {
          _toggleDeleteSelection(it);
        } else {
          _openViewer(it);
        }
      },
      child: SizedBox(
        width: actualWidth,
        height: actualHeight,
        child: Stack(
          fit: StackFit.expand,
          children: [
            Container(
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(8),
                border: Border.all(
                  color: Colors.white.withValues(alpha: 0.15),
                  width: 1,
                ),
              ),
              child: ClipRRect(
                borderRadius: BorderRadius.circular(8),
                child: preview,
              ),
            ),
            // Dateiname unten als Overlay – nur für Dokumente
            if (it.type == AvatarMediaType.document)
              Positioned(
                left: 0,
                right: 0,
                bottom: 0,
                child: Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 4,
                  ),
                  decoration: BoxDecoration(
                    color: Colors.black.withValues(alpha: 0.6),
                    borderRadius: const BorderRadius.vertical(
                      bottom: Radius.circular(8),
                    ),
                  ),
                  child: Builder(
                    builder: (context) {
                      String name =
                          it.originalFileName ??
                          Uri.parse(it.url).pathSegments.last;
                      // Falls Präfix wie "123456789_name.ext" vorhanden ist, nur "name.ext" zeigen
                      final underscoreIndex = name.indexOf('_');
                      if (underscoreIndex > 0 &&
                          int.tryParse(name.substring(0, underscoreIndex)) !=
                              null) {
                        name = name.substring(underscoreIndex + 1);
                      }
                      return Text(
                        name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          color: Colors.white70,
                          fontSize: 11,
                        ),
                      );
                    },
                  ),
                ),
              ),
            if (inProfile)
              Positioned(
                left: 6,
                top: 6,
                right: 6,
                child: Align(
                  alignment: Alignment.centerLeft,
                  child: DecoratedBox(
                    decoration: BoxDecoration(
                      color: Colors.black87,
                      borderRadius: BorderRadius.circular(6),
                    ),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 6,
                        vertical: 3,
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          if (_isHero(it))
                            const Padding(
                              padding: EdgeInsets.only(right: 3),
                              child: Text('⭐', style: TextStyle(fontSize: 12)),
                            ),
                          const Icon(
                            Icons.lock_outline,
                            size: 13,
                            color: Colors.white,
                          ),
                          const SizedBox(width: 4),
                          Flexible(
                            child: Text(
                              context.read<LocalizationService>().t(
                                it.type == AvatarMediaType.video
                                    ? 'avatars.setup.video'
                                    : 'avatars.setup.photo',
                              ),
                              style: const TextStyle(
                                fontSize: 11,
                                color: Colors.white,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              )
            else if (!_isDeleteMode)
              Positioned(
                right: 6,
                top: 6,
                child: MediaPriceBadge(
                  price: _priceFor(it),
                  onPressed: () => _openMediaPricingDialog(it),
                ),
              ),
            // Profile media have no price menu, but still need a declaration
            // before they can be offered on a creator landing page.
            if (inProfile && !_isDeleteMode)
              Positioned(
                left: 4,
                bottom: 6,
                child: IconButton(
                  tooltip: context.read<LocalizationService>().t('music.title'),
                  icon: const Icon(Icons.shield_outlined, size: 18),
                  style: IconButton.styleFrom(
                    foregroundColor: Colors.white,
                    backgroundColor: Colors.black87,
                    minimumSize: const Size.square(36),
                    tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                  ),
                  onPressed: () => showMediaMusicRights(
                    context,
                    it,
                    _galleryUid,
                    paid: _priceFor(it).amount > 0,
                  ),
                ),
              ),
            if (!_isDeleteMode || inProfile)
              Positioned(
                bottom: inProfile ? 6 : 39,
                right: 4,
                child: PreparedAnswersEditor(
                  media: it,
                  previewImage: () => _fileFaqImage(it),
                ),
              ),
            // Playlist Icon oben links (nur wenn in Playlists verwendet)
            if (isInPlaylist && !_isDeleteMode && !inProfile)
              Positioned(
                left: 6,
                top: 6,
                child: Container(
                  width: 32,
                  height: 32,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: AppColors.accentGreenDark,
                    border: Border.all(
                      color: Colors.white.withValues(alpha: 0.7),
                    ),
                  ),
                  child: IconButton(
                    padding: EdgeInsets.zero,
                    icon: const Icon(
                      Icons.playlist_play,
                      color: Colors.white,
                      size: 16,
                    ),
                    onPressed: () => _showPlaylistsDialog(it, usedInPlaylists),
                  ),
                ),
              ),
            // Cropping Icon unten links: nur für Bilder (Dokumente werden direkt nach Upload gecroppt)
            if (it.type == AvatarMediaType.image &&
                !_isDeleteMode &&
                !inProfile)
              Positioned(
                left: 6,
                bottom: 6,
                child: InkWell(
                  onTap: () => _reopenCrop(it),
                  onLongPress: () => _showTagsDialog(it),
                  child: Container(
                    padding: const EdgeInsets.all(6),
                    decoration: BoxDecoration(
                      color: const Color(0x30000000),
                      borderRadius: BorderRadius.circular(8),
                      border: Border.all(color: const Color(0x66FFFFFF)),
                    ),
                    child: const Icon(
                      Icons.crop,
                      color: Colors.white,
                      size: 16,
                    ),
                  ),
                ),
              ),

            // Trim-Icon rechts mittig: nur für Videos im VIDEO-TAB
            if (it.type == AvatarMediaType.video &&
                !_isDeleteMode &&
                !inProfile &&
                _mediaTab == 'videos')
              Positioned(
                right: 6,
                top: 0,
                bottom: 0,
                child: Center(
                  child: InkWell(
                    // Immer _trimVideo aufrufen:
                    // - bei Originalvideos öffnet das den Trim-Dialog
                    // - bei bereits getrimmten Videos zeigt der Service nur den Hinweis-Snackbar
                    onTap: _pendingTrims.contains(it.identity)
                        ? null
                        : () => _trimVideo(it),
                    child: Container(
                      padding: const EdgeInsets.all(6),
                      decoration: BoxDecoration(
                        color: const Color(0x30000000),
                        borderRadius: BorderRadius.circular(8),
                        border: Border.all(color: const Color(0x66FFFFFF)),
                      ),
                      child: _trimOperations.containsKey(it.identity)
                          ? _trimStatus(_trimOperations[it.identity]!)
                          : _pendingTrims.contains(it.identity)
                          ? const SizedBox.square(
                              dimension: 16,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            )
                          : ProfileMedia.isTrimmedVideo(it.url)
                          ? ShaderMask(
                              shaderCallback: (bounds) => const LinearGradient(
                                colors: [
                                  AppColors.magenta,
                                  AppColors.lightBlue,
                                ],
                              ).createShader(bounds),
                              child: const Icon(
                                Icons.content_cut,
                                color: Colors.white,
                                size: 16,
                              ),
                            )
                          : const Icon(
                              Icons.content_cut,
                              color: Colors.white,
                              size: 16,
                            ),
                    ),
                  ),
                ),
              ),

            if (it.type == AvatarMediaType.document && !_isDeleteMode)
              Positioned(
                left: 6,
                bottom: 6,
                child: InkWell(
                  onTap: () => _showTagsDialog(it),
                  child: Container(
                    padding: const EdgeInsets.all(6),
                    decoration: BoxDecoration(
                      color: const Color(0x25FFFFFF), // #ffffff25
                      borderRadius: BorderRadius.circular(8),
                      border: Border.all(color: const Color(0x66FFFFFF)),
                    ),
                    child: ShaderMask(
                      shaderCallback: (bounds) => const LinearGradient(
                        colors: [Color(0xFFE91E63), AppColors.lightBlue],
                      ).createShader(bounds),
                      child: const Icon(
                        Icons.label_outline,
                        color: Colors.white,
                        size: 16,
                      ),
                    ),
                  ),
                ),
              ),

            // Video Thumbnail Button unten mitte (alle Videos)
            if (it.type == AvatarMediaType.video &&
                !_isDeleteMode &&
                !inProfile)
              Positioned(
                left: 0,
                right: 0,
                bottom: 6,
                child: Center(
                  child: InkWell(
                    onTap: () => _selectVideoThumbnail(it),
                    child: Container(
                      padding: const EdgeInsets.all(6),
                      decoration: BoxDecoration(
                        color: const Color(0x30000000),
                        borderRadius: BorderRadius.circular(8),
                        border: Border.all(color: const Color(0x66FFFFFF)),
                      ),
                      child: const Icon(
                        Icons.photo_camera,
                        color: Colors.white,
                        size: 16,
                      ),
                    ),
                  ),
                ),
              ),

            if (!inProfile)
              Positioned(
                right: 6,
                bottom: 6,
                child: InkWell(
                  onTap: () => _toggleDeleteSelection(it),
                  child: Container(
                    padding: const EdgeInsets.all(6),
                    decoration: BoxDecoration(
                      color: selected ? null : const Color(0x30000000),
                      gradient: selected
                          ? const LinearGradient(
                              colors: [AppColors.magenta, AppColors.lightBlue],
                            )
                          : null,
                      borderRadius: BorderRadius.circular(8),
                      border: Border.all(
                        color: selected
                            ? AppColors.lightBlue.withValues(alpha: 0.7)
                            : const Color(0x66FFFFFF),
                      ),
                    ),
                    child: const Icon(
                      Icons.delete_outline,
                      color: Colors.white,
                      size: 16,
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }

  ImageProvider? _fileFaqImage(AvatarMedia media) {
    if (media.type == AvatarMediaType.video) {
      return GalleryVideoPoster(
        avatarId: media.avatarId,
        mediaId: media.documentId,
        videoUrl: media.url,
        thumbnailUrl: media.thumbUrl,
      );
    }
    if (media.type == AvatarMediaType.image) {
      return _thumbnailProvider(media, compact: true);
    }
    final cover = media.type == AvatarMediaType.audio
        ? media.coverImages?.firstOrNull
        : null;
    final url = [
      cover?.thumbUrl,
      cover?.url,
      media.thumbUrl,
    ].whereType<String>().where((v) => v.isNotEmpty).firstOrNull;
    return url == null
        ? null
        : _thumbnailProvider(media, originalUrl: _resolveStorageUrl(url));
  }

  ImageProvider _thumbnailProvider(
    AvatarMedia media, {
    String? originalUrl,
    bool compact = false,
  }) {
    final url = originalUrl ?? _effectiveMediaUrl(media);
    final visit = kIsWeb ? AvatarSectionSession.lookup(media.avatarId) : null;
    if (media.type == AvatarMediaType.image &&
        url.contains('/imageThumbnail?')) {
      return GalleryNetworkThumbnail.forOwner(
        url,
        media.id,
        visit,
        compact: compact,
      );
    }
    return visit == null
        ? NetworkImage(url)
        : GalleryNetworkThumbnail(
            visit,
            media.type.name,
            media.id,
            url,
            compact: compact,
          );
  }

  Widget _buildStaticPreview(
    AvatarMedia media, {
    Widget Function(Widget)? cardBuilder,
    bool compact = false,
  }) {
    if (media.type == AvatarMediaType.document) {
      return _buildDocumentPreviewBackground(media);
    }
    final video = media.type == AvatarMediaType.video;
    return Image(
      image: video
          ? GalleryVideoPoster(
              avatarId: _effectiveAvatarId,
              mediaId: media.documentId,
              videoUrl: media.url,
              thumbnailUrl: media.thumbUrl,
            )
          : _thumbnailProvider(media, compact: compact || cardBuilder != null),
      fit: BoxFit.cover,
      frameBuilder: cardBuilder == null
          ? null
          : (context, child, frame, synchronous) {
              if (frame != null) return cardBuilder(child);
              if (!_isProfileMedia(media)) return const SizedBox.shrink();
              return cardBuilder(
                Center(
                  child: Icon(
                    video ? Icons.videocam_outlined : Icons.image_outlined,
                    color: Colors.white54,
                  ),
                ),
              );
            },
      errorBuilder: (context, error, stack) {
        final fallback = video && _usable(media)
            ? _buildVideoPosterFallback(media)
            : const Center(
                child: Icon(Icons.image_not_supported, color: Colors.white54),
              );
        return cardBuilder?.call(fallback) ?? fallback;
      },
    );
  }

  Widget _buildVideoPosterFallback(AvatarMedia media) {
    return FutureBuilder<VideoPlayerController?>(
      future: _videoControllerForThumb(media.url),
      builder: (context, snapshot) {
        final player = snapshot.data;
        if (player == null || !player.value.isInitialized) {
          return const Center(
            child: Icon(
              Icons.play_circle_outline,
              color: Colors.white54,
              size: 32,
            ),
          );
        }
        return FittedBox(
          fit: BoxFit.cover,
          clipBehavior: Clip.hardEdge,
          child: SizedBox(
            width: player.value.size.width,
            height: player.value.size.height,
            child: VideoPlayer(player),
          ),
        );
      },
    );
  }

  // Video Thumbnail Auswahl Dialog
  Future<void> _selectVideoThumbnail(AvatarMedia media) async {
    if (media.type != AvatarMediaType.video ||
        _isProfileMedia(media) ||
        !_usable(media)) {
      return;
    }
    final generation = _loadGeneration;
    await showVideoThumbnailSelector(
      context: context,
      videoUrl: media.url,
      avatarId: _effectiveAvatarId,
      mediaId: media.documentId,
      fromGallery: true,
      guard: (dialog) => _guardEditor(media, dialog),
      canSave: () => _currentLoad(generation) && _usable(media),
      onComplete: (thumbUrl) {
        if (!_currentLoad(generation) || !_usable(media)) return;
        final index = _items.indexWhere(media.isSameItem);
        if (index < 0) return;
        final current = _items[index];
        if (current.url != media.url || current.thumbUrl != media.thumbUrl) {
          return;
        }
        setState(
          () => _items[index] = AvatarMedia.fromMap({
            ...current.toMap(),
            'thumbUrl': thumbUrl,
          }, documentId: media.documentId),
        );
      },
    );
  }

  Iterable<_PlaylistUse> _usesOf(AvatarMedia media) =>
      _mediaToPlaylists[media.identity] ?? const <_PlaylistUse>[];

  Future<void> _showPlaylistsDialog(
    AvatarMedia media,
    List<Playlist> playlists,
  ) async {
    final loc = context.read<LocalizationService>();
    final generation = _loadGeneration;
    bool pending = false;
    await showDialog(
      context: context,
      builder: (ctx) => _guardEditor(
        media,
        AlertDialog(
          title: Text(loc.t('gallery.usedInPlaylists')),
          content: SizedBox(
            width: double.maxFinite,
            child: ListView.builder(
              shrinkWrap: true,
              itemCount: playlists.length,
              itemBuilder: (context, i) {
                final pl = playlists[i];
                return ListTile(
                  title: Text(pl.name),
                  trailing: IconButton(
                    icon: const Icon(
                      Icons.remove_circle_outline,
                      color: Colors.redAccent,
                    ),
                    onPressed: () async {
                      if (pending || !_currentLoad(generation)) return;
                      pending = true;
                      final nav = Navigator.of(ctx);
                      final messenger = ScaffoldMessenger.of(context);
                      final confirmed = await showDialog<bool>(
                        context: context,
                        builder: (ctx2) => AlertDialog(
                          title: Text(
                            ctx2.watch<LocalizationService>().t(
                              'playlists.title',
                            ),
                          ),
                          content: Text(
                            ctx2.watch<LocalizationService>().t(
                              'playlists.removeMedia',
                              params: {'name': pl.name},
                            ),
                          ),
                          actions: [
                            TextButton(
                              onPressed: () => Navigator.pop(ctx2, false),
                              child: Text(
                                ctx2.watch<LocalizationService>().t(
                                  'buttons.cancel',
                                ),
                              ),
                            ),
                            ElevatedButton(
                              onPressed: () => Navigator.pop(ctx2, true),
                              style: ElevatedButton.styleFrom(
                                backgroundColor: Colors.redAccent,
                              ),
                              child: Text(
                                ctx2.watch<LocalizationService>().t(
                                  'avatars.details.removeTooltip',
                                ),
                              ),
                            ),
                          ],
                        ),
                      );
                      try {
                        if (confirmed != true ||
                            !_currentLoad(generation) ||
                            !_usable(media)) {
                          return;
                        }
                        final links = _usesOf(
                          media,
                        ).where((link) => link.playlist.id == pl.id).toList();
                        for (final link in links) {
                          if (!_currentLoad(generation) || !_usable(media)) {
                            return;
                          }
                          // Other tabs may still be unloaded. Disambiguate legacy
                          // links against the actual media collections before removal.
                          if (link.row['mediaDocumentId'] == null ||
                              (link.row['type'] ?? link.row['mediaType']) ==
                                  null) {
                            final candidates = await _mediaSvc.linkCandidates(
                              media.avatarId,
                              [link.row],
                            );
                            final target = PlaylistMediaLinks.resolve(
                              candidates,
                              link.row,
                              link.row['id'] as String,
                            );
                            if (target?.isSameItem(media) != true) {
                              throw StateError(
                                'Playlist-Zuordnung ist nicht eindeutig.',
                              );
                            }
                          }
                          if (!_currentLoad(generation)) return;
                          await _playlistSvc.changeAsset(
                            media.avatarId,
                            pl.id,
                            link.row,
                            remove: true,
                            legacy: link.legacy,
                          );
                          if (!mounted || !_currentLoad(generation)) return;
                          setState(
                            () =>
                                _mediaToPlaylists[media.identity]?.remove(link),
                          );
                        }
                        if (!mounted ||
                            !_currentLoad(generation) ||
                            !ctx.mounted) {
                          return;
                        }
                        nav.pop();
                        messenger.showSnackBar(
                          buildSuccessSnackBar(
                            loc.t('gallery.removedFromPlaylist'),
                          ),
                        );
                      } catch (_) {
                        if (!mounted || !_currentLoad(generation)) return;
                        messenger.showSnackBar(
                          buildErrorSnackBar(
                            this.context.read<LocalizationService>().t(
                              'avatars.details.deleteFailed',
                            ),
                          ),
                        );
                      } finally {
                        pending = false;
                      }
                    },
                  ),
                );
              },
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: Text(loc.t('campaignShop.close')),
            ),
          ],
        ),
      ),
    );
  }

  void _toggleDeleteSelection(AvatarMedia media) {
    if (_deleteDialogOpen || _isProfileMedia(media)) return;
    setState(() {
      if (!_selectedMediaIds.add(media.identity)) {
        _selectedMediaIds.remove(media.identity);
      }
      _isDeleteMode = _selectedMediaIds.isNotEmpty;
    });
  }

  Future<void> _confirmDeleteSelected() async {
    final generation = _loadGeneration;
    final selected = _items
        .where(
          (media) =>
              _selectedMediaIds.contains(media.identity) &&
              !_isProfileMedia(media),
        )
        .toList(growable: false);
    if (_deleteDialogOpen || selected.isEmpty || !_currentLoad(generation)) {
      return;
    }
    setState(() => _deleteDialogOpen = true);
    final loc = context.read<LocalizationService>();
    bool deleting = false;
    try {
      final confirmed = await showDialog<bool>(
        context: context,
        barrierDismissible: false,
        builder: (ctx) => StatefulBuilder(
          builder: (ctx, setDialogState) => PopScope(
            canPop: !deleting,
            child: AlertDialog(
              title: Text(
                loc.t(
                  'avatars.details.deleteSelectedTitle',
                  params: {'total': selected.length.toString()},
                ),
              ),
              content: SizedBox(
                width: 360,
                child: SingleChildScrollView(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        children: [
                          for (final media in selected)
                            Tooltip(
                              message: media.originalFileName ?? media.id,
                              child: ClipRRect(
                                borderRadius: BorderRadius.circular(8),
                                child: SizedBox(
                                  width: 54,
                                  height: 96,
                                  child: media.type == AvatarMediaType.audio
                                      ? Column(
                                          mainAxisAlignment:
                                              MainAxisAlignment.center,
                                          children: [
                                            const Icon(Icons.audiotrack),
                                            Text(
                                              media.originalFileName ??
                                                  media.id,
                                              maxLines: 2,
                                              overflow: TextOverflow.ellipsis,
                                              textAlign: TextAlign.center,
                                            ),
                                          ],
                                        )
                                      : _buildStaticPreview(
                                          media,
                                          compact: true,
                                        ),
                                ),
                              ),
                            ),
                        ],
                      ),
                      if (deleting)
                        const Padding(
                          padding: EdgeInsets.only(top: 16),
                          child: CircularProgressIndicator(strokeWidth: 2),
                        ),
                    ],
                  ),
                ),
              ),
              actions: [
                TextButton(
                  onPressed: deleting ? null : () => Navigator.pop(ctx, false),
                  style: TextButton.styleFrom(foregroundColor: Colors.white70),
                  child: Text(loc.t('buttons.cancel')),
                ),
                ElevatedButton(
                  onPressed: deleting
                      ? null
                      : () async {
                          if (deleting) return;
                          setDialogState(() => deleting = true);
                          await _deleteConfirmedMedia(
                            selected,
                            generation,
                            loc,
                          );
                          if (ctx.mounted) Navigator.pop(ctx, true);
                        },
                  style: ElevatedButton.styleFrom(
                    backgroundColor: Colors.white,
                    shadowColor: Colors.transparent,
                    padding: const EdgeInsets.symmetric(
                      horizontal: 24,
                      vertical: 12,
                    ),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(8),
                    ),
                  ),
                  child: ShaderMask(
                    shaderCallback: (bounds) => const LinearGradient(
                      colors: [AppColors.magenta, AppColors.lightBlue],
                    ).createShader(bounds),
                    child: Text(
                      loc.t('avatars.details.delete'),
                      style: const TextStyle(
                        color: Colors.white,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      );
      if (confirmed != true && _currentLoad(generation)) {
        setState(() {
          _selectedMediaIds.clear();
          _isDeleteMode = false;
        });
      }
    } finally {
      if (mounted) setState(() => _deleteDialogOpen = false);
    }
  }

  Future<void> _deleteConfirmedMedia(
    List<AvatarMedia> selected,
    int generation,
    LocalizationService loc,
  ) async {
    final deleted = <AvatarMedia>[];
    final failed = <String>[];
    for (final media in selected) {
      if (!_currentLoad(generation) || media.avatarId != _effectiveAvatarId) {
        return;
      }
      try {
        await _mediaSvc.delete(media);
        deleted.add(media);
      } catch (_) {
        failed.add(media.originalFileName ?? media.id);
      }
    }
    if (!_currentLoad(generation)) return;
    final deletedKeys = deleted.map((m) => m.identity).toSet();
    if (deleted.any((row) => _storage?.status?.file(row) != null)) {
      unawaited(_storage?.refresh());
    }
    final playingDeleted = deleted.any(
      (m) =>
          m.type == AvatarMediaType.audio &&
          (m.url == _playingAudioUrl || m.url == _currentAudioUrl),
    );
    setState(() {
      _selectedMediaIds.removeAll(deletedKeys);
      _items.removeWhere((m) => deletedKeys.contains(m.identity));
      _mediaToPlaylists.removeWhere((key, _) => deletedKeys.contains(key));
      _isDeleteMode = _selectedMediaIds.isNotEmpty;
      for (final media in deleted.where(
        (m) => m.type == AvatarMediaType.audio,
      )) {
        _audioProgress.remove(media.url);
        _audioCurrentTime.remove(media.url);
        _audioTotalTime.remove(media.url);
        _audioPriceDrafts.removeWhere((key, _) => key.$1 == media.documentId);
      }
      if (playingDeleted) {
        _playingAudioUrl = _currentAudioUrl = null;
      }
      _priceRevision.value++;
    });
    if (playingDeleted) await _disposeAudioPlayers();
    if (!mounted || !_currentLoad(generation)) return;
    final feedback = failed.isEmpty
        ? buildSuccessSnackBar(
            deleted.map((m) => m.originalFileName ?? m.id).join(', '),
          )
        : buildErrorSnackBar(
            "${loc.t('avatars.details.deleteFailed')}: ${failed.join(', ')}",
          );
    ScaffoldMessenger.of(context).showSnackBar(feedback);
  }

  Future<File?> _downloadToTemp(String url, {String? suffix}) async {
    try {
      // Auf Web kein path_provider / File-System → hier abbrechen
      if (kIsWeb) return null;
      final res = await http.get(Uri.parse(url));
      if (res.statusCode != 200) return null;
      final dir = await getTemporaryDirectory();
      final name = 'dl_${DateTime.now().millisecondsSinceEpoch}${suffix ?? ''}';
      final f = File('${dir.path}/$name');
      await f.writeAsBytes(res.bodyBytes, flush: true);
      return f;
    } catch (_) {
      return null;
    }
  }

  Future<double> _calculateAspectRatio(File file) async {
    try {
      final bytes = await file.readAsBytes();
      final codec = await ui.instantiateImageCodec(bytes);
      final frame = await codec.getNextFrame();
      final image = frame.image;

      final aspectRatio = image.width / image.height;
      image.dispose();
      return aspectRatio;
    } catch (e) {
      debugPrint('❌ Fehler bei Aspect Ratio Berechnung: $e');
      return 9 / 16; // Default Portrait
    }
  }

  Future<void> _loadImageAspectRatio(AvatarMedia media) async {
    final url = media.url;
    if (_imageAspectRatios.containsKey(url) || !_pendingAspectRatios.add(url)) {
      return;
    }
    final generation = _loadGeneration;
    var ratio = 9 / 16;
    final visit = AvatarSectionSession.lookup(media.avatarId);
    Future<double> measure() async {
      final stream = _thumbnailProvider(
        media,
        originalUrl: _resolveStorageUrl(url),
        compact: true,
      ).resolve(ImageConfiguration.empty);
      final result = Completer<double>();
      final listener = ImageStreamListener(
        (info, _) {
          if (!result.isCompleted) {
            result.complete(info.image.width / info.image.height);
          }
          info.dispose();
        },
        onError: (Object error, StackTrace? stack) {
          if (!result.isCompleted) result.completeError(error, stack);
        },
      );
      stream.addListener(listener);
      try {
        return await result.future;
      } finally {
        stream.removeListener(listener);
      }
    }

    try {
      final measured =
          await (visit?.preview<double>([
                'image',
                media.id,
                'ratio',
                url,
              ], measure) ??
              measure());
      if (measured != null && _currentLoad(generation)) {
        ratio = measured;
        visit?.imageAspectRatios[url] = ratio;
      }
    } catch (_) {
      // Ohne Bildmaße bleibt der bisherige Standard Hochformat.
    } finally {
      if (_currentLoad(generation)) {
        _pendingAspectRatios.remove(url);
        setState(() => _imageAspectRatios[url] = ratio);
      }
    }
  }

  // Cache für Thumbnail-Controller
  final _thumbControllers = <String, Future<VideoPlayerController?>>{};
  // Caches für Dokument-Previews, um erneute Netzwerk-Loads zu vermeiden
  final _docPreviewImageFuture =
      <(String, DocumentPreviewFormat), Future<Uint8List?>>{};
  final Map<String, Future<String?>> _docPreviewTextFuture = {};

  Future<Uint8List?> _documentImagePreview(
    AvatarMedia media,
    DocumentPreviewFormat format,
  ) {
    final visit = AvatarSectionSession.lookup(media.avatarId);
    Future<Uint8List?> fetch() =>
        visit?.preview<Uint8List>([
          media.type.name,
          media.id,
          format.name,
          media.url,
        ], () => format.read(media.url)) ??
        format.read(media.url);
    return _docPreviewImageFuture[(media.url, format)] ??=
        visit?.value(('preview', format.name, media.url), fetch) ?? fetch();
  }

  Widget _buildDocumentPreview(AvatarMedia it, {bool background = false}) {
    final lower = it.fileName.toLowerCase();
    final format = DocumentPreviewFormat.forFile(lower);
    if (format != null) {
      return FutureBuilder<Uint8List?>(
        future: _documentImagePreview(it, format),
        builder: (context, snapshot) {
          if (snapshot.connectionState != ConnectionState.done) {
            return const Center(
              child: CircularProgressIndicator(strokeWidth: 2),
            );
          }
          final data = snapshot.data;
          if (data == null || data.isEmpty) {
            final icon = switch (format) {
              DocumentPreviewFormat.pdf => Icons.picture_as_pdf,
              DocumentPreviewFormat.pptx => Icons.slideshow,
              DocumentPreviewFormat.docx => Icons.description,
            };
            return Center(
              child: Icon(
                icon,
                color: format == DocumentPreviewFormat.pdf
                    ? Colors.white54
                    : Colors.white70,
                size: 40,
              ),
            );
          }
          if (!background) return Image.memory(data, fit: BoxFit.cover);
          return DecoratedBox(
            decoration: BoxDecoration(
              color: Colors.blueAccent.withValues(alpha: 0.15),
              image: DecorationImage(
                image: MemoryImage(data),
                fit: BoxFit.cover,
              ),
            ),
            child: const SizedBox.expand(),
          );
        },
      );
    }
    if (lower.endsWith('.txt') ||
        lower.endsWith('.md') ||
        lower.endsWith('.rtf') ||
        lower.endsWith('.csv')) {
      final rtf = lower.endsWith('.rtf');
      final visit = AvatarSectionSession.lookup(it.avatarId);
      Future<String?> fetch() =>
          visit?.preview<String>(
            [it.type.name, it.id, rtf ? 'rtf' : 'text', it.url],
            () async {
              final snippet = await _fetchTextSnippet(it.url, rtf);
              return snippet == null || snippet.isEmpty ? null : snippet;
            },
          ) ??
          _fetchTextSnippet(it.url, rtf);
      final f = _docPreviewTextFuture[it.url] ??=
          visit?.value(('text', rtf, it.url), fetch) ?? fetch();
      return FutureBuilder<String?>(
        future: f,
        builder: (context, snap) {
          if (snap.connectionState != ConnectionState.done) {
            return const Center(
              child: CircularProgressIndicator(strokeWidth: 2),
            );
          }
          final t = (snap.data ?? '');
          if (t.isEmpty) {
            return Container(color: Colors.black26);
          }
          return Container(
            color: const Color(0xFF111111),
            padding: const EdgeInsets.all(8),
            child: Text(
              t,
              style: const TextStyle(
                color: Colors.white70,
                fontSize: 11,
                height: 1.2,
              ),
              maxLines: 12,
              overflow: TextOverflow.ellipsis,
            ),
          );
        },
      );
    }
    return Container(
      color: Colors.black26,
      alignment: Alignment.center,
      child: const Icon(Icons.description, color: Colors.white70, size: 40),
    );
  }

  /// Dokument-Preview als Hintergrundbild (cover, centered) für PDF/PPTX/DOCX
  /// Fällt auf die normale Preview zurück, wenn keine Bildbytes verfügbar sind (z.B. TXT/RTF)
  Widget _buildDocumentPreviewBackground(AvatarMedia it) {
    if ((it.thumbUrl ?? '').trim().isNotEmpty) {
      return Image(
        image: _thumbnailProvider(it),
        fit: BoxFit.cover,
        errorBuilder: (context, error, stack) => _buildDocumentPreview(it),
      );
    }
    return _buildDocumentPreview(it, background: true);
  }

  Future<VideoPlayerController?> _videoControllerForThumb(String url) =>
      _thumbControllers.putIfAbsent(url, () => _openPreviewPlayer(url));

  Future<VideoPlayerController?> _openPreviewPlayer(String url) async {
    VideoPlayerController? controller;
    try {
      final fresh = await GalleryVideoPoster.refreshStorageUrl(url) ?? url;
      if (!mounted) return null;
      controller = VideoPlayerController.networkUrl(Uri.parse(fresh));
      await controller.initialize();
      return controller;
    } catch (_) {
      await controller?.dispose();
      return null;
    }
  }

  void _disposePreviewPlayers() {
    for (final pending in _thumbControllers.values) {
      unawaited(pending.then((player) async => player?.dispose()));
    }
    _thumbControllers.clear();
  }

  Future<void> _reopenCrop(AvatarMedia media) async {
    if (!_usable(media) ||
        _isProfileMedia(media) ||
        _cropPending ||
        media.avatarId != _effectiveAvatarId) {
      return;
    }
    final generation = _loadGeneration;
    final avatarId = _effectiveAvatarId;
    final owner = _galleryUid;
    bool current() =>
        owner != null &&
        owner == _galleryUid &&
        avatarId == _effectiveAvatarId &&
        _usable(media) &&
        _currentLoad(generation);
    if (!current()) return;
    _cropMedia = media;
    _cropPending = true;
    final loc = context.read<LocalizationService>();
    try {
      // Quelle beschaffen: Für Dokumente das generierte Preview-Bild verwenden
      Uint8List? bytes;
      if (media.type == AvatarMediaType.document) {
        final format = DocumentPreviewFormat.forFile(media.fileName);
        if (format != null) bytes = await _documentImagePreview(media, format);
      } else {
        final sourceUrl = media.type == AvatarMediaType.video
            ? _effectiveMediaUrl(media)
            : media.url;
        final response = await http.get(Uri.parse(sourceUrl));
        if (response.statusCode == 200) bytes = response.bodyBytes;
      }
      if (!current()) return;
      if (bytes == null || bytes.isEmpty) {
        // Fallback: Für reine Text-Dokumente (txt/md/rtf/csv) kein visuelles Cropping,
        // aber Aspect-Ratio einmalig auf 9:16 setzen, damit sie wie Portrait behandelt werden.
        if (media.type == AvatarMediaType.document) {
          final lower = media.fileName.toLowerCase();
          if (lower.endsWith('.txt') ||
              lower.endsWith('.md') ||
              lower.endsWith('.rtf') ||
              lower.endsWith('.csv')) {
            try {
              await _mediaSvc.updateGalleryMetadata(media, aspectRatio: 9 / 16);
            } catch (_) {}
            return;
          }
        }
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            buildErrorSnackBar(loc.t('campaignAdmin.previewUnavailable')),
          );
        }
        return;
      }

      // Bildmaße ermitteln, um Portrait/Landscape zu erkennen
      bool isPortraitImage = true;
      try {
        final codec = await ui.instantiateImageCodec(bytes);
        final frame = await codec.getNextFrame();
        final img = frame.image;
        final ar = img.width / img.height;
        isPortraitImage = ar < 1.0;
        img.dispose();
        codec.dispose();
      } catch (_) {}

      // Verwende das bestehende Crop-Dialog
      double currentAspect = _cropAspect;
      Uint8List? croppedBytes;
      final cropController =
          cyi.CropController(); // Neuer Controller für jeden Dialog
      bool isCropping = false;

      if (!mounted || !current()) return;
      final route = DialogRoute<void>(
        context: context,
        builder: (ctx) {
          if (!current()) return const SizedBox.shrink();
          return StatefulBuilder(
            builder: (ctx, setLocal) => AlertDialog(
              contentPadding: EdgeInsets.zero,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(12),
                side: const BorderSide(color: AppColors.magenta, width: 3),
              ),
              content: SizedBox(
                width: isPortraitImage ? 520 : 480,
                height: isPortraitImage
                    ? (MediaQuery.of(ctx).size.height * 0.82)
                    : 560,
                child: Column(
                  children: [
                    Padding(
                      padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
                      child: Row(
                        children: [
                          const Icon(Icons.crop, color: Colors.white70),
                          const SizedBox(width: 8),
                          InkWell(
                            onTap: () => setLocal(() => currentAspect = 9 / 16),
                            borderRadius: BorderRadius.circular(8),
                            child: Container(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 16,
                                vertical: 8,
                              ),
                              decoration: BoxDecoration(
                                gradient: currentAspect == 9 / 16
                                    ? const LinearGradient(
                                        colors: [
                                          Color(0xFFE91E63),
                                          AppColors.lightBlue,
                                          Color(0xFF00E5FF),
                                        ],
                                      )
                                    : null,
                                borderRadius: BorderRadius.circular(8),
                                border: Border.all(
                                  color: Colors.white24,
                                  width: 2,
                                ),
                              ),
                              child: Text(
                                '9:16',
                                style: TextStyle(
                                  color: currentAspect == 9 / 16
                                      ? Colors.white
                                      : Colors.white70,
                                ),
                              ),
                            ),
                          ),
                          const SizedBox(width: 8),
                          InkWell(
                            onTap: () => setLocal(() => currentAspect = 16 / 9),
                            borderRadius: BorderRadius.circular(8),
                            child: Container(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 16,
                                vertical: 8,
                              ),
                              decoration: BoxDecoration(
                                gradient: currentAspect == 16 / 9
                                    ? const LinearGradient(
                                        colors: [
                                          Color(0xFFE91E63),
                                          AppColors.lightBlue,
                                          Color(0xFF00E5FF),
                                        ],
                                      )
                                    : null,
                                borderRadius: BorderRadius.circular(8),
                                border: Border.all(
                                  color: Colors.white24,
                                  width: 2,
                                ),
                              ),
                              child: Text(
                                '16:9',
                                style: TextStyle(
                                  color: currentAspect == 16 / 9
                                      ? Colors.white
                                      : Colors.white70,
                                ),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                    Expanded(
                      child: cyi.Crop(
                        key: ValueKey(currentAspect),
                        controller: cropController,
                        image: bytes!,
                        aspectRatio: currentAspect,
                        withCircleUi: false,
                        onCropped: (cropResult) async {
                          if (!current() ||
                              !ctx.mounted ||
                              ModalRoute.of(ctx)?.isCurrent != true) {
                            return;
                          }
                          if (cropResult is cyi.CropSuccess) {
                            croppedBytes = cropResult.croppedImage;
                          }
                          if (!mounted) return;
                          _cropAspect = currentAspect;
                          Navigator.of(ctx).pop();
                        },
                      ),
                    ),
                    Padding(
                      padding: const EdgeInsets.fromLTRB(16, 12, 16, 16),
                      child: Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          // Abbrechen (light grey)
                          MouseRegion(
                            cursor: SystemMouseCursors.click,
                            child: TextButton(
                              onPressed: isCropping
                                  ? null
                                  : () => Navigator.pop(ctx),
                              style: TextButton.styleFrom(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 8,
                                  vertical: 12,
                                ),
                              ),
                              child: Text(
                                loc.t('buttons.cancel'),
                                style: TextStyle(
                                  color: Colors.grey.shade400,
                                  fontSize: 14,
                                ),
                              ),
                            ),
                          ),
                          // Zuschneiden (disabled: GMBC text, enabled: white button + GMBC text)
                          TextButton(
                            onPressed: isCropping
                                ? null
                                : () {
                                    if (!current() || isCropping) return;
                                    // Busy-Spinner aktivieren
                                    setLocal(() => isCropping = true);
                                    // Force crop auch wenn nicht bewegt wurde
                                    try {
                                      cropController.crop();
                                    } catch (e) {
                                      // Fallback: Croppe das ganze Bild
                                      croppedBytes = bytes;
                                      Navigator.of(ctx).pop();
                                    }
                                  },
                            style: TextButton.styleFrom(
                              backgroundColor: Colors.white,
                              padding: const EdgeInsets.symmetric(
                                horizontal: 24,
                                vertical: 12,
                              ),
                              shape: RoundedRectangleBorder(
                                borderRadius: BorderRadius.circular(8),
                              ),
                            ),
                            child: isCropping
                                ? const SizedBox(
                                    width: 18,
                                    height: 18,
                                    child: CircularProgressIndicator(
                                      strokeWidth: 2,
                                    ),
                                  )
                                : ShaderMask(
                                    shaderCallback: (bounds) =>
                                        const LinearGradient(
                                          colors: [
                                            Color(0xFFE91E63),
                                            AppColors.lightBlue,
                                            Color(0xFF00E5FF),
                                          ],
                                        ).createShader(bounds),
                                    child: Text(
                                      loc.t('avatars.details.cropImage'),
                                      style: const TextStyle(
                                        color: Colors.white,
                                        fontWeight: FontWeight.w600,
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
          );
        },
      );

      _cropRoute = route;
      await Navigator.of(context, rootNavigator: true).push(route);
      if (identical(_cropRoute, route)) _cropRoute = null;
      final crop = croppedBytes;
      if (crop == null || !current()) return;
      final db = FirebaseFirestore.instance;
      final avatarRef = db.collection('avatars').doc(avatarId);
      final folder = switch (media.type) {
        AvatarMediaType.image => 'images',
        AvatarMediaType.video => 'videos',
        AvatarMediaType.document => 'documents',
        AvatarMediaType.audio => throw StateError('Unsupported crop'),
      };
      final collection = avatarRef.collection(folder);
      final doc = collection.doc(media.documentId);
      final version = collection.doc().id;
      final decoded = img.decodeImage(crop);
      if (decoded == null) throw const FormatException('Invalid crop');
      final image = Uint8List.fromList(img.encodeJpg(decoded, quality: 95));
      final thumbnail = Uint8List.fromList(
        img.encodeJpg(
          img.copyResize(
            decoded,
            width: decoded.width > 360 ? 360 : decoded.width,
          ),
          quality: 75,
        ),
      );
      if (!current()) return;
      final storageFolder = FirebaseStorage.instance.ref(
        'avatars/$avatarId/$folder',
      );
      final thumb = storageFolder.child(
        'thumbs/${media.documentId}_$version.jpg',
      );
      final original = media.type == AvatarMediaType.image
          ? storageFolder.child('recrop_$version.jpg')
          : null;
      if (!mounted) return;
      final rights = original == null
          ? null
          : await MediaRights.ask(
              context,
              media.originalFileName ?? media.id,
              paid: _priceFor(media).amount > 0,
            );
      if (original != null && (rights == null || !current())) {
        return;
      }
      final job = await MediaRevision.start(
        avatarId: avatarId,
        id: version,
        collection: folder,
        documentId: media.documentId,
        paths: [thumb.fullPath, if (original != null) original.fullPath],
        rights: rights,
      );
      try {
        if (!current()) throw StateError('Gallery changed');
        final metadata = SettableMetadata(
          contentType: 'image/jpeg',
          customMetadata: {
            'mediaRevision': version,
            'mediaDocumentId': media.documentId,
            'mediaId': media.id,
            'type': media.type.name,
          },
        );
        await thumb.putOwnerData(
          media.type == AvatarMediaType.document ? image : thumbnail,
          metadata,
        );
        final thumbnailUrl = await thumb.getDownloadURL();
        String? replacement;
        if (original != null) {
          if (!current()) throw StateError('Gallery changed');
          await original.putOwnerData(image, metadata);
          replacement = await original.getDownloadURL();
        }
        if (!current()) throw StateError('Gallery changed');
        final saved = await db.runTransaction<bool>((tx) async {
          final row = (await tx.get(doc)).data();
          if (row == null ||
              (row['id'] ?? doc.id) != media.id ||
              AvatarMedia.fromMap(row).createdAt != media.createdAt) {
            return false;
          }
          if (row['thumbUrl'] == thumbnailUrl &&
              (original == null ||
                  (row['url'] == replacement &&
                      row['storagePath'] == original.fullPath))) {
            return true;
          }
          if (row['url'] != media.url || row['thumbUrl'] != media.thumbUrl) {
            return false;
          }
          await MediaService.requireGalleryEditable(tx, avatarRef, media);
          if (!current()) return false;
          job.publish(tx);
          tx.update(doc, {
            'thumbUrl': thumbnailUrl,
            if (original != null) ...{
              ...job.evidence(tx, replacement!),
              'url': replacement,
              'storagePath': original.fullPath,
              'cropSourceUrl': media.url,
              'cropOriginalUrl':
                  row['cropOriginalUrl'] ?? row['cropSourceUrl'] ?? media.url,
            },
            if (media.type != AvatarMediaType.video)
              'aspectRatio': currentAspect,
          });
          return true;
        });
        if (!saved) {
          throw StateError('Medium wurde inzwischen geändert.');
        }
      } catch (_) {
        unawaited(job.cancel());
        rethrow;
      }
      if (!_currentLoad(generation)) return;
      if (original != null) {
        _storage?.fileChanged(media, original.fullPath);
        _galleryProfile = _readGallerySettings(
          avatarId,
          generation,
          fresh: true,
        );
      }
      await _loadTab(media.type, fresh: true);
      if (!mounted ||
          !_currentLoad(generation) ||
          media.type == AvatarMediaType.document) {
        return;
      }
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(buildSuccessSnackBar(loc.t('avatars.details.savedTitle')));
    } catch (_) {
      if (mounted && current()) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(buildErrorSnackBar(loc.t('avatars.details.saveFailed')));
      }
    } finally {
      if (generation == _loadGeneration && identical(_cropMedia, media)) {
        _cropMedia = null;
        _cropPending = false;
      }
    }
  }

  Future<void> _openViewer(AvatarMedia media) async {
    if (!_usable(media)) return;
    // Audio: kein spezieller Viewer → Tags-Dialog
    if (media.type == AvatarMediaType.audio) {
      await _showTagsDialog(media);
      return;
    }

    // Bestimme Kategorie: Portrait/Landscape + Image/Video
    final isPortrait = _isPortraitMedia(media);
    final mediaType = media.type;

    // Filtere nur Medien der gleichen Kategorie
    final filteredMedia = _items.where((m) {
      return m.type == mediaType &&
          _isPortraitMedia(m) == isPortrait &&
          _usable(m);
    }).toList();

    // Finde Index in gefilterter Liste
    final currentIndex = filteredMedia.indexWhere(media.isSameItem);
    if (currentIndex < 0) return;

    final generation = _loadGeneration;
    if (!_currentLoad(generation) || _viewerRoute != null) return;
    final route = DialogRoute<void>(
      context: context,
      builder: (ctx) => _MediaViewerDialog(
        initialMedia: media,
        allMedia: filteredMedia,
        initialIndex: currentIndex,
        onCropRequest: (m) {
          if (!_currentLoad(generation) ||
              _isProfileMedia(m) ||
              !ctx.mounted ||
              ModalRoute.isCurrentOf(ctx) != true) {
            return;
          }
          Navigator.pop(ctx);
          unawaited(_reopenCrop(m));
        },
        buildPriceBadge: (item) => ValueListenableBuilder<int>(
          valueListenable: _priceRevision,
          builder: (context, _, _) {
            final current = _items.where(item.isSameItem).firstOrNull;
            if (current == null || _isProfileMedia(current)) {
              return const SizedBox.shrink();
            }
            return MediaPriceBadge(
              price: _priceFor(current),
              inViewer: true,
              onPressed: () => _openMediaPricingDialog(current),
            );
          },
        ),
        buildPreview: _buildStaticPreview,
      ),
    );
    _viewerMedia = filteredMedia;
    _viewerRoute = route;
    try {
      await Navigator.of(context, rootNavigator: true).push(route);
    } finally {
      if (identical(_viewerRoute, route)) {
        _viewerMedia = const [];
        _viewerRoute = null;
      }
    }
  }

  /// Prüft ob Medium Portrait-Format hat (Höhe > Breite)
  bool _isPortraitMedia(AvatarMedia media) {
    // Nutze aspectRatio (width / height)
    // Portrait: aspectRatio < 1.0 (z.B. 9/16 = 0.5625)
    // Landscape: aspectRatio > 1.0 (z.B. 16/9 = 1.7778)
    if (media.aspectRatio != null) {
      return media.aspectRatio! < 1.0;
    }
    // Fallback: Prüfe "portrait" in Tags
    if (media.tags != null && media.tags!.contains('portrait')) {
      return true;
    }
    // Standard: Landscape (wenn keine Info verfügbar)
    return false;
  }

  /// Liefert die effektiv zu ladende URL für ein Media-Item.
  /// Nutzt bevorzugt `thumbUrl` und wandelt gs://-Pfade in HTTPS-URLs um,
  /// damit Web-Clients Thumbnails nach dem Bucket-Wechsel sicher laden können.
  String _effectiveMediaUrl(AvatarMedia media) {
    final raw = (media.thumbUrl != null && media.thumbUrl!.isNotEmpty)
        ? media.thumbUrl!
        : media.url;
    return _resolveStorageUrl(raw);
  }

  String _resolveStorageUrl(String url) =>
      GalleryVideoPoster.resolveStorageUrl(url);

  ResolvedMediaPrice _priceFor(AvatarMedia media) =>
      media.resolvePrice(_globalPricing[media.type.name]);

  Future<bool> _saveMediaPricing(
    AvatarMedia media,
    Map<String, dynamic> changes,
  ) async {
    final generation = _loadGeneration;
    if (!_currentLoad(generation) ||
        media.avatarId != _effectiveAvatarId ||
        !_usable(media) ||
        _isProfileMedia(media) ||
        !_items.any(media.isSamePriceSource)) {
      return false;
    }
    if (changes['useGlobalPrice'] == true &&
        _globalPricing[media.type.name]?['enabled'] != true) {
      return false;
    }

    final key = media.identity;
    if (!_pendingPrices.add(key)) return false;
    try {
      final before = _items.firstWhere(media.isSamePriceSource);
      final standard = _globalPricing[media.type.name] as Map?;
      final after = AvatarMedia.fromMap({...before.toMap(), ...changes});
      final price = after.resolvePrice(standard);
      if (!supportedMediaCurrency(price.currency) &&
          changes['isFree'] != true) {
        return false;
      }
      final paid = price.amount > 0;
      final switched = paid && before.resolvePrice(standard).amount == 0;
      MediaRights? rights;
      final downgraded =
          !paid &&
          before.resolvePrice(standard).amount > 0 &&
          changes.isNotEmpty;
      if (downgraded) changes = {...changes, 'saleSuspended': true};
      if (changes.isEmpty ||
          switched ||
          paid &&
              !before.hasSaleRightsFor(_galleryUid) &&
              changes.keys.any(
                (key) => key != 'releaseDate' && key != 'explicitContent',
              )) {
        rights = await MediaRights.ask(
          context,
          before.originalFileName ?? before.id,
          paid: true,
        );
        if (rights == null || !_currentLoad(generation)) return false;
      }
      if (!_usable(media)) return false;
      await _mediaSvc.savePrice(media, changes, rights: rights);
      final persisted = rights == null
          ? null
          : (await _mediaSvc
                    .collection(media.avatarId, media.type)
                    .doc(media.documentId)
                    .get(const GetOptions(source: Source.server)))
                .data();
      if (!mounted || !_currentLoad(generation)) return false;
      final index = _items.indexWhere(media.isSamePriceSource);
      if (index < 0) return false;
      final saved = identical(before, _items[index])
          ? AvatarMedia.fromMap({
              ..._items[index].toMap(),
              ...changes,
              ...?persisted,
            }, documentId: media.documentId)
          : _items[index];
      setState(() => _items[index] = saved);
      _priceRevision.value++;
      if (changes.containsKey('useGlobalPrice')) {
        ScaffoldMessenger.of(context)
          ..removeCurrentSnackBar()
          ..showSnackBar(
            buildSuccessSnackBar(
              describeMediaPrice(
                _priceFor(saved),
                context.read<LocalizationService>(),
              ),
            ),
          );
      }
      return true;
    } catch (error) {
      if (error is! FirebaseException && error is! StateError) rethrow;
      if (mounted && _currentLoad(generation)) {
        ScaffoldMessenger.of(context).showSnackBar(
          buildErrorSnackBar(
            context.read<LocalizationService>().t('avatars.details.saveFailed'),
          ),
        );
      }
      return false;
    } finally {
      _pendingPrices.remove(key);
    }
  }

  Future<void> _openMediaPricingDialog(AvatarMedia media) async {
    if (!_usable(media)) return;
    final generation = _loadGeneration;
    final draft = MediaPriceDraft();
    await showDialog<void>(
      context: context,
      builder: (ctx) => ValueListenableBuilder<int>(
        valueListenable: _priceRevision,
        child: _buildStaticPreview(media, compact: true),
        builder: (ctx, _, preview) {
          final current = _items.where(media.isSamePriceSource).firstOrNull;
          if (!_currentLoad(generation) ||
              current == null ||
              !_usable(current) ||
              _isProfileMedia(current)) {
            WidgetsBinding.instance.addPostFrameCallback((_) {
              if (ctx.mounted && ModalRoute.of(ctx)?.isCurrent == true) {
                Navigator.of(ctx).pop();
              }
            });
            return const SizedBox.shrink();
          }
          return MediaPriceDialog(
            media: current,
            sellerUid: _galleryUid,
            standard: _globalPricing[current.type.name],
            draft: draft,
            preview:
                current.url == media.url &&
                    current.thumbUrl == media.thumbUrl &&
                    current.originalFileName == media.originalFileName
                ? preview!
                : _buildStaticPreview(current, compact: true),
            onSave: (changes) async {
              final saved = await _saveMediaPricing(current, changes);
              if (saved &&
                  changes['useGlobalPrice'] == false &&
                  ctx.mounted &&
                  ModalRoute.of(ctx)?.isCurrent == true) {
                Navigator.of(ctx).pop();
              }
              return saved;
            },
          );
        },
      ),
    );
  }

  /// Audio-Preview für Tags-Dialog im Audio-Card-Style
  Widget _buildAudioPreviewForDialog(AvatarMedia media) {
    final isPlaying = _playingAudioUrl == media.url;
    final progress = _audioProgress[media.url] ?? 0.0;
    final currentTime = _audioCurrentTime[media.url] ?? Duration.zero;
    final totalTime = _audioTotalTime[media.url] ?? Duration.zero;
    final fileName = media.fileName;

    return Container(
      height: 180,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(12),
        gradient: const LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [Color(0xFF1A1A1A), Color(0xFF0A0A0A)],
        ),
      ),
      child: Stack(
        children: [
          // Waveform Thumbnail aus DB (0.5 opacity)
          if (media.thumbUrl != null)
            Positioned(
              left: 20,
              right: 20,
              top: 0,
              bottom: 32,
              child: Center(
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(4),
                  child: Opacity(
                    opacity: 0.5,
                    child: Image.network(
                      _effectiveMediaUrl(media),
                      fit: BoxFit.contain,
                      errorBuilder: (context, error, stackTrace) => Container(
                        color: Colors.black26,
                        child: const Icon(
                          Icons.audiotrack,
                          color: Colors.white54,
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          // Progress-Waveform ÜBER dem Thumbnail
          Positioned(
            left: 20,
            right: 20,
            top: 0,
            bottom: 32, // Minimaler Platz für Name/Zeit unten (32px total)
            child: GestureDetector(
              onTap: () {
                _toggleAudioPlayback(media);
                // Dialog neu bauen, damit Play/Pause Icon aktualisiert wird
                if (mounted) setState(() {});
              },
              child: Center(
                child: ClipRect(
                  clipBehavior: Clip.hardEdge,
                  child: LayoutBuilder(
                    builder: (context, constraints) {
                      return _buildCompactWaveform(
                        availableWidth: constraints.maxWidth,
                        progress: progress,
                      );
                    },
                  ),
                ),
              ),
            ),
          ),
          // Play/Pause + Restart Buttons ÜBER der Waveform, VERTIKAL MITTIG (höherer Z-Index)
          Positioned(
            left: 0,
            right: 0,
            top: 0,
            bottom: 32, // Minimaler Platz für Name/Zeit unten (32px total)
            child: Center(
              child: GalleryAudioControls(
                playing: isPlaying,
                progress: progress,
                inDialog: true,
                onToggle: () => _toggleAudioPlayback(media),
                onRestart: () => _restartAudio(media),
              ),
            ),
          ),
          // NAME und ZEIT - ABSTAND REDUZIERT (roter Kasten!)
          Positioned(
            left: 20,
            right: 20,
            bottom: 25, // 25% nach oben - nicht zu viel!
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.center,
              mainAxisSize: MainAxisSize.min,
              children: [
                // Dateiname OBEN
                Text(
                  fileName,
                  style: const TextStyle(
                    color: Colors.white54,
                    fontSize: 12,
                    fontWeight: FontWeight.w400,
                  ),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  textAlign: TextAlign.center,
                ),
                const SizedBox(height: 1),
                // Zeit UNTEN
                GalleryAudioTime(elapsed: currentTime, total: totalTime),
              ],
            ),
          ),
        ],
      ),
    );
  }

  /// Generiere intelligente Tag-Vorschläge aus Dateinamen
  List<String> _generateSmartTags(AvatarMedia media) {
    // Dateiname extrahieren
    final fileName = media.fileName;

    // Stopp-Wörter Liste (case-insensitive)
    final stopWords = [
      'audio',
      'the',
      'track',
      'song',
      'music',
      'file',
      'recording',
      'mix',
      'version',
      'edit',
      'final',
      'mp3',
      'wav',
      'flac',
      'm4a',
      'aac',
      'ogg',
    ];

    // Dateiendung entfernen und bereinigen
    String cleaned = fileName
        .replaceAll(
          RegExp(
            r'\.(mp3|wav|m4a|flac|aac|ogg|mp4|mov|avi)$',
            caseSensitive: false,
          ),
          '',
        )
        .replaceAll(RegExp(r'\s*[Pp]t\.?\s*\d+'), '') // "Pt.2", "pt2" entfernen
        .replaceAll(RegExp(r'\s*[Tt]eil\s*\d+'), '') // "Teil 2" entfernen
        .replaceAll(
          RegExp(r'[_\-]+'),
          ' ',
        ) // Unterstriche/Bindestriche → Leerzeichen
        .replaceAll(RegExp(r'[\(\)\[\]{}]'), '') // Klammern entfernen
        .replaceAll(RegExp(r'\d+'), '') // Zahlen entfernen
        .replaceAll(RegExp(r'\s+'), ' ') // Mehrfache Leerzeichen
        .trim();

    // In Wörter splitten
    final words = cleaned.split(' ');

    // Filtere und bereinige Tags
    final tags = words
        .where((word) => word.length >= 3) // Mindestens 3 Zeichen
        .where(
          (word) => !stopWords.contains(word.toLowerCase()),
        ) // Stopp-Wörter raus
        .map((word) => word.trim().toLowerCase())
        .where((word) => word.isNotEmpty)
        .toSet() // Duplikate entfernen
        .toList();

    // Falls keine Tags übrig: Verwende ersten Teil des Dateinamens
    if (tags.isEmpty && fileName.isNotEmpty) {
      final fallback = fileName.split(RegExp(r'[_\-\.\s]')).first.toLowerCase();
      if (fallback.length >= 3 && !stopWords.contains(fallback)) {
        tags.add(fallback);
      }
    }

    // Fallback je nach Typ
    if (tags.isEmpty) {
      if (media.type == AvatarMediaType.audio) {
        tags.add('audio');
      } else if (media.type == AvatarMediaType.video) {
        tags.add('video');
      } else if (media.type == AvatarMediaType.image) {
        tags.add('image');
      } else if (media.type == AvatarMediaType.document) {
        tags.add('document');
      }
    }

    return tags;
  }

  /// Zeigt Dialog zum Anzeigen und Bearbeiten der Tags
  Future<void> _showTagsDialog(AvatarMedia media) async {
    if (!_usable(media)) return;
    // Ursprüngliche Tags (falls vorhanden) oder intelligente Vorschläge
    final originalTags = media.tags ?? [];
    final smartTags = _generateSmartTags(media);

    // Start mit den ursprünglichen Tags (oder Smart Tags wenn keine vorhanden)
    final controller = TextEditingController(
      text: originalTags.isNotEmpty
          ? originalTags.join(', ')
          : smartTags.join(', '),
    );
    final initialText = controller.text;

    // State für Vorschläge/Verwerfen Toggle
    bool showingSuggestions = false;
    bool saving = false;
    String? savedText; // Text vor dem Wechsel zu Vorschlägen

    // Timer für Live-Update des Play/Pause Icons
    Timer? updateTimer;

    await showDialog(
      context: context,
      barrierDismissible: false,
      builder: (ctx) {
        final loc = ctx.watch<LocalizationService>();
        final dialog = StatefulBuilder(
          builder: (context, setDialogState) {
            // Timer starten für kontinuierliche Updates (mit setDialogState)
            if (media.type == AvatarMediaType.audio) {
              updateTimer ??= Timer.periodic(
                const Duration(milliseconds: 100),
                (_) {
                  if (context.mounted) {
                    setDialogState(() {});
                  }
                },
              );
            }
            final hasChanged = controller.text != initialText && !saving;

            return Align(
              alignment: Alignment.topCenter,
              child: Padding(
                padding: const EdgeInsets.only(
                  top: 100.0,
                  left: 16.0,
                  right: 16.0,
                ),
                child: Material(
                  color: Colors.transparent,
                  child: Container(
                    width: 400, // Maximal 400px Breite
                    constraints: const BoxConstraints(maxWidth: 400),
                    decoration: BoxDecoration(
                      color:
                          Theme.of(context).dialogTheme.backgroundColor ??
                          Theme.of(context).cardColor,
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: SingleChildScrollView(
                      child: Padding(
                        padding: const EdgeInsets.all(24.0),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            // Action Buttons OBEN (über dem Bild)
                            Row(
                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                              children: [
                                // Abbrechen als einfacher Text-Link
                                MouseRegion(
                                  cursor: SystemMouseCursors.click,
                                  child: TextButton(
                                    onPressed: saving
                                        ? null
                                        : () => Navigator.pop(ctx),
                                    style: TextButton.styleFrom(
                                      padding: const EdgeInsets.symmetric(
                                        horizontal: 8,
                                        vertical: 12,
                                      ),
                                    ),
                                    child: Text(
                                      loc.t('buttons.cancel'),
                                      style: TextStyle(
                                        color: Colors.grey.shade400,
                                        fontSize: 14,
                                      ),
                                    ),
                                  ),
                                ),
                                // Speichern mit weißem Background wenn aktiv
                                TextButton(
                                  onPressed: hasChanged
                                      ? () async {
                                          if (saving) return;
                                          setDialogState(() => saving = true);
                                          final nav = Navigator.of(ctx);
                                          final messenger =
                                              ScaffoldMessenger.of(context);
                                          final newTags = controller.text
                                              .split(',')
                                              .map((tag) => tag.trim())
                                              .where((tag) => tag.isNotEmpty)
                                              .toList();

                                          final generation = _loadGeneration;
                                          try {
                                            if (!_usable(media)) {
                                              throw StateError(
                                                'Gallery changed',
                                              );
                                            }
                                            await _mediaSvc
                                                .updateGalleryMetadata(
                                                  media,
                                                  tags: newTags,
                                                );
                                          } catch (error) {
                                            if (context.mounted) {
                                              setDialogState(
                                                () => saving = false,
                                              );
                                              messenger.showSnackBar(
                                                buildErrorSnackBar(
                                                  context
                                                      .read<
                                                        LocalizationService
                                                      >()
                                                      .t(
                                                        'avatars.details.saveError',
                                                        params: {
                                                          'msg': error
                                                              .toString(),
                                                        },
                                                      ),
                                                ),
                                              );
                                            }
                                            return;
                                          }
                                          if (!_currentLoad(generation) ||
                                              !ctx.mounted) {
                                            return;
                                          }
                                          final index = _items.indexWhere(
                                            (item) => item.isSameItem(media),
                                          );
                                          if (index >= 0) {
                                            setState(() {
                                              _items[index] =
                                                  AvatarMedia.fromMap(
                                                    {
                                                      ..._items[index].toMap(),
                                                      'tags': newTags,
                                                    },
                                                    documentId:
                                                        media.documentId,
                                                  );
                                            });
                                          }
                                          nav.pop();
                                          messenger.showSnackBar(
                                            buildSuccessSnackBar(
                                              loc.t(
                                                'gallery.tagsSaved',
                                                params: {
                                                  'count': '${newTags.length}',
                                                },
                                              ),
                                            ),
                                          );
                                        }
                                      : null,
                                  style: TextButton.styleFrom(
                                    backgroundColor: hasChanged
                                        ? Colors.white
                                        : Colors.transparent,
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 16,
                                      vertical: 12,
                                    ),
                                    shape: RoundedRectangleBorder(
                                      borderRadius: BorderRadius.circular(8),
                                    ),
                                  ),
                                  child: ShaderMask(
                                    shaderCallback: (bounds) =>
                                        const LinearGradient(
                                          colors: [
                                            Color(0xFFE91E63),
                                            AppColors.lightBlue,
                                            Color(0xFF00E5FF),
                                          ],
                                        ).createShader(bounds),
                                    child: Text(
                                      loc.t('avatars.details.saveTooltip'),
                                      style: TextStyle(
                                        color: hasChanged
                                            ? Colors.white
                                            : Colors.white30,
                                        fontWeight: FontWeight.w600,
                                      ),
                                    ),
                                  ),
                                ),
                              ],
                            ),
                            const SizedBox(height: 16),
                            // Media Preview - Audio im Audio-Card-Style
                            if (media.type == AvatarMediaType.audio)
                              _buildAudioPreviewForDialog(media)
                            else
                              Center(
                                child: SizedBox(
                                  child: ConstrainedBox(
                                    constraints: BoxConstraints(
                                      maxHeight:
                                          (media.aspectRatio ?? 9 / 16) < 1
                                          ? 294
                                          : 224,
                                    ),
                                    child: AspectRatio(
                                      aspectRatio:
                                          media.aspectRatio ?? (9 / 16),
                                      child: _buildStaticPreview(media),
                                    ),
                                  ),
                                ),
                              ),
                            const SizedBox(height: 16),
                            // Header mit Vorschläge/Verwerfen Icon-Button RECHTS neben Text
                            Row(
                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                              crossAxisAlignment: CrossAxisAlignment.center,
                              children: [
                                // "Audio-Tags" Text LINKS
                                Text(
                                  "${loc.t('campaignShop.${media.type.name}')} · ${loc.t('gallery.tags')}",
                                  style: Theme.of(context).textTheme.titleLarge,
                                ),
                                // Vorschläge/Verwerfen Icon-Button RECHTS (wie Navi-Buttons)
                                Tooltip(
                                  message: showingSuggestions
                                      ? loc.t('fan.reject')
                                      : loc.t('gallery.suggestions'),
                                  child: Container(
                                    width: 36,
                                    height: 36,
                                    decoration: BoxDecoration(
                                      shape: BoxShape.circle,
                                      gradient: const LinearGradient(
                                        begin: Alignment.topLeft,
                                        end: Alignment.bottomRight,
                                        colors: [
                                          Color(0xFFE91E63), // Magenta
                                          AppColors.lightBlue, // Blue
                                          Color(0xFF00E5FF), // Cyan
                                        ],
                                        stops: [0.0, 0.5, 1.0],
                                      ),
                                    ),
                                    child: IconButton(
                                      padding: EdgeInsets.zero,
                                      iconSize: 18,
                                      icon: Icon(
                                        showingSuggestions
                                            ? Icons.close
                                            : Icons.auto_awesome,
                                        color: Colors.white,
                                      ),
                                      onPressed: () {
                                        setDialogState(() {
                                          if (!showingSuggestions) {
                                            // Zu Vorschlägen wechseln
                                            savedText = controller.text;
                                            controller.text = smartTags.join(
                                              ', ',
                                            );
                                            showingSuggestions = true;
                                          } else {
                                            // Vorschläge verwerfen → zurück zum gespeicherten Text
                                            controller.text = savedText ?? '';
                                            showingSuggestions = false;
                                            savedText = null;
                                          }
                                        });
                                      },
                                    ),
                                  ),
                                ),
                              ],
                            ),
                            const SizedBox(height: 8),
                            CustomTextArea(
                              label: loc.t('gallery.tagLabel'),
                              controller: controller,
                              hintText: media.type == AvatarMediaType.video
                                  ? loc.t('gallery.videoTagsHint')
                                  : media.type == AvatarMediaType.audio
                                  ? loc.t('gallery.audioTagsHint')
                                  : loc.t('gallery.imageTagsHint'),
                              onChanged: (_) => setDialogState(() {}),
                              minLines: 3,
                              maxLines: 5,
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            );
          },
        );
        return _guardEditor(media, dialog);
      },
    );

    // Timer stoppen nach Dialog-Schließung
    updateTimer?.cancel();
  }

  /// Audio Card - schmale Darstellung
  Widget _buildAudioCard(
    AvatarMedia it,
    double width,
    double? height, // Nullable für Auto-Height
    bool isInPlaylist,
    List<Playlist> usedInPlaylists,
    bool selected,
  ) {
    // Audio Player State für diese Card
    final isPlaying = _playingAudioUrl == it.url;
    final progress = _audioProgress[it.url] ?? 0.0;
    final currentTime = _audioCurrentTime[it.url] ?? Duration.zero;
    final totalTime = _audioTotalTime[it.url] ?? Duration.zero;

    // Verwende originalen Dateinamen (OHNE Pfad) oder Fallback aus URL
    final fileName = it.fileName;

    return SizedBox(
      width: width,
      child: Container(
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(8),
          gradient: const LinearGradient(
            begin: Alignment.topLeft,
            end: Alignment.bottomRight,
            colors: [
              Color(0x80E91E63), // Magenta 50% opacity
              Color(0x8000B0FF), // Blue 50% opacity
              Color(0x8000E5FF), // Cyan 50% opacity
            ],
            stops: [0.0, 0.5, 1.0],
          ),
        ),
        child: Container(
          margin: const EdgeInsets.all(1), // 1px für Border
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(7), // 8 - 1 = 7
            gradient: const LinearGradient(
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
              colors: [Color(0xFF1A1A1A), Color(0xFF0A0A0A)],
            ),
          ),
          clipBehavior: Clip.hardEdge, // Verhindert Overflow
          child: Column(
            mainAxisSize: MainAxisSize.min, // Auto-Height!
            children: [
              if (!_isDeleteMode)
                Align(
                  alignment: Alignment.centerRight,
                  child: PreparedAnswersEditor(
                    media: it,
                    previewImage: () => _fileFaqImage(it),
                  ),
                ),
              // OBERER CONTAINER: Waveform + Controls
              SizedBox(
                height: 78,
                child: Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Stack(
                    children: [
                      // Waveform Thumbnail aus DB (0.5 opacity)
                      if (it.thumbUrl != null && it.thumbUrl!.isNotEmpty)
                        Positioned.fill(
                          left: 8,
                          right: 8,
                          child: ClipRRect(
                            borderRadius: BorderRadius.circular(4),
                            child: Opacity(
                              opacity: 0.5,
                              child: Image(
                                image: _thumbnailProvider(it),
                                fit: BoxFit.contain,
                                errorBuilder: (context, error, stackTrace) =>
                                    Container(
                                      color: Colors.black26,
                                      child: const Icon(
                                        Icons.audiotrack,
                                        color: Colors.white54,
                                      ),
                                    ),
                              ),
                            ),
                          ),
                        ),
                      // Waveform mit GMBC-Progress-Färbung (wie Timeline-Overlay)
                      Positioned.fill(
                        left: 8,
                        right: 8,
                        child: ClipRRect(
                          borderRadius: BorderRadius.circular(4),
                          child: LayoutBuilder(
                            builder: (context, constraints) {
                              return _buildCompactWaveform(
                                availableWidth: constraints.maxWidth,
                                progress: progress,
                              );
                            },
                          ),
                        ),
                      ),
                      // Play/Pause + Restart Controls (links)
                      Positioned(
                        left: 8,
                        top: 0,
                        bottom: 0,
                        child: Center(
                          child: GalleryAudioControls(
                            playing: isPlaying,
                            progress: progress,
                            onToggle: () => _toggleAudioPlayback(it),
                            onRestart: () => _restartAudio(it),
                          ),
                        ),
                      ),
                      // Tag + Delete Icons (rechts) - HORIZONTAL - DELETE ZUERST!
                      Positioned(
                        right: 8,
                        top: 0,
                        bottom: 0,
                        child: Center(
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              // DELETE ICON ZUERST (ganz rechts)
                              InkWell(
                                onTap: () => _toggleDeleteSelection(it),
                                child: Container(
                                  padding: const EdgeInsets.all(6),
                                  decoration: BoxDecoration(
                                    shape: BoxShape.circle,
                                    color: selected
                                        ? null
                                        : const Color(0x30000000),
                                    gradient: selected
                                        ? const LinearGradient(
                                            colors: [
                                              AppColors.magenta,
                                              AppColors.lightBlue,
                                            ],
                                          )
                                        : null,
                                    border: Border.all(
                                      color: selected
                                          ? AppColors.lightBlue.withValues(
                                              alpha: 0.7,
                                            )
                                          : const Color(0x66FFFFFF),
                                    ),
                                  ),
                                  child: const Icon(
                                    Icons.delete_outline,
                                    color: Colors.white,
                                    size: 14,
                                  ),
                                ),
                              ),
                              // TAG ICON LINKS DAVON
                              if (!_isDeleteMode) const SizedBox(width: 4),
                              if (!_isDeleteMode)
                                InkWell(
                                  onTap: () => _showTagsDialog(it),
                                  child: Container(
                                    padding: const EdgeInsets.all(6),
                                    decoration: BoxDecoration(
                                      shape: BoxShape.circle,
                                      color: const Color(
                                        0x30000000,
                                      ), // Wie Trash
                                      border: Border.all(
                                        color: const Color(0x66FFFFFF),
                                      ),
                                    ),
                                    child: const Icon(
                                      Icons.label_outline,
                                      color: Colors.white, // Weiß ohne Gradient
                                      size: 14,
                                    ),
                                  ),
                                ),
                            ],
                          ),
                        ),
                      ),
                      // Playlist Icon (oben links)
                      if (isInPlaylist && !_isDeleteMode)
                        Positioned(
                          left: 6,
                          top: 6,
                          child: Container(
                            width: 24,
                            height: 24,
                            decoration: BoxDecoration(
                              shape: BoxShape.circle,
                              color: AppColors.accentGreenDark,
                              border: Border.all(
                                color: Colors.white.withValues(alpha: 0.7),
                              ),
                            ),
                            child: IconButton(
                              padding: EdgeInsets.zero,
                              icon: const Icon(
                                Icons.playlist_play,
                                color: Colors.white,
                                size: 12,
                              ),
                              onPressed: () =>
                                  _showPlaylistsDialog(it, usedInPlaylists),
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
              ),
              // MITTLERER CONTAINER: Name, Zeit, Tags
              Container(
                padding: const EdgeInsets.only(
                  left: 8,
                  right: 8,
                  bottom: 0,
                  top: 5,
                ),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    // FileName + Cover Icon Stack
                    Row(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        Flexible(
                          child: Text(
                            fileName,
                            style: const TextStyle(
                              color: Colors.white54,
                              fontSize: 12,
                              fontWeight: FontWeight.w400,
                            ),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            textAlign: TextAlign.center,
                          ),
                        ),
                        const SizedBox(width: 8),
                        _buildAudioCoverButton(it),
                      ],
                    ),
                    const SizedBox(height: 2),
                    GalleryAudioTime(elapsed: currentTime, total: totalTime),
                    if (it.tags != null && it.tags!.isNotEmpty) ...[
                      const SizedBox(height: 2),
                      ShaderMask(
                        shaderCallback: (bounds) => const LinearGradient(
                          begin: Alignment.centerLeft,
                          end: Alignment.centerRight,
                          colors: [
                            Color(0xFFE91E63),
                            AppColors.lightBlue,
                            Color(0xFF00E5FF),
                          ],
                          stops: [0.0, 0.5, 1.0],
                        ).createShader(bounds),
                        child: Text(
                          it.tags!.join(', '),
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 10,
                            fontWeight: FontWeight.w300,
                          ),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          textAlign: TextAlign.center,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              const SizedBox(height: 15),
              MediaPriceEditor(
                key: ValueKey((
                  _loadGeneration,
                  it.identity,
                  it.priceSourceVersion,
                )),
                media: it,
                sellerUid: _galleryUid,
                standard: _globalPricing[it.type.name],
                draft: _audioPriceDrafts.putIfAbsent((
                  it.documentId,
                  it.priceSourceVersion,
                ), MediaPriceDraft.new),
                onSave: (changes) => _saveMediaPricing(it, changes),
              ),
            ],
          ),
        ),
      ),
    );
  }

  /// Kompakte Waveform für Audio-Cards (1:1 wie im Timeline-Overlay)
  Widget _buildCompactWaveform({
    required double availableWidth,
    double progress = 0.0,
  }) {
    // Berechne Anzahl der Striche basierend auf verfügbarer Breite
    // Jeder Strich: 1.2px breit, kein Abstand (spaceBetween verteilt automatisch)
    final barCount = (availableWidth / 1.4).floor().clamp(50, 300);

    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      crossAxisAlignment: CrossAxisAlignment.center,
      children: List.generate(barCount, (index) {
        final heights = [
          0.3,
          0.5,
          0.7,
          0.9,
          0.6,
          0.4,
          0.8,
          0.5,
          0.7,
          0.3,
          0.6,
          0.8,
          0.4,
          0.9,
          0.5,
          0.7,
          0.3,
          0.6,
          0.4,
          0.8,
          0.5,
          0.7,
          0.6,
          0.9,
          0.4,
          0.8,
          0.5,
          0.6,
          0.3,
          0.7,
          0.4,
          0.6,
          0.8,
          0.5,
          0.9,
          0.3,
          0.7,
          0.6,
          0.4,
          0.8,
          0.5,
          0.7,
          0.4,
          0.6,
          0.9,
          0.3,
          0.8,
          0.5,
          0.7,
          0.4,
        ];
        final height = heights[index % heights.length];

        // Berechne ob dieser Strich schon abgespielt wurde
        final barPosition = index / barCount;
        final isPlayed = barPosition <= progress;

        return Container(
          width: 1.2,
          height: 54.43 * height,
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(0.6),
            gradient: LinearGradient(
              begin: Alignment.bottomCenter,
              end: Alignment.topCenter,
              colors: isPlayed
                  ? const [
                      Color(0xFFE91E63), // Magenta
                      AppColors.lightBlue, // Blue
                      Color(0xFF00E5FF), // Cyan
                    ]
                  : const [
                      Colors.transparent,
                      Colors.transparent,
                      Colors.transparent,
                    ],
              stops: const [0.0, 0.5, 1.0],
            ),
          ),
        );
      }),
    );
  }

  int? _taggingGeneration;

  /// Aktualisiert Tags für bestehende Bilder ohne Tags
  Future<void> _updateExistingImageTags() async {
    final generation = _loadGeneration;
    final avatarId = _effectiveAvatarId;
    if (avatarId.isEmpty || generation == _taggingGeneration) return;
    setState(() => _taggingGeneration = generation);
    try {
      await _loadTab(AvatarMediaType.image);
      if (!_currentLoad(generation)) return;
      final visit = AvatarSectionSession.lookup(avatarId);
      final updatedTags = <(String, String), List<String>>{};
      bool currentImage(AvatarMedia image) =>
          _currentLoad(generation) &&
          _usable(image) &&
          _galleryUid != null &&
          identical(AvatarSectionSession.lookup(avatarId), visit) &&
          _items.any(
            (row) =>
                row.id == image.id &&
                row.url == image.url &&
                (row.tags == null || row.tags!.isEmpty),
          );
      // Finde Bilder ohne Tags
      final imagesWithoutTags = _items
          .where(
            (item) =>
                item.type == AvatarMediaType.image &&
                _usable(item) &&
                !_isProfileMedia(item) &&
                (item.tags == null || item.tags!.isEmpty),
          )
          .toList();

      if (imagesWithoutTags.isEmpty) {
        debugPrint('✅ Alle Bilder haben bereits Tags');
        return;
      }

      if (!mounted) return;
      final loc = context.read<LocalizationService>();
      final consent = await showDialog<bool>(
        context: context,
        builder: (dialog) => AlertDialog(
          content: Text(
            loc.t(
              'gallery.analyzeExisting',
              params: {'count': imagesWithoutTags.length.toString()},
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(dialog, false),
              child: Text(loc.t('buttons.cancel')),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(dialog, true),
              child: Text(loc.t('avatars.details.confirmApply')),
            ),
          ],
        ),
      );
      if (consent != true || !_currentLoad(generation)) return;

      debugPrint(
        '🔄 Aktualisiere Tags für ${imagesWithoutTags.length} Bilder...',
      );

      for (int i = 0; i < imagesWithoutTags.length; i++) {
        if (!_currentLoad(generation)) return;
        final image = imagesWithoutTags[i];
        try {
          debugPrint(
            '📸 Analysiere Bild ${i + 1}/${imagesWithoutTags.length}...',
          );

          Future<List<String>> analyze() async {
            if (!currentImage(image)) throw StateError('Gallery changed');
            if (kIsWeb) {
              final response = await http.get(
                Uri.parse(_resolveStorageUrl(image.url)),
              );
              if (!currentImage(image)) throw StateError('Gallery changed');
              if (response.statusCode != 200)
                throw StateError('Download failed');
              return _visionSvc.analyzeImageBytes(response.bodyBytes);
            }
            final file = await _downloadToTemp(image.url, suffix: '.jpg');
            if (file == null) throw StateError('Download failed');
            try {
              if (!currentImage(image)) throw StateError('Gallery changed');
              return await _visionSvc.analyzeImage(
                file.path,
                current: () => currentImage(image),
              );
            } finally {
              await file.delete();
            }
          }

          final tags =
              await (visit?.value(('tags', image.id, image.url), analyze) ??
                  analyze());
          if (tags.isNotEmpty && currentImage(image)) {
            // Aktualisiere in Firestore
            await _mediaSvc.updateGalleryMetadata(image, tags: tags);
            updatedTags[(image.id, image.url)] = tags;
          }

          // Kurze Pause zwischen den Bildern
          await Future.delayed(const Duration(milliseconds: 500));
        } catch (e) {
          debugPrint('Tag update failed: ${e.runtimeType}');
        }
      }

      if (updatedTags.isNotEmpty && _currentLoad(generation)) {
        setState(() {
          _items = _items.map((item) {
            final tags = updatedTags[(item.id, item.url)];
            return tags == null
                ? item
                : AvatarMedia.fromMap({
                    ...item.toMap(),
                    'tags': tags,
                  }, documentId: item.documentId);
          }).toList();
        });
      }
      debugPrint(
        '🎉 Tag-Update abgeschlossen! ${_items.where((i) => i.tags != null && i.tags!.isNotEmpty).length} Bilder haben jetzt Tags',
      );
    } catch (e) {
      debugPrint('Tag update failed: ${e.runtimeType}');
    } finally {
      if (mounted && _taggingGeneration == generation)
        setState(() => _taggingGeneration = null);
    }
  }
}

// Neue Media Viewer Dialog mit Navigation
class _MediaViewerDialog extends StatefulWidget {
  final AvatarMedia initialMedia;
  final List<AvatarMedia> allMedia;
  final int initialIndex;
  final void Function(AvatarMedia) onCropRequest;
  final Widget Function(AvatarMedia) buildPriceBadge;
  final Widget Function(AvatarMedia) buildPreview;

  const _MediaViewerDialog({
    required this.initialMedia,
    required this.allMedia,
    required this.initialIndex,
    required this.onCropRequest,
    required this.buildPriceBadge,
    required this.buildPreview,
  });

  @override
  State<_MediaViewerDialog> createState() => _MediaViewerDialogState();
}

class _MediaViewerDialogState extends State<_MediaViewerDialog> {
  late int _currentIndex;
  late AvatarMedia _currentMedia;

  @override
  void initState() {
    super.initState();
    _currentIndex = widget.initialIndex;
    _currentMedia = widget.initialMedia;
  }

  @override
  void didUpdateWidget(_MediaViewerDialog oldWidget) {
    super.didUpdateWidget(oldWidget);
    // Wenn allMedia sich ändert, aktualisiere _currentMedia
    // Suche das Medium mit der gleichen ID (falls es aktualisiert wurde)
    final updatedMedia = widget.allMedia.firstWhere(
      _currentMedia.isSameItem,
      orElse: () => widget.allMedia[_currentIndex],
    );
    if (updatedMedia != _currentMedia) {
      _currentMedia = updatedMedia;
    }
  }

  void _goToPrevious() {
    setState(() {
      if (_currentIndex > 0) {
        _currentIndex--;
      } else {
        // Am Anfang → zum Ende
        _currentIndex = widget.allMedia.length - 1;
      }
      _currentMedia = widget.allMedia[_currentIndex];
    });
  }

  void _goToNext() {
    setState(() {
      if (_currentIndex < widget.allMedia.length - 1) {
        _currentIndex++;
      } else {
        // Am Ende → zum Anfang
        _currentIndex = 0;
      }
      _currentMedia = widget.allMedia[_currentIndex];
    });
  }

  @override
  Widget build(BuildContext context) {
    // Pfeile immer anzeigen (Endlos-Navigation)
    final hasPrevious = widget.allMedia.length > 1;
    final hasNext = widget.allMedia.length > 1;

    return Dialog(
      insetPadding: const EdgeInsets.all(12),
      child: Stack(
        children: [
          // Media Content (Image, Document, Video)
          if (_currentMedia.type == AvatarMediaType.image)
            GestureDetector(
              onLongPress: () => widget.onCropRequest(_currentMedia),
              child: InteractiveViewer(
                child: Image.network(
                  _currentMedia.url,
                  key: ValueKey(_currentMedia.identity),
                  fit: BoxFit.contain,
                ),
              ),
            )
          else if (_currentMedia.type == AvatarMediaType.document)
            AspectRatio(
              aspectRatio: _currentMedia.aspectRatio ?? (9 / 16),
              child: widget.buildPreview(_currentMedia),
            )
          else
            GalleryVideoDialog(
              key: ValueKey((_currentMedia.id, _currentMedia.url)),
              url: _currentMedia.url,
              aspectRatio: _currentMedia.aspectRatio ?? 16 / 9,
              poster: widget.buildPreview(_currentMedia),
            ),

          Positioned(
            left: 0,
            right: 0,
            bottom: 12,
            child: Center(child: widget.buildPriceBadge(_currentMedia)),
          ),

          // Left Arrow
          if (hasPrevious)
            Positioned(
              left: 16,
              top: 0,
              bottom: 0,
              child: Center(
                child: SizedBox(
                  width: 48,
                  height: 48,
                  child: ElevatedButton(
                    onPressed: _goToPrevious,
                    style: ElevatedButton.styleFrom(
                      backgroundColor: Colors.black54,
                      padding: EdgeInsets.zero,
                      shape: const CircleBorder(),
                    ),
                    child: const Icon(
                      Icons.chevron_left,
                      color: Colors.white,
                      size: 32,
                    ),
                  ),
                ),
              ),
            ),

          // Right Arrow
          if (hasNext)
            Positioned(
              right: 16,
              top: 0,
              bottom: 0,
              child: Center(
                child: SizedBox(
                  width: 48,
                  height: 48,
                  child: ElevatedButton(
                    onPressed: _goToNext,
                    style: ElevatedButton.styleFrom(
                      backgroundColor: Colors.black54,
                      padding: EdgeInsets.zero,
                      shape: const CircleBorder(),
                    ),
                    child: const Icon(
                      Icons.chevron_right,
                      color: Colors.white,
                      size: 32,
                    ),
                  ),
                ),
              ),
            ),

          // X-Button oben rechts
          Positioned(
            top: 12,
            right: 12,
            child: SizedBox(
              width: 40,
              height: 40,
              child: ElevatedButton(
                onPressed: () => Navigator.pop(context),
                style: ElevatedButton.styleFrom(
                  backgroundColor: Colors.transparent,
                  shadowColor: Colors.transparent,
                  padding: EdgeInsets.zero,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(12),
                  ),
                ),
                child: Ink(
                  decoration: BoxDecoration(
                    gradient: const LinearGradient(
                      colors: [Color(0xFFE91E63), AppColors.lightBlue],
                    ),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: const Center(
                    child: Icon(Icons.close, color: Colors.white),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

@visibleForTesting
class GalleryVideoDialog extends StatefulWidget {
  final String url;
  final double aspectRatio;
  final Widget poster;
  const GalleryVideoDialog({
    super.key,
    required this.url,
    required this.aspectRatio,
    required this.poster,
  });
  @override
  State<GalleryVideoDialog> createState() => _VideoDialogState();
}

class _VideoDialogState extends State<GalleryVideoDialog> {
  VideoPlayerController? _ctrl;
  bool _ready = false;
  bool _failed = false;
  bool _playWhenCurrent = false;

  @override
  void initState() {
    super.initState();
    _initializeVideo();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final route = ModalRoute.of(context);
    if (_ready && route != null) unawaited(_syncPlayback(route.isCurrent));
  }

  Future<void> _syncPlayback(bool current) async {
    final ctrl = _ctrl!;
    try {
      if (current && _playWhenCurrent) {
        _playWhenCurrent = false;
        await ctrl.play();
      } else if (!current && ctrl.value.isPlaying) {
        _playWhenCurrent = true;
        await ctrl.pause();
      }
    } catch (_) {
      if (mounted && _ctrl == ctrl) await _videoFailed();
    }
  }

  Future<void> _initializeVideo() async {
    final url = widget.url;
    try {
      // Frische URL holen falls abgelaufen (wie in avatar_details_screen)
      final fresh = await _refreshDownloadUrl(url) ?? url;
      if (!mounted) return;
      // Der Preisdialog verdeckt den Viewer, beendet ihn aber nicht.
      final route = ModalRoute.of(context);
      if (route == null || !route.isActive) return;
      final ctrl = VideoPlayerController.networkUrl(Uri.parse(fresh));
      _ctrl = ctrl;
      await ctrl.initialize();
      if (!mounted) return;
      if (!route.isActive) {
        _ctrl = null;
        await ctrl.dispose();
        return;
      }
      setState(() => _ready = true);
      _playWhenCurrent = true;
      await _syncPlayback(route.isCurrent);
    } catch (_) {
      if (mounted) await _videoFailed();
    }
  }

  Future<void> _videoFailed() async {
    final failed = _ctrl;
    setState(() {
      _ctrl = null;
      _ready = false;
      _failed = true;
    });
    await failed?.dispose();
  }

  Future<String?> _refreshDownloadUrl(String maybeExpiredUrl) async {
    try {
      final path = _storagePathFromUrl(maybeExpiredUrl);
      if (path.isEmpty) return null;
      final ref = FirebaseStorage.instance.ref().child(path);
      final fresh = await ref.getDownloadURL();
      return fresh;
    } catch (_) {
      return null;
    }
  }

  String _storagePathFromUrl(String url) {
    try {
      final uri = Uri.parse(url);
      final path = uri.path;
      String enc;
      if (path.contains('/o/')) {
        enc = path.split('/o/').last;
      } else {
        enc = path.startsWith('/') ? path.substring(1) : path;
      }
      final decoded = Uri.decodeComponent(enc);
      final clean = decoded.split('?').first;
      return clean;
    } catch (_) {
      return url;
    }
  }

  @override
  void dispose() {
    _ctrl?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Dialog(
      insetPadding: const EdgeInsets.all(12),
      child: Container(
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(12),
          color: Colors.black,
        ),
        clipBehavior: Clip.hardEdge,
        child: AspectRatio(
          aspectRatio: _ready && _ctrl != null
              ? _ctrl!.value.aspectRatio
              : widget.aspectRatio,
          child: Stack(
            children: [
              if (_ready && _ctrl != null)
                Positioned.fill(child: VideoPlayerWidget(controller: _ctrl!)),
              if (!_ready) Positioned.fill(child: widget.poster),
              if (_failed)
                Center(
                  child: IconButton(
                    tooltip: MaterialLocalizations.of(
                      context,
                    ).refreshIndicatorSemanticLabel,
                    icon: const Icon(Icons.refresh, color: Colors.white),
                    onPressed: () {
                      if (!_failed) return;
                      setState(() => _failed = false);
                      _initializeVideo();
                    },
                  ),
                )
              else if (!_ready)
                const Center(
                  child: CircularProgressIndicator(color: Colors.white),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

// Video Thumbnail Selector Dialog Widget
Future<void> showVideoThumbnailSelector({
  required BuildContext context,
  Widget Function(Widget)? guard,
  bool Function()? canSave,
  required String videoUrl,
  String? previewUrl,
  web.ProfileClipPreview? previewCache,
  required String avatarId,
  String? mediaId,
  bool fromGallery = false,
  Future<QueryDocumentSnapshot<Map<String, dynamic>>> Function()? resolveVideo,
  required ValueChanged<String> onComplete,
  void Function(Duration position, Uint8List? frame)? onSelected,
  int? initialPositionMs,
  ValueChanged<int>? onPositionChanged,
}) async {
  assert((mediaId != null) != (resolveVideo != null));
  Future<void> save(Duration position) async {
    if (canSave?.call() == false) return;
    final login = currentOwnerLogin();
    final video = await resolveVideo?.call();
    final id = video?.id ?? mediaId!;
    // The profile can still contain an older download token for this object.
    // Send the exact URL currently bound to the resolved media document.
    final source = video?.data()['url'] as String? ?? videoUrl;
    final token = await FirebaseAuth.instance.currentUser?.getIdToken();
    if (token == null || login != currentOwnerLogin()) {
      throw StateError('Anmeldung erforderlich.');
    }
    Future<http.Response> send() =>
        (video == null ? http.post : posterRequest.post)(
          Uri.parse(
            '${EnvService.cloudFunctionsBaseUrl()}/extractVideoFrameAtPosition',
          ),
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer $token',
          },
          body: jsonEncode({
            'avatarId': avatarId,
            'mediaId': id,
            'videoUrl': source,
            if (fromGallery) 'fromGallery': true,
            if (video != null) 'previousPoster': video.data()['thumbUrl'],
            'timeInSeconds': position.inMilliseconds / 1000,
          }),
        );
    if (canSave?.call() == false) return;
    var response = await send();
    // The automatic thumbnail may have filled the previously empty field
    // during extraction. Retry only this conflict, never another selection.
    if (response.statusCode == 409 &&
        video != null &&
        (video.data()['thumbUrl'] as String? ?? '').isEmpty &&
        currentOwnerLogin() == login) {
      final latest = (await video.reference.get(
        const GetOptions(source: Source.server),
      )).data();
      final thumb = latest?['thumbUrl'] as String?;
      final path = thumb == null
          ? ''
          : FirebaseStorageService.pathFromUrl(thumb);
      final prefix = 'avatars/$avatarId/videos/thumbs/${id}_';
      if (latest?['url'] == source &&
          latest?['createdAt'] == video.data()['createdAt'] &&
          latest?['id'] == video.data()['id'] &&
          path.startsWith(prefix) &&
          RegExp(
            r'^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.jpg$',
          ).hasMatch(path.substring(prefix.length)) &&
          currentOwnerLogin() == login) {
        response = await send();
      }
    }
    if (response.statusCode != 200) {
      throw Exception('HTTP ${response.statusCode}');
    }
    final data = jsonDecode(response.body);
    if (data['success'] != true || data['thumbUrl'] is! String) {
      throw Exception(data['error'] ?? 'Unbekannter Fehler');
    }
    onComplete(data['thumbUrl'] as String);
  }

  final dialog = _VideoThumbnailSelectorDialog(
    videoUrl: videoUrl,
    previewUrl: previewUrl,
    previewCache: previewCache,
    onSave: save,
    onSelected: onSelected,
    initialPositionMs: initialPositionMs,
    onPositionChanged: onPositionChanged,
  );
  final position = await showDialog<Duration>(
    context: context,
    barrierDismissible: false,
    builder: (_) => guard?.call(dialog) ?? dialog,
  );
  if (position != null) await save(position);
}

class _VideoThumbnailSelectorDialog extends StatefulWidget {
  final String? previewUrl;
  final web.ProfileClipPreview? previewCache;
  final int? initialPositionMs;
  final ValueChanged<int>? onPositionChanged;
  final String videoUrl;
  final Future<void> Function(Duration) onSave;
  final void Function(Duration position, Uint8List? frame)? onSelected;

  const _VideoThumbnailSelectorDialog({
    this.previewUrl,
    this.previewCache,
    this.initialPositionMs,
    this.onPositionChanged,
    required this.videoUrl,
    required this.onSave,
    this.onSelected,
  });

  @override
  State<_VideoThumbnailSelectorDialog> createState() =>
      _VideoThumbnailSelectorDialogState();
}

class _VideoThumbnailSelectorDialogState
    extends State<_VideoThumbnailSelectorDialog> {
  late final _guidePreview = widget.previewCache ?? web.ProfileClipPreview();
  VideoPlayerController? _controller;
  bool _isLoading = true;
  bool _isGenerating = false;
  Duration _position = Duration.zero;
  Duration? _pendingSeek;
  Completer<void>? _posterSeek;
  bool _seeking = false;
  bool _frameReady = true;
  bool _wasPlaying = false;
  VideoPlayerController? _loadingPlayer;
  bool _dragging = false;
  bool _showInfo = false;

  @override
  void initState() {
    super.initState();
    _initVideo();
  }

  Future<void> _openPosterPlayer(Uri source) async {
    // Both dialogs can be mounted during the transition. Even for a shared
    // blob the frame surface must bind to the new player, never the trimmer.
    final uri = kIsWeb && widget.onSelected != null
        ? source.replace(fragment: 'hauau-poster-${identityHashCode(this)}')
        : source;
    final player = _controller = VideoPlayerController.networkUrl(uri);
    // WebKit can defer readiness on a detached video. Mount the plugin's
    // platform view while initialize is pending, once it has created the player.
    final attach = kIsWeb
        ? Timer(const Duration(milliseconds: 100), () {
            if (mounted && _isLoading && identical(_controller, player)) {
              setState(() => _loadingPlayer = player);
            }
          })
        : null;
    try {
      await player.initialize().timeout(const Duration(seconds: 8));
      if (!player.value.isInitialized ||
          player.value.duration <= Duration.zero) {
        throw const FormatException('Video');
      }
    } finally {
      attach?.cancel();
      _loadingPlayer = null;
    }
  }

  Future<void> _initVideo() async {
    if (!_isLoading) setState(() => _isLoading = true);
    try {
      var path = widget.previewUrl ?? widget.videoUrl;
      if (kIsWeb && widget.onSelected != null && widget.previewUrl == null) {
        // Use the same owner-scoped blob as the trim editor. If storage
        // only allows streaming, the HTML player can still show the clip.
        try {
          final download = _guidePreview.prepare(widget.videoUrl);
          path = await download.timeout(
            const Duration(seconds: 10),
            onTimeout: () {
              _guidePreview.cancelPending(download);
              return widget.videoUrl;
            },
          );
        } catch (_) {
          path = widget.videoUrl;
        }
        if (!mounted) return;
      }
      final source = Uri.parse(path);
      try {
        await _openPosterPlayer(source);
      } catch (_) {
        if (!mounted ||
            !kIsWeb ||
            widget.onSelected == null ||
            !source.isScheme('blob')) {
          rethrow;
        }
        final failed = _controller!;
        _controller = null;
        unawaited(failed.dispose());
        await _openPosterPlayer(Uri.parse(widget.videoUrl));
      }
      if (!mounted) return;
      setState(() {
        _isLoading = false;
      });

      _controller!.addListener(() {
        if (!mounted) return;
        final value = _controller!.value;
        final playback = _wasPlaying || value.isPlaying;
        _wasPlaying = value.isPlaying;
        // A late position event from a paused player must not undo the drag.
        if (playback && !_dragging && !_seeking && !_isGenerating) {
          setState(() {
            _position = value.position;
            _frameReady = true;
          });
        }
      });
      final ms = widget.initialPositionMs;
      if (ms != null && ms > 0) {
        await _seek(
          Duration(
            milliseconds: ms.clamp(
              0,
              _controller!.value.duration.inMilliseconds,
            ),
          ),
        );
      }
    } catch (e) {
      if (!mounted) return;
      debugPrint('Poster initialization failed (${e.runtimeType})');
      unawaited(_controller?.dispose());
      _controller = null;
      setState(() {
        _isLoading = false;
      });
    }
  }

  String _formatDuration(Duration d) {
    final tenths = (d.inMilliseconds / 100).round();
    final seconds = (tenths ~/ 10 % 60).toString().padLeft(2, '0');
    final separator = NumberFormat.decimalPattern(
      context.read<LocalizationService>().activeCode,
    ).symbols.DECIMAL_SEP;
    return '${tenths ~/ 600}:$seconds$separator${tenths % 10}';
  }

  Future<void> _seek(Duration position) async {
    setState(() {
      _position = position;
      _frameReady = false;
    });
    _pendingSeek = position;
    if (_seeking) return;
    _seeking = true;
    final seeking = _posterSeek = Completer<void>();
    final player = _controller!;
    try {
      if (player.value.isPlaying) await player.pause();
      while (mounted && _pendingSeek != null) {
        final target = _pendingSeek!;
        _pendingSeek = null;
        await player.seekTo(target);
        if (!mounted) return;
        final ready = await web.waitForPosterFrame(player.dataSource, target);
        if (!mounted) return;
        if (_pendingSeek == null) _frameReady = ready;
      }
    } catch (_) {
      _frameReady = false;
    } finally {
      _seeking = false;
      _posterSeek = null;
      seeking.complete();
      if (mounted) setState(() {});
    }
  }

  Future<void> _generateThumbnail() async {
    if (_isGenerating ||
        _dragging ||
        (!_frameReady && !_seeking) ||
        _controller == null ||
        !_controller!.value.isInitialized) {
      return;
    }

    setState(() {
      _isGenerating = true;
    });
    try {
      // A tap immediately after releasing the slider belongs to its final
      // position. Lock the action now and wait for that frame to decode.
      final seek = _posterSeek;
      if (seek != null) await seek.future;
      if (!mounted || !_frameReady) return;
      final player = _controller!;
      final playing = player.value.isPlaying;
      await player.pause();
      final position = playing
          ? (await player.position ?? _position)
          : _position;
      if (!mounted || ModalRoute.isCurrentOf(context) != true) return;
      final onSelected = widget.onSelected;
      if (onSelected != null) {
        onSelected(
          position,
          web.currentVideoPoster(player.dataSource, position),
        );
        Navigator.pop(context, position);
        return;
      }
      await widget.onSave(position);
      if (mounted && ModalRoute.isCurrentOf(context) == true) {
        ScaffoldMessenger.of(context).showSnackBar(
          buildSuccessSnackBar(
            context.read<LocalizationService>().t('gallery.posterCreated'),
          ),
        );
        Navigator.pop(context);
      }
    } catch (e) {
      debugPrint('❌ Thumbnail-Generierung fehlgeschlagen: $e');
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          buildErrorSnackBar(
            context.read<LocalizationService>().t(
              'avatars.details.error',
              params: {'msg': '$e'},
            ),
          ),
        );
      }
    } finally {
      if (mounted) {
        setState(() {
          _isGenerating = false;
        });
      }
    }
  }

  @override
  void dispose() {
    _controller?.dispose();
    if (widget.previewCache == null) _guidePreview.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    final apply = loc.t('avatars.details.confirmApply');
    return Dialog(
      backgroundColor: const Color(0xFF1A1A1A),
      child: Container(
        width: MediaQuery.of(context).size.width * 0.9,
        constraints: BoxConstraints(
          maxWidth: 1100,
          maxHeight: MediaQuery.of(context).size.height * 0.85,
        ),
        padding: const EdgeInsets.all(24),
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              // Header
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      ShaderMask(
                        shaderCallback: (bounds) => const LinearGradient(
                          colors: [AppColors.magenta, AppColors.lightBlue],
                        ).createShader(bounds),
                        child: Text(
                          loc.t('avatars.setup.videoPoster'),
                          style: const TextStyle(
                            fontSize: 18,
                            fontWeight: FontWeight.w600,
                            color: Colors.white,
                          ),
                        ),
                      ),
                      const SizedBox(height: 2),
                      Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            loc.t('campaignAdmin.files.select'),
                            style: const TextStyle(
                              fontSize: 14,
                              color: Colors.white54,
                            ),
                          ),
                          const SizedBox(width: 8),
                          Container(
                            width: 26,
                            height: 26,
                            decoration: const BoxDecoration(
                              shape: BoxShape.circle,
                              gradient: LinearGradient(
                                begin: Alignment.topLeft,
                                end: Alignment.bottomRight,
                                colors: [
                                  Color(0xFFE91E63),
                                  AppColors.lightBlue,
                                  Color(0xFF00E5FF),
                                ],
                                stops: [0.0, 0.6, 1.0],
                              ),
                            ),
                            child: IconButton(
                              padding: EdgeInsets.zero,
                              iconSize: 16,
                              tooltip: loc.t('gallery.info'),
                              icon: const Icon(
                                Icons.help_outline,
                                color: Colors.white,
                              ),
                              onPressed: () {
                                setState(() {
                                  _showInfo = !_showInfo;
                                });
                              },
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                  IconButton(
                    onPressed: () => Navigator.pop(context),
                    icon: const Icon(Icons.close, color: Colors.white),
                  ),
                ],
              ),
              const SizedBox(height: 20),

              // Info Box (inline, wenn _showInfo true)
              if (_showInfo)
                Padding(
                  padding: const EdgeInsets.only(bottom: 16),
                  child: Container(
                    decoration: BoxDecoration(
                      gradient: const LinearGradient(
                        begin: Alignment.topLeft,
                        end: Alignment.bottomRight,
                        colors: [
                          Color(0xFFE91E63),
                          AppColors.lightBlue,
                          Color(0xFF00E5FF),
                        ],
                        stops: [0.0, 0.6, 1.0],
                      ),
                      borderRadius: BorderRadius.circular(12),
                    ),
                    padding: const EdgeInsets.all(16),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Text(
                          loc.t(
                            'gallery.posterHelp',
                            params: {'action': apply},
                          ),
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 13,
                          ),
                          textAlign: TextAlign.center,
                        ),
                        const SizedBox(height: 12),
                        Align(
                          alignment: Alignment.centerRight,
                          child: TextButton(
                            onPressed: () {
                              setState(() {
                                _showInfo = false;
                              });
                            },
                            style: TextButton.styleFrom(
                              backgroundColor: Colors.white,
                              padding: const EdgeInsets.symmetric(
                                horizontal: 16,
                                vertical: 8,
                              ),
                              shape: RoundedRectangleBorder(
                                borderRadius: BorderRadius.circular(8),
                              ),
                            ),
                            child: ShaderMask(
                              shaderCallback: (bounds) => const LinearGradient(
                                colors: [
                                  Color(0xFFE91E63),
                                  AppColors.lightBlue,
                                  Color(0xFF00E5FF),
                                ],
                              ).createShader(bounds),
                              child: Text(
                                loc.t('campaignShop.close'),
                                style: const TextStyle(
                                  color: Colors.white,
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),

              // Video Player mit Overlay-Play unten rechts
              if (_isLoading)
                Stack(
                  alignment: Alignment.center,
                  children: [
                    if (_loadingPlayer case final player?)
                      IgnorePointer(
                        child: SizedBox.square(
                          dimension: 1,
                          child: VideoPlayer(player),
                        ),
                      ),
                    const Padding(
                      padding: EdgeInsets.all(80.0),
                      child: CircularProgressIndicator(
                        color: AppColors.magenta,
                      ),
                    ),
                  ],
                )
              else if (_controller != null && _controller!.value.isInitialized)
                Builder(
                  builder: (context) {
                    // Video so skalieren, dass es inklusive Buttons in die Dialog-Höhe passt
                    final screenSize = MediaQuery.of(context).size;
                    final dialogMaxWidth = min(screenSize.width * 0.8, 900.0);
                    final videoAspect = _controller!.value.aspectRatio == 0
                        ? 9 / 16
                        : _controller!.value.aspectRatio;

                    // Max. 55% der Bildschirmhöhe für das Video verwenden
                    final maxVideoHeight = min(screenSize.height * 0.55, 520.0);

                    // Erst Breite auf Dialogbreite setzen, dann Höhe berechnen
                    double width = dialogMaxWidth;
                    double height = width / videoAspect;

                    // Wenn zu hoch → an Höhe kappen und Breite neu berechnen
                    if (height > maxVideoHeight) {
                      height = maxVideoHeight;
                      width = height * videoAspect;
                    }

                    return Center(
                      child: SizedBox(
                        width: width,
                        height: height,
                        child: ClipRRect(
                          borderRadius: BorderRadius.circular(12),
                          child: Stack(
                            fit: StackFit.expand,
                            children: [
                              if (widget.onPositionChanged != null)
                                web.profileClipSurface(
                                  _controller!.dataSource,
                                  VideoPlayer(_controller!),
                                )
                              else
                                VideoPlayer(_controller!),
                              Positioned(
                                right: 12,
                                bottom: 12,
                                child: InkWell(
                                  onTap: _isGenerating || _dragging || _seeking
                                      ? null
                                      : () {
                                          setState(() {
                                            if (_controller!.value.isPlaying) {
                                              _controller!.pause();
                                            } else {
                                              _controller!.play();
                                            }
                                          });
                                        },
                                  borderRadius: BorderRadius.circular(22),
                                  child: Container(
                                    width: 36,
                                    height: 36,
                                    decoration: const BoxDecoration(
                                      shape: BoxShape.circle,
                                      gradient: LinearGradient(
                                        begin: Alignment.topLeft,
                                        end: Alignment.bottomRight,
                                        colors: [
                                          Color(0xFFE91E63),
                                          AppColors.lightBlue,
                                          Color(0xFF00E5FF),
                                        ],
                                        stops: [0.0, 0.6, 1.0],
                                      ),
                                    ),
                                    child: Icon(
                                      _controller!.value.isPlaying
                                          ? Icons.pause
                                          : Icons.play_arrow,
                                      color: Colors.white,
                                      size: 20,
                                    ),
                                  ),
                                ),
                              ),
                              // Verwenden-Button oben mittig im Bild
                              Positioned(
                                top: 12,
                                left: 0,
                                right: 0,
                                child: Center(
                                  child: TextButton(
                                    onPressed:
                                        _isGenerating ||
                                            _dragging ||
                                            (!_frameReady && !_seeking)
                                        ? null
                                        : _generateThumbnail,
                                    style: TextButton.styleFrom(
                                      backgroundColor: _isGenerating
                                          ? Colors.grey
                                          : Colors.white,
                                      padding: const EdgeInsets.symmetric(
                                        horizontal: 16,
                                        vertical: 8,
                                      ),
                                      shape: RoundedRectangleBorder(
                                        borderRadius: BorderRadius.circular(8),
                                      ),
                                    ),
                                    child: _isGenerating
                                        ? const SizedBox(
                                            width: 18,
                                            height: 18,
                                            child: CircularProgressIndicator(
                                              strokeWidth: 2,
                                              color: Colors.white,
                                            ),
                                          )
                                        : ShaderMask(
                                            shaderCallback: (bounds) =>
                                                const LinearGradient(
                                                  colors: [
                                                    Color(0xFFE91E63),
                                                    AppColors.lightBlue,
                                                    Color(0xFF00E5FF),
                                                  ],
                                                ).createShader(bounds),
                                            child: Text(
                                              apply,
                                              style: const TextStyle(
                                                color: Colors.white,
                                                fontWeight: FontWeight.w600,
                                              ),
                                            ),
                                          ),
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    );
                  },
                )
              else
                Container(
                  height: 300,
                  decoration: BoxDecoration(
                    color: Colors.black26,
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Center(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(
                          context.read<LocalizationService>().t(
                            'avatars.details.videoLoadFailed',
                          ),
                        ),
                        TextButton.icon(
                          onPressed: _initVideo,
                          icon: const Icon(Icons.refresh),
                          label: Text(
                            context.read<LocalizationService>().t(
                              'creatorLanding.retry',
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),

              const SizedBox(height: 20),

              const SizedBox(height: 12),

              // Seek Bar
              if (_controller != null && _controller!.value.isInitialized)
                Column(
                  children: [
                    SliderTheme(
                      data: SliderTheme.of(context).copyWith(
                        activeTrackColor: AppColors.magenta,
                        inactiveTrackColor: Colors.white.withValues(alpha: 0.2),
                        thumbColor: AppColors.lightBlue,
                        overlayColor: AppColors.magenta.withValues(alpha: 0.2),
                        trackHeight: 4.0,
                      ),
                      child: Slider(
                        max: max(
                          1,
                          _controller!.value.duration.inMilliseconds,
                        ).toDouble(),
                        value: _position.inMilliseconds
                            .clamp(
                              0,
                              _controller!.value.duration.inMilliseconds,
                            )
                            .toDouble(),
                        onChangeStart: (_) => setState(() => _dragging = true),
                        onChanged: _isGenerating
                            ? null
                            : (value) =>
                                  _seek(Duration(milliseconds: value.round())),
                        onChangeEnd: (value) {
                          setState(() => _dragging = false);
                          final end = Duration(milliseconds: value.round());
                          if (end != _position || (!_seeking && !_frameReady)) {
                            unawaited(_seek(end));
                          }
                          widget.onPositionChanged?.call(value.round());
                        },
                      ),
                    ),
                    if (!_frameReady && !_seeking && !_dragging)
                      Text(
                        context.read<LocalizationService>().t(
                          'avatars.details.videoLoadFailed',
                        ),
                        style: const TextStyle(color: Colors.redAccent),
                      ),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text(
                          _formatDuration(_position),
                          style: const TextStyle(
                            color: Colors.white70,
                            fontSize: 12,
                          ),
                        ),
                        Text(
                          _formatDuration(_controller!.value.duration),
                          style: const TextStyle(
                            color: Colors.white70,
                            fontSize: 12,
                          ),
                        ),
                      ],
                    ),
                  ],
                ),

              // Keine unteren Hinweise – Info über (i)-Button im Header
            ],
          ),
        ),
      ),
    );
  }
}
