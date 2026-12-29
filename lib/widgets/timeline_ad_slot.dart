import 'dart:async';
import '../screens/circle_post_screen.dart';
import '../services/circle_service.dart';
import 'account_session_view.dart';
import 'circle_cover_image.dart';
import 'dart:convert';
import 'dart:math';
import 'package:audioplayers/audioplayers.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../services/localization_service.dart';
import '../services/owner_start_session.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../services/ghost_share_device.dart'
    if (dart.library.js_interop) '../web/ghost_share_device_web.dart';
import '../services/media_purchase_service.dart';
import '../services/timeline_cart.dart';
import 'timeline_cart_sheet.dart';
import 'timeline_offer_dialog.dart';

/// Kept with the avatar timeline. Signed URLs and listening positions are scoped
/// to the current login and the exact sponsored recording.
class TimelineAdMemory {
  OwnerLogin? session;
  String? id, url;
  DateTime? expires;
  Duration position = Duration.zero;
  void bind(OwnerLogin? login, String? campaign) {
    if (session == login && campaign == id) return;
    session = login;
    id = campaign;
    url = null;
    expires = null;
    position = Duration.zero;
  }
}

Future<bool> showTimelineAdPreference(
  BuildContext context,
  OwnerLogin login,
) async {
  final loc = context.read<LocalizationService>();
  final api = FirebaseFunctions.instanceFor(
    region: 'us-central1',
  ).httpsCallable('timelineAdAction');
  Future<Map<String, dynamic>> request(
    String action, [
    Map<String, dynamic> fields = const {},
  ]) async {
    if (currentOwnerLogin() != login) throw StateError('Session changed');
    final r = await api.call({'action': action, ...fields});
    if (currentOwnerLogin() != login) throw StateError('Session changed');
    return Map<String, dynamic>.from(r.data as Map);
  }

  var query = request('preference');
  bool saving = false, failed = false;
  final changed = await showDialog<bool>(
    context: context,
    barrierDismissible: false,
    builder: (dialog) => StatefulBuilder(
      builder: (context, refresh) => AlertDialog(
        title: Text(loc.t('chat.adLabel')),
        content: FutureBuilder<Map<String, dynamic>>(
          future: query,
          builder: (context, snapshot) {
            if (snapshot.hasError) {
              return TextButton(
                onPressed: () => refresh(() => query = request('preference')),
                child: Text(loc.t('creatorLanding.retry')),
              );
            }
            if (!snapshot.hasData) {
              return const Center(
                heightFactor: 1,
                child: CircularProgressIndicator(),
              );
            }
            return Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(loc.t('timelineAd.personalize')),
                  value: snapshot.data!['enabled'] == true,
                  onChanged: saving
                      ? null
                      : (value) async {
                          refresh(() {
                            saving = true;
                            failed = false;
                          });
                          try {
                            await request('setPreference', {
                              'enabled': value,
                              'previous': snapshot.data!['revision'],
                            });
                            if (dialog.mounted) Navigator.of(dialog).pop(true);
                          } catch (_) {
                            if (context.mounted) {
                              refresh(() {
                                saving = false;
                                failed = true;
                                query = request('preference');
                              });
                            }
                          }
                        },
                ),
                if (failed) Text(loc.t('avatars.details.saveFailed')),
              ],
            );
          },
        ),
        actions: [
          TextButton(
            onPressed: saving ? null : () => Navigator.of(dialog).pop(false),
            child: Text(loc.t('buttons.cancel')),
          ),
        ],
      ),
    ),
  );
  return changed == true;
}

// This choice is separate from personalized follow-up advertising.
final _guestMeasurement = ValueNotifier(false);
String get _measurementKey =>
    'timeline.measurement.v1.${FirebaseAuth.instance.app.options.projectId}';
Future<bool> _readMeasurement() async {
  try {
    // On web the legacy preference has a flutter. prefix. Read just that key
    // from storage so a change in another tab also applies to the next event.
    final saved = kIsWeb
        ? await SharedPreferencesAsync().getBool('flutter.$_measurementKey')
        : (await SharedPreferences.getInstance()).getBool(_measurementKey);
    return _guestMeasurement.value = saved ?? false;
  } catch (_) {
    return _guestMeasurement.value = false;
  }
}

