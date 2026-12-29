import '../services/firebase_http_headers.dart';
import '../web/web_helpers.dart' as web;
import '../services/owner_start_session.dart';
import '../widgets/account_session_view.dart';
import '../widgets/app_drawer.dart';
import '../widgets/avatar_bookmark.dart';
import '../widgets/avatar_directory_search.dart';
import '../widgets/avatar_toolbar.dart';
import '../services/avatar_chat_turn.dart';
import '../services/circle_service.dart';
import '../services/gravity_chat_ad.dart';
import '../services/chat_capabilities.dart';
import '../widgets/chat_hero_video.dart';
import '../services/hero_media_preference.dart';
import '../services/profile_media_update.dart' show dynamicsVideoUrl;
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
import '../widgets/media_price_amount.dart' show localizedMediaAmount;
import 'package:url_launcher/url_launcher.dart';
import '../services/credits_service.dart';
import '../widgets/liveportrait_canvas.dart';
import '../widgets/chat_bubbles/user_message_bubble.dart';
import '../widgets/chat_bubbles/avatar_message_bubble.dart';
import '../widgets/hero_chat_fab_button.dart';
import '../widgets/avatar_timeline_player.dart';
import '../widgets/timeline_items_sheet.dart';
import '../widgets/media/timeline_media_overlay.dart';
import 'hero_chat_screen.dart';
import '../services/audio_cover_service.dart';
import '../widgets/purchase_success_dialog.dart';
import '../helpers/web_audio_recorder.dart';

// GLOBAL: Legacy MuseTalk Guard entfernt – MuseTalk wurde ausgebaut
final Map<String, DateTime> _globalActiveMuseTalkRooms = {};

class AvatarChatScreen extends StatelessWidget {
  final String? circleId, revision, uid;
  final int total;
  final PrivateChatVisit? visit;
  final HeroMediaPosition? mediaPosition;
  final bool fromFeed;
  final String? avatarId; // Optional: Für Overlay-Chat
  final VoidCallback? onClose; // Optional: Für Overlay-Chat

  final bool restoreHistory;
  const AvatarChatScreen({
    super.key,
    this.avatarId,
    this.circleId,
    this.revision,
    this.uid,
    this.total = 0,
    this.onClose,
    this.restoreHistory = false,
    this.visit,
    this.mediaPosition,
    this.fromFeed = false,
  });

  @override
  Widget build(BuildContext context) {
    if (circleId == null || uid == null || avatarId == null)
      return const SizedBox.shrink();
    return AccountSessionView(
      child: StreamBuilder<DocumentSnapshot<Map<String, dynamic>>>(
        key: ValueKey((uid, avatarId, circleId, revision, total)),
        stream: FirebaseFirestore.instance
            .collection('avatars')
            .doc(avatarId)
            .collection('circles')
            .doc(circleId)
            .collection('members')
            .doc(uid)
            .snapshots(includeMetadataChanges: true)
            .where(CircleService.confirmedMember),
        builder: (ctx, snapshot) {
          final row = snapshot.data?.data();
          if (snapshot.hasError ||
              FirebaseAuth.instance.currentUser?.uid != uid ||
              (snapshot.hasData &&
                  (row?['revision'] != revision || row?['next'] != total))) {
            return Scaffold(
              appBar: AppBar(),
              body: Center(
                child: Text(
                  ctx.watch<LocalizationService>().t('campaign.unavailable'),
                ),
              ),
            );
          }
          if (row == null) {
            return const Scaffold(
              body: Center(child: CircularProgressIndicator()),
            );
          }
          return _AccountChat(
            circleId: circleId!,
            revision: revision!,
            answers: row['answers'] as int? ?? 0,
            avatarId: avatarId,
            onClose: onClose,
            restoreHistory: restoreHistory,
            visit: visit,
            mediaPosition: mediaPosition,
            fromFeed: fromFeed,
            key: ValueKey((uid, avatarId, circleId, revision)),
          );
        },
      ),
    );
  }
}

