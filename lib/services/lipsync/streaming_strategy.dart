import 'dart:async';
import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:just_audio/just_audio.dart';
import 'package:audio_session/audio_session.dart';
import 'package:web_socket_channel/web_socket_channel.dart';
import 'lipsync_strategy.dart';
import '../firebase_http_headers.dart';
import 'package:sunriza26/config.dart';
import 'package:sunriza26/services/env_service.dart';
import 'package:http/http.dart' as http;
import 'package:sunriza26/services/livekit_service.dart';

/// MP3 Stream Audio Source für just_audio
/// Spielt ersten Chunk SOFORT, weitere Chunks werden nachgestreamt
class StreamingMp3Source extends StreamAudioSource {
  final StreamController<List<int>> _controller =
      StreamController<List<int>>.broadcast();
  final List<List<int>> _buffer = [];
  bool _disposed = false;

  void addChunk(List<int> bytes) {
    if (_disposed) return;
    _buffer.add(bytes);
    if (!_controller.isClosed) {
      _controller.add(bytes);
    }
  }

  void complete() {
    if (_disposed) return;
    if (!_controller.isClosed) {
      _controller.close();
    }
  }

  void dispose() {
    _disposed = true;
    if (!_controller.isClosed) {
      _controller.close();
    }
  }

  @override
  Future<StreamAudioResponse> request([int? start, int? end]) async {
    if (_disposed) {
      // Wenn disposed, leeren Stream zurückgeben (verhindert Null-Check Crash)
      return StreamAudioResponse(
        sourceLength: 0,
        contentLength: 0,
        contentType: 'audio/mpeg',
        stream: Stream.empty(),
        offset: 0,
        rangeRequestsSupported: false,
      );
    }

    final controller = StreamController<List<int>>();

    // Bereits gepufferte Daten SOFORT senden
    for (final chunk in _buffer) {
      if (!controller.isClosed && !_disposed) {
        controller.add(chunk);
      }
    }

    // Neue Chunks weiterleiten
    final sub = _controller.stream.listen(
      (data) {
        if (!controller.isClosed && !_disposed) {
          controller.add(data);
        }
      },
      onDone: () {
        if (!controller.isClosed) {
          controller.close();
        }
      },
    );

    controller.onCancel = () => sub.cancel();

    // just_audio crasht bei sourceLength == null auf einigen Plattformen
    // → 0 verwenden (unbekannt), Content-Length weiterhin null (chunked)
    return StreamAudioResponse(
      sourceLength: 0,
      contentLength: null, // verhindert Content-Length-Mismatch
      contentType: 'audio/mpeg',
      stream: controller.stream,
      offset: start ?? 0,
      rangeRequestsSupported: false,
    );
  }
}

/// Streaming Strategy (WebSocket-basiert)
/// ECHTES STREAMING: Spielt ersten Chunk nach ~200ms!
class StreamingStrategy implements LipsyncStrategy {
  final String _orchestratorUrl;
  WebSocketChannel? _channel;
  StreamSubscription? _channelSubscription;
  AudioPlayer? _audioPlayer;
  bool _disposed = false;
  StreamingMp3Source? _currentSource;
  int _chunkCount = 0;
  bool _playbackStarted = false;
  int _bytesAccumulated = 0;
  int _activeSeq = 0;
  final bool _clientPlaysAudio =
      true; // Sofortiges Client‑Audio aktiv (parallel zu LiveKit)

  final StreamController<VisemeEvent> _visemeController =
      StreamController<VisemeEvent>.broadcast();
  final StreamController<PcmChunkEvent> _pcmController =
      StreamController<PcmChunkEvent>.broadcast();

  @override
  Stream<VisemeEvent> get visemeStream => _visemeController.stream;
  @override
  Stream<PcmChunkEvent> get pcmStream => _pcmController.stream;

  @override
  void Function(bool isPlaying)? onPlaybackStateChanged;

