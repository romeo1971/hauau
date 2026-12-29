import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_dotenv/flutter_dotenv.dart';
import 'package:livekit_client/livekit_client.dart' as lk;

/// LiveKit‑Service mit Feature‑Gate.
/// Only a confirmed connection can be used to start a publisher.
class LiveKitService {
  static final LiveKitService _instance = LiveKitService._internal();
  factory LiveKitService() => _instance;
  LiveKitService._internal() : _testRoom = null;
  @visibleForTesting
  LiveKitService.testing(lk.Room Function() createRoom)
    : _testRoom = createRoom;
  final lk.Room Function()? _testRoom;

  final ValueNotifier<bool> connected = ValueNotifier<bool>(false);
  // Verbindungsstatus für UI (idle/connecting/connected/reconnecting/disconnected/ended)
  final ValueNotifier<String> connectionStatus = ValueNotifier<String>('idle');
  final StreamController<lk.RoomEvent> _events = StreamController.broadcast();

  lk.Room? _room;
  lk.EventsListener<lk.RoomEvent>? _listener;
  String? _roomName;
  int _session = 0;
  Timer? _retry;

  // Beobachtbarer Remote-Video-Track (für Rendering)
  final ValueNotifier<lk.VideoTrack?> remoteVideo =
      ValueNotifier<lk.VideoTrack?>(null);

  // Voice Activity Detection: Audio Level State
  final ValueNotifier<bool> isSpeaking = ValueNotifier<bool>(false);
  final ValueNotifier<double> audioLevel = ValueNotifier<double>(0.0);
  Timer? _vadTimer;

  bool get isConnected => connected.value;
  String? get roomName => _roomName;
  Stream<lk.RoomEvent> get events => _events.stream;
  lk.Room? get room => isConnected ? _room : null;

  bool get _enabled => (dotenv.env['LIVEKIT_ENABLED'] ?? '').trim() == '1';
  String get _lkUrl => (dotenv.env['LIVEKIT_URL'] ?? '').trim();

  Future<bool> join({
    required String room,
    required String token,
    String? urlOverride,
    bool Function()? authorized,
  }) async {
    final session = ++_session;
    _retry?.cancel();
    _roomName = room;
    connectionStatus.value = 'connecting';
    await _release();
    if (session != _session) return false;
    final test = _testRoom != null;
    final url = urlOverride?.trim() ?? '';
    final server = url.isNotEmpty
        ? url
        : test
        ? ''
        : _lkUrl;
    if ((!test && !_enabled) ||
        server.isEmpty ||
        room.isEmpty ||
        token.trim().isEmpty) {
      _end(session);
      return false;
    }

    // Keep retries tied to the exact server and short-lived ticket issued
    // for this room. No ticket is persisted or shared with a later login.
    bool current() => session == _session && (authorized?.call() ?? true);
    Future<bool> connect(int retry) async {
      if (!current()) {
        _end(session);
        return false;
      }
      final joined = await _connect(session, server, token, current, () {
        if (!current()) {
          _end(session);
          return;
        }
        connectionStatus.value = 'reconnecting';
        _retry = Timer(const Duration(milliseconds: 500), () => connect(1));
      });
      if (joined) return true;
      if (!current() || retry == 0 || retry >= 3) {
        _end(session);
        return false;
      }
      if (retry < 0) {
        await Future<void>.delayed(const Duration(seconds: 2));
        return connect(0);
      }
      _retry = Timer(
        Duration(milliseconds: 500 * (1 << retry)),
        () => connect(retry + 1),
      );
      return false;
    }

    // Two initial attempts. A later disconnect begins a fresh bounded
    // sequence of reconnects at 500 ms, 1 s and 2 s.
    return connect(-1);
  }

  void _end(int session) {
    if (session != _session) return;
    _roomName = null;
    connected.value = false;
    connectionStatus.value = 'disconnected';
  }

