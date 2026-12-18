import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:video_player/video_player.dart';

import '../services/localization_service.dart';
import '../web/web_helpers.dart' as web;

/// Only the current feed card can expose sound. Chat shares the player widget.
class HeroSoundScope extends InheritedWidget {
  const HeroSoundScope({
    super.key,
    required this.avatarId,
    required super.child,
  });
  final String? avatarId;

  @override
  bool updateShouldNotify(HeroSoundScope oldWidget) =>
      avatarId != oldWidget.avatarId;
}

class HeroSoundButton extends StatelessWidget {
  const HeroSoundButton.player(this.player, {super.key}) : element = null;
  const HeroSoundButton.browser({super.key, this.element}) : player = null;
  final VideoPlayerController? player;
  final Object? element;

  @override
  Widget build(BuildContext context) {
    final id = context
        .dependOnInheritedWidgetOfExactType<HeroSoundScope>()
        ?.avatarId;
    if (id == null) return const SizedBox.shrink();
    final control = _Speaker(
      key: ValueKey((id, player, element)),
      avatarId: id,
      player: player,
      element: element,
    );
    final moving = Scrollable.maybeOf(context)?.position.isScrollingNotifier;
    return PositionedDirectional(
      start: 8,
      bottom: 82, // Just above the 78px feed caption, opposite the action rail.
      child: moving == null
          ? control
          : ValueListenableBuilder<bool>(
              valueListenable: moving,
              child: control,
              builder: (_, scrolling, button) =>
                  scrolling ? const SizedBox.shrink() : button!,
            ),
    );
  }
}

class _Speaker extends StatefulWidget {
  const _Speaker({
    super.key,
    required this.avatarId,
    this.player,
    this.element,
  });
  final String avatarId;
  final VideoPlayerController? player;
  final Object? element;

  @override
  State<_Speaker> createState() => _SpeakerState();
}

class _SpeakerState extends State<_Speaker> with WidgetsBindingObserver {
  VoidCallback? _unbind;
  bool _audible = false, _pending = false, _active = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    final state = WidgetsBinding.instance.lifecycleState;
    if (state == null || state == AppLifecycleState.resumed) _connect();
  }

  void _connect() {
    _active = true;
    if (widget.player == null) {
      // A gallery can mute its old element during another widget's build.
      // Keep toggle synchronous with the tap, defer only the icon update.
      _unbind = web.bindHeroSound(
        widget.avatarId,
        (audible) => scheduleMicrotask(() => _changed(audible)),
        widget.element,
      );
    }
  }

  void _changed(bool audible) {
    if (_active && mounted && audible != _audible) {
      setState(() => _audible = audible);
    }
  }

  void _mute() {
    _audible = false;
    final player = widget.player;
    if (player != null && player.value.volume != 0) {
      unawaited(player.setVolume(0).catchError((Object _) {}));
    }
  }

  void _disconnect() {
    _active = false;
    _unbind?.call();
    _unbind = null;
    _mute();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    final active = state == AppLifecycleState.resumed;
    if (active != _active) setState(active ? _connect : _disconnect);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _disconnect();
    super.dispose();
  }

  Future<void> _toggle() async {
    if (!_active || _pending) return;
    final player = widget.player;
    if (player == null) {
      web.toggleHeroSound(widget.avatarId);
      return;
    }
    if (!player.value.isPlaying || player.value.hasError) return;
    _pending = true;
    _changed(!_audible);
    try {
      await player.setVolume(_audible ? 1 : 0);
    } catch (_) {
      if (mounted && _active) setState(_mute);
    } finally {
      _pending = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    if (!_active || (widget.player == null && _unbind == null)) {
      return const SizedBox.shrink();
    }
    final label = context.watch<LocalizationService>().t(
      _audible ? 'hero.mute' : 'hero.unmute',
    );
    return Semantics(
      toggled: _audible,
      child: IconButton(
        tooltip: label,
        onPressed: _toggle,
        iconSize: 32,
        icon: CircleAvatar(
          radius: 16,
          backgroundColor: Colors.black54,
          child: Icon(
            _audible ? Icons.volume_up_rounded : Icons.volume_off_rounded,
            size: 19,
            color: Colors.white,
          ),
        ),
      ),
    );
  }
}