  StreamingStrategy({required String orchestratorUrl})
    : _orchestratorUrl = orchestratorUrl {
    // LAZY: Connection erst beim ersten speak() (spart Ressourcen!)
  }

  void _connect(int seq) {
    _audioPlayer ??= AudioPlayer();
    _currentSource = StreamingMp3Source();

    try {
      final uri = Uri.parse(_orchestratorUrl);
      final channel = WebSocketChannel.connect(uri);
      _channel = channel;
      bool current() => seq == _activeSeq && identical(_channel, channel);
      _channelSubscription = channel.stream.listen(
        (message) {
          if (!current()) return;
          debugPrint('📩 WS msg (${message.toString().length} chars)');
          try {
            final data = jsonDecode(message);
            debugPrint('📩 Type: ${data['type']}');
            switch (data['type']) {
              case 'audio':
                _handleAudio(data);
                break;
              case 'viseme':
                _handleViseme(data);
                break;
              case 'pcm':
                _handlePcm(data);
                break;
              case 'done':
                _handleDone();
                break;
              case 'error':
                _abortPlayback();
                break;
            }
          } catch (e) {
            // ignore: avoid_print
            debugPrint('Ungültige Lipsync-Antwort');
          }
        },
        onDone: () {
          if (current()) _abortPlayback();
        },
        onError: (e) {
          if (current()) _abortPlayback();
        },
      );
    } catch (_) {
      _abortPlayback();
      rethrow;
    }
  }

  void _abortPlayback() {
    unawaited(stop());
    onPlaybackStateChanged?.call(false);
  }

  @override
  Future<void> warmUp() async {
    // Einmaliger Warmup-Ping gegen /health (kein permanentes Warmhalten)
    try {
      if (!EnvService.orchestratorWarmupEnabled()) return;
      final httpBase = AppConfig.orchestratorUrl
          .replaceFirst('wss://', 'https://')
          .replaceFirst('ws://', 'http://');
      final url = httpBase.endsWith('/')
          ? '${httpBase}health'
          : '$httpBase/health';
      // 1 Ping, kurze Timeout → verhindert Hängenbleiben
      await http.get(Uri.parse(url)).timeout(const Duration(seconds: 3));
    } catch (_) {
      // Ignorieren – Warmup ist Best-Effort
    }
  }

  @override
  Future<void> speak(
    String text,
    String voiceId,
    Map<String, String?> context,
  ) async {
    if (_orchestratorUrl != AppConfig.orchestratorUrl ||
        Uri.parse(_orchestratorUrl).scheme != 'wss') {
      throw StateError('Unknown speech service');
    }
    if (_disposed) return;
    final seq = ++_activeSeq;
    _closeWebSocket();
    _currentSource?.complete();
    _currentSource?.dispose();
    _currentSource = null;
    _chunkCount = 0;
    try {
      await _audioPlayer?.stop();
    } catch (_) {}
    if (seq != _activeSeq) return;
    final headers = await firebaseJsonHeaders();
    if (seq != _activeSeq) return;
    _playbackStarted = false;
    _bytesAccumulated = 0;
    _connect(seq);

    // Without LiveKit the signed reply can play directly over this socket.
    final lkRoom = LiveKitService().roomName;
    if (seq != _activeSeq || _channel == null) {
      debugPrint('❌ WS not connected');
      return;
    }
    final msg = {
      ...context,
      'authorization': headers['Authorization'],
      'type': 'speak',
      'text': text,
      'voice_id': voiceId,
      'seq': seq,
      'mp3': true,
      if (lkRoom != null && lkRoom.isNotEmpty) 'room': lkRoom,
      if (lkRoom != null && lkRoom.isNotEmpty) 'pcm': true,
    };
    _channel!.sink.add(jsonEncode(msg));
    // Chat replies already went through the server's agent dispatch. A
    // greeting can still need its own animation alongside the audio stream.
    if (context['turn_id'] == null && lkRoom != null && lkRoom.isNotEmpty) {
      unawaited(
        _speakInRoom({...context, 'text': text, 'room': lkRoom}, headers),
      );
    }
  }

