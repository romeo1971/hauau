import 'dart:async';

import 'package:audioplayers/audioplayers.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../services/localization_service.dart';
import '../../services/embed_session.dart';
import '../../services/media_purchase_service.dart';
import '../../services/owner_start_session.dart';
import '../../theme/app_theme.dart';
import 'timeline_preview_source.dart';

/// The visible song and its dialog share one preview, including pending reads.
class TimelineSongPreview {
  TimelineSongPreview(this.offer) : owner = currentOwnerLogin();

  static final _visible = Expando<TimelineSongPreview>();
  final TimelineMediaOffer offer;
  final OwnerLogin? owner;
  final _created = DateTime.now();
  AudioPlayer? _player;
  TimelinePreviewSource? _source;
  bool _disposed = false, _borrowed = false;
  late final _prepared = _load();
  Future<void>? _attachment;
  Future<void> get ready => _attachment ??= _attach();
  Future<void> get _warmup => kIsWeb ? _prepared : ready;

  static TimelineSongPreview warm(TimelineMediaOffer offer) {
    final preview = TimelineSongPreview(offer);
    _visible[offer] = preview;
    // On web setSource starts an AudioContext. Prepare the preview bytes
    // now, but wait for an explicit Play action to attach the player.
    preview._warmup.catchError((Object _) => preview.discard());
    return preview;
  }

  static TimelineSongPreview take(TimelineMediaOffer offer) {
    final preview = _visible[offer];
    if (preview != null) {
      final now = DateTime.now();
      if (!preview._borrowed &&
          preview.owner == currentOwnerLogin() &&
          now.difference(preview._created).inSeconds < 30 &&
          now.minute == preview._created.minute) {
        preview._borrowed = true;
        return preview;
      }
      preview.discard();
    }
    return TimelineSongPreview(offer).._borrowed = true;
  }

  Future<void> _load() async {
    final url =
        offer.price > 0 ||
            offer.occurrence['bundleOnly'] == true ||
            offer.media.url.isEmpty
        ? await MediaPurchaseService().preview(offer.media, offer.occurrence)
        : offer.media.url;
    if (_disposed || owner != currentOwnerLogin()) return;
    final source = await TimelinePreviewSource.open(url);
    if (_disposed || owner != currentOwnerLogin()) {
      await source.dispose();
      return;
    }
    _source = source;
  }

  Future<void> _attach() async {
    await _prepared;
    final source = _source;
    if (_disposed || source == null || owner != currentOwnerLogin()) return;
    final player = _player ??= AudioPlayer();
    await player.setReleaseMode(ReleaseMode.stop);
    if (kIsWeb && !_borrowed) {
      _attachment = null;
      return;
    }
    if (!_disposed && owner == currentOwnerLogin()) {
      await player.setSource(source.audio);
    }
  }

  void discard() {
    if (identical(_visible[offer], this)) {
      _visible[offer] = null;
      if (!_borrowed) dispose();
    }
  }

  void release({bool failed = false}) {
    _borrowed = false;
    if (failed || owner != currentOwnerLogin()) discard();
    if (!identical(_visible[offer], this)) {
      dispose();
    } else if (_source != null) {
      unawaited(_player?.pause());
    }
  }

  void dispose() {
    if (_disposed) return;
    _disposed = true;
    final active = _player;
    if (active == null) {
      unawaited(_source?.dispose());
    } else {
      unawaited(active.dispose().whenComplete(() => _source?.dispose()));
    }
  }
}

class SongPreviewButton extends StatefulWidget {
  const SongPreviewButton({
    super.key,
    required this.offer,
    this.inOfferDialog = false,
  });
  final TimelineMediaOffer offer;
  final bool inOfferDialog;

  @override
  State<SongPreviewButton> createState() => _SongPreviewButtonState();
}

class _SongPreviewButtonState extends State<SongPreviewButton> {
  static _SongPreviewButtonState? _active;
  TimelineSongPreview? _preview;
  AudioPlayer? get _player => _preview?._player;
  StreamSubscription<User?>? _account;
  StreamSubscription<PlayerState>? _states;
  late final AppLifecycleListener _lifecycle;
  bool _playing = false, _busy = false, _visible = true;
  int _intent = 0;
  int _sourceGeneration = 0;
  Future<void>? _preparation;