Future<void> showGuestMeasurement(BuildContext context) async {
  var enabled = await _readMeasurement();
  if (!context.mounted) return;
  final loc = context.read<LocalizationService>();
  var saving = false, failed = false;
  await showDialog<void>(
    context: context,
    barrierDismissible: false,
    builder: (dialog) => StatefulBuilder(
      builder: (ctx, refresh) => PopScope(
        canPop: !saving,
        child: AlertDialog(
          scrollable: true,
          title: Text(loc.t('chat.adLabel')),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(loc.t('timelineAd.guestMeasurementTitle')),
                value: enabled,
                onChanged: saving
                    ? null
                    : (value) => refresh(() => enabled = value),
              ),
              Text(loc.t('timelineAd.guestMeasurement')),
              if (failed) Text(loc.t('avatars.details.saveFailed')),
            ],
          ),
          actions: [
            TextButton(
              onPressed: saving ? null : () => Navigator.pop(dialog),
              child: Text(loc.t('buttons.cancel')),
            ),
            TextButton(
              onPressed: saving
                  ? null
                  : () async {
                      if (saving) return;
                      refresh(() {
                        saving = true;
                        failed = false;
                      });
                      try {
                        final settings = await SharedPreferences.getInstance();
                        if (!await settings.setBool(_measurementKey, enabled)) {
                          throw StateError('Preference could not be saved');
                        }
                        _guestMeasurement.value = enabled;
                        if (dialog.mounted) Navigator.pop(dialog);
                      } catch (_) {
                        if (ctx.mounted) {
                          refresh(() {
                            saving = false;
                            failed = true;
                          });
                        }
                      }
                    },
              child: Text(loc.t('avatars.details.saveTooltip')),
            ),
          ],
        ),
      ),
    ),
  );
}

String _adKey() {
  final random = Random.secure();
  return base64UrlEncode(List.generate(24, (_) => random.nextInt(256)));
}

class TimelineAdDelivery {
  TimelineAdDelivery(this.host, this.login, this.visit, this.ad);
  final String host, visit;
  final OwnerLogin? login;
  final Map<String, dynamic> ad;
  String get id => ad['id'] as String;
  static Future<TimelineAdDelivery?> load(
    String host, {
    String? repeatId,
    required bool Function() current,
  }) async {
    final login = currentOwnerLogin(), visit = _adKey();
    Map<String, dynamic> cursor = {};
    do {
      final response = await FirebaseFunctions.instance
          .httpsCallable('timelineAdAction')
          .call({
            'action': 'deliver',
            'host': host,
            'visit': visit,
            'repeatId': ?repeatId,
            ...cursor,
          });
      if (!current() || currentOwnerLogin() != login) return null;
      final result = response.data;
      if (result['ad'] is Map) {
        return TimelineAdDelivery(
          host,
          login,
          visit,
          Map<String, dynamic>.from(result['ad']),
        );
      }
      if (result['next'] == null) return null;
      cursor = Map<String, dynamic>.from(result['next']);
    } while (true);
  }
}

Future<void> showTimelineOfferPopup(
  BuildContext context,
  TimelineMediaOffer offer, {
  String? heroImageUrl,
  String? heroThumbnail,
}) async {
  final cart = TimelineCart.forAuth(FirebaseAuth.instance);
  final row = TimelineCartItem(
    offer,
    avatarName: offer.occurrence['avatarName'] as String? ?? '',
    avatarPhoto:
        heroImageUrl ?? offer.occurrence['avatarHeroImageUrl'] as String?,
  );
  final open = await showDialog<bool>(
    context: context,
    builder: (ctx) => TimelineOfferDialog(
      item: row,
      heroThumbnail: heroThumbnail,
      onAdd: () {
        cart.select([row], true);
        Navigator.pop(ctx, true);
      },
    ),
  );
  if (open == true && context.mounted) {
    await showTimelineCart(context, cart: cart);
  }
}

class TimelineAdSlot extends StatefulWidget {
  const TimelineAdSlot({
    super.key,
    required this.delivery,
    required this.memory,
    required this.active,
    required this.onUnavailable,
    required this.onPopup,
  });
  final TimelineAdDelivery delivery;
  String get host => delivery.host;
  OwnerLogin? get login => delivery.login;
  final TimelineAdMemory memory;
  final bool active;
  final VoidCallback onUnavailable;
  final ValueChanged<bool> onPopup;
  @override
  State<TimelineAdSlot> createState() => _TimelineAdSlotState();
}