  Future<void> _speakInRoom(
    Map<String, String?> payload,
    Map<String, String> headers,
  ) async {
    try {
      final uri = Uri.parse(
        _orchestratorUrl,
      ).replace(scheme: 'https', path: '/speak');
      await http
          .post(uri, headers: headers, body: jsonEncode(payload))
          .timeout(const Duration(seconds: 5));
    } catch (_) {
      debugPrint('Lipsync unavailable');
    }
  }

  void _handleAudio(Map<String, dynamic> data) {
    if (!_clientPlaysAudio) {
      return; // Lokales Audio deaktiviert – LiveKit spielt ab
    }
    // Nur aktuelle Sequenz verarbeiten (späte Chunks werden ignoriert)
    final int? seq = data['seq'] is int ? data['seq'] as int : null;
    if (seq != null && seq != _activeSeq) {
      return;
    }
    final audioBytes = base64Decode(data['data']);
    _chunkCount++;
    _bytesAccumulated += audioBytes.length;

    // ignore: avoid_print
    print('🔊 Chunk $_chunkCount: ${audioBytes.length} bytes');

    // WICHTIG: Signal an UI dass Audio kommt (für MuseTalk Publisher Start)
    if (_chunkCount == 1) {
      onPlaybackStateChanged?.call(true);
    }

    _currentSource ??= StreamingMp3Source();

    // Chunk zum Stream hinzufügen
    _currentSource!.addChunk(audioBytes);

    // Start erst, wenn genügend Daten gepuffert sind (verhindert -11800)
    const int minStartBytes = 8 * 1024; // ~8 KB – schnellere Startzeit
    if (!_playbackStarted && _bytesAccumulated >= minStartBytes) {
      _playbackStarted = true;
      _startPlayback();
    }
  }

  Future<void> _startPlayback() async {
    final seq = _activeSeq;
    // Nur WS‑Modus wird genutzt
    if (_currentSource == null || _audioPlayer == null) {
      debugPrint(
        '❌ Cannot start playback: source=${_currentSource != null}, player=${_audioPlayer != null}',
      );
      return;
    }

    // Starte nur, wenn mind. 1 Chunk vorliegt
    if (_chunkCount == 0) {
      debugPrint('⚠️ Skip start: no chunks yet');
      return;
    }

    try {
      debugPrint('▶️ Starting playback with first chunk!');

      // iOS: Audio-Session für Playback aktivieren
      try {
        final session = await AudioSession.instance;
        await session.configure(const AudioSessionConfiguration.speech());
      } catch (e) {
        debugPrint('⚠️ Audio session config failed: $e');
      }

      if (seq != _activeSeq) return;
      if (_currentSource == null || _audioPlayer == null) {
        debugPrint('❌ Source/Player null beim Start');
        return;
      }

      try {
        await _audioPlayer!.setAudioSource(_currentSource!, preload: false);
      } catch (e) {
        debugPrint('❌ setAudioSource failed: $e - continuing anyway');
        // Continue - Publisher soll trotzdem starten
      }

      if (seq != _activeSeq) return;
      // Callback: Playback starts! (auch wenn setAudioSource crashed)
      // WICHTIG: Für MuseTalk Publisher
      onPlaybackStateChanged?.call(true);

      try {
        await _audioPlayer!.play();
      } catch (e) {
        debugPrint('❌ play() failed: $e');
      }

      if (seq != _activeSeq) return;
      // Nach Playback-Ende Callback setzen und Source schließen
      // Die Source bleibt offen, bis explizit stop()/dispose() aufgerufen wird
      StreamSubscription? psSub;
      psSub = _audioPlayer!.playerStateStream.listen(
        (s) {
          if (seq != _activeSeq) {
            psSub?.cancel();
            return;
          }
          if (s.processingState == ProcessingState.completed) {
            onPlaybackStateChanged?.call(false);
            try {
              _currentSource?.complete();
            } catch (_) {}
            psSub?.cancel();
          }
        },
        onError: (e) {
          // ignore: avoid_print
          print('⚠️ Player state stream error: $e');
        },
      );

      debugPrint('✅ Playback started (streaming continues)');
    } catch (e) {
      if (seq != _activeSeq) return;
      debugPrint('❌ Playback start error: ${e.runtimeType}');
      // Einmaliger Recover: Player neu aufsetzen und erneut versuchen
      try {
        await _audioPlayer?.dispose();
        if (seq != _activeSeq) return;
        _audioPlayer = AudioPlayer();
        await _audioPlayer!.setAudioSource(_currentSource!);
        if (seq != _activeSeq) return;
        onPlaybackStateChanged?.call(true);
        await _audioPlayer!.play();
        debugPrint('✅ Playback recovered and started');
      } catch (e2) {
        debugPrint('❌ Playback recover failed: $e2');
        _playbackStarted = false;
        onPlaybackStateChanged?.call(false);
      }
    }
  }

