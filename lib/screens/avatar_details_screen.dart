import 'package:flutter/material.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'dart:ui' as ui;
import 'package:crop_your_image/crop_your_image.dart' as cyi;
import 'package:file_picker/file_picker.dart';
import 'package:firebase_storage/firebase_storage.dart';
import 'package:flutter_dotenv/flutter_dotenv.dart';
import 'package:http/http.dart' as http;
import 'package:image_picker/image_picker.dart';
import 'package:just_audio/just_audio.dart';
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
import '../services/bithuman_service.dart';
import '../services/credits_service.dart';
import '../services/elevenlabs_service.dart';
import '../services/env_service.dart';
import '../services/firebase_storage_service.dart';
import '../services/geo_service.dart';
import '../services/localization_service.dart';
import '../services/media_service.dart';
import '../services/avatar_section_session.dart';
import '../services/video_trim_service.dart';
import '../models/media_models.dart';
import '../models/profile_media.dart';
import '../widgets/media/media_progress_dialog.dart';
import '../widgets/media/profile_image_crop_dialog.dart';
import '../theme/app_theme.dart';
import '../widgets/avatar_bottom_nav_bar.dart';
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

class AvatarDetailsScreen extends StatefulWidget {
  const AvatarDetailsScreen({super.key});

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
  bool _slugPulse = false;
  Timer? _slugPulseTimer;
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
  String? _pendingAvatarId; // für Navigation mit nur avatarId
  final List<String> _imageUrls = [];
  final List<String> _videoUrls = [];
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

  bool _profileMediaBusy = false;

