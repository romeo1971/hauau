import 'dart:async';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import '../services/media_purchase_service.dart';
import '../models/media_models.dart';
import 'media/song_preview_button.dart';
import 'media/timeline_media_slider.dart';
import 'timeline_items_sheet.dart';
import 'timeline_ad_slot.dart';

/// The foreground playlist clock stops while the user reads an offer or leaves the avatar.
class AvatarTimelinePlayer extends StatefulWidget {
  const AvatarTimelinePlayer({
    super.key,
    required this.view,
    required this.active,
    required this.onOffer,
    this.prepareSongPreview = false,
  });
  final AvatarTimelineView view;
  final bool active;
  final Future<void> Function(TimelineMediaOffer) onOffer;
  final bool prepareSongPreview;

  @override
  State<AvatarTimelinePlayer> createState() => _AvatarTimelinePlayerState();
}

class _AvatarTimelinePlayerState extends State<AvatarTimelinePlayer>
    with WidgetsBindingObserver {
  final _items = <TimelineMediaOffer>[];
  final _firstPassAds = <int, String?>{};
  final _elapsed = Stopwatch();
  final _memory = TimelineAdMemory();
  Timer? _timer;
  int _epoch = 0, _index = 0;
  bool _loading = false, _popup = false, _replay = false, _ended = false;
  bool _route = true, _foreground = true;
  bool _waitingForOffers = false;
  Map<String, dynamic>? _next;
  TimelineAdDelivery? _readyAd, _ad;
  TimelineMediaOffer? _organic;
  TimelineSongPreview? _song;
  Duration _display = Duration.zero, _duration = Duration.zero;
  VoidCallback? _advance;
  bool get _active => widget.active && _route && _foreground && !_popup;
  // A visible browser pane can lose keyboard focus while the feed stays on screen.
  bool _isVisible(AppLifecycleState? state) =>
      state == null ||
      state == AppLifecycleState.resumed ||
      (kIsWeb && state == AppLifecycleState.inactive);
  bool get _durationMode =>
      _items.first.occurrence['timelineShowAsDuration'] == true;
  Duration _interval(int i) => Duration(
    minutes: (_items[i].occurrence['minDropdown'] as int? ?? 1).clamp(1, 1440),
  );

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _foreground = _isVisible(WidgetsBinding.instance.lifecycleState);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _route =
        ModalRoute.isCurrentOf(context) != false &&
        TickerMode.valuesOf(context).enabled;
    _sync();
  }

  @override
  void didUpdateWidget(AvatarTimelinePlayer old) {
    super.didUpdateWidget(old);
    _sync();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _foreground = _isVisible(state);
    _sync();
  }

  void _sync() {
    _timer?.cancel();
    _elapsed.stop();
    if (!_active) {
      if (!_popup) _discardSong();
      _waitingForOffers = false;
      return;
    }
    if (_ended || _waitingForOffers) return;
    final offer = _organic;
    if (_song == null &&
        widget.prepareSongPreview &&
        offer != null &&
        offer.media.type == AvatarMediaType.audio &&
        offer.occurrence['metadataOnly'] != true) {
      _song = TimelineSongPreview.warm(offer);
    }
    if (_advance == null) {
      if (_items.isEmpty && !_loading) unawaited(_load(first: true));
      return;
    }
    _elapsed.start();
    _timer = Timer(_duration - _elapsed.elapsed, () {
      if (!_active || !mounted) return;
      final done = _advance;
      _advance = null;
      _elapsed.stop();
      done?.call();
    });
  }

  void _schedule(Duration time, VoidCallback next) {
    _duration = time;
    _advance = next;
    _elapsed
      ..stop()
      ..reset();
    _sync();
  }

  Future<void> _load({required bool first}) async {
    _loading = true;
    try {
      if (first) await Future<void>.delayed(const Duration(milliseconds: 180));
      if (!mounted || (first && !_active)) return;
      var page = first
          ? await widget.view.load()
          : await widget.view.more(_next!);
      while (mounted) {
        _items.addAll(page.items.whereType<TimelineMediaOffer>());
        _next = page.next;
        if (_index < _items.length || _next == null) break;
        page = await widget.view.more(_next!);
      }
      if (!mounted) return;
      if (first && _items.isEmpty) {
        // A later visit can enter a new publication window. The shared view
        // reuses its current page while it is still fresh.
        _waitingForOffers = _active;
        return;
      }
      if (first) {
        _schedule(_durationMode ? Duration.zero : _interval(0), _showOrganic);
      } else {
        _nextItem();
      }
    } catch (_) {
      if (mounted) {
        _schedule(const Duration(seconds: 15), () => _load(first: first));
      }
    } finally {
      _loading = false;
    }
  }

  void _showOrganic() {
    if (!mounted) return;
    final index = _index, epoch = ++_epoch;
    _readyAd = null;
    _display = index + 1 < _items.length
        ? _interval(index + 1)
        : const Duration(minutes: 3);
    if (_durationMode && _interval(index) < _display) {
      _display = _interval(index);
    }
    if (_display > const Duration(minutes: 3)) {
      _display = const Duration(minutes: 3);
    }
    setState(() {
      _ad = null;
      _organic = _items[index];
    });
    if (!_replay || _firstPassAds[index] != null) {
      TimelineAdDelivery.load(
        widget.view.avatarId,
        repeatId: _replay ? _firstPassAds[index] : null,
        current: () => mounted && epoch == _epoch,
      ).then((value) {
        if (mounted && epoch == _epoch) _readyAd = value;
      }).ignore();
    }
    _schedule(_display, _afterOrganic);
  }

  void _afterOrganic() {
    _discardSong();
    ++_epoch;
    final nextAd = _readyAd;
    _readyAd = null;
    if (!_replay) _firstPassAds[_index] = nextAd?.id;
    setState(() {
      _organic = null;
      _ad = nextAd;
    });
    if (nextAd == null) {
      _afterAd();
      return;
    }
    _schedule(_display, _afterAd);
  }

  void _afterAd() {
    if (!mounted) return;
    setState(() => _ad = null);
    _index++;
    if (_index >= _items.length && _next != null) {
      _load(first: false);
      return;
    }
    _nextItem();
  }

  void _nextItem() {
    if (_index >= _items.length) {
      if (_items.first.occurrence['timelineLoop'] != true) {
        _ended = true;
        return;
      }
      _replay = true;
      _index = 0;
      _schedule(_durationMode ? Duration.zero : _interval(0), _showOrganic);
      return;
    }
    final gap =
        (_durationMode ? _interval(_index - 1) : _interval(_index)) - _display;
    _schedule(gap.isNegative ? Duration.zero : gap, _showOrganic);
  }

  void _setPopup(bool value) {
    if (!mounted) return;
    setState(() => _popup = value);
    _sync();
  }

  Future<void> _open(TimelineMediaOffer offer) async {
    if (_popup || !_active) return;
    _setPopup(true);
    try {
      await widget.onOffer(offer);
    } finally {
      _setPopup(false);
    }
  }

  void _discardSong() {
    _song?.discard();
    _song = null;
  }

  @override
  void dispose() {
    _discardSong();
    ++_epoch;
    _timer?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final ad = _ad, organic = _organic;
    if ((!widget.active || !_route) && !_popup) return const SizedBox.shrink();
    if (ad != null) {
      return Align(
        alignment: Alignment.centerLeft,
        child: SizedBox(
          width: 230,
          child: Material(
            color: Colors.black87,
            borderRadius: BorderRadius.circular(8),
            child: TimelineAdSlot(
              key: ValueKey(ad.visit),
              delivery: ad,
              memory: _memory,
              active: _active,
              onPopup: _setPopup,
              onUnavailable: () {
                if (mounted && identical(_ad, ad)) {
                  _timer?.cancel();
                  _afterAd();
                }
              },
            ),
          ),
        ),
      );
    }
    if (organic == null) return const SizedBox.shrink();
    return TimelineMediaSlider(
      key: ValueKey((_index, _replay, organic.key)),
      media: organic.media,
      avatarId: organic.avatarId,
      slidingDuration: _display,
      onTap: () => _open(organic),
    );
  }
}
