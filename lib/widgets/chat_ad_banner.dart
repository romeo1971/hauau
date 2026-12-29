import 'dart:async';
import 'dart:math';

import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:url_launcher/url_launcher.dart';

typedef ChatAdCall =
    Future<Map<String, dynamic>> Function(Map<String, dynamic> data);

Future<Map<String, dynamic>> _callPlacement(Map<String, dynamic> data) async {
  final response = await FirebaseFunctions.instanceFor(
    region: 'us-central1',
  ).httpsCallable('chatAdPlacement').call(data);
  return Map<String, dynamic>.from(response.data as Map);
}

class ChatAdBanner extends StatefulWidget {
  const ChatAdBanner({
    super.key,
    required this.avatarId,
    required this.turnId,
    required this.adLabel,
    this.call = _callPlacement,
  });
  final String avatarId;
  final String? turnId;
  final String adLabel;
  final ChatAdCall call;

  @override
  State<ChatAdBanner> createState() => _ChatAdBannerState();
}

class _ChatAdBannerState extends State<ChatAdBanner>
    with WidgetsBindingObserver {
  final _random = Random.secure();
  late final _session = List.generate(
    16,
    (_) => _random.nextInt(256).toRadixString(16).padLeft(2, '0'),
  ).join();
  Map<String, dynamic>? _creative;
  String? _ticket;
  int _revision = 0;
  bool _observed = false;
  AppLifecycleState? _life = WidgetsBinding.instance.lifecycleState;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _request();
  }

  @override
  void didUpdateWidget(ChatAdBanner oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.turnId != widget.turnId ||
        oldWidget.avatarId != widget.avatarId) {
      _request();
    }
  }

  void _request() {
    final revision = ++_revision;
    _creative = null;
    _ticket = null;
    _observed = false;
    final turn = widget.turnId;
    if (turn == null) return;
    // The chat answer is painted before starting the separate auction request.
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      if (!mounted || revision != _revision) return;
      try {
        final result = await widget.call({
          'action': 'reserve',
          'avatarId': widget.avatarId,
          'turnId': turn,
          'session': _session,
        });
        if (!mounted ||
            revision != _revision ||
            result['creative'] is! Map ||
            result['ticket'] is! String) {
          return;
        }
        setState(() {
          _creative = Map<String, dynamic>.from(result['creative'] as Map);
          _ticket = result['ticket'] as String;
        });
      } on Exception {
        // An unavailable ad does not interrupt the conversation.
      }
    });
  }

  void _didPaint(String ticket) {
    if (!mounted ||
        _observed ||
        _ticket != ticket ||
        _life != AppLifecycleState.resumed ||
        ModalRoute.isCurrentOf(context) != true ||
        !TickerMode.valuesOf(context).enabled) {
      return;
    }
    final box = context.findRenderObject();
    if (box is! RenderBox ||
        !box.attached ||
        !box.hasSize ||
        box.size.isEmpty) {
      return;
    }
    final bounds = box.localToGlobal(Offset.zero) & box.size;
    final view = View.of(context);
    final viewport = Rect.fromLTWH(
      0,
      0,
      view.physicalSize.width / view.devicePixelRatio,
      (view.physicalSize.height - view.viewInsets.bottom) /
          view.devicePixelRatio,
    );
    final visible = viewport.intersect(bounds);
    if (visible.isEmpty ||
        visible.width * visible.height < bounds.width * bounds.height * 0.5) {
      return;
    }
    _observed = true;
    final data = <String, dynamic>{
      'action': 'displayed',
      'turnId': widget.turnId,
      'avatarId': widget.avatarId,
      'ticket': ticket,
    };
    unawaited(_acknowledge(data));
  }

  Future<void> _acknowledge(Map<String, dynamic> data) async {
    final call = widget.call;
    try {
      await call(data);
    } on Exception {
      // Retry this same observation once. The server deduplicates by ticket.
      if (!mounted || _ticket != data['ticket']) return;
      try {
        await call(data);
      } on Exception {
        return;
      }
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (mounted) setState(() => _life = state);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final ad = _creative, ticket = _ticket;
    if (ad == null || ticket == null) return const SizedBox.shrink();
    final brand = ad['brand'] as String?;
    final clickUrl = ad['clickUrl'] as String?;
    final showCopy =
        brand != null &&
        ad['description'] != ad['headline'] &&
        (ad['description'] as String).isNotEmpty;
    const surface = Color(0xff19191c);
    final label = Text(
      widget.adLabel,
      maxLines: 1,
      overflow: TextOverflow.ellipsis,
      style: const TextStyle(fontSize: 11, color: Color(0xffc9c7cc)),
    );
    final active =
        ModalRoute.isCurrentOf(context) == true &&
        TickerMode.valuesOf(context).enabled &&
        _life == AppLifecycleState.resumed;
    return SizedBox(
      height: brand == null ? 28 : null,
      width: double.infinity,
      child: _BannerPaint(
        onPaint: active && !_observed ? () => _didPaint(ticket) : null,
        child: Material(
          color: surface,
          child: Tooltip(
            message: [
              ad['headline'],
              ad['description'],
              ad['cta'],
            ].whereType<String>().where((s) => s.isNotEmpty).join(' · '),
            child: InkWell(
              onTap: clickUrl == null
                  ? null
                  : () => launchUrl(
                      Uri.parse(clickUrl),
                      mode: LaunchMode.externalApplication,
                    ),
              child: Padding(
                padding: EdgeInsets.symmetric(
                  horizontal: 12,
                  vertical: brand == null ? 0 : 6,
                ),
                child: Row(
                  children: [
                    label,
                    const SizedBox(width: 8),
                    Expanded(
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            [
                              if (brand != null &&
                                  brand.isNotEmpty &&
                                  brand != ad['headline'])
                                brand,
                              ad['headline'],
                            ].join(' · '),
                            maxLines: brand == null ? 1 : 2,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              fontSize: 13,
                              color: Colors.white,
                            ),
                          ),
                          if (showCopy)
                            Text(
                              ad['description'] as String,
                              style: const TextStyle(
                                fontSize: 12,
                                color: Colors.white,
                              ),
                            ),
                        ],
                      ),
                    ),
                    if (clickUrl != null)
                      const Icon(
                        Icons.open_in_new,
                        size: 13,
                        color: Color(0xff8ab4f8),
                      ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _BannerPaint extends SingleChildRenderObjectWidget {
  const _BannerPaint({required this.onPaint, required super.child});
  final VoidCallback? onPaint;
  @override
  _BannerRenderBox createRenderObject(BuildContext context) =>
      _BannerRenderBox(onPaint);
  @override
  void updateRenderObject(BuildContext context, _BannerRenderBox renderObject) {
    renderObject.onPaint = onPaint;
    renderObject.markNeedsPaint();
  }
}

class _BannerRenderBox extends RenderProxyBox {
  _BannerRenderBox(this.onPaint);
  VoidCallback? onPaint;
  @override
  void paint(PaintingContext context, Offset offset) {
    super.paint(context, offset);
    final callback = onPaint;
    final clipped = context.canvas.getLocalClipBounds().intersect(
      offset & size,
    );
    if (callback != null &&
        !clipped.isEmpty &&
        clipped.width * clipped.height >= size.width * size.height * 0.5) {
      WidgetsBinding.instance.addPostFrameCallback((_) => callback());
    }
  }
}