  @override
  void initState() {
    super.initState();
    _lifecycle = AppLifecycleListener(onHide: _pause);
    if (widget.inOfferDialog) {
      final pending = _prepare();
      pending.catchError((Object _) {
        if (!_busy && identical(_preparation, pending)) _release(failed: true);
      });
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _visible =
        ModalRoute.isCurrentOf(context) != false &&
        TickerMode.valuesOf(context).enabled;
    if (!_visible && identical(_active, this)) _pause();
  }

  Future<void> _pause() async {
    ++_intent;
    if (identical(_active, this)) _active = null;
    final player = _player;
    if (player != null && _preview?._source != null) {
      await player.pause();
    }
    if (mounted && !identical(_active, this) && _playing) {
      setState(() => _playing = false);
    }
  }

  Future<void> _prepare() => _preparation ??= _loadSource(_sourceGeneration);

  Future<void> _loadSource(int generation) async {
    final auth = EmbedSession.auth;
    final uid = auth.currentUser?.uid;
    bool current() =>
        mounted &&
        generation == _sourceGeneration &&
        auth.currentUser?.uid == uid;
    _account ??= auth.authStateChanges().listen((user) {
      if (user?.uid != uid) _release();
    });
    final preview = _preview = TimelineSongPreview.take(widget.offer);
    await preview._warmup;
    if (current() && preview.owner != currentOwnerLogin()) {
      throw StateError('Preview session changed');
    }
  }

  Future<void> _toggle() async {
    if (_busy || !_visible) return;
    setState(() => _busy = true);
    final intent = ++_intent;
    final auth = EmbedSession.auth;
    final uid = auth.currentUser?.uid;
    bool current() =>
        mounted && intent == _intent && uid == auth.currentUser?.uid;
    try {
      if (_playing) {
        await _pause();
        return;
      }
      final previous = _active;
      _active = this;
      if (previous != null && previous != this) await previous._pause();
      if (!current()) return;
      await _prepare();
      if (!current()) return;
      final preview = _preview!;
      await preview.ready;
      if (!current() || !identical(preview, _preview)) return;
      if (preview.owner != currentOwnerLogin()) {
        throw StateError('Preview session changed');
      }
      final player = _player!;
      _states ??= player.onPlayerStateChanged.listen((state) {
        if (mounted && identical(_player, player)) {
          setState(() => _playing = state == PlayerState.playing);
        }
      });
      if (player.state == PlayerState.completed) {
        await player.seek(Duration.zero);
      }
      if (current()) await player.resume();
    } catch (_) {
      if (mounted && current()) {
        _release(failed: true);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              context.read<LocalizationService>().t(
                'campaignAdmin.previewUnavailable',
              ),
            ),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _release({bool failed = false}) {
    ++_intent;
    ++_sourceGeneration;
    _preparation = null;
    if (identical(_active, this)) _active = null;
    _account?.cancel();
    _account = null;
    _states?.cancel();
    _states = null;
    _preview?.release(failed: failed);
    _preview = null;
    if (_playing && mounted) setState(() => _playing = false);
  }

  @override
  void dispose() {
    _playing = false;
    _release();
    _lifecycle.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final label = context.watch<LocalizationService>().t(
      _playing ? 'timelineAd.pause' : 'avatars.details.previewListenButton',
    );
    final loading = _busy && !_playing;
    if (widget.inOfferDialog) {
      return SizedBox.square(
        dimension: 64,
        child: DecoratedBox(
          decoration: const BoxDecoration(
            shape: BoxShape.circle,
            gradient: AppColors.brandAccentGradient,
          ),
          child: IconButton(
            tooltip: label,
            style: IconButton.styleFrom(
              padding: EdgeInsets.zero,
              foregroundColor: Colors.black87,
            ),
            onPressed: _busy ? null : _toggle,
            icon: loading
                ? const SizedBox.square(
                    dimension: 25,
                    child: CircularProgressIndicator(
                      strokeWidth: 2.5,
                      color: Colors.black87,
                    ),
                  )
                : Icon(
                    _playing ? Icons.pause_rounded : Icons.play_arrow_rounded,
                    size: 42,
                  ),
          ),
        ),
      );
    }
    return IconButton(
      tooltip: label,
      onPressed: _busy ? null : _toggle,
      icon: loading
          ? const SizedBox.square(
              dimension: 18,
              child: CircularProgressIndicator(strokeWidth: 2),
            )
          : Icon(
              _playing ? Icons.pause_circle_outline : Icons.play_circle_outline,
            ),
    );
  }
}