  Future<void> _runProfileAction(Future<void> Function() action) async {
    if (_profileMediaBusy || _avatarData == null || !mounted) return;
    setState(() => _profileMediaBusy = true);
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
      if (mounted) setState(() => _profileMediaBusy = false);
    }
  }

  Future<void> _writeProfileMedia({
    required String avatarId,
    required bool video,
    required void Function(ProfileMedia) change,
    void Function(Transaction)? writeDocuments,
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
      for (final source in originals) {
        final latest = await tx.get(source.reference);
        if (latest.data()?['url'] != source.data()['url']) {
          throw StateError('Media has changed');
        }
      }
      final media = ProfileMedia.fromAvatar(data, video: video);
      final previousSelection = media.hero;
      change(media);
      // A first upload may set a default, but must never invalidate an existing generated video silently.
      if (video &&
          retrain &&
          previousSelection == null &&
          data['dynamics']?['basic']?['video_url'] != null) {
        media.hero = null;
      }
      final resetDynamics =
          invalidateDynamics ||
          (video && retrain && previousSelection == null && media.hero != null);
      final training = Map<String, dynamic>.from(data['training'] ?? {});
      final update = <String, dynamic>{
        'updatedAt': DateTime.now().millisecondsSinceEpoch,
      };
      if (video) {
        update['videoUrls'] = media.urls;
        update['videoAudioEnabled'] = media.audio;
        update['training.heroVideoUrl'] = media.hero ?? FieldValue.delete();
        if (media.hero == null) {
          training.remove('heroVideoUrl');
        } else {
          training['heroVideoUrl'] = media.hero;
        }
        if (resetDynamics) {
          if (data['dynamics']?['basic']?['video_url'] !=
              confirmedDynamicsUrl) {
            throw StateError('Basic Dynamics video changed');
          }
          update['dynamics.basic.video_url'] = FieldValue.delete();
          update['dynamics.basic.status'] = 'pending';
        }
      } else {
        update['imageUrls'] = media.urls;
        update['avatarImageUrl'] = media.hero ?? FieldValue.delete();
        update['imageTimeline'] = media.imageTimeline;
      }
      if (retrain) {
        final images = video
            ? (data['imageUrls'] as List? ?? []).length
            : media.urls.length;
        final videos = video
            ? media.urls.length
            : (data['videoUrls'] as List? ?? []).length;
        final texts = (data['textFileUrls'] as List? ?? []).length;
        final written = (data['writtenTexts'] as List? ?? []).length;
        final reset = {
          'status': 'pending',
          'needsRetrain': true,
          'startedAt': null,
          'finishedAt': null,
          'lastRunAt': null,
          'progress': 0.0,
          'totalChunks': 0,
          'chunkSize': 0,
          'totalTokens': 0,
          'vector': null,
          'lastError': null,
          'jobId': null,
          'totalDocuments': images + videos + texts + written,
          'totalFiles': {
            'images': images,
            'videos': videos,
            'texts': texts,
            'others': 0,
          },
        };
        training.addAll(reset);
        for (final entry in reset.entries) {
          update['training.${entry.key}'] = entry.value;
        }
      }
      tx.update(ref, update);
      writeDocuments?.call(tx);
      return (media, training, resetDynamics);
    });
    if (!mounted || _avatarData?.id != avatarId) return;
    final (media, training, resetDynamics) = result;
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
          _dynamicsData['basic']?['video_url'] = null;
          _dynamicsData['basic']?['status'] = 'pending';
        }
      } else {
        _imageUrls
          ..clear()
          ..addAll(media.urls);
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
              if (e.value is num) e.key: (e.value as num).round(),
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
    if (video && previousHero != media.hero) {
      unawaited(_initInlineFromHero());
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
              if (value is int) {
                // WICHTIG: Mindestens 60 Sekunden (1 Minute)
                final duration = value < 60 ? 60 : value;
                _imageDurations[key] = duration;
              }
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
            debugPrint('✅ Hero-Image IMMER aktiv & sichtbar: $heroUrl');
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
  static const int _creditsPerDynamicsGeneration = 5;
  static const int _creditsPerLiveAvatarGeneration = 25;
  static const int _creditsPerVoiceCloneGeneration = 5;
  final List<File> _newImageFiles = [];
  final List<File> _newVideoFiles = [];
  final List<File> _newTextFiles = [];
  final List<File> _newAudioFiles = [];
  String? _activeAudioUrl; // ausgewählte Stimmprobe
  String? _profileImageUrl; // Hero-Image
  String? _profileLocalPath; // Hero-Image (lokal, noch nicht hochgeladen)
  bool _isSaving = false;
  VideoPlayerController? _inlineVideoController; // Inline-Player für Videos
  // Inline-Vorschaubild nicht nötig, Thumbnails entstehen in den Tiles per FutureBuilder
  final Map<String, Uint8List> _videoThumbCache = {};
  final Map<String, Future<Uint8List?>> _videoThumbFutureCache = {};

  // bool _autoVideoHeroApplied = false;
  final Set<String> _selectedRemoteImages = {};
  final Set<String> _selectedLocalImages = {};
  final Set<String> _selectedRemoteVideos = {};
  final Set<String> _selectedLocalVideos = {};
  bool _isDeleteMode = false;
  bool _isDirty = false;
  bool _greetingDirty = false;
  String? _greetingBaseline;
  bool _hasNonGreetingDirty = false;
  bool _personDataDirty = false;
  // Rect? _cropArea; // ungenutzt
  // Medien-Tab: 'images' oder 'videos'
  String _mediaTab = 'images';
  // Hero-View-Mode: 'grid' (Kacheln) oder 'list' (drag&drop sortierbar)
  String _heroViewMode = 'grid';
  // List View expanded/collapsed
  bool _isListViewExpanded = false;
  // Cache für Video-Provider-Auswahl, verhindert Zurückspringen nach Fehlern/Reloads
  // String? _cachedVideoProvider; // entfernt (nur BitHuman)
  // ElevenLabs Voice-Parameter (per Avatar speicherbar)
  double _voiceStability = 0.25;
  double _voiceSimilarity = 0.9;
  double _voiceTempo = 1.0; // 0.5 .. 1.5
  String _voiceDialect = 'de-DE';
  // ElevenLabs Voices
  List<Map<String, dynamic>> _elevenVoices = [];
  String? _selectedVoiceId;
  bool _voicesLoading = false;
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
  final Map<String, Timer?> _dynamicsTimers = {}; // dynamicsId -> Timer
  double _heroVideoDuration = 0; // Hero-Video Dauer in Sekunden
  bool _heroVideoTooLong = false; // Hero-Video > 10 Sek
  bool get _hasNoClonedVoice {
    try {
      final v = _avatarData?.training?['voice'] as Map<String, dynamic>?;
      final a = (v?['elevenVoiceId'] as String?)?.trim() ?? '';
      final b = (v?['cloneVoiceId'] as String?)?.trim() ?? '';
      return a.isEmpty && b.isEmpty;
    } catch (_) {
      return true;
    }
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

  bool _isTestingVoice = false;
  final AudioPlayer _voiceTestPlayer = AudioPlayer();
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
    for (int i = 0; i < index; i++) {
      if (i < _imageUrls.length) {
        final url = _imageUrls[i];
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
    for (int i = 0; i < _imageUrls.length; i++) {
      final url = _imageUrls[i];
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

    await showDialog(
      context: context,
      builder: (context) => StatefulBuilder(
        builder: (context, setDialogState) => AlertDialog(
          backgroundColor: const Color(0xFF1A1A1A),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(16),
          ),
          title: Stack(
            children: [
              const Center(
                child: Text(
                  'Startseiten-Galerie',
                  style: TextStyle(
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
                        child: const Text(
                          'Aktivierte Bilder',
                          style: TextStyle(
                            color: Colors.white,
                            fontSize: 12,
                            height: 1.5,
                            fontWeight: FontWeight.bold,
                          ),
                        ),
                      ),
                    ),
                    const TextSpan(
                      text:
                          '\nrotieren auf Deiner Startseite\nim 2-Sekunden-Takt.\n\n'
                          'Das verhindert schnelles Wegswipen (Nutzer verlässt Seite) '
                          'und motiviert Besucher, mit Dir in Kontakt zu treten.\n\n'
                          'Mehr Bilder = mehr Interesse!',
                      style: TextStyle(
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
                    const Flexible(
                      child: Text(
                        'Diesen Dialog nicht mehr anzeigen',
                        style: TextStyle(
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
                  child: const Text(
                    'Verstanden',
                    style: TextStyle(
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

  // Lade OriginalFileNames aus Firestore Media-Docs
  Future<void> _loadMediaOriginalNames(
    String avatarId, {
    AvatarSectionSession? visit,
  }) async {
    try {
      final mediaList = await _mediaSvc.list(avatarId, visit: visit);
      if (!mounted) return;

      String stripQuery(String u) {
        final i = u.indexOf('?');
        return i == -1 ? u : u.substring(0, i);
      }

      setState(() {
        _mediaOriginalNames.clear();
        _mediaThumbUrls.clear();
        for (final media in mediaList) {
          // originalFileName mit Basis-URL (ohne Token) speichern
          final baseUrl = stripQuery(media.url);
          if (media.originalFileName != null &&
              media.originalFileName!.isNotEmpty) {
            _mediaOriginalNames[baseUrl] = media.originalFileName!;
          }
          // thumbUrl ebenfalls unter Basis-URL (ohne Token) speichern
          if (media.thumbUrl != null && media.thumbUrl!.isNotEmpty) {
            _mediaThumbUrls[baseUrl] = media.thumbUrl!;
          }
        }
        _mediaOriginalNamesLoaded = true;
      });
    } catch (e) {
      debugPrint('❌ Fehler beim Laden der OriginalFileNames: $e');
    }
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
          _greetingDirty = false;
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
        _newTextFiles.isNotEmpty ||
        _newAudioFiles.isNotEmpty) {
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
        _greetingDirty = greetingChanged;
        _hasNonGreetingDirty = nonGreetingDirty;
        _personDataDirty = personDataChanged;
      });
    }
  }

  @override
  void initState() {
    super.initState();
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
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      if (!mounted) return;
      final args = ModalRoute.of(context)?.settings.arguments;
      String? avatarIdFromArgs;
      if (args is AvatarData) {
        AvatarSectionSession.open(args);
        avatarIdFromArgs = args.id;
      } else if (args is Map && args['avatarId'] is String) {
        avatarIdFromArgs = (args['avatarId'] as String).trim();
      } else if (args is String) {
        avatarIdFromArgs = args.trim();
      }

      // Fallback: Browser-Reload (Web) oder verlorene Navigation → letzte Avatar-ID aus SharedPreferences
      if ((avatarIdFromArgs == null || avatarIdFromArgs.isEmpty) && kIsWeb) {
        final prefs = await SharedPreferences.getInstance();
        avatarIdFromArgs = prefs.getString('lastAvatarDetailsId');
      }

      if (avatarIdFromArgs != null && avatarIdFromArgs.isNotEmpty) {
        _pendingAvatarId = avatarIdFromArgs;
        _fetchLatest(
          avatarIdFromArgs,
          fallback: args is AvatarData ? args : null,
        );
        // Für spätere Reloads merken
        try {
          final prefs = await SharedPreferences.getInstance();
          await prefs.setString('lastAvatarDetailsId', avatarIdFromArgs);
        } catch (_) {}
      }
    });
    // Einfacher Puls-Effekt (Opacity/Scale) für den Slug-Link
    _slugPulseTimer = Timer.periodic(const Duration(milliseconds: 900), (_) {
      if (mounted) setState(() => _slugPulse = !_slugPulse);
    });
  }

  @override
  void dispose() {
    _slugPulseTimer?.cancel();
    _avatarDocSubscription?.cancel();
    _firstNameController.dispose();
    _nicknameController.dispose();
    _lastNameController.dispose();
    _cityController.dispose();
    _postalCodeController.dispose();
    _countryController.dispose();
    _birthDateController.dispose();
    _deathDateController.dispose();
    _regionInputController.dispose();
    _inlineRequest++;
    _inlineVideoController?.dispose();
    // Audio-Testplayer sauber beenden
    try {
      _voiceTestPlayer.stop();
    } catch (_) {}
    try {
      _voiceTestPlayer.dispose();
    } catch (_) {}
    // Thumbnail-Controller aufräumen
    for (final controller in _thumbControllers.values) {
      controller.dispose();
    }
    _thumbControllers.clear();
    // Dynamics Timer aufräumen (ALLE Timer!)
    for (final timer in _dynamicsTimers.values) {
      timer?.cancel();
    }
    _dynamicsTimers.clear();
    super.dispose();
  }

  Future<void> _createSlugFlow() async {
    if (_avatarData == null) return;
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
            backgroundColor: const Color(0xFF1A1A1A),
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(12),
            ),
            title: ShaderMask(
              shaderCallback: (b) => Theme.of(
                ctx2,
              ).extension<AppGradients>()!.magentaBlue.createShader(b),
              child: const Text(
                'Avatar URL anlegen',
                style: TextStyle(color: Colors.white),
              ),
            ),
            content: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'Wähle deinen eindeutigen Namen (nur einmal festlegbar):',
                  style: TextStyle(color: Colors.white70, fontSize: 13),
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
                  decoration: const InputDecoration(
                    labelText: 'Name',
                    labelStyle: TextStyle(color: Colors.white70),
                    hintText: 'z. B. ralf-matten',
                    hintStyle: TextStyle(color: Colors.white38),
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
                Row(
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
                          : const Text('Prüfen'),
                    ),
                    const SizedBox(width: 10),
                    if (checked && available)
                      const Text(
                        'Verfügbar',
                        style: TextStyle(
                          color: Color(0xFF00FF94),
                          fontWeight: FontWeight.w700,
                        ),
                      )
                    else if (checked && !available)
                      const Text(
                        'Schon vergeben',
                        style: TextStyle(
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
                          ? 'URL kopieren'
                          : 'Bitte zuerst prüfen',
                      onPressed: (checked && available)
                          ? () async {
                              final url =
                                  'https://www.hauau.de/#/avatar/${ctrl.text}';
                              await Clipboard.setData(ClipboardData(text: url));
                              if (context.mounted) {
                                ScaffoldMessenger.of(context).showSnackBar(
                                  const SnackBar(content: Text('Kopiert')),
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
                const Text(
                  'Achtung: Diese URL ist endgültig und kann später NICHT geändert werden.',
                  style: TextStyle(color: Colors.white70, fontSize: 12),
                ),
              ],
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx2, false),
                child: const Text('Abbrechen'),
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
                              const SnackBar(
                                content: Text(
                                  'Dieser Name wurde soeben vergeben. Bitte anderen wählen.',
                                ),
                              ),
                            );
                          }
                        }
                      }
                    : null,
                child: const Text('Sichern'),
              ),
            ],
          ),
        );
      },
    );
    if (ok == true && mounted) {
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('Avatar URL gespeichert')));
    }
  }

  Future<void> _showSlugInfo() async {
    final s = _avatarSlug;
    if (s == null || s.isEmpty) return;
    final url = 'https://www.hauau.de/#/avatar/$s';
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: const Color(0xFF1A1A1A),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        title: const Text('Avatar URL', style: TextStyle(color: Colors.white)),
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
              tooltip: 'In Zwischenablage kopieren',
              onPressed: () async {
                await Clipboard.setData(ClipboardData(text: url));
                if (mounted) {
                  ScaffoldMessenger.of(
                    context,
                  ).showSnackBar(const SnackBar(content: Text('Kopiert')));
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
            child: const Text('Schließen'),
          ),
        ],
      ),
    );
  }

  Future<void> _fetchLatest(String id, {AvatarData? fallback}) async {
    try {
      final snapshot = await AvatarSectionSession.avatar(id);
      if (!mounted || snapshot.data() == null) return;
      await _applyAvatar(
        AvatarData.fromMap(snapshot.data()!),
        snapshot: snapshot,
      );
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
    setState(() {
      _avatarData = data;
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
      _imageUrls
        ..clear()
        ..addAll(images.urls);
      _videoUrls
        ..clear()
        ..addAll(videos.urls);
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
      _activeAudioUrl = (voice is Map && voice['activeUrl'] is String)
          ? voice['activeUrl'] as String
          : (data.audioUrls.isNotEmpty ? data.audioUrls.first : null);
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
        if (dl is String && dl.trim().isNotEmpty) {
          _voiceDialect = dl.trim();
        }
        // Slider-State + Dropdown-Auswahl initialisieren
        try {
          final cloneId = (voice['cloneVoiceId'] as String?)?.trim();
          final elevenId = (voice['elevenVoiceId'] as String?)?.trim();
          final useOwnVoiceFlag = (voice['useOwnVoice'] as bool?);

          // Harte Benutzerwahl hat Vorrang
          if (useOwnVoiceFlag == true) {
            _useOwnVoice = true;
            _selectedVoiceId = null;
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
      _isDirty = false;
    });

    // ElevenLabs Voices nur laden, wenn externe Stimme aktiv ist UND noch keine Voices im Cache sind.
    // Eigene Stimme (cloneVoice) → KEIN Backend-Call, damit der nervige Fehler verschwindet.
    if (!_useOwnVoice && _elevenVoices.isEmpty) {
      await _loadElevenVoices();
    }

    // OriginalFileNames aus Firestore laden - AWAIT!
    if (!mounted) return;
    await _loadMediaOriginalNames(
      data.id,
      visit: snapshot == null ? null : AvatarSectionSession.lookup(data.id),
    );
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
    // Greeting vorbelegen und Baseline setzen (Standard-Text gilt als "ungeändert")
    final locSvc = context.read<LocalizationService>();
    _greetingBaseline = _avatarData?.greetingText?.trim().isNotEmpty == true
        ? _avatarData!.greetingText!.trim()
        : locSvc.t('avatars.details.defaultGreeting');
    _greetingController.text = _greetingBaseline ?? '';
    // Nach dem Anwenden der Avatar-Daten ist der Begrüßungstext NICHT dirty
    if (mounted) {
      setState(() {
        _greetingDirty = false;
        _hasNonGreetingDirty = false;
        _isDirty = false;
      });
    }
    // Hero-Video in Großansicht initialisieren
    _initInlineFromHero();
    // Kein Autogenerieren mehr – Generierung erfolgt nur auf Nutzeraktion

    // Listener registrieren (NACH initialem Befüllen)
    _registerDirtyListeners();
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
  Widget _buildHeroMediaNav() {
    return MediaNavigationBar(
      currentTab: _mediaTab,
      currentViewMode: _heroViewMode,
      imageCount: _imageUrls.length,
      slug: _avatarSlug,
      onCreateSlug: _createSlugFlow,
      onShowSlug: _showSlugInfo,
      onCopySlug: () async {
        final s = _avatarSlug;
        if (s == null || s.isEmpty) return;
        final url = 'https://www.hauau.de/#/avatar/$s';
        await Clipboard.setData(ClipboardData(text: url));
        if (mounted) {
          ScaffoldMessenger.of(
            context,
          ).showSnackBar(const SnackBar(content: Text('Kopiert')));
        }
      },
      onTabChanged: (tab) => setState(() {
        if (_mediaTab != tab) {
          _selectedRemoteImages.clear();
          _selectedRemoteVideos.clear();
          _selectedLocalImages.clear();
          _selectedLocalVideos.clear();
          _isDeleteMode = false;
        }
        _mediaTab = tab;
      }),
      onUpload: _profileMediaBusy || _avatarData == null
          ? null
          : () => _runProfileAction(
              _mediaTab == 'images' ? _onAddImages : _onAddVideos,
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

        const SizedBox(height: 12),

        // Medienbereich (gelber Rahmen-Bereich) – show/hide
        AbsorbPointer(
          absorbing: _profileMediaBusy,
          child: _mediaTab == 'images'
              ? DetailsImageMediaSection(
                  // View Mode
                  heroViewMode: _heroViewMode,
                  isListViewExpanded: _isListViewExpanded,
                  // Images
                  imageUrls: _imageUrls,
                  profileImageUrl: _profileImageUrl,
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
                        final order = List.of(_imageUrls);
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
                  onDurationChanged: (url, minutes) =>
                      _changeImageSettings((media) {
                        if (media.indexOf(url) >= 0) {
                          media.durations[url] = minutes * 60;
                        }
                      }),
                  onDeleteModeCancel: () {
                    setState(() {
                      _isDeleteMode = false;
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
                  // Videos
                  videoUrls: _videoUrls,
                  inlineVideoController: _inlineVideoController,
                  // Audio State
                  videoAudioEnabled: _videoAudioEnabled,
                  // Delete Mode
                  isDeleteMode: _isDeleteMode,
                  selectedRemoteVideos: _selectedRemoteVideos,
                  selectedLocalVideos: _selectedLocalVideos,
                  recentlyTrimmedVideoUrls: _recentlyTrimmedVideoUrls,
                  // Callbacks
                  getHeroVideoUrl: _getHeroVideoUrl,
                  playNetworkInline: _playNetworkInline,
                  thumbnailForRemote: _thumbnailForRemote,
                  thumbUrlForMedia: _thumbUrlForMedia,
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
                      _isDeleteMode = false;
                      _selectedRemoteVideos.clear();
                      _selectedLocalVideos.clear();
                    });
                  },
                  onDeleteConfirm: () =>
                      _runProfileAction(_confirmDeleteSelectedImages),
                  onTrashIconTap: (url) {
                    setState(() {
                      _isDeleteMode = true;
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
                  // Trim Hero-Video
                  onTrimHeroVideo: () =>
                      _runProfileAction(_showVideoTrimDialog),
                  // Trim beliebiges Video
                  onTrimVideo: (url) =>
                      _runProfileAction(() => _showTrimDialogForVideo(url)),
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
                    currentVoiceId:
                        _avatarData?.training?['voice']?['elevenVoiceId']
                            as String?,
                    isTestingVoice: _isTestingVoice,
                    onTestVoice: _testVoicePlayback,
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
              VoiceSelectionExpansionTile(
                voiceSelectWidget: _buildVoiceSelect(),
                onAddAudio: _useOwnVoice ? _onAddAudio : null,
                audioFilesList:
                    _useOwnVoice && _avatarData?.audioUrls.isNotEmpty == true
                    ? _buildAudioFilesList()
                    : null,
                voiceParamsWidget: _buildVoiceParams(),
                hasVoiceId:
                    ((_avatarData?.training?['voice']?['elevenVoiceId'])
                            as String?)
                        ?.trim()
                        .isNotEmpty ==
                    true,
              ),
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
    final items = <Map<String, String>>[
      {'key': 'explicit', 'label': 'Explicit Content'},
      {'key': 'live_coach', 'label': 'Live Coach'},
      {'key': 'trauer', 'label': 'Trauerbegleitung'},
      {'key': 'love_coach', 'label': 'Love Coach'},
      {'key': 'verkaeufer', 'label': 'Verkäufer'},
      {'key': 'berater', 'label': 'Berater'},
      {'key': 'freund', 'label': 'Freund'},
      {'key': 'lehrer_coach', 'label': 'Lehrer/Coach'},
      {'key': 'pfarrer', 'label': 'Pfarrer (Beichte)'},
      {'key': 'psychiater', 'label': 'Psychiater'},
      {'key': 'seelsorger', 'label': 'Seelsorger'},
      {'key': 'medizinisch', 'label': 'Medizinischer Berater'},
    ];
    return CustomDropdown<String>(
      label: 'Rolle',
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
      dynamicsTimeRemaining: _dynamicsTimeRemaining,
      onShowVideoTrimDialog: () => _runProfileAction(_showVideoTrimDialog),
      onSwitchToVideos: () => setState(() => _mediaTab = 'videos'),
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
        final ok = await _avatarService.updateAvatar(updated);
        if (ok && mounted) await _applyAvatar(updated);
      },
      onToggleLipsync: (v) async {
        if (_avatarData == null) return;
        final training = Map<String, dynamic>.from(_avatarData!.training ?? {});
        training['lipsyncEnabled'] = v;
        final updated = _avatarData!.copyWith(
          training: training,
          updatedAt: DateTime.now(),
        );
        final ok = await _avatarService.updateAvatar(updated);
        if (ok && mounted) await _applyAvatar(updated);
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

  Widget _buildVoiceSelect() {
    if (_voicesLoading) {
      return const LinearProgressIndicator(minHeight: 3);
    }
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
            Text(
              _useOwnVoice ? 'Eigene Stimme' : 'Externe Stimme',
              style: const TextStyle(color: Colors.white70, fontSize: 14),
            ),
            MouseRegion(
              cursor: SystemMouseCursors.click,
              child: GestureDetector(
                onTap: () async {
                  setState(() => _useOwnVoice = !_useOwnVoice);
                  await _saveVoiceMode();
                },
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
                      Text(
                        _useOwnVoice ? 'Eigene' : 'Externe',
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 12,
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
          ],
        ),
        const SizedBox(height: 12),
        // Dropdown nur wenn "Externe Stimme" aktiv
        if (!_useOwnVoice)
          CustomDropdown<String>(
            label: 'ElevenLabs Stimme',
            value: _selectedVoiceId,
            hint: 'Stimme wählen',
            items: _elevenVoices.map((v) {
              final id = (v['voice_id'] ?? v['voiceId'] ?? '') as String;
              final name = (v['name'] ?? 'Stimme') as String;
              return DropdownMenuItem<String>(
                value: id,
                child: Text(name, style: const TextStyle(color: Colors.white)),
              );
            }).toList(),
            onChanged: (val) {
              if (val != null) _onSelectVoice(val);
            },
          ),
        const SizedBox.shrink(),
      ],
    );
  }

  Future<void> _saveVoiceMode() async {
    // Speichert die Slider-Auswahl (useOwnVoice) und setzt entsprechend elevenVoiceId
    if (_avatarData == null) return;
    try {
      final existing = Map<String, dynamic>.from(_avatarData!.training ?? {});
      final voice = Map<String, dynamic>.from(existing['voice'] ?? {});

      if (_useOwnVoice) {
        // Eigene Stimme: cloneVoiceId → elevenVoiceId kopieren
        final cloneId = (voice['cloneVoiceId'] as String?)?.trim() ?? '';
        if (cloneId.isNotEmpty) {
          voice['elevenVoiceId'] = cloneId;
        }
        voice['useOwnVoice'] = true; // Benutzerwahl PERSISTIEREN
      } else {
        // Externe Stimme: erste Stimme vorauswählen, falls nichts gewählt
        if (_selectedVoiceId == null || _selectedVoiceId!.isEmpty) {
          if (_elevenVoices.isNotEmpty) {
            final firstId =
                (_elevenVoices.first['voice_id'] ??
                        _elevenVoices.first['voiceId'] ??
                        '')
                    as String;
            if (firstId.isNotEmpty) {
              _selectedVoiceId = firstId;
              voice['elevenVoiceId'] = firstId;
            }
          }
        } else {
          voice['elevenVoiceId'] = _selectedVoiceId;
        }
        voice['useOwnVoice'] = false; // Benutzerwahl PERSISTIEREN
      }

      existing['voice'] = voice;
      final updated = _avatarData!.copyWith(
        training: existing,
        updatedAt: DateTime.now(),
      );
      final ok = await _avatarService.updateAvatar(updated);
      if (!mounted) return;
      if (ok) {
        // Lokale Kopie aktualisieren OHNE _applyAvatar (vermeidet Slider-Reset)
        _avatarData = updated;
      }
    } catch (_) {}
  }

  Future<void> _onSelectVoice(String? voiceId) async {
    setState(() {
      _selectedVoiceId = voiceId;
      _isDirty = false;
    });
    // Auswahl sofort in training.voice.elevenVoiceId persistieren
    if (_avatarData == null) return;
    try {
      final existing = Map<String, dynamic>.from(_avatarData!.training ?? {});
      final voice = Map<String, dynamic>.from(existing['voice'] ?? {});

      if ((voiceId ?? '').isNotEmpty) {
        voice['elevenVoiceId'] = voiceId;
      }

      existing['voice'] = voice;
      final updated = _avatarData!.copyWith(
        training: existing,
        updatedAt: DateTime.now(),
      );
      final ok = await _avatarService.updateAvatar(updated);
      if (!mounted) return;
      if (ok) {
        _applyAvatar(updated);
        _showSystemSnack(
          context.read<LocalizationService>().t(
            'avatars.details.voiceSelectionSaved',
          ),
        );
      }
    } catch (e) {
      if (!mounted) return;
      _showSystemSnack(
        context.read<LocalizationService>().t(
          'avatars.details.saveError',
          params: {'msg': '$e'},
        ),
      );
    }
  }

  Future<T?> _showBlockingProgress<T>({
    required String title,
    required String message,
    Future<T> Function()? task,
    ValueListenable<double>? progress,
  }) async {
    if (!mounted) return null;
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
                  child: CircularProgressIndicator(strokeWidth: 2),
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
                      LinearProgressIndicator(value: clamped),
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
      final name = pathFromLocalFile(f.path);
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
                onPressed: () async {
                  setState(() {
                    _activeAudioUrl = url;
                  });
                  await _saveActiveAudioSelection(url);
                },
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
                  if (ok == true) {
                    // Media-Dokument löschen (triggert Cloud Function für Storage-Cleanup)
                    final mediaList = await _mediaSvc.list(_avatarData!.id);
                    final mediaDoc = mediaList.firstWhere(
                      (m) => m.url == url,
                      orElse: () => AvatarMedia(
                        id: '',
                        avatarId: '',
                        type: AvatarMediaType.audio,
                        url: '',
                        createdAt: 0,
                      ),
                    );
                    if (mediaDoc.id.isNotEmpty) {
                      // Media-Doc existiert → Cloud Function übernimmt Storage-Cleanup
                      await _mediaSvc.delete(
                        _avatarData!.id,
                        mediaDoc.id,
                        mediaDoc.type,
                      );
                    } else {
                      // Kein Media-Doc → manuell Storage löschen (alte Uploads)
                      await FirebaseStorageService.deleteFile(url);
                    }
                    // URL aus Avatar-Dokument entfernen
                    _avatarData!.audioUrls.remove(url);
                    await _persistTextFileUrls();
                    setState(() {});
                  }
                },
              ),
            ],
          ),
        ),
      );
    }

    // Lokale Audios
    for (final f in _newAudioFiles) {
      tiles.add(
        ListTile(
          dense: true,
          contentPadding: EdgeInsets.zero,
          leading: const Icon(Icons.upload_file, color: Colors.amber),
          title: Text(
            '${pathFromLocalFile(f.path)} ${context.read<LocalizationService>().t('avatars.details.newSuffix')}',
            style: const TextStyle(color: Colors.white70),
            overflow: TextOverflow.ellipsis,
          ),
          trailing: IconButton(
            tooltip: context.read<LocalizationService>().t(
              'avatars.details.removeTooltip',
            ),
            icon: const Icon(Icons.close, color: Colors.white54),
            onPressed: () {
              setState(() {
                _newAudioFiles.remove(f);
                _updateDirty();
              });
            },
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
        Row(
          mainAxisAlignment: MainAxisAlignment.start,
          children: [
            Container(
              decoration: BoxDecoration(
                gradient: _isSaving
                    ? null
                    : _hasNoClonedVoice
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
                icon: _hasNoClonedVoice
                    ? ShaderMask(
                        blendMode: BlendMode.srcIn,
                        shaderCallback: (bounds) => Theme.of(context)
                            .extension<AppGradients>()!
                            .magentaBlue
                            .createShader(bounds),
                        child: const Icon(
                          Icons.auto_fix_high,
                          color: Colors.white,
                        ),
                      )
                    : const Icon(Icons.auto_fix_high, color: Colors.white),
                label: _hasNoClonedVoice
                    ? ShaderMask(
                        blendMode: BlendMode.srcIn,
                        shaderCallback: (bounds) => Theme.of(context)
                            .extension<AppGradients>()!
                            .magentaBlue
                            .createShader(bounds),
                        child: Text(
                          _isSaving
                              ? context.read<LocalizationService>().t(
                                  'avatars.details.cloningInProgress',
                                )
                              : context.read<LocalizationService>().t(
                                  'avatars.details.cloneVoiceButton',
                                ),
                          style: const TextStyle(color: Colors.white),
                        ),
                      )
                    : Text(
                        _isSaving
                            ? context.read<LocalizationService>().t(
                                'avatars.details.cloningInProgress',
                              )
                            : context.read<LocalizationService>().t(
                                'avatars.details.cloneVoiceButton',
                              ),
                        style: const TextStyle(color: Colors.white),
                      ),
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
            const SizedBox(width: 8),
            if (((_avatarData?.training?['voice']?['elevenVoiceId'] as String?)
                    ?.trim()
                    .isNotEmpty ??
                false))
              IconButton(
                tooltip: context.read<LocalizationService>().t(
                  'avatars.details.readGreetingTooltip',
                ),
                icon: const Icon(Icons.volume_up, color: Colors.white),
                onPressed: _isTestingVoice ? null : _testVoicePlayback,
              ),
          ],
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
                  value: _voiceTempo.clamp(0.5, 1.5),
                  min: 0.5,
                  max: 1.5,
                  divisions: 20,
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

        const SizedBox.shrink(),
      ],
    );
  }

  Future<void> _saveVoiceParams() async {
    if (_avatarData == null) return;
    final existing = Map<String, dynamic>.from(_avatarData!.training ?? {});
    final voice = Map<String, dynamic>.from(existing['voice'] ?? {});
    voice['stability'] = double.parse(_voiceStability.toStringAsFixed(2));
    voice['similarity'] = double.parse(_voiceSimilarity.toStringAsFixed(2));
    voice['tempo'] = double.parse(_voiceTempo.toStringAsFixed(2));
    voice['dialect'] = _voiceDialect;
    existing['voice'] = voice;
    final updated = _avatarData!.copyWith(
      training: existing,
      updatedAt: DateTime.now(),
      role: _role ?? _avatarData!.role,
    );
    final ok = await _avatarService.updateAvatar(updated);
    if (ok && mounted) {
      _applyAvatar(updated);
      _showSystemSnack(
        context.read<LocalizationService>().t(
          'avatars.details.voiceSettingsSaved',
        ),
      );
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
      final ok = await _avatarService.updateAvatar(updated);

      if (ok && mounted) {
        _applyAvatar(updated);
        _showSystemSnack(
          'Rolle gespeichert - wird beim nächsten Training berücksichtigt',
        );
      }
    } catch (e) {
      if (mounted) {
        _showSystemSnack('Fehler beim Speichern der Rolle: $e');
      }
    }
  }

  Future<void> _testVoicePlayback() async {
    try {
      // TTS nutzt eigene Basis‑URL, unabhängig von Memory‑API
      final base = EnvService.ttsApiBaseUrl();
      if (base.isEmpty) {
        _showSystemSnack(
          context.read<LocalizationService>().t(
            'avatars.details.backendUrlMissing',
          ),
        );
        return;
      }
      final isCf = EnvService.ttsIsCloudFunctions(base);
      final path = EnvService.ttsEndpointPath(base);
      String? voiceId;
      // Slider-Auswahl berücksichtigen
      if (_useOwnVoice) {
        voiceId = (_avatarData?.training?['voice']?['cloneVoiceId'] as String?)
            ?.trim();
      } else if ((_selectedVoiceId ?? '').isNotEmpty) {
        voiceId = _selectedVoiceId?.trim();
      } else {
        try {
          voiceId =
              (_avatarData?.training?['voice']?['elevenVoiceId'] as String?)
                  ?.trim();
        } catch (_) {}
      }
      if (voiceId == null || voiceId.isEmpty) {
        _showSystemSnack(
          context.read<LocalizationService>().t(
            'avatars.details.noClonedVoice',
          ),
        );
        return;
      }

      final uri = Uri.parse('$base$path');
      // Begrüßungstext immer verwenden
      final greeting = (_greetingController.text.trim().isNotEmpty)
          ? _greetingController.text.trim()
          : (_avatarData?.greetingText?.trim().isNotEmpty == true
                ? _avatarData!.greetingText!.trim()
                : context.read<LocalizationService>().t(
                    'avatars.details.defaultGreeting',
                  ));

      // Credits: 1x kostenloses Probehören, danach 250 Zeichen = 1 Credit
      try {
        final Map<String, dynamic> training = Map<String, dynamic>.from(
          _avatarData?.training ?? {},
        );
        final bool freeUsed =
            (training['voiceClonePreviewFreeUsed'] as bool?) ?? false;
        final normalized = greeting.replaceAll(RegExp(r'\s+'), ' ').trim();
        final int charCount = normalized.length;

        if (!freeUsed) {
          await FirebaseFirestore.instance
              .collection('avatars')
              .doc(_avatarData!.id)
              .update({'training.voiceClonePreviewFreeUsed': true});
        } else if (charCount > 0) {
          final int creditsNeeded = (charCount / 250).ceil().clamp(1, 1000);
          final ok = await CreditsService.trySpendCredits(
            credits: creditsNeeded,
            actionType: 'voiceClonePreview',
            avatarId: _avatarData!.id,
            metadata: {'chars': charCount},
          );
          if (!ok) {
            _showSystemSnack('Zu wenig Credits für VoiceClone-Vorschau.');
            return;
          }
        }
      } catch (e) {
        debugPrint('⚠️ VoiceClone Preview Credits Fehler: $e');
      }

      final payload = <String, dynamic>{
        'text': greeting,
        if (isCf) 'voiceId': voiceId else 'voice_id': voiceId,
        'stability': double.parse(_voiceStability.toStringAsFixed(2)),
        'similarity': double.parse(_voiceSimilarity.toStringAsFixed(2)),
        'speed': double.parse(_voiceTempo.toStringAsFixed(2)),
        'dialect': _voiceDialect,
      };

      setState(() => _isTestingVoice = true);
      final res = await http.post(
        uri,
        headers: {'Content-Type': 'application/json'},
        body: jsonEncode(payload),
      );
      if (res.statusCode >= 200 && res.statusCode < 300) {
        final Uint8List bytes = isCf
            ? res.bodyBytes
            : (() {
                final data = jsonDecode(res.body) as Map<String, dynamic>;
                final b64 = (data['audio_b64'] as String?) ?? '';
                return base64Decode(b64);
              })();

        if (kIsWeb) {
          // Web: Audio direkt aus Bytes abspielen (ohne File)
          await _voiceTestPlayer.setAudioSource(
            AudioSource.uri(Uri.dataFromBytes(bytes, mimeType: 'audio/mpeg')),
          );
          await _voiceTestPlayer.play();
        } else {
          // Mobile/Desktop: File speichern
          final dir = await getTemporaryDirectory();
          final file = File(
            '${dir.path}/voice_test_${DateTime.now().millisecondsSinceEpoch}.mp3',
          );
          await file.writeAsBytes(bytes, flush: true);
          await _voiceTestPlayer.setFilePath(file.path);
          await _voiceTestPlayer.play();
        }
        if (!mounted) return;
      } else {
        if (!mounted) return;
        final detail = (res.body.isNotEmpty) ? ' ${res.body}' : '';
        _showSystemSnack(
          context.read<LocalizationService>().t(
            'avatars.details.ttsFailed',
            params: {'code': res.statusCode.toString(), 'detail': detail},
          ),
        );
      }
    } catch (e) {
      if (!mounted) return;
      _showSystemSnack(
        context.read<LocalizationService>().t(
          'avatars.details.testError',
          params: {'msg': '$e'},
        ),
      );
    } finally {
      if (mounted) setState(() => _isTestingVoice = false);
    }
  }

  Future<void> _saveActiveAudioSelection(String url) async {
    try {
      if (_avatarData == null) return;
      final Map<String, dynamic> training = Map<String, dynamic>.from(
        _avatarData!.training ?? {},
      );
      final Map<String, dynamic> voice = Map<String, dynamic>.from(
        training['voice'] ?? {},
      );
      voice['activeUrl'] = url;
      voice['candidates'] = List<String>.from(_avatarData!.audioUrls);
      training['voice'] = voice;
      final updated = _avatarData!.copyWith(
        training: training,
        updatedAt: DateTime.now(),
      );
      final ok = await _avatarService.updateAvatar(updated);
      if (!mounted) return;
      if (ok) {
        _applyAvatar(updated);
        _showSystemSnack(
          context.read<LocalizationService>().t(
            'avatars.details.voiceSampleSaved',
          ),
        );
      } else {
        _showSystemSnack(
          context.read<LocalizationService>().t(
            'avatars.details.voiceSampleSaveFailed',
          ),
        );
      }
    } catch (e) {
      if (!mounted) return;
      _showSystemSnack(
        context.read<LocalizationService>().t(
          'avatars.details.saveError',
          params: {'msg': '$e'},
        ),
      );
    }
  }

  Future<void> _onCloneVoice() async {
    if (_avatarData == null) return;
    if (_isSaving) {
      _showSystemSnack(
        context.read<LocalizationService>().t(
          'avatars.details.cloningAlreadyInProgress',
        ),
      );
      return;
    }

    // Credits: 1x kostenlos, danach 5 Credits pro Klon
    try {
      final training = Map<String, dynamic>.from(_avatarData!.training ?? {});
      final bool freeUsed = (training['voiceCloneFreeUsed'] as bool?) ?? false;
      if (!freeUsed) {
        training['voiceCloneFreeUsed'] = true;
        await FirebaseFirestore.instance
            .collection('avatars')
            .doc(_avatarData!.id)
            .update({'training.voiceCloneFreeUsed': true});
      } else {
        final ok = await CreditsService.trySpendCredits(
          credits: _creditsPerVoiceCloneGeneration,
          actionType: 'voiceClone',
          avatarId: _avatarData!.id,
          metadata: const {'reason': 'cloneVoice'},
        );
        if (!ok) {
          _showSystemSnack('Zu wenig Credits für VoiceClone-Stimme.');
          return;
        }
      }
    } catch (e) {
      debugPrint('⚠️ VoiceClone Credits/Free Flag Fehler: $e');
    }

    // SOFORT setState um Button zu disabled
    setState(() => _isSaving = true);

    // Altes Verhalten: Wenn noch lokale Audios vorhanden, erst speichern lassen
    if (_newAudioFiles.isNotEmpty) {
      setState(() => _isSaving = false);
      _showSystemSnack(
        context.read<LocalizationService>().t(
          'avatars.details.saveFirstThenClone',
        ),
      );
      return;
    }
    final audios = List<String>.from(_avatarData!.audioUrls);
    if (audios.isEmpty) {
      setState(() => _isSaving = false);
      _showSystemSnack(
        context.read<LocalizationService>().t('avatars.details.noAudioSample'),
      );
      return;
    }
    // EXPLIZIT NUR die markierte Probe verwenden (keine implizite Reihenfolge)
    List<String> selected = [];
    if (_activeAudioUrl != null &&
        _activeAudioUrl!.isNotEmpty &&
        audios.contains(_activeAudioUrl)) {
      selected = [_activeAudioUrl!];
    } else if (audios.isNotEmpty) {
      // Fallback: erste vorhandene (explizit)
      selected = [audios.first];
    }
    if (selected.isEmpty) {
      setState(() => _isSaving = false);
      _showSystemSnack(
        context.read<LocalizationService>().t(
          'avatars.details.markAudioWithStar',
        ),
      );
      return;
    }
    try {
      await _showBlockingProgress(
        title: context.read<LocalizationService>().t(
          'avatars.details.cloningTitle',
        ),
        message: context.read<LocalizationService>().t(
          'avatars.details.cloningWaitMessage',
        ),
        task: () async {
          final uid = FirebaseAuth.instance.currentUser!.uid;
          // Für ElevenLabs‑Calls immer die TTS‑/Orchestrator‑Base verwenden
          final base = EnvService.ttsApiBaseUrl().trim();
          debugPrint('🔍 VoiceClone Base URL: "$base"');
          if (base.isEmpty) {
            _showSystemSnack(
              context.read<LocalizationService>().t(
                'avatars.details.backendUrlMissing',
              ),
            );
            return;
          }
          final uri = Uri.parse('$base/avatar/voice/create');
          final Map<String, dynamic> payload = {
            'user_id': uid,
            'avatar_id': _avatarData!.id,
            // nur explizit ausgewählte Probe (max 1–3 erlaubt, hier 1)
            'audio_urls': selected.take(3).toList(),
            // kanonischer Name wie im Backend: avatar_{avatar_id}
            'name': 'avatar_${_avatarData!.id}',
          };
          debugPrint('🔍 VoiceClone Payload: ${jsonEncode(payload)}');
          // Dialekt/Tempo/Stability/Similarity mitsenden, wenn vorhanden
          try {
            final v = _avatarData?.training?['voice'] as Map<String, dynamic>?;
            final tempo = (v?['tempo'] as num?)?.toDouble();
            final dialect = v?['dialect'] as String?;
            final stability = (v?['stability'] as num?)?.toDouble();
            final similarity = (v?['similarity'] as num?)?.toDouble();
            if (tempo != null) payload['tempo'] = tempo;
            if (dialect != null && dialect.isNotEmpty) {
              payload['dialect'] = dialect;
            }
            if (stability != null) payload['stability'] = stability;
            if (similarity != null) payload['similarity'] = similarity;
          } catch (_) {}
          // Wenn bereits eine Stimme existiert: voice_id mitsenden → bestehende Stimme updaten, NICHT neu anlegen
          try {
            final raw =
                (_avatarData?.training?['voice']?['cloneVoiceId'] ??
                        _avatarData?.training?['voice']?['elevenVoiceId'])
                    as String?;
            final id = raw?.trim();
            if (id != null && id.isNotEmpty && id != '__CLONE__') {
              payload['voice_id'] = id;
            }
          } catch (_) {}

          http.Response res;
          try {
            res = await http
                .post(
                  uri,
                  headers: {'Content-Type': 'application/json'},
                  body: jsonEncode(payload),
                )
                .timeout(const Duration(seconds: 45));
          } on TimeoutException {
            if (!mounted) return;
            _showSystemSnack(
              context.read<LocalizationService>().t(
                'avatars.details.cloneTimeout',
              ),
            );
            return;
          }
          if (res.statusCode >= 200 && res.statusCode < 300) {
            final data = jsonDecode(res.body) as Map<String, dynamic>;
            final voiceId = data['voice_id'] as String?;
            if (voiceId != null && voiceId.isNotEmpty) {
              // training.voice.* konsistent setzen: IMMER beide Felder auf neue Klon-ID
              final existingVoice = (_avatarData!.training != null)
                  ? Map<String, dynamic>.from(
                      _avatarData!.training!['voice'] ?? {},
                    )
                  : <String, dynamic>{};

              // Nach Klonen: IMMER beide IDs auf die neue voiceId setzen
              existingVoice['elevenVoiceId'] = voiceId;
              existingVoice['cloneVoiceId'] = voiceId;
              existingVoice['activeUrl'] = _activeAudioUrl;
              existingVoice['candidates'] = _avatarData!.audioUrls;

              debugPrint(
                '🔥 Klonen erfolgreich: elevenVoiceId=$voiceId, cloneVoiceId=$voiceId',
              );
              debugPrint('🔥 existingVoice nach Setzen: $existingVoice');

              final updated = _avatarData!.copyWith(
                training: {
                  ...(_avatarData!.training ?? {}),
                  'voice': existingVoice,
                },
                updatedAt: DateTime.now(),
              );
              final ok = await _avatarService.updateAvatar(updated);
              if (!mounted) return;
              if (ok) {
                // Nach Klonen: Slider auf "Eigene Stimme" setzen (VOR _applyAvatar)
                setState(() {
                  _useOwnVoice = true;
                  _isDirty = false;
                });
                _applyAvatar(updated);
                _showSystemSnack(
                  context.read<LocalizationService>().t(
                    'avatars.details.voiceClonedSaved',
                  ),
                );
              } else {
                _showSystemSnack(
                  context.read<LocalizationService>().t(
                    'avatars.details.saveVoiceIdFailed',
                  ),
                );
              }
            } else {
              if (!mounted) return;
              _showSystemSnack(
                context.read<LocalizationService>().t(
                  'avatars.details.elevenNoVoiceId',
                ),
              );
            }
          } else {
            if (!mounted) return;
            final detail = (res.body.isNotEmpty) ? ' ${res.body}' : '';
            _showSystemSnack(
              context.read<LocalizationService>().t(
                'avatars.details.cloneFailed',
                params: {'code': res.statusCode.toString(), 'detail': detail},
              ),
            );
          }
        },
      );
    } catch (e) {
      if (!mounted) return;
      _showSystemSnack(
        context.read<LocalizationService>().t(
          'avatars.details.cloneError',
          params: {'msg': '$e'},
        ),
      );
    } finally {
      if (mounted) setState(() => _isSaving = false);
    }
  }

  String _fileNameFromUrl(String url) {
    // Verhindert kurzzeitig den technischen Pfad (Zahlenname), bis Mapping geladen ist
    if (!_mediaOriginalNamesLoaded) {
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

  Future<void> _openLocalFile(File f) async {
    final uri = Uri.file(f.path);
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

  Future<void> _confirmDeleteLocalText(File f) async {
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
            params: {'name': pathFromLocalFile(f.path)},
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
    if (ok == true && mounted) {
      setState(() => _newTextFiles.remove(f));
    }
  }

  Future<void> _confirmDeleteRemoteText(String url) async {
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
    if (ok == true) {
      // Fortschritts-Notifier entfernt (nicht genutzt)
      await _showBlockingProgress<void>(
        title: locSvc.t('avatars.details.deletingTitle'),
        message: _fileNameFromUrl(url),
        progress: null, // kein Prozent für Delete
        task: () async {
          final deleted = await FirebaseStorageService.deleteFile(url);
          if (!deleted) {
            if (!mounted) return;
            _showSystemSnack(locSvc.t('avatars.details.deleteFailed'));
            return;
          }
          // Pinecone: zugehörige Chunks löschen (OR: file_url / file_path / file_name)
          try {
            final uid = FirebaseAuth.instance.currentUser!.uid;
            final avatarId = _avatarData!.id;
            // Fire-and-forget, UI nicht blockieren
            // ignore: unawaited_futures
            _triggerMemoryDelete(
              userId: uid,
              avatarId: avatarId,
              fileUrl: url,
              fileName: _fileNameFromUrl(url),
              filePath: _storagePathFromUrl(url),
            );
          } catch (_) {}
          _textFileUrls.remove(url);
          if (!mounted) return;
          setState(() {});
          final ok = await _persistTextFileUrls();
          if (!ok) {
            if (!mounted) return;
            _showSystemSnack(locSvc.t('avatars.details.firestoreUpdateFailed'));
          }
        },
      );
    }
  }

  Future<bool> _persistTextFileUrls() async {
    if (_avatarData == null) return false;
    final allImages = [..._imageUrls];
    final allVideos = [..._videoUrls];
    final allTexts = [..._textFileUrls];
    // Altes Verhalten: Audio nicht hier mitschreiben (nur beim großen Save)
    // final List<String> allAudios = List<String>.from(
    //   _avatarData?.audioUrls ?? const <String>[],
    // );

    final totalDocuments =
        allImages.length +
        allVideos.length +
        allTexts.length +
        // allAudios.length +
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
      // audioUrls: allAudios,
      avatarImageUrl: _profileImageUrl,
      training: training,
      updatedAt: DateTime.now(),
    );
    final ok = await _avatarService.updateAvatar(updated);
    if (ok) {
      _applyAvatar(updated);
    }
    return ok;
  }

  /// Erstellt ein media-Dokument via MediaService (triggert serverseitige Thumb-Generierung)
  Future<void> _addMediaDoc(
    String url,
    AvatarMediaType type, {
    String? originalFileName,
    bool? voiceClone,
  }) async {
    if (_avatarData == null) return;

    await Future.delayed(const Duration(milliseconds: 10));
    final ts = DateTime.now().millisecondsSinceEpoch;
    final media = AvatarMedia(
      id: ts.toString(),
      avatarId: _avatarData!.id,
      type: type,
      url: url,
      createdAt: ts,
      originalFileName: originalFileName,
      voiceClone: voiceClone,
    );
    await _mediaSvc.add(_avatarData!.id, media);

    // Name im UI immer als originalFileName anzeigen (falls vorhanden)
    if (originalFileName != null && originalFileName.isNotEmpty) {
      _mediaOriginalNames[url] = originalFileName;
    }
  }

  String pathFromLocalFile(String p) {
    try {
      final parts = p.split('/');
      return parts.isNotEmpty ? parts.last : p;
    } catch (_) {
      return p;
    }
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

  String _buildProfileTextContent({
    required String firstName,
    String? lastName,
    String? nickname,
    DateTime? birthDate,
    DateTime? deathDate,
    int? calculatedAge,
  }) {
    final List<String> lines = [];
    final String fullName = [
      firstName,
      if (lastName != null && lastName.isNotEmpty) lastName,
    ].join(' ').trim();
    if (fullName.isNotEmpty) lines.add('Name: $fullName');
    if (nickname != null && nickname.isNotEmpty) {
      lines.add('Spitzname: $nickname');
    }
    if (birthDate != null) lines.add('Geburtsdatum: ${_formatDate(birthDate)}');
    if (deathDate != null) lines.add('Sterbedatum: ${_formatDate(deathDate)}');
    if (calculatedAge != null) lines.add('Alter (berechnet): $calculatedAge');
    return lines.join('\n');
  }

  // Hero-Image Thumbnail mit GMBC Border 2px nur für Hero-Image
  Widget _buildHeroImageThumbNetwork(String url, bool isHero) {
    final selected = _selectedRemoteImages.contains(url);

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
            onTap: () {
              setState(() {
                _isDeleteMode = true;
                if (selected) {
                  _selectedRemoteImages.remove(url);
                } else {
                  _selectedRemoteImages.add(url);
                }
              });
            },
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
              child: const Icon(
                Icons.delete_outline,
                color: Colors.white,
                size: 16,
              ),
            ),
          ),
        ),
      ],
    );

    return MouseRegion(
      cursor: isHero && !_isDeleteMode
          ? SystemMouseCursors.basic
          : SystemMouseCursors.click,
      child: GestureDetector(
        onTap: isHero && !_isDeleteMode
            ? null
            : () async {
                if (_isDeleteMode) {
                  setState(() {
                    if (selected) {
                      _selectedRemoteImages.remove(url);
                    } else {
                      _selectedRemoteImages.add(url);
                    }
                  });
                } else {
                  await _selectProfileImage(url);
                }
              },
        onLongPress: () => setState(() {
          // Long-Press nur im Löschmodus relevant
          if (_isDeleteMode) {
            if (selected) {
              _selectedRemoteImages.remove(url);
            } else {
              _selectedRemoteImages.add(url);
            }
          }
        }),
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
          debugPrint('✅ Live Avatar Agent ID geladen: $agentId');
        }
      }
    } catch (e) {
      debugPrint('❌ Fehler beim Laden der Live Avatar Daten: $e');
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
        '📏 Web: source-max-dim ohne Remote-Image-Load gesetzt auf ${_sourceMaxDims[dynamicsId]} (Hero: $heroImageUrl)',
      );
      return;
    }

    try {
      debugPrint('📏 Berechne optimalen source-max-dim für: $heroImageUrl');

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
          debugPrint('❌ Fehler beim Laden des Hero-Images: $exception');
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
    } catch (e) {
      debugPrint('❌ Fehler beim Berechnen von source-max-dim: $e');
      // Fallback auf 1600
      setState(() {
        _sourceMaxDims[dynamicsId] = 1600;
      });
    }
  }

  Future<bool> _confirmDynamicsChange() async {
    if (_dynamicsData['basic']?['video_url'] == null) return true;
    return await showDialog<bool>(
          context: context,
          builder: (ctx) => AlertDialog(
            title: const Text('⚠️ Neues Hero-Video?'),
            content: const Text(
              'Durch das Setzen eines neuen Hero-Videos wird das generierte Basic Dynamics Video gelöscht.\n\nMöchtest du fortfahren?',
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
                child: const Text('Fortfahren'),
              ),
            ],
          ),
        ) ==
        true;
  }

  Future<void> _setHeroVideo(String url) async {
    final currentDynamics = _dynamicsData['basic']?['video_url'] as String?;
    if (_isDeleteMode ||
        url == _getHeroVideoUrl() ||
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
  Future<void> _initInlineFromHero({bool play = false}) async {
    final request = ++_inlineRequest;
    final hero = _getHeroVideoUrl();
    final previous = _inlineVideoController;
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
      final ctrl = VideoPlayerController.networkUrl(Uri.parse(url));
      pending = ctrl;
      await ctrl.initialize().timeout(const Duration(seconds: 15));
      if (!mounted || request != _inlineRequest || _getHeroVideoUrl() != hero) {
        return;
      }
      await ctrl.setLooping(false);
      if (play) await ctrl.play();
      if (!mounted || request != _inlineRequest) return;
      setState(() => _inlineVideoController = ctrl);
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

  // _videoThumbLocal ungenutzt entfernt

  // Cache für Thumbnail-Controller
  final Map<String, VideoPlayerController> _thumbControllers = {};

  Future<VideoPlayerController?> _videoControllerForThumb(String url) async {
    try {
      // Cache-Check
      if (_thumbControllers.containsKey(url)) {
        final cached = _thumbControllers[url];
        if (cached != null && cached.value.isInitialized) {
          return cached;
        }
      }

      // Frische Download-URL holen
      final fresh = await _refreshDownloadUrl(url) ?? url;
      debugPrint('🎬 _videoControllerForThumb url=$url | fresh=$fresh');

      final controller = VideoPlayerController.networkUrl(Uri.parse(fresh));
      await controller.initialize();
      await controller.setLooping(false);
      // Nicht abspielen - nur erstes Frame zeigen

      _thumbControllers[url] = controller;
      return controller;
    } catch (e) {
      debugPrint('🎬 _videoControllerForThumb error: $e');
      return null;
    }
  }

  Future<void> _playNetworkInline(String url) async {
    if (url == _getHeroVideoUrl()) await _initInlineFromHero(play: true);
  }

  // Lokales Video im großen Player abspielen
  Future<void> _playLocalInline(File file) async {
    try {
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
          context.read<LocalizationService>().t(
            'avatars.details.bithumanBaseUrlMissing',
          ),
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
              final ok = await _avatarService.updateAvatar(updated);
              if (ok) _applyAvatar(updated);
            } else {
              final b = await fRes.stream.bytesToString();
              throw Exception(
                'Figure create fehlgeschlagen: ${fRes.statusCode} ${b.isNotEmpty ? b : ''}',
              );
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
            final body = await streamed.stream.bytesToString();
            if (!mounted) return;
            _showSystemSnack(
              'Generierung fehlgeschlagen: ${streamed.statusCode} ${body.isNotEmpty ? body : ''}',
            );
          }
        },
      );
    } catch (e) {
      if (!mounted) return;
      _showSystemSnack(
        context.read<LocalizationService>().t(
          'avatars.details.errorGeneric',
          params: {'msg': '$e'},
        ),
      );
    } finally {
      if (mounted) setState(() => _isGeneratingAvatar = false);
    }
  }

  Future<VideoPlayerController?> _createThumbController(String url) async {
    try {
      final fresh = await _refreshDownloadUrl(url) ?? url;
      final ctrl = VideoPlayerController.networkUrl(Uri.parse(fresh));
      await ctrl.initialize();
      await ctrl.setLooping(false);
      // Nicht abspielen - nur erstes Frame zeigen
      return ctrl;
    } catch (e) {
      debugPrint('🎬 Thumb controller error: $e');
      return null;
    }
  }

  Future<VideoPlayerController?> _createLocalThumbController(
    String filePath,
  ) async {
    try {
      final ctrl = VideoPlayerController.file(File(filePath));
      await ctrl.initialize();
      await ctrl.setLooping(false);
      // Nicht abspielen - nur erstes Frame zeigen
      return ctrl;
    } catch (e) {
      debugPrint('🎬 Local thumb controller error: $e');
      return null;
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
      debugPrint('🎬 start thumbnail for $url');
      if (_videoThumbCache.containsKey(url)) return _videoThumbCache[url];
      debugPrint('🎬 cache miss -> $url');
      var effectiveUrl = url;
      debugPrint('🎬 Thumbnail für: $effectiveUrl');
      var res = await http.get(Uri.parse(effectiveUrl));
      debugPrint('🎬 Response: ${res.statusCode}');
      if (res.statusCode != 200) {
        final fresh = await _refreshDownloadUrl(url);
        debugPrint('🎬 refresh download -> $fresh');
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
      await tmp.writeAsBytes(res.bodyBytes);
      final data = await vt.VideoThumbnail.thumbnailData(
        video: tmp.path,
        imageFormat: vt.ImageFormat.JPEG,
        maxWidth: 360,
        quality: 60,
      );
      debugPrint('🎬 Thumbnail data: ${data?.length ?? 0} bytes');
      if (data != null) {
        _videoThumbCache[url] = data;
      } else {
        // ebenfalls als "kein Thumb" markieren, um Re-Trys zu vermeiden
        _videoThumbCache[url] = Uint8List(0);
      }
      try {
        // optional: Tempdatei löschen
        await tmp.delete();
      } catch (_) {}
      return data;
    } catch (e) {
      debugPrint('🎬 Thumbnail error: $e');
      // Fehler: einmalig als "kein Thumb" markieren
      _videoThumbCache[url] = Uint8List(0);
      return Uint8List(0);
    } finally {
      // Future-Cache bereinigen – Ergebnis liegt in _videoThumbCache
      _videoThumbFutureCache.remove(url);
    }
  }

  Future<void> _watchVideoThumb(String avatarId, String url) async {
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
            !_videoUrls.contains(url)) {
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

  Future<Uint8List?> _cropPortrait(Uint8List input) async {
    final prepared = await compute(ProfileImageCropDialog.prepare, input);
    if (!mounted) return null;
    final result = await showDialog<cyi.CropResult>(
      context: context,
      barrierDismissible: false,
      builder: (_) => ProfileImageCropDialog(image: prepared),
    );
    if (result is cyi.CropFailure) throw result.cause;
    return result is cyi.CropSuccess ? result.croppedImage : null;
  }

  Future<void> _registerProfileUpload(
    String avatarId,
    String url,
    String name, {
    required bool video,
  }) async {
    final doc = FirebaseFirestore.instance
        .collection('avatars')
        .doc(avatarId)
        .collection(video ? 'videos' : 'images')
        .doc();
    final media = AvatarMedia(
      id: doc.id,
      avatarId: avatarId,
      type: video ? AvatarMediaType.video : AvatarMediaType.image,
      url: url,
      createdAt: DateTime.now().millisecondsSinceEpoch,
      originalFileName: name,
      aspectRatio: video ? null : 9 / 16,
    );
    try {
      await _writeProfileMedia(
        avatarId: avatarId,
        video: video,
        retrain: true,
        change: (state) => state.add(url),
        writeDocuments: (tx) => tx.set(doc, media.toMap()),
      );
    } on FirebaseException catch (error) {
      // With an unknown commit outcome, retain the file a committed avatar may reference.
      if (error.code == 'permission-denied') {
        await FirebaseStorageService.deleteFile(url);
      }
      rethrow;
    } on StateError {
      await FirebaseStorageService.deleteFile(url);
      rethrow;
    }
    if (!mounted) return;
    setState(() {
      _mediaOriginalNames[ProfileMedia.key(url)] = name;
      _mediaOriginalNamesLoaded = true;
    });
    if (video && kIsWeb) unawaited(_watchVideoThumb(avatarId, url));
  }

  void _reportProfileUploads(int saved, List<String> failed) {
    if (!mounted) return;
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

  Future<void> _onAddImages() async {
    final avatarId = _avatarData!.id;
    final List<XFile> files;
    if (kIsWeb) {
      final picked = await FilePicker.platform.pickFiles(
        type: FileType.image,
        allowMultiple: true,
        withData: true,
      );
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
      if (source == ImageSource.camera) {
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
    int saved = 0;
    final failed = <String>[];
    for (final file in files) {
      if (!mounted) break;
      if (_imageUrls.length >= ProfileMedia.imageLimit) {
        failed.add('${file.name} (max. ${ProfileMedia.imageLimit})');
        continue;
      }
      try {
        final cropped = await _cropPortrait(await file.readAsBytes());
        if (cropped == null) continue;
        final suffix = cropped.first == 0x89 ? 'png' : 'jpg';
        final id = FirebaseFirestore.instance.collection('avatars').doc().id;
        final url = await FirebaseStorageService.uploadImageBytes(
          cropped,
          fileName: file.name,
          customPath: 'avatars/$avatarId/images/$id.$suffix',
        );
        if (url == null) {
          failed.add(file.name);
          continue;
        }
        await _registerProfileUpload(avatarId, url, file.name, video: false);
        saved++;
      } catch (error) {
        failed.add('${file.name} ($error)');
      }
    }
    _reportProfileUploads(saved, failed);
  }

  Future<void> _onAddVideos() async {
    final avatarId = _avatarData!.id;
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
      final picked = await FilePicker.platform.pickFiles(
        type: FileType.video,
        allowMultiple: true,
        withData: false,
        withReadStream: kIsWeb,
      );
      files = picked?.files ?? [];
    }
    if (files.isEmpty || !mounted) return;
    final failed = <String>[];
    final accepted = <PlatformFile>[];
    for (final file in files) {
      if (file.size >= ProfileMedia.storageLimitBytes) {
        failed.add('${file.name} (< 50 MiB)');
      } else {
        accepted.add(file);
      }
    }
    int saved = 0;
    final progress = ValueNotifier<double>(0);
    Future<void> upload() async {
      for (int i = 0; i < accepted.length; i++) {
        final file = accepted[i];
        final id = FirebaseFirestore.instance.collection('avatars').doc().id;
        final path = 'avatars/$avatarId/videos/${id}_${p.basename(file.name)}';
        try {
          String? url;
          if (kIsWeb) {
            final buffer = BytesBuilder(copy: false);
            if (file.bytes != null) {
              buffer.add(file.bytes!);
            } else if (file.readStream != null) {
              await for (final chunk in file.readStream!) {
                buffer.add(chunk);
              }
            }
            if (buffer.isEmpty) throw const FormatException();
            url = await FirebaseStorageService.uploadVideoBytes(
              buffer.takeBytes(),
              fileName: file.name,
              customPath: path,
              onProgress: (part) =>
                  progress.value = (i + part * 0.98) / accepted.length,
            );
          } else if (file.path != null) {
            url = await FirebaseStorageService.uploadVideo(
              File(file.path!),
              customPath: path,
              onProgress: (part) =>
                  progress.value = (i + part * 0.98) / accepted.length,
            );
          }
          if (url == null) {
            failed.add(file.name);
            continue;
          }
          await _registerProfileUpload(avatarId, url, file.name, video: true);
          saved++;
        } catch (error) {
          failed.add('${file.name} ($error)');
        }
        if (!mounted) break;
      }
    }

    try {
      if (accepted.isNotEmpty) {
        await _showBlockingProgress<void>(
          title: loc.t('avatars.details.uploadVideosTitle'),
          message: accepted.length == 1
              ? loc.t(
                  'avatars.details.fileSavingMessage',
                  params: {'name': accepted.single.name},
                )
              : loc.t(
                  'avatars.details.filesSavingMessage',
                  params: {'count': '${accepted.length}'},
                ),
          progress: progress,
          task: upload,
        );
      } else {
        await upload();
      }
    } finally {
      progress.dispose();
    }
    _reportProfileUploads(saved, failed);
  }

  Future<void> _onAddTexts() async {
    final result = await FilePicker.platform.pickFiles(
      type: FileType.custom,
      allowedExtensions: ['txt', 'md', 'rtf'],
      allowMultiple: true,
    );
    if (result != null) {
      setState(() {
        for (final f in result.files) {
          if (f.path != null) _newTextFiles.add(File(f.path!));
        }
        _updateDirty();
      });
    }
  }

  Future<void> _onAddAudio() async {
    final locSvc = context.read<LocalizationService>();
    final result = await FilePicker.platform.pickFiles(
      type: FileType.custom,
      allowedExtensions: ['mp3', 'm4a', 'wav', 'aac'],
      allowMultiple: true,
    );
    if (result != null && _avatarData != null) {
      final String avatarId = _avatarData!.id;
      final List<String> uploaded = [];
      final progress = ValueNotifier<double>(0.0);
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
            final sel = result.files[i];
            final String origName = sel.name;
            final String base = origName.isNotEmpty ? origName : 'audio_$i.mp3';
            final String audioPath =
                'avatars/$avatarId/audio/${DateTime.now().millisecondsSinceEpoch}_$i$base';

            String? url;
            final perFileWeight = 1.0 / result.files.length;

            if (kIsWeb) {
              // Web: immer Bytes verwenden, kein dart:io File
              final bytes = sel.bytes;
              if (bytes == null) continue;
              url = await FirebaseStorageService.uploadAudioBytes(
                bytes,
                fileName: base,
                customPath: audioPath,
                onProgress: (v) {
                  progress.value = (i * perFileWeight) + (v * perFileWeight);
                },
              );
            } else {
              // Mobile/Desktop: File-basiert mit Fortschritt
              if (sel.path == null) continue;
              final file = File(sel.path!);
              url = await FirebaseStorageService.uploadWithProgress(
                file,
                'audio',
                customPath: audioPath,
                onProgress: (v) {
                  progress.value = (i * perFileWeight) + (v * perFileWeight);
                },
              );
            }

            if (url != null) {
              uploaded.add(url);
              // Media-Doc anlegen mit originalFileName + voiceClone Flag
              await _addMediaDoc(
                url,
                AvatarMediaType.audio,
                originalFileName: origName,
                voiceClone: true, // Voice Clone Audio
              );
            }
          }

          if (uploaded.isNotEmpty) {
            if (!mounted) return;
            // Lokalen State aktualisieren
            setState(() {
              final current = List<String>.from(_avatarData!.audioUrls);
              current.addAll(uploaded);
              _avatarData = _avatarData!.copyWith(audioUrls: current);
              _activeAudioUrl ??= uploaded.first;
            });

            // Sofort persistent speichern (nur Audio-URLs, keine weiteren Felder anfassen)
            final updated = _avatarData!.copyWith(
              audioUrls: List<String>.from(_avatarData!.audioUrls),
              updatedAt: DateTime.now(),
            );
            final ok = await _avatarService.updateAvatar(updated);
            if (ok) _applyAvatar(updated);
          }
        },
      );

      if (!mounted) return;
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
                  ? 'Wird im Chat angezeigt'
                  : 'Wird nicht im Chat angezeigt',
              child: GestureDetector(
                onTap: () async {
                  final newValue = !(_avatarData?.firstNamePublic ?? false);
                  if (_avatarData != null) {
                    setState(() {
                      _avatarData = _avatarData!.copyWith(
                        firstNamePublic: newValue,
                      );
                    });

                    // Sofort speichern
                    final success = await _avatarService.updateAvatar(
                      _avatarData!,
                    );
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
                  ? 'Wird im Chat angezeigt'
                  : 'Wird nicht im Chat angezeigt',
              child: GestureDetector(
                onTap: () async {
                  final newValue = !(_avatarData?.nicknamePublic ?? false);
                  if (_avatarData != null) {
                    setState(() {
                      _avatarData = _avatarData!.copyWith(
                        nicknamePublic: newValue,
                      );
                    });

                    // Sofort speichern
                    final success = await _avatarService.updateAvatar(
                      _avatarData!,
                    );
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
                  ? 'Wird im Chat angezeigt'
                  : 'Wird nicht im Chat angezeigt',
              child: GestureDetector(
                onTap: () async {
                  final newValue = !(_avatarData?.lastNamePublic ?? false);
                  if (_avatarData != null) {
                    setState(() {
                      _avatarData = _avatarData!.copyWith(
                        lastNamePublic: newValue,
                      );
                    });

                    // Sofort speichern
                    final success = await _avatarService.updateAvatar(
                      _avatarData!,
                    );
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
                                ? 'Deine Adresse'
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
    return Theme(
      data: Theme.of(context).copyWith(
        dividerColor: Colors.white24,
        listTileTheme: const ListTileThemeData(iconColor: AppColors.magenta),
      ),
      child: ExpansionTile(
        initiallyExpanded: false,
        leading: const Icon(Icons.delete_forever, color: Colors.red),
        title: const Text(
          'Avatar löschen',
          style: TextStyle(color: Colors.red),
        ),
        subtitle: const Text(
          'Den Avatar vollständig löschen – inklusive aller Verknüpfungen.',
          style: TextStyle(color: Colors.white70),
        ),
        children: [
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
            child: Align(
              alignment: Alignment.centerLeft,
              child: Text(
                'Achtung: Dieser Vorgang entfernt alle Avatardaten, Medien, Playlists und Timeline‑Einträge. Deine gespeicherten Momente bleiben erhalten.',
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
                    onPressed: _confirmDeleteAvatar,
                    style: OutlinedButton.styleFrom(
                      side: const BorderSide(color: Colors.red),
                      foregroundColor: Colors.red,
                    ),
                    child: const Text('Avatar endgültig löschen'),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Future<void> _confirmDeleteAvatar() async {
    final ok1 = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Avatar löschen?'),
        content: const Text(
          'Willst du diesen Avatar wirklich vollständig löschen?',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Abbrechen'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Ja, löschen'),
          ),
        ],
      ),
    );
    if (ok1 != true) return;

    final ok2 = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Wirklich endgültig löschen?'),
        content: const Text(
          'Dieser Vorgang kann nicht rückgängig gemacht werden.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Abbrechen'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text(
              'Endgültig löschen',
              style: TextStyle(color: Colors.red),
            ),
          ),
        ],
      ),
    );
    if (ok2 != true) return;

    try {
      final id = _avatarData?.id;
      if (id == null) return;
      final success = await AvatarService().deleteAvatar(id);
      if (!mounted) return;
      if (success) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(const SnackBar(content: Text('Avatar gelöscht')));
        Navigator.pushNamedAndRemoveUntil(
          context,
          '/avatar-list',
          (r) => false,
        );
      } else {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(const SnackBar(content: Text('Löschen fehlgeschlagen')));
      }
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text('Fehler: $e')));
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
        File? freeTextLocalFile;
        if (freeText.isNotEmpty) {
          final slug = _slugify(freeText);
          final ts = DateTime.now().millisecondsSinceEpoch;
          // Dateiname: nur bis zu 3 Schlüsselwörter, kein Spitzname-Präfix
          String filename = '${slug}_$ts.txt';
          // Kollisionen vermeiden innerhalb der aktuellen Session-Liste
          final existingNames = <String>{
            ..._textFileUrls.map(_fileNameFromUrl),
            ..._newTextFiles.map((f) => pathFromLocalFile(f.path)),
          };
          filename = _uniqueFileName(filename, existingNames);

          // Auf nicht-Web-Plattformen als temporäre Datei anlegen; auf Web kein dart:io verwenden
          if (!kIsWeb) {
            final tmp = await File(
              '${Directory.systemTemp.path}/$filename',
            ).create();
            await tmp.writeAsString(freeText);
            freeTextLocalFile = tmp;
          }
          freeTextLocalFileName = filename;
          _textAreaController.clear();
        }

        // 1) Upload neue Dateien und URLs sammeln
        final avatarId = _avatarData!.id;
        final allImages = [..._imageUrls];
        final allVideos = [..._videoUrls];
        final allTexts = [..._textFileUrls];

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

        // Upload Text Files
        String? freeTextUploadedUrl;
        String? freeTextUploadedPath;
        String? freeTextUploadedName;
        // a) profile.txt mit Basisdaten immer aktualisieren (nicht in Liste)
        final String profilePath = 'avatars/$avatarId/texts/profile.txt';
        final String profileContent = _buildProfileTextContent(
          firstName: _firstNameController.text.trim(),
          lastName: _lastNameController.text.trim().isEmpty
              ? null
              : _lastNameController.text.trim(),
          nickname: _nicknameController.text.trim().isEmpty
              ? null
              : _nicknameController.text.trim(),
          birthDate: _birthDate,
          deathDate: _deathDate,
          calculatedAge: _calculatedAge,
        );
        // Profiltext hochladen – Web ohne dart:io, Mobile mit temporärer Datei
        if (kIsWeb) {
          final bytes = Uint8List.fromList(utf8.encode(profileContent));
          await FirebaseStorageService.uploadTextBytes(
            bytes,
            customPath: profilePath,
          );
        } else {
          final File profileTmp = await File(
            '${Directory.systemTemp.path}/profile_${DateTime.now().millisecondsSinceEpoch}.txt',
          ).create();
          await profileTmp.writeAsString(profileContent);
          await FirebaseStorageService.uploadTextFile(
            profileTmp,
            customPath: profilePath,
          );
        }

        // b) Freitext als sichtbare Datei hochladen (in Liste aufnehmen)
        if (freeText.isNotEmpty && freeTextLocalFileName != null) {
          final storageCopyPath =
              'avatars/$avatarId/texts/$freeTextLocalFileName';
          String? copyUrl;
          if (kIsWeb) {
            // Auf Web: Inhalte direkt als Bytes hochladen (kein File/Namespace-Fehler)
            final bytes = Uint8List.fromList(utf8.encode(freeText));
            copyUrl = await FirebaseStorageService.uploadTextBytes(
              bytes,
              customPath: storageCopyPath,
            );
          } else if (freeTextLocalFile != null) {
            // Mobile/Desktop: temporäre Datei hochladen
            copyUrl = await FirebaseStorageService.uploadTextFile(
              freeTextLocalFile,
              customPath: storageCopyPath,
            );
          }
          if (copyUrl != null) {
            allTexts.add(copyUrl);
            freeTextUploadedUrl = copyUrl;
            freeTextUploadedPath = storageCopyPath;
            freeTextUploadedName = freeTextLocalFileName;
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
                final baseName = p.basename(_newTextFiles[i].path);
                final safeName = baseName.endsWith('.txt')
                    ? baseName
                    : '$baseName.txt';
                final storagePath = 'avatars/$avatarId/texts/$safeName';
                final url = await FirebaseStorageService.uploadWithProgress(
                  _newTextFiles[i],
                  'texts',
                  customPath: storagePath,
                  onProgress: (v) {
                    final perFile = 1.0 / _newTextFiles.length;
                    txtProgress.value = (i * perFile) + (v * perFile);
                  },
                );
                if (url != null) {
                  allTexts.add(url);
                  if (mounted) {
                    setState(() => _textFileUrls.add(url));
                  }
                }
              }
            },
          );
        }

        // Upload Audio Files einzeln (wird gespeichert und im Avatar geführt)
        final List<String> allAudios = List<String>.from(
          _avatarData?.audioUrls ?? const <String>[],
        );
        for (int i = 0; i < _newAudioFiles.length; i++) {
          final String base = p.basename(_newAudioFiles[i].path);
          final String audioPath =
              'avatars/$avatarId/audio/${DateTime.now().millisecondsSinceEpoch}_$i$base';
          final url = await FirebaseStorageService.uploadAudio(
            _newAudioFiles[i],
            customPath: audioPath,
          );
          if (url != null) allAudios.add(url);
        }

        // 3) Profilbild setzen, falls noch nicht gewählt
        String? avatarImageUrl = _profileImageUrl;
        if (avatarImageUrl == null && allImages.isNotEmpty) {
          avatarImageUrl = allImages.first;
        }

        // 3b) Training-Counts aktualisieren
        // Voice-Map aufbauen: bestehenden elevenVoiceId erhalten oder Auswahl verwenden
        String? existingVoiceId;
        try {
          existingVoiceId =
              (_avatarData?.training?['voice']?['elevenVoiceId'] as String?)
                  ?.trim();
        } catch (_) {}

        final totalDocuments =
            allImages.length +
            allVideos.length +
            allTexts.length +
            (_avatarData!.writtenTexts.length);
        // ElevenLabs Voice-ID bestimmen
        final Map<String, dynamic> prevVoice = Map<String, dynamic>.from(
          _avatarData?.training?['voice'] ?? {},
        );
        final String? cloneVoiceId = (prevVoice['cloneVoiceId'] as String?)
            ?.trim();
        String? chosenVoiceId;
        if (_selectedVoiceId == '__CLONE__') {
          // explizit Klon nutzen
          chosenVoiceId = cloneVoiceId ?? existingVoiceId;
        } else if ((_selectedVoiceId ?? '').isNotEmpty) {
          chosenVoiceId = _selectedVoiceId;
        } else {
          chosenVoiceId = existingVoiceId;
        }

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
          'voice': {
            'activeUrl': _activeAudioUrl,
            'candidates': allAudios,
            if ((chosenVoiceId)?.isNotEmpty == true)
              'elevenVoiceId': chosenVoiceId,
          },
        };

        // 4) Avatar updaten
        debugPrint('💾 SAVING ADDRESS:');
        debugPrint('  City: "${_cityController.text.trim()}"');
        debugPrint('  PostalCode: "${_postalCodeController.text.trim()}"');
        debugPrint('  Country: "${_countryController.text.trim()}"');

        final updated = _avatarData!.copyWith(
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
          audioUrls: allAudios,
          avatarImageUrl: avatarImageUrl,
          training: training,
          greetingText: _greetingController.text.trim(),
          role: _role,
        );

        bool ok = false;
        await _showBlockingProgress<void>(
          title: locSvc.t('avatars.details.savingTitle'),
          message: locSvc.t('avatars.details.savingData'),
          task: () async {
            debugPrint('💾 Updated object city: "${updated.city}"');
            debugPrint('💾 Updated object postalCode: "${updated.postalCode}"');
            debugPrint('💾 Updated object country: "${updated.country}"');
            debugPrint('💾 Calling avatarService.updateAvatar...');
            ok = await _avatarService.updateAvatar(updated);
            debugPrint('💾 updateAvatar returned: $ok');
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
          _applyAvatar(updated);
          if (!mounted) return;

          // 5) Nach erfolgreichem Speichern: Kombinierten Text an Memory-API senden (fire-and-forget)
          final String uid = FirebaseAuth.instance.currentUser!.uid;
          // kombiniere Freitext + Inhalte der neuen Textdateien
          String combinedText = '';
          if (freeText.isNotEmpty) {
            combinedText += '$freeText\n\n';
          }
          for (final f in _newTextFiles) {
            try {
              final content = await f.readAsString();
              if (content.trim().isNotEmpty) {
                combinedText += '${content.trim()}\n\n';
              }
            } catch (_) {}
          }
          // Texte in Speicher übernehmen – immer mit modalem Spinner
          await _showBlockingProgress<void>(
            title: locSvc.t('avatars.details.savingTitle'),
            message: locSvc.t('avatars.details.textsTransferMessage'),
            task: () async {
              // IMMER: profile.txt (Personendaten) an Pinecone senden
              debugPrint('🟢 Sende Personendaten an Pinecone...');
              try {
                await _triggerMemoryInsert(
                  userId: uid,
                  avatarId: updated.id,
                  fullText: profileContent,
                  fileName: 'profile.txt',
                  filePath: profilePath,
                  source: 'profile',
                );
                debugPrint('✅ Personendaten an Pinecone gesendet');
              } catch (e, stack) {
                debugPrint('❌ Personendaten Pinecone-Fehler: $e');
                debugPrint('Stack: $stack');
              }

              // Optional: Freitext + neue Textdateien an Pinecone senden
              if (combinedText.trim().isNotEmpty) {
                debugPrint('🟢 Sende Textdateien an Pinecone...');
                try {
                  await _triggerMemoryInsert(
                    userId: uid,
                    avatarId: updated.id,
                    fullText: combinedText,
                    fileUrl: freeTextUploadedUrl,
                    fileName: freeTextUploadedName,
                    filePath: freeTextUploadedPath,
                    source: 'app',
                  );
                  debugPrint('✅ Textdateien an Pinecone gesendet');
                } catch (e, stack) {
                  debugPrint('❌ Textdateien Pinecone-Fehler: $e');
                  debugPrint('Stack: $stack');
                }
              }
            },
          );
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
          // Jetzt lokale Textdateien leeren (nachdem wir sie gelesen/gesendet haben)
          _newTextFiles.clear();
          _newAudioFiles.clear();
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
      } catch (e) {
        if (!mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              context.read<LocalizationService>().t(
                'avatars.details.error',
                params: {'msg': e.toString()},
              ),
            ),
          ),
        );
      } finally {
        if (mounted) {
          setState(() {
            _isSaving = false;
            _isDirty = false;
          });
        }
      }
    }();
  }

  Future<void> _saveGreetingOnly() async {
    if (_avatarData == null || _isSaving) return;
    final avatar = _avatarData!;
    final updated = avatar.copyWith(
      greetingText: _greetingController.text.trim(),
      updatedAt: DateTime.now(),
    );
    setState(() {
      _isSaving = true;
    });
    try {
      final ok = await _avatarService.updateAvatar(updated);
      if (ok && mounted) {
        setState(() {
          _avatarData = updated;
          _greetingBaseline = _greetingController.text.trim();
          _greetingDirty = false;
          _isDirty = false;
        });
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
    } finally {
      if (mounted) {
        setState(() {
          _isSaving = false;
        });
      }
    }
  }

  String _pineconeApiBaseUrl() {
    return EnvService.pineconeApiBaseUrl();
  }

  Future<void> _triggerMemoryInsert({
    required String userId,
    required String avatarId,
    required String fullText,
    String? fileUrl,
    String? fileName,
    String? filePath,
    String? source,
  }) async {
    final base = _pineconeApiBaseUrl();
    debugPrint('🔵 _pineconeApiBaseUrl(): "$base"');
    if (base.isEmpty) {
      debugPrint(
        '❌ PINECONE_API_BASE_URL ist leer - Memory Insert übersprungen!',
      );
      debugPrint(
        '💡 Setze PINECONE_API_BASE_URL in .env oder nutze Fallback Cloud Functions',
      );
      return;
    }
    final uri = Uri.parse('$base/avatar/memory/insert');
    final Map<String, dynamic> payload = {
      'user_id': userId,
      'avatar_id': avatarId,
      'full_text': fullText,
      'source': source ?? 'app',
      // Chunking-Parameter aus UI übergeben
      'target_tokens': _targetTokens.round(),
      'overlap': (_targetTokens * (_overlapPercent / 100.0)).round(),
      'min_chunk_tokens': _minChunkTokens.round(),
      if (fileUrl != null) 'file_url': fileUrl,
      if (fileName != null) 'file_name': fileName,
      if (filePath != null) 'file_path': filePath,
    };
    try {
      debugPrint('🔵 Memory Insert Request: $uri');
      debugPrint('🔵 Payload: ${jsonEncode(payload)}');
      final res = await http
          .post(
            uri,
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode(payload),
          )
          // Memory-Insert kann wegen Pinecone/Cold-Start länger dauern → großzügiger Timeout
          .timeout(const Duration(seconds: 90));
      debugPrint('🔵 Memory Insert Response: ${res.statusCode}');
      debugPrint('🔵 Response Body: ${res.body}');
      if (res.statusCode < 200 || res.statusCode >= 300) {
        if (mounted) {
          _showSystemSnack(
            'Memory insert fehlgeschlagen (${res.statusCode}): ${res.body}',
          );
        }
      } else {
        debugPrint('✅ Memory insert erfolgreich');
      }
    } catch (e, stackTrace) {
      debugPrint('❌ Memory insert Exception: $e');
      debugPrint('❌ StackTrace: $stackTrace');
      if (mounted) {
        _showSystemSnack('Memory insert Fehler: $e');
      }
    }
  }

  Future<void> _fallbackDebugUpsert({
    required String userId,
    required String avatarId,
    String? note,
  }) async {
    final base = _pineconeApiBaseUrl();
    if (base.isEmpty) return;
    try {
      final uri = Uri.parse('$base/debug/upsert');
      await http.post(
        uri,
        headers: {'Content-Type': 'application/json'},
        body: jsonEncode({
          'user_id': userId,
          'avatar_id': avatarId,
          if (note != null) 'text': note,
        }),
      );
    } catch (_) {}
  }

  Future<void> _triggerMemoryDelete({
    required String userId,
    required String avatarId,
    String? fileUrl,
    String? fileName,
    String? filePath,
  }) async {
    final base = _pineconeApiBaseUrl();
    if (base.isEmpty) return; // kein Backend erreichbar → still weiter
    final uri = Uri.parse('$base/avatar/memory/delete/by-file');
    final Map<String, dynamic> payload = {
      'user_id': userId,
      'avatar_id': avatarId,
      if (fileUrl != null) 'file_url': fileUrl,
      if (fileName != null) 'file_name': fileName,
      if (filePath != null) 'file_path': filePath,
    };
    try {
      final res = await http
          .post(
            uri,
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode(payload),
          )
          .timeout(const Duration(seconds: 6));
      // optional: Status prüfen, aber UI nicht blockieren
      if (res.statusCode < 200 || res.statusCode >= 300) {
        // nur loggen/snacken wenn nötig – hier bewusst still
      }
    } on TimeoutException {
      // Backend langsam/offline – UI nicht blockieren
    } catch (_) {
      // Fehler beim Löschen ignorieren (lokal schon entfernt)
    }
  }

  Future<void> _confirmDeleteSelectedImages() async {
    final total =
        _selectedRemoteImages.length +
        _selectedLocalImages.length +
        _selectedRemoteVideos.length +
        _selectedLocalVideos.length;
    if (total == 0) return;
    final ok = await showDialog<bool>(
      context: context,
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
                ..._selectedRemoteImages.map(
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
                ..._selectedRemoteVideos.map(
                  (u) => ClipRRect(
                    borderRadius: BorderRadius.circular(8),
                    child: SizedBox(
                      width: 54,
                      height: 96,
                      child: FutureBuilder<VideoPlayerController?>(
                        future: _createThumbController(u),
                        builder: (context, snapshot) {
                          if (snapshot.hasData && snapshot.data != null) {
                            return VideoPlayer(snapshot.data!);
                          }
                          return Container(
                            color: Colors.black26,
                            child: const Icon(
                              Icons.videocam,
                              color: Colors.white70,
                            ),
                          );
                        },
                      ),
                    ),
                  ),
                ),
                ..._selectedLocalVideos.map(
                  (filePath) => ClipRRect(
                    borderRadius: BorderRadius.circular(8),
                    child: SizedBox(
                      width: 54,
                      height: 96,
                      child: FutureBuilder<VideoPlayerController?>(
                        future: _createLocalThumbController(filePath),
                        builder: (context, snapshot) {
                          if (snapshot.hasData && snapshot.data != null) {
                            return VideoPlayer(snapshot.data!);
                          }
                          return Container(
                            color: Colors.black26,
                            child: const Icon(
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
    if (ok != true) return;

    final avatarId = _avatarData!.id;
    for (final video in [false, true]) {
      final selected = List.of(
        video ? _selectedRemoteVideos : _selectedRemoteImages,
      );
      if (selected.isEmpty) continue;
      final deletingVideoHero = video && selected.contains(_getHeroVideoUrl());
      final confirmedDynamics = _dynamicsData['basic']?['video_url'] as String?;
      if (deletingVideoHero && !await _confirmDynamicsChange()) return;
      final documents = {
        for (final url in selected)
          url: await _profileMediaDocs(avatarId, url, video: video),
      };
      await _writeProfileMedia(
        avatarId: avatarId,
        video: video,
        originals: documents.values.expand((docs) => docs),
        invalidateDynamics: deletingVideoHero,
        confirmedDynamicsUrl: confirmedDynamics,
        change: (media) {
          if (video && deletingVideoHero != selected.any(media.isHero)) {
            throw StateError('Hero selection changed');
          }
          for (final url in selected) {
            if (media.indexOf(url) < 0) throw StateError('Media has changed');
            media.remove(url);
          }
        },
        writeDocuments: (tx) {
          for (final docs in documents.values) {
            for (final doc in docs) {
              tx.delete(doc.reference);
            }
          }
        },
      );
      for (final url in selected) {
        await _cleanProfileFiles(avatarId, url, documents[url]!, video: video);
        (video ? _selectedRemoteVideos : _selectedRemoteImages).remove(url);
        _recentlyTrimmedVideoUrls.remove(url);
      }
    }
    if (!mounted) return;
    setState(() {
      _newImageFiles.removeWhere((f) => _selectedLocalImages.contains(f.path));
      _newVideoFiles.removeWhere((f) => _selectedLocalVideos.contains(f.path));
      _selectedLocalImages.clear();
      _selectedLocalVideos.clear();
      _isDeleteMode = false;
    });
  }

  @override
  Widget build(BuildContext context) {
    final backgroundImage = _profileImageUrl ?? _avatarData?.avatarImageUrl;
    final isEmbed = ((ModalRoute.of(context)?.settings.arguments is Map)
        ? ((ModalRoute.of(context)?.settings.arguments as Map)['embed'] == true)
        : false);

    return Scaffold(
      appBar: AppBar(
        title: Text(
          context.watch<LocalizationService>().t('avatars.details.appbarTitle'),
        ),
        backgroundColor: Colors.black,
        foregroundColor: Colors.white,
        leading: IconButton(
          icon: const Icon(Icons.arrow_back, color: Colors.white),
          onPressed: () {
            // Zurück zu "Meine Avatare" (mit Footer Navigation)
            Navigator.pop(context);
          },
        ),
        actions: [
          if (_isDirty && _hasNonGreetingDirty)
            IconButton(
              tooltip: context.read<LocalizationService>().t(
                'avatars.details.saveTooltip',
              ),
              onPressed: _isSaving ? null : _saveAvatarDetails,
              icon: ShaderMask(
                shaderCallback: (bounds) => Theme.of(
                  context,
                ).extension<AppGradients>()!.magentaBlue.createShader(bounds),
                child: Icon(
                  Icons.save_outlined,
                  color: _isSaving ? Colors.grey : Colors.white,
                  size: 21.4,
                ),
              ),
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
            // Hero-Media Navigation (außerhalb des ScrollView-Paddings)
            _buildHeroMediaNav(),
            // Scrollable Content
            Expanded(
              child: SingleChildScrollView(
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
            )
          : null,
    );
  }

  Future<List<QueryDocumentSnapshot<Map<String, dynamic>>>> _profileMediaDocs(
    String avatarId,
    String url, {
    required bool video,
  }) async {
    final collection = FirebaseFirestore.instance
        .collection('avatars')
        .doc(avatarId)
        .collection(video ? 'videos' : 'images');
    final matches = await collection.where('url', isEqualTo: url).get();
    if (matches.docs.isNotEmpty) return matches.docs;
    // Older references can contain a different download token for the same file.
    return (await collection.get()).docs.where((doc) {
      final value = doc.data()['url'];
      return value is String &&
          ProfileMedia.key(value) == ProfileMedia.key(url);
    }).toList();
  }

  Future<void> _onImageRecrop(String url) => _runProfileAction(() async {
    final avatarId = _avatarData!.id;
    final errorMessage = context.read<LocalizationService>().t(
      'errorUploadFailed',
    );
    setState(() => _isRecropping[url] = true);
    try {
      final response = await http
          .get(Uri.parse(url))
          .timeout(const Duration(seconds: 20));
      if (response.statusCode != 200) {
        throw StateError('HTTP ${response.statusCode}');
      }
      final cropped = await _cropPortrait(response.bodyBytes);
      if (cropped == null || !mounted) return;
      final docs = await _profileMediaDocs(avatarId, url, video: false);
      final imageDocs = FirebaseFirestore.instance
          .collection('avatars')
          .doc(avatarId)
          .collection('images');
      final revision = imageDocs.doc().id;
      final suffix = cropped.first == 0x89 ? 'png' : 'jpg';
      final newUrl = await FirebaseStorageService.uploadImageBytes(
        cropped,
        customPath: 'avatars/$avatarId/images/$revision.$suffix',
      );
      if (newUrl == null) {
        throw StateError(errorMessage);
      }
      final name = _fileNameFromUrl(url);
      // The cropped image itself is a valid immediate preview on web and mobile.
      final fields = {'url': newUrl, 'thumbUrl': newUrl, 'aspectRatio': 9 / 16};
      try {
        await _writeProfileMedia(
          avatarId: avatarId,
          video: false,
          originals: docs,
          change: (media) => media.replace(url, newUrl),
          writeDocuments: (tx) {
            for (final doc in docs) {
              tx.update(doc.reference, fields);
            }
            if (docs.isEmpty) {
              tx.set(imageDocs.doc(revision), {
                ...fields,
                'id': revision,
                'type': 'image',
                'avatarId': avatarId,
                'originalFileName': name,
                'createdAt': DateTime.now().millisecondsSinceEpoch,
              });
            }
          },
        );
      } on StateError {
        await FirebaseStorageService.deleteFile(newUrl);
        rethrow;
      } on FirebaseException catch (error) {
        if (error.code == 'permission-denied') {
          await FirebaseStorageService.deleteFile(newUrl);
        }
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
      await _cleanProfileFiles(avatarId, url, docs, video: false);
    } finally {
      if (mounted) setState(() => _isRecropping.remove(url));
    }
  });

  Future<void> _cleanProfileFiles(
    String avatarId,
    String url,
    List<QueryDocumentSnapshot<Map<String, dynamic>>> docs, {
    required bool video,
  }) async {
    final folder = 'avatars/$avatarId/${video ? 'videos' : 'images'}/';
    final files = {
      url,
      for (final doc in docs)
        if (doc.data()['thumbUrl'] is String) doc.data()['thumbUrl'] as String,
    };
    for (final file in files) {
      // Older covers may be user assets outside this avatar's storage directory.
      final path = FirebaseStorageService.pathFromUrl(file);
      if (path.startsWith(folder) &&
          (file == url || path.startsWith('${folder}thumbs/'))) {
        try {
          await FirebaseStorage.instance.ref(path).delete();
        } on FirebaseException catch (error) {
          if (error.code != 'object-not-found') rethrow;
        }
      }
    }
  }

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
        writeDocuments: (tx) {
          for (final doc in docs) {
            tx.update(doc.reference, {
              'url': fresh,
              if (doc.data()['thumbUrl'] == url) 'thumbUrl': fresh,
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
          title: const Text('Land fehlt'),
          content: const Text(
            'Bitte gib das zugehörige Land ein (z.B. Deutschland).',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('OK'),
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
          title: const Text('Keine Adresse gefunden'),
          content: const Text(
            'Zu den eingegebenen Werten gibt es leider keine Adresse. Bitte überprüfe deine Eingabe.',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('OK'),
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
      await _showRegionError('Ungültige PLZ für Deutschland.');
      return;
    }

    // Länderweite PLZ-Validierung (z. B. BD = 4-stellig)
    if (!_postalValidForCountry(inputPostal, countryCode)) {
      await _showRegionError('Die PLZ passt nicht zum gewählten Land.');
      return;
    }

    // Zusätzliche Kreuzprüfung: Wenn sowohl PLZ als auch City eingegeben wurden,
    // müssen beide zum Resolver passen.
    if (inputPostal.isNotEmpty && inputCityRaw.isNotEmpty) {
      final bothMatch =
          (inputPostal == postal) &&
          (normInputCity == normResolvedCity || normResolvedCity.isEmpty);
      if (!bothMatch) {
        await _showRegionError('Die Stadt passt nicht zur PLZ.');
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
        await _showRegionError('Die PLZ passt nicht zum gewählten Land.');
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
          await _showRegionError('Die Stadt passt nicht zur PLZ.');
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
          await _showRegionError('Die Stadt passt nicht zur PLZ.');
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
        title: const Text('Adresse unplausibel'),
        content: Text(message),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('OK'),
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
      // Versuche Video-Dauer auszulesen
      Future<double> fetch() async {
        final controller = VideoPlayerController.networkUrl(
          Uri.parse(heroVideoUrl),
        );
        try {
          await controller.initialize().timeout(const Duration(seconds: 15));
          return controller.value.duration.inMilliseconds / 1000;
        } finally {
          await controller.dispose();
        }
      }

      final visit = AvatarSectionSession.lookup(_avatarData?.id ?? '');
      final duration =
          await (visit?.value(('duration', heroVideoUrl), fetch) ?? fetch());
      if (!mounted || _getHeroVideoUrl() != heroVideoUrl) return;

      setState(() {
        _heroVideoDuration = duration;
        _heroVideoTooLong = duration > 10;
      });

      debugPrint('🎬 Hero-Video Dauer: ${duration}s (Max: 10s)');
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
          '✅ Standard-Parameter für "${_dynamicsData[dynamicsId]?['name'] ?? dynamicsId}" wiederhergestellt',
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
    if (_avatarData == null) return;

    final dynamicsName =
        (_dynamicsData[dynamicsId]?['name'] as String?) ??
        (dynamicsId == 'basic' ? 'Basic' : dynamicsId);

    // Bestätigung
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Video löschen?'),
        content: Text(
          'Möchtest du das generierte Video für "$dynamicsName" wirklich löschen?\n\n'
          '${dynamicsId == 'basic' ? 'Im Chat wird dann nur das Hero-Image angezeigt.' : ''}',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Abbrechen'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(context, true),
            style: TextButton.styleFrom(foregroundColor: Colors.red),
            child: const Text('Löschen'),
          ),
        ],
      ),
    );

    if (confirmed != true) return;

    try {
      // Lösche Video-URL aus Firestore
      await FirebaseFirestore.instance
          .collection('avatars')
          .doc(_avatarData!.id)
          .update({
            'dynamics.$dynamicsId.video_url': FieldValue.delete(),
            'dynamics.$dynamicsId.status': 'pending',
          });

      // Aktualisiere lokalen State
      setState(() {
        _dynamicsData[dynamicsId]?['video_url'] = null;
        _dynamicsData[dynamicsId]?['status'] = 'pending';
      });

      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('✅ Video für "$dynamicsName" gelöscht'),
            backgroundColor: Colors.green,
          ),
        );
      }
    } catch (e) {
      debugPrint('❌ Fehler beim Löschen: $e');
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Fehler beim Löschen: $e'),
            backgroundColor: Colors.red,
          ),
        );
      }
    }
  }

  void _cancelDynamicsGeneration(String dynamicsId) {
    if (!_generatingDynamics.contains(dynamicsId)) return;

    // Timer stoppen
    _dynamicsTimers[dynamicsId]?.cancel();
    _dynamicsTimers.remove(dynamicsId);

    // Status zurücksetzen
    setState(() {
      _generatingDynamics.remove(dynamicsId);
      _dynamicsTimeRemaining.remove(dynamicsId);
    });

    final dynamicsName =
        (_dynamicsData[dynamicsId]?['name'] as String?) ??
        (dynamicsId == 'basic' ? 'Basic' : dynamicsId);

    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text('⚠️ Generierung von "$dynamicsName" abgebrochen'),
        backgroundColor: Colors.orange,
        duration: const Duration(seconds: 3),
      ),
    );
  }

  // 🚀 Live Avatar mit bitHuman generieren
  Future<void> _generateLiveAvatar(String model) async {
    if (_avatarData == null) return;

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
          const SnackBar(
            content: Text('Bitte zuerst ein Hero-Image hochladen.'),
            backgroundColor: Colors.orange,
            duration: Duration(seconds: 3),
          ),
        );
      }
      return;
    }

    if (heroAudioUrl == null || heroAudioUrl.isEmpty) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Bitte zuerst eine Hero-Audio hochladen.'),
            backgroundColor: Colors.orange,
            duration: Duration(seconds: 3),
          ),
        );
      }
      return;
    }

    final avatarId = _avatarData!.id;
    final firestore = FirebaseFirestore.instance;
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return;
    setState(() => _isGeneratingLiveAvatar = true);
    try {
      final prefs = await SharedPreferences.getInstance();
      final key =
          'bithuman-generation:${firestore.app.options.projectId}:$uid:$avatarId:$model';
      final requestId =
          prefs.getString(key) ?? firestore.collection('avatars').doc().id;
      await prefs.setString(key, requestId);
      final ok = await CreditsService.trySpendCredits(
        credits: _creditsPerLiveAvatarGeneration,
        actionType: 'liveAvatar',
        avatarId: avatarId,
        metadata: {'model': model},
        generationRequestId: requestId,
      );
      if (!ok) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: const Text('Zu wenig Credits für Live Avatar.'),
              backgroundColor: Colors.redAccent,
              duration: const Duration(seconds: 4),
              action: SnackBarAction(
                label: 'Credits kaufen',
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

      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('🚀 Live Avatar wird generiert... (1-3 Minuten)'),
            backgroundColor: Colors.blue,
            duration: Duration(seconds: 3),
          ),
        );
      }

      // BitHuman Agent erstellen (mit gewähltem Model)
      debugPrint('🎬 Creating Agent with model: $model');
      final agentId = await BitHumanService.createAgent(
        avatarId: avatarId,
        requestId: requestId,
        imageUrl: heroImageUrl,
        audioUrl: heroAudioUrl,
      );

      final status = await BitHumanService.waitForAgent(avatarId, requestId);
      if (status == 'failed') await prefs.remove(key);
      if (status == 'ready') {
        if (mounted && _avatarData?.id == avatarId) {
          setState(() => _liveAvatarAgentId = agentId);
        }

        await FirebaseFirestore.instance
            .collection('avatars')
            .doc(avatarId)
            .update({
              'liveAvatar': {
                'agentId': agentId,
                'model': model,
                'createdAt': FieldValue.serverTimestamp(),
              },
            });
        await prefs.remove(key);

        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(
                '✅ Live Avatar erfolgreich erstellt!\nAgent ID: $agentId',
              ),
              backgroundColor: Colors.green,
              duration: const Duration(seconds: 5),
            ),
          );
        }
      } else {
        debugPrint('❌ Agent-Generierung fehlgeschlagen');
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
              content: Text(
                '❌ Live Avatar Generierung fehlgeschlagen. Bitte erneut versuchen.',
              ),
              backgroundColor: Colors.red,
              duration: Duration(seconds: 5),
            ),
          );
        }
      }
    } catch (e, stackTrace) {
      debugPrint('❌ Fehler bei Live Avatar Generierung: $e');
      debugPrint('   StackTrace: $stackTrace');
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('❌ Fehler: $e'),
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

  Future<void> _generateDynamics(String dynamicsId) async {
    if (_avatarData == null) return;

    // 🧮 1x kostenlos pro Avatar, danach 5 Credits pro Run
    final training = Map<String, dynamic>.from(_avatarData!.training ?? {});
    final bool freeUsed = (training['dynamicsFreeUsed'] as bool?) ?? false;

    if (!freeUsed) {
      // Ersten Run als "free" markieren (nur pro Avatar einmal)
      try {
        training['dynamicsFreeUsed'] = true;
        final updatedAvatar = _avatarData!.copyWith(
          training: training,
          updatedAt: DateTime.now(),
        );
        final ok = await _avatarService.updateAvatar(updatedAvatar);
        if (ok && mounted) {
          await _applyAvatar(updatedAvatar);
        }
      } catch (e) {
        debugPrint('⚠️ dynamicsFreeUsed konnte nicht gespeichert werden: $e');
      }
    } else {
      // Weitere Runs kosten Credits → vorher bestätigen
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          backgroundColor: const Color(0xFF121212),
          title: const Text(
            'Dynamics generieren?',
            style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold),
          ),
          content: Text(
            'Diese Dynamics‑Generierung kostet $_creditsPerDynamicsGeneration Credits '
            '(die erste war kostenlos). Möchtest du fortfahren?',
            style: const TextStyle(color: Colors.white70),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Abbrechen'),
            ),
            TextButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text(
                'Ja, 5 Credits verwenden',
                style: TextStyle(color: AppColors.lightBlue),
              ),
            ),
          ],
        ),
      );

      if (confirmed != true) return;

      // Weitere Runs kosten Credits
      final ok = await CreditsService.trySpendCredits(
        credits: _creditsPerDynamicsGeneration,
        actionType: 'dynamics',
        avatarId: _avatarData!.id,
        metadata: {'dynamicsId': dynamicsId},
      );
      if (!ok) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: const Text('Zu wenig Credits für Dynamics.'),
              backgroundColor: Colors.redAccent,
              duration: const Duration(seconds: 4),
              action: SnackBarAction(
                label: 'Credits kaufen',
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
    }

    // Verhindere mehrfaches Starten
    if (_generatingDynamics.contains(dynamicsId)) {
      debugPrint('⚠️ Dynamics "$dynamicsId" wird bereits generiert');
      return;
    }

    // Prüfe zwingend: heroVideoUrl vorhanden
    final heroVideoUrl = _getHeroVideoUrl();
    if (heroVideoUrl == null || heroVideoUrl.isEmpty) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text(
              'Bitte zuerst ein Hero-Video hochladen und definieren.',
            ),
            backgroundColor: Colors.orange,
            duration: Duration(seconds: 3),
          ),
        );
      }
      return;
    }

    setState(() => _generatingDynamics.add(dynamicsId));

    try {
      // 🎯 Starte Countdown-Timer (geschätzt 120 Sekunden mit GPU)
      final estimatedSeconds = 120;
      setState(() => _dynamicsTimeRemaining[dynamicsId] = estimatedSeconds);

      _dynamicsTimers[dynamicsId]?.cancel();
      _dynamicsTimers[dynamicsId] = Timer.periodic(const Duration(seconds: 1), (
        timer,
      ) {
        if (!mounted) {
          timer.cancel();
          return;
        }
        setState(() {
          final remaining = _dynamicsTimeRemaining[dynamicsId] ?? 0;
          if (remaining > 0) {
            _dynamicsTimeRemaining[dynamicsId] = remaining - 1;
          }
        });
      });

      if (mounted) {
        final dynamicsName =
            (_dynamicsData[dynamicsId]?['name'] as String?) ??
            (dynamicsId == 'basic' ? 'Basic' : dynamicsId);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              '⏳ Dynamics "$dynamicsName" wird generiert...\n'
              '🚀 Mit GPU: ca. 60-120 Sekunden!',
            ),
            backgroundColor: Colors.orange,
            duration: const Duration(seconds: 3),
          ),
        );
      }

      // 🚀 Sende Request an Modal.com (läuft asynchron!)
      http.Response response;
      try {
        response = await http
            .post(
              Uri.parse(
                'https://romeo1971--sunriza-dynamics-api-generate-dynamics.modal.run',
              ),
              headers: {'Content-Type': 'application/json'},
              body: jsonEncode({
                'avatar_id': _avatarData!.id,
                'dynamics_id': dynamicsId,
                'parameters': {
                  'driving_multiplier': _drivingMultipliers[dynamicsId] ?? 0.41,
                  'scale': _animationScales[dynamicsId] ?? 1.7,
                  'source_max_dim': _sourceMaxDims[dynamicsId] ?? 1600,
                  'animation_region': _animationRegions[dynamicsId] ?? 'all',
                },
              }),
            )
            .timeout(
              const Duration(seconds: 30),
              onTimeout: () {
                throw Exception(
                  'Modal.com Timeout - Function schläft oder überlastet. Bitte nochmal versuchen.',
                );
              },
            );
      } catch (e) {
        debugPrint('🔴 Modal.com Request Error: $e');
        _dynamicsTimers[dynamicsId]?.cancel();
        setState(() => _generatingDynamics.remove(dynamicsId));
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(
                '❌ Modal.com nicht erreichbar:\n$e\n\nBitte nochmal versuchen (Cold Start 10-15 Sek)',
              ),
              backgroundColor: Colors.red,
              duration: const Duration(seconds: 5),
            ),
          );
        }
        return;
      }

      // Backend antwortet jetzt asynchron mit {status: "generating"}
      // → Timer NICHT stoppen; wir warten auf Firestore-Update
      if (response.statusCode == 200) {
        final responseData = jsonDecode(response.body);

        if (responseData['status'] == 'success') {
          // Seltener Fall (Synchron-Erfolg)
          _dynamicsTimers[dynamicsId]?.cancel();
          debugPrint('✅ Dynamics Video erstellt');

          // Fertig! Entferne aus generierenden
          setState(() => _generatingDynamics.remove(dynamicsId));

          // Lade Dynamics-Daten neu
          await _loadDynamicsData(_avatarData!.id);

          if (mounted) {
            final dynamicsName =
                (_dynamicsData[dynamicsId]?['name'] as String?) ??
                (dynamicsId == 'basic' ? 'Basic' : dynamicsId);

            ScaffoldMessenger.of(context).showSnackBar(
              SnackBar(
                content: Text(
                  '✅ Dynamics "$dynamicsName" fertig! 🎉\n'
                  '🚀 Generiert in ${estimatedSeconds - (_dynamicsTimeRemaining[dynamicsId] ?? 0)} Sekunden!',
                ),
                backgroundColor: Colors.green,
                duration: const Duration(seconds: 4),
              ),
            );
          }
        } else if (responseData['status'] == 'generating') {
          // Normalfall: Job läuft im Hintergrund – Timer weiterlaufen lassen
          if (mounted) {
            final dynamicsName =
                (_dynamicsData[dynamicsId]?['name'] as String?) ??
                (dynamicsId == 'basic' ? 'Basic' : dynamicsId);
            ScaffoldMessenger.of(context).showSnackBar(
              SnackBar(
                content: Text(
                  '🚀 Dynamics "$dynamicsName" gestartet. Ich melde mich, sobald es fertig ist.',
                ),
                backgroundColor: Colors.orange,
                duration: const Duration(seconds: 3),
              ),
            );
          }
          return; // Timer zählt weiter bis Firestore ready meldet
        } else {
          throw Exception('Fehler: ${responseData['error']}');
        }
      } else {
        throw Exception('Backend error: ${response.statusCode}');
      }
    } catch (e) {
      debugPrint('❌ Dynamics Generation Error ($dynamicsId): $e');
      if (mounted) {
        // Nur bei Fehler aus Set entfernen
        setState(() => _generatingDynamics.remove(dynamicsId));
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Fehler bei "$dynamicsId": $e'),
            backgroundColor: Colors.red,
          ),
        );
      }
    }
    // KEIN finally - Timer übernimmt das Management von _generatingDynamics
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
              child: const Text('Abbrechen'),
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

      if (!doc.exists) return;

      final data = doc.data();
      if (data == null) return;

      final dynamics = data['dynamics'] as Map<String, dynamic>?;
      if (dynamics == null || dynamics.isEmpty) return;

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

        // Lade Parameter für ALLE Dynamics
        for (final dynamicsId in _dynamicsData.keys) {
          _loadDynamicsParameters(dynamicsId);
        }
      });

      debugPrint('✅ Dynamics-Daten geladen: ${_dynamicsData.keys.join(', ')}');

      // 🚀 Modal.com: Timer-Restore nicht mehr nötig (synchrone Generierung)
      // for (final dynamicsId in _dynamicsData.keys) {
      //   _restoreGeneratingTimer(dynamicsId);
      // }

      // 🎯 Auto-berechne optimalen source-max-dim für alle Dynamics
      for (final dynamicsId in _dynamicsData.keys) {
        await _autoCalculateSourceMaxDim(dynamicsId);
      }
    } catch (e) {
      debugPrint('❌ Fehler beim Laden der Dynamics-Daten: $e');
    }
  }

  // Hinweis: initState existiert bereits weiter oben und setzt alles auf.
  // Zusätzliche Initialisierung erfolgt in _applyAvatar(), wo wir den Listener starten.

  void _startDynamicsListener(String avatarId) {
    _avatarDocSubscription?.cancel();
    _avatarDocSubscription = FirebaseFirestore.instance
        .collection('avatars')
        .doc(avatarId)
        .snapshots()
        .listen((snap) {
          if (!mounted) return;
          final data = snap.data();
          if (data == null) return;
          final dynamics = data['dynamics'] as Map<String, dynamic>?;
          if (dynamics == null) return;
          final basic = dynamics['basic'] as Map<String, dynamic>?;
          if (basic == null) return;

          final status = basic['status'] as String?;
          if (status == 'ready') {
            // Stoppe eventuell laufenden Timer und entferne aus Set
            _dynamicsTimers['basic']?.cancel();
            _generatingDynamics.remove('basic');
            // Lade Daten neu, damit URLs/Chunks im UI erscheinen
            _loadDynamicsData(avatarId, snapshot: snap);
            setState(() {});
          }
        });
  }

  // Alias für Widget-Callback (Hero-Video)
  Future<void> _showTrimDialogForVideo(String url) =>
      _trimProfileVideo(url, hero: false);

  Future<void> _showVideoTrimDialog() async {
    final url = _getHeroVideoUrl();
    if (url != null) await _trimProfileVideo(url, hero: true);
  }

  Future<void> _trimProfileVideo(String url, {required bool hero}) async {
    final id = _avatarData!.id;
    final docs = await _profileMediaDocs(id, url, video: true);
    if (!mounted) return;
    String? confirmedDynamics;
    final newUrl = await VideoTrimService.showTrimDialogAndTrim(
      context: context,
      videoUrl: url,
      avatarId: id,
      maxDuration: hero ? 10 : null,
      beforeTrim: hero
          ? () {
              confirmedDynamics =
                  _dynamicsData['basic']?['video_url'] as String?;
              return _confirmDynamicsChange();
            }
          : null,
      persistResult: (replacement) async {
        final fallback = FirebaseFirestore.instance
            .collection('avatars')
            .doc(id)
            .collection('videos')
            .doc();
        await _writeProfileMedia(
          avatarId: id,
          video: true,
          change: (media) {
            if (hero != media.isHero(url)) {
              throw StateError('Hero selection changed');
            }
            media.replace(url, replacement);
          },
          originals: docs,
          invalidateDynamics: hero,
          confirmedDynamicsUrl: confirmedDynamics,
          writeDocuments: (tx) {
            for (final doc in docs) {
              tx.update(doc.reference, {
                'url': replacement,
                'thumbUrl': FieldValue.delete(),
                'durationMs': FieldValue.delete(),
              });
            }
            if (docs.isEmpty) {
              tx.set(
                fallback,
                AvatarMedia(
                  id: fallback.id,
                  avatarId: id,
                  type: AvatarMediaType.video,
                  url: replacement,
                  originalFileName: _fileNameFromUrl(url),
                  createdAt: DateTime.now().millisecondsSinceEpoch,
                ).toMap(),
              );
            }
          },
        );
      },
    );
    if (newUrl == null) return;
    if (mounted) {
      setState(() {
        _mediaOriginalNames[ProfileMedia.key(newUrl)] = _fileNameFromUrl(url);
        _mediaOriginalNames.remove(ProfileMedia.key(url));
        _mediaThumbUrls.remove(ProfileMedia.key(url));
      });
    }
    if (mounted && kIsWeb && !hero) {
      setState(() => _recentlyTrimmedVideoUrls.add(newUrl));
    }
    if (kIsWeb) unawaited(_watchVideoThumb(id, newUrl));
    await _cleanProfileFiles(id, url, docs, video: true);
    if (mounted) {
      _showSystemSnack(
        context.read<LocalizationService>().t('avatars.details.savedTitle'),
      );
    }
  }
}

// _CropFramePainter ungenutzt entfernt