class _AccountChat extends StatefulWidget {
  final String circleId, revision;
  final int answers;
  const _AccountChat({
    super.key,
    this.avatarId,
    this.onClose,
    required this.circleId,
    required this.revision,
    required this.answers,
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
  bool _recordingBusy = false;
  lk.Room? _recordingRoom;
  int _recordingEpoch = 0;
  OwnerLogin? _recordingLogin;
  bool _isTyping = false;
  bool _sendingTurn = false;
  static const _agentAdsEnabled = bool.fromEnvironment(
    'HAUAU_AGENTADS_ENABLED',
  );
  String? _answeredAdTurn;
  GravityChatAdTurn? _gravityAd;
  final _retryTurns = PendingChatTurns();
  ({PendingChatTurn turn, OwnerLogin login})? _failedTurn;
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

  final _chatStopwatch = Stopwatch();
  AvatarTimelineView? _playlistView;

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
  (String, String, String, String, String)? _liveSources;
  int _videoGeneration = 0;
  VoidCallback? _cancelChunkStart;
  bool _waitingForIdle = false;
  bool _loadingChunks = false;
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
          final viewer = FirebaseAuth.instance.currentUser;
          final profileOwner = currentOwnerLogin();
          _favorites.bind(viewer);
          _favoriteChanges = profiles
              .watch(uid)
              .listen(
                (doc) {
                  if (mounted && currentOwnerLogin() == profileOwner) {
                    _favorites.acceptProfile(doc);
                  }
                },
                onError: (Object _) {
                  if (mounted && currentOwnerLogin() == profileOwner) {
                    _favorites.bind(viewer);
                  }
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
    if (wasVisible && !_heroRouteVisible) _discardRecording();
    if (_sharedBackdrop && wasVisible && !_heroRouteVisible) {
      _chatStopwatch.stop();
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

  Map<String, String?> _speechContext([String? turn]) => {
    'avatar_id': widget.avatarId ?? _avatarData?.id,
    'circle_id': widget.circleId,
    'revision': widget.revision,
    'turn_id': ?turn,
  };

  int? _joiningGeneration;
  Future<void> _maybeJoinLiveKit() async {
    if (!liveVoiceChat || _joiningGeneration == _chatGeneration) return;
    final generation = _chatGeneration, login = currentOwnerLogin();
    final avatarId = _avatarData?.id;
    if (login == null || avatarId == null) return;
    final agentId = (_avatarData?.liveAvatar?['agentId'] as String?)?.trim();
    bool authorized() => currentOwnerLogin() == login;
    bool current() =>
        mounted &&
        generation == _chatGeneration &&
        authorized() &&
        _avatarData?.id == avatarId &&
        (_avatarData?.liveAvatar?['agentId'] as String?)?.trim() == agentId;
    _joiningGeneration = generation;
    try {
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
        return;
      } else {
        tokenUri = Uri.parse('$base/livekit/token');
      }
      final user = FirebaseAuth.instance.currentUser;
      if (user == null || _avatarData == null) return;

      // Avatar-Info optional senden (fire-and-forget, mit kurzem Timeout)
      unawaited(() async {
        try {
          final headers = await firebaseJsonHeaders();
          if (!current()) return;
          final infoRes = await http
              .post(
                Uri.parse('${EnvService.memoryApiBaseUrl()}/avatar/info'),
                headers: headers,
                body: jsonEncode({'user_id': user.uid, 'avatar_id': avatarId}),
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
      final memoryOrigin = Uri.parse(EnvService.memoryApiBaseUrl()).origin;
      final orchestrator = Uri.parse(EnvService.livekitApiBaseUrl());
      if (uri.origin != memoryOrigin &&
          !(uri.scheme == 'https' &&
              (uri.host == 'romeo1971--lipsync-orchestrator-asgi.modal.run' ||
                  uri.origin == orchestrator.origin))) {
        return;
      }
      final tokenHeaders = await firebaseJsonHeaders();
      if (!current()) return;
      final response = await http
          .post(
            uri,
            headers: tokenHeaders,
            body: jsonEncode({
              'user_id': user.uid,
              'avatar_id': avatarId,
              'circle_id': widget.circleId,
              'revision': widget.revision,
              'name': user.displayName,
            }),
          )
          .timeout(const Duration(seconds: 8));
      if (response.statusCode != 200 || !current()) return;
      final data = jsonDecode(response.body) as Map<String, dynamic>;
      final token = data['token'] as String?,
          room = data['room'] as String?,
          lkUrl = data['url'] as String?;
      if (token == null ||
          token.isEmpty ||
          room == null ||
          room.isEmpty ||
          lkUrl == null) {
        return;
      }
      final live = LiveKitService();
      if (live.isConnected && live.roomName == room) return;
      final joined = await live.join(
        room: room,
        token: token,
        urlOverride: lkUrl,
        authorized: authorized,
      );
      if (!joined ||
          !current() ||
          !live.isConnected ||
          live.roomName != room ||
          live.room == null) {
        return;
      }
      if (agentId == null || agentId.isEmpty) return;
      final connection = live.room;
      final headers = await firebaseJsonHeaders();
      if (!current() || !identical(live.room, connection)) return;
      final responseAgent = await http
          .post(
            Uri.parse(
              AppConfig.orchestratorUrl,
            ).replace(scheme: 'https', path: '/agent/join'),
            headers: headers,
            body: jsonEncode({
              ..._speechContext(),
              'room': room,
              'agent_id': agentId,
            }),
          )
          .timeout(const Duration(seconds: 10));
      if (responseAgent.statusCode < 200 || responseAgent.statusCode >= 300) {
        debugPrint(
          'LiveKit agent request failed (${responseAgent.statusCode})',
        );
      }
    } catch (e) {
      debugPrint('❌ LiveKit setup failed: ${e.runtimeType}');
    } finally {
      if (_joiningGeneration == generation) _joiningGeneration = null;
    }
  }

  Future<void> _startLiveKitPublisher(
    String room,
    String avatarId,
    String voiceId,
  ) async {
    final live = LiveKitService();
    final connection = live.room;
    final login = currentOwnerLogin();
    if (login == null || connection == null || live.roomName != room) return;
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
      final headers = await firebaseJsonHeaders();
      if (!mounted ||
          currentOwnerLogin() != login ||
          !identical(live.room, connection) ||
          _avatarData?.id != avatarId) {
        return;
      }
      final res = await http
          .post(
            Uri.parse(url),
            headers: headers,
            body: jsonEncode({
              ..._speechContext(),
              'room': room,
              'avatar_id': avatarId,
              // MuseTalk entfernt – idle_video_url wird serverseitig ignoriert
              'idle_video_url': idleVideoUrl,
              'agent_id': ?agentId,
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

      final payload = {..._speechContext(), 'room': room};
      final res = await http
          .post(
            Uri.parse(url),
            headers: await firebaseJsonHeaders(),
            body: jsonEncode(payload),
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
      _discardRecording();
      _heroProfile.add(null);
      _stopImageTimer();
      if (_avatarData != null) {
        unawaited(_player.stop());
        _playlistView = null;
        unawaited(_lipsync.stop());
        if (LiveKitService().roomName != null) {
          unawaited(LiveKitService().leave());
        }
        _releaseLiveVideos();
      }
      setState(() {
        _loadingAvatar = checking;
        _avatarData = null;
        _isTyping = false;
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
          if (_failedTurn != null && widget.answers == 5) {
            unawaited(_recoverFinalReply());
          }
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
    if (navigator.canPop()) {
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
    final loc = context.read<LocalizationService>();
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

        if (restoredConversation || widget.restoreHistory) {
          setState(() => _isGreetingInProgress = false);
          return;
        }
        try {
          final uid = FirebaseAuth.instance.currentUser?.uid;
          if (uid == null) return;
          final avatar = _avatarData!.id;
          final customGreeting = _avatarData!.greetingText;
          final name = _partnerName;
          final petName = _partnerPetName;
          final greet =
              customGreeting != null && customGreeting.trim().isNotEmpty
              ? customGreeting
              : name != null && name.isNotEmpty
              ? loc.t(
                  'chat.welcome',
                  params: {
                    'name': petName != null && petName.isNotEmpty
                        ? petName
                        : _shortFirstName(name),
                  },
                )
              : loc.t('chat.hello');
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

  void _releaseLiveVideos() {
    ++_videoGeneration;
    _cancelChunkStart?.call();
    _cancelChunkStart = null;
    _liveSources = null;
    _waitingForIdle = _loadingChunks = false;
    _currentChunk = 0;
    _idleController?.dispose();
    _chunk1Controller?.dispose();
    _chunk2Controller?.dispose();
    _chunk3Controller?.dispose();
    _idleController = _chunk1Controller = _chunk2Controller =
        _chunk3Controller = null;
  }

  Future<void> _initLiveAvatar(String avatarId) async {
    if (!liveVoiceChat || !mounted || _avatarData?.id != avatarId) return;
    var generation = _videoGeneration;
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
      final String rawIdle = dynamicsVideoUrl(basicDynamics)?.trim() ?? '';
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
        _releaseLiveVideos();
        setState(() {
          _liveAvatarEnabled = false;
          _hasIdleDynamics = false;
        });
        return;
      }

      final sources = (avatarId, rawIdle, rawC1, rawC2, rawC3);
      if (_liveSources == sources) return;
      _releaseLiveVideos();
      generation = _videoGeneration;
      _liveSources = sources;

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

      // CHUNKED LOADING: Sofortiger Start mit Chunk1 (2s), dann Chunk2, Chunk3, dann idle.mp4 Loop!
      if (hasAllChunks) {
        debugPrint(
          '⚡ Sequential Chunked Loading: Chunk1 → Chunk2 → Chunk3 → idle.mp4',
        );

        // 1. Chunk1 SOFORT starten (ohne await - lädt während Playback!)
        final chunk1Ctrl = VideoPlayerController.networkUrl(
          Uri.parse(chunk1Url),
        );
        chunk1Ctrl
            .initialize()
            .then((_) async {
              if (!mounted || generation != _videoGeneration) return;
              await chunk1Ctrl.play();
            })
            .catchError((Object error) {
              if (!mounted || generation != _videoGeneration) return;
              _playIdleLoop();
            });

        _chunk1Controller?.dispose();
        _chunk1Controller = chunk1Ctrl;
        _currentChunk = 1;

        if (!mounted) return;
        setState(() => _liveAvatarEnabled = true);
        debugPrint(
          '⚡ Chunk1 startet (lädt parallel)! Preload Chunk2+3+idle.mp4...',
        );

        // Whichever fires first owns the only preload for this edition.
        final connected = LiveKitService().connected;
        _loadingChunks = true;
        void startChunks() {
          if (!mounted ||
              generation != _videoGeneration ||
              _cancelChunkStart == null)
            return;
          _cancelChunkStart!();
          _cancelChunkStart = null;
          unawaited(_preloadChunks(chunk2Url, chunk3Url, idleUrl, generation));
        }

        void joined() {
          if (connected.value) startChunks();
        }

        final deadline = Timer(const Duration(seconds: 2), startChunks);
        _cancelChunkStart = () {
          deadline.cancel();
          connected.removeListener(joined);
        };
        connected.addListener(joined);
        joined();

        void Function()? chunk1Listener;
        chunk1Listener = () {
          if (!mounted || generation != _videoGeneration) return;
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
        final newCtrl = await _loadIdleLoop(idleUrl);
        if (!mounted || generation != _videoGeneration) {
          await newCtrl?.dispose();
          return;
        }
        if (newCtrl == null) throw StateError('Idle video unavailable');
        _idleController = newCtrl;
        await newCtrl.play();
        if (!mounted || generation != _videoGeneration) return;
        _currentChunk = 4; // Für build()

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
      if (!mounted || generation != _videoGeneration) return;
      _releaseLiveVideos();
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
                            Text(
                              '${widget.answers}/5',
                              style: const TextStyle(color: Colors.white),
                            ),
                            if (widget.answers < 5)
                              _buildInputArea()
                            else if (_retryTurns.readingFinal)
                              const LinearProgressIndicator()
                            else if (_failedTurn != null)
                              TextButton.icon(
                                onPressed: _recoverFinalReply,
                                icon: const Icon(Icons.refresh),
                                label: Text(
                                  context.watch<LocalizationService>().t(
                                    'offer.retry',
                                  ),
                                ),
                              ),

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

                    if (_playlistView case final view?)
                      AvatarTimelinePlayer(
                        key: ObjectKey(view),
                        view: view,
                        active: _heroRouteVisible,
                        onOffer: _openPlaylistOffer,
                      ),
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
                        Flexible(
                          child: Text(
                            context.watch<LocalizationService>().t(
                              'chat.thinking',
                            ),
                            style: const TextStyle(color: Colors.white),
                          ),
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
                      label: Text(
                        context.watch<LocalizationService>().t('chat.start'),
                      ),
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
    final loc = context.watch<LocalizationService>();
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
                            ? loc.t('chat.loadingOlder')
                            : loc.t('chat.showOlder'),
                        textAlign: TextAlign.center,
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
                      children: [
                        const Icon(Icons.mic, size: 14, color: Colors.white),
                        const SizedBox(width: 6),
                        Flexible(
                          child: Text(
                            loc.t('chat.recording'),
                            style: const TextStyle(
                              color: Colors.white,
                              fontSize: 12,
                            ),
                          ),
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
    final yesterday = DateTime(now.year, now.month, now.day - 1);
    final day = DateTime(d.year, d.month, d.day);
    final loc = context.watch<LocalizationService>();
    if (day == today) return loc.t('chat.today');
    if (day == yesterday) return loc.t('chat.yesterday');
    return MaterialLocalizations.of(context).formatCompactDate(d);
  }

  Widget _buildEmptyState() {
    // Kein Platzhalter – der Avatar begrüßt automatisch
    return const SizedBox.shrink();
  }

  Widget _buildMessageBubble(ChatMessage message) {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    final avatarId = _avatarData?.id;
    final delete =
        uid == null ||
            avatarId == null ||
            _deletingMessages.contains(message.messageId)
        ? null
        : (ChatMessage selected) =>
              _deleteMessageById(uid, avatarId, selected.messageId);
    final bubble = message.isUser
        ? UserMessageBubble(
            message: message,
            onIconChanged: _handleIconChanged,
            onDelete: delete,
            isMultiDeleteMode: _isMultiDeleteMode,
            isSelected: _selectedMessageIds.contains(message.messageId),
            onSelectionToggle: _toggleMessageSelection,
            onMultiDeleteStart: _startMultiDeleteMode,
          )
        : AvatarMessageBubble(
            message: message,
            onIconChanged: _handleIconChanged,
            onDelete: delete,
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

  final _deletingMessages = <String>{};
  bool _deletingSelection = false;

  Future<void> _confirmMultiDelete() async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    final avatar = _avatarData?.id;
    if (_deletingSelection || uid == null || avatar == null) return;
    if (_selectedMessageIds.isEmpty) {
      _cancelMultiDelete();
      return;
    }

    final idsToDelete = List<String>.of(_selectedMessageIds);
    setState(() => _deletingSelection = true);
    try {
      // Confirm Dialog
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (context) {
          final loc = context.watch<LocalizationService>();
          return AlertDialog(
            scrollable: true,
            title: Text(
              idsToDelete.length == 1
                  ? loc.t('chat.delete')
                  : loc.t('chat.deleteMany'),
            ),
            content: Text(
              loc.t(
                'chat.deleteWarning',
                params: {'count': '${idsToDelete.length}'},
              ),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(context, false),
                child: Text(loc.t('buttons.cancel')),
              ),
              TextButton(
                onPressed: () => Navigator.pop(context, true),
                style: TextButton.styleFrom(foregroundColor: Colors.red),
                child: Text(loc.t('avatars.details.delete')),
              ),
            ],
          );
        },
      );

      if (confirmed != true || !mounted) return;
      for (final messageId in idsToDelete) {
        if (!await _deleteMessageById(uid, avatar, messageId)) return;
      }
      if (!mounted ||
          FirebaseAuth.instance.currentUser?.uid != uid ||
          _avatarData?.id != avatar)
        return;
      _cancelMultiDelete();

      // Status neu prüfen nach Multi-Delete
      if (_messages.isEmpty) {
        setState(() {
          _historyLoaded = false;
          _hasMoreMessages = true; // Reset
        });
        _loadInitialMessages(); // Neu prüfen ob Messages in Firebase
      }
    } finally {
      if (mounted) setState(() => _deletingSelection = false);
    }
  }

  Future<bool> _deleteMessageById(
    String uid,
    String avatar,
    String messageId,
  ) async {
    bool current() =>
        mounted &&
        FirebaseAuth.instance.currentUser?.uid == uid &&
        _avatarData?.id == avatar;
    if (!current() || !_deletingMessages.add(messageId)) return false;
    final loc = context.read<LocalizationService>();
    setState(() {});
    try {
      final chatId = '${uid}_$avatar';
      await FirebaseFirestore.instance
          .collection('avatarUserChats')
          .doc(chatId)
          .collection('messages')
          .doc(messageId)
          .delete();
      if (!current()) return false;
      _messages.removeWhere((m) => m.messageId == messageId);
      _selectedMessageIds.remove(messageId);
      return true;
    } catch (_) {
      if (current()) _showSystemSnack(loc.t('avatars.details.deleteFailed'));
      return false;
    } finally {
      _deletingMessages.remove(messageId);
      if (mounted) setState(() {});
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

  Widget _buildMultiDeleteBar() {
    final isEmpty = _selectedMessageIds.isEmpty || _deletingSelection;
    final loc = context.watch<LocalizationService>();
    return Container(
      width: double.infinity,
      constraints: const BoxConstraints(minHeight: 48),
      color: Colors.black,
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
      child: Wrap(
        alignment: WrapAlignment.spaceBetween,
        crossAxisAlignment: WrapCrossAlignment.center,
        spacing: 8,
        runSpacing: 4,
        children: [
          // Selection count
          Text(
            loc.t(
              'chat.selected',
              params: {'count': '${_selectedMessageIds.length}'},
            ),
            style: const TextStyle(
              color: Colors.white,
              fontSize: 14,
              fontWeight: FontWeight.w600,
            ),
          ),
          TextButton(
            onPressed: _deletingSelection ? null : _cancelMultiDelete,
            style: TextButton.styleFrom(
              foregroundColor: Colors.grey,
              backgroundColor: Colors.white.withValues(alpha: 0.15),
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
              minimumSize: Size.zero,
              shape: const RoundedRectangleBorder(),
            ),
            child: Text(
              loc.t('buttons.cancel'),
              style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600),
            ),
          ),
          Opacity(
            opacity: isEmpty ? 0.4 : 1.0,
            child: TextButton(
              onPressed: isEmpty ? null : _confirmMultiDelete,
              style: TextButton.styleFrom(
                backgroundColor: Colors.white,
                disabledBackgroundColor: Colors.white,
                padding: const EdgeInsets.symmetric(
                  horizontal: 16,
                  vertical: 8,
                ),
                minimumSize: Size.zero,
                shape: const RoundedRectangleBorder(),
              ),
              child: ShaderMask(
                shaderCallback: (bounds) => const LinearGradient(
                  colors: [Color(0xFFFF2EC8), Color(0xFF8AB4F8)],
                ).createShader(bounds),
                child: Text(
                  loc.t('avatars.details.delete'),
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 14,
                    fontWeight: FontWeight.w600,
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
                                    onTap: _recordingBusy
                                        ? null
                                        : _toggleRecording,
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
          if (_isMultiDeleteMode) _buildMultiDeleteBar(),
        ],
      ),
    );
  }

  Widget _buildMtRoomFooter() {
    final room = LiveKitService().roomName;
    final loc = context.watch<LocalizationService>();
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
                  ? loc.t('chat.voiceOn')
                  : loc.t('chat.voiceOff'),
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
        label: Text(context.watch<LocalizationService>().t('chat.stop')),
      ),
    );
  }

  void _toggleRecording() async {
    if (_recordingBusy || !_heroRouteVisible || !_heroForeground) return;
    setState(() => _recordingBusy = true);
    try {
      if (_isRecording) {
        await _stopRecording();
      } else {
        await _startRecording();
      }
    } finally {
      if (mounted) setState(() => _recordingBusy = false);
    }
  }

  Future<void> _muteRecordingRoom() async {
    final room = _recordingRoom;
    _recordingRoom = null;
    if (room == null) return;
    try {
      await room.localParticipant?.setMicrophoneEnabled(false);
    } catch (_) {
      // A failed mute must not leave the microphone publishing in the room.
      if (identical(room, LiveKitService().room)) {
        await LiveKitService().leave();
      } else {
        try {
          await room.disconnect();
        } catch (_) {
          await room.dispose();
        }
      }
    }
  }

  void _discardRecording({bool disposing = false}) {
    if (!_isRecording && !_recordingBusy) return;
    ++_recordingEpoch;
    final needsStop = _isRecording && !_recordingBusy;
    _isRecording = false;
    if (!needsStop) return;
    if (!disposing) setState(() => _recordingBusy = true);
    unawaited(_cancelCapture(disposing));
  }

  Future<void> _cancelCapture(bool disposing) async {
    try {
      if (kIsWeb) {
        await WebAudioRecorder.stop();
      } else {
        _ampSub?.cancel();
        final muted = _muteRecordingRoom();
        try {
          await _recorder.cancel();
        } finally {
          await muted;
        }
      }
    } catch (_) {
      // The platform may already have released the input on backgrounding.
    } finally {
      await _removeSegment();
      if (!disposing && mounted) setState(() => _recordingBusy = false);
    }
  }

  Future<void> _startRecording() async {
    final login = currentOwnerLogin();
    if (login == null) return;
    final loc = context.read<LocalizationService>();
    _recordingLogin = login;
    final generation = _chatGeneration, epoch = _recordingEpoch;
    bool active() =>
        mounted &&
        _heroForeground &&
        _heroRouteVisible &&
        currentOwnerLogin() == login &&
        generation == _chatGeneration &&
        epoch == _recordingEpoch;
    if (kIsWeb) {
      // Web: nutze WebAudioRecorder
      if (!WebAudioRecorder.isSupported) {
        _showSystemSnack(loc.t('chat.noRecorder'));
        return;
      }
      try {
        final started = await WebAudioRecorder.start();
        if (!active()) {
          if (started) await WebAudioRecorder.stop();
          return;
        }
        if (!started) {
          _showSystemSnack(loc.t('chat.micFailed'));
          return;
        }
        if (mounted) setState(() => _isRecording = true);
        debugPrint('🎤 Web STT Recording gestartet');
      } catch (_) {
        if (active()) _showSystemSnack(loc.t('chat.micFailed'));
      }
      return;
    }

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
        if (active()) _showSystemSnack(loc.t('chat.micPermission'));
        return;
      }

      if (!active()) return;
      final room = LiveKitService().room;
      if (room != null && LiveKitService().connected.value) {
        _recordingRoom = room;
        await room.localParticipant?.setMicrophoneEnabled(true);
        if (!active() || !identical(room, LiveKitService().room)) {
          await _muteRecordingRoom();
          return;
        }
      }

      _silenceMs = 0;
      await _startNewSegment();
      if (!active()) {
        await _muteRecordingRoom();
        await _recorder.cancel();
        return;
      }
      setState(() => _isRecording = true);
    } catch (_) {
      await _muteRecordingRoom();
      if (active()) _showSystemSnack(loc.t('chat.micFailed'));
    } finally {
      if (!_isRecording) await _removeSegment();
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

    _lastRecordingPath = path;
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
          final epoch = _recordingEpoch, login = _recordingLogin;
          bool current() =>
              mounted &&
              _isRecording &&
              epoch == _recordingEpoch &&
              login != null &&
              currentOwnerLogin() == login;
          final txt = await _transcribeWithWhisper(
            File(_normalizeFilePath(segPath)),
            current,
          );
          if (current() && txt != null && txt.trim().isNotEmpty) {
            _messageController.text = txt.trim();
            await _sendMessage();
          }
        }
      } catch (_) {
        // Keep the remaining session available for the next segment.
      } finally {
        await _removeSegment();
      }
      _segmentClosing = false;
      if (_isRecording && !_sttBusy) {
        _silenceMs = 0;
        await _startNewSegment();
      }
    }
  }

  Future<void> _stopRecording() async {
    final epoch = _recordingEpoch, generation = _chatGeneration;
    final loc = context.read<LocalizationService>();
    final draft = _messageController.text;
    final login = _recordingLogin;
    bool current() =>
        mounted &&
        _heroRouteVisible &&
        epoch == _recordingEpoch &&
        generation == _chatGeneration &&
        login != null &&
        login == currentOwnerLogin();
    Future<void> deliver(String? text) async {
      if (!current() ||
          !_heroForeground ||
          _messageController.text != draft ||
          text == null ||
          text.trim().isEmpty) {
        return;
      }
      final transcript = text.trim();
      _messageController.text = transcript;
      _showSystemSnack(loc.t('chat.recognized', params: {'text': transcript}));
      await Future.delayed(const Duration(milliseconds: 300));
      if (current() &&
          _heroForeground &&
          _messageController.text == transcript) {
        await _sendMessage();
      }
    }

    try {
      if (kIsWeb) {
        final bytes = await WebAudioRecorder.stop();
        if (!current()) return;
        setState(() => _isRecording = false);
        if (bytes != null) {
          await deliver(await _stt.transcribeWebBlob(bytes, current: current));
        }
        return;
      }
      _ampSub?.cancel();
      final muted = _muteRecordingRoom();
      final String? path;
      try {
        path = await _recorder.stop();
      } finally {
        await muted;
      }
      if (!current()) return;
      setState(() => _isRecording = false);

      final filePath = path ?? _lastRecordingPath;
      if (filePath == null || filePath.isEmpty) {
        _showSystemSnack(loc.t('chat.noRecording'));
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
        if (current()) _showSystemSnack(loc.t('chat.noRecording'));
        return;
      }
      final meta = await f.stat();
      if (!current()) return;
      if (meta.size < 4000) _showSystemSnack(loc.t('chat.quiet'));
      await deliver(await _transcribeWithWhisper(f, current));
      _segmentStartAt = null;
      _silenceMs = 0;
    } catch (_) {
      if (current()) {
        await _cancelCapture(false);
        if (!current()) return;
        setState(() => _isRecording = false);
        _showSystemSnack(loc.t('chat.stopFailed'));
      }
    } finally {
      if (mounted && _isRecording) setState(() => _isRecording = false);
      await _removeSegment();
    }
  }

  // Only remove the temporary path allocated by this recorder.
  Future<void> _removeSegment() async {
    final path = _lastRecordingPath;
    _lastRecordingPath = null;
    if (path == null || kIsWeb) return;
    try {
      final file = File(path);
      if (await file.exists()) await file.delete();
    } on FileSystemException {
      // The OS or recorder may already have removed the temporary file.
    }
  }

  SttService get _stt =>
      SttService(widget.avatarId ?? '', widget.circleId, widget.revision);

  Future<String?> _transcribeWithWhisper(
    File audioFile,
    bool Function() current,
  ) async {
    _sttBusy = true;
    try {
      return await _stt.transcribeFile(audioFile, current: current);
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
    final login = currentOwnerLogin();
    final avatar = _avatarData?.id;
    if (text.isEmpty ||
        login == null ||
        avatar == null ||
        widget.answers >= 5 ||
        (widget.fromFeed && !_avatarData!.offersPrivateChat) ||
        _sendingTurn ||
        _isGreetingInProgress) {
      return;
    }
    setState(() => _sendingTurn = true);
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

      bool current() =>
          mounted && currentOwnerLogin() == login && _avatarData?.id == avatar;
      if (!current()) return;
      final db = FirebaseFirestore.instance;
      final pending = await _retryTurns.reserve(
        project: db.app.options.projectId,
        uid: login.uid,
        login: login.login,
        avatar: avatar,
        circle: widget.circleId,
        revision: widget.revision,
        text: text,
        current: current,
        create: () => db.collection('avatarUserChats').doc().id,
      );
      if (pending == null || !current()) return;
      if (_messageController.text == raw) _messageController.clear();
      await _addMessage(text, true, id: 'u-${pending.id}', skipPersist: true);
      await _chatWithBackend(text, pending, login, avatar);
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
            if (mounted) {
              _showSystemSnack(
                context.read<LocalizationService>().t('chat.noVoiceCredits'),
              );
            }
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
        await _lipsync.speak(text, _cachedVoiceId!, _speechContext());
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
      final payload = <String, dynamic>{..._speechContext(), 'text': text};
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
    String turnId,
    bool Function() current,
  ) async {
    if (!current()) return;
    final Uint8List bytes;
    if (encoded != null) {
      bytes = base64Decode(encoded);
      if (bytes.isEmpty) throw const FormatException('Missing speech audio');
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
              ..._speechContext(turnId),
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
      if (!current()) return;
      bytes = replyAudioBytes(response);
    }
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

  @override
  void didUpdateWidget(_AccountChat oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.answers < 5 && widget.answers == 5) {
      unawaited(_recoverFinalReply());
    }
  }

  Future<void> _recoverFinalReply() async {
    final failed = _failedTurn;
    final avatar = _avatarData?.id;
    if (failed == null || avatar == null || _retryTurns.readingFinal) return;
    bool current() =>
        mounted &&
        _failedTurn == failed &&
        currentOwnerLogin() == failed.login &&
        _avatarData?.id == avatar &&
        widget.answers == 5;
    if (!current()) return;
    try {
      final result = _retryTurns.recoverFinal(
        answers: widget.answers,
        turn: failed.turn,
        current: current,
        read: (id) async {
          final message = await FirebaseFirestore.instance
              .collection('avatarUserChats')
              .doc('${failed.login.uid}_$avatar')
              .collection('messages')
              .doc(id)
              .get(const GetOptions(source: Source.server))
              .timeout(const Duration(seconds: 10));
          return message.data()?['content'] as String?;
        },
      );
      setState(() {});
      final answer = await result;
      if (!current()) return;
      if (answer != null) {
        setState(() => _failedTurn = null);
        await _addMessage(
          answer,
          false,
          id: 'a-${failed.turn.id}',
          skipPersist: true,
        );
        return;
      }
    } catch (_) {
      // The confirmed count remains authoritative while offline.
    }
    if (mounted && current()) {
      setState(() {});
      _showSystemSnack(
        context.read<LocalizationService>().t('chat.replyUnavailable'),
      );
    }
  }

  Future<void> _chatWithBackend(
    String userText,
    PendingChatTurn turn,
    OwnerLogin login,
    String avatarId,
  ) async {
    final turnId = turn.id;
    final uid = login.uid;
    // The widget is keyed by account, avatar, circle and revision. A profile
    // refresh can hide it briefly without ending that conversation.
    bool sameChat() =>
        mounted &&
        !_privateDenied &&
        currentOwnerLogin() == login &&
        widget.avatarId == avatarId;
    bool current() => sameChat() && _avatarData?.id == avatarId;
    void retainPending() {
      if (!sameChat() || !_retryTurns.contains(turnId)) return;
      _failedTurn = (turn: turn, login: login);
      if (widget.answers < 5 && _messageController.text.isEmpty) {
        _messageController.text = userText;
      }
    }

    if (!current()) {
      retainPending();
      return;
    }
    final loc = context.read<LocalizationService>();
    setState(() {
      _failedTurn = null;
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
              headers: headers,
            )
          : null;
      final res = await submitAvatarChatTurn(
        onRemoved: turn.acknowledge,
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
                    'request_audio':
                        _isTtsEnabled() && _lipsync.visemeStream == null,
                    'circle_id': widget.circleId,
                    'revision': widget.revision,
                    'message': userText,
                    'target_language': replyLang,
                  }
                : {
                    'userId': uid,
                    'avatarId': avatarId,
                    'turnId': turnId,
                    'circleId': widget.circleId,
                    'revision': widget.revision,
                    'message': userText,
                    if (_isTtsEnabled() && _lipsync.visemeStream == null)
                      'room': LiveKitService().roomName,
                  },
          ),
        ),
      );
      if (!current()) return;
      final answer = (res['answer'] as String).trim();
      // Add the confirmed reply synchronously before waiting for local cleanup.
      final displayed = _addMessage(
        answer,
        false,
        id: 'a-$turnId',
        skipPersist: true,
      );
      await turn.acknowledge();
      await displayed;
      if (!current()) return;
      if (_agentAdsEnabled) setState(() => _answeredAdTurn = turnId);
      if (gravity != null) setState(() => _gravityAd = gravity);
      try {
        await playAvatarReply(
          enabled: _isTtsEnabled,
          current: current,
          serverConfirmed:
              res['speakTriggered'] == true ||
              res['speechStatus'] == 'accepted',
          deliveryUnknown: res['speechStatus'] == 'unknown',
          reportUnconfirmed: () =>
              _showSystemSnack(loc.t('chat.audioUnconfirmed')),
          stream:
              res['tts_audio_b64'] == null &&
                  _lipsync.visemeStream != null &&
                  (_cachedVoiceId?.isNotEmpty ?? false)
              ? () => _lipsync.speak(
                  answer,
                  _cachedVoiceId!,
                  _speechContext(turnId),
                )
              : null,
          audio: () => _playReplyAudio(
            answer,
            res['tts_audio_b64'] as String?,
            uid,
            avatarId,
            turnId,
            () => current() && _isTtsEnabled(),
          ),
        );
      } catch (_) {
        if (current() && _isTtsEnabled()) {
          _showSystemSnack(loc.t('moments.playbackFailed'));
        }
      }
    } catch (e) {
      if (current()) {
        if (_retryTurns.contains(turnId)) {
          retainPending();
          if (widget.answers == 5) {
            await _recoverFinalReply();
            return;
          }
        }
        if (e is ChatTurnRemoved && _messageController.text.isEmpty) {
          _messageController.text = userText;
        }
        debugPrint('Avatar chat request failed: ${e.runtimeType}');
        _showSystemSnack(
          loc.t(
            e is TimeoutException
                ? 'training.pending'
                : 'chat.replyUnavailable',
          ),
        );
        setState(() => _isProcessingResponse = false);
      }
    } finally {
      if (!current()) retainPending();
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
    } catch (_) {
      if (mounted) {
        _showSystemSnack(
          context.read<LocalizationService>().t('moments.playbackFailed'),
        );
      }
    }
  }

  Future<void> _stopPlayback() async {
    if (!_player.playing && !_isStoppingPlayback) return;
    setState(() => _isStoppingPlayback = true);
    try {
      await _player.stop();
    } catch (_) {
      if (mounted) {
        _showSystemSnack(
          context.read<LocalizationService>().t('chat.stopPlaybackFailed'),
        );
      }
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
    final loc = context.read<LocalizationService>();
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
            _showSystemSnack(loc.t('avatars.details.saveFailed'));
          }
          return;
        }
        if (!showedPending && mounted) {
          _showSystemSnack(loc.t('avatars.details.savingData'));
          showedPending = true;
        }
        await Future<void>.delayed(const Duration(seconds: 2));
      }
    } catch (_) {
      if (current()) _showSystemSnack(loc.t('avatars.details.saveFailed'));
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
    int generation,
  ) async {
    try {
      debugPrint('📦 Preloading Chunk2, Chunk3, idle.mp4 parallel...');

      // Parallel laden (non-blocking!)
      final results = await Future.wait([
        _loadChunk(chunk2Url, 2),
        _loadChunk(chunk3Url, 3),
        _loadIdleLoop(idleUrl),
      ]);

      if (!mounted || generation != _videoGeneration) {
        for (final controller in results) {
          controller?.dispose();
        }
        return;
      }
      _chunk2Controller = results[0];
      _chunk3Controller = results[1];
      _idleController = results[2];

      debugPrint(
        '✅ Preload fertig: Chunk2=${_chunk2Controller != null ? "OK" : "FAIL"}, Chunk3=${_chunk3Controller != null ? "OK" : "FAIL"}, idle=${_idleController != null ? "OK (init=${_idleController!.value.isInitialized})" : "FAIL"}',
      );
    } catch (e) {
      debugPrint('⚠️ Preload Error: ${e.runtimeType}');
    } finally {
      if (mounted && generation == _videoGeneration) {
        _loadingChunks = false;
        if (_waitingForIdle) _playIdleLoop();
      }
    }
  }

  Future<VideoPlayerController?> _loadChunk(String url, int chunkNum) async {
    VideoPlayerController? ctrl;
    try {
      ctrl = VideoPlayerController.networkUrl(Uri.parse(url));
      await ctrl.initialize();
      debugPrint('✅ Chunk$chunkNum preloaded');
      return ctrl;
    } catch (e) {
      debugPrint('⚠️ Chunk$chunkNum load failed: ${e.runtimeType}');
      await ctrl?.dispose();
      return null;
    }
  }

  Future<VideoPlayerController?> _loadIdleLoop(String url) async {
    VideoPlayerController? ctrl;
    try {
      ctrl = VideoPlayerController.networkUrl(Uri.parse(url));
      await ctrl.initialize();
      await ctrl.setLooping(true);
      debugPrint('✅ idle.mp4 (10s Loop) preloaded');
      return ctrl;
    } catch (e) {
      debugPrint('⚠️ idle.mp4 load failed: ${e.runtimeType}');
      await ctrl?.dispose();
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
    if (!mounted || _liveSources == null) return;
    _waitingForIdle = _loadingChunks;
    if (_waitingForIdle) return;
    debugPrint(
      '🔧 _playIdleLoop called: _idleController=${_idleController != null ? "EXISTS" : "NULL"}, init=${_idleController?.value.isInitialized ?? false}',
    );
    if (_idleController == null || !_idleController!.value.isInitialized) {
      _releaseLiveVideos();
      setState(() {
        _liveAvatarEnabled = false;
        _hasIdleDynamics = false;
      });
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
    if (state == AppLifecycleState.hidden ||
        state == AppLifecycleState.paused ||
        state == AppLifecycleState.detached) {
      _discardRecording();
    }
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
    // Audio/Player stoppen (ohne setState!)
    try {
      _player.stop();
    } catch (_) {}
    _player.dispose();
    _messageController.dispose();
    _messageFocus.dispose();
    _scrollController.dispose();
    _ampSub?.cancel();
    _discardRecording(disposing: true);
    _recorder.dispose();
    // Live Avatar aufräumen (inkl. Chunks!)
    _releaseLiveVideos();
    _publisherIdleTimer?.cancel();
    // Hero Chat Timer aufräumen
    for (var timer in _deleteTimers.values) {
      timer.cancel();
    }
    _deleteTimers.clear();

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

  void _initTimeline() {
    final avatar = _avatarData;
    if (avatar == null || !mounted) return;
    if (!_sharedBackdrop || _heroRouteVisible) _chatStopwatch.start();
    setState(() => _playlistView = AvatarTimelineView(avatar.id));
  }

  Future<void> _openPlaylistOffer(TimelineMediaOffer offer) async {
    final login = currentOwnerLogin();
    final purchase = await _showChatOfferDialog<bool>(
      builder: (ctx) => TimelineMediaOverlay(
        media: offer.media,
        occurrence: offer.occurrence,
        isPurchased: false,
        avatarId: offer.avatarId,
        onPurchase: () => Navigator.pop(ctx, true),
      ),
    );
    if (purchase == true &&
        mounted &&
        login != null &&
        login == currentOwnerLogin()) {
      await _showChatOfferDialog<void>(
        builder: (ctx) => _TimelinePurchaseDialog(
          login: login,
          media: offer.media,
          occurrence: offer.occurrence,
          price: offer.price,
          isFree: offer.price == 0,
        ),
      );
    }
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
}

// ═══════════════════════════════════════════════════════════════════════════
// TIMELINE PURCHASE DIALOG
// ═══════════════════════════════════════════════════════════════════════════

class _TimelinePurchaseDialog extends StatefulWidget {
  final OwnerLogin login;
  final AvatarMedia media;
  final Map<String, dynamic>? occurrence;
  final double price;
  final bool isFree;

  const _TimelinePurchaseDialog({
    required this.login,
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
      widget.occurrence?['previewOnly'] != true &&
      widget.occurrence?['bundleOnly'] != true &&
      (widget.isFree || widget.occurrence?['sellerReady'] == true);
  bool get _cardReady =>
      widget.occurrence?['cardSellerReady'] != false &&
      mediaCardAvailable(
        widget.price,
        widget.media.currency,
        licensedMusic: _licensedMusic,
      );
  bool get _licensedMusic => requiresLicensedCardPayment(widget.occurrence);

  @override
  void initState() {
    super.initState();
    if (!widget.isFree && _cardReady) {
      _paymentMethod = 'stripe';
    }
  }

  bool get _sameBuyer => mounted && currentOwnerLogin() == widget.login;

  Future<void> _handlePurchase() async {
    if (_isProcessing ||
        !_sameBuyer ||
        !_sellerReady ||
        (_paymentMethod == 'stripe' && !_cardReady)) {
      return;
    }
    final uid = widget.login.uid;
    final loc = context.read<LocalizationService>();
    void showFailure(String message) {
      if (!_sameBuyer) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(message)));
    }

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
        if (checkout == null || !_sameBuyer) return;
        final checkoutUrl = checkout.url;
        if (checkoutUrl != null) {
          if (!await launchUrl(
            Uri.parse(checkoutUrl),
            mode: LaunchMode.platformDefault,
            webOnlyWindowName: '_self',
          )) {
            showFailure(loc.t('chat.unavailablePurchase'));
            return;
          }
          if (mounted && _sameBuyer) Navigator.pop(context);
          return;
        }
        final receipt = await _purchaseService.claimStripeReceipt(
          uid,
          checkout.sessionId,
          current: () => _sameBuyer,
        );
        if (!_sameBuyer || receipt == null) {
          return;
        }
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
      if (!mounted || !_sameBuyer) return;
      if (url == null) {
        showFailure(loc.t('media.purchaseFailed'));
        return;
      }
      final navigator = Navigator.of(context);
      final host = navigator.overlay!.context;
      navigator.pop();
      if (!host.mounted) return;
      await showPurchaseSuccessDialog(
        context: host,
        buyer: widget.login,
        data: PurchaseSuccessData(
          mediaName:
              widget.media.originalFileName ?? loc.t('transactions.media'),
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
      final message = mediaPurchaseError(error, loc);
      showFailure(
        message == error.toString() ? loc.t('media.purchaseFailed') : message,
      );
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
    final loc = context.watch<LocalizationService>();
    final fileName =
        widget.media.originalFileName ?? loc.t('campaignShop.audio');
    final currency = widget.media.currency;
    final cardMinimum = _licensedMusic && mediaCurrencyCode(currency) == 'eur'
        ? 0.5
        : 2.0;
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
                ? loc.t('campaignShop.free').toUpperCase()
                : localizedMediaAmount(widget.price, currency, loc),
            style: TextStyle(
              color: Colors.white.withValues(alpha: 0.7),
              fontSize: 14,
              fontWeight: FontWeight.w500,
            ),
            textAlign: TextAlign.center,
          ),

          const SizedBox(height: 8),
          Text(
            loc.t('chat.savedToMoments'),
            style: TextStyle(
              color: Colors.white.withValues(alpha: 0.6),
              fontSize: 12,
            ),
            textAlign: TextAlign.center,
          ),

          if (widget.occurrence?['musicTdmReserved'] == true)
            SelectableText(
              "${loc.t('campaignShop.musicTdm')} · kontakt@gema.de",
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
              loc.t('campaignShop.paymentMethod'),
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
              title: loc.t('media.payCredits'),
              subtitle: widget.media.priceInCredits == null
                  ? loc.t('media.noCreditPrice')
                  : '${widget.media.priceInCredits} ${loc.t('campaignShop.creditUnit')}',
              enabled: !_licensedMusic && widget.media.priceInCredits != null,
            ),

            const SizedBox(height: 8),

            // Stripe Option
            _buildPaymentMethodTile(
              method: 'stripe',
              icon: Icons.credit_card,
              title: "${loc.t('media.payCard')} (Stripe)",
              subtitle: loc.t(
                'chat.cardMinimum',
                params: {
                  'amount': localizedMediaAmount(cardMinimum, currency, loc),
                },
              ),
              enabled: _cardReady,
            ),
          ],
        ],
      ),
      actions: [
        Wrap(
          alignment: WrapAlignment.spaceBetween,
          crossAxisAlignment: WrapCrossAlignment.center,
          spacing: 8,
          children: [
            IconButton(
              icon: const Icon(Icons.close, color: Colors.white, size: 24),
              tooltip: loc.t('campaignShop.close'),
              onPressed: _isProcessing ? null : () => Navigator.pop(context),
            ),
            if (!_sellerReady)
              Padding(
                padding: const EdgeInsets.only(right: 8),
                child: Text(
                  loc.t('chat.unavailablePurchase'),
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
                        widget.isFree
                            ? loc.t('fan.accept')
                            : loc.t('campaignShop.buy'),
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
      scrollable: true,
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
                      context.watch<LocalizationService>().t('chat.media.show'),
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
                      context.watch<LocalizationService>().t(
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
            child: Text(
              context.watch<LocalizationService>().t('chat.blurred'),
              style: const TextStyle(color: Colors.white70),
              textAlign: TextAlign.center,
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
    final loc = context.watch<LocalizationService>();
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
    return Focus(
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
              ? loc.t('chat.introducing')
              : state._isProcessingResponse
              ? loc.t('chat.reading')
              : loc.t('chat.enter'),
          hintMaxLines: 3,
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
