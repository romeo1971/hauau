import '../services/firebase_http_headers.dart';
import '../web/web_helpers.dart' as web;
import '../services/owner_start_session.dart';
import '../widgets/account_session_view.dart';
import '../widgets/app_drawer.dart';
import '../widgets/avatar_bookmark.dart';
import '../widgets/avatar_directory_search.dart';
import '../widgets/avatar_toolbar.dart';
import '../services/avatar_chat_turn.dart';
import '../services/gravity_chat_ad.dart';
import '../services/chat_capabilities.dart';
import '../widgets/chat_hero_video.dart';
import '../services/hero_media_preference.dart';
import '../widgets/prepared_voice_button.dart';
import '../services/public_avatar_service.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart' show ScrollDirection;
import '../widgets/seller_disclosure.dart';
import '../widgets/campaign_entry.dart';
import '../widgets/chat_ad_banner.dart';
import 'package:flutter/foundation.dart';
import 'package:just_audio/just_audio.dart';
import 'dart:async';
import 'deferred_avatar_chat.dart' show PrivateChatVisit, publicFeedPath;
import '../widgets/avatar_community.dart';
import 'dart:convert';
import 'dart:io';
import 'package:http/http.dart' as http;
import 'package:crypto/crypto.dart' show sha256;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:flutter_dotenv/flutter_dotenv.dart';
import 'package:firebase_auth/firebase_auth.dart';
import '../services/account_profile_documents.dart';
import 'package:path_provider/path_provider.dart';
import '../models/avatar_data.dart';
import '../models/profile_media.dart';
import '../services/env_service.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:record/record.dart';
import 'package:permission_handler/permission_handler.dart';
import '../services/stt_service.dart';
import 'package:provider/provider.dart';
import '../services/localization_service.dart';
import '../services/livekit_service.dart';
import '../services/lipsync/lipsync_strategy.dart';
import '../services/lipsync/lipsync_factory.dart';
import '../config.dart';
import '../theme/app_theme.dart';
import 'package:livekit_client/livekit_client.dart' as lk;
import 'package:video_player/video_player.dart';
import '../services/playlist_service.dart';
import '../services/media_service.dart';
import '../services/shared_moments_service.dart';
import '../services/media_checkout_return.dart';
import '../services/media_purchase_service.dart';
import '../widgets/immediate_delivery_consent.dart';
import '../models/media_models.dart';
import '../models/media_money.dart';
import 'package:url_launcher/url_launcher.dart';
import '../services/credits_service.dart';
import '../widgets/liveportrait_canvas.dart';
import '../widgets/chat_bubbles/user_message_bubble.dart';
import '../widgets/chat_bubbles/avatar_message_bubble.dart';
import '../widgets/hero_chat_fab_button.dart';
import '../widgets/media/timeline_media_slider.dart';
import '../widgets/media/timeline_media_overlay.dart';
import 'hero_chat_screen.dart';
import '../services/audio_cover_service.dart';
import '../widgets/purchase_success_dialog.dart';
import '../helpers/web_audio_recorder.dart';

// GLOBAL: Legacy MuseTalk Guard entfernt – MuseTalk wurde ausgebaut
final Map<String, DateTime> _globalActiveMuseTalkRooms = {};

class AvatarChatScreen extends StatelessWidget {
  final PrivateChatVisit? visit;
  final HeroMediaPosition? mediaPosition;
  final bool fromFeed;
  final String? avatarId; // Optional: Für Overlay-Chat
  final VoidCallback? onClose; // Optional: Für Overlay-Chat

  final bool restoreHistory;
  const AvatarChatScreen({
    super.key,
    this.avatarId,
    this.onClose,
    this.restoreHistory = false,
    this.visit,
    this.mediaPosition,
    this.fromFeed = false,
  });

  @override
  Widget build(BuildContext context) => AccountSessionView(
    child: _AccountChat(
      avatarId: avatarId,
      onClose: onClose,
      restoreHistory: restoreHistory,
      visit: visit,
      mediaPosition: mediaPosition,
      fromFeed: fromFeed,
      key: ValueKey(avatarId),
    ),
  );
}

class _AccountChat extends StatefulWidget {
  const _AccountChat({
    super.key,
    this.avatarId,
    this.onClose,
    required this.restoreHistory,
    required this.visit,
    required this.mediaPosition,
    required this.fromFeed,
  });
  final PrivateChatVisit? visit;
  final HeroMediaPosition? mediaPosition;
  final bool fromFeed;
  final bool restoreHistory;
  final String? avatarId;
  final VoidCallback? onClose;

  @override
  State<_AccountChat> createState() => _AvatarChatScreenState();
}