  void _handleViseme(Map<String, dynamic> data) {
    final int? seq = data['seq'] is int ? data['seq'] as int : null;
    if (seq != null && seq != _activeSeq) {
      return;
    }
    _visemeController.add(
      VisemeEvent(
        viseme: data['value'],
        ptsMs: data['pts_ms'],
        durationMs: data['duration_ms'] ?? 100,
      ),
    );
  }

  void _handlePcm(Map<String, dynamic> data) {
    final int pts = data['pts_ms'] ?? 0;
    final String b64 = data['data'] ?? '';
    if (b64.isEmpty) return;
    final bytes = base64Decode(b64);
    _pcmController.add(PcmChunkEvent(bytes: bytes, ptsMs: pts));
  }

  void _handleDone() {
    debugPrint('✅ Stream done ($_chunkCount chunks)');

    // Falls noch nicht gestartet (sehr kurz), jetzt einmal anstoßen
    if (!_playbackStarted && _bytesAccumulated > 0) {
      _playbackStarted = true;
      _startPlayback();
    }

    // The final buffered bytes stay available for the player's first read.
    _currentSource?.complete();

    // Nicht sofort complete/callback – warte auf tatsächliches Player-Ende
    _playbackStarted = false;
    _bytesAccumulated = 0;

    // Dem Orchestrator explizit signalisieren, dass die Session beendet ist
    try {
      _channel?.sink.add(jsonEncode({'type': 'stop'}));
    } catch (_) {}
    // WebSocket schließen nach done → Container kann scale-down
    _closeWebSocket();
  }

  void _closeWebSocket() {
    try {
      _channelSubscription?.cancel();
      _channelSubscription = null;
      _channel?.sink.close();
      _channel = null;
      debugPrint('🔌 WS closed (scale-down enabled)');
    } catch (e) {
      debugPrint('⚠️ WS close error: $e');
    }
  }

  @override
  Future<void> stop() async {
    ++_activeSeq;
    try {
      _channel?.sink.add(jsonEncode({'type': 'stop'}));
    } catch (_) {}
    // Detach the old channel synchronously, before another utterance can start.
    _closeWebSocket();
    // Source sauber schließen und disposen
    try {
      _currentSource?.complete();
      _currentSource?.dispose();
      _currentSource = null;
    } catch (_) {}
    _chunkCount = 0;
    _bytesAccumulated = 0;
    _playbackStarted = false;
    try {
      await _audioPlayer?.stop();
    } catch (_) {}
  }

  @override
  void dispose() {
    _disposed = true;
    ++_activeSeq;
    _channelSubscription?.cancel();
    _channel?.sink.close();
    // Source explizit disposen
    try {
      _currentSource?.complete();
    } catch (_) {}
    _currentSource?.dispose();
    _audioPlayer?.dispose();
    _visemeController.close();
    _pcmController.close();
  }
}
