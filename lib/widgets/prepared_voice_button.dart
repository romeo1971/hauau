import 'dart:async';
import '../theme/app_theme.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:just_audio/just_audio.dart';
import 'package:provider/provider.dart';
import '../services/avatar_section_session.dart';
import '../services/avatar_training_service.dart';
import '../services/credits_service.dart';
import '../services/localization_service.dart';
import '../services/prepared_content.dart';
import 'storage_plan_card.dart';

class PreparedVoiceButton extends StatefulWidget {
  final String avatarId;
  final String text;
  final String? answerId;
  final Map<String, String>? scope;
  final bool owner;
  final bool audition;
  final bool greetingSettings;
  final Object? greetingStatusKey;
  final VoidCallback? onRecorded;
  final bool Function()? takeAutoplay;
  const PreparedVoiceButton({
    super.key,
    required this.avatarId,
    required this.text,
    this.answerId,
    this.scope,
    this.owner = false,
    this.audition = false,
    this.greetingSettings = false,
    this.greetingStatusKey,
    this.onRecorded,
    this.takeAutoplay,
  });
  @override
  State<PreparedVoiceButton> createState() => _PreparedVoiceButtonState();
}

class _PreparedVoiceButtonState extends State<PreparedVoiceButton> {
  // One recent recording per session. Every replay still checks current access.
  static ({Object scope, String version, String url})? _lastRecording;
  Object get _cacheScope => (
    FirebaseAuth.instance.app.options.projectId,
    _uid,
    widget.avatarId,
    widget.answerId,
    widget.audition,
    widget.scope?['mediaType'],
    widget.scope?['documentId'],
    widget.scope?['mediaId'],
  );
  final _player = AudioPlayer();
  late final String? _uid = FirebaseAuth.instance.currentUser?.uid;
  late final StreamSubscription<User?> _authChanges;
  Map<String, dynamic>? _status;
  bool _legacy = false;
  bool _busy = false;
  bool _returnedFromCheckout = false;
  bool _failed = false;
  bool _visible = true;
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _visible =
        TickerMode.valuesOf(context).enabled &&
        (ModalRoute.isCurrentOf(context) ?? true);
    if (!_visible && _player.playing) unawaited(_player.pause());
  }

  String? _version;
  String get _premiumMessage =>
      widget.answerId == null ? 'training.audioPremium' : 'qa.answerVoicePrice';
  bool get current =>
      mounted && _uid != null && FirebaseAuth.instance.currentUser?.uid == _uid;

  Future<Map<String, dynamic>> _call(
    String action, [
    Map<String, dynamic> fields = const {},
  ]) => preparedContent(
    widget.avatarId,
    action,
    answerId: widget.answerId,
    scope: widget.scope,
    fields: {
      'defaultGreeting': widget.text,
      if (widget.audition) 'audition': true,
      ...fields,
    },
  );

  @override
  void initState() {
    super.initState();
    final uid = _uid;
    _authChanges = FirebaseAuth.instance.authStateChanges().listen((user) {
      if (!mounted || user?.uid == uid) return;
      _lastRecording = null;
      unawaited(_player.stop());
      setState(() => _status = null);
    });
    unawaited(_refresh(fresh: false));
  }

  Future<Map<String, dynamic>> _readStatus() async {
    final id = widget.avatarId;
    final text = widget.text.trim();
    final ownerGreeting =
        widget.owner && !widget.audition && widget.answerId == null;
    final uid = _uid;
    final result = await _call('status');
    if (ownerGreeting &&
        uid != null &&
        FirebaseAuth.instance.currentUser?.uid == uid &&
        result['text'] == text &&
        result['available'] != true &&
        result['voice'] is String &&
        (result['voice'] as String).isNotEmpty) {
      final legacy = await preparedContent(
        id,
        'legacy',
        fields: {'defaultGreeting': text, 'metadataOnly': true},
      );
      return {...result, 'legacyAvailable': legacy['available'] == true};
    }
    return result;
  }

  Future<void> _refresh({bool fresh = true}) async {
    try {
      final key = widget.greetingStatusKey;
      final session = key == null
          ? null
          : AvatarSectionSession.lookup(widget.avatarId);
      final result = await (key != null && session != null
          ? session.value(key, _readStatus, fresh: fresh)
          : _readStatus());
      if (current) {
        setState(() {
          _status = widget.audition && result['audition'] != true
              ? null
              : result;
          _failed = false;
          _legacy = result['legacyAvailable'] == true;
        });
        if (_visible &&
            !_busy &&
            result['available'] == true &&
            result['text'] == widget.text.trim() &&
            widget.takeAutoplay?.call() == true) {
          await _autoplaySaved();
        }
      }
    } catch (_) {
      if (current) setState(() => _failed = true);
    }
  }

  Future<Map<String, dynamic>> _voice(String action) async {
    final cache = _lastRecording;
    final cached = cache?.scope == _cacheScope ? cache : null;
    final file = await _call(action, {
      'chunked': true,
      'cachedVersion': ?(_version ?? cached?.version),
    });
    if (!current ||
        !_visible ||
        file['available'] != true ||
        file['text'] != widget.text.trim()) {
      return file;
    }
    final version = file['version'] as String;
    if (file['url'] == null && cached?.version == version) {
      file['url'] = cached!.url;
    }
    if (file['nextOffset'] != null) {
      final buffer = StringBuffer(file['url']);
      var next = file['nextOffset'] as int?;
      while (next != null && current && _visible) {
        final part = await _call(action, {
          'chunked': true,
          'offset': next,
          'expectedVersion': version,
        });
        if (part['available'] != true || part['version'] != version) {
          throw StateError('Recording changed');
        }
        buffer.write(Uri.parse(part['url'] as String).data!.contentText);
        next = part['nextOffset'] as int?;
      }
      if (!current || !_visible) throw StateError('Playback closed');
      file['url'] = buffer.toString();
    }
    final url = file['url'];
    if (url is String &&
        url.startsWith('data:audio/') &&
        url.length <= 4 * 1024 * 1024) {
      _lastRecording = (scope: _cacheScope, version: version, url: url);
    }
    return file;
  }

  Future<void> _play(Map<String, dynamic> file) async {
    if (!current || !_visible) return;
    // just_audio keeps playing=true after reaching the end of a recording.
    final sameRecording = _version != null && _version == file['version'];
    final resume =
        sameRecording &&
        !_player.playing &&
        _player.processingState == ProcessingState.ready;
    if (_player.playing) await _player.pause();
    if (!current || !_visible) return;
    if (_version == null || _version != file['version']) {
      await _player.setUrl(file['url'] as String);
      if (!current || !_visible) return;
      _version = file['version'] as String?;
    }
    if (sameRecording && !resume) await _player.seek(Duration.zero);
    if (current && _visible) await _player.play();
  }

  Future<bool> _confirm(
    String title,
    String body, {
    bool canConfirm = true,
    String? confirmLabel,
  }) async {
    final loc = context.read<LocalizationService>();
    return await showDialog<bool>(
          context: context,
          builder: (ctx) => AlertDialog(
            scrollable: true,
            title: Text(title),
            content: Text(body),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx, false),
                child: Text(
                  loc.t(canConfirm ? 'buttons.cancel' : 'avatars.setup.back'),
                ),
              ),
              if (canConfirm)
                FilledButton(
                  onPressed: () => Navigator.pop(ctx, true),
                  child: Text(
                    confirmLabel ?? loc.t('avatars.details.confirmApply'),
                  ),
                ),
            ],
          ),
        ) ??
        false;
  }

  Future<void> _autoplaySaved() async {
    setState(() => _busy = true);
    try {
      final file = await _voice('audio');
      if (file['available'] == true && file['text'] == widget.text.trim()) {
        await _play(file);
      }
    } catch (_) {
      // Some browsers require a direct tap before playing audio.
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _activate({
    required bool record,
    bool replaceExisting = false,
  }) async {
    if (_busy || !current || (record && !widget.owner)) return;
    final loc = context.read<LocalizationService>();
    setState(() => _busy = true);
    try {
      if (record && _returnedFromCheckout) {
        await FirebaseFunctions.instance
            .httpsCallable('manageStorageSubscription')
            .call({'action': 'status'});
        if (!current || !_visible) return;
        _returnedFromCheckout = false;
      }
      final data = record ? await _call('status') : await _voice('audio');
      if (!current || !_visible) return;
      if (data['text'] != widget.text.trim() ||
          widget.audition && data['audition'] != true) {
        await _refresh();
        return;
      }
      final replace =
          replaceExisting &&
          data['available'] == true &&
          data['canRegenerate'] == true;
      if (data['available'] == true && !replace) {
        if (record) {
          await _refresh();
        } else {
          await _play(data);
        }
        return;
      }
      if (!widget.owner ||
          data['voice'] == null ||
          data['voice'] == '' ||
          data['text'] != widget.text.trim()) {
        await _refresh();
        return;
      }
      if (!record && _legacy) {
        final previous = await _voice('legacy');
        if (!current || !_visible) return;
        if (previous['available'] == true &&
            previous['text'] == widget.text.trim()) {
          await _play(previous);
          if (!current || !_visible) return;
          if (await _confirm(loc.t('qa.adopt'), widget.text)) {
            if (!current) return;
            await _call('adopt', {
              'requestId': previous['requestId'],
              'voice': previous['voice'],
              'text': widget.text.trim(),
            });
            if (!current) return;
            widget.onRecorded?.call();
            await _refresh(fresh: false);
            return;
          }
        }
        return;
      }
      if (!record) {
        await _refresh();
        return;
      }
      final price =
          (replace ? data['regenerationCredits'] : data['credits']) as int;
      final actionLabel = loc.t(
        widget.audition
            ? 'avatars.details.previewListenButton'
            : replace
            ? 'qa.regenerate'
            : 'qa.record',
      );
      final parameters = {
        'text': data['text'],
        'voiceId': data['voice'],
        'stability': data['stability'],
        'similarity': data['similarity'],
        'answerId': ?widget.answerId,
        'defaultGreetingUsed': ?data['defaultGreetingUsed'],
        'renderKey': ?data['renderKey'],
        if (widget.audition) 'audition': true,
        if (replace) 'replaceVersion': data['version'],
      };
      if (data['needsPremium'] == true &&
          !await AvatarTrainingService.hasPendingVoicePreview(
            uid: _uid!,
            avatarId: widget.avatarId,
            parameters: parameters,
          )) {
        if (!current || !_visible) return;
        await _offerPremium(actionLabel, loc);
        return;
      }
      final balance = price > 0
          ? await CreditsService.readUserCredits(fromServer: true)
          : null;
      if (!current || !_visible) return;
      final insufficient = balance != null && balance < price;
      // An unfinished request may already have reserved its credits.
      final resume =
          insufficient &&
          await AvatarTrainingService.hasPendingVoicePreview(
            uid: _uid!,
            avatarId: widget.avatarId,
            parameters: parameters,
          );
      if (!current || !_visible) return;
      final cost = "$price ${loc.t('campaignShop.creditUnit')}";
      final isAnswer = widget.answerId != null;
      final quote = insufficient && !resume
          ? "${loc.t('training.insufficient')} ($balance / $cost)"
          : isAnswer
          ? "${loc.t('campaignShop.total')} · $cost"
          : cost;
      final text = data['text'] as String;
      if (!await _confirm(
            actionLabel,
            isAnswer
                ? [loc.t('qa.answerVoicePrice'), quote, text].join('\n\n')
                : '$text\n\n$quote',
            canConfirm: !insufficient || resume,
            confirmLabel: actionLabel,
          ) ||
          !current) {
        return;
      }
      final onRecorded = widget.onRecorded;
      final result = await AvatarTrainingService.generate(
        uid: _uid!,
        avatarId: widget.avatarId,
        service: 'voiceClonePreview',
        maxCredits: price,
        parameters: parameters,
      );
      if (result['status'] != 'ready') {
        throw StateError(result['status'] as String);
      }
      onRecorded?.call();
      if (!current) return;
      await _refresh(fresh: false);
      if (widget.audition &&
          current &&
          _visible &&
          _status?['available'] == true) {
        try {
          final file = await _voice('audio');
          if (file['available'] == true && file['text'] == widget.text.trim()) {
            await _play(file);
          }
        } catch (_) {
          // The recording is saved even when the browser requires a new tap to play it.
          _version = null;
        }
      }
    } catch (err) {
      if (mounted && current) {
        _version = null;
        if (err is FirebaseFunctionsException &&
            err.message == 'VOICE_PREMIUM_REQUIRED' &&
            _visible) {
          await _offerPremium(loc.t('qa.record'), loc);
          return;
        }
        final key = switch (err) {
          FirebaseFunctionsException(message: 'NOT_ENOUGH_CREDITS') =>
            'training.insufficient',
          StateError(message: 'trainingRunning') => 'training.pending',
          _ => 'training.failed',
        };
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(loc.t(key))));
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _offerPremium(String title, LocalizationService loc) async {
    if (await _confirm(
          title,
          loc.t(_premiumMessage),
          confirmLabel: 'Premium',
        ) &&
        mounted &&
        current) {
      _returnedFromCheckout = await showEditorPremiumPlans(context, _uid!);
    }
  }

  @override
  void dispose() {
    unawaited(_authChanges.cancel());
    unawaited(_player.dispose());
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    if (_failed && widget.owner) {
      return IconButton(icon: const Icon(Icons.refresh), onPressed: _refresh);
    }
    if (_status == null &&
        current &&
        widget.owner &&
        widget.answerId == null &&
        !widget.audition &&
        !widget.greetingSettings) {
      return const SizedBox.square(
        dimension: 40,
        child: Center(
          child: SizedBox.square(
            dimension: 18,
            child: CircularProgressIndicator(strokeWidth: 2),
          ),
        ),
      );
    }
    final ready =
        _status?['available'] == true && _status?['text'] == widget.text.trim();
    if (widget.audition) {
      final cost = _status?['credits'];
      final title = loc.t('avatars.details.previewListenButton');
      return TextButton.icon(
        onPressed: _busy || _status?['audition'] != true
            ? null
            : () => _activate(record: !ready),
        icon: Icon(ready ? Icons.volume_up_rounded : Icons.headphones),
        label: Text(
          !ready && cost is int && cost > 0
              ? "$title · $cost ${loc.t('campaignShop.creditUnit')}"
              : title,
        ),
      );
    }
    if (!ready &&
        (!widget.owner ||
            _status?['voice'] == null ||
            _status?['voice'] == '' ||
            widget.text.trim().isEmpty)) {
      return const SizedBox.shrink();
    }
    final playback = ready || _legacy;
    if (widget.greetingSettings) {
      if (!_legacy && (!ready || _status?['canRegenerate'] != true)) {
        return const SizedBox.shrink();
      }
      final label = loc.t(ready ? 'qa.regenerate' : 'qa.record');
      return TextButton.icon(
        onPressed: _busy
            ? null
            : () => _activate(record: true, replaceExisting: ready),
        icon: const Icon(Icons.audio_file_outlined),
        label: Text("${loc.t('greetingText')} · $label"),
      );
    }
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        StreamBuilder<PlayerState>(
          stream: _player.playerStateStream,
          builder: (context, snapshot) {
            final state = snapshot.data;
            if (playback &&
                state?.playing == true &&
                state?.processingState == ProcessingState.ready) {
              return IconButton(
                tooltip: loc.t('campaignShop.pauseOriginal'),
                icon: const BrandGradientIcon(Icons.pause),
                onPressed: _player.pause,
              );
            }
            return IconButton(
              tooltip: loc.t(
                playback ? 'avatars.details.playTooltip' : 'qa.record',
              ),
              onPressed: _busy ? null : () => _activate(record: !playback),
              icon: _busy
                  ? const SizedBox.square(
                      dimension: 18,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : playback
                  ? const BrandGradientIcon(Icons.volume_up_rounded)
                  : const Icon(Icons.audio_file_outlined),
            );
          },
        ),
        if (widget.answerId != null &&
            ready &&
            widget.owner &&
            _status?['canRegenerate'] == true)
          IconButton(
            tooltip: loc.t(ready ? 'qa.regenerate' : 'qa.record'),
            icon: const Icon(Icons.audio_file_outlined),
            onPressed: _busy
                ? null
                : () => _activate(record: true, replaceExisting: true),
          ),
      ],
    );
  }
}