  Future<bool> _connect(
    int session,
    String server,
    String token,
    bool Function() current,
    VoidCallback disconnected,
  ) async {
    lk.Room? candidate;
    try {
      final next = candidate =
          _testRoom?.call() ??
          lk.Room(
            roomOptions: const lk.RoomOptions(
              adaptiveStream: true,
              dynacast: true,
              defaultAudioPublishOptions: lk.AudioPublishOptions(dtx: true),
              defaultVideoPublishOptions: lk.VideoPublishOptions(
                simulcast: true,
              ),
            ),
          );
      _room = next;
      bool active() => session == _session && identical(_room, next);
      var lost = false;
      final listener = _listener = next.createListener();
      listener.on<lk.RoomEvent>((event) {
        if (active()) _events.add(event);
      });
      listener.on<lk.TrackSubscribedEvent>((event) {
        final track = event.track;
        if (active() && track is lk.RemoteVideoTrack) remoteVideo.value = track;
      });
      listener.on<lk.TrackUnsubscribedEvent>((event) {
        if (active() && remoteVideo.value == event.track) {
          remoteVideo.value = null;
        }
      });
      listener.on<lk.ParticipantDisconnectedEvent>((event) {
        if (active()) remoteVideo.value = null;
      });
      listener.on<lk.RoomDisconnectedEvent>((event) {
        if (!active()) return;
        lost = true;
        if (!isConnected) return;
        unawaited(_release());
        disconnected();
      });
      await next
          .connect(
            server,
            token,
            connectOptions: const lk.ConnectOptions(autoSubscribe: true),
          )
          .timeout(const Duration(seconds: 8));
      if (!active()) return false;
      if (!lost && current()) {
        await next.localParticipant
            ?.setMicrophoneEnabled(false)
            .timeout(const Duration(seconds: 3));
      }
      if (!active()) return false;
      if (lost || !current()) {
        await _release();
        return false;
      }
      connectionStatus.value = 'connected';
      connected.value = true;
      return active() && current();
    } catch (error) {
      debugPrint('LiveKit connection failed (${error.runtimeType})');
      if (session == _session && identical(candidate, _room)) await _release();
      return false;
    }
  }

  Future<void> _release() async {
    final previous = _room;
    final listener = _listener;
    _room = null;
    _listener = null;
    connected.value = false;
    remoteVideo.value = null;
    try {
      await listener?.dispose();
    } catch (_) {}
    try {
      await previous?.disconnect().timeout(const Duration(seconds: 2));
    } catch (_) {}
    try {
      await previous?.dispose().timeout(const Duration(seconds: 2));
    } catch (_) {}
  }

  Future<void> leave() async {
    ++_session;
    _retry?.cancel();
    _retry = null;
    _roomName = null;
    connectionStatus.value = 'ended';
    await _release();
  }

  // Voice Activity Detection DEAKTIVIERT - nur manuelles Mikrofon
  //
  // /// Setup Audio Level Monitoring for Voice Activity Detection
  // void _setupAudioLevelMonitoring(lk.Room room) {
  //   _vadTimer?.cancel();
  //
  //   // Monitor local participant audio level stream für Voice Activity Detection
  //   // VAD threshold: -40dB, silence timeout: 3s wie bithumanProd
  //   const vadThreshold = 0.01; // ~-40dB in linear scale (0.0-1.0)
  //   const silenceTimeout = Duration(seconds: 3);
  //   DateTime? lastSpeechTime;
  //
  //   _vadTimer = Timer.periodic(const Duration(milliseconds: 200), (timer) {
  //     final localParticipant = room.localParticipant;
  //     if (localParticipant == null) {
  //       isSpeaking.value = false;
  //       return;
  //     }
  //
  //     // Check if microphone is enabled
  //     final isMicEnabled = localParticipant.isMicrophoneEnabled();
  //     if (!isMicEnabled) {
  //       isSpeaking.value = false;
  //       audioLevel.value = 0.0;
  //       return;
  //     }
  //
  //     // Get audio level from participant (0.0-1.0)
  //     // LiveKit Participant hat audioLevel Property das automatisch gemessen wird
  //     final level = localParticipant.audioLevel;
  //     audioLevel.value = level;
  //
  //     // Voice Activity Detection mit threshold
  //     if (level > vadThreshold) {
  //       isSpeaking.value = true;
  //       lastSpeechTime = DateTime.now();
  //     } else {
  //       // Silence timeout: wenn 3s keine Sprache -> isSpeaking = false
  //       if (lastSpeechTime != null) {
  //         final silenceDuration = DateTime.now().difference(lastSpeechTime!);
  //         if (silenceDuration > silenceTimeout) {
  //           isSpeaking.value = false;
  //         }
  //         // Während Silence Timeout noch speaking = true
  //       } else {
  //         isSpeaking.value = false;
  //       }
  //     }
  //   });
  // }

  Future<void> dispose() async {
    await leave();
    await _events.close();
    _vadTimer?.cancel();
    connected.dispose();
    connectionStatus.dispose();
    remoteVideo.dispose();
    isSpeaking.dispose();
    audioLevel.dispose();
  }
}