class _TimelineAdSlotState extends State<TimelineAdSlot>
    with WidgetsBindingObserver {
  final _functions = FirebaseFunctions.instanceFor(region: 'us-central1');
  String get _visit => widget.delivery.visit;
  Map<String, dynamic>? _ad;
  Timer? _timer;
  AudioPlayer? _player;
  String? _loadedUrl;
  Future<Map<String, dynamic>>? _startEvent;
  Duration _duration = Duration.zero;
  bool _viewed = false,
      _busy = false,
      _playing = false,
      _wasVisible = false,
      _counting = false,
      _failed = false;
  int _visibilityEpoch = 0;
  bool get _current => mounted && currentOwnerLogin() == widget.login;
  Future<String>? _browser;
  bool get _guest => FirebaseAuth.instance.currentUser?.isAnonymous != false;
  bool _measured = false;
  Future<void>? _measuring;
  bool get _foreground =>
      WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed;
  Future<Map<String, dynamic>> _request(
    Map<String, dynamic> fields, {
    String? host,
  }) async {
    if (_guest && fields['event'] == 'click') await _measuring;
    if (!_current) throw StateError('Session changed');
    final browser =
        (!_guest || _measured || fields['event'] == 'measure') &&
            await _readMeasurement()
        ? await (_browser ??= shareDevice(
            'timeline.ad.${FirebaseAuth.instance.app.options.projectId}.${widget.delivery.id}',
            _adKey,
          ))
        : null;
    final sendBrowser = browser != null && await _readMeasurement();
    if (!_current) throw StateError('Session changed');
    if (_guest && !sendBrowser && fields['event'] != 'click') {
      return {'skipped': true};
    }
    final r = await _functions.httpsCallable('timelineAdAction').call({
      if (sendBrowser) 'browser': browser,
      if (_guest) ...{
        'presentation': widget.delivery.ad['presentation'],
        'replay': widget.delivery.ad['replay'],
      },
      'host': host ?? widget.host,
      'visit': _visit,
      ...fields,
    });
    return Map<String, dynamic>.from(r.data as Map);
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _guestMeasurement.addListener(_measurementChanged);
    _readMeasurement().ignore();
    _ad = widget.delivery.ad;
    widget.memory.bind(widget.login, widget.delivery.id);
  }

  @override
  void didUpdateWidget(TimelineAdSlot old) {
    super.didUpdateWidget(old);
    if (old.active != widget.active) {
      if (!widget.active) {
        _visibilityEpoch++;
        _timer?.cancel();
        _timer = null;
        _pause();
      }
      WidgetsBinding.instance.addPostFrameCallback((_) => _syncVisibility());
    }
  }

  bool _visible() {
    if (!widget.active ||
        !_current ||
        !_foreground ||
        ModalRoute.of(context)?.isCurrent != true ||
        !TickerMode.valuesOf(context).enabled) {
      return false;
    }
    final route = ModalRoute.of(context);
    if (route?.animation?.status != AnimationStatus.completed) return false;
    final box = context.findRenderObject();
    if (box is! RenderBox ||
        !box.attached ||
        !box.hasSize ||
        box.size.isEmpty) {
      return false;
    }
    final area = box.localToGlobal(Offset.zero) & box.size;
    final viewport = Offset.zero & MediaQuery.sizeOf(context);
    return viewport.contains(area.center) &&
        area.intersect(viewport).height >= area.height - 1;
  }

  void _measurementChanged() {
    _timer?.cancel();
    _timer = null;
    _visibilityEpoch++;
    if (mounted) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _syncVisibility());
    }
    if (mounted) setState(() {});
  }

  Future<void> _beginMeasurement() async {
    try {
      final result = await _event('measure');
      if (!_current || _ad == null || result['skipped'] == true) return;
      if (result['available'] != true) {
        _remove();
        return;
      }
      _measured = true;
    } catch (_) {
      if (_current && !_failed) setState(() => _failed = true);
    } finally {
      _measuring = null;
      if (_measured && _current) _syncVisibility();
    }
  }

  void _syncVisibility() {
    if (!mounted || _ad == null) return;
    final visible = _visible();
    if (!visible) {
      if (_wasVisible) {
        _visibilityEpoch++;
        _pause();
      }
      _timer?.cancel();
      _timer = null;
      _wasVisible = false;
      return;
    }
    _wasVisible = true;
    if (_viewed ||
        _timer != null ||
        _counting ||
        (_guest && !_guestMeasurement.value)) {
      return;
    }
    if (_guest && !_measured) {
      _measuring ??= _beginMeasurement();
      return;
    }
    final epoch = _visibilityEpoch;
    _timer = Timer(Duration(milliseconds: _ad!['visibleMs'] as int), () async {
      _timer = null;
      if (!_visible() || epoch != _visibilityEpoch) return;
      _counting = true;
      try {
        final r = await _event('view');
        if (_current && epoch == _visibilityEpoch && r['skipped'] != true) {
          if (r['available'] == true) {
            setState(() => _viewed = true);
          } else {
            _remove();
          }
        }
      } catch (_) {
        if (_current && epoch == _visibilityEpoch) {
          setState(() => _failed = true);
        }
      } finally {
        _counting = false;
      }
    });
  }

  Animation<double>? _routeAnimation;
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final animation = ModalRoute.of(context)?.animation;
    if (_routeAnimation != animation) {
      _routeAnimation?.removeStatusListener(_routeChanged);
      _routeAnimation = animation?..addStatusListener(_routeChanged);
    }
    WidgetsBinding.instance.addPostFrameCallback((_) => _syncVisibility());
  }

  void _routeChanged(AnimationStatus _) =>
      WidgetsBinding.instance.addPostFrameCallback((_) => _syncVisibility());
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _readMeasurement().ignore();
    _syncVisibility();
  }

  Future<Map<String, dynamic>> _event(
    String type, [
    Map<String, dynamic> fields = const {},
  ]) =>
      _request({'action': 'event', 'id': _ad!['id'], 'event': type, ...fields});
  void _remove() {
    if (!mounted) return;
    _pause();
    _timer?.cancel();
    widget.onUnavailable();
    widget.memory.bind(widget.login, null);
    setState(() => _ad = null);
  }

  Future<void> _pause() async {
    if (!_playing) return;
    _playing = false;
    if (mounted) setState(() {});
    await _player?.pause();
    if (_current && _ad != null) await _progress(false);
  }

  Future<void> _progress(bool completed) async {
    if (_ad == null || _duration == Duration.zero) return;
    try {
      final id = _ad!['id'], login = widget.login, host = widget.host;
      final fields = {
        'id': id,
        'action': 'event',
        'event': completed ? 'complete' : 'progress',
        'ms': (completed ? _duration : widget.memory.position).inMilliseconds,
      };
      await _startEvent;
      if (currentOwnerLogin() != login) return;
      final response = await _request(fields, host: host);
      final retry = response['retryMs'];
      if (completed && retry is int && retry > 0) {
        await Future<void>.delayed(Duration(milliseconds: retry));
        if (currentOwnerLogin() == login) await _request(fields, host: host);
      }
    } catch (_) {}
  }

  Future<void> _act(String kind) async {
    if (_busy || !_visible()) return;
    if (kind == 'audio' && _playing) {
      await _pause();
      return;
    }
    setState(() {
      _busy = true;
      _failed = false;
    });
    try {
      if (kind != 'audio') {
        widget.onPopup(true);
        try {
          await _pause();
          final result = await _event('click');
          if (!mounted || currentOwnerLogin() != widget.login) return;
          if (result['available'] != true) {
            _remove();
            return;
          }
          if (result['circle'] is Map) {
            final circle = CircleRow.from(result['circle'] as Map);
            if (FirebaseAuth.instance.currentUser?.isAnonymous != false) {
              await Navigator.pushNamed(context, '/sign-in');
            }
            if (!mounted ||
                FirebaseAuth.instance.currentUser?.isAnonymous != false) {
              return;
            }
            await Navigator.push(
              context,
              MaterialPageRoute<void>(
                builder: (_) => AccountSessionView(
                  child: CirclePostScreen(
                    service: CircleService(circle['avatarId']),
                    circle: circle,
                    postIndex: 0,
                  ),
                ),
              ),
            );
            return;
          }
          final offer =
              TimelineOfferPage.decode(
                    jsonDecode(jsonEncode([result['occurrence']])),
                  ).items.single
                  as TimelineMediaOffer;
          if (mounted) await showTimelineOfferPopup(context, offer);
        } finally {
          if (mounted) widget.onPopup(false);
        }
        return;
      }
      final result = await _event('click');
      if (!_current || _ad == null) return;
      if (result['available'] != true) {
        _remove();
        return;
      }
      final memory = widget.memory;
      if (memory.url == null ||
          !(memory.expires?.isAfter(DateTime.now()) ?? false)) {
        final sample = await _functions
            .httpsCallable(
              'getMediaOfferPreview',
              options: HttpsCallableOptions(
                timeout: const Duration(minutes: 4),
              ),
            )
            .call(result['item']);
        if (!_current || _ad == null) return;
        memory.url = sample.data['url'] as String;
        memory.expires = DateTime.now().add(const Duration(minutes: 9));
      }
      if (!_visible()) return;
      final player = _player ??= _makePlayer();
      final position = memory.position;
      if (_loadedUrl != memory.url) {
        await player.setSourceUrl(memory.url!);
        _loadedUrl = memory.url;
      }
      if (!_current || _ad == null || !_visible()) return;
      _duration = await player.getDuration() ?? Duration.zero;
      if (position < _duration) await player.seek(position);
      if (!_current || _ad == null || !_visible()) return;
      await player.resume();
      if (!_current || _ad == null || !_visible()) {
        await player.pause();
        return;
      }
      setState(() => _playing = true);
      final started = await (_startEvent = _event('play'));
      if (_current && started['available'] != true) _remove();
    } catch (_) {
      if (_current) setState(() => _failed = true);
    } finally {
      if (_current) setState(() => _busy = false);
    }
  }

  AudioPlayer _makePlayer() {
    final player = AudioPlayer();
    player.onDurationChanged.listen((d) {
      if (_current) _duration = d;
    });
    player.onPositionChanged.listen((p) {
      if (_current && _playing) widget.memory.position = p;
    });
    player.onPlayerComplete.listen((_) {
      if (!_current || _ad == null) return;
      _progress(true);
      widget.memory.position = Duration.zero;
      setState(() => _playing = false);
    });
    return player;
  }

  @override
  void dispose() {
    if (_playing && _ad != null && currentOwnerLogin() == widget.login) {
      _progress(false);
    }
    _guestMeasurement.removeListener(_measurementChanged);
    WidgetsBinding.instance.removeObserver(this);
    _routeAnimation?.removeStatusListener(_routeChanged);
    _timer?.cancel();
    _player?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final ad = _ad;
    if (ad == null) return const SizedBox.shrink();
    final loc = context.watch<LocalizationService>();
    WidgetsBinding.instance.addPostFrameCallback((_) => _syncVisibility());
    return ListTile(
      dense: true,
      leading: ad['circle'] != null
          ? SizedBox(
              width: 42,
              height: 56,
              child: ad['cover'] is String
                  ? Image(
                      image: circleCoverImage(ad['cover']),
                      fit: BoxFit.cover,
                      errorBuilder: (_, _, _) => const Icon(Icons.trip_origin),
                    )
                  : const Icon(Icons.trip_origin),
            )
          : FirebaseAuth.instance.currentUser?.isAnonymous != false
          ? IconButton(
              icon: const Icon(Icons.tune),
              tooltip: loc.t('campaignShop.privacy'),
              onPressed: () async {
                widget.onPopup(true);
                try {
                  await showGuestMeasurement(context);
                } finally {
                  if (mounted) widget.onPopup(false);
                }
              },
            )
          : IconButton(
              tooltip: loc.t('avatars.details.previewListenButton'),
              onPressed: _viewed && !_busy ? () => _act('audio') : null,
              icon: Icon(_playing ? Icons.pause : Icons.play_arrow),
            ),
      trailing:
          ad['circle'] != null &&
              FirebaseAuth.instance.currentUser?.isAnonymous != false
          ? IconButton(
              icon: const Icon(Icons.tune),
              tooltip: loc.t('campaignShop.privacy'),
              onPressed: () async {
                widget.onPopup(true);
                try {
                  await showGuestMeasurement(context);
                } finally {
                  if (mounted) widget.onPopup(false);
                }
              },
            )
          : null,
      title: Text(
        ad['name'] as String,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
      ),
      subtitle: Text(
        [
          loc.t('chat.adLabel'),
          if (ad['occurrence']?['media']?['explicitContent'] == true)
            loc.t('release.advisory'),
          ad['artist'],
          if (_failed) loc.t('campaignAdmin.previewUnavailable'),
        ].join(' · '),
        maxLines: 2,
        overflow: TextOverflow.ellipsis,
      ),
      onTap: !_busy ? () => _act('shop') : null,
    );
  }
}