class _AvatarChatScreenState extends State<_AccountChat>
    with AutomaticKeepAliveClientMixin, WidgetsBindingObserver {
  bool get _sharedBackdrop => widget.visit?.leave != null;
  final TextEditingController _messageController = TextEditingController();
  final _messageFocus = FocusNode();
  bool _adoptedStartupInput = false;
  bool _inputFocused = false;
  bool _firstValidSend = false; // vermeidet Kosten vor erstem echten Senden
  bool _routingCheckout = false;
  final ScrollController _scrollController = ScrollController();
  final List<ChatMessage> _messages = [];
  final Map<String, Timer> _deleteTimers = {}; // Hero Chat Lösch-Timer
  DocumentSnapshot? _lastMessageDoc; // Für Infinite Scroll Pagination
  List<Object?>? _workerCursor;
  bool _isLoadingMore = false;
  bool _hasMoreMessages = true;
  Timer? _publisherIdleTimer; // Stoppt MuseTalk bei Inaktivität (Kostenbremse)
  bool _isRecording = false;
  bool _isTyping = false;
  bool _sendingTurn = false;
  static const _agentAdsEnabled = bool.fromEnvironment(
    'HAUAU_AGENTADS_ENABLED',
  );
  String? _answeredAdTurn;
  GravityChatAdTurn? _gravityAd;
  ({String uid, String avatar, String text, String id})? _retryTurn;
  bool _isProcessingResponse =
      false; // Gesamter Response-Zyklus (bis TTS/Streaming fertig)
  double _chatHeight = 200.0; // Resizable Chat-Höhe
  bool _chatHandleHovered = false;
  bool _isStreamingSpeaking = false; // steuert LivePortrait Canvas
  bool _isFileSpeaking = false; // steuert Datei‑Replay
  bool _isGreetingInProgress =
      true; // START gesperrt! Wird freigegeben nach Greeting
  // ignore: unused_field
  final bool _isMuted =
      false; // UI Mute (wirkt auf TTS-Player; LiveKit bleibt unverändert)
  bool _isStoppingPlayback = false;
  bool _historyLoaded =
      false; // History vorhanden, aber initial nicht eingeblendet
  // Multi-Delete-Modus (WhatsApp-Style)
  bool _isMultiDeleteMode = false;
  final Set<String> _selectedMessageIds = {};

  // Timeline Integration (Playlist-basiert)
  AvatarMedia? _activeTimelineItem;
  Timer? _timelineTimer;
  bool _timelineSliderVisible = false;
  List<AvatarMedia> _timelineItems = []; // Media Assets
  List<Map<String, dynamic>> _timelineItemsMetadata =
      []; // Playlist Metadata (minutes, delaySec, startSec)
  int _timelineCurrentIndex = 0; // Aktueller Index
  final Stopwatch _chatStopwatch = Stopwatch(); // Chat-Zeit (00:00 bei Start)
  bool _timelineLoop = false; // Loop am Ende?
  bool _timelineShowAsDuration = false; // Anzeige: Dauer/Position
  OverlayEntry?
  _timelineOverlay; // Overlay für Timeline-Slider (immer top-most)
  List<int> _timelineStartAtSec = []; // Startzeiten je Item (ab Chat-Start)
  List<int> _timelineItemsScheduledStartSeconds =
      []; // Absolute Startzeiten (Chat-Zeit)
  List<bool> _timelineShown = []; // bereits angezeigt
  int? _activeTimelineIndex; // aktuell sichtbarer Index
  Timer? _timelineScheduleTicker; // 1s-Ticker für Startzeiten
  Timer? _timelineHideTimer; // Timeout je Item

  StreamSubscription<PlayerState>? _playerStateSub;
  StreamSubscription<Duration>? _playerPositionSub;
  StreamSubscription<VisemeEvent>? _visemeSub;
  final GlobalKey<LivePortraitCanvasState> _lpKey =
      GlobalKey<LivePortraitCanvasState>();
  StreamSubscription<PcmChunkEvent>? _pcmSub;
  StreamSubscription<lk.RoomEvent>? _roomEventSub;

  // Live Avatar Animation (Sequential Chunked Loading für schnellen Start!)
  VideoPlayerController? _idleController; // Full 10s Loop (lädt im Hintergrund)
  VideoPlayerController?
  _chunk1Controller; // 2s (lädt zuerst, sofortiger Start!)
  VideoPlayerController? _chunk2Controller; // 4s (preload während Chunk1)
  VideoPlayerController? _chunk3Controller; // 4s (preload während Chunk2)
  int _currentChunk = 0; // 0=none, 1=chunk1, 2=chunk2, 3=chunk3, 4=idle.mp4
  bool _liveAvatarEnabled = false;
  bool _hasIdleDynamics = false;
  String? _idleVideoUrl;
  String? _chunk1Url;
  String? _chunk2Url;
  String? _chunk3Url;
  String? _cachedHeroChunkUrl; // Cache für sync Zugriff in build()

  // Rate-Limiting für TTS-Requests
  DateTime? _lastTtsRequestTime;
  static const int _minTtsDelayMs =
      800; // Mindestens 800ms zwischen TTS-Requests

  String? _partnerName;
  String? _pendingFullName;
  String? _pendingLooseName;
  bool _awaitingNameConfirm = false;
  final bool _pendingIsKnownPartner = false;
  bool _isKnownPartner = false;
  String? _partnerPetName;
  String? _partnerRole;

  AvatarData? _avatarData;
  String? _greetingToPlay;
  String? _cachedVoiceId; // Cache für schnellen Zugriff!
  final AudioPlayer _player = AudioPlayer();
  late LipsyncStrategy _lipsync;
  String? _lastRecordingPath;
  final AudioRecorder _recorder = AudioRecorder();
  StreamSubscription<Amplitude>? _ampSub;
  DateTime? _segmentStartAt;
  // ENTFERNT: Widget-lokale Guards (ersetzt durch globale Map!)
  // String? _activeMuseTalkRoom;
  // DateTime? _museTalkSessionStartedAt;
  String?
  _persistentRoomName; // Room-Name bleibt während gesamter Chat-Session gleich!
  int _silenceMs = 0;
  bool _sttBusy = false;
  bool _segmentClosing = false;
  // Kosten: MuseTalk nicht mehr vorab starten – erst beim ersten Sprechen
  static const bool _kPrestartMuseTalk = false;

  // Hinweis-Banner (GMBC) oberhalb der Input-Leiste
  String? _bannerText; // z.B. "Bitte Text prüfen und Senden tippen."
  Timer? _bannerTimer;

  // Image Timeline für automatischen Bildwechsel
  String? _currentBackgroundImage;
  Timer? _imageTimer;
  List<String> _activeImageUrls = []; // Nur aktive Bilder
  Map<String, int> _imageDurations = {}; // URL -> Sekunden
  bool _isImageLoopMode = true;
  bool _isTimelineEnabled = true;
  bool _heroRouteVisible = false;
  bool _heroForeground = true;
  bool? _viewerPhotos;
  final _favorites = AvatarFavorites();
  StreamSubscription<AccountProfileDocument>? _favoriteChanges;
  HeroMediaChoice? _heroChoice;

  (String, bool)? _heroPlayback;
  String? get _heroUrl =>
      heroVideoSourceUrl(_avatarData?.training?['heroVideoUrl']);
  bool get _hasHeroVideo =>
      !liveVoiceChat && _heroUrl != null && _heroPlayback != (_heroUrl, false);
  bool get _canSwitchHero =>
      _hasHeroVideo &&
      _activeImageUrls.isNotEmpty &&
      _heroPlayback == (_heroUrl, true);
  bool get _showHeroPhotos =>
      _hasHeroVideo && _activeImageUrls.isNotEmpty && _viewerPhotos == true;

  // VoiceClone On/Off (wird pro Avatar gespeichert)
  bool _voiceCloneEnabled = true;
  int _userCredits = 0;
  int _lastVoiceChars = 0;
  int _voiceCloneTotalChars = 0;

  // Web STT (Speech-to-Text) Tracking
  final int _totalSttSeconds = 0; // kumulierte Sprechzeit in Sekunden

  Future<void> _loadViewerSettings() async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    var photos = false;
    var credits = 0;
    try {
      if (uid == null) {
        photos =
            (await SharedPreferences.getInstance()).getBool(
              HeroMediaPreference.guestKey(widget.avatarId),
            ) ??
            false;
      } else {
        final profiles = AccountProfileDocuments.instance;
        if (!_sharedBackdrop &&
            FirebaseAuth.instance.currentUser?.isAnonymous == false) {
          final confirmed = profiles.confirmed(uid);
          if (confirmed != null) _favorites.acceptProfile(confirmed);
          _favoriteChanges = profiles
              .watch(uid)
              .listen(
                (doc) {
                  if (mounted &&
                      FirebaseAuth.instance.currentUser?.uid == uid) {
                    _favorites.acceptProfile(doc);
                  }
                },
                onError: (Object _) {
                  if (mounted) _favorites.reset();
                },
              );
        }
        final snapshot =
            profiles.confirmed(uid) ??
            (_favoriteChanges != null
                ? await profiles
                      .watch(uid)
                      .firstWhere(
                        (doc) => !doc.metadata.isFromCache || doc.exists,
                      )
                : await FirebaseFirestore.instance
                      .collection('users')
                      .doc(uid)
                      .get());
        final data = snapshot.data();
        if (data != null) {
          credits = walletCredits(data);
          final modes = data['chatHeroPhotos'];
          photos = modes is Map && modes[widget.avatarId] == true;
        }
      }
    } catch (_) {}
    if (!mounted || FirebaseAuth.instance.currentUser?.uid != uid) return;
    setState(() {
      _userCredits = credits;
      _viewerPhotos = photos;
    });
    _startImageTimer();
  }

  Future<void> _toggleHeroMode() async {
    final previous = _viewerPhotos;
    final avatar = _avatarData?.id;
    if (previous == null || avatar == null || !_canSwitchHero) return;
    final pending = _heroChoice;
    final choice = pending ?? HeroMediaChoice(previous);
    setState(() {
      choice.photos = !previous;
      _viewerPhotos = choice.photos;
      _heroChoice = choice;
    });
    _startImageTimer();
    if (pending != null) return;
    final uid = FirebaseAuth.instance.currentUser?.uid;
    try {
      await choice.persist((photos) {
        if (FirebaseAuth.instance.currentUser?.uid != uid) {
          throw StateError('Account changed');
        }
        return HeroMediaPreference.save(uid, avatar, photos);
      });
    } catch (_) {
      if (!mounted ||
          _heroChoice != choice ||
          FirebaseAuth.instance.currentUser?.uid != uid) {
        return;
      }
      setState(() => _viewerPhotos = choice.confirmed);
      _startImageTimer();
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            context.read<LocalizationService>().t('avatars.details.saveFailed'),
          ),
        ),
      );
    } finally {
      if (_heroChoice == choice) _heroChoice = null;
    }
  }

  Future<void> _loadVoiceCloneUsage() async {
    try {
      final total = await CreditsService.getVoiceCloneChatChars();
      if (mounted) {
        setState(() {
          _voiceCloneTotalChars = total;
          _lastVoiceChars = total % 250;
        });
      }
    } catch (_) {}
  }

  // Timeline-Daten aus Firebase laden und Timer starten
  Future<void> _loadAndStartImageTimeline(
    String avatarId, [
    Map<String, dynamic>? snapshot,
  ]) async {
    if (_sharedBackdrop) return;
    try {
      final data = snapshot ?? await PublicAvatarService.readable(avatarId);
      if (data == null || !mounted || _avatarData?.id != avatarId) return;
      final photos = ProfileMedia.fromAvatar(data, video: false);
      final active = photos.urls
          .where((url) => photos.isHero(url) || photos.active[url] != false)
          .toList();
      final durations = <String, int>{
        for (final url in active)
          url: ProfileMedia.imageDurationSeconds(photos.durations[url]),
      };
      final enabled = photos.timeline['enabled'] != false;
      final loop = photos.timeline['loopMode'] != false;
      final changed =
          !listEquals(active, _activeImageUrls) ||
          !mapEquals(durations, _imageDurations) ||
          enabled != _isTimelineEnabled ||
          loop != _isImageLoopMode;
      _activeImageUrls = active;
      _imageDurations = durations;
      _isTimelineEnabled = enabled;
      _isImageLoopMode = loop;
      if (!active.contains(_currentBackgroundImage) ||
          (!enabled && !_showHeroPhotos)) {
        _currentBackgroundImage = active.firstOrNull;
      }
      _startImageTimer(restart: changed);
    } catch (e) {
      debugPrint('❌ Fehler beim Laden der Image Timeline: ${e.runtimeType}');
    }
  }

  void _startImageTimer({bool restart = false}) {
    final photos = _showHeroPhotos;
    if (!_heroRouteVisible ||
        !_heroForeground ||
        _activeImageUrls.length < 2 ||
        (!photos && (_hasHeroVideo || !_isTimelineEnabled))) {
      _stopImageTimer();
      return;
    }
    if (!restart && _imageTimer?.isActive == true) return;
    _stopImageTimer();
    final index = _activeImageUrls.indexOf(_currentBackgroundImage ?? '');
    final next = (index + 1) % _activeImageUrls.length;
    if (next == 0 && !photos && !_isImageLoopMode) return;
    final nextUrl = _activeImageUrls[next];
    precacheImage(NetworkImage(nextUrl), context);
    _imageTimer = Timer(
      Duration(seconds: _imageDurations[_currentBackgroundImage] ?? 60),
      () {
        if (!mounted) return;
        setState(() => _currentBackgroundImage = nextUrl);
        _startImageTimer();
      },
    );
  }

  void _stopImageTimer() {
    _imageTimer?.cancel();
    _imageTimer = null;
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final wasVisible = _heroRouteVisible;
    _heroRouteVisible =
        TickerMode.valuesOf(context).enabled &&
        (ModalRoute.isCurrentOf(context) ?? true);
    final state = WidgetsBinding.instance.lifecycleState;
    _heroForeground = state == null || state == AppLifecycleState.resumed;
    if (_sharedBackdrop && wasVisible && !_heroRouteVisible) {
      _chatStopwatch.stop();
      _removeTimelineOverlay();
      _teaserEntry?.remove();
      _teaserEntry = null;
      if (_player.playing) unawaited(_player.pause());
    } else if (_sharedBackdrop &&
        !wasVisible &&
        _heroRouteVisible &&
        _historyLoaded) {
      _chatStopwatch.start();
    }
    _startImageTimer();
  }

  static const int _silenceThresholdDb = -40;
  static const int _silenceHoldMs = 800;
  static const int _minSegmentMs = 1200;
  static const bool kAutoSend = false;

  // Hinweis: Für Tests nicht genutzt; Tages-Limit wird später reaktiviert
  // bool _greetedOnce = false;

  // Playlist/Teaser
  final PlaylistService _playlistSvc = PlaylistService();
  final MediaService _mediaSvc = MediaService();
  final SharedMomentsService _momentsSvc = SharedMomentsService();
  Timer? _teaserTimer;
  AvatarMedia? _pendingTeaserMedia;
  OverlayEntry? _teaserEntry;
  Timer? _chatTicker; // UI-Ticker für Chatzeit

  Future<void> _maybeJoinLiveKit() async {
    if (!liveVoiceChat) return;
    try {
      // GUARD: Wenn bereits connected, skip!
      if (LiveKitService().isConnected && LiveKitService().roomName != null) {
        return;
      }

      if ((dotenv.env['LIVEKIT_ENABLED'] ?? '').trim() != '1') {
        debugPrint('⚠️ LiveKit DISABLED (LIVEKIT_ENABLED != 1)');
        return;
      }
      // LiveKit/Orchestrator Token-Endpoint getrennt konfigurierbar
      final base = EnvService.livekitApiBaseUrl();
      final tokenUrlEnv = (dotenv.env['LIVEKIT_TOKEN_URL'] ?? '').trim();
      Uri? tokenUri;

      if (tokenUrlEnv.isNotEmpty) {
        // Explizit gesetzter Token‑Endpoint (Orchestrator o.ä.)
        tokenUri = Uri.parse(tokenUrlEnv);
      } else if (base.isEmpty) {
        // Fallback: Direkt aus der Env-Datei joinen, wenn ein Test‑Token hinterlegt ist
        final testToken = (dotenv.env['LIVEKIT_TEST_TOKEN'] ?? '').trim();
        final url = (dotenv.env['LIVEKIT_URL'] ?? '').trim();
        if (testToken.isNotEmpty && url.isNotEmpty) {
          await LiveKitService().join(
            room: (dotenv.env['LIVEKIT_TEST_ROOM'] ?? 'sunriza').trim(),
            token: testToken,
            urlOverride: url,
          );
        }
        return;
      } else {
        tokenUri = Uri.parse('$base/livekit/token');
      }
      final user = FirebaseAuth.instance.currentUser;
      if (user == null || _avatarData == null) return;

      // Raum vorab bestimmen (für GET-Fallback nutzbar)
      String roomCandidate =
          LiveKitService().roomName ?? _persistentRoomName ?? '';
      if (roomCandidate.isEmpty) {
        final uid = user.uid;
        roomCandidate = 'mt-$uid-${DateTime.now().millisecondsSinceEpoch}';
        _persistentRoomName = roomCandidate;
      }
      // Avatar-Info optional senden (fire-and-forget, mit kurzem Timeout)
      unawaited(() async {
        try {
          final infoRes = await http
              .post(
                Uri.parse('${EnvService.memoryApiBaseUrl()}/avatar/info'),
                headers: await firebaseJsonHeaders(),
                body: jsonEncode({
                  'user_id': user.uid,
                  'avatar_id': _avatarData!.id,
                }),
              )
              .timeout(const Duration(seconds: 3));
          if (infoRes.statusCode >= 200 && infoRes.statusCode < 300) {
            final info = jsonDecode(infoRes.body) as Map<String, dynamic>;
            final imgUrl = (info['avatar_image_url'] as String?)?.trim();
            if (imgUrl != null && imgUrl.isNotEmpty) {
              // optional nutzbar
            }
          }
        } catch (_) {}
      }());
      final uri = tokenUri;
      final res = await http
          .post(
            uri,
            headers:
                uri.origin == Uri.parse(EnvService.memoryApiBaseUrl()).origin
                ? await firebaseJsonHeaders()
                : {'Content-Type': 'application/json'},
            body: jsonEncode({
              'user_id': user.uid,
              'avatar_id': _avatarData!.id,
              'room': roomCandidate,
              'name': user.displayName,
              'avatar_image_url': _avatarData?.avatarImageUrl,
            }),
          )
          .timeout(const Duration(seconds: 6));
      debugPrint('📥 Token response: ${res.statusCode}');
      Map<String, dynamic>? data;
      if (res.statusCode >= 200 && res.statusCode < 300) {
        data = jsonDecode(res.body) as Map<String, dynamic>;
      } else {
        debugPrint('⚠️ Token POST failed (${res.statusCode}) – trying GET...');
        try {
          final getUri = Uri.parse(
            tokenUri.toString(),
          ).replace(queryParameters: {'room': roomCandidate});
          final getRes = await http
              .get(getUri)
              .timeout(const Duration(seconds: 6));
          debugPrint('📥 Token GET response: ${getRes.statusCode}');
          if (getRes.statusCode >= 200 && getRes.statusCode < 300) {
            data = jsonDecode(getRes.body) as Map<String, dynamic>;
          }
        } catch (e) {
          debugPrint('⚠️ Token GET exception: ${e.runtimeType}');
        }

        if (data == null) {
          // Letzter Fallback: Env-Test‑Join
          final testToken = (dotenv.env['LIVEKIT_TEST_TOKEN'] ?? '').trim();
          final url = (dotenv.env['LIVEKIT_URL'] ?? '').trim();
          final fallbackRoom = (dotenv.env['LIVEKIT_TEST_ROOM'] ?? 'sunriza')
              .trim();
          if (testToken.isNotEmpty && url.isNotEmpty) {
            debugPrint('⚠️ Falling back to TEST env token');
            await LiveKitService().join(
              room: fallbackRoom,
              token: testToken,
              urlOverride: url,
            );
          }
          return;
        }
      }

      final token = (data['token'] as String?)?.trim();
      String? room = (data['room'] as String?)?.trim();
      final lkUrl = (data['url'] as String?)?.trim();

      // Dynamischer Raum, falls Backend keinen liefert ODER statischen Default liefert
      const knownStaticRooms = {'sunriza26', 'sunriza'};
      if (room == null || room.isEmpty || knownStaticRooms.contains(room)) {
        // WICHTIG: Room nur 1× generieren (persistent über Chat-Sessions hinweg!)
        // 1. Prüfe ob LiveKit schon einen Room hat (vom vorherigen Chat)
        final existingRoom = LiveKitService().roomName;
        if (existingRoom != null &&
            existingRoom.isNotEmpty &&
            existingRoom.startsWith('mt-')) {
          room = existingRoom;
          _persistentRoomName = existingRoom;
        } else if (_persistentRoomName == null ||
            _persistentRoomName!.isEmpty) {
          // 2. Ansonsten: vorab generierten Room verwenden
          _persistentRoomName = roomCandidate;
          room = _persistentRoomName!;
        } else {
          // 3. Fallback: persistentRoomName aus dieser Widget-Instanz
          room = _persistentRoomName!;
        }
      }
      if (token == null || token.isEmpty) {
        debugPrint('⚠️ TOKEN NULL/EMPTY - trying GET fallback');
        // Versuch: GET-Fallback wenn POST ok, aber ohne Token
        try {
          final getUri = Uri.parse(
            tokenUri.toString(),
          ).replace(queryParameters: {'room': room ?? roomCandidate});
          final getRes = await http
              .get(getUri)
              .timeout(const Duration(seconds: 6));
          if (getRes.statusCode >= 200 && getRes.statusCode < 300) {
            final d2 = jsonDecode(getRes.body) as Map<String, dynamic>;
            final t2 = (d2['token'] as String?)?.trim();
            final u2 = (d2['url'] as String?)?.trim();
            final r2 = (d2['room'] as String?)?.trim();
            if (t2 != null && t2.isNotEmpty && u2 != null && u2.isNotEmpty) {
              await LiveKitService().join(
                room: r2 ?? room ?? roomCandidate,
                token: t2,
                urlOverride: u2,
              );
              return;
            }
          }
        } catch (_) {}

        // Fallback: Env-Test‑Join
        final testToken = (dotenv.env['LIVEKIT_TEST_TOKEN'] ?? '').trim();
        final url = (dotenv.env['LIVEKIT_URL'] ?? '').trim();
        final fallbackRoom = (dotenv.env['LIVEKIT_TEST_ROOM'] ?? 'sunriza')
            .trim();
        if (testToken.isNotEmpty && url.isNotEmpty) {
          debugPrint('⚠️ Token missing – fallback to TEST env');
          await LiveKitService().join(
            room: fallbackRoom,
            token: testToken,
            urlOverride: url,
          );
        }
        return;
      }
      // Token für möglichen Reconnect hinterlegen (nur im Flutter-Prozess)
      try {
        // Achtung: .env ist nur für Boot-Config; hier nur in-memory speichern wäre sauberer.
        // Wir verwenden dotenv hier nicht zum Schreiben; daher nur Service-intern.
        // Falls gewünscht, könnte man einen kleinen TokenCache-Service ergänzen.
      } catch (_) {}
      // Mapping wie im PDF: NEXT_PUBLIC_LIVEKIT_URL == LIVEKIT_URL → vom Backend geliefert
      try {
        await Future.any([
          LiveKitService().join(room: room, token: token, urlOverride: lkUrl),
          Future.delayed(
            const Duration(seconds: 8),
            () => throw TimeoutException('LiveKit join timeout (8s)'),
          ),
        ]);
        debugPrint('✅ LiveKit connected successfully!');

        // Bithuman Agent sofort starten
        if (_avatarData != null) {
          try {
            final agentId = (_avatarData?.liveAvatar?['agentId'] as String?)
                ?.trim();
            if (agentId != null && agentId.isNotEmpty) {
              await http
                  .post(
                    Uri.parse(AppConfig.bithumanAgentUrl),
                    headers: {'Content-Type': 'application/json'},
                    body: jsonEncode({'room': room, 'agent_id': agentId}),
                  )
                  .timeout(const Duration(seconds: 10));
            }
          } catch (e) {
            debugPrint('⚠️ Bithuman Agent start failed: ${e.runtimeType}');
          }
        }
      } catch (joinError) {
        debugPrint(
          '❌ LiveKit join failed (attempt 1/2): ${joinError.runtimeType}',
        );
        // Retry nach 2s (Network glitch, etc.)
        await Future.delayed(const Duration(seconds: 2));
        try {
          debugPrint('🔄 Retrying LiveKit join...');
          await Future.any([
            LiveKitService().join(room: room, token: token, urlOverride: lkUrl),
            Future.delayed(
              const Duration(seconds: 8),
              () => throw TimeoutException('LiveKit join retry timeout (8s)'),
            ),
          ]);
          debugPrint('✅ LiveKit connected on retry!');
        } catch (retryError) {
          debugPrint(
            '❌ LiveKit join failed permanently: ${retryError.runtimeType}',
          );
          // User kann trotzdem chatten (ohne Video/Audio)
        }
      }
    } catch (e) {
      debugPrint('❌ LiveKit setup failed: ${e.runtimeType}');
    }
  }

  Future<void> _startLiveKitPublisher(
    String room,
    String avatarId,
    String voiceId,
  ) async {
    // MuseTalk entfernt: keine Guard-Logik mehr nötig

    try {
      final basic = _avatarData?.dynamics?['basic'] as Map<String, dynamic>?;
      final idleVideoUrl = basic?['idleVideoUrl'] as String?;
      final agentId = _avatarData?.liveAvatar?['agentId'] as String?;

      final orchUrl = AppConfig.orchestratorUrl
          .replaceFirst('wss://', 'https://')
          .replaceFirst('ws://', 'http://');
      final url = orchUrl.endsWith('/')
          ? '${orchUrl}publisher/start'
          : '$orchUrl/publisher/start';
      final res = await http
          .post(
            Uri.parse(url),
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode({
              'room': room,
              'avatar_id': avatarId,
              // MuseTalk entfernt – idle_video_url wird serverseitig ignoriert
              'idle_video_url': idleVideoUrl,
              if (agentId != null) 'agent_id': agentId,
            }),
          )
          .timeout(const Duration(seconds: 10));

      if (res.statusCode >= 200 && res.statusCode < 300) {
        debugPrint('✅ LiveKit publisher started');
      } else {
        debugPrint('⚠️ Publisher start failed: ${res.statusCode}');
      }
    } catch (e) {
      debugPrint('❌ Publisher start error: ${e.runtimeType}');
      // MuseTalk entfernt – keine Guard-Pflege nötig
    }
  }

  Future<void> _ensureMuseTalkStarted() async {
    final roomName = LiveKitService().roomName;
    if (roomName == null || roomName.isEmpty) return;
    if (_avatarData?.id == null || _cachedVoiceId == null) return;
    // Lipsync global deaktiviert? → sofort abbrechen (Audio‑only Modus)
    final lipsyncEnabled =
        (_avatarData?.training?['lipsyncEnabled'] as bool?) ?? true;
    if (!lipsyncEnabled) return;
    unawaited(
      _startLiveKitPublisher(roomName, _avatarData!.id, _cachedVoiceId!),
    );
  }

  Future<void> _stopLiveKitPublisher(
    String room, {
    bool stopSession = true,
  }) async {
    try {
      final orchUrl = AppConfig.orchestratorUrl
          .replaceFirst('wss://', 'https://')
          .replaceFirst('ws://', 'http://');
      final url = orchUrl.endsWith('/')
          ? '${orchUrl}publisher/stop'
          : '$orchUrl/publisher/stop';

      final res = await http
          .post(
            Uri.parse(url),
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode({'room': room}),
          )
          .timeout(
            const Duration(seconds: 20),
            onTimeout: () {
              return http.Response('', 204); // best-effort success
            },
          );

      if (res.statusCode >= 200 && res.statusCode < 300) {
        debugPrint('✅ LiveKit publisher stopped');
      }

      // MuseTalk entfernt – keine Session-Stop-Calls mehr
    } catch (e) {
      debugPrint('❌ Publisher stop error: ${e.runtimeType}');
    }
  }

  StreamSubscription<(AvatarData, Map<String, dynamic>?)?>? _avatarSub;

  bool _loadingAvatar = true;
  bool _privateDenied = false;
  bool _leavingPrivate = false;
  int _chatGeneration = 0;
  int _avatarRead = 0;
  final _heroProfile = StreamController<AvatarData?>.broadcast();
  void _startAvatarListener(String avatarId) {
    final revision = ++_avatarRead;
    _avatarSub?.cancel();
    setState(() => _loadingAvatar = true);

    void clearProfile({bool checking = false}) {
      if (!mounted || _avatarRead != revision) return;
      ++_chatGeneration;
      _heroProfile.add(null);
      _stopImageTimer();
      if (_avatarData != null) {
        unawaited(_player.stop());
        _timelineScheduleTicker?.cancel();
        _timelineHideTimer?.cancel();
        _pauseTimeline();
        unawaited(_lipsync.stop());
        if (LiveKitService().roomName != null) {
          unawaited(LiveKitService().leave());
        }
        for (final controller in [
          _idleController,
          _chunk1Controller,
          _chunk2Controller,
          _chunk3Controller,
        ]) {
          if (controller != null) unawaited(controller.pause());
        }
      }
      setState(() {
        _loadingAvatar = checking;
        _avatarData = null;
        _isLoadingMore = false;
        _isProcessingResponse = false;
        _liveAvatarEnabled = false;
        _hasIdleDynamics = false;
        _cachedHeroChunkUrl = null;
        _cachedVoiceId = null;
        _currentBackgroundImage = null;
        _activeImageUrls = [];
      });
    }

    final visit = widget.visit;
    final shared = visit?.confirmedProfiles;
    final profiles = shared == null
        ? PublicAvatarService.watchReadable(
            avatarId,
            playback: true,
            publicOnly: widget.fromFeed,
          ).map((row) => row == null ? null : (AvatarData.fromMap(row), row))
        : shared.results.map((rows) {
            if (visit!.login != currentOwnerLogin())
              throw const PrivateChatUnavailable();
            if (rows == null) return null;
            final profile = rows.where((a) => a.id == avatarId).firstOrNull;
            if (profile == null ||
                !profile.offersPrivateChat ||
                profile.training == null) {
              throw const PrivateChatUnavailable();
            }
            return (profile, null);
          });
    _avatarSub = profiles.listen(
      (profile) {
        if (!mounted || _avatarRead != revision) return;
        if (profile == null) {
          clearProfile(checking: widget.fromFeed);
          return;
        }
        final (data, source) = profile;
        final initialize = _avatarData == null;
        _heroProfile.add(data);
        setState(() {
          _loadingAvatar = false;
          _avatarData = data;
          _voiceCloneEnabled =
              (data.training?['voiceCloneChatEnabled'] as bool?) ?? true;
        });
        if (!_sharedBackdrop) _loadAndStartImageTimeline(avatarId, source);
        if (initialize) {
          unawaited(_initializeChat(++_chatGeneration));
        }
      },
      onError: (Object error) {
        if (!mounted || _avatarRead != revision) return;
        if (widget.fromFeed && error is PrivateChatUnavailable) {
          _privateDenied = true;
          unawaited(_avatarSub?.cancel());
        }
        clearProfile();
      },
      onDone: () => clearProfile(),
    );
  }

  void _returnToPublic() {
    if (widget.visit?.leave case final leave?) {
      leave();
      return;
    }
    final navigator = Navigator.of(context);
    final route = ModalRoute.of(context);
    if (_leavingPrivate || route?.isCurrent != true) return;
    _leavingPrivate = true;
    if (widget.visit != null && navigator.canPop()) {
      navigator.pop();
    } else {
      navigator.pushReplacementNamed(publicFeedPath(widget.avatarId!));
    }
  }

  Future<void> _showAvatarSearch() async {
    final login = currentOwnerLogin();
    final selected = await showDialog<String>(
      context: context,
      useSafeArea: false,
      barrierColor: Colors.transparent,
      builder: (dialog) => AvatarDirectorySearch(
        favorites: _favorites,
        toggleFavorite: (id) => _favorites.toggleForViewer(context, id),
        onClose: () => Navigator.pop(dialog),
        onSelect: (id) => Navigator.pop(dialog, id),
      ),
    );
    if (!mounted ||
        selected == null ||
        login != currentOwnerLogin() ||
        ModalRoute.isCurrentOf(context) != true) {
      return;
    }
    if (widget.fromFeed && selected == widget.avatarId) {
      _returnToPublic();
    } else {
      await Navigator.of(context).pushNamed(publicFeedPath(selected));
    }
  }

  AppBar _chatToolbar() {
    final avatar = _avatarData;
    final name = [
      if (avatar?.firstNamePublic == true) avatar!.firstName,
      if (avatar?.nicknamePublic == true) avatar!.nickname,
      if (avatar?.lastNamePublic == true) avatar!.lastName,
    ].whereType<String>().join(' ');
    return avatarToolbar(
      context: context,
      leading: widget.fromFeed
          ? const DrawerButton(color: Colors.white)
          : BackButton(
              color: Colors.white,
              onPressed: () {
                if (widget.onClose case final close?) {
                  close();
                } else if (Navigator.canPop(context)) {
                  Navigator.pop(context);
                } else {
                  Navigator.pushReplacementNamed(context, '/avatar-list');
                }
              },
            ),
      title: avatar == null
          ? const SizedBox.shrink()
          : AvatarRefreshName(
              name: Text(
                name,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                  color: Colors.white,
                  fontSize: 20,
                  fontWeight: FontWeight.w300,
                ),
              ),
              onPressed: _loadingAvatar
                  ? null
                  : () => _startAvatarListener(avatar.id),
            ),
      switchMode: widget.fromFeed && widget.avatarId != null
          ? IconButton(
              icon: const BrandGradientIcon(Icons.public),
              tooltip: context.watch<LocalizationService>().t('feed.public'),
              onPressed: _returnToPublic,
            )
          : null,
      switchMedia: _canSwitchHero
          ? HeroMediaToggle(
              photos: _showHeroPhotos,
              onPressed: _viewerPhotos == null ? null : _toggleHeroMode,
            )
          : null,
      onSearch: _showAvatarSearch,
      chatActions: [
        if (avatar != null &&
            avatar.userId == FirebaseAuth.instance.currentUser?.uid)
          IconButton(
            icon: const Icon(Icons.forum_outlined, color: Colors.white),
            tooltip: context.watch<LocalizationService>().t('feed.comments'),
            onPressed: () => showModalBottomSheet(
              context: context,
              builder: (_) => CommunitySettings(avatarId: avatar.id),
            ),
          ),
      ],
    );
  }

  @override
  void initState() {
    super.initState();
    final visit = widget.visit;
    if (visit != null && visit.login == currentOwnerLogin()) {
      visit.refresh = () {
        if (mounted && !_loadingAvatar && _avatarData != null) {
          if (visit.confirmedProfiles case final profiles?) {
            profiles.refreshProfile();
          } else {
            _startAvatarListener(widget.avatarId!);
          }
        }
      };
      _messageController.value = visit.draft;
      _messageController.addListener(() {
        if (visit.login == currentOwnerLogin()) {
          visit.draft = _messageController.value;
          if (widget.avatarId case final id?)
            web.rememberPrivateDraft(id, visit.draft.text);
        }
      });
    }
    WidgetsBinding.instance.addObserver(this);
    // Credits & VoiceClone-Nutzung für Anzeige laden
    unawaited(_loadViewerSettings());
    if (liveVoiceChat) unawaited(_loadVoiceCloneUsage());

    // Initialize Lipsync Strategy (Streaming bevorzugt; fallback per Flag)
    final useOrch = liveVoiceChat && EnvService.orchestratorEnabled();
    final mode = useOrch ? AppConfig.lipsyncMode : LipsyncMode.fileBased;
    _lipsync = LipsyncFactory.create(
      mode: mode,
      backendUrl: AppConfig.backendUrl,
      orchestratorUrl: AppConfig.orchestratorUrl,
    );

    // Prüfe sofort beim Laden ob Stripe-Success vorliegt
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _checkForStripeSuccess();

      try {
        if (liveVoiceChat) _lipsync.warmUp();
      } catch (e) {
        debugPrint('⚠️ Lipsync warmUp error: ${e.runtimeType}');
      }
    });

    // Callback für Streaming Playback Status
    _lipsync.onPlaybackStateChanged = (isPlaying) async {
      if (!mounted) return;
      if (_isStreamingSpeaking != isPlaying) {
        debugPrint('🎙️ _isStreamingSpeaking: $isPlaying');
        setState(() => _isStreamingSpeaking = isPlaying);

        // WICHTIG: Eingabe freigeben, wenn Streaming fertig
        if (!isPlaying && _isProcessingResponse) {
          debugPrint('✅ Streaming finished → unlock input');
          setState(() => _isProcessingResponse = false);
        }

        // WICHTIG: MuseTalk Session wird NUR EINMAL beim Chat-Eintritt gestartet (_initLiveAvatar)!
        // NICHT bei jedem Audio-Playback starten - das würde zu vielen Container-Starts führen!
        // Der Guard verhindert bereits doppelte Starts, aber wir vermeiden hier unnötige Calls.

        // Kostenbremse: MuseTalk-Publisher automatisch stoppen, wenn
        // 20s keine Ausgabe mehr (WhatsApp-ähnliches Verhalten: Session endet leise).
        final roomName = LiveKitService().roomName;
        if (isPlaying) {
          // Bei Aktivität: geplanten Stop abbrechen
          _publisherIdleTimer?.cancel();
          _publisherIdleTimer = null;
        } else if (roomName != null && roomName.isNotEmpty) {
          _publisherIdleTimer?.cancel();
          _publisherIdleTimer = Timer(const Duration(seconds: 20), () async {
            try {
              if (!mounted) return;
              debugPrint(
                '⏹️ Auto-stop publisher+session (idle 20s) → Modal.com Kosten sparen',
              );
              await _stopLiveKitPublisher(roomName, stopSession: true);
            } catch (_) {}
          });
        }
      }
    };

    // Hör auf Audio-Player-Status, um Sprech-Indikator zu steuern
    _playerStateSub = _player.playerStateStream.listen((state) {
      final speaking =
          state.playing &&
          state.processingState != ProcessingState.completed &&
          state.processingState != ProcessingState.idle;
      if (mounted && _isFileSpeaking != speaking) {
        debugPrint('🔊 _isFileSpeaking: $speaking');
        setState(() => _isFileSpeaking = speaking);

        // WICHTIG: Eingabe freigeben, wenn Datei-Playback fertig
        if (!speaking && _isProcessingResponse) {
          debugPrint('✅ File playback finished → unlock input');
          setState(() => _isProcessingResponse = false);
        }
      }
    });

    // Viseme-Stream → LivePortrait (sofort verdrahten)
    if (_lipsync.visemeStream != null) {
      debugPrint('✅ Viseme Stream verfügbar (für LivePortrait)');
      _visemeSub = _lipsync.visemeStream!.listen(
        (ev) {
          // Während Sprechen Canvas sichtbar halten
          if (mounted && !_isStreamingSpeaking) {
            setState(() => _isStreamingSpeaking = true);
          }
          // Viseme an LivePortrait-Canvas weiterleiten (falls vorhanden)
          _lpKey.currentState?.sendViseme(ev.viseme, ev.ptsMs, ev.durationMs);
        },
        onError: (e) {
          debugPrint('⚠️ Viseme stream error: ${e.runtimeType}');
        },
      );
    }

    // PCM-Stream → LivePortrait (Audio-Treiber)
    if (_lipsync.pcmStream != null) {
      _pcmSub = _lipsync.pcmStream!.listen(
        (chunk) {
          final bytes = Uint8List.fromList(chunk.bytes);
          _lpKey.currentState?.sendAudioChunk(bytes, chunk.ptsMs);
        },
        onError: (e) {
          debugPrint('⚠️ PCM stream error: ${e.runtimeType}');
        },
      );
    }
    // Scroll Listener für Infinite Scroll (oben = ältere Messages)
    _scrollController.addListener(_onScroll);
    // UI-Ticker für Chatzeit: jede Sekunde neu zeichnen
    _chatTicker = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted || !_heroRouteVisible) return;
      setState(() {});
    });

    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final id = widget.avatarId;
      if (id != null) _startAvatarListener(id);
    });
  }

  Future<void> _initializeChat(int generation) async {
    bool current() =>
        mounted && _chatGeneration == generation && _avatarData != null;
    final resume = _historyLoaded || _messages.isNotEmpty;
    if (_avatarData != null) {
      // The confirmed chat can restore its messages while voice and partner
      // settings load. Neither setting is needed to display the conversation.
      final history = widget.restoreHistory && !_historyLoaded
          ? _loadMoreMessages()
          : null;
      // VoiceId robust ermitteln (alle möglichen Felder)
      _cachedVoiceId =
          (_avatarData?.training?['voice']?['elevenVoiceId'] as String?) ??
          (_avatarData?.training?['voice']?['cloneVoiceId'] as String?) ??
          (_avatarData?.training?['elevenVoiceId'] as String?) ??
          (_avatarData?.training?['cloneVoiceId'] as String?);
      debugPrint('Voice settings loaded');

      // Prüfe ob Input gesperrt bleiben soll (NUR bei BitHuman/ElevenLabs)
      final willHaveTTS = _cachedVoiceId != null && _cachedVoiceId!.isNotEmpty;
      final dynamicsCheck =
          _avatarData?.dynamics?['basic'] as Map<String, dynamic>?;
      final willHaveBitHuman =
          (dynamicsCheck?['idleVideoUrl'] as String?)?.trim().isNotEmpty ==
          true;

      // Sofort freigeben wenn KEINE TTS
      if (!willHaveTTS && !willHaveBitHuman) {
        debugPrint('🔓 Kein TTS/BitHuman → Input sofort freigegeben');
        setState(() => _isGreetingInProgress = false);
      } else {
        debugPrint(
          '🔒 TTS/BitHuman detected → Input bleibt gesperrt bis Greeting fertig',
        );
      }

      // Falls noch NULL: sofort aus User-Firestore nachladen
      if (_cachedVoiceId == null || _cachedVoiceId!.isEmpty) {
        _cachedVoiceId = await _reloadVoiceIdFromFirestore();
        if (!current()) return;
        debugPrint('Voice settings refreshed');
      }

      // Precache Hero-Image für nahtlosen Übergang
      final heroUrl = _avatarData?.avatarImageUrl;
      if (!_sharedBackdrop &&
          heroUrl != null &&
          heroUrl.isNotEmpty &&
          mounted) {
        precacheImage(NetworkImage(heroUrl), context);
      }

      await _loadPartnerName();
      if (!current()) return;
      // Lipsync warm-up: WS vor der Begrüßung initialisieren (verhindert Stille bei 1. Audio)
      try {
        if (liveVoiceChat) await _lipsync.warmUp();
      } catch (_) {}
      if (!current()) return;
      final manual = (dotenv.env['LIVEKIT_MANUAL_START'] ?? '').trim() == '1';

      // Auto‑Greeting aktiv (kostengünstig)
      final greet = (_avatarData?.greetingText?.trim().isNotEmpty == true)
          ? _avatarData!.greetingText!
          : ((_partnerName ?? '').isNotEmpty
                ? _friendlyGreet(_partnerName ?? '')
                : 'Hallo, schön, dass Du vorbeischaust. Magst Du mir Deinen Namen verraten?');

      if (history != null) {
        final loaded = await history;
        if (!current()) return;
        setState(() => _historyLoaded = true);
        if (!loaded) {
          setState(() => _isGreetingInProgress = false);
          return;
        }
      } else {
        unawaited(_loadInitialMessages());
      }
      final restoredConversation =
          resume || (widget.restoreHistory && _messages.isNotEmpty);

      // Timeline initialisieren (Audio Cover Slider)
      _initTimeline();

      // Video laden; danach Greeting abspielen
      _initLiveAvatar(_avatarData!.id).then((_) async {
        if (!current()) return;

        final lipsyncEnabled =
            (_avatarData?.training?['lipsyncEnabled'] as bool?) ?? true;
        final hasAgent =
            (_avatarData?.liveAvatar?['agentId'] as String?)?.isNotEmpty ==
            true;
        if (liveVoiceChat &&
            !manual &&
            (_hasIdleDynamics || hasAgent) &&
            lipsyncEnabled) {
          await _maybeJoinLiveKit();

          // Auf BitHuman Agent warten - Backend braucht Zeit!
          final lkService = LiveKitService();
          if (lkService.isConnected && lkService.room != null) {
            debugPrint('⏳ Warte auf BitHuman Agent (max 10s)...');
            final agentConnected = await _waitForBithumanAgent(
              timeout: const Duration(seconds: 10),
            );
            if (agentConnected) {
              debugPrint('✅ BitHuman Agent READY!');
            } else {
              debugPrint('⚠️ Agent timeout nach 10s - sende Greeting trotzdem');
            }
          }
        }

        if (!current()) return;

        // WICHTIG: Prüfe nochmal ob _avatarData noch gesetzt ist!
        if (_avatarData == null) {
          debugPrint('❌ FEHLER: _avatarData ist null beim Greeting!');
          return;
        }

        if (restoredConversation) {
          setState(() => _isGreetingInProgress = false);
          return;
        }
        try {
          final uid = FirebaseAuth.instance.currentUser?.uid;
          if (uid == null) return;
          final avatar = _avatarData!.id;
          final now = DateTime.now();
          final day = now.toIso8601String().split('T').first;
          final db = FirebaseFirestore.instance;
          final ref = db
              .collection('avatarUserChats')
              .doc('${uid}_$avatar')
              .collection('messages')
              .doc('greeting-$day');
          final created = await db.runTransaction((tx) async {
            if ((await tx.get(ref)).exists ||
                !current() ||
                FirebaseAuth.instance.currentUser?.uid != uid) {
              return false;
            }
            tx.set(ref, {
              'message_id': ref.id,
              'sender': 'avatar',
              'content': greet,
              'timestamp': now.millisecondsSinceEpoch,
              'avatar_id': avatar,
              'user_id': uid,
              'isUser': false,
            });
            return true;
          });
          if (created &&
              current() &&
              FirebaseAuth.instance.currentUser?.uid == uid) {
            _greetingToPlay = ref.id;
            await _addMessage(greet, false, id: ref.id, skipPersist: true);
          }
        } on FirebaseException catch (error) {
          debugPrint('Daily greeting unavailable: ${error.code}');
        } finally {
          if (current()) setState(() => _isGreetingInProgress = false);
        }
      });
    }
  }

  /// Wartet auf BitHuman Agent (agent-*)
  Future<bool> _waitForBithumanAgent({
    Duration timeout = const Duration(seconds: 10),
  }) async {
    final lkService = LiveKitService();
    final room = lkService.room;
    if (room == null) return false;

    // Prüfe ob Agent bereits da ist
    final remoteParticipants = room.remoteParticipants.values.toList();
    for (final p in remoteParticipants) {
      if (p.identity.toLowerCase().startsWith('agent-')) {
        return true;
      }
    }

    // Warte auf ParticipantConnectedEvent
    try {
      await for (final event in lkService.events.timeout(timeout)) {
        if (event is lk.ParticipantConnectedEvent) {
          if (event.participant.identity.toLowerCase().startsWith('agent-')) {
            await Future.delayed(const Duration(milliseconds: 300));
            return true;
          }
        }
      }
    } on TimeoutException {
      return false;
    } catch (_) {
      return false;
    }
    return false;
  }

  Future<void> _initLiveAvatar(String avatarId) async {
    if (!liveVoiceChat) return;
    try {
      if (_avatarData == null) {
        debugPrint('⚠️ _avatarData noch nicht geladen');
        return;
      }
      // respektiere Toggles
      final dynamicsEnabled =
          (_avatarData?.training?['dynamicsEnabled'] as bool?) ?? true;

      // DIREKT aus _avatarData.dynamics lesen - KEINE Firestore Query! 🚀
      final dynamics = _avatarData!.dynamics;
      final basicDynamics = dynamics?['basic'] as Map<String, dynamic>?;

      // URLs RAW vorab lesen, damit wir nicht fälschlich am Status scheitern
      final String rawIdle =
          (basicDynamics?['idleVideoUrl'] as String?)?.trim() ?? '';
      final String rawC1 =
          (basicDynamics?['idleChunk1Url'] as String?)?.trim() ?? '';
      final String rawC2 =
          (basicDynamics?['idleChunk2Url'] as String?)?.trim() ?? '';
      final String rawC3 =
          (basicDynamics?['idleChunk3Url'] as String?)?.trim() ?? '';
      final bool hasIdleUrl = rawIdle.isNotEmpty;
      final bool hasAllChunks =
          rawC1.isNotEmpty && rawC2.isNotEmpty && rawC3.isNotEmpty;

      // Gate: Nur wenn Dynamics global AUS oder KEIN idle vorhanden → Fallback
      if (!dynamicsEnabled || basicDynamics == null || !hasIdleUrl) {
        if (!mounted) return;
        setState(() {
          _liveAvatarEnabled = false;
          _hasIdleDynamics = false;
        });
        return;
      }

      // Video läuft bereits? → SKIP Reload!
      if (_liveAvatarEnabled && _idleController != null) {
        debugPrint('✅ Video bereits aktiv - skip reload!');
        return;
      }

      // Each generated Firebase Storage object already has its own download token.
      debugPrint(
        '⚡ Lade Videos INSTANT aus _avatarData.dynamics (0ms)! URLs vorhanden, Status ignoriert.',
      );
      final idleUrl = rawIdle;
      final chunk1Url = rawC1;
      final chunk2Url = rawC2;
      final chunk3Url = rawC3;

      // Cache für sync Zugriff in build()
      _cachedHeroChunkUrl = (basicDynamics['heroImageChunkUrl'] as String?)
          ?.trim();

      if (!mounted) return;
      setState(() => _hasIdleDynamics = true);

      // Nur neu laden, wenn sich die URL geändert hat – vermeidet Black‑Flash
      if (_idleVideoUrl == idleUrl && _idleController != null) {
        if (!mounted) return;
        setState(() => _liveAvatarEnabled = true);
        return;
      }

      // CHUNKED LOADING: Sofortiger Start mit Chunk1 (2s), dann Chunk2, Chunk3, dann idle.mp4 Loop!
      if (hasAllChunks) {
        debugPrint(
          '⚡ Sequential Chunked Loading: Chunk1 → Chunk2 → Chunk3 → idle.mp4',
        );

        // 1. Chunk1 SOFORT starten (ohne await - lädt während Playback!)
        final chunk1Ctrl = VideoPlayerController.networkUrl(
          Uri.parse(chunk1Url),
        );
        chunk1Ctrl.initialize().then((_) {
          if (!mounted) return;
          chunk1Ctrl.play();
          debugPrint('✅ Chunk1 initialized + playing!');
        });

        _chunk1Controller?.dispose();
        _chunk1Controller = chunk1Ctrl;
        _chunk1Url = chunk1Url;
        _currentChunk = 1;

        if (!mounted) return;
        setState(() => _liveAvatarEnabled = true);
        debugPrint(
          '⚡ Chunk1 startet (lädt parallel)! Preload Chunk2+3+idle.mp4...',
        );

        if (LiveKitService().connected.value) {
          unawaited(_preloadChunks(chunk2Url, chunk3Url, idleUrl));
        } else {
          void Function()? onLkJoin;
          onLkJoin = () {
            if (LiveKitService().connected.value) {
              LiveKitService().connected.removeListener(onLkJoin!);
              unawaited(_preloadChunks(chunk2Url, chunk3Url, idleUrl));
            }
          };
          LiveKitService().connected.addListener(onLkJoin);
          Future.delayed(const Duration(seconds: 2), () {
            try {
              LiveKitService().connected.removeListener(onLkJoin!);
            } catch (_) {}
            unawaited(_preloadChunks(chunk2Url, chunk3Url, idleUrl));
          });
        }

        void Function()? chunk1Listener;
        chunk1Listener = () {
          if (!mounted) return;
          final pos = chunk1Ctrl.value.position;
          final dur = chunk1Ctrl.value.duration;
          if (_currentChunk == 1 &&
              pos.inMilliseconds >= (dur.inMilliseconds - 100) &&
              pos.inMilliseconds > 0) {
            debugPrint('🔄 Chunk1 fast fertig → Switch zu Chunk2');
            chunk1Ctrl.removeListener(chunk1Listener!);
            _playChunk2();
          }
        };
        chunk1Ctrl.addListener(chunk1Listener);
      } else {
        // FALLBACK: Keine vollständigen Chunks → Direkt idle.mp4 laden
        debugPrint('⚠️ Chunks unvollständig → Lade idle.mp4 direkt');
        final newCtrl = VideoPlayerController.networkUrl(Uri.parse(idleUrl));
        await newCtrl.initialize();
        await newCtrl.seekTo(Duration.zero);
        newCtrl.setLooping(true);
        newCtrl.play();

        final old = _idleController;
        _idleController = newCtrl;
        _idleVideoUrl = idleUrl;
        _currentChunk = 4; // Für build()
        old?.dispose();

        if (!mounted) return;
        setState(() => _liveAvatarEnabled = true);
        debugPrint('Idle video initialized');
      }

      // Optionales Prestarten deaktiviert (Kostenbremse)
      if (_kPrestartMuseTalk) {
        final roomName = LiveKitService().roomName;
        if (roomName != null &&
            roomName.isNotEmpty &&
            _avatarData?.id != null &&
            _cachedVoiceId != null &&
            !_globalActiveMuseTalkRooms.containsKey(roomName)) {
          unawaited(
            _startLiveKitPublisher(roomName, _avatarData!.id, _cachedVoiceId!),
          );
        }
      }
    } catch (e) {
      debugPrint('❌ Idle-Video Init Fehler: ${e.runtimeType}');
      if (!mounted) return;
      setState(() {
        _liveAvatarEnabled = false;
        _hasIdleDynamics = false;
      });
    }
  }

  // Fallback lokal entfernt
  // Live Speak entfernt

  @override
  Widget build(BuildContext context) {
    super.build(context); // wichtig für AutomaticKeepAliveClientMixin

    if (widget.fromFeed && _avatarData == null) {
      if (_privateDenied && ModalRoute.isCurrentOf(context) == true) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) _returnToPublic();
        });
      }
      if (_sharedBackdrop) {
        if (_loadingAvatar || _privateDenied) return const SizedBox.shrink();
        return Center(
          child: IconButton(
            tooltip: MaterialLocalizations.of(
              context,
            ).refreshIndicatorSemanticLabel,
            icon: const Icon(Icons.refresh),
            onPressed: () => _startAvatarListener(widget.avatarId!),
          ),
        );
      }
      return Scaffold(
        backgroundColor: Colors.black,
        drawer: const AppDrawer(),
        appBar: _chatToolbar(),
        body: Center(
          child: _loadingAvatar || _privateDenied
              ? const CircularProgressIndicator()
              : IconButton(
                  tooltip: MaterialLocalizations.of(
                    context,
                  ).refreshIndicatorSemanticLabel,
                  icon: const Icon(Icons.refresh),
                  onPressed: () => _startAvatarListener(widget.avatarId!),
                ),
        ),
      );
    }

    // Hero Image = IMMER Background Layer
    // WENN idle.mp4 existiert → nutze heroImageChunkUrl (erster Frame, nahtloser Übergang!)
    // SONST → nutze avatarImageUrl (echtes Hero Image)
    String? backgroundImage =
        _currentBackgroundImage ?? _avatarData?.avatarImageUrl;

    // Wenn Chunks existieren: Nutze heroImageChunkUrl als Background
    if (!_hasHeroVideo &&
        !_showHeroPhotos &&
        _hasIdleDynamics &&
        _cachedHeroChunkUrl != null &&
        _cachedHeroChunkUrl!.isNotEmpty) {
      backgroundImage = _cachedHeroChunkUrl;
    }

    return PopScope(
      canPop: widget.onClose == null,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) widget.onClose?.call();
      },
      child: Scaffold(
        backgroundColor: _sharedBackdrop ? Colors.transparent : Colors.black,
        extendBodyBehindAppBar: true,
        drawer: widget.fromFeed && !_sharedBackdrop ? const AppDrawer() : null,
        appBar: _sharedBackdrop ? null : _chatToolbar(),
        resizeToAvoidBottomInset: !_sharedBackdrop,
        body: _avatarData == null
            ? Center(
                child: widget.avatarId != null && _loadingAvatar
                    ? const CircularProgressIndicator(
                        color: AppColors.lightBlue,
                      )
                    : TextButton.icon(
                        icon: const Icon(Icons.people_outline),
                        label: Text(
                          context.watch<LocalizationService>().t(
                            'avatars.title',
                          ),
                        ),
                        onPressed: () => Navigator.pushReplacementNamed(
                          context,
                          '/avatar-list',
                        ),
                      ),
              )
            : SizedBox.expand(
                child: Stack(
                  children: [
                    // Hero-Animation für nahtlosen Übergang vom Explorer!
                    // Positioned MUSS außen sein, Hero innen!
                    if (!_sharedBackdrop || liveVoiceChat && _liveAvatarEnabled)
                      Positioned.fill(
                        child: Hero(
                          tag: 'avatar-chat-${_avatarData?.id}',
                          child: ValueListenableBuilder<bool>(
                            valueListenable: LiveKitService().connected,
                            builder: (context, isConnected, _) {
                              return _buildVideoOrFallback(backgroundImage);
                            },
                          ),
                        ),
                      ),
                    if (!_sharedBackdrop) const AvatarHeaderShade(),

                    if (_avatarData?.id case final String avatarId)
                      Positioned(
                        top: MediaQuery.paddingOf(context).top + kToolbarHeight,
                        left: 0,
                        right: 0,
                        child: ChatSponsor(avatarId: avatarId),
                      ),

                    // Content unten
                    Positioned(
                      left: 0,
                      right: 0,
                      bottom: 0,
                      child: SafeArea(
                        top: false,
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            if (!_sharedBackdrop &&
                                (widget.fromFeed ||
                                    _avatarData?.isPublic == true))
                              Align(
                                alignment: AlignmentDirectional.centerEnd,
                                child: Padding(
                                  padding: const EdgeInsetsDirectional.only(
                                    end: 8,
                                  ),
                                  child: AvatarFavoriteButton(
                                    id: _avatarData!.id,
                                    favorites: _favorites,
                                    signedIn:
                                        FirebaseAuth
                                            .instance
                                            .currentUser
                                            ?.isAnonymous ==
                                        false,
                                    onPressed: () => _favorites.toggleForViewer(
                                      context,
                                      _avatarData!.id,
                                    ),
                                  ),
                                ),
                              ),
                            // Resize-Handle
                            MouseRegion(
                              cursor: SystemMouseCursors.resizeUpDown,
                              onEnter: (_) =>
                                  setState(() => _chatHandleHovered = true),
                              onExit: (_) =>
                                  setState(() => _chatHandleHovered = false),
                              child: GestureDetector(
                                behavior: HitTestBehavior.translucent,
                                onVerticalDragUpdate: (details) {
                                  setState(() {
                                    final maxHeight =
                                        MediaQuery.of(context).size.height -
                                        200; // Bildschirmhöhe - Header/Input
                                    _chatHeight =
                                        (_chatHeight - details.delta.dy).clamp(
                                          150.0,
                                          maxHeight,
                                        );
                                  });
                                },
                                child: Container(
                                  height: 16,
                                  decoration: _chatHandleHovered
                                      ? const BoxDecoration(
                                          gradient: LinearGradient(
                                            colors: [
                                              AppColors.magenta,
                                              AppColors.lightBlue,
                                            ],
                                          ),
                                        )
                                      : null,
                                  child: Center(
                                    child: Container(
                                      width: 40,
                                      height: 4,
                                      decoration: BoxDecoration(
                                        color: Colors.white,
                                        borderRadius: BorderRadius.circular(2),
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ),

                            // Chat-Nachrichten (resizable)
                            SizedBox(
                              height: _chatHeight,
                              child: _buildChatMessages(),
                            ),

                            // Input-Bereich
                            _buildInputArea(),

                            if (_gravityAd case final ad?)
                              ChatAdBanner(
                                key: ValueKey(ad.turnId),
                                avatarId: _avatarData!.id,
                                turnId: ad.turnId,
                                adLabel: context
                                    .watch<LocalizationService>()
                                    .chatAdLabel,
                                call: ad.call,
                              )
                            else if (_agentAdsEnabled)
                              ChatAdBanner(
                                key: ValueKey(_avatarData!.id),
                                avatarId: _avatarData!.id,
                                turnId: _answeredAdTurn,
                                adLabel: context
                                    .watch<LocalizationService>()
                                    .chatAdLabel,
                              ),
                          ],
                        ),
                      ),
                    ),

                    // Slider wird nun via OverlayEntry gerendert (immer ganz oben)
                  ],
                ),
              ),
      ),
    );
  }

  void _scheduleTeaser() async {
    try {
      if (_avatarData == null) return;
      final avatarId = _avatarData!.id;
      final playlists = await _playlistSvc.list(avatarId);
      if (playlists.isEmpty) return;
      final now = DateTime.now();
      final active = playlists
          .where((p) => _playlistSvc.isActiveNow(p, now))
          .toList();
      if (active.isEmpty) return;
      // Entscheidungen laden, bereits entschiedene Medien überspringen
      final decided = await _momentsSvc.latestDecisions(avatarId);
      final allMedia = await _mediaSvc.list(avatarId);
      final mediaMap = {for (final x in allMedia) x.id: x};

      // Finde erstes anzeigbares Item über alle Playlists
      AvatarMedia? nextMedia;
      int delaySec = 0;
      for (final p in active) {
        final items = await _playlistSvc.listItems(avatarId, p.id);
        for (final it in items) {
          if (decided.containsKey(it.mediaId)) continue; // bereits entschieden
          final cand = mediaMap[it.mediaId];
          if (cand != null) {
            nextMedia = cand;
            delaySec = p.showAfterSec;
            break;
          }
        }
        if (nextMedia != null) break;
      }
      if (nextMedia == null) return;
      _teaserTimer?.cancel();
      _teaserTimer = Timer(Duration(seconds: delaySec.clamp(0, 86400)), () {
        _pendingTeaserMedia = nextMedia;
        _showTeaserOverlay();
      });
    } catch (_) {}
  }

  void _showTeaserOverlay() {
    if (!mounted || !_heroRouteVisible || _pendingTeaserMedia == null) return;
    _teaserEntry?.remove();
    _teaserEntry = OverlayEntry(
      builder: (ctx) {
        return Positioned(
          right: 16,
          bottom: 90,
          child: Material(
            color: Colors.transparent,
            child: InkWell(
              onTap: () {
                _teaserEntry?.remove();
                _teaserEntry = null;
                _openMediaDecisionDialog(_pendingTeaserMedia!);
              },
              borderRadius: BorderRadius.circular(12),
              child: Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 12,
                  vertical: 8,
                ),
                decoration: BoxDecoration(
                  color: const Color(0xCC000000),
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: Colors.white24),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    const Icon(Icons.image, color: Colors.white70, size: 18),
                    const SizedBox(width: 8),
                    Text(
                      context.read<LocalizationService>().t(
                        'chat.teaser.newMoment',
                      ),
                      style: const TextStyle(color: Colors.white),
                    ),
                  ],
                ),
              ),
            ),
          ),
        );
      },
    );
    Overlay.of(context).insert(_teaserEntry!);
  }

  Future<void> _openMediaDecisionDialog(AvatarMedia media) async {
    if (!mounted) return;
    await showDialog(
      context: context,
      barrierDismissible: false,
      builder: (ctx) {
        return _MediaDecisionDialog(
          avatarId: _avatarData!.id,
          media: media,
          onDecision: (d) async {
            await _momentsSvc.store(_avatarData!.id, media.id, d);
            // Nächsten Teaser planen
            _pendingTeaserMedia = null;
            _teaserEntry?.remove();
            _teaserEntry = null;
            _teaserTimer?.cancel();
            // kleine Pause, dann neu planen
            Future.delayed(const Duration(milliseconds: 300), _scheduleTeaser);
          },
        );
      },
    );
  }

  // ignore: unused_element
  Widget _buildAppBar() {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
      decoration: const BoxDecoration(color: Colors.transparent),
      child: Row(
        children: [
          // Zurück-Pfeil IMMER anzeigen (zu Explorer)
          IconButton(
            icon: const Icon(Icons.arrow_back, color: Colors.white),
            onPressed: () {
              // IMMER zu Explorer (Avatar-List)
              Navigator.pushNamedAndRemoveUntil(
                context,
                '/avatar-list',
                (route) => false,
              );
            },
          ),
          Expanded(
            child: LayoutBuilder(
              builder: (context, constraints) {
                // Nur isPublic Namen anzeigen
                final nameParts = <String>[];
                if (_avatarData?.firstNamePublic == true) {
                  nameParts.add(_avatarData!.firstName);
                }
                if (_avatarData?.nicknamePublic == true &&
                    _avatarData?.nickname != null) {
                  nameParts.add(_avatarData!.nickname!);
                }
                if (_avatarData?.lastNamePublic == true &&
                    _avatarData?.lastName != null) {
                  nameParts.add(_avatarData!.lastName!);
                }

                final displayText = nameParts.isEmpty
                    ? ''
                    : nameParts.join(' ');

                return Transform.translate(
                  offset: const Offset(0, 3),
                  child: Text(
                    displayText,
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 20,
                      fontWeight: FontWeight.w300,
                      height: 1.0,
                      shadows: [Shadow(color: Colors.black87, blurRadius: 8)],
                    ),
                    textAlign: TextAlign.center,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                );
              },
            ),
          ),
          // Hero Chat FAB Button
          HeroChatFabButton(
            highlightCount: _messages.where((m) => m.isHighlighted).length,
            onTap: _openHeroChat,
          ),

          // Timeline Media Slider (links am Bildrand, alle Media-Typen)
          if (_timelineSliderVisible && _activeTimelineItem != null)
            TimelineMediaSlider(
              media: _activeTimelineItem!,
              slidingDuration: const Duration(minutes: 2),
              isBlurred: false,
              onTap: _onTimelineItemTap,
            ),
          const SizedBox(width: 8),
        ],
      ),
    );
  }

  void _openHeroChat() {
    if (_avatarData == null) return;
    final viewer = currentOwnerLogin();
    final updates = _heroProfile.stream;
    Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) => StreamBuilder<AvatarData?>(
          stream: updates,
          initialData: mounted && currentOwnerLogin() == viewer
              ? _avatarData
              : null,
          builder: (_, snapshot) {
            final avatar = snapshot.data;
            if (avatar == null ||
                !mounted ||
                currentOwnerLogin() != viewer ||
                snapshot.connectionState == ConnectionState.done) {
              return Scaffold(appBar: AppBar());
            }
            return HeroChatScreen(
              avatarData: avatar,
              messages: _messages,
              onIconChanged: _handleIconChanged,
            );
          },
        ),
      ),
    );
  }

  // ignore: unused_element
  Widget _buildAvatarImage() {
    return Container(
      width: double.infinity,
      decoration: null,
      child: Stack(
        children: [
          // LiveKit Remote-Video (Feature‑Flag)
          Positioned.fill(
            child: IgnorePointer(
              ignoring: true,
              child: AnimatedBuilder(
                animation: LiveKitService().remoteVideo,
                builder: (context, _) {
                  final enabled =
                      (dotenv.env['LIVEKIT_ENABLED'] ?? '').trim() == '1';
                  final track = LiveKitService().remoteVideo.value;
                  if (!enabled || track == null) return const SizedBox.shrink();
                  return lk.VideoTrackRenderer(
                    track,
                    fit: lk.VideoViewFit.cover,
                  );
                },
              ),
            ),
          ),

          // Kein Default-Avatar mehr - nur schwarzer Hintergrund!

          // Typing-Indikator
          if (_isTyping)
            Positioned(
              bottom: 50,
              left: 0,
              right: 0,
              child: IgnorePointer(
                ignoring: true,
                child: Center(
                  child: Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 16,
                      vertical: 8,
                    ),
                    decoration: BoxDecoration(
                      color: Colors.black.withValues(alpha: 0.7),
                      borderRadius: BorderRadius.circular(20),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Text(
                          'Avatar denkt nach',
                          style: TextStyle(color: Colors.white),
                        ),
                        const SizedBox(width: 8),
                        SizedBox(
                          width: 20,
                          height: 20,
                          child: CircularProgressIndicator(
                            strokeWidth: 2,
                            valueColor: AlwaysStoppedAnimation<Color>(
                              Colors.white,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),

          // Zusätzliche Ebene nicht nötig – ein Overlay reicht
          // Status-Badge (Verbinde/Verbunden/Getrennt)
          Positioned(
            top: 12,
            right: 12,
            child: IgnorePointer(
              ignoring: true,
              child: AnimatedBuilder(
                animation: LiveKitService().connectionStatus,
                builder: (context, _) {
                  final s = LiveKitService().connectionStatus.value;
                  // Immer den LiveKit-Status anzeigen (auch bei 'idle')
                  Color bg = Colors.black.withValues(alpha: 0.6);
                  String label = 'LK: $s';
                  if (s == 'connected') {
                    bg = Colors.green.withValues(alpha: 0.7);
                  }
                  if (s == 'reconnecting') {
                    bg = Colors.orange.withValues(alpha: 0.7);
                  }
                  if (s == 'disconnected') {
                    bg = Colors.red.withValues(alpha: 0.7);
                  }
                  if (s == 'ended') bg = Colors.grey.withValues(alpha: 0.7);
                  return Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 10,
                      vertical: 6,
                    ),
                    decoration: BoxDecoration(
                      color: bg,
                      borderRadius: BorderRadius.circular(16),
                    ),
                    child: Text(
                      label,
                      style: const TextStyle(color: Colors.white, fontSize: 12),
                    ),
                  );
                },
              ),
            ),
          ),
          // Start-Button (manueller Start) – nur wenn LiveKit aktiviert und Flag gesetzt
          Positioned.fill(
            child: IgnorePointer(
              ignoring: false,
              child: AnimatedBuilder(
                animation: LiveKitService().connected,
                builder: (context, _) {
                  final manual =
                      (dotenv.env['LIVEKIT_MANUAL_START'] ?? '').trim() == '1';
                  final enabled =
                      (dotenv.env['LIVEKIT_ENABLED'] ?? '').trim() == '1';
                  final isConn = LiveKitService().connected.value;
                  if (!enabled || !manual || isConn) {
                    return const SizedBox.shrink();
                  }
                  return Center(
                    child: ElevatedButton.icon(
                      onPressed: () async {
                        await _maybeJoinLiveKit();
                      },
                      style: ElevatedButton.styleFrom(
                        backgroundColor: Colors.black.withValues(alpha: 0.6),
                        foregroundColor: Colors.white,
                        padding: const EdgeInsets.symmetric(
                          horizontal: 20,
                          vertical: 12,
                        ),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(24),
                        ),
                      ),
                      icon: const Icon(Icons.play_arrow),
                      label: const Text('Gespräch starten'),
                    ),
                  );
                },
              ),
            ),
          ),
        ],
      ),
    );
  }

  /// Video-Display mit direktem Room-Zugriff (bithumanProd Pattern)
  Widget _buildVideoOrFallback(String? backgroundImage) {
    if (!liveVoiceChat) {
      final url = _heroUrl;
      final image = backgroundImage == null
          ? const SizedBox.expand()
          : Image.network(
              backgroundImage,
              width: double.infinity,
              height: double.infinity,
              fit: BoxFit.cover,
              gaplessPlayback: true,
            );
      return url == null
          ? image
          : ChatHeroVideo(
              key: ValueKey((_avatarData?.id, url)),
              url: url,
              onPlayableChanged: (playable) {
                if (mounted && _heroUrl == url) {
                  setState(() => _heroPlayback = (url, playable));
                  _startImageTimer();
                }
              },
              avatarId: _avatarData!.id,
              resume: widget.mediaPosition,
              modeReady: _viewerPhotos != null,
              active: !_showHeroPhotos,
              fallback: image,
            );
    }
    if (_avatarData == null) return const SizedBox.expand();
    final lkService = LiveKitService();
    final room = lkService.room;

    // Event-Listener setup (einmalig)
    if (_roomEventSub == null && room != null) {
      _roomEventSub = lkService.events.listen((event) {
        // Bei TrackPublished: Sofort subscriben!
        if (event is lk.TrackPublishedEvent) {
          if (event.publication.kind == lk.TrackType.VIDEO &&
              !event.publication.subscribed) {
            event.publication.subscribe().catchError((e) {
              debugPrint('❌ Subscribe error: ${e.runtimeType}');
            });
          }
        }

        if (event is lk.ParticipantConnectedEvent ||
            event is lk.ParticipantDisconnectedEvent ||
            event is lk.TrackPublishedEvent ||
            event is lk.TrackUnpublishedEvent ||
            event is lk.TrackSubscribedEvent ||
            event is lk.TrackUnsubscribedEvent) {
          if (mounted) setState(() {});
        }
      });
    }

    // PRIORITÄT 1: LiveKit Video-Track (direkt aus Room-Participants)
    if (room != null) {
      final remoteParticipants = room.remoteParticipants.values.toList();

      for (final participant in remoteParticipants) {
        final videoPublications = participant.videoTrackPublications.toList();

        for (final pub in videoPublications) {
          if (pub.track != null) {
            final videoTrack = pub.track as lk.VideoTrack;
            debugPrint('✅ FOUND VIDEO TRACK → RENDERING NOW');
            return lk.VideoTrackRenderer(
              videoTrack,
              fit: lk.VideoViewFit.cover,
            );
          }
        }
      }
    } else {
      // Room is NULL - expected if not in LiveKit call
    }

    // PRIORITÄT 2: Sequential Chunked Video
    if (_liveAvatarEnabled) {
      VideoPlayerController? activeCtrl;
      switch (_currentChunk) {
        case 1:
          activeCtrl = _chunk1Controller;
          break;
        case 2:
          activeCtrl = _chunk2Controller;
          break;
        case 3:
          activeCtrl = _chunk3Controller;
          break;
        case 4:
          activeCtrl = _idleController;
          break;
      }
      if (activeCtrl != null && activeCtrl.value.isInitialized) {
        return FittedBox(
          fit: BoxFit.cover,
          child: SizedBox(
            width: activeCtrl.value.size.width,
            height: activeCtrl.value.size.height,
            child: VideoPlayer(activeCtrl),
          ),
        );
      }
    }

    // PRIORITÄT 3: Statisches Hero-Image
    if (backgroundImage != null && backgroundImage.isNotEmpty) {
      return Image.network(
        backgroundImage,
        fit: BoxFit.cover,
        frameBuilder: (context, child, frame, wasSynchronouslyLoaded) {
          if (wasSynchronouslyLoaded || frame != null) return child;
          return Container(color: Colors.black);
        },
      );
    }

    // FALLBACK
    return Container(color: Colors.black);
  }

  Widget _buildChatMessages() {
    return Container(
      decoration: const BoxDecoration(
        color: Color(0x20000000),
        // borderRadius: BorderRadius.only(
        //   topLeft: Radius.circular(20),
        //   topRight: Radius.circular(20),
        // ),
      ),
      child: Stack(
        fit: StackFit.expand,
        children: [
          Column(
            children: [
              // "Ältere Nachrichten anzeigen" Link
              if (_historyLoaded && _hasMoreMessages)
                GestureDetector(
                  onTap: _isLoadingMore ? null : _loadMoreMessages,
                  child: Padding(
                    padding: const EdgeInsets.only(top: 6, bottom: 2),
                    child: Center(
                      child: Text(
                        _isLoadingMore
                            ? 'Lade ältere Nachrichten…'
                            : 'Ältere Nachrichten anzeigen',
                        style: const TextStyle(
                          color: Colors.white70,
                          fontSize: 12,
                          decoration: TextDecoration.underline,
                        ),
                      ),
                    ),
                  ),
                ),
              // Nachrichten-Liste
              Expanded(
                child: _messages.isEmpty
                    ? _buildEmptyState()
                    : _buildDatedMessageList(),
              ),
            ],
          ),
          // Aufnahme-Badge (GMBC) über Input, nur bei aktiver Aufnahme
          Positioned(
            left: 0,
            right: 0,
            bottom: 0,
            child: IgnorePointer(
              ignoring: true,
              child: AnimatedOpacity(
                opacity: _isRecording ? 1.0 : 0.0,
                duration: const Duration(milliseconds: 150),
                child: Center(
                  child: Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 10,
                      vertical: 6,
                    ),
                    decoration: BoxDecoration(
                      gradient: const LinearGradient(
                        colors: [AppColors.magenta, AppColors.lightBlue],
                      ),
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: const [
                        Icon(Icons.mic, size: 14, color: Colors.white),
                        SizedBox(width: 6),
                        Text(
                          'Aufnahme läuft…',
                          style: TextStyle(color: Colors.white, fontSize: 12),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),

          // Dynamischer Hinweis-Badge (z.B. Bitte Text prüfen...)
          Positioned(
            left: 0,
            right: 0,
            bottom: 0,
            child: IgnorePointer(
              ignoring: true,
              child: AnimatedOpacity(
                opacity: (_bannerText != null && _bannerText!.isNotEmpty)
                    ? 1.0
                    : 0.0,
                duration: const Duration(milliseconds: 150),
                child: Center(
                  child: Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 12,
                      vertical: 6,
                    ),
                    decoration: BoxDecoration(
                      gradient: const LinearGradient(
                        colors: [AppColors.magenta, AppColors.lightBlue],
                      ),
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: Text(
                      _bannerText ?? '',
                      style: const TextStyle(color: Colors.white, fontSize: 12),
                      textAlign: TextAlign.center,
                    ),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildDatedMessageList() {
    final items = <Widget>[];
    DateTime? lastDate;
    for (final m in _messages) {
      final day = DateTime(
        m.timestamp.year,
        m.timestamp.month,
        m.timestamp.day,
      );
      if (lastDate == null || day.isAfter(lastDate)) {
        items.add(_buildDateSeparator(day));
        lastDate = day;
      }
      items.add(_buildMessageBubble(m));
    }
    return ListView(
      controller: _scrollController,
      padding: const EdgeInsets.symmetric(horizontal: 16),
      children: items,
    );
  }

  Widget _buildDateSeparator(DateTime day) {
    final label = _formatDay(day);
    return Padding(
      padding: const EdgeInsets.only(top: 8, bottom: 8),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
            decoration: BoxDecoration(
              color: Colors.white.withValues(alpha: 0.15),
              borderRadius: BorderRadius.circular(12),
            ),
            child: Text(
              label,
              style: const TextStyle(color: Colors.white70, fontSize: 12),
            ),
          ),
        ],
      ),
    );
  }

  String _formatDay(DateTime d) {
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    final yesterday = today.subtract(const Duration(days: 1));
    final day = DateTime(d.year, d.month, d.day);
    if (day == today) return 'Heute';
    if (day == yesterday) return 'Gestern';
    return '${d.day.toString().padLeft(2, '0')}.${d.month.toString().padLeft(2, '0')}.${d.year}';
  }

  Widget _buildEmptyState() {
    // Kein Platzhalter – der Avatar begrüßt automatisch
    return const SizedBox.shrink();
  }

  Widget _buildMessageBubble(ChatMessage message) {
    final bubble = message.isUser
        ? UserMessageBubble(
            message: message,
            onIconChanged: _handleIconChanged,
            onDelete: _deleteMessage,
            isMultiDeleteMode: _isMultiDeleteMode,
            isSelected: _selectedMessageIds.contains(message.messageId),
            onSelectionToggle: _toggleMessageSelection,
            onMultiDeleteStart: _startMultiDeleteMode,
          )
        : AvatarMessageBubble(
            message: message,
            onIconChanged: _handleIconChanged,
            onDelete: _deleteMessage,
            avatarImageUrl: _avatarData?.avatarImageUrl,
            isMultiDeleteMode: _isMultiDeleteMode,
            isSelected: _selectedMessageIds.contains(message.messageId),
            onSelectionToggle: _toggleMessageSelection,
            onMultiDeleteStart: _startMultiDeleteMode,
          );
    final avatar = _avatarData;
    if (message.isUser ||
        avatar == null ||
        message.text.trim() != avatar.greetingText?.trim())
      return bubble;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        bubble,
        PreparedVoiceButton(
          key: ValueKey((
            FirebaseAuth.instance.currentUser?.uid,
            avatar.id,
            message.messageId,
            message.text,
          )),
          avatarId: avatar.id,
          text: message.text,
          takeAutoplay: () {
            if (_greetingToPlay != message.messageId) return false;
            _greetingToPlay = null;
            return true;
          },
        ),
      ],
    );
  }

  void _handleIconChanged(ChatMessage message, String? icon) {
    // WICHTIG: Finde Message in lokaler Liste über messageId
    final localMessage = _messages.firstWhere(
      (m) => m.messageId == message.messageId,
      orElse: () {
        debugPrint(
          '⚠️ Message nicht in _messages gefunden! Verwende Original.',
        );
        return message;
      },
    );

    setState(() {
      if (icon != null) {
        // Icon setzen (neu markiert)
        localMessage.highlightIcon = icon;
        debugPrint('🎯 State updated: Icon = $icon');
      } else {
        // Icon entfernen (aus Hero-Screen gelöscht)
        localMessage.highlightIcon = null;
        debugPrint('🎯 State updated: Icon entfernt');
      }
    });

    // Firebase: Update highlightIcon Feld direkt in avatarUserChats/messages
    debugPrint('🎯 Calling _updateMessageIcon with AWAIT...');
    _updateMessageIcon(
      localMessage.messageId,
      icon,
    ); // Fire-and-forget OK (nicht blockieren)
    debugPrint('🎯 _updateMessageIcon triggered (async)');
  }

  // Multi-Delete-Modus (WhatsApp-Style)
  void _startMultiDeleteMode() {
    setState(() {
      _isMultiDeleteMode = true;
      _selectedMessageIds.clear();
    });
  }

  void _toggleMessageSelection(String messageId) {
    setState(() {
      if (_selectedMessageIds.contains(messageId)) {
        _selectedMessageIds.remove(messageId);
      } else {
        _selectedMessageIds.add(messageId);
      }
    });
  }

  void _cancelMultiDelete() {
    setState(() {
      _isMultiDeleteMode = false;
      _selectedMessageIds.clear();
    });
  }

  Future<void> _confirmMultiDelete() async {
    if (_selectedMessageIds.isEmpty) {
      _cancelMultiDelete();
      return;
    }

    // Confirm Dialog
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Nachrichten löschen?'),
        content: Text(
          '${_selectedMessageIds.length} ${_selectedMessageIds.length == 1 ? "Nachricht" : "Nachrichten"} werden dauerhaft gelöscht.',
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

    // Delete all selected messages
    final idsToDelete = List<String>.from(_selectedMessageIds);
    for (final messageId in idsToDelete) {
      final msg = _messages.firstWhere(
        (m) => m.messageId == messageId,
        orElse: () => ChatMessage(
          messageId: messageId,
          text: '',
          isUser: false,
          timestamp: DateTime.now(),
        ),
      );
      await _deleteMessageById(msg);
    }

    _cancelMultiDelete();

    // Status neu prüfen nach Multi-Delete
    if (_messages.isEmpty) {
      setState(() {
        _historyLoaded = false;
        _hasMoreMessages = true; // Reset
      });
      _loadInitialMessages(); // Neu prüfen ob Messages in Firebase
    }
  }

  Future<void> _deleteMessageById(ChatMessage message) async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null || _avatarData == null) return;

    try {
      // 1) Lokal entfernen (sofort)
      setState(() {
        _messages.removeWhere((m) => m.messageId == message.messageId);
      });

      // 2) Firestore löschen (richtiger Pfad!)
      final chatId = '${uid}_${_avatarData!.id}';
      await FirebaseFirestore.instance
          .collection('avatarUserChats')
          .doc(chatId)
          .collection('messages')
          .doc(message.messageId)
          .delete()
          .timeout(const Duration(seconds: 5));
    } catch (e) {
      debugPrint('❌ Multi-Delete Error: ${e.runtimeType}');
    }
  }

  // Update highlightIcon direkt in avatarUserChats/messages
  Future<void> _updateMessageIcon(String messageId, String? icon) async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) {
      debugPrint('❌ _updateMessageIcon: uid is null!');
      return;
    }
    if (_avatarData == null) {
      debugPrint('❌ _updateMessageIcon: _avatarData is null!');
      return;
    }

    try {
      final chatId = '${uid}_${_avatarData!.id}';

      if (icon != null) {
        debugPrint('🔧 Setze Icon: $icon');
        // Icon setzen (set mit merge: true statt update!)
        await FirebaseFirestore.instance
            .collection('avatarUserChats')
            .doc(chatId)
            .collection('messages')
            .doc(messageId)
            .set({'highlightIcon': icon}, SetOptions(merge: true))
            .timeout(const Duration(seconds: 5));
      } else {
        debugPrint('🔧 Entferne Icon');
        // Icon entfernen
        await FirebaseFirestore.instance
            .collection('avatarUserChats')
            .doc(chatId)
            .collection('messages')
            .doc(messageId)
            .set({
              'highlightIcon': FieldValue.delete(),
            }, SetOptions(merge: true))
            .timeout(const Duration(seconds: 5));
      }
    } catch (e, stackTrace) {
      debugPrint('❌ Icon Update fehlgeschlagen: ${e.runtimeType}');
      debugPrint('❌ StackTrace: $stackTrace');
    }
  }

  // Message löschen (aus View + Firebase)
  void _deleteMessage(ChatMessage message) async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null || _avatarData == null) return;

    try {
      // 1) Lokal entfernen (sofort)
      setState(() {
        _messages.remove(message);
      });

      // 2) Firebase löschen
      final chatId = '${uid}_${_avatarData!.id}';
      await FirebaseFirestore.instance
          .collection('avatarUserChats')
          .doc(chatId)
          .collection('messages')
          .doc(message.messageId)
          .delete();
    } catch (e) {
      debugPrint('❌ Message löschen fehlgeschlagen: ${e.runtimeType}');
    }
  }

  Widget _buildMultiDeleteBar() {
    final isEmpty = _selectedMessageIds.isEmpty;
    return Container(
      height: 48,
      color: Colors.black,
      padding: const EdgeInsets.symmetric(horizontal: 12),
      child: Row(
        children: [
          // Selection count
          Expanded(
            child: Text(
              '${_selectedMessageIds.length} ${_selectedMessageIds.length == 1 ? "Nachricht" : "Nachrichten"} ausgewählt',
              style: const TextStyle(
                color: Colors.white,
                fontSize: 14,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
          // Abbrechen Button
          MouseRegion(
            cursor: SystemMouseCursors.click,
            child: GestureDetector(
              onTap: _cancelMultiDelete,
              child: Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 16,
                  vertical: 8,
                ),
                decoration: BoxDecoration(
                  color: Colors.white.withValues(alpha: 0.15),
                ),
                child: const Text(
                  'Abbrechen',
                  style: TextStyle(
                    color: Colors.grey,
                    fontSize: 14,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            ),
          ),
          const SizedBox(width: 8),
          // Löschen Button (WHITE BG + GMBC TEXT)
          Opacity(
            opacity: isEmpty ? 0.4 : 1.0,
            child: MouseRegion(
              cursor: isEmpty
                  ? SystemMouseCursors.basic
                  : SystemMouseCursors.click,
              child: GestureDetector(
                onTap: isEmpty ? null : _confirmMultiDelete,
                child: Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 16,
                    vertical: 8,
                  ),
                  decoration: const BoxDecoration(color: Colors.white),
                  child: ShaderMask(
                    shaderCallback: (bounds) => const LinearGradient(
                      colors: [
                        Color(0xFFFF2EC8), // Magenta
                        Color(0xFF8AB4F8), // LightBlue
                      ],
                    ).createShader(bounds),
                    child: const Text(
                      'Löschen',
                      style: TextStyle(
                        color: Colors.white, // Wird durch ShaderMask ersetzt
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildInputArea() {
    return SafeArea(
      top: false,
      bottom: true,
      child: Stack(
        children: [
          // Input Field Container
          Container(
            padding: const EdgeInsets.fromLTRB(8, 6, 8, 6),
            decoration: BoxDecoration(
              // gesamte Leiste leicht weiß, ohne Farbstich
              color: Colors.white.withValues(alpha: 0.3),
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                ValueListenableBuilder<TextEditingValue>(
                  valueListenable: _messageController,
                  builder: (context, value, _) {
                    final hasText = value.text.trim().isNotEmpty;
                    return Row(
                      children: [
                        // Plus-Button (Anhänge)
                        GestureDetector(
                          onTap: () {},
                          child: MouseRegion(
                            cursor: SystemMouseCursors.click,
                            child: Container(
                              width: 36,
                              height: 36,
                              alignment: Alignment.center,
                              child: const Icon(
                                Icons.add,
                                color: Colors.black54,
                                size: 22,
                              ),
                            ),
                          ),
                        ),

                        const SizedBox(width: 8),

                        // Text-Eingabe (ohne Rahmenlinien)
                        Expanded(
                          child: ConstrainedBox(
                            constraints: const BoxConstraints(minHeight: 36),
                            child: AnimatedContainer(
                              decoration: BoxDecoration(
                                // Weiß-transparenter Feld-Background
                                color: _inputFocused
                                    ? Colors.white.withValues(alpha: 0.4)
                                    : Colors.white.withValues(alpha: 0.3),
                                borderRadius: BorderRadius.circular(12),
                                border: Border.all(
                                  color: Colors.white54,
                                ), // light grey
                              ),
                              clipBehavior: Clip.hardEdge,
                              duration: const Duration(milliseconds: 120),
                              child: _ChatInputField(
                                key: ValueKey(_isGreetingInProgress),
                              ),
                            ),
                          ),
                        ),

                        const SizedBox(width: 6),

                        // Rechts: Voice Recording Mic (Voice Messages + LiveKit Spracheingabe) UND Send
                        Row(
                          children: [
                            // Voice Recording Mic (für Voice Messages UND LiveKit Spracheingabe)
                            if (liveVoiceChat)
                              IgnorePointer(
                                ignoring: _isGreetingInProgress,
                                child: Opacity(
                                  opacity: _isGreetingInProgress ? 0.3 : 1.0,
                                  child: GestureDetector(
                                    onTap: _toggleRecording,
                                    child: MouseRegion(
                                      cursor: SystemMouseCursors.click,
                                      child: SizedBox(
                                        width: 36,
                                        height: 36,
                                        child: _isRecording
                                            ? ShaderMask(
                                                shaderCallback: (bounds) =>
                                                    const LinearGradient(
                                                      colors: [
                                                        AppColors.magenta,
                                                        AppColors.lightBlue,
                                                      ],
                                                    ).createShader(bounds),
                                                blendMode: BlendMode.srcIn,
                                                child: const Icon(
                                                  Icons.stop,
                                                  color: Colors.white,
                                                  size: 22,
                                                ),
                                              )
                                            : const Icon(
                                                Icons.mic,
                                                color: Colors.black54,
                                                size: 22,
                                              ),
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            const SizedBox(width: 6),
                            IgnorePointer(
                              ignoring: _isGreetingInProgress,
                              child: Opacity(
                                opacity: _isGreetingInProgress ? 0.3 : 1.0,
                                child: GestureDetector(
                                  onTap: _isGreetingInProgress || _sendingTurn
                                      ? null
                                      : _sendMessage,
                                  child: MouseRegion(
                                    cursor: SystemMouseCursors.click,
                                    child: SizedBox(
                                      width: 36,
                                      height: 36,
                                      child: hasText
                                          ? ShaderMask(
                                              shaderCallback: (bounds) =>
                                                  const LinearGradient(
                                                    colors: [
                                                      AppColors.magenta,
                                                      AppColors.lightBlue,
                                                    ],
                                                  ).createShader(bounds),
                                              blendMode: BlendMode.srcIn,
                                              child: const Icon(
                                                Icons.send,
                                                color: Colors.white,
                                                size: 20,
                                              ),
                                            )
                                          : const Icon(
                                              Icons.send,
                                              color: Colors.black45,
                                              size: 20,
                                            ),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ],
                        ),
                      ],
                    );
                  },
                ),
                const SizedBox(height: 6),
                if (liveVoiceChat) _buildMtRoomFooter(),
              ],
            ),
          ),
          // Multi-Delete-Bar Overlay
          if (_isMultiDeleteMode)
            Positioned(
              left: 0,
              right: 0,
              top: 0,
              child: _buildMultiDeleteBar(),
            ),
        ],
      ),
    );
  }

  Widget _buildMtRoomFooter() {
    final room = LiveKitService().roomName;
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        Tooltip(
          message: room == null || room.isEmpty ? 'Room: -' : 'Room: $room',
          child: Row(
            children: [
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                decoration: BoxDecoration(
                  color: const Color(0xFF7E57C2), // GMBC
                  borderRadius: BorderRadius.circular(10),
                ),
                child: const Text(
                  'mt-room',
                  style: TextStyle(color: Colors.white, fontSize: 11),
                ),
              ),
              const SizedBox(width: 8),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                decoration: BoxDecoration(
                  color: Colors.black,
                  borderRadius: BorderRadius.circular(10),
                ),
                child: Text(
                  _formatStopwatch(_chatStopwatch.elapsed),
                  style: const TextStyle(color: Colors.white, fontSize: 11),
                ),
              ),
            ],
          ),
        ),
        Row(
          children: [
            if (_userCredits > 0 || _lastVoiceChars > 0) ...[
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                margin: const EdgeInsets.only(right: 8),
                decoration: BoxDecoration(
                  color: Colors.black.withValues(alpha: 0.7),
                  borderRadius: BorderRadius.circular(10),
                ),
                child: Row(
                  children: [
                    Text(
                      '${_lastVoiceChars > 0 ? _lastVoiceChars : 0}/250',
                      style: const TextStyle(color: Colors.white, fontSize: 11),
                    ),
                    const SizedBox(width: 6),
                    const Icon(Icons.diamond, size: 11, color: Colors.white),
                    const SizedBox(width: 2),
                    Text(
                      '$_userCredits',
                      style: const TextStyle(color: Colors.white, fontSize: 11),
                    ),
                  ],
                ),
              ),
            ],
            Tooltip(
              message: _voiceCloneEnabled
                  ? 'VoiceClone an – Antworten mit Stimme (Credits werden verbraucht)'
                  : 'VoiceClone aus – nur Textantworten (keine Credits)',
              child: GestureDetector(
                onTap: () async {
                  setState(() => _voiceCloneEnabled = !_voiceCloneEnabled);
                  final avatarId = _avatarData?.id;
                  if (avatarId != null) {
                    try {
                      await FirebaseFirestore.instance
                          .collection('avatars')
                          .doc(avatarId)
                          .update({
                            'training.voiceCloneChatEnabled':
                                _voiceCloneEnabled,
                          });
                    } catch (_) {}
                  }
                },
                child: Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 3,
                  ),
                  decoration: BoxDecoration(
                    color: _voiceCloneEnabled
                        ? Colors.purple
                        : Colors.black.withValues(alpha: 0.7),
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Row(
                    children: [
                      Icon(
                        Icons.record_voice_over,
                        size: 14,
                        color: Colors.white.withValues(alpha: 0.9),
                      ),
                      const SizedBox(width: 4),
                      Text(
                        _voiceCloneEnabled ? 'VC on' : 'VC off',
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 11,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
            const SizedBox(width: 8),
            ValueListenableBuilder<bool>(
              valueListenable: LiveKitService().connected,
              builder: (context, connected, _) {
                if (!connected) return const SizedBox.shrink();
                return Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 3,
                  ),
                  decoration: BoxDecoration(
                    color: Colors.green, // verbunden = grün
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: const Text(
                    'LKC',
                    style: TextStyle(color: Colors.white, fontSize: 11),
                  ),
                );
              },
            ),
          ],
        ),
      ],
    );
  }

  // ignore: unused_element
  Widget _buildStopButton() {
    return Padding(
      padding: const EdgeInsets.only(right: 16, bottom: 12),
      child: ElevatedButton.icon(
        onPressed: _isStoppingPlayback ? null : _stopPlayback,
        style: ElevatedButton.styleFrom(
          backgroundColor: Colors.red.shade600,
          foregroundColor: Colors.white,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
          ),
          padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 10),
        ),
        icon: _isStoppingPlayback
            ? const SizedBox(
                width: 16,
                height: 16,
                child: CircularProgressIndicator(
                  strokeWidth: 2,
                  color: Colors.white,
                ),
              )
            : const Icon(Icons.stop),
        label: const Text('Stop'),
      ),
    );
  }

  void _toggleRecording() async {
    if (_isRecording) {
      await _stopRecording();
    } else {
      await _startRecording();
    }
  }

  Future<void> _startRecording() async {
    if (kIsWeb) {
      // Web: nutze WebAudioRecorder
      if (!WebAudioRecorder.isSupported) {
        _showSystemSnack('Browser unterstützt keine Audioaufnahme');
        return;
      }
      try {
        final started = await WebAudioRecorder.start();
        if (!started) {
          _showSystemSnack('Mikrofon-Start fehlgeschlagen');
          return;
        }
        if (mounted) setState(() => _isRecording = true);
        debugPrint('🎤 Web STT Recording gestartet');
      } catch (e) {
        _showSystemSnack('Aufnahme-Start fehlgeschlagen: $e');
      }
      return;
    }

    // Mobile: bestehender Pfad
    try {
      // Berechtigungen und Start
      bool has = await _recorder.hasPermission();
      if (!has) {
        try {
          final status = await Permission.microphone.request();
          has = status.isGranted;
        } catch (_) {
          has = false;
        }
      }
      if (!has) {
        _showSystemSnack(
          'Bitte Mikrofon zulassen (Systemeinstellungen > Datenschutz > Mikrofon)',
        );
        return;
      }

      // LiveKit Mikrofon aktivieren für Spracheingabe
      final room = LiveKitService().room;
      if (room != null && LiveKitService().connected.value) {
        await room.localParticipant?.setMicrophoneEnabled(true);
        debugPrint('🎤 LiveKit Microphone ENABLED for voice input');
      }

      _silenceMs = 0;
      await _startNewSegment();
      if (mounted) setState(() => _isRecording = true);
    } catch (e) {
      _showSystemSnack('Aufnahme-Start fehlgeschlagen: $e');
    }
  }

  Future<void> _startNewSegment() async {
    // Temporären Pfad nur auf Nicht‑Web generieren – Web braucht keinen FS-Zugriff
    String? path;
    if (kIsWeb) {
      path = null;
    } else {
      final dir = await getTemporaryDirectory();
      final timestamp = DateTime.now().millisecondsSinceEpoch;
      path = '${dir.path}/segment_$timestamp.wav';
    }

    await _recorder.start(
      const RecordConfig(encoder: AudioEncoder.wav, sampleRate: 16000),
      // Web ignoriert den Pfad, native Plattformen nutzen temporäres Verzeichnis
      path: path ?? '',
    );
    _segmentStartAt = DateTime.now();
    _ampSub?.cancel();
    try {
      _ampSub = _recorder
          .onAmplitudeChanged(const Duration(milliseconds: 200))
          .listen(_onAmplitude);
    } catch (_) {
      // Plattform unterstützt Amplituden-Stream evtl. nicht → VAD deaktivieren
      _ampSub = null;
    }
  }

  void _onAmplitude(Amplitude amp) async {
    if (!kAutoSend) return; // Auto-Senden derzeit deaktiviert
    if (!_isRecording) return;
    final now = DateTime.now();
    final startedMs = _segmentStartAt == null
        ? 0
        : now.difference(_segmentStartAt!).inMilliseconds;
    final double levelDb = amp.current; // meist negativ (dBFS)
    final bool isSilent = levelDb <= _silenceThresholdDb;
    _silenceMs = isSilent ? (_silenceMs + 200) : 0;

    if (_silenceMs >= _silenceHoldMs && startedMs >= _minSegmentMs) {
      // Segment beenden und senden, danach neues Segment starten
      if (_segmentClosing || _sttBusy) return;
      _segmentClosing = true;
      try {
        _ampSub?.cancel();
        final segPath = await _recorder.stop();
        if (segPath != null && segPath.isNotEmpty) {
          final txt = await _transcribeWithWhisper(
            File(_normalizeFilePath(segPath)),
          );
          if (txt != null && txt.trim().isNotEmpty) {
            _messageController.text = txt.trim();
            await _sendMessage();
          }
        }
      } catch (_) {}
      _segmentClosing = false;
      if (_isRecording && !_sttBusy) {
        _silenceMs = 0;
        await _startNewSegment();
      }
    }
  }

  Future<void> _stopRecording() async {
    try {
      if (kIsWeb) {
        final bytes = await WebAudioRecorder.stop();
        if (!mounted) return;
        setState(() => _isRecording = false);
        if (bytes != null)
          await _sendTranscription(await SttService.transcribeWebBlob(bytes));
        return;
      }
      _ampSub?.cancel();
      final path = await _recorder.stop();
      setState(() => _isRecording = false);

      // LiveKit Mikrofon NICHT deaktivieren - bleibt an für weitere Eingaben
      // User kann es manuell ausschalten wenn gewünscht

      final filePath = path ?? _lastRecordingPath;
      if (filePath == null || filePath.isEmpty) {
        _showSystemSnack('Keine Audiodatei aufgenommen');
        return;
      }
      final norm = _normalizeFilePath(filePath);
      File f = File(norm);
      int tries = 0;
      while (!(await f.exists()) && tries < 3) {
        await Future.delayed(const Duration(milliseconds: 120));
        tries++;
      }
      if (!(await f.exists())) {
        _showSystemSnack('STT Fehler: Datei nicht vorhanden');
        return;
      }
      final meta = await f.stat();
      if (meta.size < 4000) {
        _showSystemSnack(
          'Hinweis: Aufnahme evtl. leise – wird trotzdem gesendet',
        );
      }
      await _sendTranscription(await _transcribeWithWhisper(f));
      _segmentStartAt = null;
      _silenceMs = 0;
    } catch (e) {
      _showSystemSnack('Aufnahme-Stopp fehlgeschlagen: $e');
    }
  }

  Future<void> _sendTranscription(String? text) async {
    if (!mounted || text == null || text.trim().isEmpty) return;
    _messageController.text = text.trim();
    _showSystemSnack('Spracheingabe erkannt: "${text.trim()}"');
    await Future.delayed(const Duration(milliseconds: 300));
    if (!mounted) return;
    await _sendMessage();
  }

  Future<String?> _transcribeWithWhisper(File audioFile) async {
    _sttBusy = true;
    try {
      return await SttService.transcribeFile(audioFile);
    } finally {
      _sttBusy = false;
    }
  }

  String _normalizeFilePath(String p) {
    try {
      final u = Uri.parse(p);
      if (u.scheme == 'file') return u.toFilePath();
    } catch (_) {}
    return p.startsWith('file://') ? p.replaceFirst('file://', '') : p;
  }

  Future<http.Response> _postWithAuthRetry(
    Uri uri,
    Map<String, String> baseHeaders,
    String body, {
    int timeoutSeconds = 30,
  }) async {
    String? token = await FirebaseAuth.instance.currentUser?.getIdToken();
    Map<String, String> headers = {
      ...baseHeaders,
      if (token != null && token.isNotEmpty) 'Authorization': 'Bearer $token',
    };
    try {
      var res = await http
          .post(uri, headers: headers, body: body)
          .timeout(Duration(seconds: timeoutSeconds));
      if (res.statusCode == 401) {
        // Force refresh token und einmal wiederholen
        try {
          token = await FirebaseAuth.instance.currentUser?.getIdToken(true);
        } catch (_) {}
        headers = {
          ...baseHeaders,
          if (token != null && token.isNotEmpty)
            'Authorization': 'Bearer $token',
        };
        res = await http
            .post(uri, headers: headers, body: body)
            .timeout(Duration(seconds: timeoutSeconds));
      }
      return res;
    } catch (e) {
      rethrow;
    }
  }

  // TTS global abschaltbar: Wenn TTS_ENABLED in .env auf '0'/'false'/'off' steht → nur Text
  bool _isTtsEnabled() {
    if (!liveVoiceChat) return false;
    final v = (dotenv.env['TTS_ENABLED'] ?? '').trim().toLowerCase();
    if (v == '0' || v == 'false' || v == 'off') return false;
    return _voiceCloneEnabled; // zusätzlich per UI toggelbar
  }

  String _formatStopwatch(Duration d) {
    final m = d.inMinutes.remainder(60).toString().padLeft(2, '0');
    final s = d.inSeconds.remainder(60).toString().padLeft(2, '0');
    final h = d.inHours;
    return h > 0 ? '$h:$m:$s' : '$m:$s';
  }

  Future<void> _sendMessage() async {
    final raw = _messageController.text;
    // Verhindere Kosten: Nur senden, wenn echter Inhalt vorhanden ist
    final text = raw.replaceAll(RegExp(r'\s+'), ' ').trim();
    final uid = FirebaseAuth.instance.currentUser?.uid;
    final avatar = _avatarData?.id;
    if (text.isEmpty ||
        uid == null ||
        avatar == null ||
        (widget.fromFeed && !_avatarData!.offersPrivateChat) ||
        _sendingTurn ||
        _isGreetingInProgress) {
      return;
    }
    setState(() => _sendingTurn = true);
    _messageController.clear();
    try {
      // Lazy-start MuseTalk beim ersten Sprechen (Kostenbremse)
      if (!_firstValidSend) {
        _firstValidSend = true;
        unawaited(_ensureMuseTalkStarted());
      }
      // Aktuellen Stream sauber beenden, nur bei explizitem Senden
      try {
        await _lipsync.stop();
      } catch (_) {}

      if (!mounted ||
          FirebaseAuth.instance.currentUser?.uid != uid ||
          _avatarData?.id != avatar) {
        return;
      }
      // text ist bereits getrimmt/normalisiert
      // Direkte Beantwortung: "Weißt du, wer ich bin?"
      final whoAmI = RegExp(
        r'(wei[ßs]t\s+du\s+wer\s+ich\s+bin\??|wer\s+bin\s+ich\??|kennst\s+du\s+mich\??)',
        caseSensitive: false,
      );
      if (whoAmI.hasMatch(text) &&
          (_partnerName != null && _partnerName!.isNotEmpty)) {
        final first = _shortFirstName(_partnerName ?? '');
        final suffix = _affectionateSuffix();
        await _addMessage(text, true);
        await _botSay('Klar – du bist $first${suffix.replaceFirst(',', '')}');
        return;
      }

      // Falls wir gerade auf Bestätigung warten
      if (_awaitingNameConfirm) {
        final useFull = _isAffirmative(text);
        final nameToSave = useFull
            ? (_pendingFullName ?? _pendingLooseName)
            : _pendingLooseName;
        if (nameToSave != null && nameToSave.isNotEmpty) {
          await _addMessage(text, true);
          _isKnownPartner = _pendingIsKnownPartner;
          _savePartnerName(nameToSave);
          await _botSay(_friendlyGreet(_shortFirstName(nameToSave)));
          _pendingFullName = null;
          _pendingLooseName = null;
          _awaitingNameConfirm = false;
          return;
        }
      }

      // Only an explicit introduction changes a known name. Single-word
      // topics such as "Tennis" are ordinary chat messages.
      if ((_partnerName != null && _partnerName!.isNotEmpty)) {
        final candidate = _extractNameExplicit(text);
        if (candidate != null &&
            candidate.isNotEmpty &&
            candidate.toLowerCase() != (_partnerName ?? '').toLowerCase()) {
          await _addMessage(text, true);
          _isKnownPartner = true;
          _savePartnerName(candidate);
          final first = _shortFirstName(candidate);
          final tail = (_partnerPetName != null && _partnerPetName!.isNotEmpty)
              ? ', mein ${_partnerPetName ?? ''}!'
              : '!';
          await _botSay('Alles klar – du bist $first$tail');
          return;
        }
      }

      final db = FirebaseFirestore.instance;
      final key =
          'hauau.pendingChatTurn.${jsonEncode([db.app.options.projectId, uid, avatar])}';
      final digest = sha256.convert(utf8.encode(text)).toString();
      final previous = _retryTurn;
      var id =
          previous?.uid == uid &&
              previous?.avatar == avatar &&
              previous?.text == text
          ? previous!.id
          : db.collection('avatarUserChats').doc().id;
      SharedPreferences? prefs;
      try {
        prefs = await SharedPreferences.getInstance();
        final saved = prefs.getStringList(key);
        if (saved != null && saved.length == 2 && saved.first == digest) {
          id = saved.last;
        }
        await prefs.setStringList(key, [digest, id]);
      } catch (_) {
        // Storage can be unavailable in private browsing. In-session retries keep the same key.
      }
      if (!mounted ||
          FirebaseAuth.instance.currentUser?.uid != uid ||
          _avatarData?.id != avatar) {
        return;
      }
      _retryTurn = (uid: uid, avatar: avatar, text: text, id: id);
      await _addMessage(text, true, id: 'u-$id', skipPersist: true);
      await _chatWithBackend(text, id, uid, avatar, () async {
        _retryTurn = null;
        try {
          final saved = prefs?.getStringList(key);
          if (saved != null && saved.length == 2 && saved.last == id) {
            await prefs?.remove(key);
          }
        } catch (_) {
          // The canonical reply is already committed by the server.
        }
      });
    } finally {
      if (mounted) setState(() => _sendingTurn = false);
    }
  }

  Future<void> _botSay(String text) async {
    // Screen disposed? → SOFORT ABBRECHEN
    if (!mounted) {
      debugPrint('⚠️ _botSay aborted: Screen disposed');
      return;
    }

    // Rate-Limiting: Prüfe letzte TTS-Anfrage
    final now = DateTime.now();
    if (_lastTtsRequestTime != null) {
      final diff = now.difference(_lastTtsRequestTime!).inMilliseconds;
      if (diff < _minTtsDelayMs) {
        debugPrint('⏳ TTS Rate-Limit: Warte ${_minTtsDelayMs - diff}ms');
        await Future.delayed(Duration(milliseconds: _minTtsDelayMs - diff));
      }
    }
    _lastTtsRequestTime = DateTime.now();

    // Nochmal prüfen nach delay
    if (!mounted) {
      debugPrint('⚠️ _botSay aborted after delay: Screen disposed');
      return;
    }

    // Wenn TTS deaktiviert → nur Text hinzufügen und zurück
    if (!_isTtsEnabled()) {
      await _addMessage(text, false);
      debugPrint('📝 TTS disabled → text-only response');
      return;
    }

    // Credits: VoiceClone im Chat (250 Zeichen = 1 Credit, kumuliert & persistent)
    try {
      final normalized = text.replaceAll(RegExp(r'\s+'), ' ').trim();
      final int charCount = normalized.length;
      if (charCount > 0) {
        final int prevTotal = _voiceCloneTotalChars;
        final int newTotal = prevTotal + charCount;
        final int prevCredits = prevTotal ~/ 250;
        final int newCredits = newTotal ~/ 250;
        final int creditsNeeded = (newCredits - prevCredits).clamp(0, 1000);

        if (creditsNeeded > 0) {
          final ok = await CreditsService.trySpendCredits(
            credits: creditsNeeded * 10,
            actionType: 'voiceCloneChat',
            avatarId: _avatarData?.id,
            metadata: {'chars': charCount},
          );
          if (!ok) {
            await _addMessage(text, false);
            _showSystemSnack(
              'Zu wenig Credits für VoiceClone-Audio. Text wird ohne Stimme angezeigt.',
            );
            return;
          }
        }

        // Persistiere neuen Zeichenzähler (auch wenn kein voller Credit erreicht)
        await CreditsService.setVoiceCloneChatChars(newTotal);

        setState(() {
          _voiceCloneTotalChars = newTotal;
          _lastVoiceChars = newTotal % 250;
          if (creditsNeeded > 0) {
            _userCredits = (_userCredits - creditsNeeded).clamp(0, 1000000);
          }
        });
      }
    } catch (e) {
      debugPrint('⚠️ VoiceClone Chat Credits Fehler: ${e.runtimeType}');
    }

    // PRIORITÄT: Streaming (schnell!)
    if (_voiceCloneEnabled &&
        _lipsync.visemeStream != null &&
        _cachedVoiceId != null &&
        _cachedVoiceId!.isNotEmpty) {
      await _addMessage(text, false);
      debugPrint('🚀 _botSay: Using STREAMING (cached voiceId)');
      try {
        await _lipsync.speak(text, _cachedVoiceId!);
      } catch (e) {
        debugPrint('⚠️ Lipsync speak error: ${e.runtimeType}');
      }
      return; // ← KEIN Backend-MP3!
    }

    debugPrint('Streaming unavailable');

    String? path;
    if (!_isTtsEnabled()) {
      await _addMessage(text, false);
      return;
    }
    try {
      String? voiceId = (_avatarData?.training != null)
          ? (_avatarData?.training?['voice'] != null
                ? (_avatarData?.training?['voice']?['elevenVoiceId'] as String?)
                : null)
          : null;
      if (voiceId == null || voiceId.isEmpty) {
        voiceId = await _reloadVoiceIdFromFirestore();
      }
      // Verwende dedizierte TTS‑Basis‑URL; Fallbacks intern geregelt
      String base = EnvService.ttsApiBaseUrl();
      if (base.isEmpty) base = AppConfig.backendUrl;
      final bool isCf = EnvService.ttsIsCloudFunctions(base);
      final String ttsPath = EnvService.ttsEndpointPath(base);
      final uri = Uri.parse('$base$ttsPath');
      final payload = <String, dynamic>{'text': text};
      if (voiceId != null) {
        if (isCf) {
          payload['voiceId'] = voiceId;
        } else {
          payload['voice_id'] = voiceId;
        }
      }
      final double? stability = (_avatarData?.training != null)
          ? (_avatarData?.training?['voice'] != null
                ? (_avatarData?.training?['voice']?['stability'] as num?)
                      ?.toDouble()
                : null)
          : null;
      final double? similarity = (_avatarData?.training != null)
          ? (_avatarData?.training?['voice'] != null
                ? (_avatarData?.training?['voice']?['similarity'] as num?)
                      ?.toDouble()
                : null)
          : null;
      final double? tempo = (_avatarData?.training != null)
          ? (_avatarData?.training?['voice'] != null
                ? (_avatarData?.training?['voice']?['tempo'] as num?)
                      ?.toDouble()
                : null)
          : null;
      final String? dialect = (_avatarData?.training != null)
          ? (_avatarData?.training?['voice']?['dialect'] as String?)
          : null;
      if (stability != null) payload['stability'] = stability;
      if (similarity != null) payload['similarity'] = similarity;
      if (tempo != null) payload['speed'] = tempo;
      if (dialect != null && dialect.isNotEmpty) payload['dialect'] = dialect;
      final res = await _postWithAuthRetry(
        uri,
        {'Content-Type': 'application/json'},
        jsonEncode(payload),
        timeoutSeconds: 30,
      );
      if (res.statusCode >= 200 && res.statusCode < 300) {
        final dir = await getTemporaryDirectory();
        final file = File(
          '${dir.path}/bot_local_tts_${DateTime.now().millisecondsSinceEpoch}.mp3',
        );
        if (isCf || (res.headers['content-type'] ?? '').contains('audio/')) {
          await file.writeAsBytes(res.bodyBytes, flush: true);
          path = file.path;
        } else {
          final Map<String, dynamic> j =
              jsonDecode(res.body) as Map<String, dynamic>;
          final String? b64 = j['audio_b64'] as String?;
          if (b64 != null && b64.isNotEmpty) {
            await file.writeAsBytes(base64Decode(b64), flush: true);
            path = file.path;
          } else {
            debugPrint('TTS-Fehler: leere Antwort');
          }
        }
      } else {
        debugPrint('TTS-HTTP: ${res.statusCode}');
      }
    } catch (e) {
      debugPrint('TTS-Fehler: ${e.runtimeType}');
    }
    await _addMessage(text, false, audioPath: path);
    if (path != null) {
      await _playAudioAtPath(path);
    }
  }

  Future<void> _playReplyAudio(
    String answer,
    String? encoded,
    String uid,
    String avatarId,
    bool Function() current,
  ) async {
    if (!current()) return;
    Uint8List? bytes;
    if (encoded != null && encoded.isNotEmpty) {
      bytes = base64Decode(encoded);
    } else {
      final base = EnvService.ttsApiBaseUrl();
      final isCf = EnvService.ttsIsCloudFunctions(base);
      final voice = _avatarData?.training?['voice'];
      final voiceId =
          _cachedVoiceId ??
          (voice is Map ? voice['elevenVoiceId'] as String? : null);
      final headers = await firebaseJsonHeaders();
      if (!current()) return;
      final response = await http
          .post(
            Uri.parse('$base${EnvService.ttsEndpointPath(base)}'),
            headers: headers,
            body: jsonEncode({
              'text': answer,
              if (isCf) 'userId': uid else 'user_id': uid,
              if (isCf) 'avatarId': avatarId else 'avatar_id': avatarId,
              (isCf ? 'voiceId' : 'voice_id'): ?voiceId,
              if (voice is Map && voice['stability'] is num)
                'stability': voice['stability'],
              if (voice is Map && voice['similarity'] is num)
                'similarity': voice['similarity'],
            }),
          )
          .timeout(const Duration(seconds: 30));
      if (!current() || response.statusCode != 200) return;
      if ((response.headers['content-type'] ?? '').contains('audio/') || isCf) {
        bytes = response.bodyBytes;
      } else {
        final audio = (jsonDecode(response.body) as Map)['audio_b64'];
        if (audio is String && audio.isNotEmpty) bytes = base64Decode(audio);
      }
    }
    if (!current() || bytes == null || bytes.isEmpty) return;
    await _player.stop();
    if (!current()) return;
    await _player.setAudioSource(
      AudioSource.uri(Uri.dataFromBytes(bytes, mimeType: 'audio/mpeg')),
    );
    if (!current()) return;
    await _player.setLoopMode(LoopMode.off);
    if (current()) await _player.play();
  }

  Future<String?> _reloadVoiceIdFromFirestore() async {
    try {
      final uid = FirebaseAuth.instance.currentUser?.uid;
      if (uid == null || _avatarData?.userId != uid) return null;
      final fs = FirebaseFirestore.instance;
      final doc = await fs
          .collection('users')
          .doc(uid)
          .collection('avatars')
          .doc(_avatarData?.id ?? '')
          .get()
          .timeout(const Duration(seconds: 5));
      final data = doc.data();
      if (data == null) return null;
      final training = data['training'] as Map<String, dynamic>?;
      final voice = training != null
          ? training['voice'] as Map<String, dynamic>?
          : null;
      final String? vid = voice != null
          ? voice['elevenVoiceId'] as String?
          : null;
      if (vid != null && vid.isNotEmpty) {
        // lokal aktualisieren
        setState(() {
          final currentTraining = Map<String, dynamic>.from(
            _avatarData?.training ?? {},
          );
          final currentVoice = Map<String, dynamic>.from(
            (currentTraining['voice'] ?? {}) as Map,
          );
          currentVoice['elevenVoiceId'] = vid;
          currentTraining['voice'] = currentVoice;
          _avatarData = _avatarData?.copyWith(training: currentTraining);
        });
      }
      return vid;
    } catch (_) {
      return null;
    }
  }

  Future<void> _addMessage(
    String text,
    bool isUser, {
    String? audioPath,
    String? id,
    bool skipPersist = false,
  }) async {
    if (!mounted) return;
    final messageId =
        id ?? FirebaseFirestore.instance.collection('avatarUserChats').doc().id;
    if (_messages.any((message) => message.messageId == messageId)) return;
    setState(() {
      _messages.add(
        ChatMessage(
          messageId: messageId,
          text: text,
          isUser: isUser,
          audioPath: audioPath,
        ),
      );
    });
    _scrollToBottom();

    // WICHTIG: await damit Message in Firebase ist bevor Icon gesetzt werden kann
    await _persistMessage(
      messageId: messageId,
      text: text,
      isUser: isUser,
      skipPersist: skipPersist,
    );
  }

  Future<void> _chatWithBackend(
    String userText,
    String turnId,
    String uid,
    String avatarId,
    Future<void> Function() acknowledge,
  ) async {
    bool current() =>
        mounted &&
        FirebaseAuth.instance.currentUser?.uid == uid &&
        _avatarData?.id == avatarId;

    if (!current()) return;
    final loc = context.read<LocalizationService>();
    setState(() {
      _isTyping = true;
      _isProcessingResponse = true;
      _gravityAd = null;
    });
    try {
      if (!current()) return;
      final replyLang = loc.activeCode;
      final cfBase = EnvService.cloudFunctionsBaseUrl();
      final pythonBase = EnvService.memoryApiBaseUrl();
      final headers = await firebaseJsonHeaders();
      if (!current()) return;
      final gravity = GravityChatAdTurn.enabled
          ? GravityChatAdTurn(
              turnId: turnId,
              uid: uid,
              avatar: avatarId,
              locale: replyLang,
              headers: headers,
            )
          : null;
      final res = await submitAvatarChatTurn(
        stillAuthorized: current,
        hasPythonBackend:
            pythonBase != cfBase &&
            !Uri.parse(pythonBase).host.endsWith('.cloudfunctions.net'),
        post: (python) => http.post(
          python
              ? Uri.parse('$pythonBase/avatar/chat')
              : EnvService.avatarChatEndpoint(),
          headers: headers,
          body: jsonEncode(
            python
                ? {
                    'user_id': uid,
                    'avatar_id': avatarId,
                    'turn_id': turnId,
                    'message': userText,
                    'target_language': replyLang,
                  }
                : {
                    'userId': uid,
                    'avatarId': avatarId,
                    'turnId': turnId,
                    'message': userText,
                    if (_isTtsEnabled() && _lipsync.visemeStream == null)
                      'room': LiveKitService().roomName,
                  },
          ),
        ),
      );
      if (!current()) return;
      final answer = (res['answer'] as String).trim();
      await acknowledge();
      if (!current()) return;
      await _addMessage(answer, false, id: 'a-$turnId', skipPersist: true);
      if (!current()) return;
      if (_agentAdsEnabled) setState(() => _answeredAdTurn = turnId);
      if (gravity != null) setState(() => _gravityAd = gravity);
      Future<void> playAudio() async {
        try {
          await _playReplyAudio(
            answer,
            res['tts_audio_b64'] as String?,
            uid,
            avatarId,
            () => current() && _isTtsEnabled(),
          );
        } catch (_) {
          if (current()) {
            _showSystemSnack('Audio konnte nicht wiedergegeben werden.');
          }
        }
      }

      try {
        await playAvatarReply(
          enabled: _isTtsEnabled,
          current: current,
          serverConfirmed:
              res['speakTriggered'] == true ||
              res['speechStatus'] == 'accepted',
          deliveryUnknown: res['speechStatus'] == 'unknown',
          offerManualPlayback: () {
            final loc = context.read<LocalizationService>();
            ScaffoldMessenger.of(context).showSnackBar(
              SnackBar(
                content: Text(loc.t('chat.audioUnconfirmed')),
                action: SnackBarAction(
                  label: loc.t('avatars.details.playTooltip'),
                  onPressed: () => unawaited(playAudio()),
                ),
              ),
            );
          },
          stream:
              _lipsync.visemeStream != null &&
                  (_cachedVoiceId?.isNotEmpty ?? false)
              ? () => _lipsync.speak(answer, _cachedVoiceId!)
              : null,
          audio: playAudio,
        );
      } catch (_) {
        if (current()) {
          _showSystemSnack('Audio konnte nicht wiedergegeben werden.');
        }
      }
    } catch (e) {
      if (current()) {
        if (_retryTurn?.id == turnId && _messageController.text.isEmpty) {
          _messageController.text = userText;
        }
        debugPrint('Avatar chat request failed: $e');
        _showSystemSnack(loc.t('chat.replyUnavailable'));
        setState(() => _isProcessingResponse = false);
      }
    } finally {
      if (current()) {
        setState(() {
          _isTyping = false;
          _isProcessingResponse = false;
        });
      }
    }
  }

  // Future<void> _recordVoice() async {}

  // Future<void> _stopAndSave() async {}

  // _playLastRecording entfernt – direkte Wiedergabe über _playAudioAtPath

  Future<void> _playAudioAtPath(String path) async {
    try {
      await _player.stop();
      await _player.setFilePath(path);
      // Kein Looping, einmalige Wiedergabe
      await _player.setLoopMode(LoopMode.off);
      await _player.play();
    } catch (e) {
      _showSystemSnack('Wiedergabefehler: $e');
    }
  }

  Future<void> _stopPlayback() async {
    if (!_player.playing && !_isStoppingPlayback) return;
    setState(() => _isStoppingPlayback = true);
    try {
      await _player.stop();
    } catch (e) {
      _showSystemSnack('Stop-Fehler: $e');
    } finally {
      if (mounted) setState(() => _isStoppingPlayback = false);
    }
  }

  Future<void> _persistMessage({
    required String messageId,
    required String text,
    required bool isUser,
    bool skipPersist = false, // Wenn true: Backend hat schon gespeichert
  }) async {
    if (skipPersist) {
      debugPrint(
        '⏭️ Skip persist: Backend hat diese Message schon gespeichert',
      );
      return;
    }

    try {
      if (_avatarData == null) {
        debugPrint('⚠️ Cannot persist: _avatarData is null');
        return;
      }
      final uid = FirebaseAuth.instance.currentUser?.uid;
      if (uid == null) {
        debugPrint('⚠️ Cannot persist: user not logged in');
        return;
      }
      final fs = FirebaseFirestore.instance;
      final chatId = '${uid}_${_avatarData!.id}';
      final timestamp = DateTime.now().millisecondsSinceEpoch;

      // Backend-kompatibles Format + highlightIcon
      await fs
          .collection('avatarUserChats')
          .doc(chatId)
          .collection('messages')
          .doc(messageId)
          .set({
            'message_id': messageId,
            'sender': isUser ? 'user' : 'avatar',
            'content': text,
            'timestamp': timestamp,
            'avatar_id': _avatarData!.id,
            'user_id': uid,
            'isUser': isUser,
            // highlightIcon wird später via set(merge: true) gesetzt
          });
    } catch (e) {
      debugPrint('❌ _persistMessage Fehler: ${e.runtimeType}');
    }
  }

  void _onScroll() {
    if (!widget.restoreHistory ||
        !_historyLoaded ||
        !_hasMoreMessages ||
        _isLoadingMore ||
        !_scrollController.hasClients)
      return;
    final position = _scrollController.position;
    if (position.userScrollDirection == ScrollDirection.forward &&
        position.extentBefore < 48) {
      unawaited(_loadMoreMessages());
    }
  }

  // Initial Messages prüfen (nur Count, keine Daten laden)
  Future<void> _loadInitialMessages() async {
    if (_historyLoaded) return; // Nur einmal prüfen
    if (_avatarData == null) return;
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return;

    final login = currentOwnerLogin();
    final avatarId = _avatarData!.id;
    final chatId = '${uid}_$avatarId';
    bool current() =>
        mounted && currentOwnerLogin() == login && _avatarData?.id == avatarId;

    try {
      final snapshot = await FirebaseFirestore.instance
          .collection('avatarUserChats')
          .doc(chatId)
          .collection('messages')
          .orderBy('timestamp', descending: true)
          .limit(1) // NUR PRÜFEN ob Messages existieren (KEIN LADEN!)
          .get()
          .timeout(const Duration(seconds: 5));

      debugPrint('📥 Messages vorhanden: ${snapshot.docs.isNotEmpty}');

      if (!current()) return;

      // NUR FLAG setzen für "Ältere Nachrichten" Link, KEINE Messages laden!
      setState(() {
        _hasMoreMessages =
            snapshot.docs.isNotEmpty; // Link zeigen wenn Messages da
        _historyLoaded = true;
      });

      debugPrint('✅ Link aktiv: $_hasMoreMessages');
    } catch (e) {
      debugPrint('❌ Messages prüfen fehlgeschlagen: ${e.runtimeType}');
      if (current()) setState(() => _historyLoaded = true);
    }
  }

  // Messages laden (Infinite Scroll - OHNE startAfter beim 1. Mal)
  Future<bool> _loadMoreMessages() async {
    if (_avatarData == null || _isLoadingMore) return false;
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return false;

    final login = currentOwnerLogin();
    final avatarId = _avatarData!.id;
    final firstPage = _lastMessageDoc == null && _workerCursor == null;
    // Load the most recent bubbles for the 200px panel before older history.
    final pageSize = firstPage && widget.restoreHistory ? 4 : 20;
    bool current() =>
        mounted && currentOwnerLogin() == login && _avatarData?.id == avatarId;
    setState(() => _isLoadingMore = true);

    try {
      final chatId = '${uid}_$avatarId';

      final restored =
          _sharedBackdrop &&
              _lastMessageDoc == null &&
              _workerCursor == null &&
              login?.login != null
          ? await web.readPrivateHistory(avatarId, uid, login!.login!)
          : null;
      if (!current()) return false;
      List<Map<String, dynamic>> rows;
      DocumentSnapshot? lastDoc;
      if (restored != null) {
        rows = restored;
      } else {
        var query = FirebaseFirestore.instance
            .collection('avatarUserChats')
            .doc(chatId)
            .collection('messages')
            .orderBy('timestamp', descending: true)
            .orderBy(FieldPath.documentId, descending: true);

        if (_lastMessageDoc != null) {
          query = query.startAfterDocument(_lastMessageDoc!);
        } else if (_workerCursor != null) {
          query = query.startAfter(_workerCursor!);
        } else {
          debugPrint('📥 Query: Start vom Anfang (1. Load)');
        }

        final snapshot = await query
            .limit(pageSize)
            .get()
            .timeout(const Duration(seconds: 10));

        if (!current()) return false;
        rows = [
          for (final doc in snapshot.docs) {...doc.data(), 'id': doc.id},
        ];
        lastDoc = snapshot.docs.lastOrNull;
      }

      final messages = <ChatMessage>[];
      for (final data in rows) {
        final ts = data['timestamp'];
        final timestamp = ts is Timestamp
            ? ts.toDate()
            : ts is int
            ? DateTime.fromMillisecondsSinceEpoch(ts)
            : DateTime.now();

        // Backend-Format: sender + content ODER altes Format: isUser + text
        final sender = data['sender'] as String?;
        final content = data['content'] as String?;
        final isUser = sender == 'user' || (data['isUser'] as bool?) == true;
        final text = content ?? data['text'] as String? ?? '';
        final messageId = data['id'] as String;
        final highlightIcon = data['highlightIcon'] as String?;

        messages.add(
          ChatMessage(
            messageId: messageId,
            text: text,
            isUser: isUser,
            timestamp: timestamp,
            highlightIcon: highlightIcon,
          ),
        );
      }

      final oldExtent = _scrollController.hasClients
          ? _scrollController.position.maxScrollExtent
          : 0.0;
      setState(() {
        final visible = _messages.map((message) => message.messageId).toSet();
        _messages.insertAll(
          0,
          messages.reversed.where((message) => visible.add(message.messageId)),
        );
        _lastMessageDoc = lastDoc;
        _workerCursor = restored != null && rows.isNotEmpty
            ? [rows.last['timestamp'], rows.last['id']]
            : null;
        _hasMoreMessages = rows.length == pageSize;
        _isLoadingMore = false;
      });
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!current()) return;
        web.privateHistoryFrame(avatarId);
        if (!_scrollController.hasClients || !widget.restoreHistory) return;
        final position = _scrollController.position;
        if (firstPage) {
          if (position.maxScrollExtent > 0) {
            _scrollController.jumpTo(position.maxScrollExtent);
          } else if (_hasMoreMessages) {
            unawaited(_loadMoreMessages());
          }
        } else if (position.maxScrollExtent > oldExtent) {
          _scrollController.jumpTo(
            (position.pixels + position.maxScrollExtent - oldExtent).clamp(
              0,
              position.maxScrollExtent,
            ),
          );
        }
      });

      debugPrint(
        '✅ ${messages.length} Messages geladen. Total: ${_messages.length}',
      );
      return true;
    } catch (e) {
      debugPrint('❌ Messages laden fehlgeschlagen: ${e.runtimeType}');
      if (current()) {
        setState(() => _isLoadingMore = false);
      }
      return false;
    }
  }

  // Partnername laden/speichern
  Future<void> _loadPartnerName() async {
    try {
      final uid = FirebaseAuth.instance.currentUser?.uid;
      if (uid == null || _avatarData == null) return;
      final fs = FirebaseFirestore.instance;
      final doc = await fs
          .collection('users')
          .doc(uid)
          .collection('avatars')
          .doc(_avatarData?.id ?? '')
          .get()
          .timeout(const Duration(seconds: 5));
      final data = doc.data();
      if (data != null && data['partnerName'] is String) {
        _partnerName = (data['partnerName'] as String).trim();
      }
      if (data != null && data['partnerPetName'] is String) {
        _partnerPetName = (data['partnerPetName'] as String).trim();
      }
      if (data != null && data['partnerRole'] is String) {
        final role = (data['partnerRole'] as String).toLowerCase().trim();
        _partnerRole = role;
        _isKnownPartner = role.contains('ehemann') || role.contains('partner');
      }

      // Fallback: globales Profil, falls avatar-spezifische Felder fehlen
      if ((_partnerName == null || _partnerName!.isEmpty) ||
          (_partnerPetName == null || _partnerPetName!.isEmpty) ||
          !_isKnownPartner) {
        final profile = await fs
            .collection('users')
            .doc(uid)
            .collection('profile')
            .doc('global')
            .get()
            .timeout(const Duration(seconds: 5));
        final pd = profile.data();
        if (pd != null) {
          if ((_partnerName == null || _partnerName!.isEmpty) &&
              pd['partnerName'] is String) {
            _partnerName = (pd['partnerName'] as String).trim();
          }
          if ((_partnerPetName == null || _partnerPetName!.isEmpty) &&
              pd['partnerPetName'] is String) {
            _partnerPetName = (pd['partnerPetName'] as String).trim();
          }
          if (!_isKnownPartner && pd['partnerRole'] is String) {
            final role = (pd['partnerRole'] as String).toLowerCase().trim();
            _partnerRole = role;
            _isKnownPartner =
                role.contains('ehemann') || role.contains('partner');
          }
        }
      }

      // Letzter Fallback: user.displayName (Anzeigename aus Firebase Auth)
      if (_partnerName == null || _partnerName!.isEmpty) {
        final displayName = FirebaseAuth.instance.currentUser?.displayName;
        if (displayName != null && displayName.trim().isNotEmpty) {
          _partnerName = displayName.trim();
        }
      }
    } catch (_) {}
  }

  Future<void> _savePartnerName(String name) async {
    try {
      final uid = FirebaseAuth.instance.currentUser?.uid;
      if (uid == null || _avatarData == null) return;
      _partnerName = name.trim();
      final fs = FirebaseFirestore.instance;
      await fs
          .collection('users')
          .doc(uid)
          .collection('avatars')
          .doc(_avatarData?.id ?? '')
          .set({
            'partnerName': _partnerName,
            'updatedAt': FieldValue.serverTimestamp(),
          }, SetOptions(merge: true));
      await fs
          .collection('users')
          .doc(uid)
          .collection('profile')
          .doc('global')
          .set({
            'partnerName': _partnerName,
            'updatedAt': FieldValue.serverTimestamp(),
          }, SetOptions(merge: true));
      // optional: als persönlicher Insight merken
      await _saveInsight(
        'Gesprächspartner: $_partnerName',
        source: 'profile',
        fileName: 'participant.txt',
      );
    } catch (_) {}
  }

  String? _extractNameExplicit(String input) {
    final patterns = [
      RegExp(
        r'mein\s+name\s+ist\s+([A-Za-zÄÖÜäöüß\-]{2,})',
        caseSensitive: false,
      ),
      RegExp(r'ich\s+bin\s+([A-Za-zÄÖÜäöüß\-]{2,})', caseSensitive: false),
      RegExp(r'ich\s+heisse?\s+([A-Za-zÄÖÜäöüß\-]{2,})', caseSensitive: false),
    ];
    for (final p in patterns) {
      final m = p.firstMatch(input);
      if (m != null && m.groupCount >= 1) {
        final name = m.group(1) ?? '';
        if (name.isNotEmpty) return _capitalize(name);
      }
    }
    return null;
  }

  String? _extractNameLoose(String input) {
    final lower = input.toLowerCase();
    if (!lower.contains(' ') && input.length >= 2 && input.length <= 24) {
      final word = input.replaceAll(RegExp(r'[^A-Za-zÄÖÜäöüß\-]'), '');
      if (word.isNotEmpty) return _capitalize(word);
    }
    return null;
  }

  // z. B. "Ha ja" -> "Haja" oder "Ha-Ja" wird als Kandidat erkannt
  String? _extractNameFromSplitTypos(String input) {
    final cleaned = input.trim();
    if (!cleaned.contains(' ')) return null;
    final parts = cleaned.split(RegExp(r'\s+'));
    if (parts.length == 2 &&
        parts[0].length <= 3 &&
        parts[1].length <= 3 &&
        RegExp(r'^[A-Za-zÄÖÜäöüß-]+$').hasMatch(parts[0]) &&
        RegExp(r'^[A-Za-zÄÖÜäöüß-]+$').hasMatch(parts[1])) {
      final guess = _capitalize((parts[0] + parts[1]).replaceAll('-', ''));
      if (guess.length >= 2 && guess.length <= 24) return guess;
    }
    return null;
  }

  String _capitalize(String s) {
    if (s.isEmpty) return s;
    return s[0].toUpperCase() + s.substring(1);
  }

  bool _isAffirmative(String input) {
    final t = input.toLowerCase().trim();
    return t == 'ja' ||
        t == 'genau' ||
        t == 'richtig' ||
        t == 'yes' ||
        t == 'jap' ||
        t == 'jo' ||
        t == 'klar' ||
        t == 'okay' ||
        t == 'ok' ||
        t == 'yep' ||
        t.startsWith('ja,') ||
        t.endsWith(' ja');
  }

  String _friendlyGreet(String name) {
    final suffix = _affectionateSuffix();
    final first = _shortFirstName(name);
    final variants = [
      'Hallo $first, schön dich zu sehen$suffix',
      'Hey $first, gut dass du da bist$suffix',
      'Hi $first, ich freue mich, dich zu sprechen$suffix',
    ];
    return variants[DateTime.now().millisecondsSinceEpoch % variants.length];
  }

  String _affectionateSuffix() {
    if (_partnerPetName != null && _partnerPetName!.isNotEmpty) {
      return ', mein ${_partnerPetName ?? ''}!';
    }
    final role = (_partnerRole ?? '').toLowerCase();
    if (role.contains('ehe') || role.contains('partner')) {
      const options = [', mein Schatz!', ', mein Lieber!', ', mein Herz!'];
      return options[DateTime.now().millisecondsSinceEpoch % options.length];
    }
    if (role.contains('schwager') || role.contains('schwäger')) {
      final pick = DateTime.now().millisecondsSinceEpoch % 5; // 1 von 5
      return pick == 0 ? ', Schwagerlein!' : '!';
    }
    return '!';
  }

  String _friendlyConfirmPendingName(String fullName) {
    final first = _shortFirstName(fullName);
    final roleTail = _pendingIsKnownPartner ? ' Mein Ehemann?' : '';
    final variants = [
      'Ach wie nett – bist Du es, $first?$roleTail',
      'Hey, bist Du $first?$roleTail',
      'Klingst nach $first – bist Du\'s?$roleTail',
      'Bist Du es, $first?$roleTail',
    ];
    return variants[DateTime.now().millisecondsSinceEpoch % variants.length];
  }

  String _shortFirstName(String fullName) {
    final noSurname = fullName.split(' ').first;
    final first = noSurname.split('-').first;
    return _capitalize(first.trim());
  }

  // Heuristik: Ist der Text eine Frage?
  bool _looksLikeQuestion(String text) {
    final s = text.trim().toLowerCase();
    if (s.contains('?')) return true;
    return RegExp(
      r'\b(wie|was|wer|wo|warum|wann|wieviel|wieviele|bist|hast|kannst|soll|darf|möchtest|magst|nun|sonst|weiter|noch)\b',
      caseSensitive: false,
    ).hasMatch(s);
  }

  // Extrahiert Kosenamen aus der Eingabe
  String? _extractPetName(String input) {
    final patterns = [
      RegExp(
        r"nenn'?\s*mich\s+([A-Za-zÄÖÜäöüß\-\s]{2,24})",
        caseSensitive: false,
      ),
      RegExp(
        r'sag\s+zu\s+mir\s+([A-Za-zÄÖÜäöüß\-\s]{2,24})',
        caseSensitive: false,
      ),
      RegExp(
        r'mein\s+(?:kosename|spitzname)\s+ist\s+([A-Za-zÄÖÜäöüß\-\s]{2,24})',
        caseSensitive: false,
      ),
      RegExp(
        r'du\s+(?:nennst|hast).*?(?:mich|mir|mein)\s+([A-Za-zÄÖÜäöüß\-\s]{2,24})',
        caseSensitive: false,
      ),
    ];
    for (final p in patterns) {
      final m = p.firstMatch(input);
      if (m != null && m.groupCount >= 1) {
        final raw = (m.group(1) ?? '').trim();
        final cleaned = raw.replaceAll(RegExp(r'[^A-Za-zÄÖÜäöüß\-\s]'), '');
        final result = _titleCase(cleaned).trim();
        if (result.length >= 2) return result;
      }
    }
    return null;
  }

  Future<void> _savePartnerPetName(String pet) async {
    try {
      final uid = FirebaseAuth.instance.currentUser?.uid;
      if (uid == null || _avatarData == null) return;
      _partnerPetName = pet.trim();
      final fs = FirebaseFirestore.instance;
      await fs
          .collection('users')
          .doc(uid)
          .collection('avatars')
          .doc(_avatarData?.id ?? '')
          .set({
            'partnerPetName': _partnerPetName,
            'updatedAt': FieldValue.serverTimestamp(),
          }, SetOptions(merge: true));
      await fs
          .collection('users')
          .doc(uid)
          .collection('profile')
          .doc('global')
          .set({
            'partnerPetName': _partnerPetName,
            'updatedAt': FieldValue.serverTimestamp(),
          }, SetOptions(merge: true));
      await _saveInsight(
        'Anrede/Kosename: ${_partnerPetName ?? ''}',
        source: 'profile',
        fileName: 'petname.txt',
      );
    } catch (_) {}
  }

  // _savePartnerRole aktuell ungenutzt – Logik ist in anderen Flows abgedeckt

  String _titleCase(String s) {
    return s
        .split(RegExp(r'\s+'))
        .where((w) => w.isNotEmpty)
        .map((w) => w[0].toUpperCase() + w.substring(1).toLowerCase())
        .join(' ');
  }

  Future<void> _saveInsight(
    String fullText, {
    String source = 'insight',
    String? fileName,
  }) async {
    final avatarId = _avatarData?.id;
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (avatarId == null || uid == null) return;
    bool current() =>
        mounted &&
        _avatarData?.id == avatarId &&
        FirebaseAuth.instance.currentUser?.uid == uid;
    try {
      // Pinecone Memory Insert nutzt PINECONE_API_BASE_URL
      String base = EnvService.pineconeApiBaseUrl();
      if (base.isEmpty) base = AppConfig.backendUrl;
      final uri = Uri.parse('$base/avatar/memory/insert');
      final payload = {
        'user_id': uid,
        'avatar_id': avatarId,
        'full_text': fullText,
        'source': source,
        'file_name': ?fileName,
      };
      bool showedPending = false;
      while (current()) {
        final headers = await firebaseJsonHeaders();
        if (!current()) return;
        final res = await http.post(
          uri,
          headers: headers,
          body: jsonEncode(payload),
        );
        if (!current()) return;
        if (res.statusCode != 202) {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            _showSystemSnack('Memory insert fehlgeschlagen: ${res.statusCode}');
          }
          return;
        }
        if (!showedPending && mounted) {
          _showSystemSnack(
            context.read<LocalizationService>().t('avatars.details.savingData'),
          );
          showedPending = true;
        }
        await Future<void>.delayed(const Duration(seconds: 2));
      }
    } catch (e) {
      if (current()) _showSystemSnack('Memory insert Fehler: $e');
    }
  }

  // _maybeConfirmGlobalInsight aktuell ungenutzt

  void _showSystemSnack(String message) {
    if (!mounted) return;
    // Statt SnackBar: zeige GMBC-Banner über dem Inputfeld
    setState(() => _bannerText = message);
    _bannerTimer?.cancel();
    _bannerTimer = Timer(const Duration(seconds: 3), () {
      if (!mounted) return;
      setState(() => _bannerText = null);
    });
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scrollController.hasClients) {
        _scrollController.animateTo(
          _scrollController.position.maxScrollExtent,
          duration: const Duration(milliseconds: 300),
          curve: Curves.easeOut,
        );
      }
    });
  }

  // _showSettings entfernt – derzeit nicht genutzt

  // ===== SEQUENTIAL CHUNKED VIDEO PLAYBACK =====

  Future<void> _preloadChunks(
    String chunk2Url,
    String chunk3Url,
    String idleUrl,
  ) async {
    try {
      debugPrint('📦 Preloading Chunk2, Chunk3, idle.mp4 parallel...');

      // Parallel laden (non-blocking!)
      final results = await Future.wait([
        _loadChunk(chunk2Url, 2),
        _loadChunk(chunk3Url, 3),
        _loadIdleLoop(idleUrl),
      ]);

      _chunk2Controller = results[0];
      _chunk2Url = chunk2Url;
      _chunk3Controller = results[1];
      _chunk3Url = chunk3Url;
      _idleController = results[2];
      _idleVideoUrl = idleUrl;

      debugPrint(
        '✅ Preload fertig: Chunk2=${_chunk2Controller != null ? "OK" : "FAIL"}, Chunk3=${_chunk3Controller != null ? "OK" : "FAIL"}, idle=${_idleController != null ? "OK (init=${_idleController!.value.isInitialized})" : "FAIL"}',
      );
    } catch (e) {
      debugPrint('⚠️ Preload Error: ${e.runtimeType}');
    }
  }

  Future<VideoPlayerController?> _loadChunk(String url, int chunkNum) async {
    try {
      final ctrl = VideoPlayerController.networkUrl(Uri.parse(url));
      await ctrl.initialize();
      debugPrint('✅ Chunk$chunkNum preloaded');
      return ctrl;
    } catch (e) {
      debugPrint('⚠️ Chunk$chunkNum load failed: ${e.runtimeType}');
      return null;
    }
  }

  Future<VideoPlayerController?> _loadIdleLoop(String url) async {
    try {
      final ctrl = VideoPlayerController.networkUrl(Uri.parse(url));
      await ctrl.initialize();
      ctrl.setLooping(true);
      debugPrint('✅ idle.mp4 (10s Loop) preloaded');
      return ctrl;
    } catch (e) {
      debugPrint('⚠️ idle.mp4 load failed: ${e.runtimeType}');
      return null;
    }
  }

  void _playChunk2() {
    if (_currentChunk != 1) return;
    if (_chunk2Controller == null || !_chunk2Controller!.value.isInitialized) {
      debugPrint('⚠️ Chunk2 noch nicht ready → Skip zu idle.mp4');
      _playIdleLoop();
      return;
    }

    debugPrint('▶️ Playing Chunk2 (4s)...');
    _currentChunk = 2;
    _chunk2Controller!.seekTo(Duration.zero);
    _chunk2Controller!.play();
    setState(() {}); // UI refresh

    void Function()? chunk2Listener;
    chunk2Listener = () {
      if (!mounted) return;
      final pos = _chunk2Controller!.value.position;
      final dur = _chunk2Controller!.value.duration;

      if (_currentChunk == 2 &&
          pos.inMilliseconds >= (dur.inMilliseconds - 100) &&
          pos.inMilliseconds > 0) {
        debugPrint('🔄 Chunk2 fast fertig → Switch zu Chunk3');
        _chunk2Controller!.removeListener(chunk2Listener!);
        _playChunk3();
      }
    };
    _chunk2Controller!.addListener(chunk2Listener);
  }

  void _playChunk3() {
    if (_currentChunk != 2) return;
    if (_chunk3Controller == null || !_chunk3Controller!.value.isInitialized) {
      debugPrint('⚠️ Chunk3 noch nicht ready → Skip zu idle.mp4');
      _playIdleLoop();
      return;
    }

    debugPrint('▶️ Playing Chunk3 (4s)...');
    _currentChunk = 3;
    _chunk3Controller!.seekTo(Duration.zero);
    _chunk3Controller!.play();
    setState(() {}); // UI refresh

    void Function()? chunk3Listener;
    chunk3Listener = () {
      if (!mounted) return;
      final pos = _chunk3Controller!.value.position;
      final dur = _chunk3Controller!.value.duration;

      if (_currentChunk == 3 &&
          pos.inMilliseconds >= (dur.inMilliseconds - 100) &&
          pos.inMilliseconds > 0) {
        debugPrint('🔄 Chunk3 fast fertig → Switch zu idle.mp4 Loop');
        _chunk3Controller!.removeListener(chunk3Listener!);
        _playIdleLoop();
      }
    };
    _chunk3Controller!.addListener(chunk3Listener);
  }

  void _playIdleLoop() {
    debugPrint(
      '🔧 _playIdleLoop called: _idleController=${_idleController != null ? "EXISTS" : "NULL"}, init=${_idleController?.value.isInitialized ?? false}',
    );
    if (_idleController == null || !_idleController!.value.isInitialized) {
      debugPrint('⚠️ idle.mp4 noch nicht ready → Warte 500ms...');
      Future.delayed(const Duration(milliseconds: 500), _playIdleLoop);
      return;
    }

    debugPrint('▶️ Playing idle.mp4 (10s Loop)...');
    _currentChunk = 4;
    _idleController!.setLooping(true);
    _idleController!.seekTo(Duration.zero);
    _idleController!.play();
    debugPrint(
      '✅ idle.mp4 started, _currentChunk=$_currentChunk, playing=${_idleController!.value.isPlaying}',
    );
    setState(() {}); // UI refresh
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _heroForeground = state == AppLifecycleState.resumed;
    _startImageTimer();
    if (state == AppLifecycleState.resumed) {
      _checkForStripeSuccess();
    }
  }

  Future<void> _checkForStripeSuccess() async {
    if (!mounted || _routingCheckout) return;
    _routingCheckout = true;
    try {
      if (!await MediaCheckoutReturn.rememberLegacyMediaReturn(Uri.base) ||
          !mounted) {
        return;
      }
      // The same home listener handles all return routes, including late webhooks
      // and signing back into the purchasing account.
      Navigator.of(context).pushNamedAndRemoveUntil('/home', (_) => false);
    } finally {
      _routingCheckout = false;
    }
  }

  @override
  void dispose() {
    widget.visit?.refresh = null;
    _favoriteChanges?.cancel();
    _favorites.dispose();
    _heroProfile.add(null);
    unawaited(_heroProfile.close());
    ++_avatarRead;
    WidgetsBinding.instance.removeObserver(this);
    // _videoService.dispose(); // entfernt – kein lokales Lipsync mehr
    _playerStateSub?.cancel();
    _playerPositionSub?.cancel();
    _visemeSub?.cancel();
    _pcmSub?.cancel();
    _avatarSub?.cancel();
    _roomEventSub?.cancel();
    // Teaser aufräumen
    _teaserTimer?.cancel();
    _teaserEntry?.remove();
    _chatTicker?.cancel();
    // Image Timeline aufräumen
    _imageTimer?.cancel();
    // Timeline sofort beenden/aufräumen
    _timelineScheduleTicker?.cancel();
    _timelineHideTimer?.cancel();
    _timelineTimer?.cancel();
    _removeTimelineOverlay();
    _timelineSliderVisible = false;
    _activeTimelineItem = null;
    // Audio/Player stoppen (ohne setState!)
    try {
      _player.stop();
    } catch (_) {}
    _player.dispose();
    _messageController.dispose();
    _messageFocus.dispose();
    _scrollController.dispose();
    _ampSub?.cancel();
    _recorder.dispose();
    // Live Avatar aufräumen (inkl. Chunks!)
    _idleController?.dispose();
    _chunk1Controller?.dispose();
    _chunk2Controller?.dispose();
    _chunk3Controller?.dispose();
    _publisherIdleTimer?.cancel();
    // Hero Chat Timer aufräumen
    for (var timer in _deleteTimers.values) {
      timer.cancel();
    }
    _deleteTimers.clear();

    // Timeline Timer aufräumen
    _timelineTimer?.cancel();
    _chatStopwatch.stop();

    // Persist-Flag: Wenn LIVEKIT_PERSIST=1, dann NICHT automatisch stoppen/entkoppeln
    final bool persistLivekit =
        !widget.fromFeed &&
        ((dotenv.env['LIVEKIT_PERSIST'] ?? '').trim() == '1');

    // WICHTIG: Lipsync Strategy STOP bevor dispose (stoppt Audio!)
    if (!persistLivekit) {
      debugPrint('🛑 Stopping Lipsync Strategy audio...');
      _lipsync.stop().catchError((e) {
        debugPrint('⚠️ Lipsync stop error: ${e.runtimeType}');
      });
      try {
        _lipsync.dispose();
      } catch (e) {
        debugPrint('⚠️ Lipsync dispose error: ${e.runtimeType}');
      }
    } else {
      debugPrint('⏸️ LIVEKIT_PERSIST=1 → Lipsync/LiveKit bleiben aktiv.');
    }

    // LiveKit disconnecten (spart ~1€/Monat bei 2.500 Min idle!)
    final roomName = LiveKitService().roomName;
    if (!persistLivekit && roomName != null && roomName.isNotEmpty) {
      unawaited(_stopLiveKitPublisher(roomName));
      unawaited(LiveKitService().leave());
    }

    // Audio-Playback sofort stoppen, falls noch nicht gestartet/queued
    () async {
      try {
        if (_player.playing) {
          await _player.stop();
        }
      } catch (_) {}
    }();

    super.dispose();
  }

  // ═══════════════════════════════════════════════════════════════════════
  // TIMELINE INTEGRATION (PLAYLIST-BASIERT)
  // ═══════════════════════════════════════════════════════════════════════

  /// Lädt Timeline Items aus AKTIVER Playlist basierend auf Zeit
  Future<void> _initTimeline() async {
    if (_avatarData == null) return;

    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return;

    // Starte Chat-Timer (00:00)
    if (!_sharedBackdrop || _heroRouteVisible) _chatStopwatch.start();

    // Lade Timeline Items aus aktiver Playlist
    await _loadPlaylistTimelineItems();
  }

  /// Lädt Timeline Items aus ALLEN Playlists mit Scheduler
  Future<void> _loadPlaylistTimelineItems() async {
    if (_avatarData == null) return;

    try {
      final avatar = _avatarData!.id;
      final uid = FirebaseAuth.instance.currentUser?.uid;
      final offers = await MediaPurchaseService().timeline(avatar);
      if (!mounted ||
          _avatarData?.id != avatar ||
          FirebaseAuth.instance.currentUser?.uid != uid)
        return;
      final mediaItems = offers.map((o) => o.media).toList();
      final itemMetadata = offers.map((o) => o.occurrence).toList();
      final activePlaylistConfig = itemMetadata.firstOrNull;

      if (mediaItems.isNotEmpty && mounted) {
        debugPrint('📅 Loaded ${mediaItems.length} timeline items');

        // Check Loop & ShowAsDuration aus aktiver Playlist-Config
        bool loopEnabled = false;
        bool showAsDuration = false;
        if (activePlaylistConfig != null) {
          loopEnabled = activePlaylistConfig['timelineLoop'] as bool? ?? false;
          showAsDuration =
              activePlaylistConfig['timelineShowAsDuration'] as bool? ?? false;
          debugPrint(
            '📅 Timeline Config from activePlaylist: LOOP=$loopEnabled, ShowAsDuration=$showAsDuration',
          );
        } else {
          debugPrint('⚠️ No activePlaylistConfig found, using defaults');
        }

        setState(() {
          _timelineItems = mediaItems;
          _timelineItemsMetadata = itemMetadata;
          _timelineCurrentIndex = 0;
          _timelineLoop = loopEnabled;
          _timelineShowAsDuration = showAsDuration;
          debugPrint(
            '📅 setState: _timelineLoop=$_timelineLoop, _timelineShowAsDuration=$_timelineShowAsDuration',
          );
          // Startzeiten: abhängig vom Modus
          _timelineStartAtSec = [];
          if (_timelineShowAsDuration) {
            // Anzeige: Dauer → Startzeiten kumulativ (00:00, dann jeweils +minDropdown)
            int accMin = 0;
            for (final m in _timelineItemsMetadata) {
              _timelineStartAtSec.add(accMin * 60);
              final minutes = (m['minDropdown'] as int?) ?? 1;
              accMin += minutes;
            }
          } else {
            // Anzeige: Position (bisherige Logik: Start = kumulierte Wartezeit VOR diesem Item)
            int accMin = 0;
            for (final m in _timelineItemsMetadata) {
              final minutes = (m['minDropdown'] as int?) ?? 1;
              accMin += minutes; // Startzeit = Ende der vorherigen Wartezeit
              _timelineStartAtSec.add(accMin * 60);
            }
          }
          _timelineShown = List<bool>.filled(_timelineItems.length, false);
        });
        // Absolut geplante Startzeiten ab jetzigem Zeitpunkt berechnen
        final baseSec = _chatStopwatch.elapsed.inSeconds;
        _timelineItemsScheduledStartSeconds = List.generate(
          _timelineStartAtSec.length,
          (i) => baseSec + _timelineStartAtSec[i],
        );
        // Polling jede Sekunde: zeige fällige Items exakt am Startzeitpunkt
        _timelineScheduleTicker?.cancel();
        _timelineScheduleTicker = Timer.periodic(const Duration(seconds: 1), (
          _,
        ) {
          if (!mounted || !_heroRouteVisible) return;
          final t = _chatStopwatch.elapsed.inSeconds;
          for (int i = 0; i < _timelineItems.length; i++) {
            if (_timelineShown[i]) continue;
            final startAbs = (i < _timelineItemsScheduledStartSeconds.length)
                ? _timelineItemsScheduledStartSeconds[i]
                : baseSec + _timelineStartAtSec[i];
            if (t >= startAbs) {
              _activeTimelineIndex = i;
              _showCurrentTimelineItem();
              break;
            }
          }
        });
      }
    } catch (e) {
      debugPrint('❌ Error loading timeline: ${e.runtimeType}');
    }
  }

  // Altes Scheduling entfernt – ersetzt durch Sekundenticker

  /// Zeigt das aktuelle Timeline Item
  void _showCurrentTimelineItem() {
    if (_timelineItems.isEmpty || _timelineItemsMetadata.isEmpty) return;
    final idx = _activeTimelineIndex ?? _timelineCurrentIndex;
    if (idx < 0 || idx >= _timelineItems.length) return;

    final item = _timelineItems[idx];

    // Berechne Anzeigedauer
    int displayMinutes = 3; // Default: 3 Minuten

    if (idx + 1 < _timelineItemsMetadata.length) {
      // Es gibt ein nächstes Item
      final nextMetadata = _timelineItemsMetadata[idx + 1];
      final nextMinutes = nextMetadata['minDropdown'] as int? ?? 1;

      // Anzeigedauer = min(3, nextMinutes)
      displayMinutes = nextMinutes < 3 ? nextMinutes : 3;
    }
    // Sonst: Letztes Item = 3 Minuten

    final displayDuration = Duration(minutes: displayMinutes);

    debugPrint(
      'Timeline item ${idx + 1}/${_timelineItems.length} (${displayMinutes}min display)',
    );

    _showTimelineItemWithAnimation(item, displayDuration);
    _timelineShown[idx] = true;
  }

  /// Zeigt Timeline Item mit Slider-Animation
  void _showTimelineItemWithAnimation(
    AvatarMedia media,
    Duration displayDuration,
  ) {
    if (!mounted) return;

    _activeTimelineItem = media;

    _timelineSliderVisible = true;
    _showTimelineOverlay(media, displayDuration);

    // Nach displayDuration ausblenden (eigener Hide-Timer, unabhängig vom Schedule-Ticker)
    _timelineHideTimer?.cancel();
    _timelineHideTimer = Timer(displayDuration, () {
      if (!mounted) return;
      _timelineSliderVisible = false;
      _activeTimelineItem = null;
      _removeTimelineOverlay();
      // Nächstes Item oder Loop/Ende
      final nextIndex = (_activeTimelineIndex ?? _timelineCurrentIndex) + 1;
      if (nextIndex >= _timelineItems.length) {
        if (_timelineLoop) {
          debugPrint('🔄 Timeline LOOP: Restart from item 1');
          _timelineCurrentIndex = 0;
          _activeTimelineIndex = 0;
          // Startzeiten bei Anzeige: Dauer sofort neu ausrollen ab jetzt
          if (_timelineShowAsDuration) {
            final nowSec = _chatStopwatch.elapsed.inSeconds;
            _timelineItemsScheduledStartSeconds = [];
            int acc = 0;
            for (final m in _timelineItemsMetadata) {
              _timelineItemsScheduledStartSeconds.add(nowSec + acc);
              final minutes = (m['minDropdown'] as int?) ?? 1;
              acc += minutes * 60;
            }
          } else {
            // Position-Modus: relative Startzeiten ab jetzt
            final nowSec = _chatStopwatch.elapsed.inSeconds;
            _timelineItemsScheduledStartSeconds = List.generate(
              _timelineItems.length,
              (i) => nowSec + _timelineStartAtSec[i],
            );
          }
          // Sichtbarkeitsstatus zurücksetzen, damit Items wieder gezeigt werden
          _timelineShown = List<bool>.filled(_timelineItems.length, false);
        } else {
          debugPrint('⏹️ Timeline ENDE: Kein Loop');
          _timelineCurrentIndex = _timelineItems.length; // Ende markieren
        }
      } else {
        _timelineCurrentIndex = nextIndex;
      }
    });
  }

  /// Pausiert Timeline (bei Overlay/Purchase)
  void _pauseTimeline() {
    _timelineTimer?.cancel();
    _removeTimelineOverlay();
    debugPrint('⏸️ Timeline paused');
  }

  /// Resume Timeline (nach Overlay/Purchase)
  void _resumeTimeline() {
    if (_activeTimelineItem != null && _timelineSliderVisible) {
      // Timeline war aktiv - zeige aktuelles Item weiter
      // Vereinfacht: Lasse Timer weiterlaufen
      debugPrint('▶️ Timeline resumed (item continues)');
    } else {
      // Timeline war in Wartezeit – Sekundenticker übernimmt Scheduling
      debugPrint('▶️ Timeline resumed (ticker scheduling)');
    }
  }

  /// Öffnet Fullsize Overlay für Timeline Item
  void _onTimelineItemTap() {
    if (_activeTimelineItem == null) return;
    final media = _activeTimelineItem!;
    final index = _timelineItems.indexOf(media);
    // Slider während Popup ausblenden, Timeline läuft weiter
    final bool wasVisible = _timelineSliderVisible;
    if (wasVisible) {
      _timelineSliderVisible = false;
      _removeTimelineOverlay();
    }
    // Timeline anhalten: Hide-Timer abbrechen, Stopwatch & Schedule-Ticker pausieren
    _timelineHideTimer?.cancel();
    _timelineScheduleTicker?.cancel();
    _chatStopwatch.stop();
    _showChatOfferDialog<bool>(
      builder: (ctx) => TimelineMediaOverlay(
        media: media,
        occurrence: index >= 0
            ? _timelineItemsMetadata.elementAtOrNull(index)
            : null,
        isPurchased: false,
        avatarId: _avatarData?.id,
        onPurchase: () => Navigator.pop(ctx, true),
      ),
    ).then((openPurchase) async {
      if (!mounted) return;
      if (openPurchase == true) {
        await _showTimelinePurchaseDialog(media);
        if (!mounted) return;
      }

      // 1. Stopwatch wieder starten
      _chatStopwatch.start();
      final nowSec = _chatStopwatch.elapsed.inSeconds;

      // 2. Nächsten Index ermitteln
      int currentIdx = _activeTimelineIndex ?? _timelineCurrentIndex;
      if (currentIdx < 0) currentIdx = 0;
      int nextIdx = currentIdx + 1;

      // 3. Check: Ende erreicht?
      debugPrint(
        '📅 Popup whenComplete: nextIdx=$nextIdx, _timelineItems.length=${_timelineItems.length}, _timelineLoop=$_timelineLoop',
      );
      if (nextIdx >= _timelineItems.length) {
        if (_timelineLoop) {
          // LOOP → zurück zu 0
          debugPrint('🔄 Timeline LOOP nach Popup: zurück zu Item 1');
          nextIdx = 0;
          _timelineShown = List<bool>.filled(_timelineItems.length, false);
        } else {
          // ENDE → nichts mehr zeigen
          debugPrint('⏹️ Timeline ENDE nach Popup (LOOP=false)');
          _timelineCurrentIndex = _timelineItems.length;
          _activeTimelineIndex = null;
          return;
        }
      } else {
        // Normaler Fortschritt: vorherige Items als gezeigt markieren
        for (int i = 0; i <= currentIdx; i++) {
          _timelineShown[i] = true;
        }
      }

      // 4. Setze Indizes und zeige nächstes Item sofort
      _timelineCurrentIndex = nextIdx;
      _activeTimelineIndex = nextIdx;
      debugPrint(
        '📅 Nach Popup: zeige Item ${nextIdx + 1}/${_timelineItems.length}',
      );
      _showCurrentTimelineItem();

      // 5. Startzeiten neu berechnen ab jetzt (für alle restlichen Items)
      _timelineItemsScheduledStartSeconds = [];
      if (_timelineShowAsDuration) {
        int acc = 0;
        for (int i = 0; i < _timelineItems.length; i++) {
          _timelineItemsScheduledStartSeconds.add(nowSec + acc);
          final minutes =
              (_timelineItemsMetadata[i]['minDropdown'] as int?) ?? 1;
          acc += minutes * 60;
        }
      } else {
        // Position-Modus: relative Differenzen ab nextIdx
        final baseStart = (nextIdx < _timelineStartAtSec.length)
            ? _timelineStartAtSec[nextIdx]
            : 0;
        for (int i = 0; i < _timelineItems.length; i++) {
          final rel =
              (i < _timelineStartAtSec.length ? _timelineStartAtSec[i] : 0) -
              baseStart;
          _timelineItemsScheduledStartSeconds.add(nowSec + (rel < 0 ? 0 : rel));
        }
      }

      // 6. Ticker neu starten
      _timelineScheduleTicker?.cancel();
      _timelineScheduleTicker = Timer.periodic(const Duration(seconds: 1), (_) {
        if (!mounted) return;
        final t = _chatStopwatch.elapsed.inSeconds;
        for (int i = 0; i < _timelineItems.length; i++) {
          if (_timelineShown[i]) continue;
          final startAbs = (i < _timelineItemsScheduledStartSeconds.length)
              ? _timelineItemsScheduledStartSeconds[i]
              : t;
          if (t >= startAbs) {
            _activeTimelineIndex = i;
            _showCurrentTimelineItem();
            break;
          }
        }
      });
    });
  }

  Future<T?> _showChatOfferDialog<T>({required WidgetBuilder builder}) {
    return showDialog<T>(
      context: context,
      barrierColor: Colors.transparent,
      builder: (context) => Stack(
        fit: StackFit.expand,
        children: [
          // Keep the white toolbar above the visual dimming of the chat.
          Positioned.fill(
            top: kToolbarHeight,
            child: IgnorePointer(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: const [
                  SizedBox(
                    height: AvatarHeaderShade.height - kToolbarHeight,
                    child: DecoratedBox(
                      decoration: BoxDecoration(
                        gradient: LinearGradient(
                          begin: Alignment.topCenter,
                          end: Alignment.bottomCenter,
                          colors: [Colors.transparent, Colors.black26],
                        ),
                      ),
                    ),
                  ),
                  Expanded(child: ColoredBox(color: Colors.black26)),
                ],
              ),
            ),
          ),
          builder(context),
        ],
      ),
    );
  }

  /// Zeigt Kauf/Annahme Dialog
  Future<void> _showTimelinePurchaseDialog(AvatarMedia media) async {
    final price = media.price ?? 0.0;
    final isFree = price == 0.0;
    final index = _timelineItems.indexOf(media);

    await _showChatOfferDialog<void>(
      builder: (ctx) => _TimelinePurchaseDialog(
        media: media,
        occurrence: index >= 0
            ? _timelineItemsMetadata.elementAtOrNull(index)
            : null,
        price: price,
        isFree: isFree,
      ),
    );

    // Timeline fortsetzen
    _resumeTimeline();
  }

  @override
  bool get wantKeepAlive => true;

  Future<void> _applyAvatar(AvatarData data) async {
    if (!mounted) return;
    final bool chatVoiceEnabled =
        (data.training?['voiceCloneChatEnabled'] as bool?) ?? true;
    setState(() {
      _avatarData = data;
      _voiceCloneEnabled = chatVoiceEnabled;
    });

    // Auto‑Join LiveKit: nur wenn Lipsync am Avatar aktiviert ist
    final lipsyncEnabled = (data.training?['lipsyncEnabled'] as bool?) ?? true;
    if (lipsyncEnabled) {
      // nicht blockierend, UI bleibt responsiv
      unawaited(_maybeJoinLiveKit());
    }

    // restliche Initialisierung (bestehend)
    await _initLiveAvatar(data.id);
    await _loadAndStartImageTimeline(data.id);
  }

  void _removeTimelineOverlay() {
    try {
      _timelineOverlay?.remove();
    } catch (_) {}
    _timelineOverlay = null;
  }

  void _showTimelineOverlay(AvatarMedia media, Duration displayDuration) {
    _removeTimelineOverlay();
    if (!_heroRouteVisible) return;
    final entry = OverlayEntry(
      builder: (ctx) => Positioned.fill(
        child: Stack(
          children: [
            // Slider-Layer (unter Popup)
            IgnorePointer(
              ignoring: false,
              child: TimelineMediaSlider(
                media: media,
                slidingDuration: displayDuration,
                isBlurred: false,
                onTap: _onTimelineItemTap,
                avatarId: _avatarData?.id,
              ),
            ),
          ],
        ),
      ),
    );
    Overlay.of(context).insert(entry);
    _timelineOverlay = entry;
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// TIMELINE PURCHASE DIALOG
// ═══════════════════════════════════════════════════════════════════════════

class _TimelinePurchaseDialog extends StatefulWidget {
  final AvatarMedia media;
  final Map<String, dynamic>? occurrence;
  final double price;
  final bool isFree;

  const _TimelinePurchaseDialog({
    required this.media,
    this.occurrence,
    required this.price,
    required this.isFree,
  });

  @override
  State<_TimelinePurchaseDialog> createState() =>
      _TimelinePurchaseDialogState();
}

class _TimelinePurchaseDialogState extends State<_TimelinePurchaseDialog> {
  bool _isProcessing = false;
  bool _accepted = false;
  final _purchaseService = MediaPurchaseService();
  String _paymentMethod = 'credits'; // 'credits' oder 'stripe'
  bool get _sellerReady =>
      widget.isFree || widget.occurrence?['sellerReady'] == true;
  bool get _licensedMusic => widget.occurrence?['musicTdmReserved'] == true;

  @override
  void initState() {
    super.initState();
    if (!widget.isFree &&
        mediaCardAvailable(
          widget.price,
          widget.media.currency,
          licensedMusic: _licensedMusic,
        )) {
      _paymentMethod = 'stripe';
    }
  }

  Future<void> _handlePurchase() async {
    if (_isProcessing) return;
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return;
    setState(() => _isProcessing = true);
    try {
      String? url;
      String? transactionId;
      final card = !widget.isFree && _paymentMethod == 'stripe';
      if (card) {
        final checkout = await _purchaseService.purchaseMediaWithStripe(
          immediateDelivery: _accepted,
          userId: uid,
          media: widget.media,
          occurrence: widget.occurrence,
        );
        if (checkout == null || !mounted) return;
        final checkoutUrl = checkout.url;
        if (checkoutUrl != null) {
          if (!await launchUrl(
            Uri.parse(checkoutUrl),
            mode: LaunchMode.platformDefault,
            webOnlyWindowName: '_self',
          )) {
            throw StateError('Checkout konnte nicht geöffnet werden');
          }
          if (mounted) Navigator.pop(context);
          return;
        }
        final receipt = await _purchaseService.stripeReceipt(
          uid,
          checkout.sessionId,
        );
        transactionId = checkout.sessionId;
        url = receipt['downloadUrl'] as String?;
      } else {
        final purchase = await _purchaseService.purchaseMediaWithCredits(
          immediateDelivery: _accepted,
          userId: uid,
          media: widget.media,
          occurrence: widget.occurrence,
        );
        transactionId = purchase?.transactionId;
        url = purchase?.downloadUrl;
      }
      if (url == null) throw StateError('Kauf fehlgeschlagen');
      if (!mounted) return;
      final navigator = Navigator.of(context);
      final host = navigator.overlay!.context;
      navigator.pop();
      if (!host.mounted) return;
      await showPurchaseSuccessDialog(
        context: host,
        data: PurchaseSuccessData(
          mediaName: widget.media.originalFileName ?? 'Media',
          avatarName: widget.occurrence?['avatarName'] as String? ?? 'Avatar',
          source: 'chat',
          transactionId: transactionId,
          variant: card
              ? 'cash'
              : widget.isFree
              ? 'accept'
              : 'credits',
          downloadUrl: url,
        ),
      );
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              mediaPurchaseError(error, context.read<LocalizationService>()),
            ),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _isProcessing = false);
    }
  }

  Widget _buildPaymentMethodTile({
    required String method,
    required IconData icon,
    required String title,
    required String subtitle,
    required bool enabled,
  }) {
    final isSelected = _paymentMethod == method;

    return Opacity(
      opacity: enabled ? 1.0 : 0.5,
      child: GestureDetector(
        onTap: enabled
            ? () {
                setState(() => _paymentMethod = method);
              }
            : null,
        child: Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: isSelected
                ? AppColors.magenta.withValues(alpha: 0.2)
                : Colors.white.withValues(alpha: 0.05),
            border: Border.all(
              color: isSelected
                  ? AppColors.magenta
                  : Colors.white.withValues(alpha: 0.2),
              width: 2,
            ),
            borderRadius: BorderRadius.circular(8),
          ),
          child: Row(
            children: [
              Icon(
                icon,
                color: isSelected ? AppColors.magenta : Colors.white70,
                size: 28,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      title,
                      style: TextStyle(
                        color: isSelected ? Colors.white : Colors.white70,
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      subtitle,
                      style: TextStyle(
                        color: Colors.white.withValues(alpha: 0.6),
                        fontSize: 11,
                      ),
                    ),
                  ],
                ),
              ),
              if (isSelected)
                const Icon(
                  Icons.check_circle,
                  color: AppColors.magenta,
                  size: 24,
                ),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    // Titel + Künstler aus originalFileName extrahieren
    final fileName = widget.media.originalFileName ?? 'Audio';
    final parts = fileName.split(' - ');
    final title = parts.length > 1
        ? parts[1].replaceAll('.mp3', '').replaceAll('.wav', '')
        : fileName;
    final artist = parts.isNotEmpty ? parts[0] : '';

    final dialog = AlertDialog(
      scrollable: true,
      backgroundColor: AppColors.darkSurface,
      title: Column(
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          Text(
            title,
            style: const TextStyle(
              color: Colors.white,
              fontSize: 18,
              fontWeight: FontWeight.w600,
            ),
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            textAlign: TextAlign.center,
          ),
          if (artist.isNotEmpty) ...[
            const SizedBox(height: 4),
            Text(
              artist,
              style: TextStyle(
                color: Colors.white.withValues(alpha: 0.7),
                fontSize: 14,
                fontWeight: FontWeight.w400,
              ),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              textAlign: TextAlign.center,
            ),
          ],
          if (_isProcessing) ...[
            const SizedBox(height: 8),
            const SizedBox(
              width: 20,
              height: 20,
              child: CircularProgressIndicator(
                strokeWidth: 2,
                color: Colors.white,
              ),
            ),
          ],
        ],
      ),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          // Cover Image (erstes verfügbares)
          if (widget.media.coverImages?.isNotEmpty == true)
            ClipRRect(
              borderRadius: BorderRadius.circular(8),
              child: Image.network(
                widget.media.coverImages!.first.url,
                height: 200,
                fit: BoxFit.cover,
                errorBuilder: (context, error, stack) => Container(
                  height: 200,
                  color: Colors.grey.shade800,
                  child: const Icon(
                    Icons.music_note,
                    size: 48,
                    color: Colors.white54,
                  ),
                ),
              ),
            )
          else
            // Fallback: Thumbnail oder Icon
            Container(
              height: 200,
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(8),
                gradient: LinearGradient(
                  colors: [
                    AppColors.magenta.withValues(alpha: 0.3),
                    AppColors.lightBlue.withValues(alpha: 0.3),
                  ],
                ),
              ),
              child: const Icon(
                Icons.music_note,
                size: 64,
                color: Colors.white54,
              ),
            ),
          const SizedBox(height: 12),

          // Preis dezent
          Text(
            widget.isFree
                ? 'KOSTENLOS'
                : '${widget.price.toStringAsFixed(2)} ${mediaCurrencySymbol(widget.media.currency)}',
            style: TextStyle(
              color: Colors.white.withValues(alpha: 0.7),
              fontSize: 14,
              fontWeight: FontWeight.w500,
            ),
            textAlign: TextAlign.center,
          ),

          const SizedBox(height: 8),
          Text(
            widget.isFree
                ? 'Diese Datei wird in Moments gespeichert.'
                : 'Nach dem Kauf wird die Datei in Moments gespeichert.',
            style: TextStyle(
              color: Colors.white.withValues(alpha: 0.6),
              fontSize: 12,
            ),
            textAlign: TextAlign.center,
          ),

          if (widget.occurrence?['musicTdmReserved'] == true)
            SelectableText(
              "${context.watch<LocalizationService>().t('campaignShop.musicTdm')} · kontakt@gema.de",
            ),
          if (!widget.isFree)
            SellerOfferDetails(widget.occurrence?['sellerDisclosure'] as Map?),
          if (!widget.isFree && _sellerReady)
            ImmediateDeliveryConsent(
              _accepted,
              _isProcessing ? null : (v) => setState(() => _accepted = v),
              privateSale:
                  widget.occurrence?['sellerDisclosure']?['kind'] == 'private',
            ),
          // Payment Method Selection (nur für kostenpflichtige Items)
          if (!widget.isFree) ...[
            const SizedBox(height: 20),
            const Divider(color: Colors.white24),
            const SizedBox(height: 12),
            Text(
              'Zahlungsmethode',
              style: TextStyle(
                color: Colors.white.withValues(alpha: 0.9),
                fontSize: 14,
                fontWeight: FontWeight.w600,
              ),
            ),
            const SizedBox(height: 12),

            // Credits Option
            _buildPaymentMethodTile(
              method: 'credits',
              icon: Icons.monetization_on,
              title: 'Credits',
              subtitle: widget.media.priceInCredits == null
                  ? context.watch<LocalizationService>().t(
                      'media.noCreditPrice',
                    )
                  : '${widget.media.priceInCredits} Credits',
              enabled: !_licensedMusic && widget.media.priceInCredits != null,
            ),

            const SizedBox(height: 8),

            // Stripe Option
            _buildPaymentMethodTile(
              method: 'stripe',
              icon: Icons.credit_card,
              title: 'Kreditkarte (Stripe)',
              subtitle: _licensedMusic
                  ? 'Mindestbetrag: 0,50 €'
                  : 'Mindestbetrag: 2,00 ${mediaCurrencySymbol(widget.media.currency)}',
              enabled: mediaCardAvailable(
                widget.price,
                widget.media.currency,
                licensedMusic: _licensedMusic,
              ),
            ),
          ],
        ],
      ),
      actions: [
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            IconButton(
              icon: const Icon(Icons.close, color: Colors.white, size: 24),
              onPressed: _isProcessing ? null : () => Navigator.pop(context),
            ),
            if (!_sellerReady)
              Padding(
                padding: const EdgeInsets.only(right: 8),
                child: Text(
                  'Kauf zur Zeit nicht möglich',
                  style: const TextStyle(
                    color: Colors.amberAccent,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            ElevatedButton(
              onPressed:
                  _isProcessing ||
                      !_sellerReady ||
                      (_paymentMethod == 'credits' &&
                          (_licensedMusic ||
                              widget.media.priceInCredits == null)) ||
                      (!widget.isFree && !_accepted)
                  ? null
                  : _handlePurchase,
              style: ElevatedButton.styleFrom(
                backgroundColor: Colors.white,
                padding: const EdgeInsets.symmetric(
                  vertical: 12,
                  horizontal: 16,
                ),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(8),
                ),
              ),
              child: _isProcessing
                  ? const SizedBox(
                      width: 16,
                      height: 16,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        color: AppColors.magenta,
                      ),
                    )
                  : ShaderMask(
                      shaderCallback: (bounds) => const LinearGradient(
                        colors: [AppColors.magenta, AppColors.lightBlue],
                      ).createShader(bounds),
                      child: Text(
                        widget.isFree ? 'Annehmen' : 'Kaufen',
                        style: const TextStyle(
                          fontSize: 16,
                          fontWeight: FontWeight.bold,
                          color: Colors.white,
                        ),
                      ),
                    ),
            ),
          ],
        ),
      ],
    );
    return PopScope(
      canPop: !_isProcessing,
      child: TapRegion(
        // The desktop margins are outside the width-limited Navigator.
        behavior: HitTestBehavior.translucent,
        onTapUpOutside: (_) {
          if (!_isProcessing && ModalRoute.isCurrentOf(context) == true) {
            Navigator.maybePop(context);
          }
        },
        child: dialog,
      ),
    );
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// MEDIA DECISION DIALOG (EXISTING)
// ═══════════════════════════════════════════════════════════════════════════

class _MediaDecisionDialog extends StatefulWidget {
  final String avatarId;
  final AvatarMedia media;
  final Future<void> Function(String decision)? onDecision;
  const _MediaDecisionDialog({
    required this.avatarId,
    required this.media,
    this.onDecision,
  });

  @override
  State<_MediaDecisionDialog> createState() => _MediaDecisionDialogState();
}

class _MediaDecisionDialogState extends State<_MediaDecisionDialog> {
  bool _accepted = false;
  Timer? _autoHide;
  List<AudioCoverImage>? _covers; // Lazy geladene Cover (für Audio)

  @override
  void initState() {
    super.initState();
    // Lade ggf. Cover für Audio
    if (widget.media.type == AvatarMediaType.audio) {
      final existing = widget.media.coverImages;
      if (existing != null) {
        _covers = existing;
      } else if (widget.media.url.isNotEmpty) {
        final service = AudioCoverService();
        service
            .getCoverImages(
              widget.media,
              avatarId: widget.avatarId,
              readDocument: true,
            )
            .onError(
              (error, stack) => service.getCoverImages(
                widget.media,
                avatarId: widget.avatarId,
              ),
            )
            .then((list) {
              if (mounted) setState(() => _covers = list);
            })
            .catchError((_) {});
      }
    }
  }

  @override
  void dispose() {
    _autoHide?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      backgroundColor: const Color(0xFF0A0A0A),
      contentPadding: EdgeInsets.zero,
      content: SizedBox(
        width: 420,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Builder(
              builder: (_) {
                // Wähle anzuzeigendes Bild/Video je Typ
                Widget inner;
                double aspect;
                if (widget.media.type == AvatarMediaType.video) {
                  aspect = widget.media.aspectRatio ?? (9 / 16);
                  inner = _accepted
                      ? _VideoPlayerInline(url: widget.media.url)
                      : _PixelateOverlay(url: widget.media.url);
                } else if (widget.media.type == AvatarMediaType.audio) {
                  final cover =
                      ((_covers ?? widget.media.coverImages)?.isNotEmpty ??
                          false)
                      ? (_covers ?? widget.media.coverImages)!.first
                      : null;
                  aspect =
                      cover?.aspectRatio ??
                      (widget.media.aspectRatio ?? (9 / 16));
                  final imageUrl = cover?.thumbUrl ?? cover?.url;
                  inner = (imageUrl != null)
                      ? Image.network(
                          imageUrl,
                          fit: BoxFit.cover,
                          gaplessPlayback: true,
                          errorBuilder: (_, __, ___) => Container(
                            color: Colors.black26,
                            child: const Icon(
                              Icons.music_note,
                              color: Colors.white54,
                              size: 64,
                            ),
                          ),
                        )
                      : Container(
                          color: Colors.black26,
                          child: const Icon(
                            Icons.music_note,
                            color: Colors.white54,
                            size: 64,
                          ),
                        );
                } else {
                  aspect = widget.media.aspectRatio ?? (9 / 16);
                  inner = Image.network(widget.media.url, fit: BoxFit.cover);
                }
                return AspectRatio(
                  aspectRatio: aspect,
                  child: Stack(
                    fit: StackFit.expand,
                    children: [
                      if (!_accepted &&
                          widget.media.type != AvatarMediaType.audio)
                        Container(color: Colors.black12, child: inner)
                      else
                        inner,
                    ],
                  ),
                );
              },
            ),
            const SizedBox(height: 12),
            Row(
              children: [
                const SizedBox(width: 12),
                Expanded(
                  child: ElevatedButton.icon(
                    onPressed: _accepted
                        ? null
                        : () async {
                            setState(() => _accepted = true);
                            await widget.onDecision?.call('shown');
                            // Bilder: nach 45s schließen; Videos: schließen nach Ende (hier simple 60s Fallback)
                            if (widget.media.type == AvatarMediaType.image) {
                              _autoHide = Timer(
                                const Duration(seconds: 45),
                                () {
                                  if (mounted) Navigator.pop(context);
                                },
                              );
                            } else {
                              _autoHide = Timer(
                                const Duration(seconds: 60),
                                () {
                                  if (mounted) Navigator.pop(context);
                                },
                              );
                            }
                          },
                    icon: const Icon(Icons.visibility),
                    label: Text(
                      context.read<LocalizationService>().t('chat.media.show'),
                    ),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: ElevatedButton.icon(
                    onPressed: () async {
                      final nav = Navigator.of(context);
                      await widget.onDecision?.call('rejected');
                      if (!mounted) return;
                      nav.pop();
                    },
                    icon: const Icon(Icons.hide_image),
                    label: Text(
                      context.read<LocalizationService>().t(
                        'chat.media.reject',
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 12),
              ],
            ),
            const SizedBox(height: 12),
          ],
        ),
      ),
    );
  }
}

class _PixelateOverlay extends StatelessWidget {
  final String url;
  const _PixelateOverlay({required this.url});

  @override
  Widget build(BuildContext context) {
    return Stack(
      fit: StackFit.expand,
      children: [
        Image.network(
          url,
          fit: BoxFit.cover,
          color: Colors.black,
          colorBlendMode: BlendMode.srcATop,
        ),
        Center(
          child: Container(
            padding: const EdgeInsets.all(8),
            decoration: BoxDecoration(
              color: Colors.black54,
              borderRadius: BorderRadius.circular(8),
            ),
            child: const Text(
              'Verpixelt – tippe „Anzeigen" ',
              style: TextStyle(color: Colors.white70),
            ),
          ),
        ),
      ],
    );
  }
}

class _VideoPlayerInline extends StatefulWidget {
  final String url;
  const _VideoPlayerInline({required this.url});

  @override
  State<_VideoPlayerInline> createState() => _VideoPlayerInlineState();
}

class _VideoPlayerInlineState extends State<_VideoPlayerInline> {
  late final VideoPlayerController _ctrl;
  bool _ready = false;

  @override
  void initState() {
    super.initState();
    _ctrl = VideoPlayerController.networkUrl(Uri.parse(widget.url))
      ..initialize().then((_) {
        if (mounted) setState(() => _ready = true);
        _ctrl.play();
      });
  }

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (!_ready) {
      return const Center(child: CircularProgressIndicator());
    }
    return ClipRRect(
      borderRadius: BorderRadius.circular(6),
      child: AspectRatio(
        aspectRatio: _ctrl.value.aspectRatio == 0
            ? 9 / 16
            : _ctrl.value.aspectRatio,
        child: Stack(
          children: [
            Positioned.fill(child: VideoPlayer(_ctrl)),
            Positioned(
              bottom: 8,
              left: 8,
              right: 8,
              child: VideoProgressIndicator(
                _ctrl,
                allowScrubbing: true,
                colors: VideoProgressColors(
                  playedColor: Colors.white,
                  bufferedColor: Colors.white30,
                  backgroundColor: Colors.white24,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _ChatInputField extends StatelessWidget {
  const _ChatInputField({super.key});

  @override
  Widget build(BuildContext context) {
    final state = context.findAncestorStateOfType<_AvatarChatScreenState>();
    final controller = state!._messageController;
    if (!state._adoptedStartupInput && state._sharedBackdrop) {
      state._adoptedStartupInput = true;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!state.mounted) return;
        final account = currentOwnerLogin();
        final id = state.widget.avatarId;
        if (account?.login == null || id == null) return;
        final draft = web.finishPrivateStart(id, account!.uid, account.login!);
        if (draft == null) return;
        if (draft.text.isNotEmpty)
          controller.value = TextEditingValue(
            text: draft.text,
            selection: TextSelection.collapsed(offset: draft.text.length),
          );
        if (draft.focused) state._messageFocus.requestFocus();
      });
    }
    return Theme(
      data: Theme.of(context).copyWith(
        textSelectionTheme: const TextSelectionThemeData(
          selectionColor: Colors.transparent,
          selectionHandleColor: AppColors.magenta,
          cursorColor: AppColors.magenta,
        ),
      ),
      child: Focus(
        onFocusChange: (hasFocus) {
          state.setState(() => state._inputFocused = hasFocus);
        },
        child: TextField(
          controller: controller,
          focusNode: state._messageFocus,
          enabled:
              !((state._isGreetingInProgress && !state._sharedBackdrop) ||
                  state._isProcessingResponse ||
                  state._sendingTurn),
          cursorColor: AppColors.magenta,
          keyboardType: TextInputType.multiline,
          textInputAction: TextInputAction.send,
          textAlignVertical: TextAlignVertical.center,
          // Saubere vertikale Zentrierung und feste Zeilenhöhe
          strutStyle: const StrutStyle(height: 1.2, forceStrutHeight: true),
          minLines: 1,
          maxLines: null, // wächst bei Bedarf weiter
          onSubmitted: (text) {
            final locked =
                state._isGreetingInProgress ||
                state._isProcessingResponse ||
                state._sendingTurn;
            if (text.trim().isNotEmpty && !locked) {
              state._sendMessage();
            }
          },
          decoration: InputDecoration(
            hintText: state._isGreetingInProgress
                ? 'Avatar stellt sich vor...'
                : state._isProcessingResponse
                ? 'Bitte warten – wird vorgelesen...'
                : 'Nachricht eingeben...',
            hintStyle: TextStyle(
              color: AppColors.darkGrey.withValues(alpha: 0.7), // GMBC 0.7
              fontSize: 14,
              height: 1.0,
            ),
            filled: true,
            fillColor: Colors.transparent, // überschreibt grünes Theme-Fill
            isDense: true,
            isCollapsed: true,
            border: InputBorder.none,
            enabledBorder: InputBorder.none,
            focusedBorder: InputBorder.none,
            errorBorder: InputBorder.none,
            disabledBorder: InputBorder.none,
            // Symmetrisch, damit Text nie unter die Border rutscht
            contentPadding: const EdgeInsets.symmetric(
              horizontal: 12,
              vertical: 8,
            ),
          ),
          style: const TextStyle(
            color: Color(0xFF2E2E2E),
            fontSize: 14,
            height: 1.0,
          ),
          // Return sendet; Shift+Return fügt Zeile ein
        ),
      ),
    );
  }
}

class ChatMessage {
  final String
  messageId; // Firestore document ID, including historical messages.
  final String text;
  final bool isUser;
  final DateTime timestamp;
  final String? audioPath;

  // Hero Chat Highlight (direkt in Message gespeichert)
  String? highlightIcon; // 🐣🔥🍻 etc.

  ChatMessage({
    required this.messageId,
    required this.text,
    required this.isUser,
    this.audioPath,
    DateTime? timestamp,
    this.highlightIcon,
  }) : timestamp = timestamp ?? DateTime.now();

  // Helper: Ist diese Nachricht highlighted?
  bool get isHighlighted => highlightIcon != null;
}
