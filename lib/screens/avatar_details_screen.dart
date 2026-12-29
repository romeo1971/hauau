import '../services/owner_storage.dart';
import '../services/owner_start_session.dart';
import 'avatar_media_setup_screen.dart';
import 'media_gallery_screen.dart'
    show showVideoThumbnailSelector, buildSuccessSnackBar, buildErrorSnackBar;
import '../widgets/media/profile_video_clip_dialog.dart';
import '../services/media_revision.dart';
import '../services/media_rights.dart';
import '../services/gallery_upload_recovery.dart';
import '../services/gallery_media_upload.dart';
import '../services/profile_media_update.dart';
import '../services/profile_video_export.dart';
import 'package:crypto/crypto.dart';
import '../widgets/avatar_profile_fields.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart' show RenderRepaintBoundary;
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;
import 'package:crop_your_image/crop_your_image.dart' as cyi;
import 'package:file_picker/file_picker.dart';
import 'package:firebase_storage/firebase_storage.dart';
import 'package:flutter_dotenv/flutter_dotenv.dart';
import 'package:http/http.dart' as http;
import 'package:image_picker/image_picker.dart';
import '../widgets/prepared_voice_button.dart';
import '../widgets/voice_clone_consent_dialog.dart';
import '../widgets/voice_offer_button.dart';
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';
import 'package:provider/provider.dart';
import '../web/web_helpers.dart' as web;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:video_player/video_player.dart';
import 'package:video_thumbnail/video_thumbnail.dart' as vt;
import 'package:flutter/services.dart';
import '../data/countries.dart';
import '../models/avatar_data.dart';
import '../services/avatar_service.dart';
import '../services/avatar_guide_draft.dart';
import '../services/bithuman_service.dart';
import '../services/credits_service.dart';
import '../services/avatar_training_service.dart';
import '../services/elevenlabs_service.dart';

import '../services/firebase_storage_service.dart';
import '../services/geo_service.dart';
import '../services/localization_service.dart';
import '../services/media_service.dart';
import '../services/avatar_section_session.dart';
import '../services/avatar_info_draft.dart';
import '../services/video_trim_service.dart';
import '../models/media_models.dart';
import '../models/profile_media.dart';
import '../widgets/media/media_progress_dialog.dart';
import '../widgets/media/gallery_video_poster.dart';
import '../widgets/media/profile_image_crop_dialog.dart';
import '../theme/app_theme.dart';
import '../widgets/avatar_bottom_nav_bar.dart';
import 'home_navigation_screen.dart';
// import '../widgets/video_player_widget.dart'; // Jetzt in VideoMediaSection Widget
import '../widgets/custom_text_field.dart';
import '../widgets/custom_date_field.dart';
import '../widgets/custom_dropdown.dart';
import '../widgets/expansion_tiles/dynamics_expansion_tile.dart';
import '../widgets/expansion_tiles/greeting_text_expansion_tile.dart';
import '../widgets/expansion_tiles/social_media_expansion_tile.dart';
import '../widgets/expansion_tiles/texts_expansion_tile.dart';
import '../widgets/expansion_tiles/voice_selection_expansion_tile.dart';
import '../widgets/expansion_tiles/person_data_expansion_tile.dart';
import '../widgets/media/details/details_media_navigation_bar.dart';
import '../widgets/media/details/details_image_media_section.dart';
import '../widgets/media/details/details_video_media_section.dart';

// Custom Gradient Thumb für Slider
class GradientSliderThumbShape extends SliderComponentShape {
  final double thumbRadius;

  const GradientSliderThumbShape({this.thumbRadius = 8.0});

  @override
  Size getPreferredSize(bool isEnabled, bool isDiscrete) {
    return Size.fromRadius(thumbRadius);
  }

  @override
  void paint(
    PaintingContext context,
    Offset center, {
    required Animation<double> activationAnimation,
    required Animation<double> enableAnimation,
    required bool isDiscrete,
    required TextPainter labelPainter,
    required RenderBox parentBox,
    required SliderThemeData sliderTheme,
    required TextDirection textDirection,
    required double value,
    // ignore: deprecated_member_use
    required double textScaleFactor,
    required Size sizeWithOverflow,
  }) {
    final Canvas canvas = context.canvas;

    final paint = Paint()
      ..shader = const LinearGradient(
        colors: [AppColors.magenta, AppColors.lightBlue],
        begin: Alignment.topLeft,
        end: Alignment.bottomRight,
      ).createShader(Rect.fromCircle(center: center, radius: thumbRadius));

    canvas.drawCircle(center, thumbRadius, paint);
  }
}

// Sticky Navigation Bar Delegate
// ignore: unused_element
class _StickyNavBarDelegate extends SliverPersistentHeaderDelegate {
  final Widget child;

  _StickyNavBarDelegate({required this.child});

  @override
  double get minExtent => 60;

  @override
  double get maxExtent => 60;

  @override
  Widget build(
    BuildContext context,
    double shrinkOffset,
    bool overlapsContent,
  ) {
    return child;
  }

  @override
  bool shouldRebuild(_StickyNavBarDelegate oldDelegate) {
    return false;
  }
}

class _NamedItem {
  final String name;
  final Widget widget;
  const _NamedItem({required this.name, required this.widget});
}

// Only this owner's editor sees the local file. Never put its path in
// AvatarData, a Firestore change, or the visitor's media list.
class _ProfileVideoUpload {
  _ProfileVideoUpload(this.avatarId, this.owner, this.name);
  final String avatarId, name;
  final OwnerLogin owner;
  final progress = ValueNotifier<int?>(0);
  final published = Completer<AvatarMedia?>();
  final preview = web.ProfileClipPreview();
  String? publishingUrl;
  Directory? _temp;
  late final Future<String> source;
  Uint8List? frame;
  bool editing = false;
  bool _preparing = false;
  bool _closed = false;

  Future<String> _path(Uint8List? bytes, File? file, String mime) async {
    if (kIsWeb) return preview.remember(name, bytes!, mime);
    if (file != null) return file.path;
    final dir = _temp = await Directory.systemTemp.createTemp('profile-clip-');
    final clip = await File(p.join(dir.path, 'clip.mp4')).writeAsBytes(bytes!);
    return clip.path;
  }

  Future<void> prepare(Uint8List? bytes, File? file, String mime) async {
    _preparing = true;
    try {
      final path = await (source = _path(bytes, file, mime));
      frame = kIsWeb
          ? await web.readVideoPoster(path)
          : await vt.VideoThumbnail.thumbnailData(video: path, maxWidth: 360);
    } catch (_) {
      // Poster extraction is optional. The source remains editable.
    } finally {
      _preparing = false;
      if (_closed) _release();
    }
  }

  void _release() {
    preview.dispose();
    final dir = _temp;
    _temp = null;
    if (dir != null) unawaited(dir.delete(recursive: true));
  }

  void close() {
    if (_closed || editing) return;
    _closed = true;
    progress.dispose();
    if (!_preparing) _release();
  }
}

class AvatarDetailsScreen extends StatefulWidget {
  const AvatarDetailsScreen({
    super.key,
    this.guideAvatar,
    this.guideDraft,
    this.guideConfirmed = false,
  });
  final AvatarGuideDraft? guideDraft;
  final AvatarData? guideAvatar;
  final bool guideConfirmed;

  @override
  State<AvatarDetailsScreen> createState() => _AvatarDetailsScreenState();
}

class _AvatarDetailsScreenState extends State<AvatarDetailsScreen> {
  final _formKey = GlobalKey<FormState>();
  final _mediaSvc = MediaService();
  final _firstNameController = TextEditingController();
  final _nicknameController = TextEditingController();
  final _lastNameController = TextEditingController();
  final _cityController = TextEditingController();
  final _postalCodeController = TextEditingController();
  final _countryController = TextEditingController();
  final _birthDateController = TextEditingController();
  final _deathDateController = TextEditingController();
  final _regionInputController = TextEditingController();
  bool _regionEditing = true;
  String? _role;

  DateTime? _birthDate;
  DateTime? _deathDate;
  int? _calculatedAge;

  AvatarData? _avatarData;
  String? get _avatarSlug {
    // Lokaler Cache hat Vorrang (sofortige UI-Aktualisierung nach Speichern)
    if (_slugCache != null && _slugCache!.isNotEmpty) return _slugCache;
    final a = _avatarData;
    if (a == null) return null;
    try {
      return (a as dynamic).slug as String?;
    } catch (_) {
      return null;
    }
  }

  String? _slugCache;
  final List<String> _imageUrls = [];
  final List<String> _videoUrls = [];
  // Keep the active clip and the most recently edited alternative in this
  // owner's screen. A different file, owner or avatar releases its blob.
  final _clipPreviews = <String, web.ProfileClipPreview>{};
  final _profileDurations = <String, int>{};
  Map<String, ProfileVideoSave> get _videoSaves => _deletions.videoSaves;
  final _videoScroll = ScrollController();
  final _uploads = <String, _ProfileVideoUpload>{};
  final _uploadedTileKeys = <String, String>{};
  final _localFrames = <String, Uint8List>{};
  Future<void> _uploadTail = Future.value();
  int _nextUpload = 0;
  Object? _lastProfileAction;
  final _pendingVideoPosters = <String, Uint8List?>{};
  String? _showPosterUntilPlay;
  StreamSubscription<AvatarMediaType>? _videoMetadataChanges;
  bool _videoMetadataReady = false;
  int _metadataRequest = 0;

  web.ProfileClipPreview _clipPreview(String url) {
    final hit = _clipPreviews[url];
    if (hit != null) return hit;
    if (_clipPreviews.length >= 2) {
      final evict = _clipPreviews.keys.firstWhere(
        (key) => key != _getHeroVideoUrl(),
      );
      _clipPreviews.remove(evict)?.dispose();
    }
    return _clipPreviews[url] = web.ProfileClipPreview();
  }

  void _retainClips([List<String> urls = const []]) {
    _selectedRemoteVideos.retainAll(urls);
    _thumbControllers.removeWhere((url, controller) {
      if (urls.contains(url)) return false;
      controller.then((ready) => ready?.dispose());
      return true;
    });
    _clipPreviews.removeWhere((url, preview) {
      if (urls.contains(url)) return false;
      preview.dispose();
      return true;
    });
    _pendingVideoPosters.removeWhere((url, _) => !urls.contains(url));
    if (!urls.contains(_showPosterUntilPlay)) _showPosterUntilPlay = null;
    _localFrames.removeWhere((url, _) => !urls.contains(url));
    _uploadedTileKeys.removeWhere((url, _) => !urls.contains(url));
    _profileDurations.removeWhere((url, _) => !urls.contains(url));
  }

  // Web-Only: URLs von frisch getrimmten Videos, für die die „Fertig stellen“-Kachel angezeigt wird
  final Set<String> _recentlyTrimmedVideoUrls = {};
  final List<String> _textFileUrls = [];
  final Map<String, String> _mediaOriginalNames = {}; // URL -> originalFileName
  bool _mediaOriginalNamesLoaded = false; // verhindert kurzzeitigen Zahlennamen
  // Mapping der Media-Docs: URL -> thumbUrl (vom Backend generierte Thumbnails)
  final Map<String, String> _mediaThumbUrls = {};
  final Map<String, bool> _isRecropping =
      {}; // URL -> isRecropping (Loading Spinner)
  final Map<String, int> _imageDurations =
      {}; // URL -> duration in seconds (default 60)
  bool _isImageLoopMode = true; // Kreislauf (true) oder Ende (false)
  bool _isTimelineEnabled = true; // Timeline generell aktiviert/deaktiviert
  final Map<String, bool> _imageActive =
      {}; // URL -> aktiv (true) oder inaktiv (false)
  final Map<String, bool> _imageExplorerVisible =
      {}; // URL -> Explorer-Sichtbarkeit
  final Map<String, bool> _videoAudioEnabled =
      {}; // URL -> Audio ON (true) oder OFF (false) ✅
  final TextEditingController _textAreaController = TextEditingController();

  // Live Avatar State
  bool _isGeneratingLiveAvatar = false;
  String? _liveAvatarAgentId;
  StreamSubscription<DocumentSnapshot<Map<String, dynamic>>>?
  _avatarDocSubscription;

  Object? _foregroundProfileAction;
  bool get _profileMediaBusy => _foregroundProfileAction != null;
  ({Uint8List bytes, Uint8List cropSource, String? url})? _guidePhoto;
  double? _guidePhotoProgress;
  ({String name, ValueNotifier<double> progress})? _guideAudioUpload;
  ({
    String videoUrl,
    Uint8List? frame,
    Duration? position,
    String? confirmedUrl,
  })?
  _guidePoster;
  late final Future<bool> _guideConfirmation;
  bool get _guided => widget.guideAvatar != null;

  Set<AvatarMediaType> get _savingGuideMedia {
    final photo = _guidePhoto;
    final poster = _guidePoster;
    return {
      if (photo != null && photo.url == null) AvatarMediaType.image,
      if (_guideAudioUpload != null) AvatarMediaType.audio,
      if (poster != null && poster.confirmedUrl == null) AvatarMediaType.video,
    };
  }

  Future<void> _runProfileAction(
    Future<void> Function() action, {
    AvatarMediaType? guideMedia,
  }) async {
    if (_profileMediaBusy || _avatarData == null || !mounted) return;
    final saving = _savingGuideMedia;
    if (guideMedia == null ? saving.isNotEmpty : saving.contains(guideMedia)) {
      return;
    }
    final operation = Object();
    setState(() => _lastProfileAction = _foregroundProfileAction = operation);
    try {
      await action();
    } catch (error) {
      if (mounted) {
        _showSystemSnack(
          context.read<LocalizationService>().t(
            'avatars.details.saveError',
            params: {'msg': error.toString()},
          ),
        );
      }
    } finally {
      if (mounted && identical(_foregroundProfileAction, operation)) {
        setState(() => _foregroundProfileAction = null);
      }
    }
  }

  Future<ProfileMediaUpdate> _writeProfileMedia({
    required String avatarId,
    required bool video,
    OwnerLogin? backgroundOwner,
    required void Function(ProfileMedia) change,
    void Function(Transaction, Map<String, Map<String, dynamic>>)?
    writeDocuments,
    Iterable<QueryDocumentSnapshot<Map<String, dynamic>>> originals = const [],
    bool invalidateDynamics = false,
    String? confirmedDynamicsUrl,
    bool retrain = false,
  }) async {
    final db = FirebaseFirestore.instance;
    final ref = db.collection('avatars').doc(avatarId);
    final result = await db.runTransaction((tx) async {
      final data = (await tx.get(ref)).data();
      if (data == null) throw StateError('Avatar');
      if (backgroundOwner != null &&
          (currentOwnerLogin() != backgroundOwner ||
              data['userId'] != backgroundOwner.uid ||
              data['deleting'] == true)) {
        throw StateError('Profile changed');
      }
      final sources = <String, Map<String, dynamic>>{};
      for (final source in originals) {
        final latest = (await tx.get(source.reference)).data();
        final previous = source.data();
        if (latest == null ||
            latest['url'] != previous['url'] ||
            latest['id'] != previous['id'] ||
            latest['createdAt'] != previous['createdAt']) {
          throw StateError('Media has changed');
        }
        sources[source.id] = latest;
      }
      final update = profileMediaUpdate(
        data,
        video: video,
        change: change,
        invalidateDynamics: invalidateDynamics,
        confirmedDynamicsUrl: confirmedDynamicsUrl,
        retrain: retrain,
      );
      tx.update(ref, update.fields);
      writeDocuments?.call(tx, sources);
      return update;
    });
    // Session-owned writes notify the current editor after commit.
    if (backgroundOwner == null) _applyProfileMediaUpdate(avatarId, result);
    return result;
  }

  int? _lastVideoWrite;
  int? _lastImageWrite;

  void _applyProfileMediaUpdate(String avatarId, ProfileMediaUpdate update) {
    if (!mounted ||
        _avatarData?.id != avatarId ||
        _avatarData?.userId != FirebaseAuth.instance.currentUser?.uid) {
      return;
    }
    final media = update.media;
    final video = media.video;
    if (update.fields['updatedAt'] is int) {
      // Local transactions can complete in a different order than they commit.
      final stamp = update.fields['updatedAt'] as int;
      final previous = video ? _lastVideoWrite : _lastImageWrite;
      if (previous != null && stamp < previous) {
        // Even a superseded response may have released the pending indicator.
        setState(() {});
        return;
      }
      if (video) {
        _lastVideoWrite = stamp;
      } else {
        _lastImageWrite = stamp;
      }
    }
    if (!_guided) _deletions.record(update);
    final training = Map<String, dynamic>.of(_avatarData!.training ?? {});
    for (final field in update.fields.keys.where(
      (key) => key.startsWith('training.'),
    )) {
      final key = field.substring('training.'.length);
      if (update.training.containsKey(key)) {
        training[key] = update.training[key];
      } else {
        training.remove(key);
      }
    }
    final resetDynamics = update.resetDynamics;
    final previousHero = _getHeroVideoUrl();
    setState(() {
      if (video) {
        _videoUrls
          ..clear()
          ..addAll(media.urls);
        _videoAudioEnabled
          ..clear()
          ..addAll(media.audio.cast<String, bool>());
        if (resetDynamics) {
          for (final field in dynamicsOutputs) {
            _dynamicsData['basic']?.remove(field);
          }
          _dynamicsData['basic']?['status'] = 'pending';
        }
      } else {
        _imageUrls
          ..clear()
          ..addAll(media.urls);
        _selectedRemoteImages.retainAll(_imageUrls);
        _profileImageUrl = media.hero;
        _isImageLoopMode = media.timeline['loopMode'] as bool? ?? true;
        _isTimelineEnabled = media.timeline['enabled'] as bool? ?? true;
        _imageActive
          ..clear()
          ..addAll(media.active.cast<String, bool>());
        _imageExplorerVisible
          ..clear()
          ..addAll(media.visible.cast<String, bool>());
        _imageDurations
          ..clear()
          ..addAll({
            for (final e in media.durations.entries)
              e.key: ProfileMedia.imageDurationSeconds(e.value),
          });
      }
      _avatarData = _avatarData!.copyWith(
        imageUrls: List.of(_imageUrls),
        videoUrls: List.of(_videoUrls),
        avatarImageUrl: _profileImageUrl,
        clearAvatarImageUrl: _profileImageUrl == null,
        training: training,
        updatedAt: DateTime.now(),
      );
    });
    if (video) _retainClips(media.urls);
    if (!_guided && video && previousHero != media.hero) {
      if (_deletions.pendingTrimPoster == null ||
          _deletions.pendingTrimPoster?.url != media.hero ||
          _mediaTab != 'videos') {
        unawaited(_initInlineFromHero());
      }
      unawaited(_checkHeroVideoDuration());
    }
  }

  Future<void> _changeImageSettings(void Function(ProfileMedia) change) =>
      _runProfileAction(
        () => _writeProfileMedia(
          avatarId: _avatarData!.id,
          video: false,
          change: change,
        ),
      );

  Future<void> _selectProfileImage(String url) async {
    if (_isDeleteMode) return;
    await _runProfileAction(
      () => _writeProfileMedia(
        avatarId: _avatarData!.id,
        video: false,
        change: (media) => media.select(url),
      ),
    );
  }

  // Timeline-Daten aus Firebase laden
  Future<void> _loadTimelineData(
    String avatarId, {
    DocumentSnapshot<Map<String, dynamic>>? snapshot,
  }) async {
    try {
      final doc =
          snapshot ??
          await FirebaseFirestore.instance
              .collection('avatars')
              .doc(avatarId)
              .get();
      if (doc.exists && doc.data() != null) {
        // Timeline-Daten laden
        final timeline = doc.data()!['imageTimeline'] as Map<String, dynamic>?;
        if (timeline != null) {
          // Durations laden (URL -> Sekunden)
          final durationsMap = timeline['durations'] as Map<String, dynamic>?;
          if (durationsMap != null) {
            _imageDurations.clear();
            durationsMap.forEach((key, value) {
              _imageDurations[key] = ProfileMedia.imageDurationSeconds(value);
            });
          }
          // LoopMode laden
          final loopMode = timeline['loopMode'];
          if (loopMode is bool) {
            _isImageLoopMode = loopMode;
          }
          // Timeline Enabled laden
          final enabled = timeline['enabled'];
          if (enabled is bool) {
            _isTimelineEnabled = enabled;
          }
          // Active-Status laden
          final activeMap = timeline['active'] as Map<String, dynamic>?;
          if (activeMap != null) {
            _imageActive.clear();
            activeMap.forEach((key, value) {
              if (value is bool) {
                _imageActive[key] = value;
              }
            });
          }
          // Explorer-Sichtbarkeit laden
          final explorerVisibleMap =
              timeline['explorerVisible'] as Map<String, dynamic>?;
          if (explorerVisibleMap != null) {
            _imageExplorerVisible.clear();
            explorerVisibleMap.forEach((key, value) {
              if (value is bool) {
                _imageExplorerVisible[key] = value;
              }
            });
          }

          // WICHTIG: Hero-Image (Index 0) ist IMMER aktiv & sichtbar!
          if (_profileImageUrl != null) {
            final heroUrl = _profileImageUrl!;
            _imageActive[heroUrl] = true;
            _imageExplorerVisible[heroUrl] = true;
          }

          debugPrint(
            '✅ Timeline-Daten geladen: ${_imageDurations.length} Bilder, Loop: $_isImageLoopMode, Enabled: $_isTimelineEnabled',
          );
        }

        // Video-Audio-Settings laden ✅
        final videoAudioMap =
            doc.data()!['videoAudioEnabled'] as Map<String, dynamic>?;
        if (videoAudioMap != null) {
          _videoAudioEnabled.clear();
          videoAudioMap.forEach((key, value) {
            if (value is bool) {
              _videoAudioEnabled[key] = value;
            }
          });
          debugPrint(
            '✅ Video-Audio-Settings geladen: ${_videoAudioEnabled.length} Videos',
          );
        }
      }
    } catch (e) {
      debugPrint('❌ Fehler beim Laden der Timeline-Daten: $e');
    }
  }

  final TextEditingController _textFilterController = TextEditingController();
  // Chunking-Einstellungen (UI)
  double _targetTokens = 400; // Empfehlung: 200–500 (bis 1000)
  double _overlapPercent = 15; // Empfehlung: 10–20%
  double _minChunkTokens = 100; // Empfehlung: 50–100
  // Paging für Textdateien
  static const int _textFilesPageSize = 7;
  int _textFilesPage = 0;
  bool _textFilesExpanded = true;
  String _textFilter = '';
  final TextEditingController _greetingController = TextEditingController();
  final ImagePicker _picker = ImagePicker();
  final AvatarService _avatarService = AvatarService();
  // Credits-Konstanten
  static const int _creditsPerDynamicsGeneration = 50;
  static const int _creditsPerLiveAvatarGeneration = 250;
  final List<File> _newImageFiles = [];
  final List<File> _newVideoFiles = [];
  final List<XFile> _newTextFiles = [];
  final _pendingTextPaths = <Object, String>{};
  final _pendingTextUrls = <String, String>{};
  String? _activeAudioUrl; // ausgewählte Stimmprobe
  String? _profileImageUrl; // Hero-Image
  String? _profileLocalPath; // Hero-Image (lokal, noch nicht hochgeladen)
  bool _isSaving = false;
  final _pendingProfileFields = <String>{};
  VideoPlayerController? _inlineVideoController; // Inline-Player für Videos
  // Inline-Vorschaubild nicht nötig, Thumbnails entstehen in den Tiles per FutureBuilder
  final Map<String, Uint8List> _videoThumbCache = {};
  final Map<String, Future<Uint8List?>> _videoThumbFutureCache = {};

  // bool _autoVideoHeroApplied = false;
  final Set<String> _selectedRemoteImages = {};
  final Set<String> _selectedLocalImages = {};
  final Set<String> _selectedRemoteVideos = {};
  final Set<String> _selectedLocalVideos = {};
  bool get _isDeleteMode =>
      _selectedRemoteImages.isNotEmpty || _selectedLocalImages.isNotEmpty;
  ProfileMediaDeletions _deletions = ProfileMediaDeletions();
  StreamSubscription<ProfileMediaUpdate?>? _deletionChanges;

  List<String> get _visibleImages =>
      _deletions.visible(_imageUrls, video: false);
  List<String> get _visibleVideos =>
      _deletions.visible(_videoUrls, video: true);
  String? _visibleHeroVideo() {
    final url = _getHeroVideoUrl();
    return url != null && _deletions.pending(url, video: true)
        ? _visibleVideos.firstOrNull
        : url;
  }

  void _watchDeletions(AvatarData data) {
    final login = currentOwnerLogin();
    final session = AvatarSectionSession.forCurrentOwner(data.id);
    _deletionChanges?.cancel();
    _deletions = session?.profileDeletions ?? ProfileMediaDeletions();
    _deletionChanges = _deletions.changes.listen((update) {
      if (!mounted ||
          _avatarData?.id != data.id ||
          currentOwnerLogin() != login) {
        return;
      }
      if (update != null) {
        _applyProfileMediaUpdate(data.id, update);
        if (_deletions.pendingTrimPoster != null && _mediaTab == 'videos') {
          _resumeTrimPoster();
          return;
        }
      } else {
        setState(() {});
      }
      if (_inlineHero != null && _inlineHero != _visibleHeroVideo()) {
        unawaited(_initInlineFromHero());
      }
    });
  }

  bool _isDirty = false;
  String? _greetingBaseline;
  int _greetingRecordingRevision = 0;
  bool _hasNonGreetingDirty = false;
  bool _personDataDirty = false;
  // Rect? _cropArea; // ungenutzt
  // Medien-Tab: 'images' oder 'videos'
  String _mediaTab = 'images';
  String? _tabChosenWhileLoading;
  bool _openingProfile = kIsWeb;
  bool _profileStarted = false;
  final _voiceSectionKey = GlobalKey();
  final _voiceController = ExpansibleController();
  bool _openVoiceOnLoad = false;
  // Hero-View-Mode: 'grid' (Kacheln) oder 'list' (drag&drop sortierbar)
  String _heroViewMode = 'grid';
  // List View expanded/collapsed
  bool _isListViewExpanded = false;
  // Cache für Video-Provider-Auswahl, verhindert Zurückspringen nach Fehlern/Reloads
  // String? _cachedVideoProvider; // entfernt (nur BitHuman)
  // ElevenLabs Voice-Parameter (per Avatar speicherbar)
  double _voiceStability = 0.25;
  double _voiceSimilarity = 0.9;
  double _voiceTempo = 1.0;
  String _voiceDialect = 'de-DE';
  // ElevenLabs Voices
  List<Map<String, dynamic>> _elevenVoices = [];
  String? _selectedVoiceId;
  bool _voicesLoading = false;
  bool _voiceSelectionSaving = false;
  ({String sample, String key, String? detail, String? pendingId})?
  _cloneNotice;
  bool _useOwnVoice =
      false; // true = eigene Stimme (cloneVoiceId), false = externe (ElevenLabs)

  // Dynamics Parameter ✨ - PRO DYNAMICS-ID!
  final Map<String, double> _drivingMultipliers = {
    'basic': 0.41,
  }; // dynamicsId -> value
  final Map<String, double> _animationScales = {'basic': 2.0};
  final Map<String, int> _sourceMaxDims = {
    'basic': 1600,
  }; // Auto-berechnet aus Hero-Image!
  final Map<String, bool> _flagsNormalizeLip = {'basic': true};
  final Map<String, bool> _flagsPasteback = {'basic': true};
  final Map<String, String> _animationRegions = {'basic': 'all'};
  Map<String, Map<String, dynamic>> _dynamicsData = {}; // dynamicsId -> data
  final Set<String> _generatingDynamics =
      {}; // Set der gerade generierenden IDs
  final Map<String, int> _dynamicsTimeRemaining = {}; // dynamicsId -> seconds
  final Map<String, Object> _dynamicsWaiters = {};
  final _cancelRequests = <String, Future<Map<String, dynamic>> Function()>{};
  final _stoppingDynamics = <String>{};
  final _deletingDynamics = <String>{};
  final Map<String, Timer?> _dynamicsTimers = {}; // dynamicsId -> Timer
  double _heroVideoDuration = 0; // Hero-Video Dauer in Sekunden
  bool _heroVideoTooLong = false; // Hero-Video > 10 Sek
  String? get _cloneVoiceId {
    final id = (_avatarData?.training?['voice']?['cloneVoiceId'] as String?)
        ?.trim();
    return id == null || id.isEmpty ? null : id;
  }

  final Set<String> _refreshingImages = {};
  late final List<String> _countryOptions;

  Widget _buildChunkingControls() {
    // Empfehlungen: target 800–1200, overlap 50–150, minChunk ca. 60–80% target
    final double minAllowed = 200;
    final double maxAllowed = 2000;
    // minChunkTokens nicht größer als targetTokens
    if (_minChunkTokens > _targetTokens) _minChunkTokens = _targetTokens;
    final double recommendedMin = (_targetTokens * 0.7).clamp(1, _targetTokens);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        // target_tokens
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Text(
              context.read<LocalizationService>().t(
                'avatars.details.chunk.targetTokens',
              ),
              style: const TextStyle(color: Colors.white70),
            ),
            Text(
              _targetTokens.round().toString(),
              style: const TextStyle(color: Colors.white),
            ),
          ],
        ),
        SliderTheme(
          data: SliderTheme.of(context).copyWith(
            activeTrackColor: AppColors.magenta.withValues(
              alpha: 0.8,
            ), // GMBC Magenta
            inactiveTrackColor: Colors.white.withValues(alpha: 0.15),
            overlayColor: AppColors.magenta.withValues(alpha: 0.2),
            thumbShape: const GradientSliderThumbShape(
              thumbRadius: 8.0,
            ), // GMBC Kugel
            trackHeight: 4.0,
            showValueIndicator: ShowValueIndicator.onDrag,
            valueIndicatorColor: Colors.white,
            valueIndicatorTextStyle: const TextStyle(
              color: AppColors.magenta,
              fontWeight: FontWeight.w600,
            ),
          ),
          child: Slider(
            min: minAllowed,
            max: maxAllowed,
            divisions: ((maxAllowed - minAllowed) / 50).round(),
            value: _targetTokens.clamp(minAllowed, maxAllowed),
            label: _targetTokens.round().toString(),
            onChanged: (v) => setState(() {
              _targetTokens = v;
              // minChunk sinnvoll nachführen (mind. 60% target, nicht größer als target)
              final double min60 = (_targetTokens * 0.6);
              if (_minChunkTokens < min60) _minChunkTokens = min60;
              if (_minChunkTokens > _targetTokens) {
                _minChunkTokens = _targetTokens;
              }
            }),
          ),
        ),
        const SizedBox(height: 6),
        // overlap (Prozent)
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Text(
              context.read<LocalizationService>().t(
                'avatars.details.chunk.overlap',
              ),
              style: const TextStyle(color: Colors.white70),
            ),
            Text(
              '${_overlapPercent.round()}%',
              style: const TextStyle(color: Colors.white),
            ),
          ],
        ),
        SliderTheme(
          data: SliderTheme.of(context).copyWith(
            activeTrackColor: AppColors.magenta.withValues(
              alpha: 0.8,
            ), // GMBC Magenta
            inactiveTrackColor: Colors.white.withValues(alpha: 0.15),
            overlayColor: AppColors.magenta.withValues(alpha: 0.2),
            thumbShape: const GradientSliderThumbShape(
              thumbRadius: 8.0,
            ), // GMBC Kugel
            trackHeight: 4.0,
            showValueIndicator: ShowValueIndicator.onDrag,
            valueIndicatorColor: Colors.white,
            valueIndicatorTextStyle: const TextStyle(
              color: AppColors.magenta,
              fontWeight: FontWeight.w600,
            ),
          ),
          child: Slider(
            min: 0,
            max: 40,
            divisions: 40,
            value: _overlapPercent.clamp(0, 40),
            label: '${_overlapPercent.round()}%',
            onChanged: (v) => setState(() => _overlapPercent = v),
          ),
        ),
        const SizedBox(height: 6),
        // min_chunk_tokens
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Text(
              context.read<LocalizationService>().t(
                'avatars.details.chunk.minSize',
              ),
              style: const TextStyle(color: Colors.white70),
            ),
            Text(
              _minChunkTokens.round().toString(),
              style: const TextStyle(color: Colors.white),
            ),
          ],
        ),
        SliderTheme(
          data: SliderTheme.of(context).copyWith(
            activeTrackColor: AppColors.magenta.withValues(
              alpha: 0.8,
            ), // GMBC Magenta
            inactiveTrackColor: Colors.white.withValues(alpha: 0.15),
            overlayColor: AppColors.magenta.withValues(alpha: 0.2),
            thumbShape: const GradientSliderThumbShape(
              thumbRadius: 8.0,
            ), // GMBC Kugel
            trackHeight: 4.0,
            showValueIndicator: ShowValueIndicator.onDrag,
            valueIndicatorColor: Colors.white,
            valueIndicatorTextStyle: const TextStyle(
              color: AppColors.magenta,
              fontWeight: FontWeight.w600,
            ),
          ),
          child: Slider(
            min: 1,
            max: _targetTokens,
            divisions: (_targetTokens / 10).round().clamp(1, 1000000),
            value: _minChunkTokens.clamp(1, _targetTokens),
            label: _minChunkTokens.round().toString(),
            onChanged: (v) => setState(() => _minChunkTokens = v),
          ),
        ),
        const SizedBox(height: 4),
        Text(
          context.read<LocalizationService>().t(
            'avatars.details.chunk.recommendation',
            params: {'min': recommendedMin.round().toString()},
          ),
          style: const TextStyle(color: Colors.white38, fontSize: 12),
        ),
      ],
    );
  }

  bool _isGeneratingAvatar = false;
  // Entfernt: dispose hier, da es unten bereits eine vollständige dispose()-Methode gibt

  bool get _regionCanApply {
    final input = _regionInputController.text.trim();
    if (input.isEmpty) return false;

    final hasDigits = RegExp(r'^\d{4,6}$').hasMatch(input);
    if (hasDigits && _countryController.text.trim().isEmpty) {
      _countryController.text = 'Deutschland';
    }

    return _countryController.text.trim().isNotEmpty;
  }

  // Berechne Start-Zeit für ein Image (basierend auf akkumulierter Duration)
  String _getImageStartTime(int index) {
    int totalSeconds = 0;
    final images = _visibleImages;
    for (int i = 0; i < index; i++) {
      if (i < images.length) {
        final url = images[i];
        // Nur aktive Bilder zählen für die Timeline
        if (_imageActive[url] ?? true) {
          totalSeconds += _imageDurations[url] ?? 60;
        }
      }
    }
    final minutes = totalSeconds ~/ 60;
    final seconds = totalSeconds % 60;
    return '${minutes.toString().padLeft(2, '0')}:${seconds.toString().padLeft(2, '0')}';
  }

  // Berechne die Gesamt-Endzeit aller aktiven Bilder
  String _getTotalEndTime() {
    int totalSeconds = 0;
    for (final url in _visibleImages) {
      if (_imageActive[url] ?? true) {
        totalSeconds += _imageDurations[url] ?? 60;
      }
    }
    final minutes = totalSeconds ~/ 60;
    final seconds = totalSeconds % 60;
    return '${minutes.toString().padLeft(2, '0')}:${seconds.toString().padLeft(2, '0')}';
  }

  // Explorer-Info-Dialog anzeigen
  Future<void> _showExplorerInfoDialog({bool forceShow = false}) async {
    final prefs = await SharedPreferences.getInstance();
    final hasSeenInfo = prefs.getBool('hasSeenExplorerInfo') ?? false;

    // forceShow: true → Info-Button (immer zeigen, startet Bildungskreislauf neu)
    // forceShow: false → Auge-Klick (nur beim ersten Mal)
    if (!forceShow && hasSeenInfo) return;

    // Info-Button → Reset der Einstellung, damit Bildungskreislauf neu startet
    if (forceShow) {
      await prefs.setBool('hasSeenExplorerInfo', false);
    }
    if (!mounted) return;

    bool dontShowAgain = false;
    final loc = context.read<LocalizationService>();

    await showDialog(
      context: context,
      builder: (context) => StatefulBuilder(
        builder: (context, setDialogState) => AlertDialog(
          backgroundColor: const Color(0xFF1A1A1A),
          scrollable: true,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(16),
          ),
          title: Stack(
            alignment: Alignment.center,
            children: [
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 24),
                child: Text(
                  loc.t('avatars.details.homeGallery'),
                  textAlign: TextAlign.center,
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 20,
                    fontWeight: FontWeight.bold,
                  ),
                ),
              ),
              Positioned(
                top: -8,
                right: -8,
                child: IconButton(
                  icon: const Icon(Icons.close, color: Colors.white54),
                  tooltip: loc.t('campaignShop.close'),
                  onPressed: () => Navigator.of(context).pop(),
                ),
              ),
            ],
          ),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              RichText(
                textAlign: TextAlign.center,
                text: TextSpan(
                  children: [
                    WidgetSpan(
                      child: ShaderMask(
                        shaderCallback: (bounds) => Theme.of(context)
                            .extension<AppGradients>()!
                            .magentaBlue
                            .createShader(bounds),
                        child: Text(
                          loc.t('avatars.details.enabledImages'),
                          textAlign: TextAlign.center,
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 12,
                            height: 1.5,
                            fontWeight: FontWeight.bold,
                          ),
                        ),
                      ),
                    ),
                    TextSpan(
                      text: "\n${loc.t('avatars.details.galleryHint')}",
                      style: const TextStyle(
                        color: Colors.white70,
                        fontSize: 12,
                        height: 1.5,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 24),
              // Großes Auge-Icon mit GMBC Gradient
              ShaderMask(
                shaderCallback: (bounds) => Theme.of(
                  context,
                ).extension<AppGradients>()!.magentaBlue.createShader(bounds),
                child: const Icon(
                  Icons.visibility,
                  size: 125,
                  color: Colors.white,
                ),
              ),
              const SizedBox(height: 24),
              // Checkbox
              InkWell(
                onTap: () {
                  setDialogState(() => dontShowAgain = !dontShowAgain);
                },
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  crossAxisAlignment: CrossAxisAlignment.center,
                  children: [
                    Container(
                      width: 16,
                      height: 16,
                      decoration: BoxDecoration(
                        gradient: dontShowAgain
                            ? Theme.of(
                                context,
                              ).extension<AppGradients>()!.magentaBlue
                            : null,
                        border: Border.all(
                          color: dontShowAgain
                              ? Colors.transparent
                              : Colors.grey,
                          width: 1.5,
                        ),
                        borderRadius: BorderRadius.circular(3),
                      ),
                      child: dontShowAgain
                          ? const Icon(
                              Icons.check,
                              size: 12,
                              color: Colors.white,
                            )
                          : null,
                    ),
                    const SizedBox(width: 8),
                    Flexible(
                      child: Text(
                        loc.t('avatars.details.hideDialog'),
                        style: const TextStyle(
                          color: Colors.white70,
                          fontSize: 11,
                          height: 1.0,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
          actions: [
            Center(
              child: ElevatedButton(
                onPressed: () async {
                  final nav = Navigator.of(context);
                  if (dontShowAgain) {
                    await prefs.setBool('hasSeenExplorerInfo', true);
                  }
                  nav.pop();
                },
                style: ElevatedButton.styleFrom(
                  backgroundColor: Colors.white,
                  padding: const EdgeInsets.symmetric(
                    horizontal: 32,
                    vertical: 12,
                  ),
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(8),
                  ),
                ),
                child: ShaderMask(
                  shaderCallback: (bounds) => Theme.of(
                    context,
                  ).extension<AppGradients>()!.magentaBlue.createShader(bounds),
                  child: Text(
                    loc.t('playlist.timeline.gotIt'),
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 16,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _loadMediaOriginalNames(
    String avatarId, {
    AvatarSectionSession? visit,
  }) async {
    final login = currentOwnerLogin();
    final request = ++_metadataRequest;
    final previous = Map.of(_mediaThumbUrls);
    bool current() =>
        mounted &&
        request == _metadataRequest &&
        _avatarData?.id == avatarId &&
        login == currentOwnerLogin() &&
        (visit == null ||
            identical(AvatarSectionSession.lookup(avatarId), visit));

    // Apply video metadata as soon as its own query completes. The shared
    // owner stream can also confirm it before get() returns, or after a retry.
    void accept(
      List<AvatarMedia> rows, {
      required bool videos,
      bool live = false,
    }) {
      if (!current()) return;
      final profileUrls = videos
          ? {for (final url in _videoUrls) ProfileMedia.galleryKey(url): url}
          : const <String, String>{};
      setState(() {
        for (final media in rows) {
          final url = videos
              ? profileUrls[ProfileMedia.galleryKey(media.url)]
              : media.url;
          if (url == null) continue;
          final key = ProfileMedia.key(url);
          if (media.originalFileName?.isNotEmpty == true) {
            _mediaOriginalNames[key] = media.originalFileName!;
          }
          if (videos && (media.durationMs ?? 0) > 0) {
            _profileDurations[url] = media.durationMs!;
          }
          if (media.thumbUrl?.isNotEmpty == true &&
              !_pendingVideoPosters.containsKey(url) &&
              (live || _mediaThumbUrls[key] == previous[key])) {
            _mediaThumbUrls[key] = media.thumbUrl!;
          }
        }
        if (videos) _videoMetadataReady = true;
      });
      // Prepare only the starred clip while the owner is still on Photos.
      if (!kIsWeb ||
          !videos ||
          _mediaTab == 'videos' ||
          visit?.confirmedAvatar == null) {
        return;
      }
      final hero = _visibleHeroVideo();
      if (hero == null || _pendingVideoPosters.containsKey(hero)) return;
      final image = _thumbUrlForMedia(hero);
      if (image == null || ProfileMedia.key(image) == ProfileMedia.key(hero)) {
        return;
      }
      unawaited(
        precacheImage(
          GalleryVideoPoster.profile(avatarId, hero, image),
          context,
          onError: (_, _) {},
        ),
      );
    }

    _videoMetadataChanges?.cancel();
    _videoMetadataChanges = visit?.galleryChanges.listen((type) {
      if (type != AvatarMediaType.video ||
          !current() ||
          visit.confirmedAvatar == null) {
        return;
      }
      final rows = _mediaSvc.loadedByType(visit, type);
      if (rows != null) accept(rows, videos: true, live: true);
    });

    Future<void> load(AvatarMediaType type) async {
      final video = type == AvatarMediaType.video;
      try {
        final rows = await _mediaSvc.listByType(avatarId, type, visit: visit);
        if (!current()) return;
        // A server snapshot can overtake the original get() on first open.
        final latest =
            video && visit != null && _mediaSvc.hasLiveType(visit, type)
            ? _mediaSvc.loadedByType(visit, type)
            : null;
        accept(latest ?? rows, videos: video);
      } catch (error) {
        if (video && current()) setState(() => _videoMetadataReady = true);
        debugPrint(
          'Profile metadata unavailable (${type.name}, ${error.runtimeType})',
        );
      }
    }

    await Future.wait(AvatarMediaType.values.map(load));
    if (current()) setState(() => _mediaOriginalNamesLoaded = true);
  }

  /// Gibt – falls vorhanden – die vom Backend generierte Thumbnail-URL
  /// für ein Media-Item zurück (genutzt v.a. für Video-Thumbnails im Web).
  String? _thumbUrlForMedia(String url) {
    String stripQuery(String u) {
      final i = u.indexOf('?');
      return i == -1 ? u : u.substring(0, i);
    }

    final base = stripQuery(url);
    return _mediaThumbUrls[base];
  }

  void _updateDirty() {
    final current = _avatarData;
    if (current == null) {
      if (mounted) {
        setState(() {
          _isDirty = false;
          _hasNonGreetingDirty = false;
          _personDataDirty = false;
        });
      }
      return;
    }

    bool dirty = false;
    bool nonGreetingDirty = false;
    bool personDataChanged = false;

    // Textfelder (Personendaten)
    if (_firstNameController.text.trim() != current.firstName) {
      dirty = true;
      nonGreetingDirty = true;
      personDataChanged = true;
    }
    if ((_nicknameController.text.trim()) != (current.nickname ?? '')) {
      dirty = true;
      nonGreetingDirty = true;
      personDataChanged = true;
    }
    if ((_lastNameController.text.trim()) != (current.lastName ?? '')) {
      dirty = true;
      nonGreetingDirty = true;
      personDataChanged = true;
    }
    if ((_cityController.text.trim()) != (current.city ?? '')) {
      dirty = true;
      nonGreetingDirty = true;
      personDataChanged = true;
    }
    if ((_postalCodeController.text.trim()) != (current.postalCode ?? '')) {
      dirty = true;
      nonGreetingDirty = true;
      personDataChanged = true;
    }
    if ((_countryController.text.trim()) != (current.country ?? '')) {
      dirty = true;
      nonGreetingDirty = true;
      personDataChanged = true;
    }
    // Begrüßungstext (Baseline = initialer Text im Controller, sonst gespeicherter Wert)
    final baselineGreeting = _greetingBaseline ?? current.greetingText ?? '';
    final greetingChanged = _greetingController.text.trim() != baselineGreeting;
    if (greetingChanged) dirty = true;

    // Dates (nur Datum vergleichen)
    bool sameDate(DateTime? a, DateTime? b) {
      if (a == null && b == null) return true;
      if (a == null || b == null) return false;
      return a.year == b.year && a.month == b.month && a.day == b.day;
    }

    if (!sameDate(_birthDate, current.birthDate)) {
      dirty = true;
      nonGreetingDirty = true;
      personDataChanged = true;
    }
    if (!sameDate(_deathDate, current.deathDate)) {
      dirty = true;
      nonGreetingDirty = true;
      personDataChanged = true;
    }

    // Hero-Image / Profilbild geändert
    final baselineHero = current.avatarImageUrl;
    if ((_profileImageUrl ?? '') != (baselineHero ?? '')) {
      dirty = true;
      nonGreetingDirty = true;
    }

    // Neue lokale Dateien oder Freitext
    if (_newImageFiles.isNotEmpty ||
        _newVideoFiles.isNotEmpty ||
        _newTextFiles.isNotEmpty) {
      dirty = true;
      nonGreetingDirty = true;
    }
    if (_textAreaController.text.trim().isNotEmpty) {
      dirty = true;
      nonGreetingDirty = true;
    }

    if (mounted) {
      setState(() {
        _isDirty = dirty;
        _hasNonGreetingDirty = nonGreetingDirty;
        _personDataDirty = personDataChanged;
      });
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (kIsWeb && !_guided) {
      final loc = context.watch<LocalizationService>();
      web.setSessionStorage(
        'hauau.details.labels',
        jsonEncode({
          'title': loc.t('avatars.details.appbarTitle'),
          'hint': loc.t('avatars.details.mediaHint'),
          'loading': loc.t('creatorAd.loading'),
          'rtl': Directionality.of(context) == TextDirection.rtl,
        }),
      );
    }
    if (!kIsWeb ||
        _profileStarted ||
        _guided ||
        _avatarData != null ||
        _tabChosenWhileLoading != null) {
      return;
    }
    final id = switch (ModalRoute.of(context)?.settings.arguments) {
      AvatarData avatar || {'avatar': AvatarData avatar} => avatar.id,
      {'avatarId': String id} || String id => id.trim(),
      _ => null,
    };
    if (id != null && id.isNotEmpty) {
      _mediaTab = AvatarSectionSession.savedProfileMediaTab(id);
      unawaited(_openProfile());
    }
  }

  AppLifecycleListener? _editorLifecycle;
  bool _checkingSession = false;

  Future<void> _resumeEditor() async {
    if (!mounted ||
        _checkingSession ||
        web.browserIsOffline ||
        ModalRoute.of(context)?.isCurrent != true) {
      return;
    }
    final avatar = _avatarData;
    final user = FirebaseAuth.instance.currentUser;
    if (avatar == null ||
        user == null ||
        user.uid != avatar.userId ||
        AvatarSectionSession.lookup(avatar.id)?.confirmedAvatar == null) {
      return;
    }
    _checkingSession = true;
    try {
      // Reuse a valid token. On wake let Firebase renew an expired one
      // while the editor is still open, before a possible browser reload.
      await user.getIdToken();
    } finally {
      _checkingSession = false;
    }
  }

  @override
  void initState() {
    super.initState();
    if (kIsWeb && !_guided) {
      _editorLifecycle = AppLifecycleListener(
        onResume: () => _resumeEditor().ignore(),
      );
    }
    final guideAvatar = widget.guideAvatar;
    if (guideAvatar != null) {
      _useOwnVoice = true;
      final draft = widget.guideDraft;
      if (draft != null) {
        final missing = guideAvatar.setupMediaUrls.indexOf(null);
        draft.step ??= missing < 0 ? 1 : missing;
        draft.open = true;
        unawaited(draft.save());
      }
      _applyAvatar(guideAvatar);
      _guideConfirmation = Future.microtask(() => _confirmGuide(guideAvatar));
      _avatarDocSubscription = FirebaseFirestore.instance
          .collection('avatars')
          .doc(guideAvatar.id)
          .snapshots(includeMetadataChanges: true)
          .listen(
            (snapshot) {
              if (!mounted) return;
              if (snapshot.metadata.isFromCache ||
                  snapshot.metadata.hasPendingWrites) {
                return;
              }
              final data = snapshot.data();
              if (data == null ||
                  data['userId'] != FirebaseAuth.instance.currentUser?.uid) {
                _closeGuide();
                return;
              }
              _applyAvatar(AvatarData.fromMap({...data, 'id': snapshot.id}));
            },
            onError: (Object error) {
              if (error is FirebaseException &&
                  error.code == 'permission-denied') {
                _closeGuide();
              }
            },
          );
      return;
    }
    _countryOptions =
        countries
            .map((entry) => entry['name'] ?? '')
            .where((name) => name.isNotEmpty)
            .toList()
          ..sort((a, b) => a.toLowerCase().compareTo(b.toLowerCase()));
    // Falls bereits ein Land existiert (z. B. aus Auto-Resolve), auf Optionsnamen normalisieren
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final raw = _countryController.text.trim();
      if (raw.isEmpty) return;
      String? normalized;
      for (final entry in countries) {
        final name = (entry['name'] ?? '').toString().trim();
        final code = (entry['code'] ?? '').toString().trim();
        if (name.isEmpty) continue;
        if (raw.toLowerCase() == name.toLowerCase() ||
            raw.toLowerCase() == code.toLowerCase()) {
          normalized = name;
          break;
        }
      }
      if (normalized != null && normalized != raw) {
        if (mounted) {
          setState(() {
            _countryController.text = normalized!;
          });
        }
      }
    });
    // Textfilter-Listener (nicht dirty-relevant)
    _textFilterController.addListener(() {
      final v = _textFilterController.text.trim();
      if (v != _textFilter) {
        setState(() {
          _textFilter = v;
          _textFilesPage = 0;
        });
      }
    });
    WidgetsBinding.instance.addPostFrameCallback((_) => _openProfile());
  }

  Future<void> _openProfile() async {
    if (!mounted || _profileStarted) return;
    _profileStarted = true;
    final args = ModalRoute.of(context)?.settings.arguments;
    final selectedAvatar = switch (args) {
      AvatarData avatar => avatar,
      {'avatar': AvatarData avatar} => avatar,
      _ => null,
    };
    String? avatarIdFromArgs;
    if (selectedAvatar != null) {
      AvatarSectionSession.open(selectedAvatar);
      avatarIdFromArgs = selectedAvatar.id;
    } else if (args is Map && args['avatarId'] is String) {
      avatarIdFromArgs = (args['avatarId'] as String).trim();
      _openVoiceOnLoad = args['showVoice'] == true;
    } else if (args is String) {
      avatarIdFromArgs = args.trim();
    }

    // Fallback: Browser-Reload (Web) oder verlorene Navigation → letzte Avatar-ID aus SharedPreferences
    if ((avatarIdFromArgs == null || avatarIdFromArgs.isEmpty) && kIsWeb) {
      final prefs = await SharedPreferences.getInstance();
      avatarIdFromArgs = prefs.getString('lastAvatarDetailsId');
    }

    if (avatarIdFromArgs != null && avatarIdFromArgs.isNotEmpty) {
      final loading = _fetchLatest(avatarIdFromArgs, fallback: selectedAvatar);
      // Für spätere Reloads merken
      try {
        final prefs = await SharedPreferences.getInstance();
        await prefs.setString('lastAvatarDetailsId', avatarIdFromArgs);
      } catch (_) {}
      await loading;
    }
    if (mounted && _avatarData == null && _openingProfile) {
      setState(() => _openingProfile = false);
    }
  }

  @override
  void dispose() {
    _editorLifecycle?.dispose();
    _stopReload?.call();
    _voiceController.dispose();
    _videoMetadataChanges?.cancel();
    _deletionChanges?.cancel();
    _profileScroll.dispose();
    _videoScroll.dispose();
    _retainClips();
    _avatarDocSubscription?.cancel();
    _firstNameController.dispose();
    _nicknameController.dispose();
    _lastNameController.dispose();
    _cityController.dispose();
    _postalCodeController.dispose();
    _countryController.dispose();
    _birthDateController.dispose();
    _deathDateController.dispose();
    _greetingController.dispose();
    _regionInputController.dispose();
    _inlineRequest++;
    _inlineVideoController?.dispose();
    // Dynamics Timer aufräumen (ALLE Timer!)
    for (final timer in _dynamicsTimers.values) {
      timer?.cancel();
    }
    _dynamicsTimers.clear();
    super.dispose();
  }

  Future<bool> _confirmGuide(AvatarData avatar) async {
    bool confirmed = false;
    Object? failure;
    try {
      confirmed =
          widget.guideConfirmed ||
          await _avatarService.beginGuide(avatar.id, avatar.userId) != null;
    } catch (error) {
      failure = error;
    }
    if (!mounted || ModalRoute.of(context)?.isActive != true) return false;
    if (FirebaseAuth.instance.currentUser?.uid != avatar.userId) {
      _closeGuide();
      return false;
    }
    if (!confirmed) {
      if (failure != null) {
        final loc = context.read<LocalizationService>();
        _showSystemSnack(
          failure is AvatarGuideInProgress
              ? loc.t('avatars.setup.creationBlocked')
              : loc.t('avatars.errorLoad', params: {'msg': failure.toString()}),
        );
      }
      _closeGuide();
      return false;
    }
    unawaited(_resumeProfileUploads(avatar.id));
    final draft = widget.guideDraft;
    draft?.sharePosition();
    final video = _avatarData?.setupMediaUrls[1];
    if (draft?.step == 1 &&
        video != null &&
        draft?.video == ProfileMedia.key(video)) {
      final editor = draft?.editor;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted ||
            ModalRoute.isCurrentOf(context) != true ||
            draft?.editor != editor ||
            _getHeroVideoUrl() != video) {
          return;
        }
        if (editor == 'trim') {
          unawaited(_runProfileAction(() => _editHeroVideo(video)));
        } else if (editor == 'poster') {
          unawaited(_runProfileAction(() => _chooseGuideVideoPoster(video)));
        }
      });
      WidgetsBinding.instance.ensureVisualUpdate();
    }
    return true;
  }

  // The web picker must open on the tap. Wait for the guide after selection.
  Future<bool> _canContinueProfileAction() async {
    if (!mounted) return false;
    final guide = widget.guideAvatar;
    if (guide == null) return true;
    return await _guideConfirmation &&
        mounted &&
        ModalRoute.of(context)?.isCurrent == true &&
        FirebaseAuth.instance.currentUser?.uid == guide.userId;
  }

  void _closeGuide() {
    _retainClips();
    if (!mounted) return;
    final route = ModalRoute.of(context);
    if (route == null || !route.isActive) return;
    final navigator = Navigator.of(context);
    navigator.popUntil((current) => current == route);
    navigator.pop();
  }

  Future<void> _createSlugFlow() async {
    if (_avatarData == null) return;
    final loc = context.read<LocalizationService>();
    final TextEditingController ctrl = TextEditingController();
    // Vorschlag aus Vorname/Nickname/Nachname
    final parts = <String>[];
    if ((_avatarData!.nickname ?? '').trim().isNotEmpty) {
      parts.add(_avatarData!.nickname!.trim());
    } else {
      parts.add(_avatarData!.firstName.trim());
      if ((_avatarData!.lastName ?? '').trim().isNotEmpty) {
        parts.add(_avatarData!.lastName!.trim());
      }
    }
    ctrl.text = _slugify(parts.join(' '));

    List<String> buildSuggestions() {
      final String first = _avatarData!.firstName.trim();
      final String? nick = (_avatarData!.nickname ?? '').trim().isNotEmpty
          ? _avatarData!.nickname!.trim()
          : null;
      final String? last = (_avatarData!.lastName ?? '').trim().isNotEmpty
          ? _avatarData!.lastName!.trim()
          : null;
      final s = <String>{};
      if (nick != null) s.add(_slugify(nick));
      if (first.isNotEmpty && last != null) s.add(_slugify('$first $last'));
      if (first.isNotEmpty && nick != null) s.add(_slugify('$first $nick'));
      if (last != null) s.add(_slugify(last));
      if (s.isEmpty) s.add(_slugify(first));
      return s.take(3).toList();
    }

    final ok = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) {
        bool available = false;
        bool checked = false;
        bool checking = false;
        List<String> suggestions = buildSuggestions();
        return StatefulBuilder(
          builder: (ctx2, setDlg) => AlertDialog(
            scrollable: true,
            backgroundColor: const Color(0xFF1A1A1A),
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(12),
            ),
            title: ShaderMask(
              shaderCallback: (b) => Theme.of(
                ctx2,
              ).extension<AppGradients>()!.magentaBlue.createShader(b),
              child: Text(
                loc.t('avatars.details.createUrl'),
                style: const TextStyle(color: Colors.white),
              ),
            ),
            content: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  loc.t('avatars.details.chooseUrl'),
                  style: const TextStyle(color: Colors.white70, fontSize: 13),
                ),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: suggestions.map((s) {
                    return InkWell(
                      onTap: () {
                        ctrl.text = s;
                        setDlg(() {
                          checked = false;
                          available = false;
                        });
                      },
                      child: Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 10,
                          vertical: 6,
                        ),
                        decoration: BoxDecoration(
                          borderRadius: BorderRadius.circular(16),
                          gradient: Theme.of(
                            ctx2,
                          ).extension<AppGradients>()!.magentaBlue,
                        ),
                        child: Text(
                          s,
                          style: const TextStyle(
                            color: Colors.white,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                    );
                  }).toList(),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: ctrl,
                  autofocus: true,
                  style: const TextStyle(color: Colors.white),
                  decoration: InputDecoration(
                    labelText: loc.t('common.name'),
                    labelStyle: const TextStyle(color: Colors.white70),
                    hintText: 'ralf-matten',
                    hintStyle: const TextStyle(color: Colors.white38),
                  ),
                  onChanged: (v) {
                    final s = _slugify(v);
                    if (s != v) {
                      final pos = TextSelection.collapsed(offset: s.length);
                      ctrl.value = TextEditingValue(text: s, selection: pos);
                    }
                    setDlg(() {
                      checked = false;
                      available = false;
                    });
                  },
                ),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 10,
                  runSpacing: 4,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    ElevatedButton(
                      onPressed: checking
                          ? null
                          : () async {
                              final slug = _slugify(ctrl.text);
                              if (slug.isEmpty) return;
                              setDlg(() {
                                checking = true;
                                checked = false;
                                available = false;
                              });
                              final fs = FirebaseFirestore.instance;
                              try {
                                final q = await fs
                                    .collection('slugs')
                                    .doc(slug)
                                    .get();
                                setDlg(() {
                                  checking = false;
                                  checked = true;
                                  available =
                                      !q.exists ||
                                      (q.data()?['avatarId'] ==
                                          _avatarData!.id);
                                });
                              } catch (_) {
                                // Fallback bei fehlender Berechtigung → als nicht verfügbar markieren
                                setDlg(() {
                                  checking = false;
                                  checked = true;
                                  available = false;
                                });
                              }
                            },
                      child: checking
                          ? const SizedBox(
                              width: 16,
                              height: 16,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            )
                          : Text(loc.t('avatars.details.checkName')),
                    ),
                    if (checked && available)
                      Text(
                        loc.t('avatars.details.availableName'),
                        style: const TextStyle(
                          color: Color(0xFF00FF94),
                          fontWeight: FontWeight.w700,
                        ),
                      )
                    else if (checked && !available)
                      Text(
                        loc.t('avatars.details.usedName'),
                        style: const TextStyle(
                          color: Colors.redAccent,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                  ],
                ),
                const SizedBox(height: 8),
                // URL vollständig anzeigen (Zeilenumbruch erlaubt) + Copy-Icon rechts (aktiv erst nach erfolgreicher Prüfung)
                Row(
                  crossAxisAlignment: CrossAxisAlignment.center,
                  children: [
                    Expanded(
                      child: SelectableText(
                        'https://www.hauau.de/#/avatar/${ctrl.text}',
                        style: const TextStyle(
                          color: Colors.white54,
                          fontSize: 12,
                        ),
                      ),
                    ),
                    IconButton(
                      tooltip: (checked && available)
                          ? loc.t('creatorLanding.copy')
                          : loc.t('avatars.details.checkFirst'),
                      onPressed: (checked && available)
                          ? () async {
                              final url =
                                  'https://www.hauau.de/#/avatar/${ctrl.text}';
                              await Clipboard.setData(ClipboardData(text: url));
                              if (context.mounted) {
                                ScaffoldMessenger.of(context).showSnackBar(
                                  SnackBar(
                                    content: Text(
                                      loc.t('campaignShop.linkCopied'),
                                    ),
                                  ),
                                );
                              }
                            }
                          : null,
                      icon: (checked && available)
                          ? ShaderMask(
                              shaderCallback: (b) => Theme.of(context)
                                  .extension<AppGradients>()!
                                  .magentaBlue
                                  .createShader(b),
                              child: const Icon(
                                Icons.copy,
                                color: Colors.white,
                                size: 18,
                              ),
                            )
                          : const Icon(
                              Icons.copy,
                              color: Colors.white24,
                              size: 18,
                            ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                Text(
                  loc.t('avatars.details.permanentUrl'),
                  style: const TextStyle(color: Colors.white70, fontSize: 12),
                ),
              ],
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx2, false),
                child: Text(
                  context.read<LocalizationService>().t('buttons.cancel'),
                ),
              ),
              ElevatedButton(
                onPressed: (checked && available)
                    ? () async {
                        final slug = _slugify(ctrl.text);
                        if (slug.isEmpty) return;
                        final fs = FirebaseFirestore.instance;
                        try {
                          await fs.runTransaction((tx) async {
                            final slugRef = fs.collection('slugs').doc(slug);
                            final snap = await tx.get(slugRef);
                            if (snap.exists &&
                                snap.data()?['avatarId'] != _avatarData!.id) {
                              throw Exception('exists');
                            }
                            tx.set(slugRef, {'avatarId': _avatarData!.id});
                            tx.set(
                              fs.collection('avatars').doc(_avatarData!.id),
                              {
                                'slug': slug,
                                'updatedAt':
                                    DateTime.now().millisecondsSinceEpoch,
                              },
                              SetOptions(merge: true),
                            );
                          });
                          if (mounted) {
                            setState(() {
                              _slugCache = slug;
                              _avatarData = _avatarData!.copyWith(
                                updatedAt: DateTime.now(),
                              );
                            });
                          }
                          Navigator.pop(ctx2, true);
                        } catch (_) {
                          if (mounted) {
                            ScaffoldMessenger.of(context).showSnackBar(
                              SnackBar(
                                content: Text(
                                  loc.t('avatars.details.urlConflict'),
                                ),
                              ),
                            );
                          }
                        }
                      }
                    : null,
                child: Text(loc.t('avatars.details.saveTooltip')),
              ),
            ],
          ),
        );
      },
    );
    if (ok == true && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(loc.t('avatars.details.savedUrl'))),
      );
    }
  }

  Future<void> _showSlugInfo() async {
    final s = _avatarSlug;
    if (s == null || s.isEmpty) return;
    final loc = context.read<LocalizationService>();
    final url = 'https://www.hauau.de/#/avatar/$s';
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: const Color(0xFF1A1A1A),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        title: Text(
          loc.t('avatars.details.avatarUrl'),
          style: const TextStyle(color: Colors.white),
        ),
        content: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Expanded(
              child: Text(
                url,
                style: const TextStyle(color: Colors.white70),
                overflow: TextOverflow.ellipsis,
              ),
            ),
            IconButton(
              tooltip: loc.t('creatorLanding.copy'),
              onPressed: () async {
                await Clipboard.setData(ClipboardData(text: url));
                if (mounted) {
                  ScaffoldMessenger.of(context).showSnackBar(
                    SnackBar(content: Text(loc.t('campaignShop.linkCopied'))),
                  );
                }
              },
              icon: ShaderMask(
                shaderCallback: (b) => Theme.of(
                  ctx,
                ).extension<AppGradients>()!.magentaBlue.createShader(b),
                child: const Icon(Icons.copy, color: Colors.white),
              ),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: Text(loc.t('campaignShop.close')),
          ),
        ],
      ),
    );
  }

  Future<void> _fetchLatest(String id, {AvatarData? fallback}) async {
    try {
      // The reload path may have verified ownership and decoded the image
      // before this route is built. Use both in the first build when available.
      final visit = kIsWeb ? AvatarSectionSession.lookup(id) : null;
      final DocumentSnapshot<Map<String, dynamic>> snapshot;
      try {
        snapshot =
            visit?.confirmedAvatar ?? await AvatarSectionSession.avatar(id);
      } on StateError {
        // The owner listener closes a pending read when the document is
        // deleted or access is lost. Let _openProfile end the visual handoff.
        if (visit != null &&
            !identical(AvatarSectionSession.lookup(id), visit)) {
          return;
        }
        rethrow;
      }
      final data = snapshot.data();
      if (!mounted || data == null) return;
      if (kIsWeb &&
          (data['deleting'] == true ||
              data['userId'] != FirebaseAuth.instance.currentUser?.uid ||
              (visit != null &&
                  !identical(AvatarSectionSession.lookup(id), visit)))) {
        return;
      }
      await _applyAvatar(AvatarData.fromMap(data), snapshot: snapshot);
      if (mounted) await _resumeProfileUploads(id);
    } on FirebaseException catch (error) {
      if (mounted && error.code == 'unavailable' && fallback != null) {
        await _applyAvatar(fallback);
      }
    }
  }

  Future<void> _applyAvatar(
    AvatarData data, {
    DocumentSnapshot<Map<String, dynamic>>? snapshot,
  }) async {
    final previousGuideVideo = _avatarData?.setupMediaUrls[1];
    final sameAvatar =
        _avatarData?.id == data.id && _avatarData?.userId == data.userId;
    if (!sameAvatar) {
      _lastVideoWrite = null;
      _lastImageWrite = null;
      _selectedRemoteImages.clear();
      if (!_guided) {
        _watchDeletions(data);
        data = _deletions.onReturn(data);
        _lastVideoWrite = _deletions.confirmedVideoStamp;
      }
      _retainClips();
      _mediaOriginalNames.clear();
      _mediaThumbUrls.clear();
      _mediaOriginalNamesLoaded = false;
      _videoMetadataReady = false;
      _cloneNotice = null;
    }
    // A text/profile save can return after a media transaction. Its draft
    // must not put back the old media or change the current video star.
    if (sameAvatar && !_guided && snapshot == null) {
      final training = Map<String, dynamic>.of(data.training ?? {});
      final hero = _getHeroVideoUrl();
      if (hero == null) {
        training.remove('heroVideoUrl');
      } else {
        training['heroVideoUrl'] = hero;
      }
      data = data.copyWith(
        imageUrls: List.of(_imageUrls),
        videoUrls: List.of(_videoUrls),
        avatarImageUrl: _profileImageUrl,
        clearAvatarImageUrl: _profileImageUrl == null,
        training: training,
      );
    }
    setState(() {
      _avatarData = data;
      if (!_guided) {
        if (!sameAvatar) {
          final choice = _tabChosenWhileLoading;
          final session = AvatarSectionSession.lookup(data.id);
          _mediaTab = choice ?? session?.profileMediaTab ?? 'images';
          if (choice != null) {
            session?.profileMediaTab = choice;
            _tabChosenWhileLoading = null;
          }
        }
        final keepDraft =
            sameAvatar &&
            _greetingBaseline != null &&
            _greetingController.text.trim() != _greetingBaseline;
        final saved = data.greetingText?.trim() ?? '';
        final greeting = saved.isEmpty
            ? context.read<LocalizationService>().t(
                'avatars.details.defaultGreeting',
              )
            : saved;
        _greetingBaseline = greeting;
        if (!keepDraft && _greetingController.text != greeting) {
          _greetingController.text = greeting;
        }
      }
      _firstNameController.text = data.firstName;
      _nicknameController.text = data.nickname ?? '';
      _lastNameController.text = data.lastName ?? '';
      _cityController.text = data.city ?? '';
      _postalCodeController.text = data.postalCode ?? '';
      _countryController.text = data.country ?? '';
      // Nach dem Laden: Ländewert an Optionsliste angleichen (Name/Code → exakter Optionsname)
      // Country ggf. auf Optionsnamen normalisieren (Name/Code → Name)
      final rawCountry = _countryController.text.trim();
      if (rawCountry.isNotEmpty) {
        for (final entry in countries) {
          final name = (entry['name'] ?? '').toString().trim();
          final code = (entry['code'] ?? '').toString().trim();
          if (name.isEmpty) continue;
          if (rawCountry.toLowerCase() == name.toLowerCase() ||
              rawCountry.toLowerCase() == code.toLowerCase()) {
            _countryController.text = name;
            break;
          }
        }
      }
      _birthDate = data.birthDate;
      _deathDate = data.deathDate;
      _calculatedAge = data.calculatedAge;
      _role = data.role;

      _birthDateController.text = _birthDate != null
          ? _formatDate(_birthDate!)
          : '';
      _deathDateController.text = _deathDate != null
          ? _formatDate(_deathDate!)
          : '';

      final images = ProfileMedia.fromAvatar(data.toMap(), video: false);
      final videos = ProfileMedia.fromAvatar(data.toMap(), video: true);
      _retainClips(videos.urls);
      _imageUrls
        ..clear()
        ..addAll(images.urls);
      _videoUrls
        ..clear()
        ..addAll(videos.urls);
      final visit = AvatarSectionSession.lookup(data.id);
      if (!_guided &&
          visit != null &&
          visit.hasLiveOwner &&
          data.userId == currentOwnerLogin()?.uid) {
        final known =
            _mediaSvc.loadedByType(visit, AvatarMediaType.video) ??
            visit.galleryCache.media(AvatarMediaType.video);
        final profileUrls = {
          for (final url in _videoUrls) ProfileMedia.galleryKey(url): url,
        };
        for (final video in known ?? const <AvatarMedia>[]) {
          final url = profileUrls[ProfileMedia.galleryKey(video.url)];
          if (url == null) continue;
          final key = ProfileMedia.key(url);
          if (video.thumbUrl?.isNotEmpty == true) {
            _mediaThumbUrls.putIfAbsent(key, () => video.thumbUrl!);
          }
          if (video.originalFileName?.isNotEmpty == true) {
            _mediaOriginalNames.putIfAbsent(key, () => video.originalFileName!);
          }
        }
      }
      _textFileUrls
        ..clear()
        ..addAll(data.textFileUrls);
      _profileImageUrl = images.hero;
      if (videos.hero != null) {
        _avatarData = data.copyWith(
          training: {...data.training ?? {}, 'heroVideoUrl': videos.hero},
        );
      }
      _profileLocalPath = null;
      // aktive Stimme aus training.voice.activeUrl lesen (falls vorhanden)
      final voice = (data.training != null) ? data.training!['voice'] : null;
      _activeAudioUrl =
          voice is Map && data.audioUrls.contains(voice['activeUrl'])
          ? voice['activeUrl'] as String
          : data.audioUrls.firstOrNull;
      if (voice is Map) {
        final st = voice['stability'];
        final si = voice['similarity'];
        final tp = voice['tempo'];
        final dl = voice['dialect'];
        // final vid = voice['elevenVoiceId']; // keine Vorauswahl setzen
        if (st is num) _voiceStability = st.toDouble();
        if (st is String) {
          final v = double.tryParse(st);
          if (v != null) _voiceStability = v;
        }
        if (si is num) _voiceSimilarity = si.toDouble();
        if (si is String) {
          final v = double.tryParse(si);
          if (v != null) _voiceSimilarity = v;
        }
        if (tp is num) _voiceTempo = tp.toDouble();
        if (tp is String) {
          final v = double.tryParse(tp);
          if (v != null) _voiceTempo = v;
        }
        _voiceTempo = _voiceTempo.clamp(0.7, 1.2);
        if (dl is String && dl.trim().isNotEmpty) {
          _voiceDialect = dl.trim();
        }
        // Slider-State + Dropdown-Auswahl initialisieren
        try {
          final cloneId = (voice['cloneVoiceId'] as String?)?.trim();
          final elevenId = (voice['elevenVoiceId'] as String?)?.trim();
          final useOwnVoiceFlag = (voice['useOwnVoice'] as bool?);

          // Harte Benutzerwahl hat Vorrang
          if (useOwnVoiceFlag != null) {
            _useOwnVoice = useOwnVoiceFlag;
            _selectedVoiceId = useOwnVoiceFlag || elevenId == cloneId
                ? null
                : elevenId;
          } else {
            // Prüfe: Ist elevenVoiceId == cloneVoiceId? → Eigene Stimme aktiv
            final computedOwn =
                (cloneId != null && cloneId.isNotEmpty && elevenId == cloneId);
            // Behalte Benutzerzustand, wenn keine externe Stimme gesetzt ist
            if (_useOwnVoice && (elevenId == null || elevenId.isEmpty)) {
              _useOwnVoice = true;
              _selectedVoiceId = null;
            } else {
              _useOwnVoice = computedOwn;
              _selectedVoiceId = computedOwn ? null : elevenId;
            }
          }
        } catch (_) {
          // Bei Parsing-Problemen Benutzerzustand nicht überschreiben
        }
      }
      _isDirty =
          !_guided && _greetingController.text.trim() != _greetingBaseline;
    });

    if (_guided) {
      final video = _avatarData!.setupMediaUrls[1];
      final key = video == null ? null : ProfileMedia.key(video);
      final draft = widget.guideDraft;
      if (draft != null && draft.video != key) draft.edit(null, key);
      if (video != null && previousGuideVideo != video) {
        unawaited(_watchVideoThumb(data.id, video));
      }
      return;
    }
    _registerDirtyListeners();
    if (_openVoiceOnLoad) {
      _openVoiceOnLoad = false;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _showVoiceSettings();
      });
    }

    final metadata = _loadMediaOriginalNames(
      data.id,
      visit: snapshot == null ? null : AvatarSectionSession.lookup(data.id),
    );
    // ElevenLabs Voices nur laden, wenn externe Stimme aktiv ist UND noch keine Voices im Cache sind.
    // Eigene Stimme (cloneVoice) → KEIN Backend-Call, damit der nervige Fehler verschwindet.
    if (!_useOwnVoice && _elevenVoices.isEmpty) {
      await _loadElevenVoices();
    }

    // OriginalFileNames aus Firestore laden - AWAIT!
    if (!mounted) return;
    await metadata;
    // Timeline-Daten laden
    if (!mounted) return;
    await _loadTimelineData(data.id, snapshot: snapshot);
    // 🎭 Dynamics-Daten laden ✨
    if (!mounted) return;
    await _loadDynamicsData(data.id, snapshot: snapshot);
    if (!mounted) return;
    // Starte Realtime-Listener für Dynamics-Status
    _startDynamicsListener(data.id);
    // 🚀 Live Avatar Agent ID laden
    await _loadLiveAvatarData(data.id, snapshot: snapshot);
    if (!mounted) return;
    // 🎬 Hero-Video Dauer prüfen (Max 10 Sek für Dynamics)
    await _checkHeroVideoDuration();
    if (!mounted) return;
    // Hero-Video in Großansicht initialisieren
    if (!sameAvatar &&
        _deletions.pendingTrimPoster != null &&
        _mediaTab == 'videos') {
      _resumeTrimPoster();
    } else {
      _initInlineFromHero();
    }
    // Kein Autogenerieren mehr – Generierung erfolgt nur auf Nutzeraktion
  }

  /// Registriert Dirty-Listener für Controller (nur einmal)
  bool _listenersRegistered = false;
  void _registerDirtyListeners() {
    if (_listenersRegistered) return;
    _listenersRegistered = true;
    _firstNameController.addListener(_updateDirty);
    _nicknameController.addListener(_updateDirty);
    _lastNameController.addListener(_updateDirty);
    _cityController.addListener(_updateDirty);
    _postalCodeController.addListener(_updateDirty);
    _countryController.addListener(_updateDirty);
    _textAreaController.addListener(_updateDirty);
    _greetingController.addListener(_updateDirty);
  }

  // Obsolet: Rundes Avatarbild oben wurde entfernt (Hintergrundbild reicht aus)

  // Hero-Media Navigation (außerhalb ScrollView, direkt unter AppBar)
  void _switchProfileTab(String tab) => setState(() {
    if (_avatarData == null) _tabChosenWhileLoading = tab;
    if (_mediaTab != tab) {
      _lastProfileAction = null;
      AvatarSectionSession.lookup(_avatarData?.id ?? '')?.profileMediaTab = tab;
      if (tab == 'images') unawaited(_inlineVideoController?.pause());
      _selectedRemoteImages.clear();
      _selectedRemoteVideos.clear();
      _selectedLocalImages.clear();
      _selectedLocalVideos.clear();
    }
    _mediaTab = tab;
    if (tab == 'videos' && _deletions.pendingTrimPoster != null) {
      _resumeTrimPoster();
    }
  });

  Widget _buildHeroMediaNav() {
    return MediaNavigationBar(
      currentTab: _mediaTab,
      currentViewMode: _heroViewMode,
      imageCount: _visibleImages.length,
      slug: _avatarSlug,
      onCreateSlug: _avatarData == null ? null : _createSlugFlow,
      onShowSlug: _showSlugInfo,
      onCopySlug: () async {
        final s = _avatarSlug;
        if (s == null || s.isEmpty) return;
        final url = 'https://www.hauau.de/#/avatar/$s';
        await Clipboard.setData(ClipboardData(text: url));
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(
                context.read<LocalizationService>().t(
                  'campaignShop.linkCopied',
                ),
              ),
            ),
          );
        }
      },
      onTabChanged: _switchProfileTab,
      onUpload: _profileMediaBusy || _avatarData == null
          ? null
          : () => _runProfileAction(
              _mediaTab == 'images' ? _onAddImages : _onAddVideos,
              guideMedia: _mediaTab == 'images'
                  ? AvatarMediaType.image
                  : AvatarMediaType.video,
            ),
      onInfoPressed: () async {
        await _showExplorerInfoDialog(forceShow: true);
      },
      onViewModeToggle: _mediaTab != 'images'
          ? null
          : () {
              setState(() {
                _heroViewMode = _heroViewMode == 'grid' ? 'list' : 'grid';
              });
            },
    );
  }

  // Hero-Media Content (innerhalb ScrollView)
  Widget _buildMediaContent() {
    final images = _visibleImages;
    final videos = _visibleVideos;
    final loadingProfile = _openingProfile && _avatarData == null;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        // Info-Text (2px kleiner)
        Text(
          context.read<LocalizationService>().t('avatars.details.mediaHint'),
          style: TextStyle(
            color: Colors.white.withValues(alpha: 0.85),
            fontSize: 12, // 2px kleiner (Standard ist ~14px)
          ),
        ),

        SizedBox(
          height: 12,
          child: _deletions.saving || loadingProfile
              ? const Center(child: LinearProgressIndicator(minHeight: 2))
              : null,
        ),

        AbsorbPointer(
          absorbing: _profileMediaBusy,
          child: loadingProfile
              ? const SizedBox(height: DetailsVideoMediaSection.previewHeight)
              : _mediaTab == 'images'
              ? DetailsImageMediaSection(
                  // View Mode
                  heroViewMode: _heroViewMode,
                  isListViewExpanded: _isListViewExpanded,
                  // Images
                  imageUrls: images,
                  profileImageUrl: images.firstOrNull,
                  profileLocalPath: _profileLocalPath,
                  // Timeline State
                  imageActive: _imageActive,
                  imageDurations: _imageDurations,
                  imageExplorerVisible: _imageExplorerVisible,
                  isImageLoopMode: _isImageLoopMode,
                  isTimelineEnabled: _isTimelineEnabled,
                  // Delete Mode
                  isDeleteMode: _isDeleteMode,
                  selectedRemoteImages: _selectedRemoteImages,
                  selectedLocalImages: _selectedLocalImages,
                  isGeneratingAvatar: _isGeneratingAvatar,
                  avatarData: _avatarData,
                  isRecropping: _isRecropping,
                  // Callbacks
                  onExpansionChanged: (expanded) {
                    setState(() {
                      _isListViewExpanded = expanded;
                    });
                  },
                  onLoopModeToggle: () => _changeImageSettings(
                    (media) => media.timeline['loopMode'] =
                        !(media.timeline['loopMode'] as bool? ?? true),
                  ),
                  onTimelineEnabledToggle: () => _changeImageSettings(
                    (media) => media.timeline['enabled'] =
                        !(media.timeline['enabled'] as bool? ?? true),
                  ),
                  onReorder: (oldIndex, newIndex) =>
                      _runProfileAction(() async {
                        final order = List.of(images);
                        final item = order.removeAt(oldIndex);
                        final target = newIndex > oldIndex
                            ? newIndex - 1
                            : newIndex;
                        final before = target == order.length
                            ? null
                            : order[target];
                        await _writeProfileMedia(
                          avatarId: _avatarData!.id,
                          video: false,
                          change: (media) => media.reorder(item, before),
                        );
                      }),
                  onImageActiveTap: (url) => _changeImageSettings((media) {
                    if (media.indexOf(url) >= 0 && !media.isHero(url)) {
                      media.active[url] = !(media.active[url] as bool? ?? true);
                    }
                  }),
                  onExplorerVisibleTap: (url) => _runProfileAction(() async {
                    await _showExplorerInfoDialog();
                    if (!mounted) return;
                    await _writeProfileMedia(
                      avatarId: _avatarData!.id,
                      video: false,
                      change: (media) {
                        if (media.indexOf(url) >= 0 && !media.isHero(url)) {
                          media.visible[url] =
                              !(media.visible[url] as bool? ?? false);
                        }
                      },
                    );
                  }),
                  onDurationChanged: (url, seconds) =>
                      _changeImageSettings((media) {
                        final index = media.indexOf(url);
                        if (index >= 0) {
                          media.durations[media.urls[index]] = seconds;
                        }
                      }),
                  onDeleteModeCancel: () {
                    setState(() {
                      _selectedRemoteImages.clear();
                      _selectedLocalImages.clear();
                    });
                  },
                  onDeleteConfirm: () =>
                      _runProfileAction(_confirmDeleteSelectedImages),
                  onGenerateAvatar: _handleGenerateAvatar,
                  onSetHeroImage: _selectProfileImage,
                  onCropImage: _onImageRecrop,
                  // Helper functions
                  fileNameFromUrl: _fileNameFromUrl,
                  getTotalEndTime: _getTotalEndTime,
                  getImageStartTime: _getImageStartTime,
                  handleImageError: _handleImageError,
                  buildHeroImageThumbNetwork: _buildHeroImageThumbNetwork,
                )
              : DetailsVideoMediaSection(
                  avatarId: _avatarData?.id ?? '',
                  videoScroll: _videoScroll,
                  uploadedTileKeys: _uploadedTileKeys,
                  localFrames: _localFrames,
                  uploads: {
                    for (final entry in _uploads.entries)
                      if (_ownsUpload(entry.value))
                        entry.key: (
                          name: entry.value.name,
                          frame: entry.value.frame,
                          progress: entry.value.progress,
                        ),
                  },
                  // Videos
                  // A server snapshot can arrive before publish() returns.
                  // Keep the **same** local tile and cut action until then.
                  videoUrls: _uploads.isEmpty
                      ? videos
                      : videos
                            .where(
                              (url) => !_uploads.values.any(
                                (job) =>
                                    job.publishingUrl == url &&
                                    _ownsUpload(job),
                              ),
                            )
                            .toList(),
                  inlineVideoController: _inlineHero == _visibleHeroVideo()
                      ? _inlineVideoController
                      : null,
                  // Audio State
                  videoAudioEnabled: _videoAudioEnabled,
                  // Delete Mode
                  isDeleteMode: _deletingVideos,
                  selectedRemoteVideos: _selectedRemoteVideos,
                  selectedLocalVideos: _selectedLocalVideos,
                  recentlyTrimmedVideoUrls: _recentlyTrimmedVideoUrls,
                  pendingPosters: _pendingVideoPosters,
                  savingVideos: _videoSaves.keys.toSet(),
                  // Callbacks
                  getHeroVideoUrl: _visibleHeroVideo,
                  playNetworkInline: _playNetworkInline,
                  thumbnailForRemote: _thumbnailForRemote,
                  thumbUrlForMedia: _thumbUrlForMedia,
                  posterMetadataReady: _videoMetadataReady || _guided,
                  showPosterUntilPlay: _showPosterUntilPlay,
                  toggleVideoAudio: (url) => _runProfileAction(
                    () => _writeProfileMedia(
                      avatarId: _avatarData!.id,
                      video: true,
                      change: (media) {
                        if (media.indexOf(url) >= 0 && !media.isHero(url)) {
                          media.audio[url] =
                              !(media.audio[url] as bool? ?? false);
                        }
                      },
                    ),
                  ),
                  setHeroVideo: (url) =>
                      _runProfileAction(() => _setHeroVideo(url)),
                  onDeleteModeCancel: () {
                    setState(() {
                      _selectedRemoteVideos.clear();
                      _selectedLocalVideos.clear();
                    });
                  },
                  onDeleteConfirm: () =>
                      _runProfileAction(_confirmDeleteSelectedImages),
                  onTrashIconTap: (url) {
                    if (videos.length == 1 &&
                        videos.single == url &&
                        _uploads.isEmpty &&
                        !_deletingVideos) {
                      unawaited(
                        _runProfileAction(
                          () => _confirmDeleteSelectedImages(singleVideo: url),
                        ),
                      );
                      return;
                    }
                    setState(() {
                      if (_selectedRemoteVideos.contains(url)) {
                        _selectedRemoteVideos.remove(url);
                      } else {
                        _selectedRemoteVideos.add(url);
                      }
                    });
                  },
                  // Video Controller Helper
                  videoControllerForThumb: _videoControllerForThumb,
                  // Original-Dateiname Resolver
                  fileNameFromUrl: _fileNameFromUrl,
                  posterLabel: context.read<LocalizationService>().t(
                    'avatars.setup.videoPoster',
                  ),
                  onChoosePoster: (url) => _runProfileAction(() {
                    unawaited(_inlineVideoController?.pause());
                    return _chooseGuideVideoPoster(url);
                  }),
                  onTrimVideo: (url) => _runProfileAction(() {
                    final upload = _uploads[url];
                    return upload == null
                        ? _editHeroVideo(url)
                        : _editUploadingVideo(upload);
                  }),
                ),
        ),
        const SizedBox.shrink(),

        const SizedBox(height: 12),

        // Aufklappbare Sektionen (Texte, Audio, Stimmeinstellungen)
        Theme(
          data: Theme.of(context).copyWith(
            dividerColor: Colors.white24,
            listTileTheme: const ListTileThemeData(
              iconColor: AppColors.magenta, // GMBC
            ),
          ),
          child: Column(
            children: [
              // Reserve the collapsed Avatar Info row and its spacing.
              if (loadingProfile) const SizedBox(height: 50 + 12),
              if (_avatarData case final avatar?) ...[
                AvatarProfileFields(
                  key: ValueKey((avatar.userId, avatar.id)),
                  avatarId: avatar.id,
                ),
                const SizedBox(height: 12),
              ],
              // Begrüßungstext
              Builder(
                builder: (context) {
                  final baselineGreeting =
                      _greetingBaseline ?? _avatarData?.greetingText ?? '';
                  final showSave =
                      _avatarData != null &&
                      _greetingBaseline != null &&
                      _greetingController.text.trim() != baselineGreeting;
                  return GreetingTextExpansionTile(
                    greetingController: _greetingController,
                    audioControl: showSave ? null : _greetingAudio(),
                    voiceOffer: _avatarData != null && _cloneVoiceId == null
                        ? VoiceOfferButton(
                            avatarId: _avatarData!.id,
                            onOpenVoice: _showVoiceSettings,
                          )
                        : null,
                    onSaveGreeting: _saveGreetingOnly,
                    showSaveButton: showSave,
                    onChanged: _updateDirty,
                    roleDropdown: _buildRoleDropdown(),
                  );
                },
              ),
              const SizedBox(height: 12),

              // 🎭 DYNAMICS (Live Avatar Animation) ✨
              _buildDynamicsSection(),

              const SizedBox(height: 12),
              // Texte & Freitext
              Builder(
                builder: (context) {
                  final hasNewTextFiles = _newTextFiles.isNotEmpty;
                  final hasFreeText = _textAreaController.text
                      .trim()
                      .isNotEmpty;
                  final showSaveTexts = hasNewTextFiles || hasFreeText;
                  return TextsExpansionTile(
                    onAddTexts: _onAddTexts,
                    textAreaController: _textAreaController,
                    onChanged: _updateDirty,
                    chunkingParams: [
                      Align(
                        alignment: Alignment.centerLeft,
                        child: Text(
                          context.read<LocalizationService>().t(
                            'avatars.details.chunkingLabel',
                          ),
                          style: const TextStyle(color: Colors.white70),
                        ),
                      ),
                      const SizedBox(height: 8),
                      _buildChunkingControls(),
                      const SizedBox(height: 12),
                      if (_textFileUrls.isNotEmpty || _newTextFiles.isNotEmpty)
                        _buildTextFilesList(),
                    ],
                    onSaveTexts: _saveAvatarDetails,
                    showSaveButton: showSaveTexts,
                  );
                },
              ),
              const SizedBox(height: 12),
              // Audio (Stimmauswahl) inkl. Stimmeinstellungen
              _buildVoiceSection(),
              const SizedBox(height: 12),
            ],
          ),
        ),
      ],
    );
  }
  // Tab-Button für Hero-Navigation - ERSETZT durch MediaTabButton Widget
  /* AUSKOMMENTIERT - Widget wird nun verwendet
  */

  Widget _buildRoleDropdown() {
    final loc = context.watch<LocalizationService>();
    final items = <Map<String, String>>[
      {'key': 'explicit', 'label': loc.t('avatars.details.explicit')},
      {'key': 'live_coach', 'label': loc.t('avatars.details.liveCoach')},
      {'key': 'trauer', 'label': loc.t('avatars.details.grief')},
      {'key': 'love_coach', 'label': loc.t('avatars.details.loveCoach')},
      {'key': 'verkaeufer', 'label': loc.t('avatars.details.sales')},
      {'key': 'berater', 'label': loc.t('avatars.details.advisor')},
      {'key': 'freund', 'label': loc.t('avatars.details.friend')},
      {'key': 'lehrer_coach', 'label': loc.t('avatars.details.teacher')},
      {'key': 'pfarrer', 'label': loc.t('avatars.details.priest')},
      {'key': 'psychiater', 'label': loc.t('avatars.details.psychiatrist')},
      {'key': 'seelsorger', 'label': loc.t('avatars.details.spiritual')},
      {'key': 'medizinisch', 'label': loc.t('avatars.details.medical')},
    ];
    return CustomDropdown<String>(
      label: loc.t('avatars.details.role'),
      value: _role,
      items: items
          .map(
            (e) => DropdownMenuItem(
              value: e['key'],
              child: Text(
                e['label']!,
                style: const TextStyle(color: Colors.white),
              ),
            ),
          )
          .toList(),
      onChanged: (v) async {
        setState(() => _role = v);
        await _saveRoleImmediately(v);
      },
    );
  }

  // 🎭 Dynamics Section (Live Avatar Animation) ✨
  Widget _buildDynamicsSection() {
    return DynamicsExpansionTile(
      liveAvatarCredits: _creditsPerLiveAvatarGeneration,
      heroVideoUrl: _getHeroVideoUrl(),
      heroVideoTooLong: _heroVideoTooLong,
      heroVideoDuration: _heroVideoDuration,
      heroImageUrl: _getHeroImageUrl(),
      heroAudioUrl: _getHeroAudioUrl(),
      onGenerateLiveAvatar: _generateLiveAvatar,
      isGeneratingLiveAvatar: _isGeneratingLiveAvatar,
      liveAvatarAgentId: _liveAvatarAgentId,
      dynamicsData: _dynamicsData,
      drivingMultipliers: _drivingMultipliers,
      animationScales: _animationScales,
      sourceMaxDims: _sourceMaxDims,
      flagsNormalizeLip: _flagsNormalizeLip,
      flagsPasteback: _flagsPasteback,
      generatingDynamics: _generatingDynamics,
      dynamicsTimeRemaining: {
        ..._dynamicsTimeRemaining,
        for (final id in _stoppingDynamics) id: -1,
      },
      onShowVideoTrimDialog: () => _runProfileAction(_showVideoTrimDialog),
      onSwitchToVideos: () {
        AvatarSectionSession.lookup(_avatarData?.id ?? '')?.profileMediaTab =
            'videos';
        setState(() => _mediaTab = 'videos');
      },
      onResetDefaults: (id) => _resetToDefaults(id),
      onDrivingMultiplierChanged: (id, v) =>
          setState(() => _drivingMultipliers[id] = v),
      onAnimationScaleChanged: (id, v) =>
          setState(() => _animationScales[id] = v),
      // onSourceMaxDimChanged entfernt - Wert wird automatisch berechnet
      onFlagNormalizeLipChanged: (id, v) =>
          setState(() => _flagsNormalizeLip[id] = v),
      onFlagPastebackChanged: (id, v) =>
          setState(() => _flagsPasteback[id] = v),
      onGenerate: (id) => _generateDynamics(id),
      onCancelGeneration: (id) => _cancelDynamicsGeneration(id),
      onDeleteDynamics: (id) => _deleteDynamicsVideo(id),
      onShowCreateDynamicsDialog: _showCreateDynamicsDialog,
      buildSlider: _buildSlider,
      dynamicsEnabled:
          (_avatarData?.training?['dynamicsEnabled'] as bool?) ?? true,
      lipsyncEnabled:
          (_avatarData?.training?['lipsyncEnabled'] as bool?) ?? true,
      onToggleDynamics: (v) async {
        if (_avatarData == null) return;
        final training = Map<String, dynamic>.from(_avatarData!.training ?? {});
        training['dynamicsEnabled'] = v;
        final updated = _avatarData!.copyWith(
          training: training,
          updatedAt: DateTime.now(),
        );
        final ok = await _avatarService.updateAvatar(
          updated,
          fields: const {'training.dynamicsEnabled'},
        );
        if (ok &&
            mounted &&
            _avatarData?.id == updated.id &&
            _avatarData?.userId == updated.userId) {
          setState(
            () => _avatarData = _avatarData!.copyWith(
              training: {...?_avatarData!.training, 'dynamicsEnabled': v},
            ),
          );
        }
      },
      onToggleLipsync: (v) async {
        if (_avatarData == null) return;
        final training = Map<String, dynamic>.from(_avatarData!.training ?? {});
        training['lipsyncEnabled'] = v;
        final updated = _avatarData!.copyWith(
          training: training,
          updatedAt: DateTime.now(),
        );
        final ok = await _avatarService.updateAvatar(
          updated,
          fields: const {'training.lipsyncEnabled'},
        );
        if (ok &&
            mounted &&
            _avatarData?.id == updated.id &&
            _avatarData?.userId == updated.userId) {
          setState(
            () => _avatarData = _avatarData!.copyWith(
              training: {...?_avatarData!.training, 'lipsyncEnabled': v},
            ),
          );
        }
      },
    );
  }

  Widget _buildSlider({
    required String label,
    required double value,
    required double min,
    required double max,
    required int divisions,
    required ValueChanged<double> onChanged,
    required String valueLabel,
    String? recommendation,
  }) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Expanded(
              child: Text(
                label,
                style: TextStyle(
                  color: Colors.white.withValues(alpha: 0.7),
                  fontSize: 13,
                ),
              ),
            ),
            Text(
              valueLabel,
              style: const TextStyle(
                color: AppColors.lightBlue,
                fontSize: 13,
                fontWeight: FontWeight.w600,
              ),
            ),
          ],
        ),
        SliderTheme(
          data: SliderTheme.of(context).copyWith(
            thumbShape: const GradientSliderThumbShape(thumbRadius: 8),
            overlayShape: const RoundSliderOverlayShape(overlayRadius: 16),
          ),
          child: MouseRegion(
            cursor: SystemMouseCursors.click,
            child: Slider(
              value: value,
              min: min,
              max: max,
              divisions: divisions,
              activeColor: AppColors.lightBlue,
              inactiveColor: Colors.white.withValues(alpha: 0.2),
              onChanged: onChanged,
            ),
          ),
        ),
        if (recommendation != null)
          Padding(
            padding: const EdgeInsets.only(top: 2),
            child: Text(
              recommendation,
              style: TextStyle(
                color: Colors.white.withValues(alpha: 0.5),
                fontSize: 11,
                fontStyle: FontStyle.italic,
              ),
            ),
          ),
      ],
    );
  }

  // ignore: unused_element
  Widget _buildMediaNavRow() {
    final id = _avatarData?.id;
    if (id == null || id.isEmpty) return const SizedBox.shrink();

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 8),
      decoration: BoxDecoration(
        color: Colors.black.withValues(alpha: 0.6),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: Colors.white.withValues(alpha: 0.1)),
      ),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceEvenly,
        children: [
          _buildNavIconButton(
            icon: Icons.photo_library,
            label: context.read<LocalizationService>().t('gallery.title'),
            onTap: () {
              // Web: avatarId zusätzlich in sessionStorage ablegen, damit Refresh funktioniert
              try {
                if (kIsWeb) {
                  // Einfach nur die avatarId als plain String speichern
                  web.setSessionStorage('last_media_gallery_avatar', id);
                }
              } catch (_) {}
              Navigator.pushNamed(
                context,
                '/media-gallery',
                arguments: {'avatarId': id},
              );
            },
          ),
          Container(
            width: 1,
            height: 48,
            color: Colors.white.withValues(alpha: 0.1),
          ),
          _buildNavIconButton(
            icon: Icons.queue_music,
            label: context.read<LocalizationService>().t('playlists.title'),
            onTap: () {
              Navigator.pushNamed(
                context,
                '/playlist-list',
                arguments: {'avatarId': id},
              );
            },
          ),
          Container(
            width: 1,
            height: 48,
            color: Colors.white.withValues(alpha: 0.1),
          ),
          _buildNavIconButton(
            icon: Icons.collections,
            label: context.read<LocalizationService>().t('sharedMoments.title'),
            onTap: () {
              Navigator.pushNamed(
                context,
                '/moments',
                arguments: {'avatarId': id},
              );
            },
          ),
        ],
      ),
    );
  }

  Widget _buildNavIconButton({
    required IconData icon,
    required String label,
    required VoidCallback onTap,
  }) {
    return Expanded(
      child: MouseRegion(
        cursor: SystemMouseCursors.click,
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(8),
          hoverColor: Colors.white.withValues(alpha: 0.15),
          splashColor: Colors.white.withValues(alpha: 0.25),
          highlightColor: Colors.white.withValues(alpha: 0.1),
          child: Container(
            padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 4),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(
                  icon,
                  color: Colors.white.withValues(alpha: 0.9),
                  size: 24,
                ),
                const SizedBox(height: 4),
                Text(
                  label,
                  style: TextStyle(
                    color: Colors.white.withValues(alpha: 0.7),
                    fontSize: 10,
                    fontWeight: FontWeight.w500,
                  ),
                  textAlign: TextAlign.center,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  // Autogenerieren entfernt – Nutzer klickt bewusst „Avatar generieren" nach Hero-Image‑Wechsel

  void _showVoiceSettings() {
    final target = _voiceSectionKey.currentContext;
    if (target == null) return;
    if (_cloneVoiceId == null && _selectedVoiceId == null && !_useOwnVoice) {
      setState(() => _useOwnVoice = true);
    }
    _voiceController.expand();
    Scrollable.ensureVisible(
      target,
      duration: const Duration(milliseconds: 250),
      alignment: 0.1,
    );
  }

  Widget _buildVoiceSection() => VoiceSelectionExpansionTile(
    key: _voiceSectionKey,
    controller: _voiceController,
    cloneVoiceId: _useOwnVoice ? _cloneVoiceId : null,
    voiceSelectWidget: _buildVoiceSelect(),
    onAddAudio: _useOwnVoice
        ? () =>
              _runProfileAction(_onAddAudio, guideMedia: AvatarMediaType.audio)
        : null,
    busy:
        _profileMediaBusy ||
        _isSaving ||
        _voiceSelectionSaving ||
        _guideAudioUpload != null,
    uploadStatus: _guideAudioUpload == null
        ? null
        : Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                context.read<LocalizationService>().t(
                  'avatars.details.fileSavingMessage',
                  params: {'name': _guideAudioUpload!.name},
                ),
              ),
              ValueListenableBuilder<double>(
                valueListenable: _guideAudioUpload!.progress,
                builder: (_, fraction, _) =>
                    LinearProgressIndicator(value: fraction),
              ),
            ],
          ),
    audioFilesList: _useOwnVoice && _avatarData?.audioUrls.isNotEmpty == true
        ? _buildAudioFilesList()
        : null,
    voiceParamsWidget: _buildVoiceParams(),
    hasVoiceId:
        (_avatarData?.training?['voice']?['elevenVoiceId'] as String?)
            ?.trim()
            .isNotEmpty ==
        true,
  );

  Widget _buildVoiceSelect() {
    if (_voicesLoading) {
      return const LinearProgressIndicator(minHeight: 3);
    }
    final loc = context.watch<LocalizationService>();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        // Text(
        //   context.read<LocalizationService>().t(
        //     'avatars.details.elevenVoiceSelectTitle',
        //   ),
        //   style: TextStyle(color: Colors.white70, fontWeight: FontWeight.w600),
        // ),
        const SizedBox(height: 8),
        // Slider: Stimme klonen vs. Externe Stimmen (GMBC Style)
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Expanded(
              child: Text(
                loc.t('voiceSelection'),
                style: const TextStyle(color: Colors.white70, fontSize: 14),
              ),
            ),
            Flexible(
              child: MouseRegion(
                cursor: SystemMouseCursors.click,
                child: GestureDetector(
                  onTap: _voiceSelectionSaving
                      ? null
                      : () => _saveVoiceSelection(useOwnVoice: !_useOwnVoice),
                  child: Container(
                    decoration: BoxDecoration(
                      color: Colors.white.withValues(alpha: 0.08),
                      borderRadius: BorderRadius.circular(14),
                    ),
                    padding: const EdgeInsets.symmetric(
                      horizontal: 8,
                      vertical: 4,
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Flexible(
                          child: Text(
                            _useOwnVoice
                                ? loc.t('avatars.details.ownVoice')
                                : loc.t('avatars.details.externalVoice'),
                            style: const TextStyle(
                              color: Colors.white,
                              fontSize: 12,
                            ),
                          ),
                        ),
                        const SizedBox(width: 6),
                        ShaderMask(
                          shaderCallback: (bounds) => const LinearGradient(
                            colors: [AppColors.magenta, AppColors.lightBlue],
                          ).createShader(bounds),
                          child: Icon(
                            _useOwnVoice
                                ? Icons.check_circle
                                : Icons.circle_outlined,
                            color: Colors.white,
                            size: 18,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ],
        ),
        const SizedBox(height: 12),
        // Dropdown nur wenn "Externe Stimme" aktiv
        if (!_useOwnVoice)
          CustomDropdown<String>(
            label: loc.t('avatars.details.elevenVoiceSelectTitle'),
            enabled: !_voiceSelectionSaving,
            value:
                _elevenVoices.any(
                  (v) => (v['voice_id'] ?? v['voiceId']) == _selectedVoiceId,
                )
                ? _selectedVoiceId
                : null,
            hint: loc.t('avatars.details.voiceSelectLabel'),
            items: _elevenVoices.map((v) {
              final id = (v['voice_id'] ?? v['voiceId'] ?? '') as String;
              final name =
                  (v['name'] ?? loc.t('avatars.details.voiceFallbackName'))
                      as String;
              return DropdownMenuItem<String>(
                value: id,
                child: Text(name, style: const TextStyle(color: Colors.white)),
              );
            }).toList(),
            onChanged: (val) {
              if (val != null) _saveVoiceSelection(voiceId: val);
            },
          ),
        if (_avatarData != null && _greetingBaseline != null)
          _preparedVoiceControl(
            _avatarData!,
            _greetingBaseline!,
            greetingSettings: true,
          ),
      ],
    );
  }

  Future<void> _saveVoiceSelection({
    bool? useOwnVoice,
    String? voiceId,
    String? sampleUrl,
  }) async {
    final avatar = _avatarData;
    if (_voiceSelectionSaving ||
        _isSaving ||
        _profileMediaBusy ||
        _guideAudioUpload != null ||
        avatar == null) {
      return;
    }
    final loc = context.read<LocalizationService>();
    bool current() =>
        mounted &&
        _avatarData?.id == avatar.id &&
        FirebaseAuth.instance.currentUser?.uid == avatar.userId;
    setState(() => _voiceSelectionSaving = true);
    try {
      if (useOwnVoice == false && voiceId == null) {
        final first = _elevenVoices.firstOrNull;
        voiceId =
            _selectedVoiceId ??
            (first?['voice_id'] ?? first?['voiceId']) as String?;
      }
      final voice = await _avatarService.updateVoiceSelection(
        avatar.id,
        avatar.userId,
        useOwnVoice: useOwnVoice,
        voiceId: voiceId,
        sampleUrl: sampleUrl,
      );
      if (!current()) return;
      setState(() {
        // Merge the confirmed fields into the current view, keeping edits made while saving.
        final latest = _avatarData!;
        final training = {...?latest.training};
        training['voice'] = {
          ...?training['voice'] as Map<String, dynamic>?,
          ...voice,
        };
        _avatarData = latest.copyWith(training: training);
        if (useOwnVoice != null) _useOwnVoice = useOwnVoice;
        if (voiceId != null) _selectedVoiceId = voiceId;
        if (sampleUrl != null) _activeAudioUrl = sampleUrl;
      });
      if (useOwnVoice == false && _elevenVoices.isEmpty) {
        unawaited(_loadElevenVoices());
      }
      if (sampleUrl != null) {
        _showSystemSnack(loc.t('avatars.details.voiceSampleSaved'));
      } else if (useOwnVoice == null) {
        _showSystemSnack(loc.t('avatars.details.voiceSelectionSaved'));
      }
    } catch (error) {
      if (current()) {
        _showSystemSnack(
          loc.t('avatars.details.saveError', params: {'msg': '$error'}),
        );
      }
    } finally {
      if (mounted) setState(() => _voiceSelectionSaving = false);
    }
  }

  Future<T?> _showBlockingProgress<T>({
    required String title,
    required String message,
    Future<T> Function()? task,
    ValueListenable<double>? progress,
    bool showInGuide = false,
  }) async {
    if (!mounted) return null;
    if (_guided && !showInGuide) return await task?.call();
    return withMediaDialog<T?>(
      context,
      (ctx) => AlertDialog(
        title: Text(title),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                const SizedBox(
                  width: 24,
                  height: 24,
                  child: CircularProgressIndicator(
                    strokeWidth: 2,
                    color: AppColors.lightBlue,
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(child: Text(message)),
              ],
            ),
            if (progress != null) ...[
              const SizedBox(height: 12),
              ValueListenableBuilder<double>(
                valueListenable: progress,
                builder: (context, value, _) {
                  final clamped = value.clamp(0.0, 1.0);
                  final percent = (clamped * 100).toStringAsFixed(0);
                  return Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      LinearProgressIndicator(
                        value: clamped,
                        color: AppColors.lightBlue,
                      ),
                      const SizedBox(height: 6),
                      Text('$percent%'),
                    ],
                  );
                },
              ),
            ],
          ],
        ),
      ),
      () async => await task?.call(),
    );
  }

  Future<void> _loadElevenVoices() async {
    if (_voicesLoading) return;
    try {
      setState(() => _voicesLoading = true);
      Future<List<Map<String, dynamic>>?> fetch() async {
        return ElevenLabsService.getVoices();
      }

      final visit = AvatarSectionSession.lookup(_avatarData?.id ?? '');
      final voices = await (visit?.value('voices', fetch) ?? fetch());
      if (voices != null && mounted) {
        setState(() => _elevenVoices = voices);
      }
    } catch (_) {
    } finally {
      if (mounted) setState(() => _voicesLoading = false);
    }
  }

  // ignore: unused_element
  String? _voicePreviewUrlFor(String id) {
    try {
      final v = _elevenVoices.firstWhere(
        (e) => (e['voice_id'] ?? e['voiceId'] ?? '') == id,
        orElse: () => {},
      );
      final url = v['preview_url'] as String?;
      return (url != null && url.isNotEmpty) ? url : null;
    } catch (_) {
      return null;
    }
  }

  // ============================================================================
  // ============================================================================

  Widget _buildTextFilesList() {
    // Kombiniere Remote- und lokale Textdateien
    final List<_NamedItem> items = [];

    // Remote URLs aus Firestore
    for (final url in _textFileUrls) {
      final name = _fileNameFromUrl(url);
      items.add(
        _NamedItem(
          name: name,
          widget: ListTile(
            dense: true,
            contentPadding: EdgeInsets.zero,
            leading: const Icon(Icons.description, color: Colors.white70),
            title: Text(
              name,
              style: const TextStyle(color: Colors.white),
              overflow: TextOverflow.ellipsis,
            ),
            trailing: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                IconButton(
                  tooltip: context.read<LocalizationService>().t(
                    'avatars.details.openTooltip',
                  ),
                  icon: const Icon(Icons.open_in_new, color: Colors.white70),
                  onPressed: () => _openUrl(url),
                ),
                IconButton(
                  tooltip: context.read<LocalizationService>().t(
                    'avatars.details.deleteTooltip',
                  ),
                  icon: const Icon(
                    Icons.delete_outline,
                    color: Colors.redAccent,
                  ),
                  onPressed: () => _confirmDeleteRemoteText(url),
                ),
              ],
            ),
          ),
        ),
      );
    }

    // Lokale (neu hinzugefügte) Textdateien – noch nicht hochgeladen
    for (final f in _newTextFiles) {
      final name = f.name;
      items.add(
        _NamedItem(
          name: name,
          widget: ListTile(
            dense: true,
            contentPadding: EdgeInsets.zero,
            leading: const Icon(
              Icons.description_outlined,
              color: Colors.white54,
            ),
            title: Text(
              name,
              style: const TextStyle(color: Colors.white70),
              overflow: TextOverflow.ellipsis,
            ),
            trailing: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                IconButton(
                  tooltip: context.read<LocalizationService>().t(
                    'avatars.details.showTooltip',
                  ),
                  icon: const Icon(
                    Icons.visibility_outlined,
                    color: Colors.white70,
                  ),
                  onPressed: () => _openLocalFile(f),
                ),
                IconButton(
                  tooltip: context.read<LocalizationService>().t(
                    'avatars.details.removeTooltip',
                  ),
                  icon: const Icon(Icons.close, color: Colors.white54),
                  onPressed: () => _confirmDeleteLocalText(f),
                ),
              ],
            ),
          ),
        ),
      );
    }
    // Filter anwenden (case-insensitiv, einfache contains auf Dateiname)
    final String q = _textFilter.toLowerCase();
    final List<_NamedItem> filtered = q.isEmpty
        ? items
        : items.where((e) => e.name.toLowerCase().contains(q)).toList();

    // Paging anwenden
    final int total = filtered.length;
    final int pages = (total / _textFilesPageSize).ceil().clamp(1, 1000000);
    if (_textFilesPage >= pages) _textFilesPage = pages - 1;
    final int start = _textFilesPage * _textFilesPageSize;
    final int end = (start + _textFilesPageSize).clamp(0, total);
    final List<Widget> pageTiles = (total > 0)
        ? filtered.sublist(start, end).map((e) => e.widget).toList()
        : const <Widget>[];

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Text(
              context.read<LocalizationService>().t(
                'avatars.details.textFilesTitle',
              ),
              style: const TextStyle(
                color: Colors.white70,
                fontWeight: FontWeight.w600,
              ),
            ),
            Row(
              children: [
                if (total > _textFilesPageSize)
                  IconButton(
                    tooltip: context.read<LocalizationService>().t(
                      'avatars.details.prevPageTooltip',
                    ),
                    icon: const Icon(Icons.chevron_left, color: Colors.white70),
                    onPressed: (_textFilesPage > 0)
                        ? () => setState(() => _textFilesPage--)
                        : null,
                  ),
                if (total > _textFilesPageSize)
                  Text(
                    total == 0 ? '0/0' : '${_textFilesPage + 1}/$pages',
                    style: const TextStyle(color: Colors.white54),
                  ),
                if (total > _textFilesPageSize)
                  IconButton(
                    tooltip: context.read<LocalizationService>().t(
                      'avatars.details.nextPageTooltip',
                    ),
                    icon: const Icon(
                      Icons.chevron_right,
                      color: Colors.white70,
                    ),
                    onPressed: (_textFilesPage < pages - 1)
                        ? () => setState(() => _textFilesPage++)
                        : null,
                  ),
                IconButton(
                  tooltip: _textFilesExpanded
                      ? context.read<LocalizationService>().t(
                          'avatars.details.collapseList',
                        )
                      : context.read<LocalizationService>().t(
                          'avatars.details.expandList',
                        ),
                  icon: Icon(
                    _textFilesExpanded ? Icons.expand_less : Icons.expand_more,
                    color: Colors.white70,
                  ),
                  onPressed: () => setState(() {
                    _textFilesExpanded = !_textFilesExpanded;
                  }),
                ),
              ],
            ),
          ],
        ),
        const SizedBox(height: 8),
        CustomTextField(
          label: context.read<LocalizationService>().t(
            'avatars.details.textFileFilterLabel',
          ),
          controller: _textFilterController,
          hintText: context.read<LocalizationService>().t(
            'avatars.details.textFileFilterHint',
          ),
          suffixIcon: (_textFilter.isNotEmpty)
              ? IconButton(
                  icon: const Icon(Icons.clear, color: Colors.white54),
                  onPressed: () {
                    _textFilterController.clear();
                    FocusScope.of(context).unfocus();
                  },
                )
              : null,
        ),
        const SizedBox(height: 6),
        if (_textFilesExpanded) ...pageTiles,
        if (_textFilesExpanded && total > _textFilesPageSize)
          Padding(
            padding: const EdgeInsets.only(top: 6),
            child: Align(
              alignment: Alignment.centerRight,
              child: Text(
                context.read<LocalizationService>().t(
                  'avatars.details.rangeOfTotal',
                  params: {
                    'start': '${start + 1}',
                    'end': '$end',
                    'total': '$total',
                  },
                ),
                style: const TextStyle(color: Colors.white38, fontSize: 12),
              ),
            ),
          ),
      ],
    );
  }

  Widget _buildAudioFilesList() {
    final List<Widget> tiles = [];
    final firstClone = _cloneVoiceId == null;
    final loc = context.watch<LocalizationService>();
    final notice = _cloneNotice?.sample == _activeAudioUrl
        ? _cloneNotice
        : null;
    final storedFailure = _avatarData?.training?['voice']?['lastCloneFailure'];
    final failure =
        storedFailure is Map &&
            _activeAudioUrl != null &&
            storedFailure['sampleKey'] == ProfileMedia.key(_activeAudioUrl!)
        ? storedFailure['reason'] as String?
        : null;
    final cloning = notice?.key == 'avatars.details.cloningInProgress';
    final pending = notice?.key == 'training.pending';
    final buttonText = pending
        ? loc.t('avatars.refreshTooltip')
        : "${loc.t('avatars.details.cloneVoiceButton')} · ${AvatarTrainingService.voiceCloneCredits} ${loc.t('campaignShop.creditUnit')}";
    final feedback = switch (notice?.key) {
      'refunded' => _cloneFailureText(loc, notice?.detail),
      'avatars.details.cloneError' => loc.t(
        'avatars.details.cloneError',
        params: {'msg': notice?.detail ?? ''},
      ),
      final String key => loc.t(key),
      null => failure == null ? null : _cloneFailureText(loc, failure),
    };

    // Remote Audios
    for (final url in (_avatarData?.audioUrls ?? const [])) {
      tiles.add(
        ListTile(
          dense: true,
          contentPadding: EdgeInsets.zero,
          leading: const Icon(Icons.audiotrack, color: Colors.white70),
          title: Text(
            _fileNameFromUrl(url),
            style: const TextStyle(color: Colors.white),
            overflow: TextOverflow.ellipsis,
          ),
          trailing: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              IconButton(
                tooltip: context.read<LocalizationService>().t(
                  'avatars.details.selectAsVoiceTooltip',
                ),
                icon: Icon(
                  _activeAudioUrl == url ? Icons.star : Icons.star_border,
                  color: _activeAudioUrl == url ? Colors.amber : Colors.white70,
                ),
                onPressed: _voiceSelectionSaving
                    ? null
                    : () => _saveVoiceSelection(sampleUrl: url),
              ),
              IconButton(
                tooltip: context.read<LocalizationService>().t(
                  'avatars.details.playTooltip',
                ),
                icon: const Icon(Icons.play_arrow, color: Colors.white70),
                onPressed: () => _openUrl(url),
              ),
              IconButton(
                tooltip: context.read<LocalizationService>().t(
                  'avatars.details.deleteTooltip',
                ),
                icon: const Icon(Icons.delete_outline, color: Colors.redAccent),
                onPressed: () async {
                  final avatar = _avatarData;
                  if (avatar == null ||
                      _isSaving ||
                      _voiceSelectionSaving ||
                      _profileMediaBusy) {
                    return;
                  }
                  final ok = await showDialog<bool>(
                    context: context,
                    builder: (ctx) => AlertDialog(
                      title: Text(
                        context.read<LocalizationService>().t(
                          'avatars.details.confirmDeleteAudioTitle',
                        ),
                      ),
                      content: Text(
                        context.read<LocalizationService>().t(
                          'avatars.details.confirmDeleteAudioContent',
                          params: {'name': _fileNameFromUrl(url)},
                        ),
                      ),
                      actions: [
                        TextButton(
                          onPressed: () => Navigator.pop(ctx, false),
                          style: TextButton.styleFrom(
                            foregroundColor: Colors.white70,
                          ),
                          child: Text(
                            context.read<LocalizationService>().t(
                              'avatars.details.cancel',
                            ),
                          ),
                        ),
                        ElevatedButton(
                          onPressed: () => Navigator.pop(ctx, true),
                          style: ElevatedButton.styleFrom(
                            backgroundColor: Colors.white,
                            foregroundColor: Colors.white,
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
                            shaderCallback: (bounds) => Theme.of(context)
                                .extension<AppGradients>()!
                                .magentaBlue
                                .createShader(bounds),
                            child: Text(
                              context.read<LocalizationService>().t(
                                'avatars.details.delete',
                              ),
                              style: const TextStyle(
                                color: Colors.white,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
                  );
                  if (ok == true && mounted && _avatarData?.id == avatar.id) {
                    await _runProfileAction(() async {
                      try {
                        await _removeVoiceSample(avatar, url);
                      } catch (_) {
                        if (mounted) {
                          _showSystemSnack(
                            loc.t('avatars.details.deleteFailed'),
                          );
                        }
                      }
                    });
                  }
                },
              ),
            ],
          ),
        ),
      );
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        // const Text(
        //   '',
        //   style: TextStyle(color: Colors.white70, fontWeight: FontWeight.w600),
        // ),
        const SizedBox(height: 6),
        ...tiles,
        const SizedBox(height: 8),
        Container(
          decoration: BoxDecoration(
            gradient: _isSaving
                ? null
                : firstClone
                ? const LinearGradient(
                    colors: [
                      Color(0xFFBDBDBD),
                      Color(0xFFFFFFFF),
                    ], // Light grey + white
                    begin: Alignment.centerLeft,
                    end: Alignment.centerRight,
                  )
                : const LinearGradient(
                    colors: [
                      AppColors.magenta,
                      AppColors.lightBlue,
                    ], // GMBC wie Upload-Buttons
                    begin: Alignment.centerLeft,
                    end: Alignment.centerRight,
                  ),
            borderRadius: BorderRadius.circular(8),
          ),
          child: ElevatedButton.icon(
            onPressed: _isSaving ? null : _onCloneVoice,
            icon: cloning
                ? const SizedBox.square(
                    dimension: 18,
                    child: CircularProgressIndicator(
                      strokeWidth: 2,
                      color: AppColors.lightBlue,
                    ),
                  )
                : firstClone
                ? ShaderMask(
                    blendMode: BlendMode.srcIn,
                    shaderCallback: (bounds) => Theme.of(context)
                        .extension<AppGradients>()!
                        .magentaBlue
                        .createShader(bounds),
                    child: const Icon(Icons.auto_fix_high, color: Colors.white),
                  )
                : const Icon(Icons.auto_fix_high, color: Colors.white),
            label: firstClone
                ? ShaderMask(
                    blendMode: BlendMode.srcIn,
                    shaderCallback: (bounds) => Theme.of(context)
                        .extension<AppGradients>()!
                        .magentaBlue
                        .createShader(bounds),
                    child: Text(
                      buttonText,
                      style: const TextStyle(color: Colors.white),
                    ),
                  )
                : Text(buttonText, style: const TextStyle(color: Colors.white)),
            style: ElevatedButton.styleFrom(
              backgroundColor: _isSaving ? Colors.grey : Colors.transparent,
              foregroundColor: Colors.transparent,
              shadowColor: Colors.transparent,
              elevation: 0,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(8),
              ),
            ),
          ),
        ),
        if (feedback != null)
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: Semantics(
              liveRegion: true,
              child: Text(
                feedback,
                style: TextStyle(
                  color: pending || cloning
                      ? Colors.white70
                      : Colors.orangeAccent,
                ),
              ),
            ),
          ),
      ],
    );
  }

  Widget _buildVoiceParams() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          context.read<LocalizationService>().t(
            'avatars.details.voiceSettingsTitle',
          ),
          style: const TextStyle(
            color: Colors.white70,
            fontWeight: FontWeight.w600,
          ),
        ),
        const SizedBox(height: 8),
        Row(
          children: [
            SizedBox(
              width: 90,
              child: Text(
                context.read<LocalizationService>().t(
                  'avatars.details.stability',
                ),
                style: const TextStyle(color: Colors.white70),
              ),
            ),
            Expanded(
              child: SliderTheme(
                data: SliderTheme.of(context).copyWith(
                  activeTrackColor: AppColors.magenta.withValues(
                    alpha: 0.8,
                  ), // GMBC Magenta
                  inactiveTrackColor: Colors.white.withValues(alpha: 0.15),
                  overlayColor: AppColors.magenta.withValues(
                    alpha: 0.2,
                  ), // GMBC Magenta overlay
                  trackHeight: 4.0,
                  thumbShape: const GradientSliderThumbShape(
                    thumbRadius: 8.0,
                  ), // GMBC Kugel
                  showValueIndicator: ShowValueIndicator.onDrag,
                  valueIndicatorColor: Colors.white,
                  valueIndicatorTextStyle: const TextStyle(
                    color: AppColors.magenta,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                child: Slider(
                  value: _voiceStability.clamp(0.0, 1.0),
                  min: 0.0,
                  max: 1.0,
                  divisions: 20,
                  label: _voiceStability.toStringAsFixed(2),
                  onChanged: (v) => setState(() => _voiceStability = v),
                  onChangeEnd: (_) => _saveVoiceParams(),
                ),
              ),
            ),
            SizedBox(
              width: 48,
              child: Text(
                _voiceStability.toStringAsFixed(2),
                style: const TextStyle(color: Colors.white70),
              ),
            ),
          ],
        ),
        Row(
          children: [
            SizedBox(
              width: 90,
              child: Text(
                context.read<LocalizationService>().t(
                  'avatars.details.similarity',
                ),
                style: const TextStyle(color: Colors.white70),
              ),
            ),
            Expanded(
              child: SliderTheme(
                data: SliderTheme.of(context).copyWith(
                  activeTrackColor: AppColors.magenta.withValues(
                    alpha: 0.8,
                  ), // GMBC Magenta
                  inactiveTrackColor: Colors.white.withValues(alpha: 0.15),
                  overlayColor: AppColors.magenta.withValues(
                    alpha: 0.2,
                  ), // GMBC Magenta overlay
                  trackHeight: 4.0,
                  thumbShape: const GradientSliderThumbShape(
                    thumbRadius: 8.0,
                  ), // GMBC Kugel
                  showValueIndicator: ShowValueIndicator.onDrag,
                  valueIndicatorColor: Colors.white,
                  valueIndicatorTextStyle: const TextStyle(
                    color: AppColors.magenta,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                child: Slider(
                  value: _voiceSimilarity.clamp(0.0, 1.0),
                  min: 0.0,
                  max: 1.0,
                  divisions: 20,
                  label: _voiceSimilarity.toStringAsFixed(2),
                  onChanged: (v) => setState(() => _voiceSimilarity = v),
                  onChangeEnd: (_) => _saveVoiceParams(),
                ),
              ),
            ),
            SizedBox(
              width: 48,
              child: Text(
                _voiceSimilarity.toStringAsFixed(2),
                style: const TextStyle(color: Colors.white70),
              ),
            ),
          ],
        ),

        const SizedBox(height: 8),
        Row(
          children: [
            SizedBox(
              width: 90,
              child: Text(
                context.read<LocalizationService>().t('avatars.details.tempo'),
                style: const TextStyle(color: Colors.white70),
              ),
            ),
            Expanded(
              child: SliderTheme(
                data: SliderTheme.of(context).copyWith(
                  activeTrackColor: AppColors.magenta.withValues(
                    alpha: 0.8,
                  ), // GMBC Magenta
                  inactiveTrackColor: Colors.white.withValues(alpha: 0.15),
                  overlayColor: AppColors.magenta.withValues(
                    alpha: 0.2,
                  ), // GMBC Magenta overlay
                  trackHeight: 4.0,
                  thumbShape: const GradientSliderThumbShape(
                    thumbRadius: 8.0,
                  ), // GMBC Kugel
                  showValueIndicator: ShowValueIndicator.onDrag,
                  valueIndicatorColor: Colors.white,
                  valueIndicatorTextStyle: const TextStyle(
                    color: AppColors.magenta,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                child: Slider(
                  value: _voiceTempo,
                  min: 0.7,
                  max: 1.2,
                  divisions: 10,
                  label: _voiceTempo.toStringAsFixed(2),
                  onChanged: (v) => setState(() => _voiceTempo = v),
                  onChangeEnd: (_) => _saveVoiceParams(),
                ),
              ),
            ),
            SizedBox(
              width: 48,
              child: Text(
                _voiceTempo.toStringAsFixed(2),
                style: const TextStyle(color: Colors.white70),
              ),
            ),
          ],
        ),

        const SizedBox(height: 8),
        CustomDropdown<String>(
          label: context.read<LocalizationService>().t(
            'avatars.details.dialect',
          ),
          value: _voiceDialect,
          items: [
            DropdownMenuItem(
              value: 'de-DE',
              child: Text(
                context.read<LocalizationService>().t(
                  'avatars.details.dialect.de-DE',
                ),
                style: const TextStyle(color: Colors.white),
              ),
            ),
            DropdownMenuItem(
              value: 'de-AT',
              child: Text(
                context.read<LocalizationService>().t(
                  'avatars.details.dialect.de-AT',
                ),
                style: const TextStyle(color: Colors.white),
              ),
            ),
            DropdownMenuItem(
              value: 'de-CH',
              child: Text(
                context.read<LocalizationService>().t(
                  'avatars.details.dialect.de-CH',
                ),
                style: const TextStyle(color: Colors.white),
              ),
            ),
            DropdownMenuItem(
              value: 'en-US',
              child: Text(
                context.read<LocalizationService>().t(
                  'avatars.details.dialect.en-US',
                ),
                style: const TextStyle(color: Colors.white),
              ),
            ),
            DropdownMenuItem(
              value: 'en-GB',
              child: Text(
                context.read<LocalizationService>().t(
                  'avatars.details.dialect.en-GB',
                ),
                style: const TextStyle(color: Colors.white),
              ),
            ),
          ],
          onChanged: (v) {
            if (v == null) return;
            setState(() => _voiceDialect = v);
            _saveVoiceParams();
          },
        ),

        if (_useOwnVoice && _cloneVoiceId != null && _avatarData != null)
          _preparedVoiceControl(
            _avatarData!,
            context.read<LocalizationService>().t(
              'avatars.details.defaultGreeting',
            ),
            audition: true,
          ),
      ],
    );
  }

  Future<void> _saveVoiceParams() async {
    final avatar = _avatarData;
    if (avatar == null || _voiceSelectionSaving) return;
    final loc = context.read<LocalizationService>();
    bool current() =>
        mounted &&
        _avatarData?.id == avatar.id &&
        FirebaseAuth.instance.currentUser?.uid == avatar.userId;
    setState(() => _voiceSelectionSaving = true);
    try {
      final fields = await _avatarService.updateVoiceSelection(
        avatar.id,
        avatar.userId,
        stability: double.parse(_voiceStability.toStringAsFixed(2)),
        similarity: double.parse(_voiceSimilarity.toStringAsFixed(2)),
        tempo: double.parse(_voiceTempo.toStringAsFixed(2)),
        dialect: _voiceDialect,
      );
      if (!current()) return;
      setState(() {
        final latest = _avatarData!;
        final training = {...?latest.training};
        training['voice'] = {
          ...?training['voice'] as Map<String, dynamic>?,
          ...fields,
        };
        _avatarData = latest.copyWith(training: training);
      });
      _showSystemSnack(loc.t('avatars.details.voiceSettingsSaved'));
    } catch (error) {
      if (!current()) return;
      final voice = _avatarData!.training?['voice'];
      double saved(String field, double fallback) =>
          double.tryParse('${voice?[field]}') ?? fallback;
      setState(() {
        _voiceStability = saved('stability', .25);
        _voiceSimilarity = saved('similarity', .9);
        _voiceTempo = saved('tempo', 1).clamp(.7, 1.2);
        _voiceDialect = voice?['dialect'] as String? ?? 'de-DE';
      });
      _showSystemSnack(
        loc.t('avatars.details.saveError', params: {'msg': error.toString()}),
      );
    } finally {
      if (mounted) setState(() => _voiceSelectionSaving = false);
    }
  }

  Future<void> _saveRoleImmediately(String? newRole) async {
    if (_avatarData == null) return;

    try {
      // 1. Firestore Update (role wird in training.needsRetrain berücksichtigt)
      final existing = Map<String, dynamic>.from(_avatarData!.training ?? {});
      existing['needsRetrain'] =
          true; // ← Wichtig! Triggert Re-Training mit neuer Rolle

      final updated = _avatarData!.copyWith(
        role: newRole,
        training: existing,
        updatedAt: DateTime.now(),
      );
      final ok = await _avatarService.updateAvatar(
        updated,
        fields: const {'role', 'training.needsRetrain'},
      );

      if (ok &&
          mounted &&
          _avatarData?.id == updated.id &&
          _avatarData?.userId == updated.userId) {
        setState(() {
          _role = newRole;
          _avatarData = _avatarData!.copyWith(
            role: newRole,
            training: {...?_avatarData!.training, 'needsRetrain': true},
          );
        });
        _showSystemSnack(
          context.read<LocalizationService>().t('avatars.details.roleSaved'),
        );
      }
    } catch (_) {
      if (mounted) {
        _showSystemSnack(
          context.read<LocalizationService>().t('avatars.details.saveFailed'),
        );
      }
    }
  }

  Widget? _greetingAudio() {
    final avatar = _avatarData;
    if (avatar == null) return null;
    final text = _greetingController.text.trim().isEmpty
        ? context.read<LocalizationService>().t(
            'avatars.details.defaultGreeting',
          )
        : _greetingController.text.trim();
    return _preparedVoiceControl(avatar, text);
  }

  Widget _preparedVoiceControl(
    AvatarData avatar,
    String text, {
    bool audition = false,
    bool greetingSettings = false,
  }) {
    final voice = avatar.training?['voice'];
    final statusKey = (
      'preparedGreeting',
      avatar.userId,
      avatar.id,
      text,
      voice?['cloneVoiceId'],
      voice?['elevenVoiceId'],
      voice?['legacyPreparedVoice'],
      voice?['stability'],
      voice?['similarity'] ?? voice?['similarityBoost'],
      voice?['tempo'],
      voice?['dialect'],
    );
    final visit = AvatarSectionSession.lookup(avatar.id);
    return PreparedVoiceButton(
      key: ValueKey((
        statusKey,
        audition,
        greetingSettings,
        audition ? 0 : _greetingRecordingRevision,
      )),
      avatarId: avatar.id,
      text: text,
      owner: true,
      audition: audition,
      greetingSettings: greetingSettings,
      greetingStatusKey: audition ? null : statusKey,
      onRecorded: audition
          ? null
          : () {
              visit?.invalidateValue(statusKey);
              if (mounted && _avatarData?.id == avatar.id) {
                setState(() => _greetingRecordingRevision++);
              }
            },
    );
  }

  String _cloneFailureText(LocalizationService loc, String? reason) {
    if (reason == 'sample_unavailable') {
      return loc.t('avatars.details.audioLoadFailed');
    }
    final http = RegExp(
      r'^provider_http_(\d{3})(?:_([a-z_]{2,64}))?$',
    ).firstMatch(reason ?? '');
    if (http == null) return loc.t('training.failed');
    final code = http.group(2);
    return loc.t(
      'avatars.details.cloneError',
      params: {
        'msg':
            'ElevenLabs HTTP ${http.group(1)}${code == null ? '' : ' ($code)'}',
      },
    );
  }

  Future<void> _onCloneVoice() async {
    final avatar = _avatarData;
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (avatar == null ||
        uid == null ||
        uid != avatar.userId ||
        _isSaving ||
        _profileMediaBusy ||
        _voiceSelectionSaving ||
        _guideAudioUpload != null) {
      return;
    }
    final loc = context.read<LocalizationService>();
    final samples = avatar.audioUrls.where((url) => url.trim().isNotEmpty);
    final sample = samples.contains(_activeAudioUrl)
        ? _activeAudioUrl
        : samples.firstOrNull;
    if (sample == null) {
      _showSystemSnack(loc.t('training.sample'));
      return;
    }
    final previous = _cloneNotice;
    final pendingId = previous?.sample == sample ? previous?.pendingId : null;
    bool current() =>
        mounted &&
        _avatarData?.id == avatar.id &&
        _activeAudioUrl == sample &&
        _avatarData!.audioUrls.contains(sample) &&
        FirebaseAuth.instance.currentUser?.uid == uid;
    void report(String key, {String? detail, String? requestId}) {
      if (current()) {
        setState(
          () => _cloneNotice = (
            sample: sample,
            key: key,
            detail: detail,
            pendingId: requestId,
          ),
        );
      }
    }

    setState(() => _isSaving = true);
    try {
      if (pendingId == null) {
        final term =
            (await FirebaseFirestore.instance
                    .collection('ownerStorage')
                    .doc(uid)
                    .get(const GetOptions(source: Source.server)))
                .data();
        if (!mounted ||
            !current() ||
            ModalRoute.of(context)?.isCurrent != true) {
          return;
        }
        if (!['month', 'year'].contains(term?['plan']) ||
            (term?['paidUntil'] as int? ?? 0) <=
                DateTime.now().millisecondsSinceEpoch) {
          report('training.voicePremium');
          return;
        }
        final agreed = await showDialog<bool>(
          context: context,
          builder: (_) =>
              VoiceCloneConsentDialog(sampleName: _fileNameFromUrl(sample)),
        );
        if (!mounted ||
            agreed != true ||
            !current() ||
            ModalRoute.of(context)?.isCurrent != true) {
          return;
        }
      }
      report('avatars.details.cloningInProgress');
      await _showBlockingProgress(
        title: loc.t('avatars.details.cloningTitle'),
        message: loc.t('avatars.details.cloningInProgress'),
        task: () async {
          final result = await AvatarTrainingService.generate(
            uid: uid,
            avatarId: avatar.id,
            service: 'voiceClone',
            sample: sample,
            resumeRequestId: pendingId,
            voiceConsentVersion: pendingId == null
                ? VoiceCloneConsentDialog.version
                : null,
            maxCredits: AvatarTrainingService.voiceCloneCredits,
          );
          if (!current()) return;
          final voiceId = result['voiceId'];
          if (result['status'] == 'ready' &&
              voiceId is String &&
              voiceId.trim().isNotEmpty) {
            // The callable returns only after committing the voice. Keep other profile edits in place.
            setState(() {
              final latest = _avatarData!;
              final training = {...?latest.training};
              final voice = {...?training['voice'] as Map<String, dynamic>?};
              voice.remove('lastCloneFailure');
              voice['cloneVoiceId'] = voiceId;
              voice['elevenVoiceId'] = voiceId;
              training['voice'] = voice;
              training['voiceCloneFreeUsed'] = true;
              _avatarData = latest.copyWith(training: training);
              _cloneNotice = null;
            });
          } else if (result['status'] == 'superseded') {
            report('training.sample');
          } else if (result['status'] == 'trainingRunning') {
            report(
              'training.pending',
              requestId: result['requestId'] as String,
            );
          } else {
            report('refunded', detail: result['reason'] as String?);
          }
        },
      );
    } on FirebaseFunctionsException catch (e) {
      if (e.message == 'VOICE_PREMIUM_REQUIRED') {
        report('training.voicePremium');
      } else if (e.message == 'NOT_ENOUGH_CREDITS') {
        report('training.insufficient');
      } else {
        report('avatars.details.cloneError', detail: e.code);
      }
    } catch (_) {
      report('training.failed');
    } finally {
      if (mounted) setState(() => _isSaving = false);
    }
  }

  String _fileNameFromUrl(String url) {
    final imported = RegExp(
      r'/texts/import_[A-Za-z0-9]{20}_(.+)$',
    ).firstMatch(Uri.tryParse(url)?.pathSegments.join('/') ?? '');
    if (imported != null) return imported.group(1)!;
    // Verhindert kurzzeitig den technischen Pfad (Zahlenname), bis Mapping geladen ist
    final digest = _voiceSampleKey(url);
    if (digest != null) {
      final original =
          _avatarData?.training?['voice']?['sampleInfo']?[digest]?['name'];
      if (original is String && original.isNotEmpty) return original;
    }
    if (!_mediaOriginalNamesLoaded &&
        !_guided &&
        !_mediaOriginalNames.containsKey(ProfileMedia.key(url))) {
      return '';
    }

    // Basis-URL ohne Query-Parameter (Tokens ändern sich, Pfad bleibt gleich)
    String stripQuery(String u) {
      final i = u.indexOf('?');
      return i == -1 ? u : u.substring(0, i);
    }

    final base = stripQuery(url);

    // 1. Prüfe ob OriginalFileName in Map vorhanden (aus Firestore Media-Docs)
    if (_mediaOriginalNames.containsKey(base)) {
      return _mediaOriginalNames[base]!;
    }
    // 2. Fallback: Aus URL extrahieren
    try {
      final uri = Uri.parse(url);
      // Bei Firebase-Download-URLs ist das letzte Segment URL-encodiert (z.B. avatars%2F...%2Ffile.txt)
      final lastSegment = uri.pathSegments.isNotEmpty
          ? uri.pathSegments.last
          : uri.path;
      final decoded = Uri.decodeComponent(lastSegment);
      final fileName = decoded.split('/').isNotEmpty
          ? decoded.split('/').last
          : decoded;
      return fileName.isNotEmpty ? fileName : url;
    } catch (_) {
      return url;
    }
  }

  String _storagePathFromUrl(String url) {
    try {
      final uri = Uri.parse(url);
      final path = uri.path; // enthält ggf. /o/<ENCODED_PATH>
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

  Future<void> _openUrl(String url) async {
    final uri = Uri.parse(url);
    if (await canLaunchUrl(uri)) {
      await launchUrl(uri, mode: LaunchMode.externalApplication);
    }
  }

  Future<void> _openLocalFile(XFile f) async {
    final uri = kIsWeb ? Uri.parse(f.path) : Uri.file(f.path);
    if (await canLaunchUrl(uri)) {
      await launchUrl(uri, mode: LaunchMode.platformDefault);
    }
  }

  void _showSystemSnack(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(
      context,
    ).showSnackBar(SnackBar(content: Text(message)));
  }

  Future<void> _confirmDeleteLocalText(XFile f) async {
    if (_isSaving) return;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(
          context.read<LocalizationService>().t(
            'avatars.details.confirmRemoveFileTitle',
          ),
        ),
        content: Text(
          context.read<LocalizationService>().t(
            'avatars.details.confirmRemoveFileContent',
            params: {'name': f.name},
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            style: TextButton.styleFrom(foregroundColor: Colors.white70),
            child: Text(
              context.read<LocalizationService>().t('avatars.details.cancel'),
            ),
          ),
          ElevatedButton(
            onPressed: () => Navigator.pop(ctx, true),
            style: ElevatedButton.styleFrom(
              backgroundColor: Colors.white,
              foregroundColor: Colors.white,
              shadowColor: Colors.transparent,
              padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 12),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(8),
              ),
            ),
            child: ShaderMask(
              shaderCallback: (bounds) => Theme.of(
                context,
              ).extension<AppGradients>()!.magentaBlue.createShader(bounds),
              child: Text(
                context.read<LocalizationService>().t('avatars.details.delete'),
                style: const TextStyle(
                  color: Colors.white,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ),
        ],
      ),
    );
    if (ok == true && mounted && !_isSaving) {
      setState(() => _newTextFiles.remove(f));
    }
  }

  Future<void> _confirmDeleteRemoteText(String url) async {
    final avatar = _avatarData;
    final login = currentOwnerLogin();
    if (avatar == null ||
        login == null ||
        avatar.userId != login.uid ||
        _isSaving ||
        !_removingTextFiles.add(url)) {
      return;
    }
    bool current() =>
        mounted &&
        currentOwnerLogin() == login &&
        _avatarData?.id == avatar.id &&
        _avatarData?.userId == login.uid;
    try {
      final locSvc = context.read<LocalizationService>();
      final ok = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text(locSvc.t('avatars.details.confirmDeleteFileTitle')),
          content: Text(
            locSvc.t(
              'avatars.details.confirmDeleteFileContent',
              params: {'name': _fileNameFromUrl(url)},
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              style: TextButton.styleFrom(foregroundColor: Colors.white70),
              child: Text(locSvc.t('avatars.details.cancel')),
            ),
            ElevatedButton(
              onPressed: () => Navigator.pop(ctx, true),
              style: ElevatedButton.styleFrom(
                backgroundColor: Colors.white,
                foregroundColor: Colors.white,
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
                shaderCallback: (bounds) => Theme.of(
                  context,
                ).extension<AppGradients>()!.magentaBlue.createShader(bounds),
                child: Text(
                  locSvc.t('avatars.details.delete'),
                  style: const TextStyle(
                    color: Colors.white,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            ),
          ],
        ),
      );
      if (ok == true && current()) {
        // Fortschritts-Notifier entfernt (nicht genutzt)
        await _showBlockingProgress<void>(
          title: locSvc.t('avatars.details.deletingTitle'),
          message: _fileNameFromUrl(url),
          progress: null, // kein Prozent für Delete
          task: () async {
            try {
              await _manageMemoryFiles(avatar.id, 'delete', url: url);
              if (!current()) return;
              setState(() {
                _textFileUrls.remove(url);
                _avatarData = _avatarData!.copyWith(
                  textFileUrls: List.of(_textFileUrls),
                );
              });
            } catch (_) {
              if (current()) {
                _showSystemSnack(locSvc.t('avatars.details.deleteFailed'));
              }
            }
          },
        );
      }
    } finally {
      _removingTextFiles.remove(url);
    }
  }

  final Set<String> _removingTextFiles = {};

  Future<bool> _persistTextFileUrls() async {
    if (_avatarData == null) return false;
    final allImages = [..._imageUrls];
    final allVideos = [..._videoUrls];
    final allTexts = [..._textFileUrls];

    final totalDocuments =
        allImages.length +
        allVideos.length +
        allTexts.length +
        (_avatarData!.writtenTexts.length);

    // WICHTIG: Bestehendes training-Objekt mergen, nicht überschreiben!
    final existingTraining = _avatarData!.training ?? {};
    final training = {
      ...existingTraining, // Bestehende Felder beibehalten (z.B. heroVideoUrl, heroImageUrl, voice, dynamics)
      'status': 'pending',
      'startedAt': null,
      'finishedAt': null,
      'lastRunAt': null,
      'progress': 0.0,
      'totalDocuments': totalDocuments,
      'totalFiles': {
        'texts': allTexts.length,
        'images': allImages.length,
        'videos': allVideos.length,
        'others': 0,
      },
      'totalChunks': 0,
      'chunkSize': 0,
      'totalTokens': 0,
      'vector': null,
      'lastError': null,
      'jobId': null,
      'needsRetrain': true,
    };

    final updated = _avatarData!.copyWith(
      textFileUrls: allTexts,
      imageUrls: allImages,
      videoUrls: allVideos,
      avatarImageUrl: _profileImageUrl,
      training: training,
      updatedAt: DateTime.now(),
    );
    final ok = await _avatarService.updateAvatar(
      updated,
      previous: _avatarData,
      fields: const {
        'textFileUrls',
        'imageUrls',
        'videoUrls',
        'avatarImageUrl',
        'training.needsRetrain',
        'training.totalDocuments',
        'training.totalFiles',
      },
    );
    if (ok) {
      _applyAvatar(updated);
    }
    return ok;
  }

  String? _voiceSampleKey(String url) {
    if (!url.contains('sample_')) return null;
    final path = FirebaseStorageService.pathFromUrl(url);
    return RegExp(
      r'/audio/sample_([a-f0-9]{64})\.[a-z0-9]+$',
    ).firstMatch(path)?.group(1);
  }

  Future<void> _removeVoiceSample(AvatarData avatar, String url) async {
    final digest = _voiceSampleKey(url);
    final expectedGeneration = digest == null
        ? null
        : avatar.training?['voice']?['sampleInfo']?[digest]?['generation'];
    final login = currentOwnerLogin();
    final db = FirebaseFirestore.instance;
    final ref = db.collection('avatars').doc(avatar.id);
    bool owner() => login?.uid == avatar.userId && currentOwnerLogin() == login;
    bool matches(String value) => FirebaseStorageService.sameObject(value, url);
    if (!owner()) throw StateError('Owner changed');
    final documents = await _mediaSvc.profileSourceDocuments(
      avatar.id,
      AvatarMediaType.audio,
      [url],
    );
    final media = documents[url]!.singleOrNull;
    void applyRemoval(List<String> samples, Map<String, dynamic> voice) {
      final latest = _avatarData;
      if (!mounted || !owner() || latest == null || latest.id != avatar.id) {
        return;
      }
      setState(() {
        _avatarData = latest.copyWith(
          audioUrls: samples,
          training: {...?latest.training, 'voice': voice},
        );
        _activeAudioUrl = samples.contains(voice['activeUrl'])
            ? voice['activeUrl'] as String
            : samples.firstOrNull;
        if (_cloneNotice?.sample == url) _cloneNotice = null;
        _mediaOriginalNames.remove(ProfileMedia.key(url));
      });
    }

    if (media == null) {
      // The server atomically removes the selection and queues the exact
      // Storage generation. A failed profile write leaves the file intact.
      if (!owner()) throw StateError('Owner changed');
      await FirebaseFunctions.instance
          .httpsCallable('removePrivateVoiceSample')
          .call({
            'avatarId': avatar.id,
            'sample': url,
            'generation': ?expectedGeneration,
          });
      if (!owner()) return;
      final current = (await ref.get(
        const GetOptions(source: Source.server),
      )).data();
      if (!owner() ||
          current?['userId'] != avatar.userId ||
          current?['deleting'] == true) {
        throw StateError('Avatar changed');
      }
      applyRemoval(
        List<String>.from(current?['audioUrls'] ?? []),
        Map<String, dynamic>.from(current?['training']?['voice'] ?? {}),
      );
      return;
    }

    final confirmed = await db.runTransaction((tx) async {
      final current = (await tx.get(ref)).data();
      if (current == null ||
          !owner() ||
          current['userId'] != avatar.userId ||
          current['deleting'] == true) {
        throw StateError('Avatar changed');
      }
      final samples = List<String>.from(current['audioUrls'] ?? []);
      if (!samples.contains(url) && samples.any(matches)) {
        throw StateError('Recording changed');
      }
      final row = (await tx.get(media.reference)).data();
      if (!owner()) throw StateError('Owner changed');
      if (row != null) {
        final original = media.data();
        if (row['url'] != original['url'] ||
            row['id'] != original['id'] ||
            row['createdAt'] != original['createdAt'] ||
            row['mediaCreatedAt'] != original['mediaCreatedAt']) {
          throw StateError('Recording changed');
        }
        tx.delete(media.reference);
      }
      samples.removeWhere(matches);
      final voice = Map<String, dynamic>.from(
        current['training']?['voice'] ?? {},
      );
      if (digest != null) {
        final info = Map<String, dynamic>.from(voice['sampleInfo'] ?? {});
        if (info.containsKey(digest) &&
            info[digest]?['generation'] != expectedGeneration) {
          throw StateError('Recording changed');
        }
        info.remove(digest);
        voice['sampleInfo'] = info;
      }
      final active = samples.contains(voice['activeUrl'])
          ? voice['activeUrl'] as String
          : samples.firstOrNull;
      voice['candidates'] = samples;
      if (active == null) {
        voice.remove('activeUrl');
      } else {
        voice['activeUrl'] = active;
      }
      final failed = voice['lastCloneFailure']?['sampleKey'];
      final clearFailure = failed is String && matches(failed);
      if (clearFailure) voice.remove('lastCloneFailure');
      tx.update(ref, {
        'audioUrls': samples,
        'training.voice.activeUrl': active ?? FieldValue.delete(),
        'training.voice.candidates': samples,
        if (digest != null)
          'training.voice.sampleInfo.$digest': FieldValue.delete(),
        if (clearFailure)
          'training.voice.lastCloneFailure': FieldValue.delete(),
        'updatedAt': DateTime.now().millisecondsSinceEpoch,
      });
      return (samples: samples, voice: voice);
    });
    applyRemoval(confirmed.samples, confirmed.voice);
  }

  // A voice sample is a private profile input. Only gallery tracks have
  // public rights declarations and entries in the audios collection.
  Future<String> _saveVoiceSample(
    AvatarData avatar,
    OwnerLogin login,
    PlatformFile input, {
    required bool select,
    required void Function(double) onProgress,
  }) async {
    void checkLogin() {
      if (currentOwnerLogin() != login || login.uid != avatar.userId) {
        throw StateError('Account changed');
      }
    }

    checkLogin();
    final bytes = input.bytes;
    final file = bytes == null && !kIsWeb && input.path != null
        ? File(input.path!)
        : null;
    final extension = GalleryMediaUpload.extension(input.name);
    if ((bytes == null && file == null) ||
        input.size <= 0 ||
        input.size >= ProfileMedia.storageLimitBytes ||
        !FirebaseStorageService.voiceSampleExtensions.contains(extension)) {
      throw StateError('Invalid recording');
    }
    final digest =
        (bytes != null
                ? sha256.convert(bytes)
                : await sha256.bind(file!.openRead()).first)
            .toString();
    final previous = avatar.audioUrls
        .where((candidate) => _voiceSampleKey(candidate) == digest)
        .firstOrNull;
    final prefix = 'avatars/${avatar.id}/audio/sample_$digest.';
    final path = previous == null
        ? '$prefix$extension'
        : FirebaseStorageService.pathFromUrl(previous);
    if (!path.startsWith(prefix)) throw StateError('Invalid recording');
    final ref = FirebaseStorage.instance.ref(path);
    final type = FirebaseStorageService.audioContentType(path);
    checkLogin();
    // A lost response must reuse the confirmed object, including after reload.
    FullMetadata object;
    try {
      object = await ref.getMetadata();
    } on FirebaseException catch (error) {
      if (error.code != 'object-not-found') rethrow;
      checkLogin();
      final permit = await ref.reserveStorage(
        input.size,
        SettableMetadata(
          contentType: type,
          customMetadata: {'voiceSample': digest},
        ),
      );
      checkLogin();
      final task = bytes != null
          ? ref.putData(bytes, permit)
          : ref.putFile(file!, permit);
      await FirebaseStorageService.finishUpload(
        task,
        onProgress,
        expectedBytes: input.size,
      );
      checkLogin();
      object = await ref.getMetadata();
    }
    checkLogin();
    if (object.fullPath != path ||
        object.generation == null ||
        object.size != input.size ||
        object.contentType != type ||
        object.customMetadata?['storageOwner'] != avatar.userId ||
        object.customMetadata?['voiceSample'] != digest ||
        object.customMetadata?['storageKey'] !=
            sha256.convert(utf8.encode(path)).toString()) {
      throw StateError('Recording changed');
    }
    final url = await ref.getDownloadURL();
    checkLogin();
    final db = FirebaseFirestore.instance,
        avatarRef = db.collection('avatars').doc(avatar.id);
    final confirmed = await db.runTransaction((tx) async {
      checkLogin();
      final latest = (await tx.get(avatarRef)).data();
      checkLogin();
      if (latest == null ||
          latest['userId'] != avatar.userId ||
          latest['deleting'] == true) {
        throw StateError('Avatar changed');
      }
      final samples = List<String>.from(latest['audioUrls'] ?? []);
      final voice = Map<String, dynamic>.from(
        latest['training']?['voice'] ?? {},
      );
      final info = Map<String, dynamic>.from(voice['sampleInfo'] ?? {});
      final existing = samples.indexWhere(
        (value) => FirebaseStorageService.sameObject(value, url),
      );
      final savedGeneration = info[digest]?['generation'] as String?;
      if (voice['removing']?[digest] == object.generation ||
          (existing < 0 &&
              (previous != null ||
                  samples.any((value) => _voiceSampleKey(value) == digest))) ||
          (savedGeneration != null &&
              BigInt.parse(savedGeneration) >
                  BigInt.parse(object.generation!))) {
        throw StateError('Recording changed');
      }
      // A retry can have read object metadata just before a queued deletion
      // completed. Recheck after reading the profile inside this transaction.
      if (existing < 0 &&
          (await ref.getMetadata()).generation != object.generation) {
        throw StateError('Recording changed');
      }
      checkLogin();
      final choose =
          select &&
          voice['activeUrl'] == avatar.training?['voice']?['activeUrl'] &&
          voice['useOwnVoice'] == avatar.training?['voice']?['useOwnVoice'];
      if (existing < 0 ||
          samples[existing] != url ||
          info[digest]?['generation'] != object.generation ||
          (choose &&
              (voice['activeUrl'] != url || voice['useOwnVoice'] != true))) {
        if (existing < 0) {
          samples.add(url);
        } else {
          samples[existing] = url;
        }
        info[digest] = {
          'name': input.name,
          'generation': object.generation,
          'size': input.size,
        };
        voice['sampleInfo'] = info;
        voice['candidates'] = samples;
        if (choose) {
          voice['activeUrl'] = url;
          voice['useOwnVoice'] = true;
        }
        tx.update(avatarRef, {
          'audioUrls': samples,
          'updatedAt': DateTime.now().millisecondsSinceEpoch,
          'training.voice.sampleInfo.$digest': info[digest],
          'training.voice.candidates': samples,
          if (choose) 'training.voice.activeUrl': url,
          if (choose) 'training.voice.useOwnVoice': true,
        });
      }
      return (samples: samples, voice: voice);
    });
    checkLogin();
    if (mounted && _avatarData?.id == avatar.id) {
      setState(() {
        final latest = _avatarData!;
        _avatarData = latest.copyWith(
          audioUrls: confirmed.samples,
          training: {...?latest.training, 'voice': confirmed.voice},
        );
        final active = confirmed.voice['activeUrl'];
        _activeAudioUrl = confirmed.samples.contains(active)
            ? active as String
            : confirmed.samples.firstOrNull;
      });
    }
    return url;
  }

  String _slugify(String input) {
    var text = input.trim().toLowerCase();
    // Verwende die ersten ~3 Schlüsselwörter (max.)
    final words = text
        .replaceAll(RegExp(r"[\n\r\t_]+"), ' ')
        .split(' ')
        .where((w) => w.isNotEmpty)
        .take(3)
        .toList();
    var slug = words.join('-');
    // Nur a-z0-9- erlauben
    slug = slug.replaceAll(RegExp(r"[^a-z0-9-]+"), '');
    slug = slug.replaceAll(RegExp(r"-+"), '-');
    slug = slug.replaceAll(RegExp(r"(^-+|-+$)"), '');
    if (slug.length > 32) slug = slug.substring(0, 32);
    if (slug.isEmpty) slug = 'text';
    return slug;
  }

  String _uniqueFileName(String desired, Set<String> existing) {
    if (!existing.contains(desired)) {
      existing.add(desired);
      return desired;
    }
    final int dot = desired.lastIndexOf('.');
    final String base = dot > 0 ? desired.substring(0, dot) : desired;
    final String ext = dot > 0 ? desired.substring(dot) : '';
    int i = 2;
    String cand = '';
    do {
      cand = '${base}_$i$ext';
      i++;
    } while (existing.contains(cand));
    existing.add(cand);
    return cand;
  }

  // Hero-Image Thumbnail mit GMBC Border 2px nur für Hero-Image
  Widget _buildHeroImageThumbNetwork(String url, bool isHero) {
    final selected = _selectedRemoteImages.contains(url);
    final canToggle = ProfileMediaDeletions.canToggleImage(
      _visibleImages,
      _selectedRemoteImages,
      url,
    );
    void toggle() {
      if (!ProfileMediaDeletions.canToggleImage(
        _visibleImages,
        _selectedRemoteImages,
        url,
      )) {
        return;
      }
      setState(() {
        if (!_selectedRemoteImages.add(url)) _selectedRemoteImages.remove(url);
      });
    }

    final Widget imageContent = Stack(
      fit: StackFit.expand,
      children: [
        ClipRRect(
          borderRadius: BorderRadius.circular(isHero ? 10 : 12),
          child: Image.network(
            url,
            fit: BoxFit.cover,
            key: ValueKey(url),
            errorBuilder: (context, error, stack) {
              _handleImageError(url);
              return Container(
                color: Colors.black26,
                alignment: Alignment.center,
                child: const Icon(
                  Icons.image_not_supported,
                  color: Colors.white54,
                ),
              );
            },
          ),
        ),
        if (isHero)
          const Positioned(
            top: 4,
            left: 4,
            child: Text('⭐', style: TextStyle(fontSize: 16)),
          ),
        if (!isHero && !_isDeleteMode)
          Positioned(
            top: 2,
            left: 2,
            child: IconButton(
              tooltip: '★ ${_fileNameFromUrl(url)}',
              constraints: const BoxConstraints.tightFor(width: 32, height: 32),
              padding: EdgeInsets.zero,
              icon: const Icon(
                Icons.star_border,
                size: 23,
                color: Colors.white,
                shadows: [Shadow(blurRadius: 3)],
              ),
              onPressed: () => _selectProfileImage(url),
            ),
          ),
        // Crop-Icon unten links (nur wenn nicht im Delete-Modus)
        if (!_isDeleteMode)
          Positioned(
            left: 6,
            bottom: 6,
            child: InkWell(
              onTap: () => _onImageRecrop(url),
              child: Container(
                padding: const EdgeInsets.all(6),
                decoration: BoxDecoration(
                  color: const Color(0x30000000),
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: const Color(0x66FFFFFF)),
                ),
                child: const Icon(Icons.crop, color: Colors.white, size: 16),
              ),
            ),
          ),
        // Delete-Icon unten rechts
        Positioned(
          right: 6,
          bottom: 6,
          child: InkWell(
            onTap: canToggle ? toggle : null,
            child: Container(
              padding: const EdgeInsets.all(6),
              decoration: BoxDecoration(
                color: selected ? null : const Color(0x30000000),
                gradient: selected
                    ? Theme.of(context).extension<AppGradients>()!.magentaBlue
                    : null,
                borderRadius: BorderRadius.circular(8),
                border: Border.all(
                  color: selected
                      ? AppColors.lightBlue.withValues(alpha: 0.7)
                      : const Color(0x66FFFFFF),
                ),
              ),
              child: Icon(
                Icons.delete_outline,
                color: canToggle ? Colors.white : Colors.white38,
                size: 16,
              ),
            ),
          ),
        ),
      ],
    );

    return MouseRegion(
      cursor: _isDeleteMode
          ? (canToggle ? SystemMouseCursors.click : SystemMouseCursors.basic)
          : isHero
          ? SystemMouseCursors.basic
          : SystemMouseCursors.click,
      child: GestureDetector(
        onTap: _isDeleteMode
            ? (canToggle ? toggle : null)
            : isHero
            ? null
            : () => _selectProfileImage(url),
        onLongPress: _isDeleteMode && canToggle ? toggle : null,
        child: isHero
            ? Container(
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(12),
                  gradient: const LinearGradient(
                    colors: [
                      Color(0xFFE91E63),
                      AppColors.lightBlue,
                      Color(0xFF00E5FF),
                    ],
                    begin: Alignment.topLeft,
                    end: Alignment.bottomRight,
                  ),
                ),
                padding: const EdgeInsets.all(2),
                child: imageContent,
              )
            : imageContent,
      ),
    );
  }

  // _imageThumbFile wurde im neuen Layout nicht mehr benötigt
  String? _getHeroVideoUrl() {
    // Wenn es GAR KEINE Videos mehr gibt, darf es auch kein Hero-Video geben.
    // Verhindert, dass nach dem Löschen des letzten Videos noch eine alte heroVideoUrl
    // (z.B. aus training) geladen wird → 404 / leere Kachel.
    if (_videoUrls.isEmpty) return null;

    // Strikte Logik: NUR training.heroVideoUrl zählt (kein Fallback auf _videoUrls)
    try {
      final v = (_avatarData?.training?['heroVideoUrl'] as String?)?.trim();
      if (v != null && v.isNotEmpty) return v;
    } catch (_) {}
    return null;
  }

  String? _getHeroImageUrl() {
    if (_profileImageUrl != null && _profileImageUrl!.isNotEmpty) {
      return _profileImageUrl;
    }
    if (_imageUrls.isNotEmpty) return _imageUrls.first;
    return null;
  }

  String? _getHeroAudioUrl() {
    // Aktive Audio URL als Hero-Audio verwenden
    if (_activeAudioUrl != null && _activeAudioUrl!.isNotEmpty) {
      return _activeAudioUrl;
    }
    // Fallback: Erstes Audio aus avatarData
    final audioUrls = _avatarData?.audioUrls ?? [];
    if (audioUrls.isNotEmpty) return audioUrls.first;
    return null;
  }

  // 🚀 Live Avatar Daten aus Firestore laden
  Future<void> _loadLiveAvatarData(
    String avatarId, {
    DocumentSnapshot<Map<String, dynamic>>? snapshot,
  }) async {
    try {
      final doc =
          snapshot ??
          await FirebaseFirestore.instance
              .collection('avatars')
              .doc(avatarId)
              .get();

      if (!doc.exists) return;

      final data = doc.data();
      if (data == null) return;

      final liveAvatar = data['liveAvatar'];
      if (liveAvatar is Map) {
        final agentId = (liveAvatar['agentId'] as String?)?.trim();
        if (agentId != null && agentId.isNotEmpty) {
          setState(() {
            _liveAvatarAgentId = agentId;
          });
        }
      }
    } catch (_) {
      debugPrint('Live-Avatar-Daten konnten nicht geladen werden.');
    }
  }

  /// Berechnet optimalen source-max-dim Wert basierend auf Hero-Image-Dimensionen
  /// Logik: Nimmt die größere Dimension (Höhe oder Breite) und rundet auf nächste 512px
  Future<void> _autoCalculateSourceMaxDim(String dynamicsId) async {
    final heroImageUrl = _getHeroImageUrl();
    if (heroImageUrl == null) return;

    // 💻 Flutter Web: NetworkImage-Aufrufe auf fremde Domains führen hier oft zu
    // HTTP statusCode 0 / CORS-Issues, obwohl das Bild im Browser grundsätzlich lädt.
    // Da wir nur einen sinnvollen Default brauchen, überspringen wir auf Web die
    // dimensionale Berechnung komplett und nutzen einen stabilen Fallback-Wert.
    if (kIsWeb) {
      setState(() {
        _sourceMaxDims[dynamicsId] = _sourceMaxDims[dynamicsId] ?? 1600;
      });
      debugPrint(
        '📏 Web: source-max-dim ohne Remote-Image-Load gesetzt auf ${_sourceMaxDims[dynamicsId]}',
      );
      return;
    }

    try {
      // Lade Image und hole Dimensionen
      final completer = Completer<ui.Image>();
      final imageStream = NetworkImage(
        heroImageUrl,
      ).resolve(ImageConfiguration.empty);

      late ImageStreamListener listener;
      listener = ImageStreamListener(
        (ImageInfo info, bool _) {
          completer.complete(info.image);
          imageStream.removeListener(listener);
        },
        onError: (exception, stackTrace) {
          completer.completeError(exception);
          imageStream.removeListener(listener);
        },
      );

      imageStream.addListener(listener);
      final image = await completer.future;

      final width = image.width;
      final height = image.height;
      final maxDim = width > height ? width : height;

      // Runde auf nächste 512px, min 512, max 2048
      int optimal;
      if (maxDim <= 768) {
        optimal = 512;
      } else if (maxDim <= 1280) {
        optimal = 1024;
      } else if (maxDim <= 1792) {
        optimal = 1600;
      } else {
        optimal = 2048;
      }

      setState(() {
        _sourceMaxDims[dynamicsId] = optimal;
      });

      debugPrint('✅ source-max-dim berechnet: ${width}x$height → $optimal px');
      debugPrint('💡 Empfehlung: $optimal (basierend auf Bild-Größe)');
    } catch (_) {
      debugPrint('Bildgröße konnte nicht ermittelt werden.');
      // Fallback auf 1600
      setState(() {
        _sourceMaxDims[dynamicsId] = 1600;
      });
    }
  }

  Future<bool> _confirmDynamicsChange() async {
    if (dynamicsVideoUrl(_dynamicsData['basic']) == null) return true;
    return await showDialog<bool>(
          context: context,
          builder: (ctx) => AlertDialog(
            title: Text(
              ctx.watch<LocalizationService>().t('avatars.deleteGenerated'),
            ),
            content: Text(
              ctx.watch<LocalizationService>().t('avatars.replaceHero'),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx, false),
                child: Text(
                  ctx.read<LocalizationService>().t('avatars.details.cancel'),
                ),
              ),
              TextButton(
                onPressed: () => Navigator.pop(ctx, true),
                child: Text(
                  ctx.watch<LocalizationService>().t('avatars.setup.next'),
                ),
              ),
            ],
          ),
        ) ==
        true;
  }

  Future<void> _setHeroVideo(String url, {bool checked = false}) async {
    if (_deletingVideos ||
        _isSelectedVideo(url) ||
        (!_guided && !_videoCurrent(url))) {
      return;
    }
    if (!_guided && !checked) {
      final duration = await _readHeroVideoDuration(url);
      if (!_videoCurrent(url) || _isSelectedVideo(url)) return;
      if (duration > ProfileVideoClipDialog.limit) {
        await _editHeroVideo(url, selectAfterTrim: true);
        return;
      }
    }
    final currentDynamics = dynamicsVideoUrl(_dynamicsData['basic']);
    if (_deletingVideos ||
        _isSelectedVideo(url) ||
        !await _confirmDynamicsChange() ||
        !mounted) {
      return;
    }
    await _writeProfileMedia(
      avatarId: _avatarData!.id,
      video: true,
      change: (media) => media.select(url),
      invalidateDynamics: true,
      confirmedDynamicsUrl: currentDynamics,
    );
    if (mounted) {
      setState(() => _recentlyTrimmedVideoUrls.clear());
      _showSystemSnack(
        context.read<LocalizationService>().t('avatars.details.heroVideoSet'),
      );
    }
  }

  int _inlineRequest = 0;
  String? _inlineHero;

  // The fragment selects the profile player's existing WebKit layer rule.
  // It is local to the browser and never changes the Storage request.
  Uri _profilePlayerUri(String url) {
    final uri = Uri.parse(url);
    return kIsWeb &&
            (uri.scheme == 'https' || uri.scheme == 'http') &&
            uri.fragment.isEmpty
        ? uri.replace(fragment: 'hauau-profile-video')
        : uri;
  }

  Future<void> _initInlineFromHero({bool play = false}) async {
    final hero = _visibleHeroVideo();
    final previous = _inlineVideoController;
    if (_inlineHero == hero &&
        previous != null &&
        previous.value.isInitialized &&
        !previous.value.hasError) {
      if (play) await previous.play();
      return;
    }
    final request = ++_inlineRequest;
    _inlineHero = null;
    if (mounted) setState(() => _inlineVideoController = null);
    await previous?.dispose();
    if (!mounted || request != _inlineRequest || hero == null) return;
    VideoPlayerController? pending;
    try {
      final url =
          await _refreshDownloadUrl(
            hero,
          ).timeout(const Duration(seconds: 8), onTimeout: () => null) ??
          hero;
      if (!mounted || request != _inlineRequest) return;
      final ctrl = VideoPlayerController.networkUrl(_profilePlayerUri(url));
      pending = ctrl;
      await ctrl.initialize().timeout(const Duration(seconds: 15));
      if (!mounted ||
          request != _inlineRequest ||
          _visibleHeroVideo() != hero) {
        return;
      }
      await ctrl.setLooping(false);
      if (play) await ctrl.play();
      if (!mounted || request != _inlineRequest) return;
      setState(() {
        _inlineHero = hero;
        _inlineVideoController = ctrl;
      });
      pending = null;
    } catch (_) {
      if (play && mounted && request == _inlineRequest) {
        _showSystemSnack(
          context.read<LocalizationService>().t(
            'avatars.details.videoLoadFailed',
          ),
        );
      }
    } finally {
      await pending?.dispose();
    }
  }

  // _deleteRemoteVideo ungenutzt entfernt

  // ============================================================================
  // ============================================================================
  final _thumbControllers = <String, Future<VideoPlayerController?>>{};

  Future<VideoPlayerController?> _videoControllerForThumb(String url) =>
      _thumbControllers.putIfAbsent(url, () => _loadThumbController(url));

  Future<VideoPlayerController?> _loadThumbController(String url) async {
    VideoPlayerController? controller;
    try {
      final fresh = await _refreshDownloadUrl(url) ?? url;
      if (!mounted) return null;
      controller = VideoPlayerController.networkUrl(_profilePlayerUri(fresh));
      await controller.initialize();
      return controller;
    } catch (_) {
      await controller?.dispose();
      return null;
    }
  }

  Future<void> _playNetworkInline(String url) async {
    if (url != _visibleHeroVideo()) return;
    if (_showPosterUntilPlay == url) {
      setState(() => _showPosterUntilPlay = null);
    }
    await _initInlineFromHero(play: true);
  }

  // Lokales Video im großen Player abspielen
  Future<void> _playLocalInline(File file) async {
    try {
      _inlineHero = null;
      await _inlineVideoController?.dispose();
      final controller = VideoPlayerController.file(file);
      await controller.initialize();
      await controller.setLooping(true);
      await controller.play();
      if (!mounted) return;
      setState(() => _inlineVideoController = controller);
    } catch (e) {
      if (!mounted) return;
      _showSystemSnack(
        context.read<LocalizationService>().t(
          'avatars.details.localVideoLoadFailed',
        ),
      );
    }
  }

  Future<File?> _downloadToTemp(String url, {String? suffix}) async {
    try {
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

  Future<void> _handleGenerateAvatar() async {
    if (_avatarData == null) return;
    if (_isGeneratingAvatar) return;
    setState(() => _isGeneratingAvatar = true);
    try {
      // Nur BitHuman verwenden
      final base = dotenv.env['BITHUMAN_BASE_URL']?.trim();
      if (base == null || base.isEmpty) {
        _showSystemSnack(
          context.read<LocalizationService>().t('training.failed'),
        );
        return;
      }

      // Bildquelle (BitHuman)
      File? imageFile;
      if ((_profileLocalPath ?? '').isNotEmpty) {
        final f = File(_profileLocalPath!);
        if (await f.exists()) imageFile = f;
      }
      imageFile ??= await _downloadToTemp(
        _profileImageUrl ?? _avatarData!.avatarImageUrl ?? '',
        suffix: '.png',
      );
      if (!mounted) return;
      if (imageFile == null) {
        _showSystemSnack(
          context.read<LocalizationService>().t('avatars.details.noImageFound'),
        );
        return;
      }

      // Audioquelle (BitHuman)
      File? audioFile;
      String? audioUrl = _activeAudioUrl;
      if ((audioUrl == null || audioUrl.isEmpty) &&
          _avatarData!.audioUrls.isNotEmpty) {
        audioUrl = _avatarData!.audioUrls.first;
      }
      if (audioUrl == null || audioUrl.isEmpty) {
        if (!mounted) return;
        _showSystemSnack(
          context.read<LocalizationService>().t(
            'avatars.details.noAudioSample',
          ),
        );
        return;
      }
      audioFile = await _downloadToTemp(audioUrl, suffix: '.mp3');
      if (!mounted) return;
      if (audioFile == null) {
        _showSystemSnack(
          context.read<LocalizationService>().t(
            'avatars.details.audioLoadFailed',
          ),
        );
        return;
      }

      final locSvc = context.read<LocalizationService>();
      await _showBlockingProgress<void>(
        title: locSvc.t('avatars.details.generatingAvatarTitle'),
        message: locSvc.t('avatars.details.processingImageAudio'),
        task: () async {
          // 1) Figure sicherstellen (nur wenn noch nicht vorhanden)
          String? figureId;
          String? modelHash;
          try {
            final bh =
                _avatarData?.training?['bithuman'] as Map<String, dynamic>?;
            figureId = (bh?['figureId'] as String?)?.trim();
            modelHash = (bh?['modelHash'] as String?)?.trim();
          } catch (_) {}
          if ((figureId == null || figureId.isEmpty) && imageFile != null) {
            final figUri = Uri.parse('$base/figure/create');
            final m = http.MultipartRequest('POST', figUri);
            m.files.add(
              await http.MultipartFile.fromPath('image', imageFile.path),
            );
            final fRes = await m.send();
            if (fRes.statusCode >= 200 && fRes.statusCode < 300) {
              final body = await fRes.stream.bytesToString();
              final data = jsonDecode(body) as Map<String, dynamic>;
              figureId = (data['figure_id'] as String?)?.trim();
              modelHash = (data['runtime_model_hash'] as String?)?.trim();
              // in Firestore speichern
              final tr = Map<String, dynamic>.from(_avatarData!.training ?? {});
              final bh = Map<String, dynamic>.from(tr['bithuman'] ?? {});
              if ((figureId ?? '').isNotEmpty) bh['figureId'] = figureId;
              if ((modelHash ?? '').isNotEmpty) bh['modelHash'] = modelHash;
              tr['bithuman'] = bh;
              final updated = _avatarData!.copyWith(
                training: tr,
                updatedAt: DateTime.now(),
                role: _role ?? _avatarData!.role,
              );
              final ok = await _avatarService.updateAvatar(
                updated,
                previous: _avatarData,
                fields: const {
                  'training.bithuman.figureId',
                  'training.bithuman.modelHash',
                },
              );
              if (ok) _applyAvatar(updated);
            } else {
              await fRes.stream.drain<void>();
              throw StateError(locSvc.t('training.failed'));
            }
          }

          final uri = Uri.parse('$base/generate-avatar');
          final req = http.MultipartRequest('POST', uri);
          req.files.add(
            await http.MultipartFile.fromPath('image', imageFile!.path),
          );
          req.files.add(
            await http.MultipartFile.fromPath('audio', audioFile!.path),
          );
          if ((figureId ?? '').isNotEmpty) req.fields['figure_id'] = figureId!;
          if ((modelHash ?? '').isNotEmpty) {
            req.fields['runtime_model_hash'] = modelHash!;
          }
          final streamed = await req.send();
          if (streamed.statusCode >= 200 && streamed.statusCode < 300) {
            final bytes = await streamed.stream.toBytes();
            final dir = await getTemporaryDirectory();
            final out = File(
              '${dir.path}/avatar_${DateTime.now().millisecondsSinceEpoch}.mp4',
            );
            await out.writeAsBytes(bytes, flush: true);
            // Sofort lokal anzeigen
            await _playLocalInline(out);
            // Hochladen
            final path =
                'avatars/${_avatarData!.id}/videos/${DateTime.now().millisecondsSinceEpoch}_gen.mp4';
            final url = await FirebaseStorageService.uploadVideo(
              out,
              customPath: path,
            );
            if (url != null) {
              setState(() {
                _videoUrls.insert(0, url);
              });
              // Sofort persistieren (Firestore aktualisieren)
              await _persistTextFileUrls();
            }
            if (!mounted) return;
            _showSystemSnack(
              context.read<LocalizationService>().t(
                'avatars.details.avatarVideoCreated',
              ),
            );
          } else {
            await streamed.stream.drain<void>();
            if (!mounted) return;
            _showSystemSnack(locSvc.t('training.failed'));
          }
        },
      );
    } catch (_) {
      if (!mounted) return;
      _showSystemSnack(
        context.read<LocalizationService>().t('training.failed'),
      );
    } finally {
      if (mounted) setState(() => _isGeneratingAvatar = false);
    }
  }

  Future<Uint8List?> _thumbnailForRemote(String url) {
    // 1) Sofort aus Memory-Cache bedienen → kein Flackern bei Rebuilds
    if (_videoThumbCache.containsKey(url)) {
      return Future.value(_videoThumbCache[url]);
    }

    // 2) Bereits laufendes Future wiederverwenden
    if (_videoThumbFutureCache.containsKey(url)) {
      return _videoThumbFutureCache[url]!;
    }

    // 3) Neues Future anlegen und cachen
    final future = _loadThumbnailForRemote(url);
    _videoThumbFutureCache[url] = future;
    return future;
  }

  Future<Uint8List?> _loadThumbnailForRemote(String url) async {
    try {
      if (_videoThumbCache.containsKey(url)) return _videoThumbCache[url];
      var effectiveUrl = url;
      var res = await http.get(Uri.parse(effectiveUrl));
      debugPrint('🎬 Response: ${res.statusCode}');
      if (res.statusCode != 200) {
        final fresh = await _refreshDownloadUrl(url);
        if (fresh != null) {
          effectiveUrl = fresh;
          res = await http.get(Uri.parse(effectiveUrl));
          debugPrint('🎬 Fresh Response: ${res.statusCode}');
          if (res.statusCode != 200) {
            // endgültig kein Thumbnail → einmalig als "kein Thumb" cachen
            _videoThumbCache[url] = Uint8List(0);
            return Uint8List(0);
          }
          // Cache frische URL direkt ablegen, damit Thumbs stabil sind
          final idx = _videoUrls.indexOf(url);
          if (idx >= 0) _videoUrls[idx] = fresh;
          // kein persist hier, damit UI flott bleibt; Persist passiert beim Speichern
        } else {
          debugPrint('🎬 Refresh failed');
          // einmalig markieren, dass es kein Thumbnail gibt
          _videoThumbCache[url] = Uint8List(0);
          return Uint8List(0);
        }
      }
      final tmp = await File(
        '${Directory.systemTemp.path}/thumb_${DateTime.now().microsecondsSinceEpoch}.mp4',
      ).create();
      try {
        await tmp.writeAsBytes(res.bodyBytes);
        final data = await vt.VideoThumbnail.thumbnailData(
          video: tmp.path,
          imageFormat: vt.ImageFormat.JPEG,
          maxWidth: 360,
          quality: 60,
        );
        _videoThumbCache[url] = data ?? Uint8List(0);
        return data;
      } finally {
        try {
          await tmp.delete();
        } on FileSystemException {
          debugPrint('Temporäre Videovorschau konnte nicht entfernt werden.');
        }
      }
    } catch (_) {
      // Fehler: einmalig als "kein Thumb" markieren
      _videoThumbCache[url] = Uint8List(0);
      return Uint8List(0);
    } finally {
      // Future-Cache bereinigen – Ergebnis liegt in _videoThumbCache
      _videoThumbFutureCache.remove(url);
    }
  }

  Future<void> _watchVideoThumb(String avatarId, String url) async {
    final initialPoster = _thumbUrlForMedia(url);
    final query = FirebaseFirestore.instance
        .collection('avatars')
        .doc(avatarId)
        .collection('videos')
        .where('url', isEqualTo: url)
        .limit(1);
    final snapshots = StreamIterator(query.snapshots());
    try {
      while (await snapshots.moveNext().timeout(
        const Duration(seconds: 45),
        onTimeout: () => false,
      )) {
        if (!mounted ||
            _avatarData?.id != avatarId ||
            !_videoUrls.contains(url) ||
            _thumbUrlForMedia(url) != initialPoster) {
          return;
        }
        final doc = snapshots.current.docs.firstOrNull;
        final thumb = doc?.data()['thumbUrl'];
        if (thumb is String && thumb.isNotEmpty) {
          setState(() => _mediaThumbUrls[ProfileMedia.key(url)] = thumb);
          return;
        }
      }
    } on FirebaseException {
      // The video player can display a frame even when no poster is available.
    } finally {
      await snapshots.cancel();
    }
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

  // _thumbnailForLocal ungenutzt entfernt
  // _bigMediaButton entfällt im neuen Layout

  Future<Uint8List?> _cropPreparedPortrait(Uint8List prepared) async {
    if (!mounted || (_guided && ModalRoute.of(context)?.isActive != true)) {
      return null;
    }
    final result = await showDialog<cyi.CropResult>(
      context: context,
      barrierDismissible: false,
      builder: (_) =>
          ProfileImageCropDialog(image: prepared, avatarId: _avatarData?.id),
    );
    if (result is cyi.CropFailure) throw result.cause;
    return result is cyi.CropSuccess ? result.croppedImage : null;
  }

  Future<void> _savePhotoWithPreview(
    Uint8List cropped,
    Uint8List cropSource,
    Future<String> Function(ValueChanged<double>) save,
  ) async {
    if (!_guided) {
      await withProfilePhotoUploadProgress(context, cropped, save);
      return;
    }
    final previous = _guidePhoto;
    setState(() {
      _guidePhoto = (bytes: cropped, cropSource: cropSource, url: null);
      _guidePhotoProgress = null;
      _foregroundProfileAction = null;
    });
    try {
      final url = await save((fraction) {
        if (mounted) setState(() => _guidePhotoProgress = fraction);
      });
      if (mounted) {
        setState(
          () =>
              _guidePhoto = (bytes: cropped, cropSource: cropSource, url: url),
        );
      }
    } catch (_) {
      if (mounted) setState(() => _guidePhoto = previous);
      rethrow;
    }
  }

  Future<String> _saveProfileUpload(
    String avatarId,
    String name, {
    required AvatarMediaType type,
    required MediaRights rights,
    Uint8List? bytes,
    File? file,
    Future<Digest>? clipDigest,
    _ProfileVideoUpload? localVideo,
    int? durationMs,
    bool convertHero = false,
    String? guidePhotoBefore,
    void Function(double)? onProgress,
  }) async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null ||
        uid != _avatarData?.userId ||
        (bytes == null && file == null)) {
      throw StateError('Upload source unavailable');
    }
    final size = bytes?.length ?? await file!.length();
    final digest = bytes != null
        ? await (clipDigest ?? GalleryMediaUpload.checksum(bytes))
        : await md5.bind(file!.openRead()).first;
    final checksum = base64Encode(digest.bytes);
    final recovery = GalleryUploadRecovery(avatarId: avatarId, ownerUid: uid);
    final fullProfileVideo = convertHero && !_guided;
    final pending = await recovery.pendingProfileFile(
      type,
      name,
      size,
      checksum,
      convertHero: convertHero,
      fullProfileVideo: fullProfileVideo,
      guidePhotoBefore: guidePhotoBefore,
    );
    final collection = MediaService().collection(avatarId, type);
    final upload =
        pending ??
        GalleryMediaUpload(
          avatarId: avatarId,
          type: type,
          originalName: name,
          createdAt: DateTime.now().millisecondsSinceEpoch,
          uniqueId: collection.doc().id,
          folder: collection.id,
          imageExtension: type == AvatarMediaType.image
              ? GalleryMediaUpload.croppedImageExtension(
                  bytes!,
                  p.extension(name),
                )
              : null,
        );
    final draft = AvatarMedia(
      id: upload.id,
      avatarId: avatarId,
      type: type,
      explicitContent: rights.explicitContent,
      url: '',
      createdAt: upload.createdAt,
      originalFileName: name,
      durationMs: durationMs,
      aspectRatio: type == AvatarMediaType.image ? 9 / 16 : null,
      isFree: true,
    );
    if (localVideo == null
        ? !mounted
        : currentOwnerLogin() != localVideo.owner) {
      throw StateError('Upload closed');
    }
    await recovery.reserve(
      upload,
      draft,
      size,
      checksum,
      rights: rights,
      profile: true,
      convertHero: convertHero,
      fullProfileVideo: fullProfileVideo,
      guidePhotoBefore: guidePhotoBefore,
    );
    final ref = FirebaseStorage.instance.ref(upload.storagePath);
    var transferred = false;
    if (pending != null) {
      try {
        if (!recovery.matchesObject(
          await ref.getMetadata(),
          upload,
          size,
          checksum,
          convertHero: convertHero,
        )) {
          throw StateError('Upload source changed');
        }
        transferred = true;
      } on FirebaseException catch (error) {
        if (error.code != 'object-not-found') rethrow;
      }
    }
    if (!transferred) {
      final metadata = SettableMetadata(
        contentType: type == AvatarMediaType.image
            ? GalleryMediaUpload.imageMime(upload.storagePath)
            : convertHero
            ? 'application/octet-stream'
            : FirebaseStorageService.videoContentType(name),
        customMetadata: {
          'mediaId': upload.id,
          'ownerUid': uid,
          'type': type.name,
          'originalFileName': name,
        },
      );
      final permit = await ref.reserveStorage(size, metadata);
      await FirebaseStorageService.finishUpload(
        bytes == null ? ref.putFile(file!, permit) : ref.putData(bytes, permit),
        onProgress,
        expectedBytes: size,
      );
    }
    final hero = convertHero ? await recovery.finishHeroMp4(upload) : null;
    if (type == AvatarMediaType.image) onProgress?.call(1.0);
    final media = AvatarMedia.fromMap({
      ...draft.toMap(),
      if (hero != null) 'durationMs': hero.durationMs,
      'url': hero?.url ?? await ref.getDownloadURL(),
    }, documentId: upload.id);
    if (localVideo != null) localVideo.publishingUrl = media.url;
    final published = await recovery.publish(
      upload,
      media,
      onProfileCommitted: (update) {
        if (localVideo != null && !_ownsUpload(localVideo)) return;
        if (mounted &&
            _avatarData?.id == avatarId &&
            _avatarData?.userId == uid &&
            currentOwnerLogin()?.uid == uid &&
            type == AvatarMediaType.video) {
          if (media.durationMs case final int ms) {
            _profileDurations[media.url] = ms;
          }
          // A background upload must never evict a blob open in the editor.
          if (kIsWeb &&
              !convertHero &&
              bytes != null &&
              (_clipPreviews.length < 2 || !_profileMediaBusy || _guided)) {
            _clipPreview(media.url).remember(media.url, bytes, 'video/mp4');
          }
        }
        _applyProfileMediaUpdate(avatarId, update);
      },
    );
    if (localVideo != null) {
      if (!_ownsUpload(localVideo)) throw StateError('Upload closed');
      if (localVideo.frame case final frame?) {
        _localFrames[published.url] = frame;
      }
      localVideo.published.complete(published);
    }
    _showPublishedProfileUpload(avatarId, published);
    if (!mounted || !_guided || ModalRoute.of(context)?.isActive != true) {
      return published.url;
    }
    if (type == AvatarMediaType.video) {
      await _setHeroVideo(published.url);
    }
    return published.url;
  }

  void _showPublishedProfileUpload(String avatarId, AvatarMedia media) {
    if (!mounted ||
        _avatarData?.id != avatarId ||
        _avatarData?.userId != FirebaseAuth.instance.currentUser?.uid)
      return;
    setState(() {
      _mediaOriginalNames[ProfileMedia.key(media.url)] =
          media.originalFileName ?? media.id;
      _mediaOriginalNamesLoaded = true;
    });
    if (media.type == AvatarMediaType.video) {
      if (media.durationMs case final int ms) _profileDurations[media.url] = ms;
      unawaited(_watchVideoThumb(avatarId, media.url));
    }
  }

  Future<void> _resumeProfileUploads(String avatarId) async {
    final login = currentOwnerLogin();
    if (login == null) return;
    bool current() =>
        mounted &&
        _avatarData?.id == avatarId &&
        _avatarData?.userId == login.uid &&
        currentOwnerLogin() == login;
    if (!current()) return;
    unawaited(VideoTrimService.resumeSourceCleanup(login));
    void showRecoveryError() {
      if (mounted && current()) {
        _showSystemSnack(
          context.read<LocalizationService>().t('gallery.recoveryError'),
        );
      }
    }

    try {
      final recovery = GalleryUploadRecovery(
        avatarId: avatarId,
        ownerUid: login.uid,
      );
      final files = await recovery.resume(
        profileOnly: true,
        onRecoveryError: showRecoveryError,
        onProfileCommitted: (update) {
          if (current()) _applyProfileMediaUpdate(avatarId, update);
        },
        onHeroStorageFull: () {
          if (!mounted || !current()) return;
          _showSystemSnack(
            context.read<LocalizationService>().t('storage.full'),
          );
        },
      );
      if (!current()) return;
      for (final media in files) {
        _showPublishedProfileUpload(avatarId, media);
      }
    } on StateError {
      if (mounted && current()) {
        _showSystemSnack(
          context.read<LocalizationService>().t('errorUploadFailed'),
        );
      }
    } on FirebaseException {
      // The reservation remains available on the next connected visit.
      showRecoveryError();
    }
  }

  void _reportProfileUploads(int saved, List<String> failed) {
    if (!mounted || (_guided && failed.isEmpty)) return;
    final loc = context.read<LocalizationService>();
    final lines = [
      if (saved > 0) "${loc.t('avatars.details.savedTitle')} ($saved)",
      if (failed.isNotEmpty)
        "${loc.t('errorUploadFailed')} · ${failed.join(', ')}",
    ];
    if (lines.isNotEmpty) {
      ScaffoldMessenger.of(context).clearSnackBars();
      _showSystemSnack(lines.join('\n'));
    }
  }

  Future<FilePickerResult?> _pickProfileFiles(
    FileType type, {
    List<String>? allowedExtensions,
  }) {
    if (_guided && kIsWeb) {
      return web.pickGuideFile(type, allowedExtensions: allowedExtensions);
    }
    return FilePicker.platform.pickFiles(
      type: type,
      allowedExtensions: allowedExtensions,
      allowMultiple: !_guided,
      withData: kIsWeb && type != FileType.video,
      withReadStream: kIsWeb && type == FileType.video,
    );
  }

  Future<void> _onAddImages() async {
    final avatarId = _avatarData!.id;
    final guidePhotoBefore = _guided
        ? ProfileMedia.key(_avatarData!.setupPhotoUrl ?? '')
        : null;
    final List<XFile> files;
    if (kIsWeb) {
      final picked = await _pickProfileFiles(FileType.image);
      files = picked?.xFiles ?? [];
    } else {
      final source = Platform.isMacOS || Platform.isWindows || Platform.isLinux
          ? ImageSource.gallery
          : await _chooseSource(
              context.read<LocalizationService>().t(
                'avatars.details.chooseImageSourceTitle',
              ),
            );
      if (source == null) return;
      if (source == ImageSource.camera || _guided) {
        final file = await _picker.pickImage(
          source: source,
          maxHeight: 2048,
          maxWidth: 2048,
          imageQuality: 90,
        );
        files = [?file];
      } else {
        files = await _picker.pickMultiImage(
          maxWidth: 2048,
          maxHeight: 2048,
          imageQuality: 90,
        );
      }
    }
    if (files.isEmpty || !await _canContinueProfileAction()) return;
    int saved = 0;
    final failed = <String>[];
    for (final file in files) {
      if (!mounted) break;
      if (_visibleImages.length >= ProfileMedia.imageLimit) {
        failed.add('${file.name} (max. ${ProfileMedia.imageLimit})');
        continue;
      }
      try {
        final cropSource = await ProfileImageCropDialog.prepareForCrop(
          await file.readAsBytes(),
        );
        final cropped = await _cropPreparedPortrait(cropSource);
        if (cropped == null || !mounted) continue;
        final rights = await MediaRights.ask(
          context,
          file.name,
          paid: false,
          forUpload: true,
        );
        if (rights == null || !mounted) continue;
        Future<String> save(ValueChanged<double> onProgress) =>
            _saveProfileUpload(
              avatarId,
              file.name,
              type: AvatarMediaType.image,
              rights: rights,
              bytes: cropped,
              guidePhotoBefore: guidePhotoBefore,
              onProgress: onProgress,
            );
        await _savePhotoWithPreview(cropped, cropSource, save);
        saved++;
      } catch (error) {
        failed.add('${file.name} ($error)');
      }
    }
    _reportProfileUploads(saved, failed);
  }

  Future<void> _onAddVideos() async {
    final avatarId = _avatarData!.id;
    final login = currentOwnerLogin();
    if (login == null || _avatarData?.userId != login.uid) return;
    final loc = context.read<LocalizationService>();
    final mobile = !kIsWeb && (Platform.isAndroid || Platform.isIOS);
    final source = mobile
        ? await _chooseSource(loc.t('avatars.details.uploadVideosTitle'))
        : ImageSource.gallery;
    if (source == null) return;
    final List<PlatformFile> files;
    if (source == ImageSource.camera) {
      final file = await _picker.pickVideo(
        source: source,
        maxDuration: const Duration(minutes: 5),
      );
      if (file == null) return;
      files = [
        PlatformFile(
          name: file.name,
          path: file.path,
          size: await file.length(),
        ),
      ];
    } else {
      final picked = await _pickProfileFiles(FileType.video);
      files = picked?.files ?? [];
    }
    if (files.isEmpty || !await _canContinueProfileAction()) return;
    final failed = <String>[];
    final accepted = <PlatformFile>[];
    for (final file in files) {
      if (_guided && !ProfileMedia.acceptsGuideVideo(file.size)) {
        failed.add('${file.name} (≤ 50 MB)');
      } else if (file.size >= ProfileMedia.storageLimitBytes) {
        failed.add('${file.name} (< 50 MiB)');
      } else {
        accepted.add(file);
      }
    }
    int saved = 0;
    bool current() =>
        mounted &&
        currentOwnerLogin() == login &&
        _avatarData?.id == avatarId &&
        _avatarData?.userId == login.uid;
    unawaited(_inlineVideoController?.pause());
    final pending = <Future<void>>[];
    for (final file in accepted) {
      if (!current() || !mounted || ModalRoute.of(context)?.isCurrent != true) {
        break;
      }
      try {
        MediaRights? trimRights;
        final clip = await showDialog<ProfileVideoClip>(
          context: context,
          barrierDismissible: false,
          builder: (_) => ProfileVideoClipDialog.picked(
            file,
            setup: _guided,
            authorizeTrim: (dialog) async {
              if (!current()) return null;
              if (trimRights != null) return trimRights;
              final rights = await MediaRights.ask(
                dialog,
                file.name,
                paid: false,
                forUpload: true,
              );
              if (!current() || !dialog.mounted) return null;
              return trimRights = rights;
            },
          ),
        );
        if (clip == null) continue;
        if (!await _canContinueProfileAction() || !current() || !mounted) break;
        final durationMs = clip.endMs - clip.startMs;
        if (!ProfileVideoExport.acceptsDuration(durationMs)) {
          throw const FormatException('Hero video');
        }
        // A server cut already obtained consent for this source. Only the
        // resulting MP4 enters the profile upload and recovery queue.
        final bytes = clip.bytes;
        final digest = bytes == null
            ? null
            : GalleryMediaUpload.checksum(bytes);
        final native = !kIsWeb && clip.wholeVideo && bytes == null
            ? File(file.path!)
            : null;
        final header =
            bytes ??
            Uint8List.fromList(
              await native!.openRead(0, file.size.clamp(0, 65536)).first,
            );
        if (!current() || !mounted) break;
        final convertHero = !ProfileVideoExport.isMp4(header);
        final name = p.setExtension(clip.name!, '.mp4');
        final local = _guided
            ? null
            : _ProfileVideoUpload(avatarId, login, name);
        if (local != null) {
          unawaited(
            _prepareVideoTile(
              local,
              bytes,
              native,
              FirebaseStorageService.videoContentType(clip.name!),
            ),
          );
        }
        final MediaRights? rights;
        try {
          rights =
              trimRights ??
              await MediaRights.ask(
                context,
                clip.name!,
                paid: false,
                forUpload: true,
                // The outgoing modal barrier must not swallow a tap on the new tile.
                animationStyle: _guided
                    ? null
                    : const AnimationStyle(reverseDuration: Duration.zero),
              );
        } catch (_) {
          local?.close();
          rethrow;
        }
        if (rights == null ||
            !await _canContinueProfileAction() ||
            !current()) {
          local?.close();
          continue;
        }
        Future<String> save(ValueChanged<double> onProgress) =>
            _saveProfileUpload(
              avatarId,
              name,
              type: AvatarMediaType.video,
              convertHero: convertHero,
              rights: rights!,
              bytes: bytes,
              file: native,
              clipDigest: digest,
              localVideo: local,
              durationMs: durationMs,
              onProgress: onProgress,
            );
        if (local == null) {
          final url = await _saveGuideVideo(name, save);
          saved++;
          if (current()) {
            await _chooseGuideVideoPoster(
              url,
              bytes: convertHero ? null : bytes,
            );
          }
        } else {
          final action = _foregroundProfileAction;
          pending.add(
            _enqueueVideo(local, save).then<void>(
              (_) async {
                saved++;
                if (accepted.length != 1 || local.editing) return;
                final media = await local.published.future;
                if (media == null ||
                    !current() ||
                    !_videoCurrent(media.url) ||
                    _mediaTab != 'videos' ||
                    !identical(_lastProfileAction, action) ||
                    _profileMediaBusy) {
                  return;
                }
                await _runProfileAction(
                  () => _chooseGuideVideoPoster(
                    media.url,
                    bytes: convertHero ? null : bytes,
                  ),
                );
              },
              onError: (Object error) {
                failed.add('${file.name} ($error)');
              },
            ),
          );
        }
      } catch (error) {
        if (_guided) rethrow;
        failed.add('${file.name} ($error)');
      }
    }
    if (pending.isNotEmpty) {
      // End the foreground action now. A late save must not release the
      // lock belonging to the next click or keep the editor waiting.
      unawaited(
        Future.wait(pending).then((_) {
          if (current()) _reportProfileUploads(saved, failed);
        }),
      );
      return;
    }
    if (current()) _reportProfileUploads(saved, failed);
  }

  Future<String> _saveGuideVideo(
    String name,
    Future<String> Function(ValueChanged<double>) save,
  ) async {
    final loc = context.read<LocalizationService>();
    final progress = ValueNotifier<double>(0);
    try {
      final result = await _showBlockingProgress<String>(
        showInGuide: true,
        title: loc.t('avatars.details.uploadVideosTitle'),
        message: loc.t(
          'avatars.details.fileSavingMessage',
          params: {'name': name},
        ),
        progress: progress,
        task: () => save((part) => progress.value = part),
      );
      if (result == null) throw StateError('Upload closed');
      return result;
    } finally {
      progress.dispose();
    }
  }

  bool _ownsUpload(_ProfileVideoUpload job) =>
      mounted &&
      _avatarData?.id == job.avatarId &&
      _avatarData?.userId == job.owner.uid &&
      currentOwnerLogin() == job.owner;

  Future<void> _prepareVideoTile(
    _ProfileVideoUpload job,
    Uint8List? bytes,
    File? file,
    String mime,
  ) async {
    await job.prepare(bytes, file, mime);
    if (!mounted || !_ownsUpload(job) || job.frame == null) return;
    unawaited(precacheImage(MemoryImage(job.frame!), context));
    if (_uploads.containsValue(job)) setState(() {});
  }

  // Show every accepted file immediately. Only the storage writes are queued.
  Future<void> _enqueueVideo(
    _ProfileVideoUpload job,
    Future<String> Function(ValueChanged<double>) save,
  ) async {
    final key = 'local-video:${_nextUpload++}';
    setState(() {
      _selectedRemoteVideos.clear();
      _selectedLocalVideos.clear();
      _uploads[key] = job;
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_ownsUpload(job) && _videoScroll.hasClients) {
        _videoScroll.jumpTo(_videoScroll.position.maxScrollExtent);
      }
    });
    final previous = _uploadTail;
    final done = Completer<void>();
    _uploadTail = done.future;
    try {
      await previous;
      if (currentOwnerLogin() != job.owner) throw StateError('Upload closed');
      final url = await save(
        (part) => job.progress.value = (part * 100).floor(),
      );
      if (_ownsUpload(job) && _videoUrls.contains(url)) {
        _uploadedTileKeys[url] = key;
      }
    } finally {
      done.complete();
      if (!job.published.isCompleted) job.published.complete(null);
      if (mounted) setState(() => _uploads.remove(key));
      job.close();
    }
  }

  Future<void> _editUploadingVideo(_ProfileVideoUpload job) async {
    if (!_ownsUpload(job) || job.editing) return;
    final action = _foregroundProfileAction;
    job.editing = true;
    unawaited(_inlineVideoController?.pause());
    try {
      final clip = await showDialog<ProfileVideoClip>(
        context: context,
        barrierDismissible: false,
        builder: (_) => ProfileVideoClipDialog.stored(
          null,
          localPath: job.source,
          setup: false,
        ),
      );
      if (clip == null || !_ownsUpload(job)) return;
      if (identical(_foregroundProfileAction, action)) {
        setState(() => _foregroundProfileAction = null);
      }
      final media = await job.published.future;
      if (media == null || !_ownsUpload(job) || !_videoCurrent(media.url)) {
        return;
      }
      if (clip.wholeVideo) {
        if (identical(_lastProfileAction, action) && _mediaTab == 'videos') {
          _foregroundProfileAction = action;
          await _chooseGuideVideoPoster(media.url);
        }
      } else {
        await _trimProfileVideo(
          media.url,
          selectAfterTrim: false,
          clip: clip,
          expectedDocumentId: media.documentId,
          editAction: action,
        );
      }
    } finally {
      job.editing = false;
      if (job.published.isCompleted) job.close();
    }
  }

  Widget _videoSavingStatus(
    BuildContext dialogContext,
    ProfileVideoSave saving,
  ) {
    final loc = dialogContext.watch<LocalizationService>();
    return Dialog(
      insetPadding: const EdgeInsets.all(14),
      child: SingleChildScrollView(
        primary: false,
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
        child: ValueListenableBuilder<int?>(
          valueListenable: saving.progress,
          builder: (_, percent, preview) {
            // The upload can finish before Firestore confirms the new clip.
            final value = percent?.clamp(0, 99);
            final title = loc.t(
              percent == null || percent < 60
                  ? 'avatars.details.trimmingVideo'
                  : 'avatars.details.savingData',
            );
            return Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    ?preview,
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              Expanded(
                                child: Text(
                                  title,
                                  style: const TextStyle(
                                    color: Colors.white,
                                    fontSize: 16,
                                    fontWeight: FontWeight.w700,
                                  ),
                                ),
                              ),
                              if (value != null)
                                Padding(
                                  padding: const EdgeInsetsDirectional.only(
                                    start: 8,
                                  ),
                                  child: Text(
                                    '$value %',
                                    style: const TextStyle(
                                      color: AppColors.lightBlue,
                                      fontSize: 21,
                                      fontWeight: FontWeight.w800,
                                    ),
                                  ),
                                ),
                            ],
                          ),
                          if (_videoSaves.length > 1)
                            Text(
                              saving.name,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                            ),
                          const SizedBox(height: 8),
                          LinearProgressIndicator(
                            value: value == null ? null : value / 100,
                            semanticsLabel: title,
                            minHeight: 8,
                            borderRadius: BorderRadius.circular(4),
                            backgroundColor: Colors.white24,
                            color: AppColors.magenta,
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
                Row(
                  children: [
                    Expanded(
                      child: Padding(
                        padding: const EdgeInsets.symmetric(vertical: 8),
                        child: Text(
                          loc.t('avatars.details.posterAfterTrim'),
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 13,
                          ),
                        ),
                      ),
                    ),
                    if (percent != 100)
                      TextButton(
                        onPressed: saving.cancel,
                        style: TextButton.styleFrom(
                          foregroundColor: AppColors.lightBlue,
                        ),
                        child: Text(loc.t('buttons.cancel')),
                      ),
                  ],
                ),
              ],
            );
          },
          child: saving.frame == null
              ? null
              : FutureBuilder<Uint8List?>(
                  future: saving.frame,
                  builder: (_, snapshot) => snapshot.data == null
                      ? const SizedBox.shrink()
                      : Padding(
                          padding: const EdgeInsetsDirectional.only(end: 10),
                          child: Image.memory(
                            snapshot.data!,
                            width: 36,
                            height: 64,
                            fit: BoxFit.cover,
                          ),
                        ),
                ),
        ),
      ),
    );
  }

  Future<void> _onAddTexts() async {
    if (_isSaving) return;
    final avatar = _avatarData;
    final result = await FilePicker.platform.pickFiles(
      type: FileType.custom,
      allowedExtensions: ['txt', 'md', 'rtf'],
      allowMultiple: true,
      withData: kIsWeb,
    );
    if (result != null &&
        mounted &&
        !_isSaving &&
        avatar != null &&
        avatar.id == _avatarData?.id &&
        avatar.userId == FirebaseAuth.instance.currentUser?.uid) {
      setState(() {
        _newTextFiles.addAll(result.xFiles);
        _updateDirty();
      });
    }
  }

  Future<void> _onAddAudio() async {
    final locSvc = context.read<LocalizationService>();
    final login = currentOwnerLogin();
    final avatar = _avatarData;
    if (login == null || avatar == null || login.uid != avatar.userId) return;
    final result = await _pickProfileFiles(
      FileType.custom,
      allowedExtensions: FirebaseStorageService.voiceSampleExtensions,
    );
    if (result != null && mounted && _avatarData != null) {
      if (result.files.isEmpty || !await _canContinueProfileAction()) return;
      if (currentOwnerLogin() != login || _avatarData?.id != avatar.id) return;
      final select = _guided;
      final List<String> uploaded = [];
      final progress = ValueNotifier<double>(0.0);
      if (_guided) {
        setState(() {
          _guideAudioUpload = (
            name: result.files.first.name,
            progress: progress,
          );
          _foregroundProfileAction = null;
        });
      }
      try {
        await _showBlockingProgress<void>(
          title: locSvc.t('avatars.details.uploadAudioTitle'),
          message: result.files.length == 1
              ? locSvc.t(
                  'avatars.details.fileSavingMessage',
                  params: {'name': result.files.first.name},
                )
              : locSvc.t(
                  'avatars.details.filesSavingMessage',
                  params: {'count': '${result.files.length}'},
                ),
          progress: progress,
          task: () async {
            for (int i = 0; i < result.files.length; i++) {
              final url = await _saveVoiceSample(
                avatar,
                login,
                result.files[i],
                select: select,
                onProgress: (v) =>
                    progress.value = (i + v) / result.files.length,
              );
              uploaded.add(url);
            }
          },
        );
      } catch (_) {
        if (mounted && currentOwnerLogin() == login) {
          _showSystemSnack(locSvc.t('errorUploadFailed'));
        }
        return;
      } finally {
        if (mounted && _guided) setState(() => _guideAudioUpload = null);
        progress.dispose();
      }
      if (!mounted || _guided) return;
      if (uploaded.isNotEmpty) {
        _showSystemSnack(
          uploaded.length == 1
              ? locSvc.t('avatars.details.audioUploadedSingle')
              : locSvc.t(
                  'avatars.details.audioUploadedMulti',
                  params: {'count': '${uploaded.length}'},
                ),
        );
      }
    }
  }

  Future<ImageSource?> _chooseSource(String title) async {
    return await showModalBottomSheet<ImageSource>(
      context: context,
      builder: (ctx) => SafeArea(
        child: Wrap(
          children: [
            ListTile(
              leading: const Icon(Icons.photo_library),
              title: Text(
                context.read<LocalizationService>().t(
                  'avatars.details.galleryTitle',
                ),
              ),
              onTap: () => Navigator.pop(ctx, ImageSource.gallery),
            ),
            ListTile(
              leading: const Icon(Icons.photo_camera),
              title: Text(
                context.read<LocalizationService>().t(
                  'avatars.details.cameraTitle',
                ),
              ),
              onTap: () => Navigator.pop(ctx, ImageSource.camera),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildInputFields() {
    final loc = context.watch<LocalizationService>();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        // Vorname (Pflichtfeld) + isPublic Toggle
        Row(
          children: [
            Expanded(
              child: CustomTextField(
                label: context.read<LocalizationService>().t(
                  'avatars.details.firstNameLabel',
                ),
                controller: _firstNameController,
                hintText: context.read<LocalizationService>().t(
                  'avatars.details.firstNameHint',
                ),
                validator: (value) {
                  if (value == null || value.isEmpty) {
                    return context.read<LocalizationService>().t(
                      'avatars.details.firstNameRequired',
                    );
                  }
                  return null;
                },
                onChanged: (_) => _updateDirty(),
              ),
            ),
            const SizedBox(width: 8),
            // firstNamePublic Toggle
            Tooltip(
              message: (_avatarData?.firstNamePublic ?? false)
                  ? loc.t('avatars.details.shownInChat')
                  : loc.t('avatars.details.hiddenInChat'),
              child: GestureDetector(
                onTap: () async {
                  final previous = _avatarData;
                  if (previous == null ||
                      !_pendingProfileFields.add('firstNamePublic'))
                    return;
                  final newValue = !(previous.firstNamePublic ?? false);
                  if (_avatarData != null) {
                    setState(() {
                      _avatarData = _avatarData!.copyWith(
                        firstNamePublic: newValue,
                      );
                    });

                    // Sofort speichern
                    final pending = _avatarData!;
                    final success = await _avatarService.updateAvatar(
                      pending,
                      fields: const {'firstNamePublic'},
                    );
                    _pendingProfileFields.remove('firstNamePublic');
                    if (!mounted ||
                        _avatarData?.id != pending.id ||
                        _avatarData?.userId != pending.userId ||
                        _avatarData?.firstNamePublic != newValue)
                      return;
                    if (!success) {
                      setState(
                        () => _avatarData = _avatarData!.copyWith(
                          firstNamePublic: previous.firstNamePublic ?? false,
                        ),
                      );
                      _showSystemSnack(
                        context.read<LocalizationService>().t(
                          'avatars.details.saveFailed',
                        ),
                      );
                      return;
                    }
                    if (success && mounted) {
                      ScaffoldMessenger.of(context).showSnackBar(
                        SnackBar(
                          backgroundColor: Colors.white,
                          content: ShaderMask(
                            blendMode: BlendMode.srcIn,
                            shaderCallback: (bounds) => Theme.of(context)
                                .extension<AppGradients>()!
                                .magentaBlue
                                .createShader(bounds),
                            child: Text(
                              newValue
                                  ? '✓ Vorname wird im Chat angezeigt'
                                  : '✓ Vorname wird nicht im Chat angezeigt',
                              style: const TextStyle(color: Colors.white),
                            ),
                          ),
                          duration: const Duration(seconds: 2),
                        ),
                      );
                    }
                  }
                },
                child: Container(
                  width: 48,
                  height: 48,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    gradient: (_avatarData?.firstNamePublic ?? false)
                        ? const LinearGradient(
                            colors: [
                              Color(0xFFE91E63),
                              AppColors.lightBlue,
                              Color(0xFF00E5FF),
                            ],
                          )
                        : null,
                    color: (_avatarData?.firstNamePublic ?? false)
                        ? null
                        : Colors.white.withValues(alpha: 0.1),
                    border: Border.all(
                      color: Colors.white.withValues(alpha: 0.3),
                      width: 1,
                    ),
                  ),
                  child: Icon(
                    (_avatarData?.firstNamePublic ?? false)
                        ? Icons.visibility
                        : Icons.visibility_off,
                    size: 24,
                    color: Colors.white,
                  ),
                ),
              ),
            ),
          ],
        ),

        const SizedBox(height: 12),

        // Spitzname (optional) + nicknamePublic Toggle
        Row(
          children: [
            Expanded(
              child: CustomTextField(
                label: context.read<LocalizationService>().t(
                  'avatars.details.nicknameLabel',
                ),
                controller: _nicknameController,
                hintText: context.read<LocalizationService>().t(
                  'avatars.details.nicknameHint',
                ),
                onChanged: (_) => _updateDirty(),
              ),
            ),
            const SizedBox(width: 8),
            // nicknamePublic Toggle
            Tooltip(
              message: (_avatarData?.nicknamePublic ?? false)
                  ? loc.t('avatars.details.shownInChat')
                  : loc.t('avatars.details.hiddenInChat'),
              child: GestureDetector(
                onTap: () async {
                  final previous = _avatarData;
                  if (previous == null ||
                      !_pendingProfileFields.add('nicknamePublic'))
                    return;
                  final newValue = !(previous.nicknamePublic ?? false);
                  if (_avatarData != null) {
                    setState(() {
                      _avatarData = _avatarData!.copyWith(
                        nicknamePublic: newValue,
                      );
                    });

                    // Sofort speichern
                    final pending = _avatarData!;
                    final success = await _avatarService.updateAvatar(
                      pending,
                      fields: const {'nicknamePublic'},
                    );
                    _pendingProfileFields.remove('nicknamePublic');
                    if (!mounted ||
                        _avatarData?.id != pending.id ||
                        _avatarData?.userId != pending.userId ||
                        _avatarData?.nicknamePublic != newValue)
                      return;
                    if (!success) {
                      setState(
                        () => _avatarData = _avatarData!.copyWith(
                          nicknamePublic: previous.nicknamePublic ?? false,
                        ),
                      );
                      _showSystemSnack(
                        context.read<LocalizationService>().t(
                          'avatars.details.saveFailed',
                        ),
                      );
                      return;
                    }
                    if (success && mounted) {
                      ScaffoldMessenger.of(context).showSnackBar(
                        SnackBar(
                          backgroundColor: Colors.white,
                          content: ShaderMask(
                            blendMode: BlendMode.srcIn,
                            shaderCallback: (bounds) => Theme.of(context)
                                .extension<AppGradients>()!
                                .magentaBlue
                                .createShader(bounds),
                            child: Text(
                              newValue
                                  ? '✓ Nickname wird im Chat angezeigt'
                                  : '✓ Nickname wird nicht im Chat angezeigt',
                              style: const TextStyle(color: Colors.white),
                            ),
                          ),
                          duration: const Duration(seconds: 2),
                        ),
                      );
                    }
                  }
                },
                child: Container(
                  width: 48,
                  height: 48,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    gradient: (_avatarData?.nicknamePublic ?? false)
                        ? const LinearGradient(
                            colors: [
                              Color(0xFFE91E63),
                              AppColors.lightBlue,
                              Color(0xFF00E5FF),
                            ],
                          )
                        : null,
                    color: (_avatarData?.nicknamePublic ?? false)
                        ? null
                        : Colors.white.withValues(alpha: 0.1),
                    border: Border.all(
                      color: Colors.white.withValues(alpha: 0.3),
                      width: 1,
                    ),
                  ),
                  child: Icon(
                    (_avatarData?.nicknamePublic ?? false)
                        ? Icons.visibility
                        : Icons.visibility_off,
                    size: 24,
                    color: Colors.white,
                  ),
                ),
              ),
            ),
          ],
        ),

        const SizedBox(height: 12),

        // Nachname (optional) + lastNamePublic Toggle
        Row(
          children: [
            Expanded(
              child: CustomTextField(
                label: context.read<LocalizationService>().t(
                  'avatars.details.lastNameLabel',
                ),
                controller: _lastNameController,
                hintText: context.read<LocalizationService>().t(
                  'avatars.details.lastNameHint',
                ),
                onChanged: (_) => _updateDirty(),
              ),
            ),
            const SizedBox(width: 8),
            // lastNamePublic Toggle
            Tooltip(
              message: (_avatarData?.lastNamePublic ?? false)
                  ? loc.t('avatars.details.shownInChat')
                  : loc.t('avatars.details.hiddenInChat'),
              child: GestureDetector(
                onTap: () async {
                  final previous = _avatarData;
                  if (previous == null ||
                      !_pendingProfileFields.add('lastNamePublic'))
                    return;
                  final newValue = !(previous.lastNamePublic ?? false);
                  if (_avatarData != null) {
                    setState(() {
                      _avatarData = _avatarData!.copyWith(
                        lastNamePublic: newValue,
                      );
                    });

                    // Sofort speichern
                    final pending = _avatarData!;
                    final success = await _avatarService.updateAvatar(
                      pending,
                      fields: const {'lastNamePublic'},
                    );
                    _pendingProfileFields.remove('lastNamePublic');
                    if (!mounted ||
                        _avatarData?.id != pending.id ||
                        _avatarData?.userId != pending.userId ||
                        _avatarData?.lastNamePublic != newValue)
                      return;
                    if (!success) {
                      setState(
                        () => _avatarData = _avatarData!.copyWith(
                          lastNamePublic: previous.lastNamePublic ?? false,
                        ),
                      );
                      _showSystemSnack(
                        context.read<LocalizationService>().t(
                          'avatars.details.saveFailed',
                        ),
                      );
                      return;
                    }
                    if (success && mounted) {
                      ScaffoldMessenger.of(context).showSnackBar(
                        SnackBar(
                          backgroundColor: Colors.white,
                          content: ShaderMask(
                            blendMode: BlendMode.srcIn,
                            shaderCallback: (bounds) => Theme.of(context)
                                .extension<AppGradients>()!
                                .magentaBlue
                                .createShader(bounds),
                            child: Text(
                              newValue
                                  ? '✓ Nachname wird im Chat angezeigt'
                                  : '✓ Nachname wird nicht im Chat angezeigt',
                              style: const TextStyle(color: Colors.white),
                            ),
                          ),
                          duration: const Duration(seconds: 2),
                        ),
                      );
                    }
                  }
                },
                child: Container(
                  width: 48,
                  height: 48,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    gradient: (_avatarData?.lastNamePublic ?? false)
                        ? const LinearGradient(
                            colors: [
                              Color(0xFFE91E63),
                              AppColors.lightBlue,
                              Color(0xFF00E5FF),
                            ],
                          )
                        : null,
                    color: (_avatarData?.lastNamePublic ?? false)
                        ? null
                        : Colors.white.withValues(alpha: 0.1),
                    border: Border.all(
                      color: Colors.white.withValues(alpha: 0.3),
                      width: 1,
                    ),
                  ),
                  child: Icon(
                    (_avatarData?.lastNamePublic ?? false)
                        ? Icons.visibility
                        : Icons.visibility_off,
                    size: 24,
                    color: Colors.white,
                  ),
                ),
              ),
            ),
          ],
        ),

        const SizedBox(height: 12),

        // Adresse - immer sichtbar
        Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: _regionEditing
              ? [
                  CustomTextField(
                    label: context.read<LocalizationService>().t(
                      'regionSearchLabel',
                    ),
                    controller: _regionInputController,
                    hintText: context.read<LocalizationService>().t(
                      'regionSearchHint',
                    ),
                    onChanged: (_) => setState(() {}),
                  ),
                  const SizedBox(height: 12),
                  _buildCountryDropdown(),
                  const SizedBox(height: 8),
                  Align(
                    alignment: Alignment.centerRight,
                    child: TextButton(
                      onPressed: _regionCanApply
                          ? _confirmRegionSelection
                          : null,
                      style: TextButton.styleFrom(
                        foregroundColor: AppColors.magenta, // GMBC
                      ),
                      child: Text(
                        context.read<LocalizationService>().t(
                          'regionApplyLink',
                        ),
                        style: TextStyle(
                          color: _regionCanApply
                              ? AppColors
                                    .magenta // GMBC
                              : Colors.white24,
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(height: 4),
                  Align(
                    alignment: Alignment.centerLeft,
                    child: Text(
                      context.read<LocalizationService>().t('regionHint'),
                      style: const TextStyle(
                        color: Colors.white54,
                        fontSize: 12,
                      ),
                    ),
                  ),
                  // Alte Adresse NICHT anzeigen im Editing-Modus
                ]
              : [
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.symmetric(
                      horizontal: 16,
                      vertical: 12,
                    ),
                    decoration: BoxDecoration(
                      color: Colors.white.withValues(alpha: 0.06),
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: Colors.white24),
                    ),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(
                            (_cityController.text.trim().isEmpty &&
                                    _postalCodeController.text.trim().isEmpty &&
                                    _countryController.text.trim().isEmpty)
                                ? loc.t('profile.address')
                                : _buildRegionSummary(),
                            style: TextStyle(
                              color:
                                  (_cityController.text.trim().isEmpty &&
                                      _postalCodeController.text
                                          .trim()
                                          .isEmpty &&
                                      _countryController.text.trim().isEmpty)
                                  ? Colors.white38
                                  : Colors.white,
                              fontSize: 14,
                            ),
                          ),
                        ),
                        IconButton(
                          icon: const Icon(Icons.edit, color: Colors.white70),
                          tooltip: context.read<LocalizationService>().t(
                            'regionEditTooltip',
                          ),
                          onPressed: () {
                            setState(() {
                              _regionEditing = true;
                              // Vorauswahl: Gespeicherte Werte in Input-Feld laden
                              final parts = <String>[];
                              if (_postalCodeController.text
                                  .trim()
                                  .isNotEmpty) {
                                parts.add(_postalCodeController.text.trim());
                              }
                              if (_cityController.text.trim().isNotEmpty) {
                                parts.add(_cityController.text.trim());
                              }
                              _regionInputController.text = parts.join(', ');
                              // Land bleibt in _countryController
                            });
                          },
                        ),
                      ],
                    ),
                  ),
                ],
        ),

        const SizedBox(height: 16),

        // Geburtsdatum (optional)
        CustomDateField(
          label: context.read<LocalizationService>().t(
            'avatars.details.birthDateLabel',
          ),
          selectedDate: _birthDate,
          onDateSelected: (date) {
            setState(() {
              _birthDate = date;
              _birthDateController.text = date != null
                  ? '${date.day}.${date.month}.${date.year}'
                  : '';
              _calculateAge();
            });
            _updateDirty();
          },
          lastDate: DateTime.now(),
          allowClear: true,
        ),

        const SizedBox(height: 16),

        // Sterbedatum (optional)
        CustomDateField(
          label: context.read<LocalizationService>().t(
            'avatars.details.deathDateLabel',
          ),
          selectedDate: _deathDate,
          onDateSelected: (date) {
            setState(() {
              _deathDate = date;
              _deathDateController.text = date != null
                  ? '${date.day}.${date.month}.${date.year}'
                  : '';
              _calculateAge();
            });
            _updateDirty();
          },
          firstDate: _birthDate,
          lastDate: DateTime.now(),
          allowClear: true,
        ),

        const SizedBox(height: 16),

        // Berechnetes Alter anzeigen
        if (_calculatedAge != null) _buildAgeDisplay(),
      ],
    );
  }

  Widget _buildPersonDataTile() {
    return PersonDataExpansionTile(
      inputFieldsWidget: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _buildInputFields(),
          const SizedBox(height: 12),
          _buildDeleteAvatarTile(),
        ],
      ),
      onSavePersonData: () {
        setState(() => _personDataDirty = false);
        _saveAvatarDetails();
      },
      showSaveButton: _personDataDirty,
    );
  }

  Widget _buildDeleteAvatarTile() {
    final t = context.watch<LocalizationService>().t;
    return Theme(
      data: Theme.of(context).copyWith(
        dividerColor: Colors.white24,
        listTileTheme: const ListTileThemeData(iconColor: AppColors.magenta),
      ),
      child: ExpansionTile(
        initiallyExpanded: false,
        leading: const Icon(Icons.delete_forever, color: Colors.red),
        title: Text(
          t('avatars.deleteTitle'),
          style: const TextStyle(color: Colors.red),
        ),
        subtitle: Text(
          t('avatars.deleteSummary'),
          style: const TextStyle(color: Colors.white70),
        ),
        children: [
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
            child: Align(
              alignment: Alignment.centerLeft,
              child: Text(
                t('avatars.deleteWarning'),
                style: TextStyle(color: Colors.white.withValues(alpha: 0.8)),
              ),
            ),
          ),
          Padding(
            padding: const EdgeInsets.only(left: 16, right: 16, bottom: 12),
            child: Row(
              children: [
                Expanded(
                  child: OutlinedButton(
                    onPressed: _deleteAvatarPending
                        ? null
                        : _confirmDeleteAvatar,
                    style: OutlinedButton.styleFrom(
                      side: const BorderSide(color: Colors.red),
                      foregroundColor: Colors.red,
                    ),
                    child: Text(t('common.deleteForever')),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  bool _deleteAvatarPending = false;

  Future<void> _confirmDeleteAvatar() async {
    if (_deleteAvatarPending || _avatarData == null) return;
    final target = _avatarData!;
    setState(() => _deleteAvatarPending = true);
    try {
      await _confirmAvatarDeletion(target);
    } finally {
      if (mounted) setState(() => _deleteAvatarPending = false);
    }
  }

  Future<void> _confirmAvatarDeletion(AvatarData target) async {
    final login = currentOwnerLogin();
    bool current() =>
        mounted &&
        login?.uid == target.userId &&
        currentOwnerLogin() == login &&
        _avatarData?.id == target.id;
    if (!current()) return;
    final t = context.read<LocalizationService>().t;
    final ok1 = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        scrollable: true,
        title: Text(t('avatars.deleteTitle')),
        content: Text(t('avatars.deleteQuestion')),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: Text(t('buttons.cancel')),
          ),
          TextButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: Text(t('avatars.details.delete')),
          ),
        ],
      ),
    );
    if (ok1 != true || !mounted || !current()) return;

    final ok2 = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        scrollable: true,
        title: Text(t('common.deleteForever')),
        content: Text(t('common.irreversible')),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: Text(t('buttons.cancel')),
          ),
          TextButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: Text(
              t('common.deleteForever'),
              style: const TextStyle(color: Colors.red),
            ),
          ),
        ],
      ),
    );
    if (ok2 != true || !mounted || !current()) return;

    try {
      final success = await AvatarService().deleteAvatar(target.id);
      if (!mounted || currentOwnerLogin() != login) return;
      if (success) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(t('access.deleted'))));
        Navigator.pushNamedAndRemoveUntil(
          context,
          '/avatar-list',
          (r) => false,
        );
      } else {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(t('avatars.details.deleteFailed'))),
        );
      }
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(t('avatars.details.deleteFailed'))),
      );
    }
  }

  Widget _buildAgeDisplay() {
    return Padding(
      padding: const EdgeInsets.only(top: 4, bottom: 16),
      child: Text(
        context.read<LocalizationService>().t(
          'avatars.details.calculatedAge',
          params: {'age': _calculatedAge?.toString() ?? ''},
        ),
        style: TextStyle(
          fontSize: 13,
          fontWeight: FontWeight.w300,
          color: Colors.white.withValues(alpha: 0.5),
          letterSpacing: 0.2,
        ),
      ),
    );
  }

  // Speichern-Button entfernt – Save via Diskette in der AppBar

  void _calculateAge() {
    if (_birthDate != null) {
      final endDate = _deathDate ?? DateTime.now();
      final age = endDate.year - _birthDate!.year;
      final monthDiff = endDate.month - _birthDate!.month;

      if (monthDiff < 0 || (monthDiff == 0 && endDate.day < _birthDate!.day)) {
        _calculatedAge = age - 1;
      } else {
        _calculatedAge = age;
      }
    }
  }

  String _formatDate(DateTime date) {
    return '${date.day.toString().padLeft(2, '0')}.${date.month.toString().padLeft(2, '0')}.${date.year}';
  }

  Widget _saveAction(AvatarInfoDraft? info) {
    final detailsChanged = _isDirty && _hasNonGreetingDirty;
    final infoChanged = info != null && info.ready && info.dirty;
    final savingInfo = info?.saving ?? false;
    if (!detailsChanged && !infoChanged && !savingInfo) {
      return const SizedBox.shrink();
    }
    final loc = context.read<LocalizationService>();
    return IconButton(
      tooltip: loc.t('avatars.details.saveTooltip'),
      onPressed: _isSaving || savingInfo
          ? null
          : () async {
              if (_isSaving || info?.saving == true) return;
              if (infoChanged) {
                await info.save();
                if (!mounted ||
                    !identical(
                      info,
                      AvatarSectionSession.lookup(
                        _avatarData?.id ?? '',
                      )?.avatarInfo,
                    )) {
                  return;
                }
                if (info.failed || info.dirty) {
                  _showSystemSnack(loc.t('avatars.details.saveFailed'));
                  return;
                }
              }
              // A bio or topic edit alone must never run the media upload/training flow.
              if (detailsChanged && _isDirty && _hasNonGreetingDirty) {
                _saveAvatarDetails();
              }
            },
      icon: savingInfo
          ? SizedBox.square(
              dimension: 21,
              child: CircularProgressIndicator(
                strokeWidth: 2,
                semanticsLabel: loc.t('avatars.details.savingData'),
              ),
            )
          : const Icon(Icons.save_outlined, color: Colors.white, size: 28),
    );
  }

  void _saveAvatarDetails() {
    if (!_formKey.currentState!.validate() || _avatarData == null) return;
    if (_isSaving) return;
    setState(() => _isSaving = true);

    () async {
      try {
        // 0) Freitext vorbereiten; auf Mobile als temporäre Datei, auf Web nur als Bytes
        final locSvc = context.read<LocalizationService>();
        final freeText = _textAreaController.text.trim();
        String? freeTextLocalFileName;
        if (freeText.isNotEmpty) {
          final slug = _slugify(freeText);
          final ts = DateTime.now().millisecondsSinceEpoch;
          // Dateiname: nur bis zu 3 Schlüsselwörter, kein Spitzname-Präfix
          String filename = '${slug}_$ts.txt';
          // Kollisionen vermeiden innerhalb der aktuellen Session-Liste
          final existingNames = <String>{
            ..._textFileUrls.map(_fileNameFromUrl),
            ..._newTextFiles.map((f) => f.name),
          };
          filename = _uniqueFileName(filename, existingNames);

          freeTextLocalFileName = filename;
        }

        // 1) Upload neue Dateien und URLs sammeln
        final avatarId = _avatarData!.id;
        final uid = _avatarData!.userId;
        void requireCurrentOwner() {
          if (!mounted ||
              _avatarData?.id != avatarId ||
              _avatarData?.userId != uid ||
              FirebaseAuth.instance.currentUser?.uid != uid) {
            throw StateError('Avatar changed');
          }
        }

        requireCurrentOwner();
        String textPath(Object source, String name) {
          requireCurrentOwner();
          return _pendingTextPaths.putIfAbsent((uid, avatarId, source), () {
            final id = FirebaseFirestore.instance
                .collection('avatars')
                .doc()
                .id;
            return 'avatars/$avatarId/texts/import_${id}_$name';
          });
        }

        final allImages = [..._imageUrls];
        final allVideos = [..._videoUrls];
        final allTexts = [..._textFileUrls];
        final changedTextUrls = <String>{};

        // Upload Images einzeln (mit Fortschritt)
        final imgProgress = ValueNotifier<double>(0.0);
        if (_newImageFiles.isNotEmpty) {
          await _showBlockingProgress<void>(
            title: locSvc.t('avatars.details.uploadImagesTitle'),
            message: locSvc.t(
              'avatars.details.filesSavingMessage',
              params: {'count': '${_newImageFiles.length}'},
            ),
            progress: imgProgress,
            task: () async {
              for (int i = 0; i < _newImageFiles.length; i++) {
                final f = _newImageFiles[i];
                final url = await FirebaseStorageService.uploadWithProgress(
                  f,
                  'images',
                  customPath:
                      'avatars/$avatarId/images/${DateTime.now().millisecondsSinceEpoch}_$i.jpg',
                  onProgress: (v) {
                    final perFile = 1.0 / _newImageFiles.length;
                    imgProgress.value = (i * perFile) + (v * perFile);
                  },
                );
                if (url != null) {
                  allImages.add(url);
                  if (mounted) {
                    setState(() => _imageUrls.add(url));
                  }
                }
              }
            },
          );
        }

        // Upload Videos einzeln (mit Fortschritt)
        final vidProgress = ValueNotifier<double>(0.0);
        if (_newVideoFiles.isNotEmpty) {
          await _showBlockingProgress<void>(
            title: locSvc.t('avatars.details.uploadVideosTitle'),
            message: locSvc.t(
              'avatars.details.filesSavingMessage',
              params: {'count': '${_newVideoFiles.length}'},
            ),
            progress: vidProgress,
            task: () async {
              for (int i = 0; i < _newVideoFiles.length; i++) {
                final f = _newVideoFiles[i];
                final url = await FirebaseStorageService.uploadWithProgress(
                  f,
                  'videos',
                  customPath:
                      'avatars/$avatarId/videos/${DateTime.now().millisecondsSinceEpoch}_$i.mp4',
                  onProgress: (v) {
                    final perFile = 1.0 / _newVideoFiles.length;
                    vidProgress.value = (i * perFile) + (v * perFile);
                  },
                );
                if (url != null) {
                  allVideos.add(url);
                  if (mounted) {
                    setState(() => _videoUrls.add(url));
                  }
                }
              }
            },
          );
        }

        // Freitext als sichtbare Datei hochladen (in Liste aufnehmen)
        if (freeText.isNotEmpty && freeTextLocalFileName != null) {
          final storageCopyPath = textPath(freeText, freeTextLocalFileName);
          final copyUrl =
              _pendingTextUrls[storageCopyPath] ??
              await FirebaseStorageService.uploadTextBytes(
                Uint8List.fromList(utf8.encode(freeText)),
                customPath: storageCopyPath,
              );
          if (copyUrl != null) {
            requireCurrentOwner();
            _pendingTextUrls[storageCopyPath] = copyUrl;
            if (!allTexts.contains(copyUrl)) allTexts.add(copyUrl);
            changedTextUrls.add(copyUrl);
          } else {
            throw StateError(locSvc.t('avatars.details.saveFailed'));
          }
        }

        // c) sonstige neue Textdateien hochladen (sichtbar) mit Fortschritt
        final txtProgress = ValueNotifier<double>(0.0);
        if (_newTextFiles.isNotEmpty) {
          await _showBlockingProgress<void>(
            title: locSvc.t('avatars.details.uploadTextsTitle'),
            message: locSvc.t(
              'avatars.details.filesSavingMessage',
              params: {'count': '${_newTextFiles.length}'},
            ),
            progress: txtProgress,
            task: () async {
              for (int i = 0; i < _newTextFiles.length; i++) {
                final file = _newTextFiles[i];
                final baseName = p.basename(file.name);
                final safeName = baseName.endsWith('.txt')
                    ? baseName
                    : '$baseName.txt';
                final bytes = kIsWeb ? await file.readAsBytes() : null;
                final version = bytes == null
                    ? await sha256.bind(file.openRead()).first
                    : sha256.convert(bytes);
                final storagePath = textPath((
                  file,
                  version.toString(),
                ), safeName);
                void progress(double v) {
                  final perFile = 1.0 / _newTextFiles.length;
                  txtProgress.value = (i * perFile) + (v * perFile);
                }

                final url =
                    _pendingTextUrls[storagePath] ??
                    await (bytes == null
                        ? FirebaseStorageService.uploadWithProgress(
                            File(file.path),
                            'texts',
                            customPath: storagePath,
                            onProgress: progress,
                          )
                        : FirebaseStorageService.uploadTextBytes(
                            bytes,
                            customPath: storagePath,
                            onProgress: progress,
                          ));
                if (url == null) {
                  throw StateError(locSvc.t('avatars.details.saveFailed'));
                }
                requireCurrentOwner();
                _pendingTextUrls[storagePath] = url;
                changedTextUrls.add(url);
                if (!allTexts.contains(url)) allTexts.add(url);
              }
            },
          );
        }

        // 3) Profilbild setzen, falls noch nicht gewählt
        // Other media operations may have completed during the text upload.
        if (_newImageFiles.isEmpty) {
          allImages
            ..clear()
            ..addAll(_imageUrls);
        }
        if (_newVideoFiles.isEmpty) {
          allVideos
            ..clear()
            ..addAll(_videoUrls);
        }
        String? avatarImageUrl = _profileImageUrl;
        if (avatarImageUrl == null && allImages.isNotEmpty) {
          avatarImageUrl = allImages.first;
        }

        // 3b) Training-Counts aktualisieren
        final totalDocuments =
            allImages.length +
            allVideos.length +
            allTexts.length +
            (_avatarData!.writtenTexts.length);
        final training = {
          'status': 'pending',
          'startedAt': null,
          'finishedAt': null,
          'lastRunAt': null,
          'progress': 0.0,
          'totalDocuments': totalDocuments,
          'totalFiles': {
            'texts': allTexts.length,
            'images': allImages.length,
            'videos': allVideos.length,
            'others': 0,
          },
          'totalChunks': 0,
          'chunkSize': 0,
          'totalTokens': 0,
          'vector': null,
          'lastError': null,
          'jobId': null,
          'needsRetrain': true,
        };

        // Save the profile before the server indexes the selected files.
        requireCurrentOwner();
        final original = _avatarData!;
        var updated = original.copyWith(
          replaceProfile: true,
          firstName: _firstNameController.text.trim(),
          nickname: _nicknameController.text.trim().isEmpty
              ? null
              : _nicknameController.text.trim(),
          lastName: _lastNameController.text.trim().isEmpty
              ? null
              : _lastNameController.text.trim(),
          city: _cityController.text.trim().isEmpty
              ? null
              : _cityController.text.trim(),
          postalCode: _postalCodeController.text.trim().isEmpty
              ? null
              : _postalCodeController.text.trim(),
          country: _countryController.text.trim().isEmpty
              ? null
              : _countryController.text.trim(),
          birthDate: _birthDate,
          deathDate: _deathDate,
          calculatedAge: _calculatedAge,
          updatedAt: DateTime.now(),
          imageUrls: allImages,
          videoUrls: allVideos,
          textFileUrls: allTexts,
          avatarImageUrl: avatarImageUrl,
          training: {...?original.training, ...training},
          greetingText: _greetingController.text.trim(),
          role: _role,
        );

        bool ok = false;
        await _showBlockingProgress<void>(
          title: locSvc.t('avatars.details.savingTitle'),
          message: locSvc.t('avatars.details.savingData'),
          task: () async {
            ok = await _avatarService.updateAvatar(
              updated,
              previous: original,
              importedTextUrls: changedTextUrls,
              onTextsSaved: (urls) =>
                  updated = updated.copyWith(textFileUrls: urls),
              fields: {
                'firstName',
                'nickname',
                'lastName',
                'city',
                'postalCode',
                'country',
                'birthDate',
                'deathDate',
                'calculatedAge',
                if (_newImageFiles.isNotEmpty) 'imageUrls',
                if (_newVideoFiles.isNotEmpty) 'videoUrls',
                'textFileUrls',
                if (_newImageFiles.isNotEmpty) 'avatarImageUrl',
                'greetingText',
                'role',
                'training.totalDocuments',
                'training.totalFiles',
                'training.needsRetrain',
              },
            );
          },
        );
        if (!mounted) return;
        if (ok) {
          if (!mounted) return;
          await showDialog(
            context: context,
            builder: (ctx) => AlertDialog(
              title: Text(
                context.read<LocalizationService>().t(
                  'avatars.details.savedTitle',
                ),
              ),
              content: Text(
                context.read<LocalizationService>().t(
                  'avatars.details.dataSavedSuccessfully',
                ),
              ),
              actions: [
                TextButton(
                  onPressed: () => Navigator.pop(ctx),
                  child: Text(
                    context.read<LocalizationService>().t('avatars.details.ok'),
                  ),
                ),
              ],
            ),
          );
          // Lokale Daten aktualisieren
          requireCurrentOwner();
          _pendingTextUrls.clear();
          _pendingTextPaths.clear();
          _applyAvatar(updated);
          if (!mounted) return;
          if (_textAreaController.text.trim() == freeText)
            _textAreaController.clear();
          _newTextFiles.clear();
          try {
            await _showBlockingProgress<void>(
              title: locSvc.t('avatars.details.savingTitle'),
              message: locSvc.t('avatars.details.textsTransferMessage'),
              task: () => _manageMemoryFiles(
                updated.id,
                'syncAll',
                changedUrls: changedTextUrls,
              ),
            );
          } catch (error) {
            if (mounted) _offerMemoryRetry(updated.id, error);
            return;
          }
          if (!mounted) return;
          await showDialog(
            context: context,
            builder: (ctx) => AlertDialog(
              title: Text(
                context.read<LocalizationService>().t(
                  'avatars.details.textsSavedTitle',
                ),
              ),
              content: Text(
                context.read<LocalizationService>().t(
                  'avatars.details.textsSavedContent',
                ),
              ),
              actions: [
                TextButton(
                  onPressed: () => Navigator.pop(ctx),
                  child: Text(
                    context.read<LocalizationService>().t('avatars.details.ok'),
                  ),
                ),
              ],
            ),
          );
        } else {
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
      } catch (_) {
        if (!mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              context.read<LocalizationService>().t(
                'avatars.details.saveFailed',
              ),
            ),
          ),
        );
      } finally {
        if (mounted) {
          setState(() {
            _isSaving = false;
          });
        }
      }
    }();
  }

  Future<void> _saveGreetingOnly() async {
    if (_avatarData == null || _isSaving) return;
    final avatar = _avatarData!;
    final submitted = _greetingController.text.trim();
    setState(() {
      _isSaving = true;
    });
    try {
      await _avatarService.updateGreeting(avatar.id, submitted);
      if (mounted && _avatarData?.id == avatar.id) {
        setState(() {
          _avatarData = _avatarData!.copyWith(greetingText: submitted);
          _greetingBaseline = submitted.isEmpty
              ? context.read<LocalizationService>().t(
                  'avatars.details.defaultGreeting',
                )
              : submitted;
          if (_greetingController.text.trim() == submitted &&
              submitted.isEmpty) {
            _greetingController.text = _greetingBaseline!;
          }
        });
        _updateDirty();
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              context.read<LocalizationService>().t(
                'avatars.details.savedGreeting',
              ),
            ),
            duration: const Duration(seconds: 2),
          ),
        );
      }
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
      if (mounted) {
        setState(() {
          _isSaving = false;
        });
      }
    }
  }

  void _offerMemoryRetry(String avatarId, Object error) {
    final login = currentOwnerLogin();
    bool current() =>
        mounted &&
        login != null &&
        login == currentOwnerLogin() &&
        _avatarData?.id == avatarId &&
        _avatarData?.userId == login.uid;
    if (!current()) return;
    final loc = context.read<LocalizationService>();
    final details = error is FirebaseFunctionsException ? error.details : error;
    final files = details is Map && details['reason'] == 'text-import'
        ? details['files']
        : null;
    final names = files is List ? files.whereType<String>().join(', ') : '';
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(
          '${loc.t('avatars.details.textFilesTitle')}: ${loc.t('avatars.details.saveFailed')}'
          '${names.isEmpty ? '' : '\n$names'}',
        ),
        action: SnackBarAction(
          label: MaterialLocalizations.of(
            context,
          ).refreshIndicatorSemanticLabel,
          onPressed: () async {
            if (!current()) return;
            try {
              await _showBlockingProgress<void>(
                title: loc.t('avatars.details.savingTitle'),
                message: loc.t('avatars.details.textsTransferMessage'),
                task: () => _manageMemoryFiles(avatarId, 'syncAll'),
              );
              if (current()) {
                _showSystemSnack(loc.t('avatars.details.textsSavedContent'));
              }
            } catch (error) {
              if (current()) _offerMemoryRetry(avatarId, error);
            }
          },
        ),
      ),
    );
  }

  Future<void> _manageMemoryFiles(
    String avatarId,
    String action, {
    String? url,
    Set<String>? changedUrls,
  }) async {
    final login = currentOwnerLogin();
    List<int>? profileDateOffsets;
    if (action == 'syncAll') {
      // The server renders the profile from its current snapshot. Preserve
      // the local calendar day at each date, including daylight saving time.
      final snapshot = await FirebaseFirestore.instance
          .collection('avatars')
          .doc(avatarId)
          .get(const GetOptions(source: Source.server));
      final data = snapshot.data();
      if (!mounted ||
          data == null ||
          _avatarData?.id != avatarId ||
          data['deleting'] == true ||
          data['userId'] != _avatarData?.userId ||
          data['userId'] != FirebaseAuth.instance.currentUser?.uid) {
        throw StateError('Profile unavailable');
      }
      final saved = AvatarData.fromMap({...data, 'id': avatarId});
      profileDateOffsets = [
        saved.birthDate?.timeZoneOffset.inMinutes ?? 0,
        saved.deathDate?.timeZoneOffset.inMinutes ?? 0,
      ];
    }
    final result = await FirebaseFunctions.instance
        .httpsCallable(
          'manageAvatarMemoryFiles',
          options: HttpsCallableOptions(timeout: const Duration(minutes: 9)),
        )
        .call({
          'avatarId': avatarId,
          'action': action,
          'profileDateOffsets': ?profileDateOffsets,
          'url': ?url,
          if (changedUrls != null) 'changedUrls': changedUrls.toList(),
          'target_tokens': _targetTokens.round(),
          'overlap': (_targetTokens * (_overlapPercent / 100.0)).round().clamp(
            0,
            _targetTokens.round() * 40 ~/ 100,
          ),
          'min_chunk_tokens': _minChunkTokens.round(),
        });
    if (result.data['complete'] != true) {
      // The removal is final. Retry only the surviving files that still
      // need rebuilding from their originals, never the delete itself.
      if (action == 'delete' && result.data['removed'] == true) {
        if (currentOwnerLogin() == login) {
          _offerMemoryRetry(avatarId, result.data);
        }
        return;
      }
      throw StateError('Memory processing incomplete');
    }
  }

  Future<void> _confirmDeleteSelectedImages({String? singleVideo}) async {
    final avatarId = _avatarData!.id;
    final login = currentOwnerLogin();
    if (login == null || _avatarData?.userId != login.uid) return;
    bool current() =>
        mounted &&
        _avatarData?.id == avatarId &&
        currentOwnerLogin() == login &&
        _avatarData?.userId == login.uid;
    // A listener can update the list while the confirmation is visible.
    final video = _mediaTab == 'videos';
    final images = video ? <String>[] : List.of(_selectedRemoteImages);
    final videos = singleVideo != null
        ? [singleVideo]
        : video
        ? List.of(_selectedRemoteVideos)
        : <String>[];
    final localImages = video ? <String>{} : Set.of(_selectedLocalImages);
    final localVideos = video ? Set.of(_selectedLocalVideos) : <String>{};
    final visibleHero = _visibleHeroVideo();
    final deletingHero =
        visibleHero != null &&
        videos.any(
          (url) => ProfileMedia.key(url) == ProfileMedia.key(visibleHero),
        );
    final promoted = deletingHero && !_isSelectedVideo(visibleHero);
    final total =
        images.length + videos.length + localImages.length + localVideos.length;
    if (total == 0) return;
    final localFrames = <String, Future<Uint8List?>>{};
    final ok = await showDialog<bool>(
      context: context,
      animationStyle: const AnimationStyle(reverseDuration: Duration.zero),
      builder: (ctx) => AlertDialog(
        title: Text(
          context.read<LocalizationService>().t(
            'avatars.details.deleteSelectedTitle',
            params: {'total': total.toString()},
          ),
        ),
        content: SizedBox(
          width: 360,
          child: SingleChildScrollView(
            child: Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                ...images.map(
                  (u) => ClipRRect(
                    borderRadius: BorderRadius.circular(8),
                    child: Image.network(
                      u,
                      width: 54,
                      height: 96,
                      fit: BoxFit.cover,
                    ),
                  ),
                ),
                ...videos.map(
                  (u) => ClipRRect(
                    borderRadius: BorderRadius.circular(8),
                    child: SizedBox(
                      width: 54,
                      height: 96,
                      child: DetailsVideoThumbnail(
                        url: u,
                        avatarId: avatarId,
                        localFrame: _localFrames[u],
                        candidate: _thumbUrlForMedia(u),
                        posterMetadataReady: true,
                        thumbnailForRemote: _thumbnailForRemote,
                        videoControllerForThumb: _videoControllerForThumb,
                      ),
                    ),
                  ),
                ),
                ...localVideos.map(
                  (filePath) => ClipRRect(
                    borderRadius: BorderRadius.circular(8),
                    child: SizedBox(
                      width: 54,
                      height: 96,
                      child: FutureBuilder<Uint8List?>(
                        future: localFrames.putIfAbsent(
                          filePath,
                          () => kIsWeb
                              ? web.readVideoPoster(filePath)
                              : vt.VideoThumbnail.thumbnailData(
                                  video: filePath,
                                  maxWidth: 160,
                                  imageFormat: vt.ImageFormat.JPEG,
                                ),
                        ),
                        builder: (context, snapshot) {
                          final bytes = snapshot.data;
                          return bytes != null && bytes.isNotEmpty
                              ? Image.memory(bytes, fit: BoxFit.cover)
                              : const ColoredBox(
                                  color: Colors.black26,
                                  child: Icon(
                                    Icons.videocam,
                                    color: Colors.white70,
                                  ),
                                );
                        },
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            style: TextButton.styleFrom(foregroundColor: Colors.white70),
            child: Text(
              context.read<LocalizationService>().t('avatars.details.cancel'),
            ),
          ),
          ElevatedButton(
            onPressed: () => Navigator.pop(ctx, true),
            style: ElevatedButton.styleFrom(
              backgroundColor: Colors.white,
              foregroundColor: Colors.white,
              shadowColor: Colors.transparent,
              padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 12),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(8),
              ),
            ),
            child: ShaderMask(
              shaderCallback: (bounds) => Theme.of(
                context,
              ).extension<AppGradients>()!.magentaBlue.createShader(bounds),
              child: Text(
                context.read<LocalizationService>().t('avatars.details.delete'),
                style: const TextStyle(
                  color: Colors.white,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ),
        ],
      ),
    );
    if (ok != true || !current()) return;
    final selected = video ? videos : images;
    final confirmedDynamics = promoted
        ? null
        : dynamicsVideoUrl(_dynamicsData['basic']);
    if (deletingHero && !promoted && !await _confirmDynamicsChange()) return;
    if (!mounted || !current()) return;
    final loc = context.read<LocalizationService>();
    final messenger = ScaffoldMessenger.of(context);
    if (!video &&
        images.isNotEmpty &&
        !_visibleImages.any((url) => !images.contains(url))) {
      messenger.showSnackBar(
        buildErrorSnackBar(loc.t('avatars.details.keepPhoto')),
      );
      return;
    }
    setState(() {
      _selectedRemoteImages.removeAll(images);
      _selectedRemoteVideos.removeAll(videos);
      _newImageFiles.removeWhere((f) => localImages.contains(f.path));
      _newVideoFiles.removeWhere((f) => localVideos.contains(f.path));
      _selectedLocalImages.removeAll(localImages);
      _selectedLocalVideos.removeAll(localVideos);
    });
    final message = loc.t(
      video
          ? (total == 1
                ? 'avatars.details.videoDeleted'
                : 'avatars.details.videosDeleted')
          : (total == 1
                ? 'avatars.details.imageDeleted'
                : 'avatars.details.imagesDeleted'),
    );
    if (selected.isEmpty) {
      messenger.showSnackBar(buildSuccessSnackBar(message));
      return;
    }
    // The dialog owns the foreground action only through confirmation.
    // The session keeps the selected URLs hidden across tab/route changes.
    if (_deletions.isClosed) _watchDeletions(_avatarData!);
    final deletion = _deletions.run(
      video: video,
      urls: selected,
      commit: () async {
        if (currentOwnerLogin() != login) throw StateError('Profile changed');
        final documents = await _mediaSvc.profileSourceDocuments(
          avatarId,
          video ? AvatarMediaType.video : AvatarMediaType.image,
          selected,
        );
        if (currentOwnerLogin() != login) throw StateError('Profile changed');
        return _writeProfileMedia(
          avatarId: avatarId,
          video: video,
          backgroundOwner: login,
          originals: documents.values.expand((docs) => docs),
          invalidateDynamics: deletingHero,
          confirmedDynamicsUrl: confirmedDynamics,
          change: (media) {
            if (video && deletingHero != selected.any(media.isHero)) {
              throw StateError('Hero selection changed');
            }
            ProfileMediaDeletions.removeSelection(media, selected);
          },
          writeDocuments: (tx, _) {
            // Typed document deletion triggers the existing file/poster cleanup.
            for (final docs in documents.values) {
              for (final doc in docs) {
                tx.delete(doc.reference);
              }
            }
          },
        );
      },
    );
    unawaited(
      deletion.then<void>(
        (saved) {
          if (currentOwnerLogin() != login) return;
          if (!saved) {
            if (messenger.mounted) {
              messenger.showSnackBar(
                buildErrorSnackBar(loc.t('avatars.details.deleteFailed')),
              );
            }
            return;
          }
          if (current()) _recentlyTrimmedVideoUrls.removeAll(videos);
          if (messenger.mounted) {
            messenger.showSnackBar(buildSuccessSnackBar(message));
          }
        },
        onError: (Object error) {
          if (messenger.mounted && currentOwnerLogin() == login) {
            messenger.showSnackBar(
              buildErrorSnackBar(loc.t('avatars.details.deleteFailed')),
            );
          }
        },
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    if (_guided) {
      final urls = _avatarData!.setupMediaUrls;
      final photo = _guidePhoto;
      final posterUrl = urls[1] == null ? null : _thumbUrlForMedia(urls[1]!);
      final poster = _guidePoster;
      final showLocalPoster =
          poster != null &&
          poster.videoUrl == urls[1] &&
          (poster.confirmedUrl == null || poster.confirmedUrl == posterUrl);
      final photoUploading = photo != null && photo.url == null;
      return AvatarMediaSetupScreen(
        avatarId: _avatarData!.id,
        initialStep: widget.guideDraft?.step,
        onStepChanged: (step) {
          final draft = widget.guideDraft;
          if (draft == null) return;
          draft.step = step;
          draft.edit(null, draft.video);
        },
        urls: urls,
        readVideoDuration: _readHeroVideoDuration,
        onCropPhoto: _onImageRecrop,
        videoPoster: posterUrl,
        videoPosterPreview: showLocalPoster ? poster.frame : null,
        videoPosterPosition: showLocalPoster ? poster.position : null,
        savingMedia: _savingGuideMedia,
        onTrimVideo: urls[1] == null
            ? null
            : () => _runProfileAction(
                () => _editHeroVideo(urls[1]!),
                guideMedia: AvatarMediaType.video,
              ),
        onVideoPoster: () => _runProfileAction(
          () => _chooseGuideVideoPoster(urls[1]!),
          guideMedia: AvatarMediaType.video,
        ),
        photoPreview: photo?.url == null || photo?.url == urls.first
            ? photo?.bytes
            : null,
        photoUploading: photoUploading,
        photoProgress: _guidePhotoProgress,
        busy: _profileMediaBusy || _isSaving || _voiceSelectionSaving,
        onFinish: () => _runProfileAction(() async {
          final avatar = _avatarData!;
          if (!await _canContinueProfileAction()) return;
          if (_getHeroVideoUrl() != urls[1]) return;
          final finished = await _avatarService.finishGuide(avatar);
          if (!context.mounted || ModalRoute.of(context)?.isCurrent != true) {
            return;
          }
          if (finished) {
            Navigator.pop(context, true);
          } else {
            _showSystemSnack(
              context.read<LocalizationService>().t('avatars.setup.photoHint'),
            );
          }
        }),
        onUpload: (type) => _runProfileAction(switch (type) {
          AvatarMediaType.image => _onAddImages,
          AvatarMediaType.video => _onAddVideos,
          _ => throw ArgumentError.value(type),
        }, guideMedia: type),
      );
    }
    final backgroundImage = _visibleImages.firstOrNull;
    final info = AvatarSectionSession.lookup(_avatarData?.id ?? '')?.avatarInfo;
    final isEmbed = ((ModalRoute.of(context)?.settings.arguments is Map)
        ? ((ModalRoute.of(context)?.settings.arguments as Map)['embed'] == true)
        : false);

    final editor = Scaffold(
      appBar: AppBar(
        title: Text(
          context.watch<LocalizationService>().t('avatars.details.appbarTitle'),
        ),
        backgroundColor: Colors.black,
        foregroundColor: Colors.white,
        leading: IconButton(
          icon: const Icon(Icons.arrow_back, color: Colors.white),
          onPressed: () {
            final args = ModalRoute.of(context)?.settings.arguments;
            if ((args is Map && (args['showVoice'] == true || isEmbed)) ||
                (args is AvatarData && Navigator.canPop(context))) {
              Navigator.pop(context);
            } else {
              HomeNavigationScreenState.returnToAvatars(context);
            }
          },
        ),
        actions: [
          if (info == null)
            _saveAction(null)
          else
            ListenableBuilder(
              listenable: info,
              builder: (_, _) => _saveAction(info),
            ),
        ],
      ),
      body: Container(
        decoration: BoxDecoration(
          // Datenwelt initial: KEIN Fallback-Bild mehr, nur schwarzer Hintergrund.
          color: Colors.black,
          image: (backgroundImage != null)
              ? DecorationImage(
                  image: NetworkImage(backgroundImage),
                  fit: BoxFit.cover,
                  colorFilter: ColorFilter.mode(
                    Colors.black.withValues(alpha: 0.7),
                    BlendMode.darken,
                  ),
                )
              : null,
        ),
        child: Column(
          children: [
            _buildHeroMediaNav(),
            // Scrollable Content
            Expanded(
              child: SingleChildScrollView(
                controller: kIsWeb && !isEmbed ? _profileScroll : null,
                padding: const EdgeInsets.all(16.0),
                child: Form(
                  key: _formKey,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      _buildMediaContent(),
                      const SizedBox(height: 6),
                      _buildPersonDataTile(),
                      const SizedBox(height: 12),
                      if (_avatarData?.id != null)
                        SocialMediaExpansionTile(avatarId: _avatarData!.id),
                    ],
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
      bottomNavigationBar: (_avatarData?.id != null && !isEmbed)
          ? AvatarBottomNavBar(
              avatarId: _avatarData!.id,
              currentScreen: 'details',
              onOpeningPlaylists: () {
                _inlineRequest++;
                unawaited(_inlineVideoController?.pause());
              },
            )
          : null,
    );
    if (!kIsWeb || isEmbed) return editor;
    _prepareReload(backgroundImage);
    return NotificationListener<ScrollEndNotification>(
      onNotification: (event) {
        if (event.depth == 0 &&
            event.metrics.axis == Axis.vertical &&
            _handedOver) {
          WidgetsBinding.instance.addPostFrameCallback((_) {
            if (!mounted ||
                !_profileScroll.hasClients ||
                !_canCaptureProfile()) {
              return;
            }
            final offset = _profileScroll.offset;
            if (offset != _profileOffset) {
              setState(() => _profileOffset = offset);
            }
          });
        }
        return false;
      },
      child: RepaintBoundary(key: _profileFrame, child: editor),
    );
  }

  final _profileScroll = ScrollController();
  late double _profileOffset = web.detailsStartScroll;
  final _profileFrame = GlobalKey();
  VoidCallback? _stopReload;
  (Object, double)? _frameVersion;
  int _frameRequest = 0;
  bool _handedOver = false;

  // Inspect the content only when taking a new image. A tap or wheel event
  // alone says nothing about whether an editor is open or contains a draft.
  bool _canCaptureProfile() {
    var safe = true;
    void inspect(Element element) {
      if (!safe) return;
      final widget = element.widget;
      if (widget is Expansible) {
        safe = !widget.controller.isExpanded;
        return;
      }
      if (widget is EditableText) {
        safe = false;
        return;
      }
      element.visitChildElements(inspect);
    }

    _profileFrame.currentContext?.visitChildElements(inspect);
    return safe;
  }

  void _prepareReload(String? background) {
    final avatar = _avatarData;
    if (avatar == null) {
      if (!_openingProfile) web.finishDetailsStart();
      return;
    }
    final id = avatar.id;
    final video = _mediaTab == 'videos' ? _visibleHeroVideo() : null;
    final poster = video == null ? null : _thumbUrlForMedia(video);
    final size = MediaQuery.sizeOf(context);
    final locale = Localizations.localeOf(context);
    final version = (
      id,
      _mediaTab,
      _profileMediaBusy,
      _pendingVideoPosters.isNotEmpty,
      _deletions.saving,
      _isDirty,
      background,
      video,
      poster,
      _avatarSlug,
      _videoMetadataReady,
      size,
      locale,
      avatar.updatedAt,
      Object.hashAll(_mediaOriginalNames.values),
      Object.hashAll(_visibleVideos),
      Object.hashAll(_mediaThumbUrls.values),
      Object.hashAll(_visibleImages),
    );
    final offset = _profileOffset;
    final frame = (version, offset);
    if (_frameVersion == frame) return;
    _frameVersion = frame;
    final request = ++_frameRequest;
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      bool current() => mounted && _frameRequest == request;
      if (!current()) return;
      final binding = WidgetsBinding.instance;
      await binding.waitUntilFirstFrameRasterized;
      if (!current()) return;
      if (!_handedOver && _profileOffset > 0 && _profileScroll.hasClients) {
        final position = _profileScroll.position;
        final target = _profileOffset.clamp(0.0, position.maxScrollExtent);
        if (position.pixels != target) position.jumpTo(target);
      }
      final login = currentOwnerLogin();
      final visit = AvatarSectionSession.lookup(id);
      bool eligible() =>
          mounted &&
          _frameVersion?.$1 == version &&
          !_isDirty &&
          !_profileMediaBusy &&
          !_deletions.saving &&
          !_openVoiceOnLoad &&
          _pendingVideoPosters.isEmpty &&
          ModalRoute.of(context)?.isCurrent == true &&
          visit?.confirmedAvatar != null &&
          currentOwnerLogin() == login;
      // A new server-confirmed owner can reuse the same pixels while the
      // image streams decode. Include selection, filenames and poster versions.
      final revision = sha256
          .convert(
            utf8.encode(
              jsonEncode([
                login?.project,
                login?.uid,
                login?.login,
                id,
                _mediaTab,
                _profileOffset,
                background,
                _avatarSlug,
                locale.toString(),
                video,
                for (final url
                    in (_mediaTab == 'videos'
                        ? _visibleVideos
                        : _visibleImages))
                  [
                    url,
                    _thumbUrlForMedia(url),
                    _mediaOriginalNames[ProfileMedia.key(url)],
                  ],
              ]),
            ),
          )
          .toString();
      void retain(String encoded) {
        if (login == null || login.login == null || !eligible()) return;
        // Keep the last safe view during encoding of a new scroll position.
        _stopReload?.call();
        _stopReload = web.onDetailsLeave(() {
          if (!eligible() ||
              web.browserIsOffline ||
              Uri.base.fragment.split('?').first != '/avatar-details') {
            return;
          }
          web.setSessionStorage(
            'hauau.details.once',
            jsonEncode({
              'time': DateTime.now().millisecondsSinceEpoch,
              'account': jsonEncode({
                'project': login.project,
                'uid': login.uid,
                'login': login.login,
              }),
              'id': id,
              'route': Uri.base.fragment,
              'tab': _mediaTab,
              'width': size.width,
              'height': size.height,
              'scroll': offset,
              'png': encoded,
              'revision': revision,
              'updatedAt': avatar.updatedAt.millisecondsSinceEpoch,
            }),
          );
        });
      }

      final reused = eligible() ? web.detailsFrame(revision) : null;
      if (reused != null) retain(reused);
      // Join the same image streams as the editor. Do not fetch extra media.
      final images = <ImageProvider>{
        if (background != null) NetworkImage(background),
        if (video != null && poster != null && video != poster)
          GalleryVideoPoster.profile(id, video, poster),
        if (_mediaTab == 'images')
          for (final url in _visibleImages.take(2)) NetworkImage(url),
      };
      var decoded = true;
      await Future.wait(
        images.map(
          (image) =>
              precacheImage(image, context, onError: (_, _) => decoded = false),
        ),
      ).timeout(
        const Duration(seconds: 2),
        onTimeout: () {
          decoded = false;
          return [];
        },
      );
      if (!current()) return;
      await binding.endOfFrame;
      if (!current()) return;
      // Keep the previous frame available for another reload until its
      // successor has registered the pagehide callback, including PNG encoding.
      try {
        if (!decoded || (video != null && poster == null)) {
          return;
        }
        if (login == null ||
            login.login == null ||
            !eligible() ||
            reused != null ||
            !_canCaptureProfile()) {
          return;
        }
        final boundary = _profileFrame.currentContext?.findRenderObject();
        if (boundary is! RenderRepaintBoundary || boundary.size.height > 1500) {
          return;
        }
        try {
          final image = await boundary.toImage(pixelRatio: 1.5);
          try {
            final bytes = await image.toByteData(
              format: ui.ImageByteFormat.png,
            );
            if (bytes == null || bytes.lengthInBytes > 1500000 || !eligible()) {
              return;
            }
            final encoded = base64Encode(bytes.buffer.asUint8List());
            retain(encoded);
          } finally {
            image.dispose();
          }
        } catch (_) {
          // Some renderers cannot export a platform view.
        }
      } finally {
        if (current() && !_handedOver) {
          _handedOver = true;
          web.finishDetailsStart(
            onTab: (tab) {
              if (mounted && _mediaTab != tab) _switchProfileTab(tab);
            },
          );
        }
      }
    });
  }

  Future<List<QueryDocumentSnapshot<Map<String, dynamic>>>> _profileMediaDocs(
    String avatarId,
    String url, {
    required bool video,
  }) async {
    final sources = await MediaService().profileSourceDocuments(
      avatarId,
      video ? AvatarMediaType.video : AvatarMediaType.image,
      [url],
    );
    return sources[url]!;
  }

  Future<void> _onImageRecrop(String url) => _runProfileAction(() async {
    if (_guided &&
        (!await _canContinueProfileAction() ||
            !mounted ||
            _avatarData?.setupMediaUrls.first != url)) {
      return;
    }
    final avatarId = _avatarData!.id;
    final errorMessage = context.read<LocalizationService>().t(
      'errorUploadFailed',
    );
    setState(() => _isRecropping[url] = true);
    try {
      final photo = _guidePhoto;
      final Uint8List cropSource;
      if (photo != null && photo.url == url) {
        cropSource = photo.cropSource;
      } else {
        final response = await http
            .get(Uri.parse(url))
            .timeout(const Duration(seconds: 20));
        if (response.statusCode != 200) {
          throw StateError('HTTP ${response.statusCode}');
        }
        cropSource = await ProfileImageCropDialog.prepareForCrop(
          response.bodyBytes,
        );
      }
      final cropped = await _cropPreparedPortrait(cropSource);
      if (cropped == null || !mounted) return;
      final docs = await _profileMediaDocs(avatarId, url, video: false);
      final imageDocs = FirebaseFirestore.instance
          .collection('avatars')
          .doc(avatarId)
          .collection('images');
      final revision = imageDocs.doc().id;
      final suffix = cropped.first == 0x89 ? 'png' : 'jpg';
      final path = 'avatars/$avatarId/images/recrop_$revision.$suffix';
      if (!mounted) return;
      final rights = await MediaRights.askForStored(
        context,
        imageDocs.doc(docs.isEmpty ? revision : docs.single.id),
        AvatarMediaType.image,
        _fileNameFromUrl(url),
      );
      if (rights == null || !mounted) return;
      await _savePhotoWithPreview(cropped, cropSource, (onProgress) async {
        final job = await MediaRevision.start(
          avatarId: avatarId,
          id: revision,
          collection: 'images',
          documentId: docs.isEmpty ? revision : docs.single.id,
          paths: [path],
          rights: rights,
        );
        late String newUrl;
        final name = _fileNameFromUrl(url);
        try {
          final uploaded = await FirebaseStorageService.uploadImageBytes(
            cropped,
            revisionId: revision,
            customPath: path,
            onProgress: onProgress,
          );
          if (uploaded == null) {
            throw StateError(errorMessage);
          }
          newUrl = uploaded;
          onProgress(1.0);
          // The cropped image itself is a valid immediate preview on web and mobile.
          Map<String, dynamic> fields(Map<String, dynamic> source) => {
            'url': newUrl,
            'storagePath': FirebaseStorageService.pathFromUrl(newUrl),
            'thumbUrl': newUrl,
            'aspectRatio': 9 / 16,
            'cropSourceUrl': url,
            'cropOriginalUrl':
                source['cropOriginalUrl'] ?? source['cropSourceUrl'] ?? url,
          };
          await _writeProfileMedia(
            avatarId: avatarId,
            video: false,
            originals: docs,
            change: (media) => media.replace(url, newUrl),
            writeDocuments: (tx, current) {
              job.publish(tx);
              final evidence = job.evidence(tx, newUrl);
              for (final doc in docs) {
                tx.update(doc.reference, {
                  ...fields(current[doc.id]!),
                  ...evidence,
                });
              }
              if (docs.isEmpty) {
                tx.set(imageDocs.doc(revision), {
                  'mediaCreatedAt': FieldValue.serverTimestamp(),
                  ...fields(const {}),
                  ...evidence,
                  'isFree': true,
                  'id': revision,
                  'type': 'image',
                  'avatarId': avatarId,
                  'originalFileName': name,
                  'createdAt': DateTime.now().millisecondsSinceEpoch,
                });
              }
            },
          );
        } catch (_) {
          unawaited(job.cancel());
          rethrow;
        }
        if (mounted) {
          setState(() {
            _mediaOriginalNames.remove(ProfileMedia.key(url));
            _mediaOriginalNames[ProfileMedia.key(newUrl)] = name;
            _mediaThumbUrls.remove(ProfileMedia.key(url));
            _mediaThumbUrls[ProfileMedia.key(newUrl)] = newUrl;
          });
        }
        return newUrl;
      });
    } finally {
      if (mounted) setState(() => _isRecropping.remove(url));
    }
  }, guideMedia: AvatarMediaType.image);

  Future<void> _handleImageError(String url) async {
    if (_refreshingImages.contains(url)) return;
    _refreshingImages.add(url);
    try {
      final avatarId = _avatarData?.id;
      if (avatarId == null) return;
      final fresh = await _refreshDownloadUrl(url);
      if (fresh == null ||
          fresh == url ||
          !mounted ||
          _avatarData?.id != avatarId) {
        return;
      }
      final docs = await _profileMediaDocs(avatarId, url, video: false);
      await _writeProfileMedia(
        avatarId: avatarId,
        video: false,
        change: (media) {
          if (!media.urls.contains(url)) throw StateError('Image has changed');
          media.replace(url, fresh);
        },
        originals: docs,
        writeDocuments: (tx, current) {
          for (final doc in docs) {
            tx.update(doc.reference, {
              'url': fresh,
              if (current[doc.id]!['thumbUrl'] == url) 'thumbUrl': fresh,
            });
          }
        },
      );
    } catch (_) {
    } finally {
      _refreshingImages.remove(url);
    }
  }

  Widget _buildCountryDropdown() {
    final loc = context.read<LocalizationService>();
    final currentValue = _countryController.text.trim();
    final resolvedValue = _resolveCountryOptionName(currentValue);

    return CustomDropdown<String>(
      label: loc.t('avatars.details.countryLabel'),
      value: resolvedValue,
      items: _countryOptions
          .map(
            (c) => DropdownMenuItem<String>(
              value: c,
              child: Text(c, style: const TextStyle(color: Colors.white)),
            ),
          )
          .toList(),
      onChanged: (value) {
        setState(() {
          _countryController.text = value ?? '';
        });
        _updateDirty();
      },
      hint: loc.t('avatars.details.countryDropdownHint'),
    );
  }

  // Liefert den exakten Optionsnamen aus _countryOptions für Eingaben wie
  // ISO-Code (DE), englischen Namen (Germany) oder deutsche Bezeichnung (Deutschland)
  String? _resolveCountryOptionName(String raw) {
    if (raw.isEmpty) return null;
    // Direkter Treffer
    if (_countryOptions.contains(raw)) return raw;
    final lower = raw.toLowerCase();
    // Bekannte deutsche Aliase → englische Optionsnamen
    if (lower == 'deutschland') return 'Germany';
    if (lower == 'vereinigte staaten' || lower == 'usa') return 'United States';
    if (lower == 'vereinigtes königreich' ||
        lower == 'grossbritannien' ||
        lower == 'großbritannien') {
      return 'United Kingdom';
    }
    // ISO-Code oder Name matchen
    for (final entry in countries) {
      final name = (entry['name'] ?? '').toString().trim();
      final code = (entry['code'] ?? '').toString().trim();
      if (name.isEmpty) continue;
      if (lower == name.toLowerCase() || lower == code.toLowerCase()) {
        return name;
      }
    }
    return null;
  }

  Future<void> _confirmRegionSelection() async {
    final loc = context.read<LocalizationService>();
    // Eingabe bereinigen: abschließende Kommata/Spaces entfernen
    final raw = _regionInputController.text.trim().replaceAll(
      RegExp(r'[,\s]+$'),
      '',
    );
    if (raw.isEmpty) return;

    // Prüfe ob Land bereits gesetzt ist
    final selectedCountry = _countryController.text.trim();

    // WENN kein Land → Popup mit Aufforderung
    if (selectedCountry.isEmpty) {
      await showDialog(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text(loc.t('avatars.details.countryLabel')),
          content: Text(loc.t('avatars.details.countryDropdownHint')),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: Text(loc.t('avatars.details.ok')),
            ),
          ],
        ),
      );
      return;
    }

    // Versuche Adresse aufzulösen
    final result = await _resolveRegion(raw);
    String city = result['city'] ?? '';
    final postal = result['postal'] ?? '';
    final country = result['country'] ?? '';
    final countryCode = (result['countryCode'] ?? '').toUpperCase();
    final hasResult = city.isNotEmpty || postal.isNotEmpty;

    // WENN kein Match → Popup mit Fehlermeldung
    if (!hasResult) {
      if (!mounted) return;
      await showDialog(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text(loc.t('profile.address')),
          content: Text(loc.t('avatars.details.regionNotFound')),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: Text(loc.t('avatars.details.ok')),
            ),
          ],
        ),
      );
      return;
    }

    // Validierung: Eingabe-PLZ/Stadt vs. Resolver – mindestens eine Komponente muss passen
    final inputPostal = _extractPostalFromRaw(raw);
    final inputCityRaw = _extractCityFromRaw(raw);
    final normInputCity = _normalizeCityForCompare(inputCityRaw);
    final normResolvedCity = _normalizeCityForCompare(city);

    // Länder-spezifische Plausibilitäten (DE: 5-stellige PLZ)
    final isDE =
        country.toLowerCase() == 'deutschland' ||
        country.toLowerCase() == 'germany' ||
        country.toUpperCase() == 'DE';
    if (isDE && inputPostal.isNotEmpty && inputPostal.length != 5) {
      await _showRegionError(loc.t('avatars.details.postalCountry'));
      return;
    }

    // Länderweite PLZ-Validierung (z. B. BD = 4-stellig)
    if (!_postalValidForCountry(inputPostal, countryCode)) {
      await _showRegionError(loc.t('avatars.details.postalCountry'));
      return;
    }

    // Zusätzliche Kreuzprüfung: Wenn sowohl PLZ als auch City eingegeben wurden,
    // müssen beide zum Resolver passen.
    if (inputPostal.isNotEmpty && inputCityRaw.isNotEmpty) {
      final bothMatch =
          (inputPostal == postal) &&
          (normInputCity == normResolvedCity || normResolvedCity.isEmpty);
      if (!bothMatch) {
        await _showRegionError(loc.t('avatars.details.postalCity'));
        return;
      }
    } else {
      // Mindestens eine Komponente muss passen
      // Kanonische City für PLZ aus Geo-Service (gebietsabhängig)
      String canonicalCity = '';
      if (postal.isNotEmpty) {
        canonicalCity =
            (await GeoService.lookupCityForPostal(postal, country)) ?? '';
      }
      // Wenn PLZ im gewählten Land ungültig ist → Abbruch
      if (postal.isNotEmpty && canonicalCity.isEmpty) {
        await _showRegionError(loc.t('avatars.details.postalCountry'));
        return;
      }

      if (inputPostal.isNotEmpty && inputCityRaw.isNotEmpty) {
        // Beide eingegeben → beide müssen zum Resolver passen
        final bothMatch =
            (inputPostal == postal) &&
            (canonicalCity.isEmpty
                ? (normInputCity == normResolvedCity ||
                      normResolvedCity.isEmpty)
                : (_normalizeCityForCompare(inputCityRaw) ==
                      _normalizeCityForCompare(canonicalCity)));
        if (!bothMatch) {
          await _showRegionError(loc.t('avatars.details.postalCity'));
          return;
        }
      } else {
        // Mindestens eine Komponente muss passen (City gegen kanonisch, falls vorhanden)
        final postalOk =
            inputPostal.isEmpty || (postal.isNotEmpty && inputPostal == postal);
        final cityCompare = canonicalCity.isNotEmpty ? canonicalCity : city;
        final cityOk =
            normInputCity.isEmpty ||
            _normalizeCityForCompare(cityCompare).isEmpty ||
            normInputCity == _normalizeCityForCompare(cityCompare);
        if (!(postalOk || cityOk)) {
          await _showRegionError(loc.t('avatars.details.postalCity'));
          return;
        }
      }
    }

    // WENN Match gefunden und validiert → DIREKT SPEICHERN ohne Bestätigungs-Dialog
    setState(() {
      _cityController.text = city;
      _postalCodeController.text = postal;
      if (country.isNotEmpty) {
        _countryController.text = country;
      }
      _regionInputController.clear();
      _regionEditing = false;
    });
    _updateDirty();
  }

  Future<void> _showRegionError(String message) async {
    await showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(ctx.watch<LocalizationService>().t('profile.address')),
        content: Text(message),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: Text(
              ctx.watch<LocalizationService>().t('avatars.details.ok'),
            ),
          ),
        ],
      ),
    );
  }

  String _extractPostalFromRaw(String raw) {
    final m = RegExp(r'\b\d{4,10}\b').firstMatch(raw);
    return m?.group(0) ?? '';
  }

  String _extractCityFromRaw(String raw) {
    String s = raw.replaceAll(RegExp(r'\b\d+\b'), '');
    s = s.replaceAll(',', ' ').trim();
    s = s.replaceAll(RegExp(r'\s+'), ' ');
    return s;
  }

  String _normalizeCityForCompare(String s) {
    var t = s.toLowerCase().trim();
    // deutsche Umlaute/ß normalisieren
    t = t
        .replaceAll('ä', 'ae')
        .replaceAll('ö', 'oe')
        .replaceAll('ü', 'ue')
        .replaceAll('ß', 'ss');
    // Sonderzeichen entfernen
    t = t.replaceAll(RegExp(r'[^a-z\s]'), '');
    t = t.replaceAll(RegExp(r'\s+'), ' ');
    return t;
  }

  bool _postalValidForCountry(String postal, String countryCode) {
    if (postal.isEmpty) return true;
    switch (countryCode) {
      case 'DE':
        return RegExp(r'^\d{5}$').hasMatch(postal);
      case 'BD':
        return RegExp(r'^\d{4}$').hasMatch(postal);
      case 'US':
        return RegExp(r'^\d{5}(?:-\d{4})?$').hasMatch(postal);
      default:
        // Fallback: 3-10 Ziffern zulassen
        return RegExp(r'^\d{3,10}$').hasMatch(postal);
    }
  }

  Future<Map<String, String>> _resolveRegion(String rawInput) async {
    final raw = rawInput.trim().replaceAll(RegExp(r'[,\s]+$'), '');
    final selectedCountry = _countryController.text.trim();
    if (raw.isEmpty || selectedCountry.isEmpty) {
      return {'city': '', 'postal': '', 'country': selectedCountry};
    }

    String normalizedCountry = selectedCountry;
    String countryCode = selectedCountry;
    for (final entry in countries) {
      final entryName = (entry['name'] ?? '').trim();
      final entryCode = (entry['code'] ?? '').trim();
      if (entryName.toLowerCase() == selectedCountry.toLowerCase() ||
          entryCode.toLowerCase() == selectedCountry.toLowerCase()) {
        normalizedCountry = entryName;
        countryCode = entryCode;
        break;
      }
    }

    String postal = '';
    String city = '';

    // Erlaube Trennung per Komma oder Space, akzeptiere evtl. nachfolgende Kommata
    final postalCityRegex = RegExp(r'^(\d{3,10})[,\s]+(.+)$');
    final postalOnlyRegex = RegExp(r'^(\d{3,10})[,\s]*$');

    if (postalCityRegex.hasMatch(raw)) {
      final match = postalCityRegex.firstMatch(raw);
      postal = match?.group(1) ?? '';
      city = match?.group(2) ?? '';
    } else if (postalOnlyRegex.hasMatch(raw)) {
      postal = raw;
    } else {
      // Nur als City übernehmen, wenn Buchstaben enthalten sind
      city = RegExp(r'[A-Za-zÄÖÜäöüß]').hasMatch(raw) ? raw : '';
    }

    if (postal.isNotEmpty && city.isEmpty) {
      final foundCity = await GeoService.lookupCityForPostal(
        postal,
        normalizedCountry,
      );
      if (foundCity != null && foundCity.isNotEmpty) {
        city = foundCity;
      }
    } else if (city.isNotEmpty && postal.isEmpty) {
      final foundPostal = await GeoService.lookupPostalForCity(
        city,
        normalizedCountry,
      );
      if (foundPostal != null && foundPostal.isNotEmpty) {
        postal = foundPostal;
      }
    }

    // City bereinigen: nur Buchstaben/Leerzeichen, Ränder trimmen
    final cleanCity = city
        .replaceAll(RegExp(r'^[^A-Za-zÄÖÜäöüß]+'), '')
        .replaceAll(RegExp(r'[^A-Za-zÄÖÜäöüß\s]+'), ' ')
        .replaceAll(RegExp(r'\s+'), ' ')
        .trim();

    return {
      'city': cleanCity,
      'postal': postal.trim(),
      'country': normalizedCountry,
      'countryCode': countryCode,
    };
  }

  String _buildRegionSummary() {
    final parts = <String>[];
    if (_postalCodeController.text.trim().isNotEmpty) {
      parts.add(_postalCodeController.text.trim());
    }
    if (_cityController.text.trim().isNotEmpty) {
      parts.add(_cityController.text.trim());
    }
    if (_countryController.text.trim().isNotEmpty) {
      parts.add(_countryController.text.trim());
    }
    return parts.isEmpty
        ? context.read<LocalizationService>().t('regionSummaryPlaceholder')
        : parts.join(', ');
  }

  // 🎭 Dynamics Methoden ✨

  // _formatCountdown jetzt in DynamicsExpansionTile Widget
  /*
  String _formatCountdown(int seconds) {
    final minutes = seconds ~/ 60;
    final secs = seconds % 60;
    return '${minutes.toString().padLeft(2, '0')}:${secs.toString().padLeft(2, '0')}';
  }
  */

  Future<Duration> _readHeroVideoDuration(String url) {
    final known = _profileDurations[url];
    if (known != null && known > 0) {
      return Future.value(Duration(milliseconds: known));
    }
    Future<Duration> read() async {
      final source = _clipPreviews[url]?.cached(url) ?? url;
      final controller = VideoPlayerController.networkUrl(Uri.parse(source));
      try {
        await controller.initialize().timeout(const Duration(seconds: 15));
        if (controller.value.duration <= Duration.zero) {
          throw const FormatException('Video');
        }
        return controller.value.duration;
      } finally {
        await controller.dispose();
      }
    }

    final visit = AvatarSectionSession.lookup(_avatarData?.id ?? '');
    return visit?.value(('heroDuration', url), read) ?? read();
  }

  Future<void> _checkHeroVideoDuration() async {
    final heroVideoUrl = _getHeroVideoUrl();
    if (heroVideoUrl == null || heroVideoUrl.isEmpty) {
      setState(() {
        _heroVideoDuration = 0;
        _heroVideoTooLong = false;
      });
      return;
    }

    try {
      final duration = await _readHeroVideoDuration(heroVideoUrl);
      if (!mounted || _getHeroVideoUrl() != heroVideoUrl) return;

      setState(() {
        _heroVideoDuration = duration.inMilliseconds / 1000;
        _heroVideoTooLong = duration > ProfileVideoClipDialog.limit;
      });

      debugPrint('🎬 Hero-Video Dauer: ${_heroVideoDuration}s (Max: 10s)');
    } catch (e) {
      if (!mounted || _getHeroVideoUrl() != heroVideoUrl) return;
      debugPrint('❌ Fehler beim Auslesen der Video-Dauer: $e');
      setState(() {
        _heroVideoDuration = 0;
        _heroVideoTooLong = false;
      });
    }
  }

  void _resetToDefaults(String dynamicsId) {
    setState(() {
      _drivingMultipliers[dynamicsId] = 0.41;
      _animationScales[dynamicsId] = 2.0;
      _sourceMaxDims[dynamicsId] = 1600; // Fallback, wird gleich neu berechnet
      _flagsNormalizeLip[dynamicsId] = true;
      _flagsPasteback[dynamicsId] = true;
      _animationRegions[dynamicsId] = 'all';
    });

    // 🎯 Auto-berechne optimalen source-max-dim
    _autoCalculateSourceMaxDim(dynamicsId);

    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(
          context.read<LocalizationService>().t(
            'avatars.details.resetDynamics',
            params: {
              'name': '${_dynamicsData[dynamicsId]?['name'] ?? dynamicsId}',
            },
          ),
        ),
        duration: const Duration(seconds: 2),
      ),
    );
  }

  void _loadDynamicsParameters(String dynamicsId) {
    final data = _dynamicsData[dynamicsId];
    if (data != null && data['parameters'] != null) {
      final params = data['parameters'] as Map<String, dynamic>;
      setState(() {
        _drivingMultipliers[dynamicsId] =
            (params['driving_multiplier'] as num?)?.toDouble() ?? 0.41;
        _animationScales[dynamicsId] =
            (params['scale'] as num?)?.toDouble() ?? 1.7;
        _sourceMaxDims[dynamicsId] = (params['source_max_dim'] as int?) ?? 2048;
        _flagsNormalizeLip[dynamicsId] =
            (params['flag_normalize_lip'] as bool?) ?? true;
        _flagsPasteback[dynamicsId] =
            (params['flag_pasteback'] as bool?) ?? true;
        _animationRegions[dynamicsId] =
            (params['animation_region'] as String?) ?? 'all';
      });
    }
  }

  Future<void> _deleteDynamicsVideo(String dynamicsId) async {
    final avatar = _avatarData;
    final url = dynamicsVideoUrl(_dynamicsData[dynamicsId]);
    if (avatar == null || url == null) return;
    bool current() =>
        mounted &&
        _avatarData?.id == avatar.id &&
        FirebaseAuth.instance.currentUser?.uid == avatar.userId;
    if (!current() || !_deletingDynamics.add(dynamicsId)) return;
    try {
      final dynamicsName =
          (_dynamicsData[dynamicsId]?['name'] as String?) ??
          (dynamicsId == 'basic' ? 'Basic' : dynamicsId);

      // Bestätigung
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: Text(
            context.watch<LocalizationService>().t('avatars.deleteGenerated'),
          ),
          content: Text(
            [
              context.watch<LocalizationService>().t(
                'avatars.details.confirmDeleteFileContent',
                params: {'name': dynamicsName},
              ),
              if (dynamicsId == 'basic')
                context.watch<LocalizationService>().t('avatars.heroFallback'),
            ].join('\n\n'),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: Text(
                context.read<LocalizationService>().t('buttons.cancel'),
              ),
            ),
            TextButton(
              onPressed: () => Navigator.pop(context, true),
              style: TextButton.styleFrom(foregroundColor: Colors.red),
              child: Text(
                context.watch<LocalizationService>().t(
                  'avatars.details.delete',
                ),
              ),
            ),
          ],
        ),
      );

      if (confirmed != true || !current()) return;
      final db = FirebaseFirestore.instance;
      final ref = db.collection('avatars').doc(avatar.id);
      await db.runTransaction((tx) async {
        final data = (await tx.get(ref)).data();
        if (!current() ||
            data?['userId'] != avatar.userId ||
            data?['deleting'] == true ||
            dynamicsVideoUrl(data?['dynamics']?[dynamicsId]) != url) {
          throw StateError('Generation changed');
        }
        tx.update(ref, resetDynamicsFields(dynamicsId));
      });
      if (!current() || dynamicsVideoUrl(_dynamicsData[dynamicsId]) != url)
        return;
      setState(() {
        for (final field in dynamicsOutputs) {
          _dynamicsData[dynamicsId]?.remove(field);
        }
        _dynamicsData[dynamicsId]?['status'] = 'pending';
      });
    } catch (_) {
      if (current())
        _showSystemSnack(
          context.read<LocalizationService>().t('avatars.details.deleteFailed'),
        );
    } finally {
      _deletingDynamics.remove(dynamicsId);
    }
  }

  Future<void> _cancelDynamicsGeneration(String dynamicsId) async {
    final cancel = _cancelRequests[dynamicsId];
    if (cancel == null || !_stoppingDynamics.add(dynamicsId)) return;
    final loc = context.read<LocalizationService>();
    bool current() =>
        mounted &&
        _cancelRequests[dynamicsId] == cancel &&
        _avatarData?.userId == FirebaseAuth.instance.currentUser?.uid;
    setState(() {});
    try {
      final result = await cancel();
      if (!current()) return;
      if (result['status'] == 'refunded' && result['reason'] == 'cancelled') {
        _dynamicsWaiters.remove(dynamicsId);
        _cancelRequests.remove(dynamicsId);
        _dynamicsTimers.remove(dynamicsId)?.cancel();
        _dynamicsTimeRemaining.remove(dynamicsId);
        _generatingDynamics.remove(dynamicsId);
      } else if (result['status'] == 'trainingRunning') {
        _showSystemSnack(loc.t('training.pending'));
      }
    } catch (_) {
      if (current()) _showSystemSnack(loc.t('training.pending'));
    } finally {
      _stoppingDynamics.remove(dynamicsId);
      if (mounted) setState(() {});
    }
  }

  // 🚀 Live Avatar mit bitHuman generieren
  Future<void> _generateLiveAvatar(String model) async {
    if (_avatarData == null) return;
    final loc = context.read<LocalizationService>();

    // Verhindere mehrfaches Starten
    if (_isGeneratingLiveAvatar) {
      debugPrint('⚠️ Live Avatar wird bereits generiert');
      return;
    }

    final heroImageUrl = _getHeroImageUrl();
    final heroAudioUrl = _getHeroAudioUrl();

    if (heroImageUrl == null || heroImageUrl.isEmpty) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(loc.t('avatars.details.needImage')),
            backgroundColor: Colors.orange,
            duration: const Duration(seconds: 3),
          ),
        );
      }
      return;
    }

    if (heroAudioUrl == null || heroAudioUrl.isEmpty) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(loc.t('avatars.details.needAudio')),
            backgroundColor: Colors.orange,
            duration: const Duration(seconds: 3),
          ),
        );
      }
      return;
    }

    final avatarId = _avatarData!.id;
    final firestore = FirebaseFirestore.instance;
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null || _avatarData?.userId != uid) return;
    final route = ModalRoute.of(context);
    bool current() =>
        mounted &&
        route?.isActive != false &&
        FirebaseAuth.instance.currentUser?.uid == uid &&
        _avatarData?.userId == uid &&
        _avatarData?.id == avatarId;
    setState(() => _isGeneratingLiveAvatar = true);
    try {
      final prefs = await SharedPreferences.getInstance();
      final key =
          'bithuman-generation:${firestore.app.options.projectId}:$uid:$avatarId:$model';
      final requestId =
          prefs.getString(key) ?? firestore.collection('avatars').doc().id;
      if (!await prefs.setString(key, requestId)) {
        throw StateError('Generation request could not be saved');
      }
      bool activeRequest() => current() && prefs.getString(key) == requestId;
      if (!activeRequest()) return;
      final ok = await CreditsService.trySpendCredits(
        credits: _creditsPerLiveAvatarGeneration,
        actionType: 'liveAvatar',
        avatarId: avatarId,
        metadata: {'model': model},
        generationRequestId: requestId,
      );
      if (FirebaseAuth.instance.currentUser?.uid != uid) return;
      if (!ok) {
        if (activeRequest() && mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(loc.t('training.insufficient')),
              backgroundColor: Colors.redAccent,
              duration: const Duration(seconds: 4),
              action: SnackBarAction(
                label: loc.t('campaignShop.buyCredits'),
                textColor: Colors.white,
                onPressed: () {
                  Navigator.of(context).pushNamed('/credits-shop');
                },
              ),
            ),
          );
        }
        return;
      }

      if (activeRequest() && mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(loc.t('avatars.details.liveStart')),
            backgroundColor: Colors.blue,
            duration: const Duration(seconds: 3),
          ),
        );
      }

      // Hand off a paid request even if the editor just closed. Only the
      // initiating editor polls it. The server settles abandoned requests.
      final claim = await BitHumanService.createAgent(
        avatarId: avatarId,
        requestId: requestId,
        imageUrl: heroImageUrl,
        audioUrl: heroAudioUrl,
      );

      final generation = await BitHumanService.waitForAgent(
        avatarId,
        requestId,
        claim,
        current: activeRequest,
      );
      if (!activeRequest()) return;
      final status = generation.status;
      final agentId = generation.agentId;
      if (status == 'superseded') {
        if (prefs.getString(key) == requestId) await prefs.remove(key);
        return;
      }
      if ((status == 'failed' || status == 'refunded') &&
          prefs.getString(key) == requestId) {
        await prefs.remove(key);
      }
      if (status == 'ready' && agentId != null) {
        setState(() => _liveAvatarAgentId = agentId);

        // The server commits the avatar and its completed payment together.
        if (prefs.getString(key) == requestId) await prefs.remove(key);

        if (current() && mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(loc.t('avatars.details.liveDone')),
              backgroundColor: Colors.green,
              duration: const Duration(seconds: 5),
            ),
          );
        }
      } else {
        if (current() && mounted) {
          final message = switch (status) {
            'refunded' => loc.t('avatars.details.liveRefunded'),
            'failed' => loc.t('training.failed'),
            _ => loc.t('training.pending'),
          };
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(message),
              backgroundColor: generation.terminal ? Colors.red : Colors.blue,
              duration: Duration(seconds: 5),
            ),
          );
        }
      }
    } catch (_) {
      if (current() && mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              context.read<LocalizationService>().t('training.failed'),
            ),
            backgroundColor: Colors.red,
            duration: const Duration(seconds: 5),
          ),
        );
      }
    } finally {
      if (mounted) {
        setState(() => _isGeneratingLiveAvatar = false);
      }
    }
  }

  Future<bool> _confirmTrainingCharge(String title, int credits) async {
    final labels = MaterialLocalizations.of(context);
    return await showDialog<bool>(
          context: context,
          builder: (ctx) => AlertDialog(
            title: Text(title),
            content: Text(
              "$credits ${ctx.watch<LocalizationService>().t('campaignShop.creditUnit')}",
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx, false),
                child: Text(labels.cancelButtonLabel),
              ),
              TextButton(
                onPressed: () => Navigator.pop(ctx, true),
                child: Text(labels.okButtonLabel),
              ),
            ],
          ),
        ) ??
        false;
  }

  Future<void> _generateDynamics(String dynamicsId) async {
    final avatar = _avatarData;
    final login = currentOwnerLogin();
    if (avatar == null ||
        login == null ||
        avatar.userId != login.uid ||
        _generatingDynamics.contains(dynamicsId)) {
      return;
    }
    final loc = context.read<LocalizationService>();
    if ((_getHeroVideoUrl() ?? '').isEmpty) {
      _showSystemSnack(loc.t('avatars.details.needVideo'));
      return;
    }
    if ((_getHeroImageUrl() ?? '').isEmpty) {
      _showSystemSnack(loc.t('avatars.details.needImage'));
      return;
    }
    final waiter = Object();
    _dynamicsWaiters[dynamicsId] = waiter;
    final source = jsonEncode([_getHeroImageUrl(), _getHeroVideoUrl()]);
    final parameters = {
      'driving_multiplier': _drivingMultipliers[dynamicsId] ?? 0.41,
      'scale': _animationScales[dynamicsId] ?? 1.7,
      'source_max_dim': _sourceMaxDims[dynamicsId] ?? 1600,
      'animation_region': _animationRegions[dynamicsId] ?? 'all',
      'flag_normalize_lip': _flagsNormalizeLip[dynamicsId] ?? true,
      'flag_pasteback': _flagsPasteback[dynamicsId] ?? true,
    };
    bool watching() =>
        mounted &&
        _dynamicsWaiters[dynamicsId] == waiter &&
        _avatarData?.id == avatar.id &&
        _avatarData?.userId == login.uid &&
        currentOwnerLogin() == login;
    setState(() => _generatingDynamics.add(dynamicsId));
    try {
      var maxCredits = 0;
      if (avatar.training?['dynamicsFreeUsed'] == true) {
        if (!await _confirmTrainingCharge(
          'Dynamics',
          _creditsPerDynamicsGeneration,
        ))
          return;
        maxCredits = _creditsPerDynamicsGeneration;
      }

      String? activeRequestId;
      Future<Map<String, dynamic>> submit({bool cancel = false}) =>
          AvatarTrainingService.generate(
            uid: login.uid,
            avatarId: avatar.id,
            service: 'dynamics',
            dynamicsId: dynamicsId,
            dynamicsSource: source,
            cancel: cancel,
            resumeRequestId: activeRequestId,
            maxCredits: maxCredits,
            parameters: parameters,
          );

      if (!watching()) return;
      Map<String, dynamic> result;
      try {
        result = await submit();
      } on FirebaseFunctionsException catch (error) {
        // A second device may have consumed the free run since the screen opened.
        if (error.message != 'CONFIRM_CREDITS' || maxCredits != 0) rethrow;
        if (!watching() ||
            !await _confirmTrainingCharge(
              'Dynamics',
              _creditsPerDynamicsGeneration,
            ) ||
            !watching())
          return;
        maxCredits = _creditsPerDynamicsGeneration;
        result = await submit();
      }
      final deadline = DateTime.now().add(const Duration(seconds: 120));
      if (!watching()) return;
      if (result['status'] == 'trainingRunning') {
        activeRequestId = result['requestId'] as String;
        _cancelRequests[dynamicsId] = () => submit(cancel: true);
        setState(() => _dynamicsTimeRemaining[dynamicsId] = 120);
        _dynamicsTimers[dynamicsId]?.cancel();
        _dynamicsTimers[dynamicsId] = Timer.periodic(
          const Duration(seconds: 1),
          (timer) {
            if (!watching()) {
              timer.cancel();
              return;
            }
            if (!DateTime.now().isBefore(deadline)) timer.cancel();
            setState(
              () => _dynamicsTimeRemaining[dynamicsId] = deadline
                  .difference(DateTime.now())
                  .inSeconds
                  .clamp(0, 120),
            );
          },
        );
      }
      // The display estimate is shorter than the worker's runtime. Keep
      // polling the same reservation through server-side reconciliation.
      var networkPending = false;
      while (result['status'] == 'trainingRunning') {
        await Future<void>.delayed(
          Duration(
            seconds: !networkPending && DateTime.now().isBefore(deadline)
                ? 5
                : 20,
          ),
        );
        if (!watching()) return;
        try {
          result = await submit();
          networkPending = false;
        } on FirebaseFunctionsException catch (error) {
          if (!watching()) return;
          if (!const {
            'unavailable',
            'deadline-exceeded',
            'internal',
            'unknown',
            'aborted',
          }.contains(error.code)) {
            rethrow;
          }
          if (!networkPending) _showSystemSnack(loc.t('training.pending'));
          networkPending = true;
        }
        if (!watching()) return;
      }
      if (!watching()) return;
      if (result['status'] == 'ready') {
        // The confirmation commits the free-run flag. Keep the current form,
        // media and controls, including edits made during generation.
        setState(() {
          _avatarData = _avatarData!.copyWith(
            training: {...?_avatarData!.training, 'dynamicsFreeUsed': true},
          );
        });
        final requestId = result['requestId'];
        if (_dynamicsData[dynamicsId]?['generationRequestId'] != requestId) {
          final DocumentSnapshot<Map<String, dynamic>> snapshot;
          try {
            snapshot = await AvatarSectionSession.avatar(
              avatar.id,
              fresh: true,
            );
          } on FirebaseException {
            // Generation already succeeded. The listener can deliver the output
            // when the connection resumes, without prompting a paid retry.
            return;
          }
          if (!watching() ||
              source != jsonEncode([_getHeroImageUrl(), _getHeroVideoUrl()])) {
            return;
          }
          final data = snapshot.data();
          final output = data?['dynamics']?[dynamicsId];
          if (data?['userId'] == login.uid &&
              data?['deleting'] != true &&
              output is Map &&
              output['status'] == 'ready' &&
              output['generationRequestId'] == requestId) {
            setState(() {
              _dynamicsData[dynamicsId] = Map<String, dynamic>.from(output);
            });
          }
        }
      } else if (result['status'] == 'refunded') {
        if (result['reason'] != 'cancelled')
          _showSystemSnack(loc.t('training.failed'));
      } else {
        _showSystemSnack(loc.t('training.pending'));
      }
    } on FirebaseFunctionsException catch (e) {
      if (watching())
        _showSystemSnack(
          e.message == 'NOT_ENOUGH_CREDITS'
              ? loc.t('training.insufficient')
              : loc.t('training.failed'),
        );
    } catch (_) {
      if (watching()) _showSystemSnack(loc.t('training.failed'));
    } finally {
      if (_dynamicsWaiters[dynamicsId] == waiter) {
        _dynamicsWaiters.remove(dynamicsId);
        _cancelRequests.remove(dynamicsId);
        _dynamicsTimeRemaining.remove(dynamicsId);
        _dynamicsTimers.remove(dynamicsId)?.cancel();
        if (mounted) setState(() => _generatingDynamics.remove(dynamicsId));
      }
    }
  }

  Future<void> _showCreateDynamicsDialog() async {
    final controller = TextEditingController();
    final icons = {
      'Lachen': '😄',
      'Herz': '❤️',
      'Traurig': '😢',
      'Daumen hoch': '👍',
      'Überrascht': '😮',
      'Wütend': '😠',
    };

    String? selectedIcon;

    final result = await showDialog<Map<String, String>>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) => AlertDialog(
          backgroundColor: const Color(0xFF1A1A1A),
          title: const Text(
            'Neue Dynamics anlegen',
            style: TextStyle(color: Colors.white),
          ),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: controller,
                style: const TextStyle(color: Colors.white),
                decoration: InputDecoration(
                  hintText: 'Name (z.B. Lachen)',
                  hintStyle: TextStyle(
                    color: Colors.white.withValues(alpha: 0.5),
                  ),
                  enabledBorder: UnderlineInputBorder(
                    borderSide: BorderSide(
                      color: Colors.white.withValues(alpha: 0.3),
                    ),
                  ),
                  focusedBorder: const UnderlineInputBorder(
                    borderSide: BorderSide(color: AppColors.magenta),
                  ),
                ),
              ),
              const SizedBox(height: 16),
              const Text(
                'Oder wähle ein Preset:',
                style: TextStyle(color: Colors.white70, fontSize: 13),
              ),
              const SizedBox(height: 8),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: icons.entries.map((e) {
                  final isSelected = selectedIcon == e.key;
                  return GestureDetector(
                    onTap: () {
                      setDialogState(() {
                        selectedIcon = e.key;
                        controller.text = e.key;
                      });
                    },
                    child: Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 12,
                        vertical: 8,
                      ),
                      decoration: BoxDecoration(
                        color: isSelected
                            ? AppColors.magenta.withValues(alpha: 0.3)
                            : Colors.white.withValues(alpha: 0.1),
                        borderRadius: BorderRadius.circular(8),
                        border: Border.all(
                          color: isSelected
                              ? AppColors.magenta
                              : Colors.white.withValues(alpha: 0.3),
                        ),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(e.value, style: const TextStyle(fontSize: 16)),
                          const SizedBox(width: 4),
                          Text(
                            e.key,
                            style: const TextStyle(
                              color: Colors.white,
                              fontSize: 13,
                            ),
                          ),
                        ],
                      ),
                    ),
                  );
                }).toList(),
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: Text(
                context.read<LocalizationService>().t('buttons.cancel'),
              ),
            ),
            ElevatedButton(
              onPressed: () {
                final name = controller.text.trim();
                if (name.isNotEmpty) {
                  Navigator.pop(ctx, {'name': name, 'icon': selectedIcon});
                }
              },
              style: ElevatedButton.styleFrom(
                backgroundColor: AppColors.magenta,
              ),
              child: const Text('Anlegen'),
            ),
          ],
        ),
      ),
    );

    if (result != null && result['name'] != null && _avatarData != null) {
      try {
        final dynamicsId = result['name']!.toLowerCase().replaceAll(' ', '_');
        final newDynamicsData = {
          'name': result['name'],
          'icon': result['icon'],
          'status': 'pending',
          'parameters': {
            'driving_multiplier': 0.41,
            'scale': 1.7,
            'source_max_dim': 2048,
            'flag_normalize_lip': true,
            'flag_pasteback': true,
            'animation_region': 'all',
          },
        };

        // Firestore persistieren
        await FirebaseFirestore.instance
            .collection('avatars')
            .doc(_avatarData!.id)
            .update({'dynamics.$dynamicsId': newDynamicsData});

        setState(() {
          _dynamicsData[dynamicsId] = newDynamicsData;
          // Setze Default-Parameter für neue Dynamics
          _drivingMultipliers[dynamicsId] = 0.41;
          _animationScales[dynamicsId] = 2.0;
          _sourceMaxDims[dynamicsId] = 1600; // Wird automatisch berechnet
          _flagsNormalizeLip[dynamicsId] = true;
          _flagsPasteback[dynamicsId] = true;
          _animationRegions[dynamicsId] = 'all';
        });

        // 🎯 Auto-berechne optimalen source-max-dim für neue Dynamics
        _autoCalculateSourceMaxDim(dynamicsId);

        // Hinweis: Video hochladen
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(
                'Dynamics "${result['name']}" angelegt! Bitte Parameter anpassen und generieren.',
              ),
              duration: const Duration(seconds: 4),
              backgroundColor: AppColors.primaryGreen,
            ),
          );
        }
      } catch (e) {
        debugPrint('❌ Fehler beim Anlegen der Dynamics: $e');
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text('Fehler beim Anlegen: $e'),
              backgroundColor: Colors.red,
            ),
          );
        }
      }
    }
  }

  Future<void> _loadDynamicsData(
    String avatarId, {
    DocumentSnapshot<Map<String, dynamic>>? snapshot,
  }) async {
    // Lade Dynamics-Daten aus Firestore
    try {
      final doc =
          snapshot ??
          await FirebaseFirestore.instance
              .collection('avatars')
              .doc(avatarId)
              .get();

      if (!mounted || !doc.exists || _avatarData?.id != avatarId) return;

      final data = doc.data();
      if (data == null) return;

      final dynamics = data['dynamics'] as Map<String, dynamic>?;
      if (dynamics == null || dynamics.isEmpty) return;
      final changed = <String>{
        for (final entry in dynamics.entries)
          if (!_generatingDynamics.contains(entry.key) &&
              (snapshot == null ||
                  !_dynamicsData.containsKey(entry.key) ||
                  !mapEquals(
                    _dynamicsData[entry.key]?['parameters'] as Map?,
                    (entry.value as Map)['parameters'] as Map?,
                  )))
            entry.key,
      };

      setState(() {
        _dynamicsData = Map<String, Map<String, dynamic>>.from(
          dynamics.map((k, v) {
            final dynamicsMap = Map<String, dynamic>.from(v as Map);
            // Setze Default-Status auf 'pending', falls nicht vorhanden
            if (!dynamicsMap.containsKey('status') ||
                dynamicsMap['status'] == null) {
              dynamicsMap['status'] = 'pending';
            }
            return MapEntry(k, dynamicsMap);
          }),
        );

        // Unrelated changes must not reset unsaved controls.
        for (final dynamicsId in changed) {
          _loadDynamicsParameters(dynamicsId);
        }
      });

      debugPrint('✅ Dynamics-Daten geladen: ${_dynamicsData.keys.join(', ')}');

      // 🚀 Modal.com: Timer-Restore nicht mehr nötig (synchrone Generierung)
      // for (final dynamicsId in _dynamicsData.keys) {
      //   _restoreGeneratingTimer(dynamicsId);
      // }

      for (final dynamicsId in changed) {
        await _autoCalculateSourceMaxDim(dynamicsId);
      }
    } catch (e) {
      debugPrint('❌ Fehler beim Laden der Dynamics-Daten: $e');
    }
  }

  // Hinweis: initState existiert bereits weiter oben und setzt alles auf.
  // Zusätzliche Initialisierung erfolgt in _applyAvatar(), wo wir den Listener starten.

  void _syncProfileVideos(String avatarId, Map<String, dynamic> data) {
    // A listener can still be delivering the pre-delete or pre-trim snapshot.
    // Reject it before it can cancel an edit or repopulate either tile.
    final stamp = switch (data['updatedAt']) {
      int value => value,
      Timestamp value => value.millisecondsSinceEpoch,
      _ => null,
    };
    if (stamp != null && stamp < (_lastVideoWrite ?? 0)) return;
    final media = ProfileMedia.fromAvatar(data, video: true);
    // Another editor can publish a replacement while FFmpeg is still
    // processing this source. Never stop our own pending transaction.
    for (final entry in _videoSaves.entries) {
      if (entry.value.progress.value != 100 &&
          !media.urls.contains(entry.key)) {
        entry.value.cancel();
      }
    }
    if (listEquals(_videoUrls, media.urls) &&
        _getHeroVideoUrl() == media.hero &&
        mapEquals(_videoAudioEnabled, media.audio)) {
      return;
    }
    // Use the existing owner stream. Keep drafts and the playing hero intact.
    _applyProfileMediaUpdate(avatarId, (
      media: media,
      training: {if (media.hero != null) 'heroVideoUrl': media.hero},
      resetDynamics: false,
      fields: {
        'training.heroVideoUrl': media.hero,
        if (stamp != null) 'updatedAt': stamp,
      },
    ));
  }

  void _startDynamicsListener(String avatarId) {
    _avatarDocSubscription?.cancel();
    final login = currentOwnerLogin();
    if (login == null || _avatarData?.userId != login.uid) return;
    _avatarDocSubscription = FirebaseFirestore.instance
        .collection('avatars')
        .doc(avatarId)
        .snapshots(includeMetadataChanges: true)
        .listen((snap) {
          if (!mounted ||
              _avatarData?.id != avatarId ||
              currentOwnerLogin() != login) {
            return;
          }
          final data = snap.data();
          if (data == null ||
              data['userId'] != login.uid ||
              data['deleting'] == true) {
            return;
          }
          if (!snap.metadata.isFromCache && !snap.metadata.hasPendingWrites) {
            _syncProfileVideos(avatarId, data);
          }
          final dynamics = data['dynamics'] as Map<String, dynamic>?;
          if (dynamics == null) return;
          if (dynamics.values.any(
            (entry) => entry is Map && entry['status'] == 'ready',
          )) {
            // The submitting action releases its own timer after server confirmation.
            // Lade Daten neu, damit URLs/Chunks im UI erscheinen
            _loadDynamicsData(avatarId, snapshot: snap);
          }
        });
  }

  bool get _deletingVideos =>
      _selectedRemoteVideos.isNotEmpty || _selectedLocalVideos.isNotEmpty;

  bool _isSelectedVideo(String url) {
    final active = _getHeroVideoUrl();
    return active != null && ProfileMedia.key(active) == ProfileMedia.key(url);
  }

  bool _videoCurrent(String url) =>
      mounted &&
      !_deletions.pending(url, video: true) &&
      _avatarData?.userId == FirebaseAuth.instance.currentUser?.uid &&
      _videoUrls.contains(url) &&
      (!_guided || _isSelectedVideo(url));

  Future<void> _showVideoTrimDialog() async {
    final url = _getHeroVideoUrl();
    if (url == null) return;
    await _editHeroVideo(url);
  }

  void _resumeTrimPoster() {
    final session = _deletions;
    final poster = session.pendingTrimPoster;
    if (poster == null) return;
    final url = poster.url;
    if (!_videoCurrent(url)) {
      session.pendingTrimPoster = null;
      unawaited(_initInlineFromHero());
      return;
    }
    final action = _lastProfileAction;
    // Do not mount another web video surface during the route transition.
    final animation = ModalRoute.of(context)?.animation;
    if (animation != null && animation.status == AnimationStatus.forward) {
      void onStatus(AnimationStatus status) {
        animation.removeStatusListener(onStatus);
        if (status == AnimationStatus.completed &&
            mounted &&
            identical(session, _deletions) &&
            identical(action, _lastProfileAction)) {
          _resumeTrimPoster();
        }
      }

      animation.addStatusListener(onStatus);
      return;
    }
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      if (!mounted ||
          !identical(session, _deletions) ||
          session.pendingTrimPoster?.url != url ||
          !_videoCurrent(url) ||
          ModalRoute.isCurrentOf(context) != true) {
        return;
      }
      session.pendingTrimPoster = null;
      if (_mediaTab == 'videos' &&
          identical(action, _lastProfileAction) &&
          !_profileMediaBusy) {
        await _runProfileAction(
          () => _chooseGuideVideoPoster(url, bytes: poster.bytes),
        );
      }
      if (mounted && identical(session, _deletions)) {
        await _initInlineFromHero();
      }
    });
    WidgetsBinding.instance.ensureVisualUpdate();
  }

  int? _savedPosterPosition(AvatarSectionSession? visit, String url) {
    final poster = _thumbUrlForMedia(url);
    if (visit == null || poster == null) return null;
    final cached = visit.galleryCache.posterPosition(url, poster);
    if (cached != null) return cached;
    final rows =
        _mediaSvc.loadedByType(visit, AvatarMediaType.video) ??
        visit.galleryCache.media(AvatarMediaType.video);
    if (rows == null) return null;
    for (final row in rows) {
      if (row.posterPositionMs == null ||
          row.thumbUrl != poster ||
          ProfileMedia.galleryKey(row.url) != ProfileMedia.galleryKey(url)) {
        continue;
      }
      final pair = jsonEncode([row.url, poster]);
      if (sha256.convert(utf8.encode(pair)).toString() == row.posterRevision) {
        return row.posterPositionMs;
      }
    }
    return null;
  }

  Future<void> _chooseGuideVideoPoster(String url, {Uint8List? bytes}) async {
    if (!await _canContinueProfileAction() ||
        !mounted ||
        !_videoCurrent(url) ||
        _pendingVideoPosters.containsKey(url) ||
        ModalRoute.of(context)?.isCurrent != true ||
        (!_guided && _mediaTab != 'videos')) {
      return;
    }
    final login = currentOwnerLogin();
    final cache = _clipPreview(url);
    final draft = widget.guideDraft;
    draft?.edit('poster', ProfileMedia.key(url));
    final id = _avatarData!.id;
    final loadError = context.read<LocalizationService>().t(
      'avatars.details.videoLoadFailed',
    );
    final previous = _guidePoster;
    final visit = AvatarSectionSession.lookup(id);
    int? selectionMs;
    final previewUrl = kIsWeb && bytes != null
        ? cache.remember(
            url,
            bytes,
            FirebaseStorageService.videoContentType(_fileNameFromUrl(url)),
          )
        : cache.cached(url);
    bool current() =>
        _videoCurrent(url) &&
        _avatarData?.id == id &&
        currentOwnerLogin() == login;
    try {
      await showVideoThumbnailSelector(
        context: context,
        videoUrl: url,
        previewUrl: previewUrl,
        previewCache: cache,
        avatarId: id,
        resolveVideo: () async {
          final docs = await _profileMediaDocs(id, url, video: true);
          if (docs.isEmpty ||
              !FirebaseStorageService.sameObject(
                docs.single.data()['url'] as String?,
                url,
              )) {
            throw StateError(loadError);
          }
          return docs.single;
        },
        initialPositionMs: draft?.posterMs ?? _savedPosterPosition(visit, url),
        onPositionChanged: (ms) {
          if (draft == null || _getHeroVideoUrl() != url) return;
          draft.posterMs = ms;
          draft.sharePosition();
        },
        onSelected: (position, frame) {
          if (!current()) return;
          selectionMs = position.inMilliseconds;
          draft?.edit(null, ProfileMedia.key(url));
          setState(() {
            _foregroundProfileAction = null;
            if (!_guided) {
              _pendingVideoPosters[url] = frame;
              if (_visibleHeroVideo() == url) _showPosterUntilPlay = url;
              return;
            }
            _guidePoster = (
              videoUrl: url,
              frame: frame,
              position: position,
              confirmedUrl: null,
            );
          });
        },
        onComplete: (posterUrl) {
          if (login == currentOwnerLogin() &&
              visit?.confirmedAvatar != null &&
              selectionMs != null) {
            visit!.galleryCache.confirmPoster(url, posterUrl, selectionMs!);
          }
          if (!current()) return;
          setState(() {
            _mediaThumbUrls[ProfileMedia.key(url)] = posterUrl;
            // Keep the accepted selection visible while the published JPEG
            // decodes. The initial upload frame is obsolete at this point.
            if (!_guided) {
              final frame = _pendingVideoPosters[url];
              if (frame == null) {
                _localFrames.remove(url);
              } else {
                _localFrames[url] = frame;
              }
            }
            if (_guided) {
              _guidePoster = (
                videoUrl: url,
                frame: _guidePoster?.frame,
                position: _guidePoster?.position,
                confirmedUrl: posterUrl,
              );
            }
          });
        },
      );
    } catch (_) {
      if (current() && _guided) setState(() => _guidePoster = previous);
      rethrow;
    } finally {
      if (current() && !_guided) {
        setState(() => _pendingVideoPosters.remove(url));
      }
      if (mounted && _getHeroVideoUrl() == url && draft?.editor == 'poster') {
        draft?.edit(null, ProfileMedia.key(url));
      }
    }
  }

  Future<void> _editHeroVideo(
    String url, {
    bool selectAfterTrim = false,
  }) async {
    if (!await _canContinueProfileAction() ||
        !mounted ||
        !_videoCurrent(url) ||
        _pendingVideoPosters.containsKey(url) ||
        _videoSaves.containsKey(url)) {
      return;
    }
    final login = currentOwnerLogin();
    final id = _avatarData!.id;
    final selected = _getHeroVideoUrl();
    final wasHero = _isSelectedVideo(url);
    unawaited(_inlineVideoController?.pause());
    final draft = widget.guideDraft;
    draft?.edit('trim', ProfileMedia.key(url));
    final clip = await showDialog<ProfileVideoClip>(
      context: context,
      barrierDismissible: false,
      builder: (_) => ProfileVideoClipDialog.stored(
        url,
        preview: _clipPreview(url),
        setup: _guided,
        initialStartMs: draft?.startMs,
        initialEndMs: draft?.endMs,
        onRangeCommitted: () {
          if (_getHeroVideoUrl() == url) draft?.sharePosition();
        },
        onRangeChanged: (start, end) {
          if (draft == null || _getHeroVideoUrl() != url) return;
          draft.startMs = start;
          draft.endMs = end;
          unawaited(draft.save());
        },
      ),
    );
    if (mounted && clip == null && _getHeroVideoUrl() == url) {
      draft?.edit(null, ProfileMedia.key(url));
    }
    if (clip == null ||
        !await _canContinueProfileAction() ||
        !_videoCurrent(url) ||
        login != currentOwnerLogin() ||
        _avatarData?.id != id ||
        wasHero != _isSelectedVideo(url) ||
        (selectAfterTrim && selected != _getHeroVideoUrl())) {
      return;
    }
    if (clip.wholeVideo) {
      if (selectAfterTrim) await _setHeroVideo(url, checked: true);
      await _chooseGuideVideoPoster(url);
    } else {
      await _trimProfileVideo(
        url,
        clip: clip,
        selectAfterTrim: selectAfterTrim,
      );
    }
    if (mounted && draft != null && draft.editor == 'trim') {
      draft.edit(null, draft.video);
    }
  }

  Future<void> _trimProfileVideo(
    String url, {
    required bool selectAfterTrim,
    required ProfileVideoClip clip,
    String? expectedDocumentId,
    Object? editAction,
  }) async {
    final id = _avatarData!.id;
    final login = currentOwnerLogin();
    final selected = _getHeroVideoUrl();
    final hero = _isSelectedVideo(url);
    final changesHero = hero || selectAfterTrim;
    bool current() =>
        _videoCurrent(url) &&
        _avatarData?.id == id &&
        currentOwnerLogin() == login &&
        hero == _isSelectedVideo(url) &&
        (!selectAfterTrim || selected == _getHeroVideoUrl());
    final docs = await _profileMediaDocs(id, url, video: true);
    if (!mounted || !current()) return;
    if (expectedDocumentId != null &&
        (docs.length != 1 ||
            docs.single.id != expectedDocumentId ||
            docs.single.data()['url'] != url)) {
      throw StateError('Profile video changed');
    }
    final fallback = FirebaseFirestore.instance
        .collection('avatars')
        .doc(id)
        .collection('videos')
        .doc();
    String? confirmedDynamics;
    final foreground = editAction ?? _foregroundProfileAction;
    final guided = _guided;
    final editorRoute = ModalRoute.of(context);
    final session = _deletions;
    ProfileVideoSave? saving;
    bool ownsCut() =>
        login != null &&
        currentOwnerLogin() == login &&
        (guided
            ? current()
            : saving != null &&
                  identical(
                    session.videoSaves[url]?.progress,
                    saving?.progress,
                  ) &&
                  !session.pending(url, video: true));
    final local = web.ProfileClipPreview();
    final frame = Completer<Uint8List?>();
    Uint8List? encoded;
    final String? result;
    try {
      result = await VideoTrimService.showTrimDialogAndTrim(
        context: context,
        videoUrl: url,
        avatarId: id,
        // The editor and duration policy apply to every profile slot. Only
        // replacing the selected slot (or a star tap) can change Dynamics.
        heroVideo: true,
        selectedSeconds: RangeValues(clip.startMs / 1000, clip.endMs / 1000),
        onEncoded: (bytes) {
          if (!kIsWeb || !ownsCut()) return;
          encoded = bytes;
          if (!guided) {
            frame.complete(
              web.readVideoPoster(local.remember(url, bytes, 'video/mp4')),
            );
          }
        },
        progressBuilder: guided
            ? null
            : (ctx) => _videoSavingStatus(ctx, saving!),
        onStarted: guided
            ? null
            : (operation) {
                final save = (
                  name: _fileNameFromUrl(url),
                  progress: operation.progress,
                  frame: kIsWeb ? frame.future : null,
                  cancel: operation.cancel,
                );
                if (!current() || !session.startTrim(url, save)) {
                  operation.cancel();
                  return;
                }
                saving = save;
                if (identical(_foregroundProfileAction, foreground)) {
                  setState(() => _foregroundProfileAction = null);
                }
              },
        beforeTrim: () async {
          if (!changesHero) return current();
          confirmedDynamics = dynamicsVideoUrl(_dynamicsData['basic']);
          return await _confirmDynamicsChange() && current();
        },
        documentId: docs.isEmpty ? fallback.id : docs.single.id,
        persistResult: (replacement, durationMs, job) async {
          if (!ownsCut()) throw StateError('Profile video changed');
          Map<String, dynamic> fields(Map<String, dynamic> row) =>
              MediaService.trimmedVideoFields(
                row,
                sourceUrl: url,
                replacement: replacement,
                storagePath: FirebaseStorageService.pathFromUrl(replacement),
                durationMs: durationMs,
              );
          final update = await _writeProfileMedia(
            avatarId: id,
            video: true,
            backgroundOwner: guided ? null : login,
            change: (media) {
              if (!ownsCut() ||
                  hero != media.isHero(url) ||
                  (selectAfterTrim && selected != media.hero)) {
                throw StateError('Hero selection changed');
              }
              media.replace(url, replacement);
              if (selectAfterTrim) media.select(replacement);
            },
            originals: docs,
            invalidateDynamics: changesHero,
            confirmedDynamicsUrl: confirmedDynamics,
            writeDocuments: (tx, current) {
              job.publish(tx);
              final evidence = job.evidence(tx, replacement);
              for (final doc in docs) {
                tx.update(doc.reference, {
                  ...fields(current[doc.id]!),
                  // A separate JPEG can show a frame outside the new cut.
                  if (current[doc.id]!['thumbUrl'] != null)
                    'thumbUrl': FieldValue.delete(),
                  ...evidence,
                });
              }
              if (docs.isEmpty) {
                tx.set(fallback, {
                  'mediaCreatedAt': FieldValue.serverTimestamp(),
                  ...AvatarMedia(
                    id: fallback.id,
                    avatarId: id,
                    type: AvatarMediaType.video,
                    url: replacement,
                    durationMs: durationMs,
                    originalFileName: _fileNameFromUrl(url),
                    createdAt: DateTime.now().millisecondsSinceEpoch,
                  ).toMap(),
                  ...fields(const {}),
                  ...evidence,
                  'isFree': true,
                });
              }
            },
          );
          if (!guided && currentOwnerLogin() == login) {
            session.confirmTrim(
              update,
              offerPoster:
                  mounted &&
                      identical(session, _deletions) &&
                      _mediaTab == 'videos' &&
                      editorRoute?.isActive == true &&
                      editorRoute?.animation?.status != AnimationStatus.reverse
                  ? null
                  : (url: replacement, bytes: encoded),
            );
          }
          if (mounted &&
              currentOwnerLogin() == login &&
              _avatarData?.id == id &&
              _videoUrls.contains(replacement)) {
            _profileDurations[replacement] = durationMs;
            if (encoded != null &&
                (_clipPreviews.length < 2 || !_profileMediaBusy || _guided)) {
              _clipPreview(
                replacement,
              ).remember(replacement, encoded!, 'video/mp4');
            }
          }
        },
      );
    } finally {
      if (!frame.isCompleted) frame.complete(null);
      local.dispose();
      if (saving case final save?) session.finishTrim(url, save);
    }
    if (result == null) {
      // Only offer the confirmed cut of this exact document and source.
      // A discarded local encode must never supply its frames.
      bool canResume() =>
          mounted &&
          !guided &&
          saving != null &&
          identical(session, _deletions) &&
          id == _avatarData?.id &&
          login == currentOwnerLogin() &&
          !_videoUrls.contains(url) &&
          identical(_lastProfileAction, foreground) &&
          !_profileMediaBusy &&
          _mediaTab == 'videos' &&
          editorRoute?.isCurrent == true;
      if (docs.length == 1 && canResume()) {
        final row = (await docs.single.reference.get(
          const GetOptions(source: Source.server),
        )).data();
        final replacement = row?['url'];
        if (canResume() &&
            row?['trimSourceUrl'] == url &&
            replacement is String &&
            _videoCurrent(replacement)) {
          await _runProfileAction(() => _chooseGuideVideoPoster(replacement));
        }
      }
      return;
    }
    final newUrl = result;
    if (!_videoCurrent(newUrl) ||
        login != currentOwnerLogin() ||
        id != _avatarData?.id) {
      return;
    }
    if (mounted) {
      setState(() {
        _mediaOriginalNames[ProfileMedia.key(newUrl)] = _fileNameFromUrl(url);
        _mediaOriginalNames.remove(ProfileMedia.key(url));
        _mediaThumbUrls.remove(ProfileMedia.key(url));
      });
    }
    if (mounted && kIsWeb && !changesHero) {
      setState(() => _recentlyTrimmedVideoUrls.add(newUrl));
    }
    unawaited(_watchVideoThumb(id, newUrl));
    if (!_guided) {
      // Changing tabs clears the action. If the owner has returned to
      // videos without starting a different edit, still offer the frame.
      if (_mediaTab != 'videos' ||
          (_lastProfileAction != null &&
              !identical(_lastProfileAction, foreground)) ||
          _foregroundProfileAction != null) {
        return;
      }
      _foregroundProfileAction = foreground;
    }
    await _chooseGuideVideoPoster(newUrl, bytes: encoded);
  }
}

// _CropFramePainter ungenutzt entfernt
