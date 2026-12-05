import 'dart:async';

import 'package:audioplayers/audioplayers.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../services/localization_service.dart';
import '../../services/media_purchase_service.dart';
import '../../theme/app_theme.dart';
import 'timeline_preview_source.dart';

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
  AudioPlayer? _player;
  TimelinePreviewSource? _source;
  StreamSubscription<User?>? _account;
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
        if (!_busy && identical(_preparation, pending)) _release();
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
    if (player != null && _source != null) await player.pause();
    if (mounted && !identical(_active, this) && _playing) {
      setState(() => _playing = false);
    }
  }

  Future<void> _prepare() => _preparation ??= _loadSource(_sourceGeneration);

  Future<void> _loadSource(int generation) async {
    final auth = FirebaseAuth.instance;
    final uid = auth.currentUser?.uid;
    bool current() =>
        mounted &&
        generation == _sourceGeneration &&
        auth.currentUser?.uid == uid;
    _account ??= auth.authStateChanges().listen((user) {
      if (user?.uid != uid) _release();
    });
    final offer = widget.offer;
    final url =
        offer.price > 0 ||
            offer.occurrence['bundleOnly'] == true ||
            offer.media.url.isEmpty
        ? await MediaPurchaseService().preview(offer.media, offer.occurrence)
        : offer.media.url;
    if (!current()) return;
    final source = await TimelinePreviewSource.open(url);
    if (!current()) {
      await source.dispose();
      return;
    }
    _source = source;
    final player = _player = AudioPlayer();
    player.onPlayerStateChanged.listen((state) {
      if (mounted && identical(_player, player)) {
        setState(() => _playing = state == PlayerState.playing);
      }
    });
    await player.setReleaseMode(ReleaseMode.stop);
    if (current()) await player.setSource(source.audio);
  }

  Future<void> _toggle() async {
    if (_busy || !_visible) return;
    setState(() => _busy = true);
    final intent = ++_intent;
    final auth = FirebaseAuth.instance;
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
      final player = _player!;
      if (player.state == PlayerState.completed) {
        await player.seek(Duration.zero);
      }
      if (current()) await player.resume();
    } catch (_) {
      if (mounted && current()) {
        _release();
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

  void _release() {
    ++_intent;
    ++_sourceGeneration;
    _preparation = null;
    if (identical(_active, this)) _active = null;
    _account?.cancel();
    _account = null;
    final player = _player, source = _source;
    _player = null;
    _source = null;
    if (player != null) {
      unawaited(player.dispose().whenComplete(() => source?.dispose()));
    } else if (source != null) {
      unawaited(source.dispose());
    }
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
